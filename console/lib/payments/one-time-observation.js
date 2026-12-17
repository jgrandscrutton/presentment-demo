'use strict';

// Turns a completed one-time sale into the persisted transaction event and the
// response. Used by one-time-payment.js. The local write is the only side
// effect besides logging, and only verified results come back as success.

const { ApiProblem } = require('../http');
const { recordAuditEvent } = require('../audit/record-audit');
const {
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
  verifyMerchantAccount,
} = require('../braintree/result');
const { publicDecision } = require('../intent');
const { verifyThreeDSecure } = require('../three-d-secure');
const { verifyTransactionCurrency, verifyTransactionPaymentMethod } = require('../verification');

const { outcomeLabel } = require('../../public/scripts/console/labels');

// The plan-versus-result sentence the console shows when Braintree disagrees.
function unexpectedOutcomeMessage({ actual, expected, paymentMethod, paymentApproved }) {
  const expectedLabel = outcomeLabel(expected, paymentMethod);
  if (paymentApproved) {
    return `Braintree approved this payment, but the plan was ${expectedLabel}. Do not retry this transaction.`;
  }
  const actualLabel = outcomeLabel(actual, paymentMethod);
  return `${actualLabel}, but the plan was ${expectedLabel}.`;
}

// Maps a Braintree sale result to the demo's outcome label.
function detectGatewayOutcome(result) {
  const transaction = result?.transaction;
  const status = typeof transaction?.status === 'string'
    ? transaction.status.trim().toLowerCase()
    : '';
  const rejectionReason = transaction?.gatewayRejectionReason;
  const responseCode = Number.parseInt(transaction?.processorResponseCode, 10);

  if (
    status === 'gateway_rejected' ||
    (typeof rejectionReason === 'string' && rejectionReason.trim() !== '')
  ) {
    return 'gateway_rejected';
  }
  if (
    status === 'processor_declined' ||
    (Number.isInteger(responseCode) && responseCode >= 2000 && responseCode <= 2999)
  ) {
    return 'processor_declined';
  }
  if (result?.success === true) return 'approved';
  return 'failed';
}

// Persists a sale attempt that threw before a usable result came back.
function appendOneTimeGatewayError(store, {
  safeRequest,
  decision,
  amount,
  threeDSecureVerification,
  error,
}) {
  return store.append({
    type: 'transaction',
    stage: 2,
    endpoint: 'payments/one-time',
    scenarioId: safeRequest.scenarioId,
    intent: publicDecision(decision).intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    paymentMethodType: safeRequest.paymentMethod,
    threeDSecurePolicy: threeDSecureVerification.policy,
    threeDSecureStatus: threeDSecureVerification.status,
    liabilityShiftPossible: threeDSecureVerification.liabilityShiftPossible,
    liabilityShifted: threeDSecureVerification.liabilityShifted,
    amount,
    currency: decision.intent.currency,
    transactionMode: safeRequest.transactionMode,
    expectedOutcome: safeRequest.expectedOutcome,
    transactionStatus: null,
    request: safeRequest,
    outcome: 'gateway_error',
    route: publicDecision(decision),
    threeDSecureVerification,
    error: { name: error?.name ?? 'Error', code: error?.code ?? null },
  });
}

// The persisted outcome label. A verified match is "approved" (or "authorized"
// for authorise-only); a mismatch with a real transaction is "failed" when
// verification failed, and "expected_*" or "unexpected_*" otherwise.
function observedOutcome({
  observationSucceeded,
  actualOutcome,
  transactionMode,
  hasTransaction,
  routeVerified,
  paymentMethodVerified,
  threeDSecureVerified,
}) {
  if (observationSucceeded) {
    if (actualOutcome !== 'approved') return `expected_${actualOutcome}`;
    return transactionMode === 'authorize_only' ? 'authorized' : 'succeeded';
  }
  if (hasTransaction && !(routeVerified && paymentMethodVerified && threeDSecureVerified)) {
    return 'failed';
  }
  return `unexpected_${actualOutcome}`;
}

// Records and answers a completed sale. Returns `{ status, body }` for the
// success and unexpected-outcome responses, and throws an ApiProblem for the
// verification failures. The local write is the only side effect besides logging.
function recordOneTimeObservation({
  store,
  logger,
  merchantId,
  result,
  decision,
  safeRequest,
  amount,
}) {
  const checks = checkOneTimeResult(result, decision, safeRequest);
  const { auditEventId, audit } = recordAuditEvent(
    logger,
    'Transaction audit persistence error:',
    () => appendTransactionEvent(store, { result, decision, safeRequest, amount, checks }),
    'Braintree returned a transaction result, but the local audit event could not be saved. Do not retry a successful payment.'
  );

  const payload = buildObservationPayload({
    merchantId,
    result,
    decision,
    safeRequest,
    checks,
    auditEventId,
    audit,
  });
  throwIfVerificationFailed(result, checks, payload);
  return answerObservation(checks, payload, safeRequest);
}

// Every verification the result must pass, and the demo outcome derived from
// it. A missing transaction counts as unverified for each route, payment
// method and 3D Secure check.
function checkOneTimeResult(result, decision, safeRequest) {
  const braintreeResult = summarizeGatewayResult(result);
  const verification = verifyMerchantAccount(result, decision.account.merchantAccountId);
  const currencyVerification = verifyTransactionCurrency(
    result,
    decision.intent.currency
  );
  const paymentMethodVerification = verifyTransactionPaymentMethod(
    result,
    safeRequest.paymentMethod
  );
  const threeDSecureVerification = verifyThreeDSecure({
    source: result?.transaction?.threeDSecureInfo,
    policy: decision.account.threeDSecurePolicy,
    paymentMethod: safeRequest.paymentMethod,
  });
  const actualOutcome = detectGatewayOutcome(result);
  const demoOutcome = {
    expected: safeRequest.expectedOutcome,
    actual: actualOutcome,
    matched: safeRequest.expectedOutcome === actualOutcome,
  };
  const hasTransaction = Boolean(result?.transaction);
  const routeVerified = hasTransaction && verification.passed && currencyVerification.passed;
  const paymentMethodVerified = hasTransaction && paymentMethodVerification.passed;
  const threeDSecureVerified = hasTransaction && threeDSecureVerification.passed;

  return {
    braintreeResult,
    verification,
    currencyVerification,
    paymentMethodVerification,
    threeDSecureVerification,
    actualOutcome,
    demoOutcome,
    paymentApproved: result?.success === true,
    routeVerified,
    paymentMethodVerified,
    threeDSecureVerified,
    observationSucceeded:
      demoOutcome.matched &&
      routeVerified &&
      paymentMethodVerified &&
      threeDSecureVerified,
  };
}

function appendTransactionEvent(store, { result, decision, safeRequest, amount, checks }) {
  const {
    braintreeResult,
    verification,
    currencyVerification,
    paymentMethodVerification,
    threeDSecureVerification,
    actualOutcome,
    demoOutcome,
    routeVerified,
    paymentMethodVerified,
    threeDSecureVerified,
    observationSucceeded,
  } = checks;
  const transactionId = result?.transaction?.id ?? null;

  return store.append({
    type: 'transaction',
    stage: 2,
    endpoint: 'payments/one-time',
    scenarioId: safeRequest.scenarioId,
    intent: publicDecision(decision).intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: result?.transaction?.merchantAccountId ?? null,
    verified: routeVerified && paymentMethodVerified && threeDSecureVerified,
    paymentMethodType: safeRequest.paymentMethod,
    responsePaymentInstrumentType: paymentMethodVerification.actualInstrumentType,
    threeDSecurePolicy: threeDSecureVerification.policy,
    threeDSecureStatus: threeDSecureVerification.status,
    liabilityShiftPossible: threeDSecureVerification.liabilityShiftPossible,
    liabilityShifted: threeDSecureVerification.liabilityShifted,
    amount,
    currency: result?.transaction?.currencyIsoCode ?? decision.intent.currency,
    braintreeId: transactionId,
    transactionMode: safeRequest.transactionMode,
    expectedOutcome: safeRequest.expectedOutcome,
    actualOutcome,
    transactionStatus: result?.transaction?.status ?? null,
    request: safeRequest,
    response: braintreeResult,
    outcome: observedOutcome({
      observationSucceeded,
      actualOutcome,
      transactionMode: safeRequest.transactionMode,
      hasTransaction: Boolean(result?.transaction),
      routeVerified,
      paymentMethodVerified,
      threeDSecureVerified,
    }),
    route: publicDecision(decision),
    verification,
    currencyVerification,
    paymentMethodVerification,
    threeDSecureVerification,
    demoOutcome,
    braintreeResult,
  });
}

function buildObservationPayload({
  merchantId,
  result,
  decision,
  safeRequest,
  checks,
  auditEventId,
  audit,
}) {
  return {
    success: checks.observationSucceeded,
    paymentApproved: checks.paymentApproved,
    request: safeRequest,
    route: publicDecision(decision),
    braintreeResult: checks.braintreeResult,
    verification: checks.verification,
    currencyVerification: checks.currencyVerification,
    paymentMethodVerification: checks.paymentMethodVerification,
    threeDSecureVerification: checks.threeDSecureVerification,
    demoOutcome: checks.demoOutcome,
    transactionStatus: result?.transaction?.status ?? null,
    controlPanelUrl: buildSandboxTransactionUrl(merchantId, result?.transaction?.id ?? null),
    auditEventId,
    audit,
    retrySafe: false,
  };
}

// A transaction that Braintree returned but that fails a verification is a
// refusal, not a success. Each failure has its own code and retry advice.
function throwIfVerificationFailed(result, checks, payload) {
  if (!result?.transaction) return;

  if (!checks.routeVerified) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      'Braintree returned a transaction on a different merchant account or currency. Do not retry; inspect the returned transaction in the Sandbox Control Panel, then start a fresh route preview before any new attempt.',
      payload
    );
  }
  if (!checks.paymentMethodVerified) {
    throw new ApiProblem(
      502,
      'PAYMENT_METHOD_VERIFICATION_FAILED',
      'Braintree returned a transaction with a different or unverified payment method. Do not retry; inspect the returned transaction in the Sandbox Control Panel.',
      payload
    );
  }
  if (!checks.threeDSecureVerified) {
    throw new ApiProblem(
      502,
      'THREE_D_SECURE_VERIFICATION_FAILED',
      'Braintree returned a transaction without the 3D Secure proof required by this route. Do not retry; inspect the returned transaction in the Sandbox Control Panel.',
      payload
    );
  }
}

function answerObservation(checks, payload, safeRequest) {
  if (checks.observationSucceeded) {
    return { status: 200, body: payload };
  }

  return {
    status: 422,
    body: {
      ...payload,
      error: {
        code: 'UNEXPECTED_DEMO_OUTCOME',
        message: unexpectedOutcomeMessage({
          actual: checks.actualOutcome,
          expected: safeRequest.expectedOutcome,
          paymentMethod: safeRequest.paymentMethod,
          paymentApproved: checks.paymentApproved,
        }),
      },
    },
  };
}

module.exports = {
  appendOneTimeGatewayError,
  detectGatewayOutcome,
  recordOneTimeObservation,
  unexpectedOutcomeMessage,
};
