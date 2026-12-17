'use strict';

// POST /api/demo/payments/one-time: resolves the route, checks the payment
// method, 3D Secure and nonce, runs one sale and records what Braintree said.
// Used by routes/api.js. Refusals are ApiProblems; the sale is requested once.

const { isLocallyBlockedGatewayError } = require('../catalog-access');
const { appendRouteEvent, appendThreeDSecureBlockedEvent } = require('../audit/route');
const { recordAuditEvent } = require('../audit/record-audit');
const { validateDemoPaymentAmount } = require('../money/sandbox-amounts');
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
const { verifyThreeDSecure } = require('../three-d-secure');
const { normalizeDeviceData } = require('./device-data');
const { inspectNonceMethod } = require('./nonce');
const { paymentMethodProblem } = require('./payment-method-rules');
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
  const { amount, amountValidation } = validateRequestedAmount(body, decision, expectedOutcome);
  const safeRequest = buildSafeRequest(body, decision, amount, scenarioIdsFor(accounts));
  const route = publicDecision(decision);

  recordRouteAttempt({ store, logger }, { safeRequest, decision, route });
  assertPayableRequest({ body, decision, safeRequest, route, amount, amountValidation });

  const deviceData = normalizeDeviceData(body?.deviceData);
  const nonceDetails = await inspectAuthorizedMethod({
    gateway,
    nonce: body.paymentMethodNonce,
    safeRequest,
    route,
  });
  const nonceThreeDSecureVerification = enforceThreeDSecure({
    store,
    logger,
    decision,
    safeRequest,
    route,
    nonceDetails,
  });

  const result = await requestSale(
    { gateway, store, logger, now, generateId, accounts },
    { body, decision, safeRequest, route, amount, deviceData, nonceThreeDSecureVerification }
  );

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

// Validates the amount only when the currency and outcome are known, so that
// earlier refusals (bad currency, bad outcome) keep their own error codes.
function validateRequestedAmount(body, decision, expectedOutcome) {
  if (!/^[A-Z]{3}$/.test(decision.intent.currency || '') || !expectedOutcome) {
    return { amount: undefined, amountValidation: undefined };
  }

  const amountValidation = validateDemoPaymentAmount(
    body?.amount,
    decision.intent.currency,
    expectedOutcome
  );
  return {
    amount: amountValidation.valid ? amountValidation.amount : null,
    amountValidation,
  };
}

// Writes the route event before any refusal, so a failed attempt is still
// visible in the log. If the write fails, nothing is sent to Braintree.
function recordRouteAttempt({ store, logger }, { safeRequest, decision, route }) {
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
}

// Every check here runs before Braintree is contacted. The order sets which
// error the caller sees first when several things are wrong.
function assertPayableRequest({ body, decision, safeRequest, route, amount, amountValidation }) {
  assertSupportedRequest(decision, safeRequest, route);
  assertRouteAllowsPayment(decision, safeRequest, route);
  assertAmountAndNonce({ body, safeRequest, route, amount, amountValidation });
}

function assertSupportedRequest(decision, safeRequest, route) {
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
}

function assertRouteAllowsPayment(decision, safeRequest, route) {
  if (!decision.matched) {
    throw new ApiProblem(422, 'NO_ROUTE', decision.reason, { request: safeRequest, route });
  }
  const methodProblem = paymentMethodProblem(decision.account, safeRequest.paymentMethod, {
    details: { request: safeRequest, route },
  });
  if (methodProblem) throw methodProblem;
}

function assertAmountAndNonce({ body, safeRequest, route, amount, amountValidation }) {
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
}

// Asks Braintree what the authorized nonce really is, and refuses unless it is
// the payment method the shopper selected.
function inspectAuthorizedMethod({ gateway, nonce, safeRequest, route }) {
  return inspectNonceMethod({
    inspect: () => gateway().inspectPaymentMethodNonce({ paymentMethodNonce: nonce }),
    expectedPaymentMethod: safeRequest.paymentMethod,
    onInspectionError: (error) => inspectionFailureProblem(error, safeRequest, route),
    onUnverified: () => unverifiedMethodProblem(safeRequest, route),
    onMismatch: (actualPaymentMethod) => mismatchedMethodProblem(
      safeRequest,
      route,
      actualPaymentMethod
    ),
  });
}

function inspectionFailureProblem(error, safeRequest, route) {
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
}

function unverifiedMethodProblem(safeRequest, route) {
  return new ApiProblem(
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
  );
}

function mismatchedMethodProblem(safeRequest, route, actualPaymentMethod) {
  return new ApiProblem(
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
  );
}

// The 3D Secure gate. It runs before the sale mutation and uses the
// server-resolved account policy. A failed check is audited and refused here.
function enforceThreeDSecure({ store, logger, decision, safeRequest, route, nonceDetails }) {
  const nonceThreeDSecureVerification = verifyThreeDSecure({
    source: nonceDetails,
    policy: decision.account.threeDSecurePolicy,
    paymentMethod: safeRequest.paymentMethod,
  });
  if (!nonceThreeDSecureVerification.passed) {
    const missingAuthentication = !nonceThreeDSecureVerification.performed;
    const { auditEventId, audit } = recordAuditEvent(
      logger,
      '3D Secure audit persistence error:',
      () => appendThreeDSecureBlockedEvent(store, {
        endpoint: 'payments/one-time',
        scenarioId: safeRequest.scenarioId,
        decision,
        paymentMethod: safeRequest.paymentMethod,
        amount: safeRequest.amount,
        request: safeRequest,
        verification: nonceThreeDSecureVerification,
      }),
      'The card remained blocked, but its 3D Secure audit event could not be saved.'
    );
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
  return nonceThreeDSecureVerification;
}

// Sends the one sale. A locally blocked account stops before Braintree. Any
// other thrown error is recorded and answered as a failed request.
async function requestSale(deps, sale) {
  const { gateway, now, generateId, accounts } = deps;
  const orderId = buildOrderId(
    'routing-demo',
    normalizeScenarioId(sale.safeRequest.scenarioId, scenarioIdsFor(accounts)),
    now,
    generateId
  );
  try {
    return await gateway().createSale(buildSaleRequest({ ...sale, orderId }));
  } catch (error) {
    throw saleFailureProblem(deps, sale, error);
  }
}

function buildSaleRequest({
  decision,
  body,
  safeRequest,
  amount,
  deviceData,
  nonceThreeDSecureVerification,
  orderId,
}) {
  return {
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
  };
}

// A locally blocked account is refused without an audit write. Any other error
// may have reached Braintree, so the attempt is recorded before the answer.
function saleFailureProblem({ store, logger }, sale, error) {
  const { safeRequest, decision, route, amount, nonceThreeDSecureVerification } = sale;
  if (isLocallyBlockedGatewayError(error)) {
    return new ApiProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'The selected merchant account is no longer active in the current discovery result. No Braintree transaction was requested.',
      { request: safeRequest, route, retrySafe: true }
    );
  }

  const { auditEventId, audit } = recordAuditEvent(
    logger,
    'Gateway-error audit persistence error:',
    () => appendOneTimeGatewayError(store, {
      safeRequest,
      decision,
      amount,
      threeDSecureVerification: nonceThreeDSecureVerification,
      error,
    }),
    'Braintree did not return a usable result and the failed attempt could not be saved locally. Check the Sandbox Control Panel before retrying.'
  );
  return new ApiProblem(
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

module.exports = {
  runOneTimePayment,
};
