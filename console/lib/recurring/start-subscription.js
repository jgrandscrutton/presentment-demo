'use strict';

// The Braintree Subscription branch of a recurring start: resolving the discovered
// plan, then creating the subscription from the vaulted token. Braintree owns the
// schedule here. Used by recurring/start.js.

const {
  buildSandboxSubscriptionUrl,
  summarizeSubscription,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { appendSubscriptionEvent } = require('../audit/recurring');
const { recordAuditEvent } = require('../audit/record-audit');
const { publicDecision } = require('../intent');
const {
  combinedVerification,
  safeResultMessage,
  subscriptionVerification,
} = require('../verification');
const {
  subscriptionTransactionThreeDSecureVerification,
  vaultSetupThreeDSecureVerification,
} = require('../three-d-secure-evidence');

// The discovered plan a Braintree Subscription start names. Plan problems keep
// their codes; anything else is reported as an invalid plan.
function resolveStartPlan(service, planId, currency) {
  try {
    return service.assertPlanForRoute(planId, currency);
  } catch (error) {
    if (error?.code === 'PLAN_CATALOG_UNAVAILABLE') {
      throw new ApiProblem(503, error.code, error.message, { retrySafe: true });
    }
    if (error?.code === 'PLAN_NOT_FOUND' || error?.code === 'PLAN_ROUTE_MISMATCH') {
      throw new ApiProblem(422, error.code, error.message, {
        retrySafe: true,
        technicalDetail: error.technicalDetail,
      });
    }
    throw new ApiProblem(
      400,
      'INVALID_PLAN',
      'Choose a discovered plan for the routed currency.',
      { retrySafe: true }
    );
  }
}

// Subscription start: Braintree creates the subscription from the vaulted
// token and runs the schedule. The subscription carries no transaction-level
// 3D Secure claim, so its evidence is labelled as such.
async function runSubscriptionStart(deps, routeContext, {
  plan,
  customerId,
  vaultEvent,
  vaultSummary,
  vaultVerification,
  threeDSecureVerification,
  paymentMethodToken,
}) {
  const { decision, paymentMethod } = routeContext;
  const evidence = attachSubscriptionEvidence(routeContext, threeDSecureVerification);
  const result = await deps.gateway().createSubscription({
    merchantAccountId: decision.account.merchantAccountId,
    paymentMethodToken,
    planId: plan.id,
  });
  const routeVerification = subscriptionVerification(
    result,
    decision.account,
    plan.id,
    paymentMethod
  );
  const verification = combinedVerification(
    vaultVerification,
    routeVerification,
    'subscription'
  );
  const subscription = summarizeSubscription(result);
  const { auditEventId, audit } = recordSubscriptionStart(deps, {
    routeContext,
    plan,
    customerId,
    vaultEvent,
    evidence,
    result,
    verification,
  });
  const payload = buildSubscriptionStartPayload(deps, routeContext, {
    result,
    vaultSummary,
    vaultVerification,
    evidence,
    subscription,
    verification,
    auditEventId,
    audit,
  });
  if (result?.success !== true && !subscription) {
    throw subscriptionStartFailure(result, payload);
  }
  if (!verification.passed) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      'Braintree returned the subscription on a different merchant account, currency, or plan. Do not retry.',
      payload
    );
  }
  if (result?.success !== true) {
    throw subscriptionStartFailure(result, payload);
  }
  return payload;
}

// Records the subscription's 3D Secure evidence on the route context. The
// subscription's own claim is the transaction-level one, and the vault keeps its
// setup evidence. Returns both so the payload and audit event use the same values.
function attachSubscriptionEvidence(routeContext, threeDSecureVerification) {
  const { decision, paymentMethod } = routeContext;
  const vaultThreeDSecureVerification =
    routeContext.vaultThreeDSecureVerification ||
    vaultSetupThreeDSecureVerification(threeDSecureVerification);
  const subscriptionThreeDSecureVerification =
    subscriptionTransactionThreeDSecureVerification({
      policy: decision.account.threeDSecurePolicy,
      paymentMethod,
    });
  routeContext.vaultThreeDSecureVerification = vaultThreeDSecureVerification;
  routeContext.threeDSecureVerification = subscriptionThreeDSecureVerification;
  return {
    threeDSecureVerification: subscriptionThreeDSecureVerification,
    vaultThreeDSecureVerification,
  };
}

// Writes the subscription event. A failed write is reported in the payload,
// because Braintree has already created the subscription.
function recordSubscriptionStart({ store, logger }, {
  routeContext,
  plan,
  customerId,
  vaultEvent,
  evidence,
  result,
  verification,
}) {
  const { decision, paymentMethod, safeRequest } = routeContext;
  const subscriptionContext = {
    scenarioId: safeRequest.scenarioId,
    currency: decision.intent.currency,
    merchantAccountId: decision.account.merchantAccountId,
    amount: plan.price,
    customerId,
    vaultEventId: vaultEvent.id,
    planId: plan.id,
    paymentMethod,
    threeDSecureVerification: evidence.threeDSecureVerification,
    vaultThreeDSecureVerification: evidence.vaultThreeDSecureVerification,
  };
  return recordAuditEvent(
    logger,
    'Subscription audit persistence error:',
    () => appendSubscriptionEvent({
      store,
      context: subscriptionContext,
      result,
      verification,
      endpoint: 'recurring/start',
    }),
    'Braintree returned a subscription result, but the local audit event could not be saved. Do not retry or run a follow-up action.'
  );
}

function buildSubscriptionStartPayload({ merchantId }, routeContext, {
  result,
  vaultSummary,
  vaultVerification,
  evidence,
  subscription,
  verification,
  auditEventId,
  audit,
}) {
  const { decision, safeRequest } = routeContext;
  return {
    success: result?.success === true && verification.passed,
    request: safeRequest,
    route: publicDecision(decision),
    recurringModel: routeContext.recurringModel,
    transactionSource: null,
    scheduleOwner: 'braintree',
    vaultResult: vaultSummary,
    vaultVerification,
    threeDSecureVerification: evidence.threeDSecureVerification,
    vaultThreeDSecureVerification: evidence.vaultThreeDSecureVerification,
    subscription,
    verification,
    controlPanelUrl: buildSandboxSubscriptionUrl(merchantId, subscription?.id),
    auditEventId,
    audit,
    retrySafe: false,
  };
}

// A subscription Braintree did not create. The message is Braintree's own
// summary when it has one.
function subscriptionStartFailure(result, payload) {
  return new ApiProblem(
    422,
    'BRAINTREE_SUBSCRIPTION_FAILED',
    safeResultMessage(result, 'Braintree did not create the subscription.'),
    payload
  );
}

module.exports = {
  resolveStartPlan,
  runSubscriptionStart,
};
