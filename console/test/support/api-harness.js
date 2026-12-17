'use strict';

// Shared setup for the payment API tests (api-*.test.js): a fake catalog, a
// fake audit store, a recording gateway, and a harness that drives the console
// router without network calls. Used only by those test files.

const assert = require('node:assert/strict');

const { createApiRouter } = require('../../routes/api');
const { createGatewayClient } = require('../../lib/braintree/gateway');

function createAccount(
  merchantAccountId,
  currency,
  paymentTypes,
  {
    isDefault = false,
    status = 'active',
    paymentMethods = ['card'],
    threeDSecurePolicy = 'optional',
  } = {}
) {
  return {
    key: merchantAccountId,
    label: `${currency} ${paymentTypes.join(' + ') || 'unassigned'}`,
    merchantAccountId,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: status === 'active' ? [...paymentMethods] : [],
    threeDSecurePolicy,
    paymentTypeSources: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, 'policy'])
    ),
    routingReasons: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, 'Matched by test policy'])
    ),
    purpose: 'Dynamic test fixture',
    environment: 'sandbox',
    status,
    isDefault,
    roleSource: paymentTypes.length > 0 ? 'policy' : null,
    assignmentState:
      status !== 'active'
        ? 'inactive'
        : paymentTypes.length > 0
          ? 'assigned'
          : 'available_not_assigned',
  };
}

const DEFAULT_ACCOUNTS = Object.freeze([
  createAccount('account-eur', 'EUR', ['one_time', 'recurring']),
  createAccount('account-gbp', 'GBP', ['one_time', 'recurring'], {
    isDefault: true,
  }),
  createAccount('account-usd-sale', 'USD', ['one_time']),
  createAccount('account-usd-recurring', 'USD', ['recurring']),
]);

function createFakeCatalogService({
  accounts = DEFAULT_ACCOUNTS,
  status = 'ok',
  error = null,
  refreshedAccounts,
  refreshError,
} = {}) {
  let state = {
    status,
    gatewayMerchantId: 'sandbox_merchant',
    discoveredAt: status === 'ok' ? '2026-10-15T10:00:00.000Z' : null,
    error,
    warnings: [],
    policyStatus: status === 'ok' ? 'applied' : 'not_loaded',
    accounts: structuredClone(accounts),
  };
  const calls = { refresh: 0 };

  function snapshot() {
    return structuredClone(state);
  }

  return {
    calls,
    getState: snapshot,
    getMerchantAccounts() {
      if (state.status !== 'ok') {
        const unavailable = new Error(
          state.error?.message || 'Merchant account catalog is unavailable.'
        );
        unavailable.code = 'CATALOG_UNAVAILABLE';
        throw unavailable;
      }
      return structuredClone(state.accounts);
    },
    async refresh() {
      calls.refresh += 1;
      if (refreshError) {
        state = {
          ...state,
          status: 'failed',
          discoveredAt: null,
          error: {
            code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED',
            message: refreshError,
          },
          accounts: [],
        };
        return snapshot();
      }
      if (refreshedAccounts) {
        state = {
          ...state,
          status: 'ok',
          discoveredAt: '2026-10-15T10:05:00.000Z',
          error: null,
          accounts: structuredClone(refreshedAccounts),
        };
      }
      return snapshot();
    },
  };
}

function createFakeStore() {
  const events = [];

  return {
    events,
    append(event) {
      const stored = {
        ...structuredClone(event),
        id: `event-${events.length + 1}`,
      };
      events.push(stored);
      return structuredClone(stored);
    },
  };
}

function invokePost(router, path, body) {
  const layer = router.stack.find(
    (candidate) => candidate.route?.path === path && candidate.route.methods.post
  );

  if (!layer) {
    throw new Error(`No POST route registered for ${path}`);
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
    const next = (error) => {
      reject(error || new Error(`${path} called next() without a response`));
    };

    try {
      Promise.resolve(handler({ body, method: 'POST' }, res, next)).then(
        () => {
          if (!sent) {
            reject(new Error(`${path} completed without sending a response`));
          }
        },
        reject
      );
    } catch (error) {
      reject(error);
    }
  });
}

function createHarness({
  saleResult,
  nonceDetails = { details: { cardType: 'Visa', lastTwo: '11' } },
  nonceError,
  tokenError,
  store: storeOverride,
  catalogService = createFakeCatalogService(),
} = {}) {
  const calls = {
    clientToken: [],
    sale: [],
  };
  Object.defineProperty(calls, 'nonceInspection', {
    value: [],
    enumerable: false,
  });
  const store = storeOverride || createFakeStore();
  const gatewayClient = {
    async generateClientToken(request) {
      calls.clientToken.push(structuredClone(request));
      if (tokenError) {
        throw tokenError;
      }
      return 'server-generated-client-token';
    },
    async createSale(request) {
      calls.sale.push(structuredClone(request));
      return typeof saleResult === 'function'
        ? saleResult(request)
        : saleResult;
    },
    async inspectPaymentMethodNonce(request) {
      calls.nonceInspection.push(structuredClone(request));
      if (nonceError) throw nonceError;
      return typeof nonceDetails === 'function'
        ? nonceDetails(request)
        : structuredClone(nonceDetails);
    },
  };
  const router = createApiRouter({
    gatewayClient,
    catalogService,
    store,
    logger: { error() {} },
    merchantId: 'sandbox_merchant',
    now: () => 1_797_000_000_000,
    generateId: () => 'request-id',
  });

  return {
    calls,
    catalogService,
    store,
    post(path, body) {
      return invokePost(router, path, body);
    },
  };
}

async function withHarness(options, callback) {
  await callback(createHarness(options));
}

function assertNoSensitiveOutput(value, secretValues = []) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);

  for (const secret of secretValues) {
    assert.equal(
      serialized.includes(secret),
      false,
      `response must not contain secret value ${secret}`
    );
  }

  for (const sensitiveKey of [
    'paymentMethodNonce',
    'paymentMethodToken',
    'privateKey',
    'publicKey',
    'clientSecret',
    'cardNumber',
    'cvv',
  ]) {
    assert.equal(
      serialized.includes(`"${sensitiveKey}"`),
      false,
      `response must not contain sensitive field ${sensitiveKey}`
    );
  }
}

module.exports = {
  createAccount,
  DEFAULT_ACCOUNTS,
  createFakeCatalogService,
  createFakeStore,
  invokePost,
  createHarness,
  withHarness,
  assertNoSensitiveOutput,
};
