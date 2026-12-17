'use strict';

// Route-only requests: POST /route-preview and POST /client-token. They resolve
// the route, write the route audit event and return a preview or client token.
// Nothing here creates a payment. Used by routes/api.js.

const { isLocallyBlockedGatewayError } = require('../catalog-access');
const { appendRouteEvent } = require('../audit/route');
const { ApiProblem } = require('../http');
const {
  ALLOWED_PAYMENT_TYPES,
  buildSafeRequest,
  publicDecision,
  resolveBodyRoute,
  scenarioIdsFor,
} = require('../intent');
const { paymentMethodProblem } = require('./payment-method-rules');

// POST /route-preview. Writes the route event even when the request is then
// refused, so the attempt stays visible in the log.
function previewRoute({ store, accounts, body }) {
  const decision = resolveBodyRoute(body, accounts);
  const safeRequest = buildSafeRequest(body, decision, undefined, scenarioIdsFor(accounts));
  const event = appendRouteEvent(store, { endpoint: 'route-preview', safeRequest, decision });
  const route = publicDecision(decision);
  const problem = paymentMethodProblem(decision.account, safeRequest.paymentMethod, {
    matched: decision.matched,
    details: { request: safeRequest, route, auditEventId: event.id },
  });
  if (problem) throw problem;
  return {
    status: 200,
    body: {
      success: true,
      request: safeRequest,
      route,
      auditEventId: event.id,
    },
  };
}

// POST /client-token. Returns `{ status, body }` on success. Refusals are
// thrown as ApiProblem. The route event is written first, as for a preview.
async function requestClientToken({ gateway, store, logger, accounts, body }) {
  const decision = resolveBodyRoute(body, accounts);
  const safeRequest = buildSafeRequest(body, decision, undefined, scenarioIdsFor(accounts));
  const route = publicDecision(decision);

  recordClientTokenAttempt({ store, logger }, { safeRequest, decision, route });
  assertClientTokenAllowed(decision, safeRequest, route);

  try {
    const clientToken = await gateway().generateClientToken({
      merchantAccountId: decision.account.merchantAccountId,
    });
    return {
      status: 200,
      body: {
        success: true,
        clientToken,
        request: safeRequest,
        route,
      },
    };
  } catch (error) {
    throw clientTokenFailure(error, safeRequest, route);
  }
}

function recordClientTokenAttempt({ store, logger }, { safeRequest, decision, route }) {
  try {
    appendRouteEvent(store, { endpoint: 'client-token', safeRequest, decision });
  } catch (error) {
    logger.error('Route audit persistence error:', error?.name ?? 'Error');
    throw new ApiProblem(
      503,
      'AUDIT_PERSISTENCE_FAILED',
      'The route was resolved, but its local audit event could not be saved. No client authorization was requested.',
      { request: safeRequest, route, audit: { persisted: false }, retrySafe: true }
    );
  }
}

function assertClientTokenAllowed(decision, safeRequest, route) {
  if (!ALLOWED_PAYMENT_TYPES.has(decision.intent.paymentType)) {
    throw new ApiProblem(400, 'INVALID_PAYMENT_TYPE', 'Choose one-time or recurring.');
  }
  if (!decision.matched) {
    throw new ApiProblem(422, 'NO_ROUTE', decision.reason, { request: safeRequest, route });
  }
  const methodProblem = paymentMethodProblem(decision.account, safeRequest.paymentMethod, {
    details: { request: safeRequest, route, retrySafe: true },
  });
  if (methodProblem) throw methodProblem;
}

// A locally blocked account is a catalog refusal. Any other gateway error is
// reported as a Braintree failure, without the raw error text.
function clientTokenFailure(error, safeRequest, route) {
  if (isLocallyBlockedGatewayError(error)) {
    return new ApiProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'The selected merchant account is no longer active in the current discovery result. Refresh accounts before retrying.',
      { request: safeRequest, route }
    );
  }
  return new ApiProblem(
    502,
    'BRAINTREE_REQUEST_FAILED',
    'Braintree could not create the sandbox client authorization. Try again or check the server configuration.',
    { request: safeRequest, route }
  );
}

module.exports = {
  previewRoute,
  requestClientToken,
};
