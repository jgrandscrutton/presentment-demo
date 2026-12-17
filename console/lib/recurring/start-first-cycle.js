'use strict';

// The first cycle of a merchant-managed recurring start: a sale from the vaulted
// method and its first-cycle transaction event. Used by recurring/start.js.

const {
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { appendTransactionEvent } = require('../audit/recurring');
const { recordAuditEvent } = require('../audit/record-audit');
const { buildOrderId, normalizeScenarioId, publicDecision } = require('../intent');
const {
  combinedVerification,
  transactionRouteVerification,
} = require('../verification');

// Takes the sale's deps (gateway, store, logger, merchantId, now, generateId) and
// the trusted route context. Returns the success payload; refusals are ApiProblem.
async function runFirstCycle(deps, routeContext, { customerId, vaultEvent, vaultSummary, vaultVerification, deviceData }) {
  const { decision, paymentMethod, amount, safeRequest } = routeContext;
  const operationContext = {
    ...routeContext,
    customerId,
    vaultEventId: vaultEvent.id,
  };
  const result = await deps.gateway().createSale({
    merchantAccountId: decision.account.merchantAccountId,
    amount,
    customerId,
    orderId: buildOrderId(
      'demo-recurring-first',
      normalizeScenarioId(safeRequest.scenarioId, null),
      deps.now,
      deps.generateId
    ),
    submitForSettlement: true,
    transactionSource: 'recurring_first',
    ...(deviceData ? { deviceData } : {}),
  });
  const routeVerification = transactionRouteVerification(result, decision.account, paymentMethod);
  const verification = combinedVerification(
    vaultVerification,
    routeVerification,
    'first recurring transaction'
  );
  const { auditEventId, audit } = recordAuditEvent(
    deps.logger,
    'Transaction audit persistence error:',
    () => appendTransactionEvent({
      store: deps.store,
      context: operationContext,
      result,
      verification,
      transactionSource: 'recurring_first',
      billingCycle: 'first',
      endpoint: 'recurring/start',
    }),
    'Braintree returned the first recurring result, but the local audit event could not be saved. Do not retry or run a follow-up action.'
  );
  const payload = {
    success: result?.success === true && verification.passed,
    request: safeRequest,
    route: publicDecision(decision),
    recurringModel: routeContext.recurringModel,
    transactionSource: 'recurring_first',
    vaultResult: vaultSummary,
    vaultVerification,
    threeDSecureVerification: routeContext.threeDSecureVerification,
    vaultThreeDSecureVerification: routeContext.vaultThreeDSecureVerification ?? null,
    braintreeResult: summarizeGatewayResult(result),
    verification,
    transactionStatus: result?.transaction?.status ?? null,
    controlPanelUrl: buildSandboxTransactionUrl(deps.merchantId, result?.transaction?.id),
    auditEventId,
    audit,
    retrySafe: false,
  };
  if (result?.success !== true && !result?.transaction) {
    throw new ApiProblem(
      422,
      'BRAINTREE_RECURRING_FAILED',
      summarizeGatewayResult(result).message ||
        'Braintree did not complete the first recurring transaction.',
      payload
    );
  }
  if (!verification.passed) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      'Braintree returned the first recurring transaction on a different merchant account or currency. Do not retry.',
      payload
    );
  }
  if (result?.success !== true) {
    throw new ApiProblem(
      422,
      'BRAINTREE_RECURRING_FAILED',
      summarizeGatewayResult(result).message ||
        'Braintree did not complete the first recurring transaction.',
      payload
    );
  }
  return payload;
}

module.exports = {
  runFirstCycle,
};
