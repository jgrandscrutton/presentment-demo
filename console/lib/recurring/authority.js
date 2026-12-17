'use strict';

// Trusted context for recurring follow-up actions: the original recurring
// event, its catalog and gateway identity, its route and its 3D Secure evidence.
// Every failure is an ApiProblem with retrySafe. Used by recurring/start,
// billing and actions. requireRecurringRoot reads top to bottom: the event is
// found and shaped, its route and customer are checked, then its payment method
// and 3D Secure evidence are read.

const { getDemoAmount } = require('../money/demo-fx');
const { ApiProblem } = require('../http');
const { activeAccount } = require('../catalog-access');
const {
  accountSupportsPaymentMethod,
  isSupportedPaymentMethod,
} = require('../payments/payment-method-rules');
const {
  paymentMethodFromInstrumentType,
  normalizePaymentMethod,
} = require('../payment-methods');
const { publicDecision, normalizeCanonicalAmount } = require('../intent');
const { resolveRoute } = require('../routing/resolve-route');
const { recurringThreeDSecureEvidence } = require('../three-d-secure-evidence');
const { requireCatalogState, requireRootEvent } = require('../root-events');
const { bodyObject } = require('../values');

const RECURRING_MODELS = new Set([
  'merchant_managed',
  'braintree_subscription',
]);

// Catalog gate for recurring reads: an ok state and a discovered account list.
// The 'before continuing' message is the fallback when the state has none.
function requireCatalog(service) {
  return requireCatalogState(service, {
    message: 'Merchant account discovery is unavailable. Refresh the gateway catalog before continuing.',
    retrySafe: true,
    requireAccountsArray: true,
    preferStateErrorMessage: true,
    loadAccounts: true,
  });
}

// The matched account must still allow the requested payment method.
function requireAvailablePaymentMethod(account, paymentMethod) {
  if (accountSupportsPaymentMethod(account, paymentMethod)) return;
  throw new ApiProblem(
    422,
    'PAYMENT_METHOD_UNAVAILABLE',
    `The selected route does not allow ${paymentMethod === 'paypal' ? 'PayPal' : 'card'} payments.`,
    { retrySafe: true }
  );
}

// Resolves a route for a recurring intent. A non-matching route is refused
// with NO_ROUTE, or INVALID_RECURRING_INTENT when the intent itself is invalid.
function requireResolvedRoute(service, intent) {
  const { state, accounts } = requireCatalog(service);
  const decision = resolveRoute(intent, accounts);
  if (!decision.matched) {
    const invalidIntent = !decision.intent.currency || !decision.intent.paymentType;
    throw new ApiProblem(
      invalidIntent ? 400 : 422,
      invalidIntent ? 'INVALID_RECURRING_INTENT' : 'NO_ROUTE',
      decision.reason,
      { route: publicDecision(decision), retrySafe: true }
    );
  }
  return { state, accounts, decision };
}

// A follow-up action must not carry any caller-supplied authority.
// `allowedFields` admits only named non-authority fields (device data for the
// vaulted one-time action). Everything else is still refused.
function assertNoActionBody(rawBody, { allowedFields = [] } = {}) {
  const body = bodyObject(rawBody);
  const unexpected = Object.keys(body).filter((field) => !allowedFields.includes(field));
  if (unexpected.length > 0) {
    throw new ApiProblem(
      400,
      'UNEXPECTED_RECURRING_ACTION_INPUT',
      'Customer, subscription, transaction, amount, and merchant-account authority comes from the trusted audit event.',
      { retrySafe: true }
    );
  }
}

// Shape rules for an original recurring event: the right type and model, a
// completed stage-3 start, and no follow-up linkage.
function assertRecurringRootShape(root, { model, allowSubscription }) {
  const validType = root.type === 'transaction' || (allowSubscription && root.type === 'subscription');
  if (
    !validType ||
    root.stage !== 3 ||
    root.relatedEventId ||
    !RECURRING_MODELS.has(root.recurringModel) ||
    (model && root.recurringModel !== model)
  ) {
    throw new ApiProblem(
      409,
      'ROOT_RECURRING_EVENT_REQUIRED',
      'This action needs an original verified recurring payment. Start a new recurring payment first.',
      { retrySafe: true }
    );
  }
  if (root.outcome !== 'succeeded') {
    throw new ApiProblem(
      409,
      'RECURRING_START_NOT_SUCCESSFUL',
      'Follow-up actions require a successfully completed recurring start.',
      { retrySafe: true }
    );
  }
  if (
    root.type === 'transaction' &&
    (root.billingCycle !== 'first' || root.transactionSource !== 'recurring_first')
  ) {
    throw new ApiProblem(
      409,
      'ROOT_RECURRING_EVENT_REQUIRED',
      'Follow-up actions require the original successful first-cycle event.',
      { retrySafe: true }
    );
  }
}

// The original route must have been verified when it was started, and its
// response must name the same merchant account the route resolved.
function requireVerifiedRootRoute(root) {
  if (
    root.verified === true &&
    typeof root.resolvedMerchantAccountId === 'string' &&
    (!root.responseMerchantAccountId ||
      root.responseMerchantAccountId === root.resolvedMerchantAccountId)
  ) {
    return;
  }
  throw new ApiProblem(
    409,
    'UNVERIFIED_ROUTE_READ_ONLY',
    'The original recurring route was not verified, so this event is read-only.',
    { retrySafe: true }
  );
}

function requireRootCustomerId(root) {
  if (typeof root.customerId === 'string' && /^demo-[A-Za-z0-9_-]{1,31}$/.test(root.customerId)) {
    return;
  }
  throw new ApiProblem(
    409,
    'PERSISTED_RECURRING_CONTEXT_INVALID',
    'The recurring event does not contain a valid demo customer reference.',
    { retrySafe: true }
  );
}

function requireRootCurrency(root) {
  const currency = typeof root.currency === 'string'
    ? root.currency.trim().toUpperCase()
    : String(root.intent?.currency || '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(currency)) return currency;
  throw new ApiProblem(
    409,
    'PERSISTED_RECURRING_CONTEXT_INVALID',
    'The recurring event does not contain a valid currency.',
    { retrySafe: true }
  );
}

// The merchant account the original start used must still be active for the
// event's currency.
function requireActiveRootAccount(service, root, currency) {
  const originalAccount = activeAccount(service, root.resolvedMerchantAccountId);
  if (originalAccount && originalAccount.currency === currency) return originalAccount;
  throw new ApiProblem(
    409,
    'MERCHANT_ACCOUNT_INACTIVE',
    'The original merchant account is no longer an active account for this currency.',
    { retrySafe: true }
  );
}

function requireRootPaymentMethod(root, originalAccount) {
  const paymentMethod = normalizePaymentMethod(root.paymentMethod) ||
    normalizePaymentMethod(root.paymentMethodType) ||
    paymentMethodFromInstrumentType(root.paymentMethodType);
  if (!isSupportedPaymentMethod(paymentMethod)) {
    throw new ApiProblem(
      409,
      'PERSISTED_RECURRING_CONTEXT_INVALID',
      'The recurring event does not contain a supported payment-method reference.',
      { retrySafe: true }
    );
  }
  if (!accountSupportsPaymentMethod(originalAccount, paymentMethod)) {
    throw new ApiProblem(
      409,
      'PAYMENT_METHOD_UNAVAILABLE',
      'The original merchant account no longer allows this payment method.',
      { retrySafe: true }
    );
  }
  return paymentMethod;
}

// A subscription's amount is the current demo price for its currency. A
// transaction's amount is the one it was recorded with.
function rootAmount(root, currency, requireAmount) {
  if (!requireAmount) return root.amount ?? null;
  return root.type === 'subscription'
    ? getDemoAmount(currency)
    : normalizeCanonicalAmount(root.amount, currency);
}

// Resolves an original recurring audit event into the trusted context for a
// follow-up action. Every failure is an ApiProblem with retrySafe:true.
function requireRecurringRoot(
  eventId,
  service,
  store,
  {
    model,
    allowSubscription = false,
    requireAmount = true,
    requireSetupEvidence = true,
  } = {}
) {
  const { event: root, state, accounts } = requireRootEvent(eventId, service, store, {
    noun: 'recurring audit event',
    retrySafe: true,
    checkShape: (event) => assertRecurringRootShape(event, { model, allowSubscription }),
    readCatalog: requireCatalog,
    legacy: { message: 'This legacy event is read-only.' },
    historicalMessage: 'This recurring event belongs to a different gateway configuration and is read-only.',
  });
  requireVerifiedRootRoute(root);
  requireRootCustomerId(root);
  const currency = requireRootCurrency(root);
  const originalAccount = requireActiveRootAccount(service, root, currency);
  const paymentMethod = requireRootPaymentMethod(root, originalAccount);
  const amount = rootAmount(root, currency, requireAmount);
  const {
    threeDSecureVerification,
    vaultThreeDSecureVerification,
  } = recurringThreeDSecureEvidence(root, originalAccount, paymentMethod);
  if (requireSetupEvidence && !threeDSecureVerification.passed) {
    throw new ApiProblem(
      409,
      'THREE_D_SECURE_EVIDENCE_REQUIRED',
      'The original recurring setup does not contain the 3D Secure proof now required by this route, so this event is read-only.',
      { retrySafe: true }
    );
  }

  return {
    root,
    state,
    accounts,
    originalAccount,
    currency,
    amount,
    customerId: root.customerId,
    vaultEventId: root.vaultEventId,
    scenarioId: root.scenarioId || 'manual',
    recurringModel: root.recurringModel,
    paymentMethod,
    threeDSecureVerification,
    vaultThreeDSecureVerification,
  };
}

// Subscription roots add the subscription ID and plan ID the cancel and status
// routes need. Every failure is an ApiProblem.
function requireSubscriptionRoot(eventId, service, store) {
  const context = requireRecurringRoot(eventId, service, store, {
    model: 'braintree_subscription',
    allowSubscription: true,
    requireAmount: false,
    requireSetupEvidence: false,
  });
  if (
    context.root.type !== 'subscription' ||
    typeof context.root.subscriptionId !== 'string' ||
    context.root.subscriptionId.trim() === '' ||
    typeof context.root.planId !== 'string' ||
    context.root.planId.trim() === ''
  ) {
    throw new ApiProblem(
      409,
      'ROOT_SUBSCRIPTION_EVENT_REQUIRED',
      'This action requires an original verified subscription event.',
      { retrySafe: true }
    );
  }
  return {
    ...context,
    merchantAccountId: context.originalAccount.merchantAccountId,
    subscriptionId: context.root.subscriptionId.trim(),
    planId: context.root.planId.trim(),
  };
}

module.exports = {
  RECURRING_MODELS,
  assertNoActionBody,
  requireAvailablePaymentMethod,
  requireRecurringRoot,
  requireResolvedRoute,
  requireSubscriptionRoot,
};
