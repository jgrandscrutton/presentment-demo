'use strict';

// Sandbox check of recurring payments: a vaulted customer and merchant-managed
// recurring sales for each currency that has both a recurring and a one-time route,
// plus a Braintree subscription that is created, viewed and canceled when a compatible
// plan exists. Run it by hand with `npm run demo:verify:recurring`: it creates Sandbox
// customers, transactions and a subscription.

// Load .env before the console modules resolve their settings, but only when run
// as a script. Tests require this module, and must never read a developer's .env.
if (require.main === module) {
  require('dotenv').config({ path: require('node:path').join(__dirname, '..', '..', '.env'), quiet: true });
}

const crypto = require('node:crypto');

const { getGatewayClient } = require('../lib/braintree/gateway');
const {
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeVaultResult,
  verifyMerchantAccount,
  verifySubscriptionRoute,
  verifyVaultResult,
} = require('../lib/braintree/result');
const { getVerificationAmount } = require('../lib/money/demo-fx');
const { append: appendStoredEvent } = require('../lib/events/store');
const { redact } = require('../lib/inspector/redact');
const { resolveRoute } = require('../lib/routing/resolve-route');
const {
  configuredCredentialValues,
  createSecretRegistry,
  discoverRuntimeCatalog,
  printTable,
} = require('./sandbox-verifier-common');

const SOURCE = 'demo:verify:recurring';
const pendingGatewayMutations = new Set();
const secrets = createSecretRegistry(['fake-valid-nonce']);

// Remember the configured credentials so that they are redacted from output. Called
// when the script runs, so requiring this module (as the tests do) never reads the
// environment.
function rememberConfiguredCredentials() {
  for (const value of configuredCredentialValues()) {
    secrets.add(value);
  }
}

// Records a request that may reach Braintree before its outcome is known. The entry
// is removed once the audit event has been saved (see appendAuditedMutation).
function beginGatewayMutation(details, operation) {
  const pending = { ...details };
  pendingGatewayMutations.add(pending);

  return Promise.resolve()
    .then(operation)
    .then((result) => {
      pending.braintreeId =
        result?.transaction?.id ??
        result?.subscription?.id ??
        result?.id ??
        pending.braintreeId ??
        null;
      return { pending, result };
    });
}

function appendAuditedMutation(
  pending,
  event,
  { outcomeKnown = true, appendEvent = appendStoredEvent } = {}
) {
  let stored;
  try {
    stored = appendEvent(event);
  } catch (error) {
    throw new Error(
      `Braintree may have completed ${pending.label}, but its recurring-verification audit event ` +
      'could not be saved. Do not repeat this operation until the Sandbox Control Panel has been checked.',
      { cause: error }
    );
  }

  if (outcomeKnown) pendingGatewayMutations.delete(pending);
  return stored;
}

function describePendingGatewayMutations() {
  if (pendingGatewayMutations.size === 0) return null;

  const operations = [...pendingGatewayMutations].map((pending) => {
    const identity = pending.braintreeId
      ? ` Braintree ID: ${pending.braintreeId}.`
      : pending.reference
        ? ` Reference: ${pending.reference}.`
        : '';
    return `${pending.label}.${identity}`;
  });

  return (
    'One or more requests may have reached Braintree without a complete local audit: ' +
    `${operations.join(' ')} Inspect them in the Sandbox Control Panel before rerunning.`
  );
}

function appendRouteEvent({
  decision,
  scenarioId,
  amount = null,
  appendEvent = appendStoredEvent,
}) {
  return appendEvent({
    type: 'route_resolution',
    stage: 3,
    source: SOURCE,
    scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    paymentMethodType: 'credit_card',
    amount,
    currency: decision.intent.currency,
    outcome: 'matched',
    route: decision,
  });
}

function resultMessage(summary, fallback) {
  return typeof summary?.message === 'string' && summary.message.trim() !== ''
    ? summary.message
    : fallback;
}

function isCanceledSubscription(summary) {
  return String(summary?.status || '').toLowerCase() === 'canceled';
}

function findVaultedPaymentMethod(result) {
  const customer = result?.customer;
  const methods = [
    ...(Array.isArray(customer?.creditCards) ? customer.creditCards : []),
    ...(Array.isArray(customer?.paymentMethods) ? customer.paymentMethods : []),
  ].filter((method) => method && typeof method === 'object');
  const method = methods.find((candidate) => candidate.default === true) || methods[0];

  if (typeof method?.token !== 'string' || method.token.trim() === '') {
    throw new Error('Braintree did not return a reusable payment method for the verified customer.');
  }

  secrets.add(method.token);
  return method;
}

function requireSuccessfulTransaction(result, decision, label) {
  const summary = summarizeGatewayResult(result);
  if (result?.success !== true || !result?.transaction) {
    throw new Error(
      `${label} failed: ${resultMessage(summary, 'Braintree returned no successful transaction.')}`
    );
  }

  const routeVerification = verifyMerchantAccount(
    result,
    decision.account.merchantAccountId
  );
  if (!routeVerification.passed) {
    throw new Error(
      `${label} route mismatch: expected ${routeVerification.expectedMerchantAccountId}, ` +
      `received ${routeVerification.actualMerchantAccountId || 'no merchant account ID'}.`
    );
  }

  if (result.transaction.currencyIsoCode !== decision.intent.currency) {
    throw new Error(
      `${label} currency mismatch: expected ${decision.intent.currency}, ` +
      `received ${result.transaction.currencyIsoCode || 'no currency'}.`
    );
  }

  return { routeVerification, summary };
}

// Currencies that have both an active recurring route and an active one-time route.
// A currency whose two routes use different merchant accounts ("split") and one with
// a compatible subscription plan rank first.
function sharedVaultCandidates(accounts, plans) {
  const currencies = [...new Set(accounts.map((account) => account.currency))];
  const planCurrencies = new Set(plans.map((plan) => plan.currency));

  return currencies
    .map((currency) => {
      const recurring = resolveRoute({ currency, paymentType: 'recurring' }, accounts);
      const oneTime = resolveRoute({ currency, paymentType: 'one_time' }, accounts);
      if (!recurring.matched || !oneTime.matched) return null;

      return {
        currency,
        recurring,
        oneTime,
        split:
          recurring.account.merchantAccountId !== oneTime.account.merchantAccountId,
        hasPlan: planCurrencies.has(currency),
        isDefault: Boolean(
          recurring.account.isDefault || oneTime.account.isDefault
        ),
      };
    })
    .filter(Boolean)
    .sort((left, right) => {
      const leftScore = (left.split ? 100 : 0) + (left.hasPlan ? 10 : 0) +
        (left.isDefault ? 1 : 0);
      const rightScore = (right.split ? 100 : 0) + (right.hasPlan ? 10 : 0) +
        (right.isDefault ? 1 : 0);
      return rightScore - leftScore || left.currency.localeCompare(right.currency);
    });
}

function selectSubscriptionPlan(plans, accounts, preferredCurrency) {
  return plans
    .map((plan) => ({
      plan,
      decision: resolveRoute(
        { currency: plan.currency, paymentType: 'recurring' },
        accounts
      ),
    }))
    .filter((candidate) => candidate.decision.matched)
    .sort((left, right) => {
      const leftPreferred = left.plan.currency === preferredCurrency ? 1 : 0;
      const rightPreferred = right.plan.currency === preferredCurrency ? 1 : 0;
      return rightPreferred - leftPreferred || left.plan.id.localeCompare(right.plan.id);
    })[0] || null;
}

async function createVerifiedVault({
  gateway,
  decision,
  customerId,
  scenarioId,
  appendEvent = appendStoredEvent,
}) {
  appendRouteEvent({ decision, scenarioId, appendEvent });
  const mutation = await beginGatewayMutation({
    label: 'verified customer creation',
    reference: `customer ${customerId}`,
  }, () => gateway.createVaultedCustomer({
    customerId,
    paymentMethodNonce: 'fake-valid-nonce',
    merchantAccountId: decision.account.merchantAccountId,
  }));

  const summary = summarizeVaultResult(mutation.result);
  const verification = verifyVaultResult(mutation.result, decision.account);
  const event = appendAuditedMutation(mutation.pending, {
    type: 'vault',
    stage: 3,
    source: SOURCE,
    scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: verification.actualMerchantAccountId,
    verified: verification.passed,
    paymentMethodType: 'credit_card',
    amount: summary.verification?.amount ?? null,
    currency: verification.actualCurrency ?? decision.intent.currency,
    outcome: mutation.result?.success === true && verification.passed
      ? 'succeeded'
      : 'failed',
    customerId,
    request: {
      customerId,
      verifyCard: true,
      verificationMerchantAccountId: decision.account.merchantAccountId,
    },
    response: summary,
    verification,
  }, { appendEvent });

  if (mutation.result?.success !== true) {
    throw new Error(
      `Vault creation failed: ${resultMessage(summary, 'Braintree rejected the customer.')}`
    );
  }
  if (!verification.passed) {
    throw new Error(
      'Vault verification did not return verified status on the resolved merchant account and currency.'
    );
  }

  return {
    customerId,
    event,
    paymentMethod: findVaultedPaymentMethod(mutation.result),
    summary,
    verification,
  };
}

async function createVerifiedTransaction({
  gateway,
  decision,
  customerId,
  vaultEventId,
  scenarioId,
  amount,
  transactionSource,
  recurringModel,
  billingCycle,
  orderId,
  label,
  relatedEventId = null,
  appendEvent = appendStoredEvent,
}) {
  appendRouteEvent({ decision, scenarioId, amount, appendEvent });
  const mutation = await beginGatewayMutation({
    label,
    reference: `order ${orderId}`,
  }, () => gateway.createSale({
    merchantAccountId: decision.account.merchantAccountId,
    amount,
    customerId,
    orderId,
    submitForSettlement: true,
    ...(transactionSource ? { transactionSource } : {}),
  }));

  const summary = summarizeGatewayResult(mutation.result);
  const routeVerification = verifyMerchantAccount(
    mutation.result,
    decision.account.merchantAccountId
  );
  const currencyMatched =
    mutation.result?.transaction?.currencyIsoCode === decision.intent.currency;
  const verified = routeVerification.passed && currencyMatched;
  const event = appendAuditedMutation(mutation.pending, {
    type: 'transaction',
    stage: 3,
    source: SOURCE,
    scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId:
      mutation.result?.transaction?.merchantAccountId ?? null,
    verified,
    paymentMethodType:
      mutation.result?.transaction?.paymentInstrumentType ?? 'credit_card',
    amount: mutation.result?.transaction?.amount ?? amount,
    currency:
      mutation.result?.transaction?.currencyIsoCode ?? decision.intent.currency,
    outcome: mutation.result?.success === true && verified ? 'succeeded' : 'failed',
    transactionStatus: mutation.result?.transaction?.status ?? null,
    transactionSource: transactionSource ?? null,
    recurringModel,
    billingCycle,
    customerId,
    vaultEventId,
    braintreeId: mutation.result?.transaction?.id ?? null,
    relatedEventId,
    request: {
      customerId,
      submitForSettlement: true,
      ...(transactionSource ? { transactionSource } : {}),
    },
    response: summary,
    verification: {
      ...routeVerification,
      currencyMatched,
      expectedCurrency: decision.intent.currency,
      actualCurrency: mutation.result?.transaction?.currencyIsoCode ?? null,
    },
  }, { appendEvent });

  requireSuccessfulTransaction(mutation.result, decision, label);
  return { event, result: mutation.result };
}

function requireSubscriptionRoute(subscriptionOrResult, decision, label) {
  const summary = summarizeSubscription(subscriptionOrResult);
  const verification = verifySubscriptionRoute(subscriptionOrResult, decision.account);
  if (!summary) {
    throw new Error(`${label} did not return a subscription.`);
  }
  if (!verification.passed) {
    throw new Error(
      `${label} route mismatch: expected ${verification.expectedMerchantAccountId}, ` +
      `received ${verification.actualMerchantAccountId || 'no merchant account ID'}.`
    );
  }
  return { summary, verification };
}

function requireCreatedSubscription(result, summary, verification, plan) {
  if (result?.success !== true) {
    throw new Error('Braintree rejected the subscription creation request.');
  }
  if (!summary) {
    throw new Error('Subscription creation did not return a subscription.');
  }
  if (!verification.passed) {
    throw new Error(
      `Subscription creation route mismatch: expected ${verification.expectedMerchantAccountId}, ` +
      `received ${verification.actualMerchantAccountId || 'no merchant account ID'}.`
    );
  }
  if (summary.planId !== plan.id) {
    throw new Error(
      `Subscription creation returned plan ${summary.planId || 'none'}, expected ${plan.id}.`
    );
  }
}

async function createSubscription({
  gateway,
  decision,
  plan,
  vault,
  scenarioId,
  onSubscriptionIdentified = () => {},
  appendEvent = appendStoredEvent,
}) {
  appendRouteEvent({ decision, scenarioId, amount: plan.price, appendEvent });
  const mutation = await beginGatewayMutation({
    label: 'subscription creation',
    reference: `plan ${plan.id}, customer ${vault.customerId}`,
  }, () => gateway.createSubscription({
    merchantAccountId: decision.account.merchantAccountId,
    paymentMethodToken: vault.paymentMethod.token,
    planId: plan.id,
  }));

  const summary = summarizeSubscription(mutation.result);
  if (summary?.id) {
    mutation.pending.braintreeId = summary.id;
    onSubscriptionIdentified(summary.id);
  }
  const verification = verifySubscriptionRoute(mutation.result, decision.account);
  const planMatched = summary?.planId === plan.id;
  const event = appendAuditedMutation(mutation.pending, {
    type: 'subscription',
    stage: 3,
    source: SOURCE,
    scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: summary?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethodType: 'credit_card',
    amount: summary?.price ?? plan.price,
    currency: plan.currency,
    outcome: mutation.result?.success === true && verification.passed && planMatched
      ? 'succeeded'
      : 'failed',
    recurringModel: 'braintree_subscription',
    customerId: vault.customerId,
    vaultEventId: vault.event.id,
    planId: plan.id,
    subscriptionId: summary?.id ?? null,
    subscriptionStatus: summary?.status ?? null,
    nextBillingDate: summary?.nextBillingDate ?? null,
    request: {
      planId: plan.id,
      customerId: vault.customerId,
      merchantAccountId: decision.account.merchantAccountId,
    },
    response: summary,
    verification: {
      ...verification,
      planMatched,
      expectedPlanId: plan.id,
      actualPlanId: summary?.planId ?? null,
    },
  }, {
    outcomeKnown: mutation.result?.success === false || Boolean(summary?.id),
    appendEvent,
  });

  requireCreatedSubscription(mutation.result, summary, verification, plan);
  return { event, id: summary.id, summary, verification };
}

async function viewSubscription({
  gateway,
  decision,
  root,
  plan,
  customerId,
  appendEvent = appendStoredEvent,
}) {
  const subscription = await gateway.findSubscription({
    subscriptionId: root.id,
    merchantAccountId: decision.account.merchantAccountId,
  });
  const { summary, verification } = requireSubscriptionRoute(
    subscription,
    decision,
    'Subscription lookup'
  );
  appendEvent({
    type: 'subscription_action',
    action: 'view',
    stage: 3,
    source: SOURCE,
    scenarioId: root.event?.scenarioId ?? root.scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: summary.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethodType: 'credit_card',
    amount: summary.price ?? plan.price,
    currency: plan.currency,
    outcome: 'succeeded',
    recurringModel: 'braintree_subscription',
    customerId,
    planId: plan.id,
    subscriptionId: root.id,
    subscriptionStatus: summary.status ?? null,
    nextBillingDate: summary.nextBillingDate ?? null,
    relatedEventId: root.event?.id ?? null,
    response: summary,
    verification,
  });
  return summary;
}

function requireCanceledSubscription(result, summary, verification) {
  if (result?.success !== true) {
    throw new Error('Braintree rejected the subscription cancellation request.');
  }
  if (!summary) {
    throw new Error('Subscription cancellation did not return a subscription.');
  }
  if (!verification.passed) {
    throw new Error(
      `Subscription cancellation route mismatch: expected ${verification.expectedMerchantAccountId}, ` +
      `received ${verification.actualMerchantAccountId || 'no merchant account ID'}.`
    );
  }
  if (!isCanceledSubscription(summary)) {
    throw new Error(
      `Subscription cancellation returned unexpected status ${summary.status || 'none'}.`
    );
  }
}

async function cancelSubscription({
  gateway,
  decision,
  root,
  plan,
  customerId,
  appendEvent = appendStoredEvent,
}) {
  const mutation = await beginGatewayMutation({
    label: 'subscription cancellation',
    reference: `subscription ${root.id}`,
    braintreeId: root.id,
  }, () => gateway.cancelSubscription({
    subscriptionId: root.id,
    merchantAccountId: decision.account.merchantAccountId,
  }));
  const summary = summarizeSubscription(mutation.result);
  const verification = verifySubscriptionRoute(mutation.result, decision.account);
  appendAuditedMutation(mutation.pending, {
    type: 'subscription_action',
    action: 'cancel',
    stage: 3,
    source: SOURCE,
    scenarioId: root.event?.scenarioId ?? root.scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: summary?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethodType: 'credit_card',
    amount: summary?.price ?? plan.price,
    currency: plan.currency,
    outcome: mutation.result?.success === true && verification.passed && isCanceledSubscription(summary)
      ? 'succeeded'
      : 'failed',
    recurringModel: 'braintree_subscription',
    customerId,
    planId: plan.id,
    subscriptionId: root.id,
    subscriptionStatus: summary?.status ?? null,
    nextBillingDate: summary?.nextBillingDate ?? null,
    relatedEventId: root.event?.id ?? null,
    response: summary,
    verification,
  }, {
    outcomeKnown: mutation.result?.success === false || Boolean(summary),
    appendEvent,
  });

  requireCanceledSubscription(mutation.result, summary, verification);
  return summary;
}

// Discovers the catalogue, prints what was found and returns the service and state.
async function discoverRecurringCatalog() {
  const { catalogService, state } = await discoverRuntimeCatalog();

  printTable('Discovered Braintree Sandbox recurring configuration:', state.accounts.map((account) => ({
    merchantAccountId: account.merchantAccountId,
    currency: account.currency,
    status: account.status,
    routes: account.paymentTypes.join(', ') || 'unassigned',
  })));

  if (state.planDiscovery.status === 'ok' && state.plans.length > 0) {
    printTable('Discovered compatible subscription plans:', state.plans.map((plan) => ({
      planId: plan.id,
      currency: plan.currency,
      price: plan.price,
      billingFrequency: plan.billingFrequency,
      trial: plan.trialPeriod ? 'yes' : 'no',
    })));
  } else if (state.planDiscovery.status === 'ok') {
    console.log('Model B: SKIPPED — no compatible Braintree subscription plan is available.');
  } else {
    console.log(
      'Model B: SKIPPED — subscription plan discovery is unavailable; ' +
      'merchant-managed recurring verification will continue.'
    );
  }

  for (const warning of state.warnings) {
    console.warn(`Catalog warning [${warning.code}]: ${warning.message}`);
  }

  return { catalogService, state };
}

// Creates the vault and the merchant-managed sales for one currency. The subsequent
// cycle is only made for the currency chosen for it.
async function createCurrencyFlow({ gateway, candidate, index, runTag, withNextCycle }) {
  const currencySlug = candidate.currency.toLowerCase();
  const customerId = `demo-recurring-${currencySlug}-${runTag}`;
  const variant = 300 + (index * 10);
  const vault = await createVerifiedVault({
    gateway,
    decision: candidate.recurring,
    customerId,
    scenarioId: `verify-${currencySlug}-vault`,
  });

  const first = await createVerifiedTransaction({
    gateway,
    decision: candidate.recurring,
    customerId,
    vaultEventId: vault.event.id,
    scenarioId: `verify-${currencySlug}-recurring-first`,
    amount: getVerificationAmount(candidate.currency, variant),
    transactionSource: 'recurring_first',
    recurringModel: 'merchant_managed',
    billingCycle: 'first',
    orderId: `recurring-${runTag}-${currencySlug}-first`,
    label: `${candidate.currency} first merchant-managed recurring transaction`,
  });

  let next = null;
  if (withNextCycle) {
    next = await createVerifiedTransaction({
      gateway,
      decision: candidate.recurring,
      customerId,
      vaultEventId: vault.event.id,
      scenarioId: `verify-${currencySlug}-recurring-next`,
      amount: getVerificationAmount(candidate.currency, variant + 1),
      transactionSource: 'recurring',
      recurringModel: 'merchant_managed',
      billingCycle: 'subsequent',
      relatedEventId: first.event.id,
      orderId: `recurring-${runTag}-${currencySlug}-next`,
      label: `${candidate.currency} subsequent merchant-managed recurring transaction`,
    });
  }

  const oneTime = await createVerifiedTransaction({
    gateway,
    decision: candidate.oneTime,
    customerId,
    vaultEventId: vault.event.id,
    scenarioId: `verify-${currencySlug}-shared-vault-one-time`,
    amount: getVerificationAmount(candidate.currency, variant + 2),
    transactionSource: null,
    recurringModel: 'shared_vault',
    billingCycle: 'one_time_comparison',
    relatedEventId: first.event.id,
    orderId: `recurring-${runTag}-${currencySlug}-one-time`,
    label: `${candidate.currency} shared-vault one-time transaction`,
  });

  return { candidate, customerId, vault, first, next, oneTime };
}

function currencyFlowRows({ candidate, vault, first, next, oneTime }) {
  const rows = [
    {
      operation: 'Vault verification',
      currency: candidate.currency,
      sentAccount: candidate.recurring.account.merchantAccountId,
      returnedAccount: vault.verification.actualMerchantAccountId,
      transactionSource: '—',
      braintreeId: vault.summary.verification?.id || vault.customerId,
      verified: 'yes',
    },
    {
      operation: 'Model A — first cycle',
      currency: first.result.transaction.currencyIsoCode,
      sentAccount: candidate.recurring.account.merchantAccountId,
      returnedAccount: first.result.transaction.merchantAccountId,
      transactionSource: 'recurring_first (sent)',
      braintreeId: first.result.transaction.id,
      verified: 'yes',
    },
  ];
  if (next) {
    rows.push({
      operation: 'Model A — next cycle',
      currency: next.result.transaction.currencyIsoCode,
      sentAccount: candidate.recurring.account.merchantAccountId,
      returnedAccount: next.result.transaction.merchantAccountId,
      transactionSource: 'recurring (sent)',
      braintreeId: next.result.transaction.id,
      verified: 'yes',
    });
  }
  rows.push({
    operation: 'Shared vault — one-time',
    currency: oneTime.result.transaction.currencyIsoCode,
    sentAccount: candidate.oneTime.account.merchantAccountId,
    returnedAccount: oneTime.result.transaction.merchantAccountId,
    transactionSource: '—',
    braintreeId: oneTime.result.transaction.id,
    verified: 'yes',
  });
  return rows;
}

// Adds a failed cleanup error to the error that stopped the check, when there is one.
// The first error is kept as the one that is reported.
function withCleanupError(primaryError, cleanupError) {
  if (!primaryError) return cleanupError;
  if (!primaryError.cleanupError) primaryError.cleanupError = cleanupError;
  return primaryError;
}

// Creates, views and cancels the subscription and returns its results row. The session
// records the subscription as soon as Braintree returns its ID, so that a later failure
// can still cancel it.
async function createViewAndCancelSubscription({ gateway, selectedPlan, subscriptionVault, scenarioId, session }) {
  const root = await createSubscription({
    gateway,
    decision: selectedPlan.decision,
    plan: selectedPlan.plan,
    vault: subscriptionVault,
    scenarioId,
    onSubscriptionIdentified(subscriptionId) {
      session.context = {
        decision: selectedPlan.decision,
        plan: selectedPlan.plan,
        root: {
          id: subscriptionId,
          event: null,
          scenarioId,
        },
        customerId: subscriptionVault.customerId,
      };
    },
  });
  session.context = {
    decision: selectedPlan.decision,
    plan: selectedPlan.plan,
    root,
    customerId: subscriptionVault.customerId,
  };
  const viewed = await viewSubscription({
    gateway,
    ...session.context,
  });
  session.cancellationAttempted = true;
  const canceled = await cancelSubscription({
    gateway,
    ...session.context,
  });
  session.canceled = true;
  return {
    operation: 'Model B — create/view/cancel',
    currency: selectedPlan.plan.currency,
    sentAccount: selectedPlan.decision.account.merchantAccountId,
    returnedAccount: canceled.merchantAccountId,
    transactionSource: 'Braintree schedule',
    braintreeId: root.id,
    verified:
      String(viewed.status || 'unknown') + ' → ' +
      String(canceled.status || 'unknown'),
  };
}

// Cancels a subscription that was created but never had cancellation attempted, after
// an earlier step failed. Returns the error to report.
async function cancelAbandonedSubscription(gateway, session, primaryError) {
  if (!session.context || session.canceled || session.cancellationAttempted) {
    return primaryError;
  }
  try {
    session.cancellationAttempted = true;
    await cancelSubscription({ gateway, ...session.context });
    session.canceled = true;
    console.warn(
      `Cleanup: canceled subscription ${session.context.root.id} after an earlier failure.`
    );
    return primaryError;
  } catch (cleanupError) {
    return withCleanupError(primaryError, cleanupError);
  }
}

// Checks the selected plan, makes sure there is a vault to subscribe with, then creates,
// views and cancels the subscription. Any subscription left uncanceled by a failure is
// canceled before the error is thrown.
async function verifySubscriptionPlan({ gateway, catalogService, selectedPlan, verifiedFlows, runTag }) {
  catalogService.assertPlanForRoute(
    selectedPlan.plan.id,
    selectedPlan.plan.currency
  );
  let subscriptionVault = verifiedFlows.get(selectedPlan.plan.currency)?.vault;
  if (!subscriptionVault) {
    subscriptionVault = await createVerifiedVault({
      gateway,
      decision: selectedPlan.decision,
      customerId: `demo-recurring-plan-${runTag}`,
      scenarioId:
        `verify-${selectedPlan.plan.currency.toLowerCase()}-subscription-vault`,
    });
  }

  const session = { context: null, canceled: false, cancellationAttempted: false };
  let row = null;
  let primaryError = null;
  try {
    row = await createViewAndCancelSubscription({
      gateway,
      selectedPlan,
      subscriptionVault,
      scenarioId: `verify-${selectedPlan.plan.currency.toLowerCase()}-subscription`,
      session,
    });
  } catch (error) {
    primaryError = error;
  } finally {
    primaryError = await cancelAbandonedSubscription(gateway, session, primaryError);
  }

  if (primaryError) throw primaryError;
  return row;
}

function printRecurringResults(rows, sharedCandidates, subsequentCandidate) {
  printTable('Recurring route verification:', rows);
  console.log(
    `Verified first recurring and same-vault one-time returned routing evidence for ` +
    `${sharedCandidates.length} eligible ${sharedCandidates.length === 1 ? 'currency' : 'currencies'}: ` +
    `${sharedCandidates.map((candidate) => candidate.currency).join(', ')}.`
  );
  console.log(
    `Verified a subsequent recurring cycle for ${subsequentCandidate.currency}` +
    `${subsequentCandidate.split ? ' on its split recurring route.' : '.'}`
  );
  console.log(
    'Sandbox verification passed. Transactions and demo customers remain as clearly labelled ' +
    'Sandbox artifacts; every created subscription was canceled.'
  );
}

async function verifyStage3Sandbox() {
  const { catalogService, state } = await discoverRecurringCatalog();
  const accounts = catalogService.getMerchantAccounts();
  const plans = catalogService.getPlans();
  const sharedCandidates = sharedVaultCandidates(accounts, plans);
  if (sharedCandidates.length === 0) {
    throw new Error(
      'No currency has both an active one-time route and an active recurring route.'
    );
  }

  const subsequentCandidate =
    sharedCandidates.find((candidate) => candidate.split) ||
    sharedCandidates[0];
  const gateway = getGatewayClient();
  const runTag = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const verifiedFlows = new Map();

  for (const [index, candidate] of sharedCandidates.entries()) {
    verifiedFlows.set(candidate.currency, await createCurrencyFlow({
      gateway,
      candidate,
      index,
      runTag,
      withNextCycle: candidate.currency === subsequentCandidate.currency,
    }));
  }
  const rows = [...verifiedFlows.values()].flatMap(currencyFlowRows);

  const selectedPlan = state.planDiscovery.status === 'ok'
    ? selectSubscriptionPlan(plans, accounts, subsequentCandidate.currency)
    : null;
  if (selectedPlan) {
    rows.push(await verifySubscriptionPlan({
      gateway,
      catalogService,
      selectedPlan,
      verifiedFlows,
      runTag,
    }));
  }

  printRecurringResults(rows, sharedCandidates, subsequentCandidate);
}

if (require.main === module) {
  rememberConfiguredCredentials();
  verifyStage3Sandbox().catch((error) => {
    const safeError = redact({
      name: error?.name ?? 'Error',
      message: secrets.redact(error?.message ?? 'Unknown error'),
      cleanupError: error?.cleanupError
        ? {
            name: error.cleanupError.name,
            message: secrets.redact(error.cleanupError.message),
          }
        : null,
    });
    console.error(
      `Recurring Sandbox verification failed (${safeError.name}): ${safeError.message}`
    );
    if (safeError.cleanupError?.message) {
      console.error(`Subscription cleanup also failed: ${safeError.cleanupError.message}`);
    }
    const pendingWarning = describePendingGatewayMutations();
    if (pendingWarning) console.error(pendingWarning);
    process.exitCode = 1;
  });
}

module.exports = {
  cancelSubscription,
  createSubscription,
  createVerifiedTransaction,
  describePendingGatewayMutations,
};
