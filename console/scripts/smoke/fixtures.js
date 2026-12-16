'use strict';

// Fixture application for the browser smoke: a fake merchant-account catalogue, an
// in-memory event store and read-only reporting. Every mutation router is replaced
// by one that records the call and refuses it. Nothing here calls Braintree.
// Used by smoke-browser.js.

const crypto = require('node:crypto');
const express = require('express');
const braintree = require('braintree');

const { createConsoleApp } = require('../..');
const { createApiRouter } = require('../../routes/api');
const { createActivityRouter } = require('../../routes/activity');
const { createReadinessRouter } = require('../../routes/readiness');
const { createRoutingRulesRouter } = require('../../routes/routing-rules');
const { createPaymentsRouter } = require('../../routes/payments');
const { createReportsRouter } = require('../../routes/reports');
const { createDisputesRouter } = require('../../routes/disputes');
const { createWebhookOperations } = require('../../lib/braintree/webhooks');

function account(id, currency, paymentTypes, options = {}) {
  const assigned = paymentTypes.length > 0;
  return {
    key: id,
    merchantAccountId: id,
    label: options.label || `${currency} ${id}`,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: ['card'],
    threeDSecurePolicy: options.threeDSecurePolicy || 'optional',
    paymentTypeSources: Object.fromEntries(paymentTypes.map((type) => [type, 'policy'])),
    routingReasons: Object.fromEntries(
      paymentTypes.map((type) => [type, `Browser smoke policy: ${currency} ${type}`])
    ),
    environment: 'sandbox',
    status: 'active',
    isDefault: options.isDefault === true,
    roleSource: assigned ? 'policy' : null,
    assignmentState: assigned ? 'assigned' : 'available_not_assigned',
    purpose: assigned
      ? 'Assigned by the browser smoke fixture.'
      : 'Available, not assigned.',
  };
}

function createFixtureCatalog() {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'browser-smoke-gateway',
    discoveredAt: '2026-11-17T12:00:00.000Z',
    error: null,
    warnings: [],
    policyStatus: 'applied',
    accounts: [
      account('cad-default', 'CAD', ['one_time', 'recurring'], {
        label: 'Canada Store – CAD',
        isDefault: true,
      }),
      account('jpy-sales', 'JPY', ['one_time'], { label: 'Japan Store – Purchases' }),
      account('jpy-billing', 'JPY', ['recurring'], { label: 'Japan Store – Billing' }),
    ],
    planDiscovery: {
      status: 'ok',
      discoveredAt: '2026-11-17T12:00:00.000Z',
      error: null,
    },
    plans: [
      {
        id: 'smoke-jpy-monthly',
        name: 'Japan monthly plan',
        description: 'Deterministic browser fixture',
        currency: 'JPY',
        price: '1000',
        billingFrequency: 1,
      },
    ],
  };
  let refreshCount = 0;

  function copyState() {
    return structuredClone(state);
  }

  function applyAssignments(assignments) {
    for (const current of state.accounts) {
      const roles = assignments
        .filter((item) => item.merchantAccountId === current.merchantAccountId)
        .map((item) => item.paymentType);
      current.paymentTypes = roles;
      current.paymentTypeSources = Object.fromEntries(
        roles.map((role) => [role, 'policy'])
      );
      current.routingReasons = Object.fromEntries(
        roles.map((role) => [role, `Presenter mapping: ${current.currency} ${role}`])
      );
      current.roleSource = roles.length > 0 ? 'policy' : null;
      current.assignmentState = roles.length > 0 ? 'assigned' : 'available_not_assigned';
      current.purpose = roles.length > 0
        ? 'Assigned by the presenter mapping.'
        : 'Available, not assigned.';
    }
    state.discoveredAt = new Date().toISOString();
  }

  return {
    applyAssignments,
    get refreshCount() {
      return refreshCount;
    },
    getState: copyState,
    getPublicMerchantAccounts() {
      return copyState().accounts;
    },
    getMerchantAccounts() {
      return copyState().accounts;
    },
    async refresh() {
      refreshCount += 1;
      return copyState();
    },
  };
}

function createMemoryEventStore() {
  let events = [];
  function appendEvent(event) {
    const stored = {
      ...structuredClone(event),
      gatewayMerchantId: 'browser-smoke-gateway',
      id: `browser-event-${events.length + 1}`,
      timestamp: new Date().toISOString(),
    };
    events.push(stored);
    return structuredClone(stored);
  }
  return {
    append(event) {
      return appendEvent(event);
    },
    appendIfAbsent(event, isDuplicate) {
      if (events.some((existing) => isDuplicate(existing))) return null;
      return appendEvent(event);
    },
    list() {
      return structuredClone(events);
    },
    get(id) {
      const found = events.find((event) => event.id === id);
      return found ? structuredClone(found) : undefined;
    },
    clear() {
      const removed = events.length;
      events = [];
      return removed;
    },
  };
}

// Local-only dispute gateway. The SDK gateway uses made-up keys, so it can sign
// and parse sample notifications without any network call. Dispute search is a
// stub that finds nothing.
function createFixtureDisputeGateway() {
  const sdk = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'browser-smoke-gateway',
    publicKey: 'browser-smoke-public',
    privateKey: 'browser-smoke-private',
  });
  return {
    ...createWebhookOperations({ gateway: sdk }),
    async searchDisputes() {
      return [];
    },
  };
}

// Read-only reporting fixture: one settled payment per active account and one
// settlement line per account, in the same shape Braintree returns. It never
// touches Braintree.
function createFixtureReporting(catalog) {
  const accounts = catalog.getState().accounts.filter((account) => account.status === 'active');
  return {
    async searchTransactions({ merchantAccountIds, createdBefore, maxResults }) {
      const transactions = accounts
        .filter((account) => merchantAccountIds.includes(account.merchantAccountId))
        .map((account, index) => ({
          id: `fixture-${account.merchantAccountId}-${index + 1}`,
          status: 'settled',
          amount: '25.00',
          currency: account.currency,
          merchantAccountId: account.merchantAccountId,
          createdAt: new Date(createdBefore.getTime() - (index + 1) * 60_000).toISOString(),
          orderId: `fixture-order-${index + 1}`,
          paymentInstrumentType: 'credit_card',
        }));
      return { transactions: transactions.slice(0, maxResults), truncated: false };
    },
    async settlementBatchSummary({ settlementDate }) {
      return {
        success: true,
        settlementDate,
        records: accounts.map((account) => ({
          merchantAccountId: account.merchantAccountId,
          cardType: 'Visa',
          kind: 'capture',
          count: 1,
          amountSettled: '25.00',
        })),
      };
    },
  };
}

function createFixturePolicyWriter(catalog) {
  let baseline = null;
  return {
    async hasBaseline() {
      return baseline !== null;
    },
    async save({ assignments, refresh }) {
      if (!baseline) baseline = catalog.getState().accounts;
      catalog.applyAssignments(assignments);
      await refresh();
    },
    async restore({ refresh }) {
      if (!baseline) throw new Error('No browser fixture baseline');
      const assignments = [];
      for (const current of baseline) {
        for (const paymentType of current.paymentTypes) {
          assignments.push({
            currency: current.currency,
            paymentType,
            merchantAccountId: current.merchantAccountId,
          });
        }
      }
      catalog.applyAssignments(assignments);
      await refresh();
    },
  };
}

function createFixtureApplication({ presenterPasscode }) {
  const catalog = createFixtureCatalog();
  const store = createMemoryEventStore();
  const policyWriter = createFixturePolicyWriter(catalog);
  const forbiddenMutationCalls = [];
  function denyMutationRouter(name) {
    const router = express.Router();
    router.use((req, res) => {
      forbiddenMutationCalls.push({ name, method: req.method, path: req.path });
      res.status(503).json({
        success: false,
        error: { code: 'BROWSER_FIXTURE_MUTATION_BLOCKED' },
      });
    });
    return router;
  }
  const getCatalogService = () => catalog;
  const routers = {
    payments: createPaymentsRouter({ getCatalogService }),
    api: createApiRouter({
      catalogService: catalog,
      gatewayClient: {},
      store,
      merchantId: 'browser-smoke-gateway',
      logger: { error() {} },
    }),
    activity: createActivityRouter({ catalogService: catalog, store }),
    disputes: createDisputesRouter({
      gatewayClient: createFixtureDisputeGateway(),
      catalogService: catalog,
      store,
      logger: { error() {} },
    }),
    reports: createReportsRouter({
      catalogService: catalog,
      reporting: createFixtureReporting(catalog),
      logger: { error() {} },
    }),
    readiness: createReadinessRouter({
      catalogService: catalog,
      store,
      environment: {},
    }),
    routingRules: createRoutingRulesRouter({
      catalogService: catalog,
      policyWriter,
      presenterPasscode,
      sessionSecret: crypto.randomBytes(32).toString('hex'),
    }),
    transactionsApi: denyMutationRouter('transaction-operation'),
    recurringApi: denyMutationRouter('recurring-operation'),
  };
  return {
    app: express().use(createConsoleApp({ catalogService: catalog, routers, store })),
    catalog,
    forbiddenMutationCalls,
    store,
  };
}

async function listen(app) {
  const server = await new Promise((resolve, reject) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
    candidate.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('The browser smoke fixture could not bind a loopback port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    ),
  };
}

module.exports = {
  createFixtureApplication,
  listen,
};
