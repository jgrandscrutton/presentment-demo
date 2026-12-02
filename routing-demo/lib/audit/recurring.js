'use strict';

const {
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeVaultResult,
} = require('../braintree/result');
const { publicDecision } = require('../intent');
const { paymentMethodTypeFor } = require('../payments/payment-method');

// Vault event (W9): the saved payment method and its verification.
function appendVaultEvent(store, context, result, verification, customerId) {
  const threeDSecure = context.vaultThreeDSecureVerification ||
    context.threeDSecureVerification;
  return store.append({
    type: 'vault',
    stage: 3,
    endpoint: 'recurring/start',
    scenarioId: context.safeRequest.scenarioId,
    intent: publicDecision(context.decision).intent,
    resolvedMerchantAccountId: context.decision.account.merchantAccountId,
    responseMerchantAccountId: verification.actualMerchantAccountId,
    verified: verification.routeVerified === false ? false : verification.passed,
    paymentMethodVerified: verification.passed,
    paymentMethod: context.paymentMethod,
    paymentMethodType: paymentMethodTypeFor(context.paymentMethod),
    threeDSecurePolicy: threeDSecure?.policy ?? null,
    threeDSecureStatus: threeDSecure?.status ?? null,
    liabilityShiftPossible: threeDSecure?.liabilityShiftPossible ?? null,
    liabilityShifted: threeDSecure?.liabilityShifted ?? null,
    threeDSecureEvidenceScope: threeDSecure?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      threeDSecure?.transactionAuthenticated ?? null,
    currency: verification.actualCurrency || context.decision.intent.currency,
    customerId,
    recurringModel: context.recurringModel,
    planId: context.plan?.id ?? null,
    request: context.safeRequest,
    response: summarizeVaultResult(result),
    verification,
    threeDSecureVerification: threeDSecure ?? null,
    outcome: verification.passed && result?.success === true ? 'succeeded' : 'failed',
  });
}

// Transaction event (W10): first cycle, follow-up cycle or vaulted one-time.
function appendTransactionEvent({
  store,
  context,
  result,
  verification,
  transactionSource,
  billingCycle,
  endpoint,
  relatedEventId = null,
}) {
  const transaction = result?.transaction;
  const threeDSecure = context.threeDSecureVerification;
  const vaultThreeDSecure = context.vaultThreeDSecureVerification;
  return store.append({
    type: 'transaction',
    stage: 3,
    action: billingCycle,
    endpoint,
    scenarioId: context.scenarioId,
    intent: publicDecision(context.decision).intent,
    resolvedMerchantAccountId: context.decision.account.merchantAccountId,
    responseMerchantAccountId: transaction?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethod: context.paymentMethod,
    paymentMethodType: transaction?.paymentInstrumentType ||
      paymentMethodTypeFor(context.paymentMethod),
    threeDSecurePolicy: threeDSecure?.policy ?? null,
    threeDSecureStatus: threeDSecure?.status ?? null,
    liabilityShiftPossible: threeDSecure?.liabilityShiftPossible ?? null,
    liabilityShifted: threeDSecure?.liabilityShifted ?? null,
    threeDSecureEvidenceScope: threeDSecure?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      threeDSecure?.transactionAuthenticated ?? null,
    amount: context.amount,
    currency: transaction?.currencyIsoCode || context.decision.intent.currency,
    outcome: result?.success === true && verification.passed ? 'succeeded' : 'failed',
    transactionStatus: transaction?.status ?? null,
    transactionSource: transactionSource || null,
    recurringModel: context.recurringModel,
    billingCycle,
    customerId: context.customerId,
    vaultEventId: context.vaultEventId,
    braintreeId: transaction?.id ?? null,
    relatedEventId,
    request: {
      scenarioId: context.scenarioId,
      currency: context.decision.intent.currency,
      paymentType: context.decision.intent.paymentType,
      paymentMethod: context.paymentMethod,
      amount: context.amount,
      recurringModel: context.recurringModel,
      ...(transactionSource ? { transactionSource } : {}),
    },
    response: summarizeGatewayResult(result),
    verification,
    threeDSecureVerification: threeDSecure ?? null,
    vaultThreeDSecureVerification: vaultThreeDSecure ?? null,
    route: publicDecision(context.decision),
  });
}

// Subscription event (W11): creation or cancellation. A cancel is confirmed
// only when Braintree reports a cancelled status.
function appendSubscriptionEvent({
  store,
  context,
  result,
  verification,
  action = null,
  relatedEventId = null,
  endpoint,
}) {
  const summary = summarizeSubscription(result);
  const threeDSecure = context.threeDSecureVerification;
  const vaultThreeDSecure = context.vaultThreeDSecureVerification;
  const normalizedStatus = String(summary?.status || '').trim().toLowerCase();
  const actionConfirmed = action !== 'cancel' ||
    ['canceled', 'cancelled'].includes(normalizedStatus);
  return store.append({
    type: action ? 'subscription_action' : 'subscription',
    stage: 3,
    action,
    endpoint,
    scenarioId: context.scenarioId,
    intent: { currency: context.currency, paymentType: 'recurring' },
    resolvedMerchantAccountId: context.merchantAccountId,
    responseMerchantAccountId: summary?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethod: context.paymentMethod,
    paymentMethodType: paymentMethodTypeFor(context.paymentMethod),
    threeDSecurePolicy: threeDSecure?.policy ?? null,
    threeDSecureStatus: threeDSecure?.status ?? null,
    liabilityShiftPossible: threeDSecure?.liabilityShiftPossible ?? null,
    liabilityShifted: threeDSecure?.liabilityShifted ?? null,
    threeDSecureEvidenceScope: threeDSecure?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      threeDSecure?.transactionAuthenticated ?? null,
    amount: summary?.price ?? context.amount ?? null,
    currency: context.currency,
    outcome:
      result?.success === false || !verification.passed || !actionConfirmed
        ? 'failed'
        : 'succeeded',
    recurringModel: 'braintree_subscription',
    customerId: context.customerId,
    vaultEventId: context.vaultEventId,
    planId: context.planId,
    subscriptionId: summary?.id ?? context.subscriptionId ?? null,
    subscriptionStatus: summary?.status ?? null,
    nextBillingDate: summary?.nextBillingDate ?? null,
    relatedEventId,
    request: {
      scenarioId: context.scenarioId,
      currency: context.currency,
      paymentType: 'recurring',
      paymentMethod: context.paymentMethod,
      recurringModel: 'braintree_subscription',
      planId: context.planId,
      ...(action ? { action } : {}),
    },
    response: summary,
    verification,
    threeDSecureVerification: threeDSecure ?? null,
    vaultThreeDSecureVerification: vaultThreeDSecure ?? null,
  });
}

// Gateway-error record for a start that failed after a vault or billing call
// was requested. Written as an ambiguous outcome for the operator to review.
function appendStartFailure(store, routeContext, { vaultEvent, customerId, billingRequested, error }) {
  return store.append({
    type: billingRequested
      ? routeContext.recurringModel === 'braintree_subscription'
        ? 'subscription'
        : 'transaction'
      : 'vault',
    stage: 3,
    endpoint: 'recurring/start',
    scenarioId: routeContext.scenarioId,
    intent: publicDecision(routeContext.decision).intent,
    resolvedMerchantAccountId: routeContext.decision.account.merchantAccountId,
    verified: false,
    paymentMethod: routeContext.paymentMethod,
    paymentMethodType: paymentMethodTypeFor(routeContext.paymentMethod),
    threeDSecurePolicy:
      routeContext.threeDSecureVerification?.policy ??
      routeContext.decision.account.threeDSecurePolicy,
    threeDSecureStatus:
      routeContext.threeDSecureVerification?.status ?? null,
    liabilityShiftPossible:
      routeContext.threeDSecureVerification?.liabilityShiftPossible ?? null,
    liabilityShifted:
      routeContext.threeDSecureVerification?.liabilityShifted ?? null,
    threeDSecureEvidenceScope:
      routeContext.threeDSecureVerification?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      routeContext.threeDSecureVerification?.transactionAuthenticated ?? null,
    amount: routeContext.amount,
    currency: routeContext.decision.intent.currency,
    outcome: 'gateway_error',
    transactionSource:
      routeContext.recurringModel === 'merchant_managed' && billingRequested
        ? 'recurring_first'
        : null,
    recurringModel: routeContext.recurringModel,
    customerId,
    vaultEventId: vaultEvent?.id ?? null,
    planId: routeContext.plan?.id ?? null,
    request: routeContext.safeRequest,
    error: { name: error?.name ?? 'Error', code: error?.code ?? null },
    threeDSecureVerification:
      routeContext.threeDSecureVerification ?? null,
    vaultThreeDSecureVerification:
      routeContext.vaultThreeDSecureVerification ?? null,
  });
}

// Gateway-error record for a vaulted sale (next-cycle or one-time) that failed
// after the sale was requested.
function appendVaultedSaleFailure(store, {
  paymentType,
  transactionSource,
  billingCycle,
  context,
  decision,
  threeDSecureVerification,
  vaultThreeDSecureVerification,
}) {
  return store.append({
    type: 'transaction',
    stage: 3,
    endpoint: paymentType === 'recurring'
      ? 'recurring/events/next-cycle'
      : 'recurring/events/one-time',
    action: billingCycle,
    scenarioId: context.scenarioId,
    intent: { currency: context.currency, paymentType },
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    verified: false,
    paymentMethod: context.paymentMethod,
    paymentMethodType: paymentMethodTypeFor(context.paymentMethod),
    threeDSecurePolicy: threeDSecureVerification?.policy ?? null,
    threeDSecureStatus: threeDSecureVerification?.status ?? null,
    liabilityShiftPossible:
      threeDSecureVerification?.liabilityShiftPossible ?? null,
    liabilityShifted: threeDSecureVerification?.liabilityShifted ?? null,
    threeDSecureEvidenceScope:
      threeDSecureVerification?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      threeDSecureVerification?.transactionAuthenticated ?? null,
    amount: context.amount,
    currency: context.currency,
    outcome: 'gateway_error',
    transactionSource: transactionSource || null,
    recurringModel: context.recurringModel,
    billingCycle,
    customerId: context.customerId,
    vaultEventId: context.vaultEventId,
    relatedEventId: context.root.id,
    threeDSecureVerification: threeDSecureVerification ?? null,
    vaultThreeDSecureVerification,
  });
}

// Gateway-error record for a subscription cancellation that was requested.
function appendCancelFailure(store, context, error) {
  return store.append({
    type: 'subscription_action',
    stage: 3,
    action: 'cancel',
    endpoint: 'recurring/subscriptions/cancel',
    scenarioId: context.scenarioId,
    intent: { currency: context.currency, paymentType: 'recurring' },
    resolvedMerchantAccountId: context.merchantAccountId,
    verified: false,
    paymentMethod: context.paymentMethod,
    paymentMethodType: paymentMethodTypeFor(context.paymentMethod),
    threeDSecurePolicy:
      context.threeDSecureVerification?.policy ?? null,
    threeDSecureStatus:
      context.threeDSecureVerification?.status ?? null,
    liabilityShiftPossible:
      context.threeDSecureVerification?.liabilityShiftPossible ?? null,
    liabilityShifted:
      context.threeDSecureVerification?.liabilityShifted ?? null,
    threeDSecureEvidenceScope:
      context.threeDSecureVerification?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated:
      context.threeDSecureVerification?.transactionAuthenticated ?? null,
    amount: context.amount,
    currency: context.currency,
    outcome: 'gateway_error',
    recurringModel: 'braintree_subscription',
    customerId: context.customerId,
    vaultEventId: context.vaultEventId,
    planId: context.planId,
    subscriptionId: context.subscriptionId,
    relatedEventId: context.root.id,
    request: { action: 'cancel' },
    error: { name: error?.name ?? 'Error', code: error?.code ?? null },
    threeDSecureVerification:
      context.threeDSecureVerification ?? null,
    vaultThreeDSecureVerification:
      context.vaultThreeDSecureVerification ?? null,
  });
}

module.exports = {
  appendCancelFailure,
  appendStartFailure,
  appendSubscriptionEvent,
  appendTransactionEvent,
  appendVaultEvent,
  appendVaultedSaleFailure,
};
