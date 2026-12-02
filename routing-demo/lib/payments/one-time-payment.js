'use strict';

const { isLocallyBlockedGatewayError } = require('../catalog-access');
const { appendRouteEvent, appendThreeDSecureBlockedEvent } = require('../audit/route');
const { validateDemoPaymentAmount } = require('../currency');
const { ApiProblem } = require('../http');
const {
  ALLOWED_PAYMENT_TYPES,
  buildOrderId,
  buildSafeRequest,
  normalizeExpectedOutcome,
  normalizeScenarioId,
  publicDecision,
  resolveBodyRoute,
  scenarioIdsFor,
} = require('../intent');
const { cardTriggeredScenarioIds } = require('../demo/scenarios');
const { verifyThreeDSecure } = require('../three-d-secure');
const { normalizeDeviceData } = require('./device-data');
const { inspectNonceMethod } = require('./nonce');
const { paymentMethodProblem } = require('./payment-method');
const {
  appendOneTimeGatewayError,
  recordOneTimeObservation,
} = require('./one-time-observation');

// Runs POST /api/demo/payments/one-time. Returns `{ status, body }` for a
// completed sale and throws an ApiProblem for every mapped refusal. Other
// errors are raw and reach the router error middleware.
async function runOneTimePayment({
  gateway,
  store,
  logger,
  merchantId,
  now,
  generateId,
  accounts,
}, body) {
  const decision = resolveBodyRoute(body, accounts);
  const expectedOutcome = normalizeExpectedOutcome(body?.expectedOutcome);
  // Fraud presets are triggered by their test card, not by a fixed amount, so
  // their amount is validated like an approved payment.
  const cardTriggered = cardTriggeredScenarioIds(accounts).has(
    String(body?.scenarioId ?? '').trim().toLowerCase()
  );
  let amount;
  let amountValidation;
  if (/^[A-Z]{3}$/.test(decision.intent.currency || '') && expectedOutcome) {
    amountValidation = validateDemoPaymentAmount(
      body?.amount,
      decision.intent.currency,
      cardTriggered ? 'approved' : expectedOutcome
    );
    amount = amountValidation.valid ? amountValidation.amount : null;
  }
  const safeRequest = buildSafeRequest(body, decision, amount, scenarioIdsFor(accounts));
  const route = publicDecision(decision);

  try {
    appendRouteEvent(store, { endpoint: 'payments/one-time', safeRequest, decision });
  } catch (error) {
    logger.error('Route audit persistence error:', error?.name ?? 'Error');
    throw new ApiProblem(
      503,
      'AUDIT_PERSISTENCE_FAILED',
      'The route was resolved, but its local audit event could not be saved. No payment was requested.',
      { request: safeRequest, route, audit: { persisted: false }, retrySafe: true }
    );
  }

  if (!ALLOWED_PAYMENT_TYPES.has(decision.intent.paymentType)) {
    throw new ApiProblem(400, 'INVALID_PAYMENT_TYPE', 'Choose one-time or recurring.');
  }
  if (!safeRequest.transactionMode) {
    throw new ApiProblem(
      400,
      'INVALID_TRANSACTION_MODE',
      'Choose Sale or Authorize only.',
      { request: safeRequest, route, retrySafe: true }
    );
  }
  if (!safeRequest.expectedOutcome) {
    throw new ApiProblem(
      400,
      'INVALID_EXPECTED_OUTCOME',
      'Choose Approved, Processor decline, or Gateway rejection.',
      { request: safeRequest, route }
    );
  }
  if (decision.intent.paymentType !== 'one_time') {
    throw new ApiProblem(409, 'ONE_TIME_ONLY', 'This endpoint only executes one-time payments.', {
      request: safeRequest,
      route,
    });
  }
  if (!decision.matched) {
    throw new ApiProblem(422, 'NO_ROUTE', decision.reason, { request: safeRequest, route });
  }
  const methodProblem = paymentMethodProblem(decision.account, safeRequest.paymentMethod, {
    invalid: () => new ApiProblem(400, 'INVALID_PAYMENT_METHOD', 'Choose Card or PayPal.', {
      request: safeRequest,
      route,
    }),
    unavailable: (paymentMethod) => new ApiProblem(
      422,
      'PAYMENT_METHOD_UNAVAILABLE',
      `${paymentMethod === 'paypal' ? 'PayPal' : 'Card'} is not enabled on the selected route. Choose an available method or another routing intent.`,
      { request: safeRequest, route }
    ),
  });
  if (methodProblem) throw methodProblem;
  if (!amount) {
    throw new ApiProblem(
      400,
      'INVALID_AMOUNT',
      amountValidation?.message || 'Enter a valid amount for the selected currency.',
      { request: safeRequest, route }
    );
  }
  if (
    typeof body?.paymentMethodNonce !== 'string' ||
    body.paymentMethodNonce.trim() === ''
  ) {
    throw new ApiProblem(
      400,
      'PAYMENT_METHOD_REQUIRED',
      'Choose and authorize a Sandbox payment method before running the payment.',
      { request: safeRequest, route }
    );
  }

  const deviceData = normalizeDeviceData(body?.deviceData);
  const nonce = body.paymentMethodNonce;
  const nonceDetails = await inspectNonceMethod({
    inspect: () => gateway().inspectPaymentMethodNonce({ paymentMethodNonce: nonce }),
    expectedPaymentMethod: safeRequest.paymentMethod,
    onInspectionError: (error) => {
      const nonceNotFound = error?.name === 'notFoundError';
      return new ApiProblem(
        nonceNotFound ? 400 : 502,
        nonceNotFound
          ? 'PAYMENT_METHOD_INVALID'
          : 'PAYMENT_METHOD_INSPECTION_FAILED',
        nonceNotFound
          ? 'The authorized Sandbox payment method is invalid or expired. Authorize it again before retrying.'
          : 'Braintree could not verify the authorized payment method. No transaction was requested; try again when Sandbox is available.',
        { request: safeRequest, route, retrySafe: true }
      );
    },
    onUnverified: () => new ApiProblem(
      422,
      'PAYMENT_METHOD_MISMATCH',
      'Braintree could not prove the authorized payment method type. Authorize the selected method again.',
      {
        request: safeRequest,
        route,
        paymentMethodVerification: {
          passed: false,
          expectedPaymentMethod: safeRequest.paymentMethod,
          actualPaymentMethod: null,
        },
        retrySafe: true,
      }
    ),
    onMismatch: (actualPaymentMethod) => new ApiProblem(
      422,
      'PAYMENT_METHOD_MISMATCH',
      'The authorized payment method does not match the selected method. Authorize the selected method again.',
      {
        request: safeRequest,
        route,
        paymentMethodVerification: {
          passed: false,
          expectedPaymentMethod: safeRequest.paymentMethod,
          actualPaymentMethod,
        },
        retrySafe: true,
      }
    ),
  });

  const nonceThreeDSecureVerification = verifyThreeDSecure({
    source: nonceDetails,
    policy: decision.account.threeDSecurePolicy,
    paymentMethod: safeRequest.paymentMethod,
  });
  if (!nonceThreeDSecureVerification.passed) {
    const missingAuthentication = !nonceThreeDSecureVerification.performed;
    let auditEventId = null;
    let audit = { persisted: true };
    try {
      auditEventId = appendThreeDSecureBlockedEvent(store, {
        endpoint: 'payments/one-time',
        scenarioId: safeRequest.scenarioId,
        decision,
        paymentMethod: safeRequest.paymentMethod,
        amount: safeRequest.amount,
        request: safeRequest,
        verification: nonceThreeDSecureVerification,
      }).id;
    } catch (error) {
      logger.error('3D Secure audit persistence error:', error?.name ?? 'Error');
      audit = {
        persisted: false,
        warning: 'The card remained blocked, but its 3D Secure audit event could not be saved.',
      };
    }
    throw new ApiProblem(
      422,
      missingAuthentication
        ? 'THREE_D_SECURE_REQUIRED'
        : 'THREE_D_SECURE_AUTHENTICATION_FAILED',
      missingAuthentication
        ? 'This account requires a bank check (3D Secure) before payment. Complete the check, then try again. No payment was sent.'
        : 'The bank check did not move fraud chargeback liability to the bank, which this account requires. Use a successful Sandbox bank check, then try again. No payment was sent.',
      {
        request: safeRequest,
        route,
        threeDSecureVerification: nonceThreeDSecureVerification,
        auditEventId,
        audit,
        retrySafe: true,
      }
    );
  }

  const orderId = buildOrderId(
    'routing-demo',
    normalizeScenarioId(safeRequest.scenarioId, scenarioIdsFor(accounts)),
    now,
    generateId
  );
  let result;
  try {
    result = await gateway().createSale({
      merchantAccountId: decision.account.merchantAccountId,
      amount,
      paymentMethodNonce: body.paymentMethodNonce,
      orderId,
      submitForSettlement: safeRequest.transactionMode === 'submit_for_settlement',
      // Device data is forwarded to Braintree only. It is not in safeRequest,
      // the audit event, or any response body.
      ...(deviceData ? { deviceData } : {}),
      // Preserve Braintree's default enforcement for 3DS-enriched nonces on
      // optional routes. Sending false would override an authentication failure.
      ...(nonceThreeDSecureVerification.required
        ? { threeDSecureRequired: true }
        : {}),
    });
  } catch (error) {
    if (isLocallyBlockedGatewayError(error)) {
      throw new ApiProblem(
        503,
        'CATALOG_UNAVAILABLE',
        'The selected merchant account is no longer active in the current discovery result. No Braintree transaction was requested.',
        { request: safeRequest, route, retrySafe: true }
      );
    }

    let auditEventId = null;
    let audit = { persisted: true };
    try {
      auditEventId = appendOneTimeGatewayError(store, {
        safeRequest,
        decision,
        amount,
        threeDSecureVerification: nonceThreeDSecureVerification,
        error,
      }).id;
    } catch (auditError) {
      logger.error('Gateway-error audit persistence error:', auditError?.name ?? 'Error');
      audit = {
        persisted: false,
        warning:
          'Braintree did not return a usable result and the failed attempt could not be saved locally. Check the Sandbox Control Panel before retrying.',
      };
    }
    throw new ApiProblem(
      502,
      'BRAINTREE_REQUEST_FAILED',
      'Braintree did not return a usable result. Check the Sandbox Control Panel before retrying.',
      {
        request: safeRequest,
        route,
        threeDSecureVerification: nonceThreeDSecureVerification,
        auditEventId,
        audit,
        retrySafe: false,
      }
    );
  }

  return recordOneTimeObservation({
    store,
    logger,
    merchantId,
    result,
    decision,
    safeRequest,
    amount,
  });
}

module.exports = {
  runOneTimePayment,
};
