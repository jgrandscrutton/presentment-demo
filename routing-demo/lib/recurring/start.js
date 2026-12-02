'use strict';

const crypto = require('node:crypto');

const {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeVaultResult,
  verifyVaultResult,
} = require('../braintree/result');
const { ApiProblem } = require('../http');
const { redact } = require('../inspector/redact');
const { appendRouteEvent, appendThreeDSecureBlockedEvent } = require('../audit/route');
const {
  appendStartFailure,
  appendSubscriptionEvent,
  appendTransactionEvent,
  appendVaultEvent,
} = require('../audit/recurring');
const {
  buildOrderId,
  normalizeCanonicalAmount,
  normalizeScenarioId,
  publicDecision,
} = require('../intent');
const { normalizeDeviceData } = require('../payments/device-data');
const { inspectNonceMethod } = require('../payments/nonce');
const {
  isSupportedPaymentMethod,
  resolvePaymentMethod,
} = require('../payments/payment-method');
const {
  combinedVerification,
  safeResultMessage,
  subscriptionVerification,
  transactionRouteVerification,
} = require('../verification');
const {
  subscriptionTransactionThreeDSecureVerification,
  vaultSetupThreeDSecureVerification,
} = require('../three-d-secure-evidence');
const { verifyThreeDSecure } = require('../three-d-secure');
const { bodyObject } = require('../values');
const {
  RECURRING_MODELS,
  requireAvailablePaymentMethod,
  requireResolvedRoute,
} = require('./authority');

const START_FIELDS = new Set([
  'scenarioId',
  'currency',
  'paymentType',
  'amount',
  'transactionMode',
  'expectedOutcome',
  'recurringModel',
  'planId',
  'paymentMethod',
  'nonce',
  'deviceData',
]);

function safeStartRequest(body, decision, amount, recurringModel, paymentMethod, plan) {
  return redact({
    scenarioId: normalizeScenarioId(body.scenarioId, null),
    currency: decision.intent.currency,
    paymentType: decision.intent.paymentType,
    amount,
    paymentMethod,
    transactionMode: 'submit_for_settlement',
    expectedOutcome: 'approved',
    recurringModel,
    ...(plan ? { planId: plan.id } : {}),
  });
}

function requirePaymentMethod(value) {
  const paymentMethod = resolvePaymentMethod(value);
  if (!isSupportedPaymentMethod(paymentMethod)) {
    throw new ApiProblem(
      400,
      'INVALID_PAYMENT_METHOD',
      'Choose a supported payment method.',
      { retrySafe: true }
    );
  }
  return paymentMethod;
}

// Inspects the one-use nonce and proves its method before any vault call.
function inspectStartNonce(client, nonce, expectedPaymentMethod) {
  return inspectNonceMethod({
    inspect: () => client.inspectPaymentMethodNonce({ paymentMethodNonce: nonce }),
    expectedPaymentMethod,
    onInspectionError: () => new ApiProblem(
      502,
      'PAYMENT_METHOD_INSPECTION_FAILED',
      'Braintree could not inspect the one-use payment method. No vault operation was requested.',
      { retrySafe: true }
    ),
    onUnverified: () => new ApiProblem(
      422,
      'PAYMENT_METHOD_TYPE_UNVERIFIED',
      'Braintree did not return unambiguous payment-method metadata. No vault operation was requested.',
      { retrySafe: true }
    ),
    onMismatch: () => new ApiProblem(
      422,
      'PAYMENT_METHOD_MISMATCH',
      'The tokenized payment method does not match the selected payment method. No vault operation was requested.',
      { retrySafe: true }
    ),
  });
}

function makeCustomerId(now, generateId) {
  const random = String(generateId()).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
  const timestamp = Number(now()).toString(36).replace(/[^A-Za-z0-9]/g, '');
  return `demo-${timestamp}-${random || crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`
    .slice(0, 36);
}

function extractPaymentMethodToken(vaultResult) {
  const customer = vaultResult?.customer;
  const candidates = [
    vaultResult?.paymentMethod,
    vaultResult?.creditCard,
    vaultResult?.paypalAccount,
    ...(Array.isArray(customer?.creditCards) ? customer.creditCards : []),
    ...(Array.isArray(customer?.paypalAccounts) ? customer.paypalAccounts : []),
    ...(Array.isArray(customer?.paymentMethods) ? customer.paymentMethods : []),
  ].filter((candidate) => candidate && typeof candidate === 'object');
  const selected = candidates.find(
    (candidate) => candidate.default === true &&
      typeof candidate.token === 'string' && candidate.token.trim() !== ''
  ) || candidates.find(
    (candidate) => typeof candidate.token === 'string' && candidate.token.trim() !== ''
  );
  return selected?.token?.trim() || null;
}

// Runs POST /api/demo/recurring/start. Returns the success payload. Every
// refusal is thrown as an ApiProblem. Other errors are raw so the route can
// apply the BRAINTREE_REQUEST_FAILED fallback.
async function runRecurringStart({
  gateway,
  catalog,
  store,
  logger,
  merchantId,
  now,
  generateId,
}, rawBody) {
  let routeContext;
  let vaultRequested = false;
  let billingRequested = false;
  let vaultEvent = null;
  let customerId = null;
  try {
    const body = bodyObject(rawBody);
    const unexpected = Object.keys(body).filter((field) => !START_FIELDS.has(field));
    if (unexpected.length > 0) {
      throw new ApiProblem(
        400,
        'INVALID_RECURRING_INPUT',
        'Only recurring intent, model, plan, amount, and a one-use payment nonce are accepted.',
        { retrySafe: true }
      );
    }
    if (String(body.paymentType || '').trim().toLowerCase().replace(/[-\s]+/g, '_') !== 'recurring') {
      throw new ApiProblem(400, 'RECURRING_ONLY', 'This endpoint only starts recurring payments.', {
        retrySafe: true,
      });
    }
    if (
      body.transactionMode !== undefined &&
      body.transactionMode !== 'submit_for_settlement'
    ) {
      throw new ApiProblem(
        400,
        'INVALID_TRANSACTION_MODE',
        'Recurring starts must submit for settlement.',
        { retrySafe: true }
      );
    }
    if (body.expectedOutcome !== undefined && body.expectedOutcome !== 'approved') {
      throw new ApiProblem(
        400,
        'INVALID_EXPECTED_OUTCOME',
        'Recurring starts use the approved Sandbox path.',
        { retrySafe: true }
      );
    }
    const recurringModel = typeof body.recurringModel === 'string'
      ? body.recurringModel.trim()
      : '';
    if (!RECURRING_MODELS.has(recurringModel)) {
      throw new ApiProblem(
        400,
        'INVALID_RECURRING_MODEL',
        'Choose merchant-managed recurring or Braintree Subscriptions.',
        { retrySafe: true }
      );
    }
    const paymentMethod = requirePaymentMethod(body.paymentMethod);
    // Device data goes to Braintree only. It stays out of safeStartRequest,
    // routeContext and every audit event.
    const deviceData = normalizeDeviceData(body.deviceData);
    if (typeof body.nonce !== 'string' || body.nonce.trim() === '') {
      throw new ApiProblem(
        400,
        'PAYMENT_METHOD_REQUIRED',
        'Approve or tokenize the selected Sandbox payment method before starting recurring billing.',
        { retrySafe: true }
      );
    }

    const service = catalog();
    const resolved = requireResolvedRoute(service, {
      currency: body.currency,
      paymentType: body.paymentType,
    });
    requireAvailablePaymentMethod(resolved.decision.account, paymentMethod);
    let plan = null;
    if (recurringModel === 'braintree_subscription') {
      try {
        plan = service.assertPlanForRoute(body.planId, resolved.decision.intent.currency);
      } catch (error) {
        if (error?.code === 'PLAN_CATALOG_UNAVAILABLE') {
          throw new ApiProblem(503, error.code, error.message, { retrySafe: true });
        }
        if (error?.code === 'PLAN_NOT_FOUND' || error?.code === 'PLAN_ROUTE_MISMATCH') {
          throw new ApiProblem(422, error.code, error.message, {
            retrySafe: true,
            technicalDetail: error.technicalDetail,
          });
        }
        throw new ApiProblem(
          400,
          'INVALID_PLAN',
          'Choose a discovered plan for the routed currency.',
          { retrySafe: true }
        );
      }
    }
    const amount = recurringModel === 'braintree_subscription'
      ? String(plan.price)
      : normalizeCanonicalAmount(body.amount, resolved.decision.intent.currency);
    const safeRequest = safeStartRequest(
      body,
      resolved.decision,
      amount,
      recurringModel,
      paymentMethod,
      plan
    );
    routeContext = {
      ...resolved,
      recurringModel,
      plan,
      amount,
      paymentMethod,
      safeRequest,
      scenarioId: safeRequest.scenarioId,
    };

    try {
      appendRouteEvent(store, {
        endpoint: 'recurring/start',
        safeRequest,
        decision: resolved.decision,
        includeRecurringFields: true,
      });
    } catch (error) {
      logger.error('Route audit persistence error:', error?.name ?? 'Error');
      throw new ApiProblem(
        503,
        'AUDIT_PERSISTENCE_FAILED',
        'The route was resolved, but its audit event could not be saved. No Braintree operation was requested.',
        { request: safeRequest, route: publicDecision(resolved.decision), retrySafe: true }
      );
    }

    const inspectedNonce = await inspectStartNonce(
      gateway(),
      body.nonce.trim(),
      paymentMethod
    );
    let threeDSecureVerification = verifyThreeDSecure({
      source: inspectedNonce,
      policy: resolved.decision.account.threeDSecurePolicy,
      paymentMethod,
    });
    if (paymentMethod === 'card') {
      threeDSecureVerification =
        vaultSetupThreeDSecureVerification(threeDSecureVerification);
      routeContext.vaultThreeDSecureVerification = threeDSecureVerification;
    }
    routeContext.threeDSecureVerification = threeDSecureVerification;
    if (!threeDSecureVerification.passed) {
      const missingAuthentication = !threeDSecureVerification.performed;
      let auditEventId = null;
      let audit = { persisted: true };
      try {
        auditEventId = appendThreeDSecureBlockedEvent(store, {
          endpoint: 'recurring/start',
          scenarioId: routeContext.scenarioId,
          decision: routeContext.decision,
          paymentMethod: routeContext.paymentMethod,
          amount: routeContext.amount,
          request: routeContext.safeRequest,
          verification: threeDSecureVerification,
          recurringModel: routeContext.recurringModel,
          planId: routeContext.plan?.id ?? null,
        }).id;
      } catch (error) {
        logger.error('3D Secure audit persistence error:', error?.name ?? 'Error');
        audit = {
          persisted: false,
          warning: 'The vault remained blocked, but its 3D Secure audit event could not be saved.',
        };
      }
      throw new ApiProblem(
        422,
        missingAuthentication
          ? 'THREE_D_SECURE_REQUIRED'
          : 'THREE_D_SECURE_AUTHENTICATION_FAILED',
        missingAuthentication
          ? 'This account requires a bank check (3D Secure) before saving the card. Complete the check, then try again. Nothing was saved.'
          : 'The bank check did not move fraud chargeback liability to the bank, which this account requires. Nothing was saved.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          threeDSecureVerification,
          auditEventId,
          audit,
          retrySafe: true,
        }
      );
    }
    if (
      recurringModel === 'braintree_subscription' &&
      paymentMethod === 'card' &&
      threeDSecureVerification.required
    ) {
      const vaultThreeDSecureVerification =
        routeContext.vaultThreeDSecureVerification;
      throw new ApiProblem(
        422,
        'THREE_D_SECURE_SUBSCRIPTION_REAUTH_REQUIRED',
        'This required-3D-Secure route cannot safely carry a one-use authentication through vaulting into Braintree Subscription.create. Choose merchant-managed recurring or a route where 3D Secure is optional; no customer or subscription was requested.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          threeDSecureVerification: vaultThreeDSecureVerification,
          retrySafe: true,
        }
      );
    }
    customerId = makeCustomerId(now, generateId);
    vaultRequested = true;
    const rawVaultResult = await gateway().createVaultedCustomer({
      customerId,
      paymentMethodNonce: body.nonce.trim(),
      merchantAccountId: resolved.decision.account.merchantAccountId,
      paymentMethod,
      ...(deviceData ? { deviceData } : {}),
    });
    const vaultSummary = summarizeVaultResult(rawVaultResult);
    const vaultVerification = verifyVaultResult(
      rawVaultResult,
      resolved.decision.account,
      paymentMethod
    );

    try {
      vaultEvent = appendVaultEvent(
        store,
        routeContext,
        rawVaultResult,
        vaultVerification,
        customerId
      );
    } catch (error) {
      logger.error('Vault audit persistence error:', error?.name ?? 'Error');
      throw new ApiProblem(
        503,
        'AUDIT_PERSISTENCE_FAILED',
        'Braintree returned a vault result, but its audit event could not be saved. No billing operation was requested; do not retry the vault blindly.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          retrySafe: false,
        }
      );
    }
    if (rawVaultResult?.success !== true) {
      throw new ApiProblem(
        422,
        'VAULT_CREATION_FAILED',
        vaultSummary.message || 'Braintree did not vault the payment method.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }
    if (!vaultVerification.passed) {
      throw new ApiProblem(
        502,
        paymentMethod === 'card'
          ? 'ROUTE_VERIFICATION_FAILED'
          : 'VAULT_VERIFICATION_FAILED',
        paymentMethod === 'card'
          ? 'The vault verification did not match the resolved merchant account and currency. No billing operation was requested.'
          : 'Braintree did not return proof of the selected vaulted payment method. No billing operation was requested.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }

    if (recurringModel === 'merchant_managed') {
      const operationContext = {
        ...routeContext,
        customerId,
        vaultEventId: vaultEvent.id,
      };
      billingRequested = true;
      const result = await gateway().createSale({
        merchantAccountId: resolved.decision.account.merchantAccountId,
        amount,
        customerId,
        orderId: buildOrderId(
          'demo-recurring-first',
          normalizeScenarioId(safeRequest.scenarioId, null),
          now,
          generateId
        ),
        submitForSettlement: true,
        transactionSource: 'recurring_first',
        ...(deviceData ? { deviceData } : {}),
      });
      const routeVerification = transactionRouteVerification(
        result,
        resolved.decision.account,
        paymentMethod
      );
      const verification = combinedVerification(
        vaultVerification,
        routeVerification,
        'first recurring transaction'
      );
      let auditEventId = null;
      let audit = { persisted: true };
      try {
        auditEventId = appendTransactionEvent({
          store,
          context: operationContext,
          result,
          verification,
          transactionSource: 'recurring_first',
          billingCycle: 'first',
          endpoint: 'recurring/start',
        }).id;
      } catch (error) {
        logger.error('Transaction audit persistence error:', error?.name ?? 'Error');
        audit = {
          persisted: false,
          warning:
            'Braintree returned the first recurring result, but the local audit event could not be saved. Do not retry or run a follow-up action.',
        };
      }
      const payload = {
        success: result?.success === true && verification.passed,
        request: safeRequest,
        route: publicDecision(resolved.decision),
        recurringModel,
        transactionSource: 'recurring_first',
        vaultResult: vaultSummary,
        vaultVerification,
        threeDSecureVerification,
        vaultThreeDSecureVerification:
          routeContext.vaultThreeDSecureVerification ?? null,
        braintreeResult: summarizeGatewayResult(result),
        verification,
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

    const paymentMethodToken = extractPaymentMethodToken(rawVaultResult);
    if (!paymentMethodToken) {
      throw new ApiProblem(
        502,
        'VAULT_TOKEN_UNAVAILABLE',
        'Braintree vaulted the payment method but did not return a usable server-side reference. No subscription was requested.',
        {
          request: safeRequest,
          route: publicDecision(resolved.decision),
          vaultResult: vaultSummary,
          verification: vaultVerification,
          threeDSecureVerification,
          auditEventId: vaultEvent.id,
          retrySafe: false,
        }
      );
    }
    const vaultThreeDSecureVerification =
      routeContext.vaultThreeDSecureVerification ||
      vaultSetupThreeDSecureVerification(threeDSecureVerification);
    const subscriptionThreeDSecureVerification =
      subscriptionTransactionThreeDSecureVerification({
        policy: resolved.decision.account.threeDSecurePolicy,
        paymentMethod,
      });
    routeContext.vaultThreeDSecureVerification = vaultThreeDSecureVerification;
    routeContext.threeDSecureVerification = subscriptionThreeDSecureVerification;
    billingRequested = true;
    const result = await gateway().createSubscription({
      merchantAccountId: resolved.decision.account.merchantAccountId,
      paymentMethodToken,
      planId: plan.id,
    });
    const routeVerification = subscriptionVerification(
      result,
      resolved.decision.account,
      plan.id,
      paymentMethod
    );
    const verification = combinedVerification(
      vaultVerification,
      routeVerification,
      'subscription'
    );
    const subscription = summarizeSubscription(result);
    const subscriptionContext = {
      scenarioId: safeRequest.scenarioId,
      currency: resolved.decision.intent.currency,
      merchantAccountId: resolved.decision.account.merchantAccountId,
      amount: plan.price,
      customerId,
      vaultEventId: vaultEvent.id,
      planId: plan.id,
      paymentMethod,
      threeDSecureVerification: subscriptionThreeDSecureVerification,
      vaultThreeDSecureVerification,
    };
    let auditEventId = null;
    let audit = { persisted: true };
    try {
      auditEventId = appendSubscriptionEvent({
        store,
        context: subscriptionContext,
        result,
        verification,
        endpoint: 'recurring/start',
      }).id;
    } catch (error) {
      logger.error('Subscription audit persistence error:', error?.name ?? 'Error');
      audit = {
        persisted: false,
        warning:
          'Braintree returned a subscription result, but the local audit event could not be saved. Do not retry or run a follow-up action.',
      };
    }
    const payload = {
      success: result?.success === true && verification.passed,
      request: safeRequest,
      route: publicDecision(resolved.decision),
      recurringModel,
      transactionSource: null,
      scheduleOwner: 'braintree',
      vaultResult: vaultSummary,
      vaultVerification,
      threeDSecureVerification: subscriptionThreeDSecureVerification,
      vaultThreeDSecureVerification,
      subscription,
      verification,
      controlPanelUrl: buildSandboxSubscriptionUrl(merchantId, subscription?.id),
      auditEventId,
      audit,
      retrySafe: false,
    };
    if (result?.success !== true && !subscription) {
      throw new ApiProblem(
        422,
        'BRAINTREE_SUBSCRIPTION_FAILED',
        safeResultMessage(result, 'Braintree did not create the subscription.'),
        payload
      );
    }
    if (!verification.passed) {
      throw new ApiProblem(
        502,
        'ROUTE_VERIFICATION_FAILED',
        'Braintree returned the subscription on a different merchant account, currency, or plan. Do not retry.',
        payload
      );
    }
    if (result?.success !== true) {
      throw new ApiProblem(
        422,
        'BRAINTREE_SUBSCRIPTION_FAILED',
        safeResultMessage(result, 'Braintree did not create the subscription.'),
        payload
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiProblem) throw error;

    logger.error('Recurring start error:', error?.name ?? 'Error');
    if (routeContext && (vaultRequested || billingRequested)) {
      try {
        appendStartFailure(store, routeContext, {
          vaultEvent,
          customerId,
          billingRequested,
          error,
        });
      } catch (auditError) {
        logger.error('Ambiguous start audit error:', auditError?.name ?? 'Error');
      }
      throw new ApiProblem(
        502,
        'BRAINTREE_REQUEST_OUTCOME_UNKNOWN',
        'Braintree did not return a usable result. Do not retry until the Sandbox Control Panel has been checked.',
        {
          request: routeContext.safeRequest,
          route: publicDecision(routeContext.decision),
          threeDSecureVerification:
            routeContext.threeDSecureVerification ?? null,
          vaultThreeDSecureVerification:
            routeContext.vaultThreeDSecureVerification ?? null,
          retrySafe: false,
        }
      );
    }
    throw error;
  }
}

module.exports = {
  runRecurringStart,
};
