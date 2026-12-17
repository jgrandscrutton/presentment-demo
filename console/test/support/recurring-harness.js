'use strict';

// Test-only setup for the recurring API tests: the fake catalog and store, the
// router harness, the request and response fixtures, and the output checks. Used
// by the recurring-api-*.test.js files.

const assert = require('node:assert/strict');

const {
  createRecurringApiRouter,
} = require('../../routes/recurring-api');

function account(
  merchantAccountId,
  currency,
  paymentTypes,
  {
    isDefault = false,
    paymentMethods = ['card'],
    threeDSecurePolicy = 'optional',
  } = {}
) {
  return {
    key: merchantAccountId,
    label: `${currency} ${paymentTypes.join(' + ')}`,
    merchantAccountId,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: [...paymentMethods],
    threeDSecurePolicy,
    paymentTypeSources: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, 'policy'])
    ),
    routingReasons: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, 'Test routing policy'])
    ),
    purpose: 'Recurring API test fixture',
    environment: 'sandbox',
    status: 'active',
    isDefault,
    roleSource: 'policy',
    assignmentState: 'assigned',
  };
}

const ACCOUNTS = Object.freeze([
  account('account-eur', 'EUR', ['one_time', 'recurring']),
  account('account-gbp', 'GBP', ['one_time', 'recurring'], { isDefault: true }),
  account('account-usd-sale', 'USD', ['one_time']),
  account('account-usd-recurring', 'USD', ['recurring']),
]);

const PLANS = Object.freeze([
  {
    id: 'eur-monthly',
    name: 'EUR monthly',
    description: 'EUR test plan',
    currency: 'EUR',
    price: '9.00',
    billingFrequency: 1,
    trialPeriod: false,
  },
  {
    id: 'gbp-monthly',
    name: 'GBP monthly',
    description: 'GBP test plan',
    currency: 'GBP',
    price: '10.00',
    billingFrequency: 1,
    trialPeriod: false,
  },
  {
    id: 'usd-monthly',
    name: 'USD monthly',
    description: 'USD test plan',
    currency: 'USD',
    price: '12.00',
    billingFrequency: 1,
    trialPeriod: false,
  },
]);

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function codedError(code, message, technicalDetail) {
  const error = new Error(message);
  error.code = code;
  if (technicalDetail) error.technicalDetail = technicalDetail;
  return error;
}

function createFakeCatalog({
  accounts = ACCOUNTS,
  plans = PLANS,
  gatewayMerchantId = 'sandbox-merchant',
  status = 'ok',
  planDiscoveryStatus = 'ok',
  timeline = [],
} = {}) {
  const state = {
    status,
    gatewayMerchantId,
    discoveredAt: '2026-10-27T09:00:00.000Z',
    error: status === 'ok'
      ? null
      : { code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED', message: 'Catalog unavailable.' },
    warnings: [],
    policyStatus: status === 'ok' ? 'applied' : 'not_loaded',
    accounts: clone(accounts),
    planDiscovery: {
      status: planDiscoveryStatus,
      discoveredAt: planDiscoveryStatus === 'ok'
        ? '2026-10-27T09:00:00.000Z'
        : null,
      error: planDiscoveryStatus === 'ok'
        ? null
        : { code: 'PLAN_DISCOVERY_FAILED', message: 'Plan discovery unavailable.' },
    },
    plans: clone(plans),
  };
  const calls = { assertPlanForRoute: [] };

  function requireAvailable() {
    if (state.status !== 'ok') {
      throw codedError('CATALOG_UNAVAILABLE', 'Catalog unavailable.');
    }
  }

  return {
    calls,
    getState() {
      return clone(state);
    },
    getMerchantAccounts() {
      requireAvailable();
      return clone(state.accounts);
    },
    getMerchantAccountById(merchantAccountId) {
      requireAvailable();
      const found = state.accounts.find(
        (candidate) => candidate.merchantAccountId === merchantAccountId
      );
      return clone(found);
    },
    getPlans() {
      requireAvailable();
      return clone(state.plans);
    },
    getPlansForCurrency(currency) {
      requireAvailable();
      const normalized = String(currency).trim().toUpperCase();
      return clone(state.plans.filter((plan) => plan.currency === normalized));
    },
    getPlanById(planId) {
      requireAvailable();
      return clone(state.plans.find((plan) => plan.id === planId));
    },
    assertPlanForRoute(planId, currency) {
      requireAvailable();
      calls.assertPlanForRoute.push({ planId, currency });
      timeline.push(`plan:${planId}:${currency}`);
      if (state.planDiscovery.status !== 'ok') {
        throw codedError(
          'PLAN_CATALOG_UNAVAILABLE',
          'The subscription plan catalog is unavailable.'
        );
      }
      const found = state.plans.find((plan) => plan.id === planId);
      // Same shape as lib/catalog/service.js: plain message, raw ID in technicalDetail.
      if (!found) {
        throw codedError(
          'PLAN_NOT_FOUND',
          'That subscription plan is not available any more. Refresh the page and choose a plan again.',
          `Subscription plan ${planId || '(missing)'} is not in the current catalog.`
        );
      }
      if (found.currency !== String(currency).trim().toUpperCase()) {
        throw codedError(
          'PLAN_ROUTE_MISMATCH',
          'That subscription plan is not available for this route.',
          `Subscription plan ${planId} is not available for the ${String(currency).trim().toUpperCase()} recurring route.`
        );
      }
      return clone(found);
    },
  };
}

function createFakeStore({
  gatewayMerchantId = 'sandbox-merchant',
  seed = [],
  failAppend,
} = {}) {
  const events = clone(seed);
  let appendCount = 0;

  return {
    events,
    get(id) {
      const found = events.find((event) => event.id === id);
      return clone(found);
    },
    append(event) {
      appendCount += 1;
      if (failAppend?.(event, appendCount)) {
        throw new Error('Test audit store is unavailable.');
      }
      const stored = {
        ...clone(event),
        gatewayMerchantId,
        id: `event-${events.length + 1}`,
        timestamp: `2026-10-27T09:00:0${events.length}.000Z`,
      };
      events.push(stored);
      return clone(stored);
    },
  };
}

function vaultResult(request, overrides = {}) {
  const account = ACCOUNTS.find(
    (candidate) => candidate.merchantAccountId === request.merchantAccountId
  );
  const verification = {
    id: 'verification-1',
    status: 'verified',
    amount: '0.00',
    currencyIsoCode: account?.currency || 'GBP',
    merchantAccountId: request.merchantAccountId,
    processorResponseCode: '1000',
    processorResponseText: 'Approved',
    ...overrides.verification,
  };
  const paymentMethod = {
    token: 'vault-token-server-only',
    cardType: 'Visa',
    last4: '1111',
    maskedNumber: '411111******1111',
    default: true,
    verification,
    ...overrides.paymentMethod,
  };

  return {
    success: true,
    message: 'Customer and card vaulted.',
    customer: {
      id: request.customerId,
      creditCards: [paymentMethod],
      paymentMethods: [paymentMethod],
      ...overrides.customer,
    },
    creditCardVerification: verification,
    ...overrides.result,
  };
}

function paypalVaultResult(request, overrides = {}) {
  const paymentMethod = {
    token: 'paypal-vault-token-server-only',
    email: 'buyer@example.test',
    payerId: 'payer-secret',
    billingAgreementId: 'billing-agreement-secret',
    default: true,
    ...overrides.paymentMethod,
  };
  return {
    success: true,
    message: 'PayPal account vaulted.',
    customer: {
      id: request.customerId,
      paypalAccounts: [paymentMethod],
      paymentMethods: [paymentMethod],
      ...overrides.customer,
    },
    ...overrides.result,
  };
}

function saleResult(request, overrides = {}) {
  const account = ACCOUNTS.find(
    (candidate) => candidate.merchantAccountId === request.merchantAccountId
  );
  return {
    success: true,
    message: 'Approved',
    transaction: {
      id: `txn-${request.merchantAccountId}-${request.transactionSource || 'one-time'}`,
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: account?.currency || 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
      ...overrides.transaction,
    },
    ...overrides.result,
  };
}

function subscriptionResult(request, overrides = {}) {
  const account = ACCOUNTS.find(
    (candidate) => candidate.merchantAccountId === request.merchantAccountId
  );
  return {
    success: true,
    message: 'Subscription created.',
    subscription: {
      id: 'subscription-1',
      merchantAccountId: request.merchantAccountId,
      planId: request.planId,
      status: 'Active',
      price: '12.00',
      nextBillingDate: '2026-11-27',
      transactions: [{
        id: 'subscription-transaction-1',
        status: 'submitted_for_settlement',
        amount: '12.00',
        currencyIsoCode: account?.currency || 'USD',
        merchantAccountId: request.merchantAccountId,
        paymentInstrumentType: 'credit_card',
      }],
      ...overrides.subscription,
    },
    ...overrides.result,
  };
}

function createHarness({
  catalogService,
  store,
  vaultResultFactory = vaultResult,
  saleResultFactory = saleResult,
  subscriptionResultFactory = subscriptionResult,
  findSubscriptionResult,
  cancelSubscriptionResult,
  nonceResultFactory = () => ({
    type: 'CreditCard',
    details: { cardType: 'Visa', lastFour: '1111' },
  }),
  gatewayOverrides = {},
} = {}) {
  const timeline = [];
  const resolvedCatalog = catalogService || createFakeCatalog({ timeline });
  const resolvedStore = store || createFakeStore();
  const calls = {
    nonceInspection: [],
    vault: [],
    findCustomer: [],
    sale: [],
    subscriptionCreate: [],
    subscriptionFind: [],
    subscriptionCancel: [],
  };
  const gatewayClient = {
    async inspectPaymentMethodNonce(request) {
      calls.nonceInspection.push(clone(request));
      return clone(await nonceResultFactory(request));
    },
    async createVaultedCustomer(request) {
      calls.vault.push(clone(request));
      timeline.push(`vault:${request.merchantAccountId}`);
      return clone(await vaultResultFactory(request));
    },
    async findCustomer(request) {
      calls.findCustomer.push(clone(request));
      return clone(vaultResult(request).customer);
    },
    async createSale(request) {
      calls.sale.push(clone(request));
      timeline.push(`sale:${request.transactionSource || 'one_time'}`);
      return clone(await saleResultFactory(request));
    },
    async createSubscription(request) {
      calls.subscriptionCreate.push(clone(request));
      timeline.push(`subscription:${request.planId}`);
      return clone(await subscriptionResultFactory(request));
    },
    async findSubscription(request) {
      calls.subscriptionFind.push(clone(request));
      const value = findSubscriptionResult || subscriptionResult({
        merchantAccountId: request.merchantAccountId,
        planId: 'usd-monthly',
      }).subscription;
      return clone(typeof value === 'function' ? await value(request) : value);
    },
    async cancelSubscription(request) {
      calls.subscriptionCancel.push(clone(request));
      const value = cancelSubscriptionResult || subscriptionResult({
        merchantAccountId: request.merchantAccountId,
        planId: 'usd-monthly',
      }, { subscription: { id: request.subscriptionId, status: 'Canceled' } });
      return clone(typeof value === 'function' ? await value(request) : value);
    },
    ...gatewayOverrides,
  };
  const router = createRecurringApiRouter({
    gatewayClient,
    catalogService: resolvedCatalog,
    store: resolvedStore,
    merchantId: 'sandbox-merchant',
    now: () => 1_793_088_000_000,
    generateId: () => '0123456789abcdef0123456789abcdef',
    logger: { error() {} },
  });

  return {
    calls,
    catalogService: resolvedCatalog,
    gatewayClient,
    router,
    store: resolvedStore,
    timeline,
    start(body) {
      return invoke(router, 'post', '/start', { body });
    },
    nextCycle(eventId, body = {}) {
      return invoke(router, 'post', '/events/:eventId/next-cycle', {
        params: { eventId },
        body,
      });
    },
    oneTime(eventId, body = {}) {
      return invoke(router, 'post', '/events/:eventId/one-time', {
        params: { eventId },
        body,
      });
    },
    subscriptionStatus(eventId) {
      return invoke(router, 'get', '/subscriptions/:eventId', {
        params: { eventId },
      });
    },
    cancelSubscription(eventId, body = {}) {
      return invoke(router, 'post', '/subscriptions/:eventId/cancel', {
        params: { eventId },
        body,
      });
    },
  };
}

function invoke(router, method, routePath, request = {}) {
  const layer = router.stack.find(
    (candidate) => candidate.route?.path === routePath &&
      candidate.route.methods[method]
  );
  if (!layer) {
    throw new Error(`No ${method.toUpperCase()} route registered for ${routePath}`);
  }
  const handler = layer.route.stack[0].handle;

  return new Promise((resolve, reject) => {
    let sent = false;
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        sent = true;
        const text = JSON.stringify(payload);
        resolve({ status: this.statusCode, text, body: JSON.parse(text) });
        return this;
      },
    };
    const next = (error) => reject(
      error || new Error(`${method.toUpperCase()} ${routePath} called next()`)
    );
    const req = {
      body: {},
      params: {},
      method: method.toUpperCase(),
      ...request,
    };

    Promise.resolve(handler(req, res, next)).then(() => {
      if (!sent) {
        reject(new Error(`${method.toUpperCase()} ${routePath} sent no response`));
      }
    }, reject);
  });
}

function merchantManagedBody(overrides = {}) {
  return {
    scenarioId: 'usd-recurring',
    currency: 'USD',
    paymentType: 'recurring',
    amount: '12.00',
    transactionMode: 'submit_for_settlement',
    expectedOutcome: 'approved',
    recurringModel: 'merchant_managed',
    planId: null,
    nonce: 'fake-stage3-nonce',
    ...overrides,
  };
}

function subscriptionBody(overrides = {}) {
  return merchantManagedBody({
    recurringModel: 'braintree_subscription',
    planId: 'usd-monthly',
    ...overrides,
  });
}

function assertNoSensitiveOutput(value, secrets = []) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of secrets) {
    assert.equal(
      serialized.includes(secret),
      false,
      `safe output must not contain ${secret}`
    );
  }
  for (const field of [
    'nonce',
    'paymentMethodNonce',
    'paymentMethodToken',
    'token',
    'cardNumber',
    'number',
    'cvv',
    'privateKey',
    'publicKey',
    'clientToken',
  ]) {
    assert.equal(
      serialized.includes(`"${field}"`),
      false,
      `safe output must not contain the ${field} field`
    );
  }
}

function recurringRootEvent(overrides = {}) {
  return {
    id: 'recurring-root',
    timestamp: '2026-10-27T09:00:00.000Z',
    gatewayMerchantId: 'sandbox-merchant',
    type: 'transaction',
    stage: 3,
    scenarioId: 'usd-recurring',
    intent: { currency: 'USD', paymentType: 'recurring' },
    recurringModel: 'merchant_managed',
    billingCycle: 'first',
    transactionSource: 'recurring_first',
    customerId: 'demo-customer-1',
    vaultEventId: 'vault-event-1',
    resolvedMerchantAccountId: 'account-usd-recurring',
    responseMerchantAccountId: 'account-usd-recurring',
    verified: true,
    paymentMethodType: 'credit_card',
    amount: '12.00',
    currency: 'USD',
    outcome: 'succeeded',
    braintreeId: 'txn-first',
    relatedEventId: null,
    ...overrides,
  };
}

module.exports = {
  ACCOUNTS,
  PLANS,
  account,
  assertNoSensitiveOutput,
  clone,
  codedError,
  createFakeCatalog,
  createFakeStore,
  createHarness,
  invoke,
  merchantManagedBody,
  paypalVaultResult,
  recurringRootEvent,
  saleResult,
  subscriptionBody,
  subscriptionResult,
  vaultResult,
};
