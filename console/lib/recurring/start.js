'use strict';

// POST /api/demo/recurring/start. Proves the one-use payment method, checks 3D
// Secure, vaults the method, then either runs the first merchant-managed cycle or
// creates a Braintree Subscription. The order of Braintree calls and audit writes
// is fixed in runRecurringStart, which reads top to bottom. Used by
// routes/recurring-api.js. Every refusal is an ApiProblem; errors after a Braintree
// call are recorded as outcome-unknown and the caller is told not to retry.
// Helpers live beside this file: start-input, start-vault, start-first-cycle and
// start-subscription.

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
  const deps = { gateway, store, logger, merchantId, now, generateId };
  let routeContext;
  let vaultRequested = false;
  let billingRequested = false;
  let vaultEvent = null;
  let customerId = null;
  try {
    const { body, recurringModel, paymentMethod, deviceData, nonce } = parseStartInput(rawBody);
    const service = catalog();
    const resolved = requireResolvedRoute(service, {
      currency: body.currency,
      paymentType: body.paymentType,
    });
    requireAvailablePaymentMethod(resolved.decision.account, paymentMethod);
    const plan = recurringModel === 'braintree_subscription'
      ? resolveStartPlan(service, body.planId, resolved.decision.intent.currency)
      : null;
    const amount = recurringModel === 'braintree_subscription'
      ? String(plan.price)
      : normalizeCanonicalAmount(body.amount, resolved.decision.intent.currency);
    const safeRequest = safeStartRequest(
      body,
      resolved.decision,
      amount,
      recurringModel,
      paymentMethod,
      plan
    );
    routeContext = {
      ...resolved,
      recurringModel,
      plan,
      amount,
      paymentMethod,
      safeRequest,
      scenarioId: safeRequest.scenarioId,
    };

    try {
      appendRouteEvent(store, {
        endpoint: 'recurring/start',
        safeRequest,
        decision: resolved.decision,
        includeRecurringFields: true,
      });
    } catch (error) {
      logger.error('Route audit persistence error:', error?.name ?? 'Error');
      throw new ApiProblem(
        503,
        'AUDIT_PERSISTENCE_FAILED',
        'The route was resolved, but its audit event could not be saved. No Braintree operation was requested.',
        { request: safeRequest, route: publicDecision(resolved.decision), retrySafe: true }
      );
    }

    const inspectedNonce = await inspectStartNonce(gateway(), nonce, paymentMethod);
    let threeDSecureVerification = verifyThreeDSecure({
      source: inspectedNonce,
      policy: resolved.decision.account.threeDSecurePolicy,
      paymentMethod,
    });
    if (paymentMethod === 'card') {
      threeDSecureVerification =
        vaultSetupThreeDSecureVerification(threeDSecureVerification);
      routeContext.vaultThreeDSecureVerification = threeDSecureVerification;
    }
    routeContext.threeDSecureVerification = threeDSecureVerification;
    if (!threeDSecureVerification.passed) {
      refuseBlockedThreeDSecure(store, logger, routeContext, threeDSecureVerification);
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
          request: safeRequest,
          route: publicDecision(resolved.decision),
          threeDSecureVerification: routeContext.vaultThreeDSecureVerification,
          retrySafe: true,
        }
      );
    }
    customerId = makeCustomerId(now, generateId);
    vaultRequested = true;
    const rawVaultResult = await gateway().createVaultedCustomer({
      customerId,
      paymentMethodNonce: nonce,
      merchantAccountId: resolved.decision.account.merchantAccountId,
      paymentMethod,
      ...(deviceData ? { deviceData } : {}),
    });
    const vaultSummary = summarizeVaultResult(rawVaultResult);
    const vaultVerification = verifyVaultResult(
      rawVaultResult,
      resolved.decision.account,
      paymentMethod
    );

    try {
      vaultEvent = appendVaultEvent(
        store,
        routeContext,
        rawVaultResult,
        vaultVerification,
        customerId
      );
    } catch (error) {
      logger.error('Vault audit persistence error:', error?.name ?? 'Error');
      throw new ApiProblem(
        503,
        'AUDIT_PERSISTENCE_FAILED',
        'Braintree returned a vault result, but its audit event could not be saved. No billing operation was requested; do not retry the vault blindly.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          retrySafe: false,
        }
      );
    }
    if (rawVaultResult?.success !== true) {
      throw new ApiProblem(
        422,
        'VAULT_CREATION_FAILED',
        vaultSummary.message || 'Braintree did not vault the payment method.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }
    if (!vaultVerification.passed) {
      throw new ApiProblem(
        502,
        paymentMethod === 'card'
          ? 'ROUTE_VERIFICATION_FAILED'
          : 'VAULT_VERIFICATION_FAILED',
        paymentMethod === 'card'
          ? 'The vault verification did not match the resolved merchant account and currency. No billing operation was requested.'
          : 'Braintree did not return proof of the selected vaulted payment method. No billing operation was requested.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }

    if (recurringModel === 'merchant_managed') {
      billingRequested = true;
      return await runFirstCycle(deps, routeContext, {
        customerId,
        vaultEvent,
        vaultSummary,
        vaultVerification,
        deviceData,
      });
    }

    const paymentMethodToken = extractPaymentMethodToken(rawVaultResult);
    if (!paymentMethodToken) {
      throw new ApiProblem(
        502,
        'VAULT_TOKEN_UNAVAILABLE',
        'Braintree vaulted the payment method but did not return a usable server-side reference. No subscription was requested.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }
    billingRequested = true;
    return await runSubscriptionStart(deps, routeContext, {
      plan,
      customerId,
      vaultEvent,
      vaultSummary,
      vaultVerification,
      threeDSecureVerification,
      paymentMethodToken,
    });
  } catch (error) {
    if (error instanceof ApiProblem) throw error;

    logger.error('Recurring start error:', error?.name ?? 'Error');
    if (routeContext && (vaultRequested || billingRequested)) {
      try {
        appendStartFailure(store, routeContext, {
          vaultEvent,
          customerId,
          billingRequested,
          error,
        });
      } catch (auditError) {
        logger.error('Ambiguous start audit error:', auditError?.name ?? 'Error');
      }
      throw new ApiProblem(
        502,
        'BRAINTREE_REQUEST_OUTCOME_UNKNOWN',
        'Braintree did not return a usable result. Do not retry until the Sandbox Control Panel has been checked.',
        {
          request: routeContext.safeRequest,
          route: publicDecision(routeContext.decision),
          threeDSecureVerification:
            routeContext.threeDSecureVerification ?? null,
          vaultThreeDSecureVerification:
            routeContext.vaultThreeDSecureVerification ?? null,
          retrySafe: false,
        }
      );
    }
    throw error;
  }
}

module.exports = {
  runRecurringStart,
};
