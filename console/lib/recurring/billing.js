'use strict';

// Vaulted sales for recurring billing: the next merchant-managed cycle and a
// one-time charge on a saved method. Both start from a trusted recurring root
// (recurring/authority.js). runVaultedSale reads top to bottom: the request is
// checked, the root and route are resolved, 3D Secure is checked, then the sale
// is made and recorded. Used by routes/recurring-api.js.

const {
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { normalizeDeviceData } = require('../payments/device-data');
const { bodyObject } = require('../values');
const {
  appendTransactionEvent,
  appendVaultedSaleFailure,
  vaultedSaleEndpoint,
} = require('../audit/recurring');
const { recordAuditEvent } = require('../audit/record-audit');
const { buildOrderId, normalizeScenarioId, publicDecision } = require('../intent');
const { resolveRoute } = require('../routing/resolve-route');
const { verifyThreeDSecure } = require('../three-d-secure');
const {
  vaultedOneTimeThreeDSecureVerification,
  vaultSetupThreeDSecureVerification,
} = require('../three-d-secure-evidence');
const { safeResultMessage, transactionRouteVerification } = require('../verification');
const {
  assertNoActionBody,
  requireAvailablePaymentMethod,
  requireRecurringRoot,
} = require('./authority');

// Runs a vaulted sale (next cycle or one-time) from a trusted recurring root.
// Returns the success payload. Refusals are thrown as ApiProblem. Other errors
// are raw, so the route applies its fallback.
async function runVaultedSale({
  gateway,
  catalog,
  store,
  logger,
  merchantId,
  now,
  generateId,
  eventId,
  body,
  paymentType,
  transactionSource,
  billingCycle,
}) {
  const deps = { gateway, catalog, store, logger, merchantId, now, generateId };
  const sale = {
    paymentType,
    transactionSource,
    billingCycle,
    context: null,
    decision: null,
    threeDSecureVerification: null,
    vaultThreeDSecureVerification: null,
    operationRequested: false,
  };
  try {
    const deviceData = readSaleDeviceData(body, paymentType);
    sale.context = requireSaleRoot(deps, { eventId, paymentType, deviceData });
    sale.decision = resolveSaleDecision(sale.context, paymentType);
    checkSaleThreeDSecure(sale);
    const request = buildSaleRequest(deps, sale, deviceData);
    sale.operationRequested = true;
    const result = await gateway().createSale(request);
    const verification = transactionRouteVerification(
      result,
      sale.decision.account,
      sale.context.paymentMethod
    );
    const { auditEventId, audit } = recordSaleEvent(deps, sale, result, verification);
    const payload = buildSalePayload(deps, sale, result, verification, { auditEventId, audit });
    answerSale(result, verification, payload);
    return payload;
  } catch (error) {
    throw saleFailure(deps, sale, error);
  }
}

// Only the one-time action may carry device data, and only that field.
function readSaleDeviceData(body, paymentType) {
  assertNoActionBody(
    body,
    paymentType === 'one_time' ? { allowedFields: ['deviceData'] } : {}
  );
  return paymentType === 'one_time'
    ? normalizeDeviceData(bodyObject(body).deviceData)
    : null;
}

// The trusted recurring root for this sale. A one-time charge on a saved PayPal
// account needs device data from the Braintree Data Collector, so it is refused
// without them.
function requireSaleRoot({ catalog, store }, { eventId, paymentType, deviceData }) {
  const context = requireRecurringRoot(eventId, catalog(), store, {
    ...(paymentType === 'recurring' ? { model: 'merchant_managed' } : {}),
    allowSubscription: paymentType === 'one_time',
    requireSetupEvidence: paymentType === 'recurring',
  });
  if (paymentType === 'one_time' && context.paymentMethod === 'paypal' && !deviceData) {
    throw new ApiProblem(
      422,
      'PAYPAL_VAULT_ONE_TIME_UNSUPPORTED',
      'This demo does not run a non-recurring PayPal vault charge without device-data collection.',
      { retrySafe: true }
    );
  }
  return context;
}

// Resolves the route for the sale's currency and checks the payment method is
// still allowed on the matched account.
function resolveSaleDecision(context, paymentType) {
  const decision = resolveRoute({ currency: context.currency, paymentType }, context.accounts);
  if (!decision.matched) {
    throw new ApiProblem(422, 'NO_ROUTE', decision.reason, {
      route: publicDecision(decision),
      retrySafe: true,
    });
  }
  requireAvailablePaymentMethod(decision.account, context.paymentMethod);
  return decision;
}

// Works out the 3D Secure evidence for this sale and refuses when the route needs
// proof the vaulted method does not carry. The result is stored on the sale.
function checkSaleThreeDSecure(sale) {
  const { context, decision, paymentType } = sale;
  const persisted = verifyThreeDSecure({
    source: context.vaultThreeDSecureVerification ||
      context.threeDSecureVerification,
    policy: decision.account.threeDSecurePolicy,
    paymentMethod: context.paymentMethod,
  });
  if (paymentType === 'one_time') {
    applyOneTimeThreeDSecure(sale, persisted);
  } else {
    applyRecurringThreeDSecure(sale, persisted);
  }
  if (!sale.threeDSecureVerification.passed) {
    throw new ApiProblem(
      422,
      'THREE_D_SECURE_REQUIRED_FOR_TARGET',
      'The newly selected account requires 3D Secure proof that is not present on this vaulted payment method. Start a fresh checkout on that route; no transaction was requested.',
      {
        route: publicDecision(decision),
        threeDSecureVerification: sale.threeDSecureVerification,
        vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
        retrySafe: true,
      }
    );
  }
}

// A one-time charge needs fresh authentication. Setup evidence from the vault is
// kept for the record, but it never authorizes the new charge.
function applyOneTimeThreeDSecure(sale, persisted) {
  const { context, decision } = sale;
  sale.vaultThreeDSecureVerification = vaultSetupThreeDSecureVerification(persisted);
  sale.threeDSecureVerification = vaultedOneTimeThreeDSecureVerification({
    policy: decision.account.threeDSecurePolicy,
    paymentMethod: context.paymentMethod,
  });
  if (sale.threeDSecureVerification.required) {
    throw new ApiProblem(
      422,
      'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED',
      'This one-time route requires a fresh 3D Secure authentication. Historical recurring-setup evidence cannot authorize a new charge; start a fresh checkout on this route. No transaction was requested.',
      {
        route: publicDecision(decision),
        threeDSecureVerification: sale.threeDSecureVerification,
        vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
        retrySafe: true,
      }
    );
  }
}

// A next-cycle sale on a card reads the setup evidence scoped to the vault. Other
// methods use the persisted verification as it is.
function applyRecurringThreeDSecure(sale, persisted) {
  const isCard = sale.context.paymentMethod === 'card';
  sale.threeDSecureVerification = isCard
    ? vaultSetupThreeDSecureVerification(persisted)
    : persisted;
  sale.vaultThreeDSecureVerification = isCard ? sale.threeDSecureVerification : null;
}

// The Braintree request. Order and amount come from the trusted root, never from
// the browser. Device data is forwarded only when the one-time action sent it.
function buildSaleRequest({ now, generateId }, sale, deviceData) {
  const { context, decision, paymentType, transactionSource } = sale;
  return {
    merchantAccountId: decision.account.merchantAccountId,
    amount: context.amount,
    customerId: context.customerId,
    orderId: buildOrderId(
      paymentType === 'recurring' ? 'demo-recurring-next' : 'demo-vault-one-time',
      normalizeScenarioId(context.scenarioId, null),
      now,
      generateId
    ),
    submitForSettlement: true,
    ...(transactionSource ? { transactionSource } : {}),
    ...(deviceData ? { deviceData } : {}),
  };
}

// Writes the transaction event. A failed write is reported in the payload,
// because the sale has already happened.
function recordSaleEvent({ store, logger }, sale, result, verification) {
  const { context, decision, paymentType, transactionSource, billingCycle } = sale;
  return recordAuditEvent(
    logger,
    'Recurring action audit error:',
    () => appendTransactionEvent({
      store,
      context: {
        decision,
        scenarioId: context.scenarioId,
        amount: context.amount,
        recurringModel: context.recurringModel,
        customerId: context.customerId,
        vaultEventId: context.vaultEventId,
        paymentMethod: context.paymentMethod,
        threeDSecureVerification: sale.threeDSecureVerification,
        vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
      },
      result,
      verification,
      transactionSource,
      billingCycle,
      endpoint: vaultedSaleEndpoint(paymentType),
      relatedEventId: context.root.id,
    }),
    'Braintree returned the payment result, but the local audit event could not be saved. Do not retry.'
  );
}

function buildSalePayload({ merchantId }, sale, result, verification, { auditEventId, audit }) {
  const { context, decision, transactionSource } = sale;
  return {
    success: result?.success === true && verification.passed,
    route: publicDecision(decision),
    recurringModel: context.recurringModel,
    paymentMethod: context.paymentMethod,
    transactionSource: transactionSource || null,
    ...(transactionSource ? {} : { vaultUsage: 'one_time_from_vault' }),
    braintreeResult: summarizeGatewayResult(result),
    verification,
    threeDSecureVerification: sale.threeDSecureVerification,
    vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
    transactionStatus: result?.transaction?.status ?? null,
    controlPanelUrl: buildSandboxTransactionUrl(merchantId, result?.transaction?.id),
    auditEventId,
    audit,
    retrySafe: false,
  };
}

// Refuses a sale that Braintree did not complete, or that came back on the wrong
// merchant account or currency. Returns when the sale is a success.
function answerSale(result, verification, payload) {
  if (result?.success !== true && !result?.transaction) {
    throw saleNotCompletedProblem(result, payload);
  }
  if (!verification.passed) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      'Braintree returned the vaulted payment on a different merchant account or currency. Do not retry.',
      payload
    );
  }
  if (result?.success !== true) {
    throw saleNotCompletedProblem(result, payload);
  }
}

function saleNotCompletedProblem(result, payload) {
  return new ApiProblem(
    422,
    'BRAINTREE_RECURRING_FAILED',
    safeResultMessage(result, 'Braintree did not complete the vaulted payment.'),
    payload
  );
}

// Turns an error from the sale into the answer to send. A refusal passes through.
// After the sale was requested, the error is recorded as an ambiguous outcome and
// the caller is told not to retry. Before that, the raw error goes to the route.
function saleFailure({ store, logger }, sale, error) {
  if (error instanceof ApiProblem) return error;

  logger.error('Recurring action error:', error?.name ?? 'Error');
  if (!sale.operationRequested || !sale.context || !sale.decision) return error;

  try {
    appendVaultedSaleFailure(store, {
      paymentType: sale.paymentType,
      transactionSource: sale.transactionSource,
      billingCycle: sale.billingCycle,
      context: sale.context,
      decision: sale.decision,
      threeDSecureVerification: sale.threeDSecureVerification,
      vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
    });
  } catch (auditError) {
    logger.error('Ambiguous action audit error:', auditError?.name ?? 'Error');
  }
  return new ApiProblem(
    502,
    'BRAINTREE_REQUEST_OUTCOME_UNKNOWN',
    'Braintree did not return a usable payment result. Do not retry until the Sandbox Control Panel has been checked.',
    {
      threeDSecureVerification: sale.threeDSecureVerification ?? null,
      vaultThreeDSecureVerification: sale.vaultThreeDSecureVerification,
      retrySafe: false,
    }
  );
}

module.exports = {
  runVaultedSale,
};
