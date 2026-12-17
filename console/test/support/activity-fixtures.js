'use strict';

// Fixtures shared by the Activity page tests (activity-presentation-*.test.js): a
// merchant account, a catalogue and an event store, stored payment and route-decision
// events, and helpers that read the rendered page. Fixtures only one file uses stay in
// that file.

function account(overrides = {}) {
  return {
    merchantAccountId: 'account-gbp',
    key: 'account-gbp',
    label: 'United Kingdom',
    currency: 'GBP',
    status: 'active',
    isDefault: true,
    paymentTypes: ['one_time', 'recurring'],
    assignmentState: 'assigned',
    routingReasons: { one_time: 'Matched', recurring: 'Matched' },
    threeDSecurePolicy: 'optional',
    ...overrides,
  };
}

function catalogService({ accounts = [account()], state = {} } = {}) {
  const fullState = {
    status: 'ok',
    gatewayMerchantId: 'gateway-current',
    accounts,
    plans: [],
    ...state,
  };
  return {
    getState() {
      return structuredClone(fullState);
    },
    getPublicMerchantAccounts() {
      return structuredClone(accounts);
    },
  };
}

function storeWith(events) {
  return {
    list() {
      return structuredClone(events);
    },
    clear() {
      return 0;
    },
  };
}

function transaction(overrides = {}) {
  return {
    id: 'transaction-1',
    timestamp: '2026-10-20T09:00:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'transaction',
    scenarioId: 'gbp-one-time',
    intent: { currency: 'GBP', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'account-gbp',
    responseMerchantAccountId: 'account-gbp',
    verified: true,
    threeDSecurePolicy: 'optional',
    paymentMethodType: 'credit_card',
    amount: '10.00',
    currency: 'GBP',
    outcome: 'succeeded',
    transactionStatus: 'submitted_for_settlement',
    braintreeId: 'txn-1',
    relatedEventId: null,
    response: {
      success: true,
      transaction: { id: 'txn-1', status: 'submitted_for_settlement', merchantAccountId: 'account-gbp', currencyIsoCode: 'GBP' },
    },
    ...overrides,
  };
}

function routeDecision(overrides = {}) {
  return {
    id: 'route-1',
    timestamp: '2026-10-20T08:59:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'route_resolution',
    scenarioId: 'gbp-one-time',
    intent: { currency: 'GBP', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'account-gbp',
    responseMerchantAccountId: null,
    verified: null,
    amount: null,
    currency: 'GBP',
    outcome: 'matched',
    braintreeId: null,
    relatedEventId: null,
    ...overrides,
  };
}

// Removes technical-only elements and every tag, leaving what a business
// presenter reads on screen.
function businessText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function rowsById(model) {
  return new Map(model.rows.map((row) => [row.id, row]));
}

module.exports = {
  account,
  catalogService,
  storeWith,
  transaction,
  routeDecision,
  businessText,
  rowsById,
};
