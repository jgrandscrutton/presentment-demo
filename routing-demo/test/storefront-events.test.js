'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const routingDemo = require('..');
const { recordStorefrontTransaction } = require('../lib/storefront-events');
const { createEventStore } = require('../lib/events/store');
const { requireRootContext } = require('../lib/transactions/authority');

const GATEWAY = 'gateway-sandbox-1';
const GBP_ACCOUNT = 'merchant-gbp';

function catalogWith({
  status = 'ok',
  gatewayMerchantId = GATEWAY,
  accounts = [{ merchantAccountId: GBP_ACCOUNT, currency: 'GBP', status: 'active', label: 'UK store' }],
} = {}) {
  const state = { status, gatewayMerchantId, accounts };
  return {
    getState: () => structuredClone(state),
    getMerchantAccounts: () => structuredClone(accounts),
    getMerchantAccountById: (id) => {
      const found = accounts.find((account) => account.merchantAccountId === id);
      return found ? structuredClone(found) : undefined;
    },
  };
}

function tempStore(t, { now = '2026-12-03T10:00:00.000Z' } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storefront-events-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let counter = 0;
  return createEventStore({
    filePath: path.join(directory, 'events.json'),
    now: () => new Date(now),
    generateId: () => `event-${++counter}`,
    getGatewayMerchantId: () => GATEWAY,
  });
}

function saleTransaction(overrides = {}) {
  return {
    id: 'sale-abc123',
    status: 'submitted_for_settlement',
    type: 'sale',
    amount: '24.50',
    currencyIsoCode: 'GBP',
    merchantAccountId: GBP_ACCOUNT,
    paymentInstrumentType: 'credit_card',
    processorResponseCode: '1000',
    processorResponseText: 'Approved',
    threeDSecureInfo: {
      status: 'authenticate_successful',
      enrolled: 'Y',
      liabilityShifted: true,
      liabilityShiftPossible: true,
    },
    creditCard: { bin: '400000', last4: '2701', cardType: 'Visa' },
    ...overrides,
  };
}

test('the console index exports the same recordStorefrontTransaction the storefront imports', () => {
  assert.equal(routingDemo.recordStorefrontTransaction, recordStorefrontTransaction);
});

test('a storefront card sale becomes a root transaction event the console can operate on', (t) => {
  const store = tempStore(t);
  const catalog = catalogWith();
  const result = recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    orderId: 'order-1',
    store,
    catalogService: catalog,
  });

  assert.deepEqual(result, { eventId: 'event-1' });
  const event = store.get('event-1');
  assert.equal(event.type, 'transaction');
  assert.equal(event.source, 'storefront');
  assert.equal(event.scenarioId, 'storefront-purchase');
  assert.equal(event.storefrontKind, 'cart');
  assert.equal(event.orderId, 'order-1');
  assert.equal(event.braintreeId, 'sale-abc123');
  assert.equal(event.gatewayMerchantId, GATEWAY);
  assert.equal(event.resolvedMerchantAccountId, GBP_ACCOUNT);
  assert.equal(event.responseMerchantAccountId, GBP_ACCOUNT);
  assert.equal(event.verified, true);
  assert.equal(event.paymentMethodType, 'card');
  assert.equal(event.amount, '24.50');
  assert.equal(event.currency, 'GBP');
  assert.equal(event.transactionStatus, 'submitted_for_settlement');
  assert.equal(event.outcome, 'succeeded');
  assert.equal(event.threeDSecurePolicy, 'required');
  assert.equal(event.threeDSecureStatus, 'authenticate_successful');
  assert.equal(event.liabilityShifted, true);
  assert.equal(event.liabilityShiftPossible, true);
  assert.equal(event.timestamp, '2026-12-03T10:00:00.000Z');

  // The console's own authority accepts the record for capture, refund and void.
  const context = requireRootContext('event-1', catalog, store);
  assert.equal(context.transactionId, 'sale-abc123');
  assert.equal(context.merchantAccountId, GBP_ACCOUNT);
  assert.equal(context.currency, 'GBP');
});

test('the record is written with the clock passed in, not the store clock', (t) => {
  const store = tempStore(t);
  const result = recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'device',
    now: new Date('2026-06-01T09:30:00.000Z'),
    store,
    catalogService: catalogWith(),
  });
  assert.equal(store.get(result.eventId).timestamp, '2026-06-01T09:30:00.000Z');
});

test('several storefront sales are appended in order to one store', (t) => {
  const store = tempStore(t);
  const first = recordStorefrontTransaction({
    transaction: saleTransaction({ id: 'sale-one' }),
    paymentMethod: 'paypal',
    kind: 'plan',
    store,
    catalogService: catalogWith(),
  });
  const second = recordStorefrontTransaction({
    transaction: saleTransaction({ id: 'sale-two', paymentInstrumentType: 'apple_pay_card' }),
    paymentMethod: 'apple_pay',
    kind: 'cart',
    store,
    catalogService: catalogWith(),
  });
  assert.notEqual(first.eventId, second.eventId);
  assert.equal(store.list().length, 2);
  assert.equal(store.get(first.eventId).threeDSecurePolicy, null, 'PayPal has no bank check policy');
  assert.equal(store.get(second.eventId).paymentMethodType, 'apple_pay');
  assert.equal(store.get(second.eventId).threeDSecurePolicy, null, 'wallets record no card policy');
});

test('a sale on an inactive account is recorded but not verified, so it stays read-only', (t) => {
  const store = tempStore(t);
  const catalog = catalogWith({
    accounts: [{ merchantAccountId: GBP_ACCOUNT, currency: 'GBP', status: 'inactive', label: 'UK store' }],
  });
  const result = recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    store,
    catalogService: catalog,
  });
  assert.equal(store.get(result.eventId).verified, false);
  assert.throws(
    () => requireRootContext(result.eventId, catalog, store),
    (error) => error.code === 'UNVERIFIED_ROUTE_READ_ONLY'
  );
});

test('an unavailable catalogue writes nothing and returns null', (t) => {
  const store = tempStore(t);
  const failed = catalogWith({ status: 'failed', accounts: [] });
  assert.equal(recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    store,
    catalogService: failed,
  }), null);
  assert.equal(recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    store,
    catalogService: catalogWith({ gatewayMerchantId: null }),
  }), null);
  const throwing = {
    getState() {
      throw new Error('catalogue offline');
    },
  };
  assert.equal(recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    store,
    catalogService: throwing,
  }), null);
  assert.equal(store.list().length, 0);
});

test('invalid input is rejected before anything is written', (t) => {
  const store = tempStore(t);
  const catalogService = catalogWith();
  const base = { transaction: saleTransaction(), paymentMethod: 'card', kind: 'cart', store, catalogService };
  assert.throws(() => recordStorefrontTransaction({ ...base, transaction: null }), TypeError);
  assert.throws(() => recordStorefrontTransaction({ ...base, transaction: saleTransaction({ id: '' }) }), TypeError);
  assert.throws(() => recordStorefrontTransaction({ ...base, transaction: saleTransaction({ merchantAccountId: undefined }) }), TypeError);
  assert.throws(() => recordStorefrontTransaction({ ...base, paymentMethod: 'venmo' }), TypeError);
  assert.throws(() => recordStorefrontTransaction({ ...base, kind: 'checkout' }), TypeError);
  assert.throws(() => recordStorefrontTransaction({ ...base, orderId: 42 }), TypeError);
  assert.equal(store.list().length, 0);
});

test('a store write failure throws, so the caller can log it and let checkout continue', () => {
  const store = {
    append() {
      throw new Error('disk full');
    },
  };
  assert.throws(() => recordStorefrontTransaction({
    transaction: saleTransaction(),
    paymentMethod: 'card',
    kind: 'cart',
    store,
    catalogService: catalogWith(),
  }), /disk full/);
});

test('the recorded response carries no client token, nonce or device data', (t) => {
  const store = tempStore(t);
  const result = recordStorefrontTransaction({
    transaction: saleTransaction({
      paypalAccount: { payerEmail: 'buyer@example.com', payerId: 'PAYER123' },
      deviceData: 'device-data-value',
      paymentMethodNonce: 'tokencc_secret_nonce_value',
    }),
    paymentMethod: 'paypal',
    kind: 'device',
    store,
    catalogService: catalogWith(),
  });
  const serialised = JSON.stringify(store.get(result.eventId));
  assert.doesNotMatch(serialised, /tokencc_secret_nonce_value/);
  assert.doesNotMatch(serialised, /device-data-value/);
  assert.doesNotMatch(serialised, /buyer@example\.com/);
});
