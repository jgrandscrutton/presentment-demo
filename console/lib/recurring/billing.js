'use strict';

// Vaulted sales for recurring billing: the next merchant-managed cycle and a
// one-time charge on a saved method. Both start from a trusted recurring root
// (recurring/authority.js). Used by routes/recurring-api.js.

const {
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { normalizeDeviceData } = require('../payments/device-data');
const { bodyObject } = require('../values');
const { appendTransactionEvent, appendVaultedSaleFailure } = require('../audit/recurring');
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
  let context;
  let decision;
  let threeDSecureVerification;
  let vaultThreeDSecureVerification = null;
  let operationRequested = false;
  let deviceData = null;
  try {
    // Only the one-time action may carry device data, and only that field.
    assertNoActionBody(
      body,
      paymentType === 'one_time' ? { allowedFields: ['deviceData'] } : {}
    );
    deviceData = paymentType === 'one_time'
      ? normalizeDeviceData(bodyObject(body).deviceData)
      : null;
    context = requireRecurringRoot(eventId, catalog(), store, {
      ...(paymentType === 'recurring' ? { model: 'merchant_managed' } : {}),
      allowSubscription: paymentType === 'one_time',
      requireSetupEvidence: paymentType === 'recurring',
    });
    // A one-time charge on a saved PayPal account needs device data from the
    // Braintree Data Collector. Without it, keep the existing refusal.
    if (paymentType === 'one_time' && context.paymentMethod === 'paypal' && !deviceData) {
      throw new ApiProblem(
        422,
        'PAYPAL_VAULT_ONE_TIME_UNSUPPORTED',
        'This demo does not run a non-recurring PayPal vault charge without device-data collection.',
        { retrySafe: true }
      );
    }
    decision = resolveRoute({ currency: context.currency, paymentType }, context.accounts);
    if (!decision.matched) {
      throw new ApiProblem(422, 'NO_ROUTE', decision.reason, {
        route: publicDecision(decision),
        retrySafe: true,
      });
    }
    requireAvailablePaymentMethod(decision.account, context.paymentMethod);
    const persistedThreeDSecureVerification = verifyThreeDSecure({
      source: context.vaultThreeDSecureVerification ||
        context.threeDSecureVerification,
      policy: decision.account.threeDSecurePolicy,
      paymentMethod: context.paymentMethod,
    });
    if (paymentType === 'one_time') {
      vaultThreeDSecureVerification =
        vaultSetupThreeDSecureVerification(persistedThreeDSecureVerification);
      threeDSecureVerification = vaultedOneTimeThreeDSecureVerification({
        policy: decision.account.threeDSecurePolicy,
        paymentMethod: context.paymentMethod,
      });
      if (threeDSecureVerification.required) {
        throw new ApiProblem(
          422,
          'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED',
          'This one-time route requires a fresh 3D Secure authentication. Historical recurring-setup evidence cannot authorize a new charge; start a fresh checkout on this route. No transaction was requested.',
          {
            route: publicDecision(decision),
            threeDSecureVerification,
            vaultThreeDSecureVerification,
            retrySafe: true,
          }
        );
      }
    } else {
      threeDSecureVerification = context.paymentMethod === 'card'
        ? vaultSetupThreeDSecureVerification(persistedThreeDSecureVerification)
        : persistedThreeDSecureVerification;
      vaultThreeDSecureVerification = context.paymentMethod === 'card'
        ? threeDSecureVerification
        : null;
    }
    if (!threeDSecureVerification.passed) {
      throw new ApiProblem(
        422,
        'THREE_D_SECURE_REQUIRED_FOR_TARGET',
        'The newly selected account requires 3D Secure proof that is not present on this vaulted payment method. Start a fresh checkout on that route; no transaction was requested.',
        {
          route: publicDecision(decision),
          threeDSecureVerification,
          vaultThreeDSecureVerification,
          retrySafe: true,
        }
      );
    }
    const operationContext = {
      decision,
      scenarioId: context.scenarioId,
      amount: context.amount,
      recurringModel: context.recurringModel,
      customerId: context.customerId,
      vaultEventId: context.vaultEventId,
      paymentMethod: context.paymentMethod,
      threeDSecureVerification,
      vaultThreeDSecureVerification,
    };
    const request = {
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
    operationRequested = true;
    const result = await gateway().createSale(request);
    const verification = transactionRouteVerification(
      result,
      decision.account,
      context.paymentMethod
    );
    const { auditEventId, audit } = recordAuditEvent(
      logger,
      'Recurring action audit error:',
      () => appendTransactionEvent({
        store,
        context: operationContext,
        result,
        verification,
        transactionSource,
        billingCycle,
        endpoint: paymentType === 'recurring'
          ? 'recurring/events/next-cycle'
          : 'recurring/events/one-time',
        relatedEventId: context.root.id,
      }),
      'Braintree returned the payment result, but the local audit event could not be saved. Do not retry.'
    );
    const payload = {
      success: result?.success === true && verification.passed,
      route: publicDecision(decision),
      recurringModel: context.recurringModel,
      paymentMethod: context.paymentMethod,
      transactionSource: transactionSource || null,
      ...(transactionSource ? {} : { vaultUsage: 'one_time_from_vault' }),
      braintreeResult: summarizeGatewayResult(result),
      verification,
      threeDSecureVerification,
      vaultThreeDSecureVerification,
      transactionStatus: result?.transaction?.status ?? null,
      controlPanelUrl: buildSandboxTransactionUrl(merchantId, result?.transaction?.id),
      auditEventId,
      audit,
      retrySafe: false,
    };
    if (result?.success !== true && !result?.transaction) {
      throw new ApiProblem(
        422,
        'BRAINTREE_RECURRING_FAILED',
        safeResultMessage(result, 'Braintree did not complete the vaulted payment.'),
        payload
      );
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
      throw new ApiProblem(
        422,
        'BRAINTREE_RECURRING_FAILED',
        safeResultMessage(result, 'Braintree did not complete the vaulted payment.'),
        payload
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiProblem) throw error;
    logger.error('Recurring action error:', error?.name ?? 'Error');
    if (operationRequested && context && decision) {
      try {
        appendVaultedSaleFailure(store, {
          paymentType,
          transactionSource,
          billingCycle,
          context,
          decision,
          threeDSecureVerification,
          vaultThreeDSecureVerification,
        });
      } catch (auditError) {
        logger.error('Ambiguous action audit error:', auditError?.name ?? 'Error');
      }
      throw new ApiProblem(
        502,
        'BRAINTREE_REQUEST_OUTCOME_UNKNOWN',
        'Braintree did not return a usable payment result. Do not retry until the Sandbox Control Panel has been checked.',
        {
          threeDSecureVerification: threeDSecureVerification ?? null,
          vaultThreeDSecureVerification,
          retrySafe: false,
        }
      );
    }
    throw error;
  }
}

module.exports = {
  runVaultedSale,
};
