'use strict';

// POST /api/demo/recurring/start. Proves the one-use payment method, checks 3D
// Secure, vaults the method, then either runs the first merchant-managed cycle or
// creates a Braintree Subscription. runRecurringStart reads top to bottom: each
// step is one function below, in the order Braintree is called and audit is
// written. Used by routes/recurring-api.js. Every refusal is an ApiProblem; errors
// after a Braintree call are recorded as outcome-unknown and the caller is told
// not to retry. Helpers live beside this file: start-input, start-vault,
// start-first-cycle and start-subscription.

const {
  summarizeVaultResult,
  verifyVaultResult,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { appendRouteEvent } = require('../audit/route');
const { appendStartFailure, appendVaultEvent } = require('../audit/recurring');
const { normalizeCanonicalAmount, publicDecision } = require('../intent');
const { verifyThreeDSecure } = require('../three-d-secure');
const { vaultSetupThreeDSecureVerification } = require('../three-d-secure-evidence');
const {
  requireAvailablePaymentMethod,
  requireResolvedRoute,
} = require('./authority');
const { parseStartInput, safeStartRequest } = require('./start-input');
const {
  extractPaymentMethodToken,
  inspectStartNonce,
  makeCustomerId,
  refuseBlockedThreeDSecure,
} = require('./start-vault');
const { runFirstCycle } = require('./start-first-cycle');
const { resolveStartPlan, runSubscriptionStart } = require('./start-subscription');

// Runs POST /api/demo/recurring/start. Returns the success payload. Every
// refusal is thrown as an ApiProblem. Other errors are raw so the route can
// apply the BRAINTREE_REQUEST_FAILED fallback.
async function runRecurringStart({
  gateway,
  catalog,
  store,
  logger,
  merchantId,
  now,
  generateId,
}, rawBody) {
  const deps = { gateway, catalog, store, logger, merchantId, now, generateId };
  const attempt = {
    resolved: null,
    vaultEvent: null,
    customerId: null,
    vaultRequested: false,
    billingRequested: false,
  };
  try {
    const input = parseStartInput(rawBody);
    const resolved = resolveStartRoute(deps, input);
    attempt.resolved = resolved;
    recordStartRoute(deps, resolved);
    const threeDSecureVerification = await checkStartThreeDSecure(deps, resolved, input);
    const vault = await vaultStartPaymentMethod(deps, attempt, input);

    if (input.recurringModel === 'merchant_managed') {
      attempt.billingRequested = true;
      return await runFirstCycle(deps, resolved, {
        customerId: attempt.customerId,
        vaultEvent: attempt.vaultEvent,
        vaultSummary: vault.summary,
        vaultVerification: vault.verification,
        deviceData: input.deviceData,
      });
    }

    const paymentMethodToken = requireVaultToken(resolved, attempt, vault);
    attempt.billingRequested = true;
    return await runSubscriptionStart(deps, resolved, {
      plan: resolved.plan,
      customerId: attempt.customerId,
      vaultEvent: attempt.vaultEvent,
      vaultSummary: vault.summary,
      vaultVerification: vault.verification,
      threeDSecureVerification,
      paymentMethodToken,
    });
  } catch (error) {
    throw startFailure(deps, attempt, error);
  }
}

// Resolves the route, plan and amount for the start. The result is the trusted
// route context that every later step and audit event reads.
function resolveStartRoute({ catalog }, { body, recurringModel, paymentMethod }) {
  const service = catalog();
  const route = requireResolvedRoute(service, {
    currency: body.currency,
    paymentType: body.paymentType,
  });
  requireAvailablePaymentMethod(route.decision.account, paymentMethod);
  const plan = recurringModel === 'braintree_subscription'
    ? resolveStartPlan(service, body.planId, route.decision.intent.currency)
    : null;
  const amount = recurringModel === 'braintree_subscription'
    ? String(plan.price)
    : normalizeCanonicalAmount(body.amount, route.decision.intent.currency);
  const safeRequest = safeStartRequest(
    body,
    route.decision,
    amount,
    recurringModel,
    paymentMethod,
    plan
  );
  return {
    ...route,
    recurringModel,
    plan,
    amount,
    paymentMethod,
    safeRequest,
    scenarioId: safeRequest.scenarioId,
  };
}

// Records the resolved route before any Braintree call. If the record cannot be
// saved, the start stops here.
function recordStartRoute({ store, logger }, resolved) {
  try {
    appendRouteEvent(store, {
      endpoint: 'recurring/start',
      safeRequest: resolved.safeRequest,
      decision: resolved.decision,
      includeRecurringFields: true,
    });
  } catch (error) {
    logger.error('Route audit persistence error:', error?.name ?? 'Error');
    throw new ApiProblem(
      503,
      'AUDIT_PERSISTENCE_FAILED',
      'The route was resolved, but its audit event could not be saved. No Braintree operation was requested.',
      { request: resolved.safeRequest, route: publicDecision(resolved.decision), retrySafe: true }
    );
  }
}

// Inspects the one-use nonce and checks its 3D Secure evidence before any vault
// mutation. A failed check is recorded and refused. A required 3D Secure card
// cannot carry its one-use authentication into a subscription, so it is refused
// too. Returns the verification the rest of the start uses.
async function checkStartThreeDSecure(deps, resolved, { recurringModel, paymentMethod, nonce }) {
  const inspectedNonce = await inspectStartNonce(deps.gateway(), nonce, paymentMethod);
  let threeDSecureVerification = verifyThreeDSecure({
    source: inspectedNonce,
    policy: resolved.decision.account.threeDSecurePolicy,
    paymentMethod,
  });
  if (paymentMethod === 'card') {
    threeDSecureVerification =
      vaultSetupThreeDSecureVerification(threeDSecureVerification);
    resolved.vaultThreeDSecureVerification = threeDSecureVerification;
  }
  resolved.threeDSecureVerification = threeDSecureVerification;
  if (!threeDSecureVerification.passed) {
    refuseBlockedThreeDSecure(deps.store, deps.logger, resolved, threeDSecureVerification);
  }
  if (
    recurringModel === 'braintree_subscription' &&
    paymentMethod === 'card' &&
    threeDSecureVerification.required
  ) {
    throw new ApiProblem(
      422,
      'THREE_D_SECURE_SUBSCRIPTION_REAUTH_REQUIRED',
      'This required-3D-Secure route cannot safely carry a one-use authentication through vaulting into Braintree Subscription.create. Choose merchant-managed recurring or a route where 3D Secure is optional; no customer or subscription was requested.',
      {
        request: resolved.safeRequest,
        route: publicDecision(resolved.decision),
        threeDSecureVerification: resolved.vaultThreeDSecureVerification,
        retrySafe: true,
      }
    );
  }
  return threeDSecureVerification;
}

// Vaults the payment method for a new customer, then verifies the vault result
// against the resolved account. The vault audit event is written before any
// refusal, so a stored vault is always on record.
async function vaultStartPaymentMethod(deps, attempt, { nonce, deviceData, paymentMethod }) {
  const { gateway, store, logger, now, generateId } = deps;
  const resolved = attempt.resolved;
  attempt.customerId = makeCustomerId(now, generateId);
  attempt.vaultRequested = true;
  const rawResult = await gateway().createVaultedCustomer({
    customerId: attempt.customerId,
    paymentMethodNonce: nonce,
    merchantAccountId: resolved.decision.account.merchantAccountId,
    paymentMethod,
    ...(deviceData ? { deviceData } : {}),
  });
  const summary = summarizeVaultResult(rawResult);
  const verification = verifyVaultResult(
    rawResult,
    resolved.decision.account,
    paymentMethod
  );
  attempt.vaultEvent = recordVaultEvent(
    { store, logger },
    resolved,
    { rawResult, summary, verification, customerId: attempt.customerId }
  );
  const vault = { rawResult, summary, verification };
  if (rawResult?.success !== true) {
    throw vaultStageProblem(resolved, vault, attempt.vaultEvent.id, {
      status: 422,
      code: 'VAULT_CREATION_FAILED',
      message: summary.message || 'Braintree did not vault the payment method.',
    });
  }
  if (!verification.passed) {
    throw vaultStageProblem(resolved, vault, attempt.vaultEvent.id, {
      status: 502,
      code: paymentMethod === 'card'
        ? 'ROUTE_VERIFICATION_FAILED'
        : 'VAULT_VERIFICATION_FAILED',
      message: paymentMethod === 'card'
        ? 'The vault verification did not match the resolved merchant account and currency. No billing operation was requested.'
        : 'Braintree did not return proof of the selected vaulted payment method. No billing operation was requested.',
    });
  }
  return vault;
}

// Writes the vault audit event. If it cannot be saved, the vault has already
// happened, so the caller is told not to retry the vault blindly.
function recordVaultEvent({ store, logger }, resolved, { rawResult, summary, verification, customerId }) {
  try {
    return appendVaultEvent(store, resolved, rawResult, verification, customerId);
  } catch (error) {
    logger.error('Vault audit persistence error:', error?.name ?? 'Error');
    throw new ApiProblem(
      503,
      'AUDIT_PERSISTENCE_FAILED',
      'Braintree returned a vault result, but its audit event could not be saved. No billing operation was requested; do not retry the vault blindly.',
      {
        request: resolved.safeRequest,
        route: publicDecision(resolved.decision),
        vaultResult: summary,
        verification,
        threeDSecureVerification: resolved.threeDSecureVerification,
        retrySafe: false,
      }
    );
  }
}

// The payment-method token a Braintree Subscription needs. The vault result must
// carry one, or no subscription is requested.
function requireVaultToken(resolved, attempt, vault) {
  const paymentMethodToken = extractPaymentMethodToken(vault.rawResult);
  if (paymentMethodToken) return paymentMethodToken;
  throw vaultStageProblem(resolved, vault, attempt.vaultEvent.id, {
    status: 502,
    code: 'VAULT_TOKEN_UNAVAILABLE',
    message: 'Braintree vaulted the payment method but did not return a usable server-side reference. No subscription was requested.',
  });
}

// Refusals after the vault call share one shape: the request, the route, the
// vault result and its verification, and the 3D Secure verdict.
function vaultStageProblem(resolved, vault, auditEventId, { status, code, message }) {
  return new ApiProblem(status, code, message, {
    request: resolved.safeRequest,
    route: publicDecision(resolved.decision),
    vaultResult: vault.summary,
    verification: vault.verification,
    threeDSecureVerification: resolved.threeDSecureVerification,
    auditEventId,
    retrySafe: false,
  });
}

// Turns an error from the start into the answer to send. A refusal passes
// through unchanged. After a Braintree call, the error is recorded as an
// ambiguous outcome and the caller is told not to retry. Before one, the raw
// error goes to the route.
function startFailure({ store, logger }, attempt, error) {
  if (error instanceof ApiProblem) return error;

  logger.error('Recurring start error:', error?.name ?? 'Error');
  const { resolved } = attempt;
  if (!resolved || !(attempt.vaultRequested || attempt.billingRequested)) return error;

  try {
    appendStartFailure(store, resolved, {
      vaultEvent: attempt.vaultEvent,
      customerId: attempt.customerId,
      billingRequested: attempt.billingRequested,
      error,
    });
  } catch (auditError) {
    logger.error('Ambiguous start audit error:', auditError?.name ?? 'Error');
  }
  return new ApiProblem(
    502,
    'BRAINTREE_REQUEST_OUTCOME_UNKNOWN',
    'Braintree did not return a usable result. Do not retry until the Sandbox Control Panel has been checked.',
    {
      request: resolved.safeRequest,
      route: publicDecision(resolved.decision),
      threeDSecureVerification: resolved.threeDSecureVerification ?? null,
      vaultThreeDSecureVerification: resolved.vaultThreeDSecureVerification ?? null,
      retrySafe: false,
    }
  );
}

module.exports = {
  runRecurringStart,
};
