'use strict';

// Reads and cancels a recurring subscription from a trusted subscription root
// (recurring/authority.js). Used by routes/recurring-api.js. A cancel is
// confirmed only when Braintree reports a cancelled status.

const {
  buildSandboxSubscriptionUrl,
  summarizeSubscription,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { appendCancelFailure, appendSubscriptionEvent } = require('../audit/recurring');
const { recordAuditEvent } = require('../audit/record-audit');
const { safeResultMessage, subscriptionVerification } = require('../verification');
const { assertNoActionBody, requireSubscriptionRoot } = require('./authority');

// Reads the live subscription for a trusted root. Errors are ApiProblem; any
// other failure is reported as a retry-safe status failure.
async function getSubscriptionStatus({ gateway, catalog, store, merchantId, logger, eventId }) {
  try {
    const context = requireSubscriptionRoot(eventId, catalog(), store);
    const subscription = await gateway().findSubscription({
      subscriptionId: context.subscriptionId,
      merchantAccountId: context.merchantAccountId,
    });
    const verification = subscriptionVerification(
      subscription,
      context.originalAccount,
      context.planId,
      context.paymentMethod
    );
    requireLiveSubscriptionMatches(subscription, verification);
    return subscriptionStatusPayload(merchantId, context, subscription, verification);
  } catch (error) {
    throw statusFailure(logger, error);
  }
}

// The live subscription must still sit on its verified account, currency and plan.
function requireLiveSubscriptionMatches(subscription, verification) {
  if (verification.passed) return;
  throw new ApiProblem(
    502,
    'ROUTE_VERIFICATION_FAILED',
    'The live subscription does not match its verified merchant account, currency evidence, or plan.',
    {
      subscription: summarizeSubscription(subscription),
      verification,
      retrySafe: true,
    }
  );
}

function subscriptionStatusPayload(merchantId, context, subscription, verification) {
  return {
    success: true,
    recurringModel: 'braintree_subscription',
    paymentMethod: context.paymentMethod,
    transactionSource: null,
    scheduleOwner: 'braintree',
    subscription: summarizeSubscription(subscription),
    verification,
    threeDSecureVerification: context.threeDSecureVerification,
    vaultThreeDSecureVerification: context.vaultThreeDSecureVerification,
    controlPanelUrl: buildSandboxSubscriptionUrl(merchantId, context.subscriptionId),
    retrySafe: true,
  };
}

// A status read that fails for any other reason is retry-safe, because nothing
// was changed.
function statusFailure(logger, error) {
  if (error instanceof ApiProblem) return error;
  logger.error('Subscription status error:', error?.name ?? 'Error');
  return new ApiProblem(
    502,
    'BRAINTREE_REQUEST_FAILED',
    'Braintree could not return the live subscription status.',
    { retrySafe: true }
  );
}

// Cancels a trusted subscription. A cancel counts as confirmed only when the
// returned status is cancelled. Every failure is thrown as an ApiProblem.
async function cancelSubscription({
  gateway,
  catalog,
  store,
  merchantId,
  logger,
  eventId,
  body,
}) {
  let context = null;
  let operationRequested = false;
  try {
    assertNoActionBody(body);
    context = requireSubscriptionRoot(eventId, catalog(), store);
    operationRequested = true;
    const result = await gateway().cancelSubscription({
      subscriptionId: context.subscriptionId,
      merchantAccountId: context.merchantAccountId,
    });
    const verification = subscriptionVerification(
      result,
      context.originalAccount,
      context.planId,
      context.paymentMethod
    );
    const subscription = summarizeSubscription(result);
    const cancellationConfirmed = isCancelledStatus(subscription);
    const { auditEventId, audit } = recordCancelEvent({ store, logger }, {
      context,
      result,
      verification,
    });
    const payload = cancelPayload(merchantId, context, {
      result,
      subscription,
      verification,
      cancellationConfirmed,
      auditEventId,
      audit,
    });
    answerCancel(result, subscription, verification, cancellationConfirmed, payload);
    return payload;
  } catch (error) {
    throw cancelFailure({ store, logger }, { context, operationRequested }, error);
  }
}

function isCancelledStatus(subscription) {
  return ['canceled', 'cancelled'].includes(
    String(subscription?.status || '').trim().toLowerCase()
  );
}

// Writes the cancel event. A failed write is reported in the payload, because
// Braintree has already been asked to cancel.
function recordCancelEvent({ store, logger }, { context, result, verification }) {
  return recordAuditEvent(
    logger,
    'Subscription cancel audit error:',
    () => appendSubscriptionEvent({
      store,
      context,
      result,
      verification,
      action: 'cancel',
      relatedEventId: context.root.id,
      endpoint: 'recurring/subscriptions/cancel',
    }),
    'Braintree returned the cancellation result, but the local audit event could not be saved. Do not retry.'
  );
}

function cancelPayload(merchantId, context, {
  result,
  subscription,
  verification,
  cancellationConfirmed,
  auditEventId,
  audit,
}) {
  return {
    success:
      result?.success !== false && verification.passed && cancellationConfirmed,
    recurringModel: 'braintree_subscription',
    paymentMethod: context.paymentMethod,
    transactionSource: null,
    scheduleOwner: 'braintree',
    subscription,
    verification,
    threeDSecureVerification: context.threeDSecureVerification,
    vaultThreeDSecureVerification: context.vaultThreeDSecureVerification,
    cancellationConfirmed,
    controlPanelUrl: buildSandboxSubscriptionUrl(merchantId, context.subscriptionId),
    auditEventId,
    audit,
    retrySafe: false,
  };
}

// Refuses a cancel that Braintree rejected, that came back on the wrong account,
// currency or plan, or whose status does not confirm cancellation. Returns when
// the cancel is confirmed.
function answerCancel(result, subscription, verification, cancellationConfirmed, payload) {
  if (result?.success === false && !subscription) {
    throw cancelRejectedProblem(result, payload);
  }
  if (!verification.passed) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      'Braintree returned the canceled subscription on a different merchant account, currency, or plan. Do not retry.',
      payload
    );
  }
  if (result?.success === false) {
    throw cancelRejectedProblem(result, payload);
  }
  if (!cancellationConfirmed) {
    throw new ApiProblem(
      502,
      'SUBSCRIPTION_CANCELLATION_NOT_CONFIRMED',
      'Braintree returned a subscription, but its status does not confirm cancellation. Do not retry until the Sandbox Control Panel has been checked.',
      payload
    );
  }
}

function cancelRejectedProblem(result, payload) {
  return new ApiProblem(
    422,
    'BRAINTREE_SUBSCRIPTION_CANCEL_FAILED',
    safeResultMessage(result, 'Braintree did not cancel the subscription.'),
    payload
  );
}

// Turns an error from the cancel into the answer to send. A refusal passes
// through. After the cancel was requested, the error is recorded as an ambiguous
// action and the caller is told not to retry.
function cancelFailure({ store, logger }, { context, operationRequested }, error) {
  if (error instanceof ApiProblem) return error;

  logger.error('Subscription cancel error:', error?.name ?? 'Error');
  if (operationRequested && context) {
    try {
      appendCancelFailure(store, context, error);
    } catch (auditError) {
      logger.error(
        'Ambiguous subscription cancel audit error:',
        auditError?.name ?? 'Error'
      );
    }
  }
  return new ApiProblem(
    502,
    operationRequested
      ? 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN'
      : 'BRAINTREE_REQUEST_FAILED',
    operationRequested
      ? 'Braintree did not return a usable cancellation result. Do not retry until the Sandbox Control Panel has been checked.'
      : 'The subscription cancellation could not be started.',
    {
      ...(context ? {
        threeDSecureVerification: context.threeDSecureVerification ?? null,
        vaultThreeDSecureVerification: context.vaultThreeDSecureVerification ?? null,
      } : {}),
      retrySafe: !operationRequested,
    }
  );
}

module.exports = {
  cancelSubscription,
  getSubscriptionStatus,
};
