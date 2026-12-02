'use strict';

const { publicDecision } = require('../intent');

// Route-resolution event. Written before any validation that can reject the
// request, so every resolved route leaves a local trace.
function appendRouteEvent(store, {
  endpoint,
  safeRequest,
  decision,
  includeRecurringFields = false,
}) {
  const route = publicDecision(decision);
  return store.append({
    type: 'route_resolution',
    stage: route.intent.paymentType === 'recurring' ? 3 : 2,
    endpoint,
    scenarioId: safeRequest.scenarioId,
    intent: route.intent,
    resolvedMerchantAccountId: decision.account?.merchantAccountId ?? null,
    threeDSecurePolicy: decision.account?.threeDSecurePolicy ?? null,
    paymentMethodType: safeRequest.paymentMethod,
    currency: route.intent.currency,
    transactionMode: safeRequest.transactionMode,
    expectedOutcome: safeRequest.expectedOutcome,
    ...(includeRecurringFields
      ? {
          paymentMethod: safeRequest.paymentMethod,
          amount: safeRequest.amount,
          recurringModel: safeRequest.recurringModel,
          planId: safeRequest.planId ?? null,
        }
      : {}),
    request: safeRequest,
    outcome: decision.matched ? 'matched' : 'no_route',
    route,
  });
}

// 3D Secure block event. Written when a required authentication is missing or
// failed, so the blocked attempt is visible in the log.
function appendThreeDSecureBlockedEvent(store, {
  endpoint,
  scenarioId,
  decision,
  paymentMethod,
  amount = null,
  request,
  verification,
  recurringModel = null,
  planId = null,
}) {
  return store.append({
    type: 'three_d_secure',
    stage: 6,
    endpoint,
    scenarioId,
    intent: publicDecision(decision).intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    verified: false,
    paymentMethodType: paymentMethod,
    threeDSecurePolicy: verification.policy,
    threeDSecureStatus: verification.status,
    liabilityShiftPossible: verification.liabilityShiftPossible,
    liabilityShifted: verification.liabilityShifted,
    threeDSecureEvidenceScope: verification.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated: verification.transactionAuthenticated ?? null,
    amount: amount ?? null,
    currency: decision.intent.currency,
    outcome: 'blocked',
    recurringModel,
    planId,
    request,
    route: publicDecision(decision),
    threeDSecureVerification: verification,
  });
}

module.exports = {
  appendRouteEvent,
  appendThreeDSecureBlockedEvent,
};
