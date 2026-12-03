'use strict';

/**
 * Console record for a storefront sale. The storefront calls this in the same
 * process after a successful `transaction.sale`, so the sale appears in
 * Activity and can be captured, refunded or voided like any other root
 * payment. It uses the console's own event store and merchant account catalogue.
 */

const { activeAccount } = require('./catalog-access');
const { getRuntimeCatalogService } = require('./catalog/runtime');
const eventStore = require('./events/store');
const { summarizeTransaction } = require('./braintree/result');
const { PAYMENT_METHOD_CARD, PAYMENT_METHOD_PAYPAL } = require('./payment-methods');

const { EventStore, createEventStore } = eventStore;

const STOREFRONT_SOURCE = 'storefront';
const STOREFRONT_SCENARIO_ID = 'storefront-purchase';
const STOREFRONT_PAYMENT_METHODS = new Set([
  PAYMENT_METHOD_CARD,
  PAYMENT_METHOD_PAYPAL,
  'apple_pay',
  'google_pay',
  'local_payment',
]);
const STOREFRONT_KINDS = new Set(['cart', 'device', 'plan']);

function requireNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

// The catalogue must be usable and name the gateway. Anything else means the
// console cannot stand behind the record, so nothing is written.
function usableCatalogState(service) {
  let state;
  try {
    state = service.getState();
  } catch {
    return null;
  }
  if (state?.status !== 'ok') return null;
  if (typeof state.gatewayMerchantId !== 'string' || state.gatewayMerchantId.trim() === '') {
    return null;
  }
  return state;
}

// The store applies its own clock. A caller-supplied `now` needs a store
// bound to that clock, built on the same file. Injected stores that are not
// the console's own are used as they are.
function storeWithClock(store, now) {
  if (now === undefined) return store;
  const clock = () => new Date(now);
  if (store instanceof EventStore) {
    return new EventStore({
      filePath: store.filePath,
      now: clock,
      generateId: store.generateId,
      getGatewayMerchantId: store.getGatewayMerchantId,
    });
  }
  if (store === eventStore) return createEventStore({ now: clock });
  return store;
}

function threeDSecureFields(transaction, paymentMethod) {
  const info = transaction.threeDSecureInfo && typeof transaction.threeDSecureInfo === 'object'
    ? transaction.threeDSecureInfo
    : null;
  return {
    // The storefront requires a bank check for card payments, so a card sale
    // is recorded as a required check. Wallets and local methods have none.
    threeDSecurePolicy: paymentMethod === PAYMENT_METHOD_CARD ? 'required' : null,
    threeDSecureStatus: typeof info?.status === 'string' ? info.status : null,
    liabilityShiftPossible: typeof info?.liabilityShiftPossible === 'boolean'
      ? info.liabilityShiftPossible
      : null,
    liabilityShifted: typeof info?.liabilityShifted === 'boolean' ? info.liabilityShifted : null,
  };
}

/**
 * Append one root `transaction` event for a storefront sale.
 *
 * Returns `{ eventId }` when the event is written, or `null` when the console
 * catalogue is unavailable (nothing is written). Invalid input throws a
 * TypeError. A store write failure throws, so the caller can log it and carry
 * on: a recording failure must never fail the checkout.
 *
 * `store` and `catalogService` default to the console's own, so the storefront
 * needs only the sale. Tests inject their own.
 */
function recordStorefrontTransaction({
  transaction,
  paymentMethod,
  kind,
  orderId = null,
  now,
  store = eventStore,
  catalogService = getRuntimeCatalogService(),
} = {}) {
  if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) {
    throw new TypeError('transaction must be a Braintree transaction object');
  }
  const braintreeId = requireNonEmptyString(transaction.id, 'transaction.id');
  const merchantAccountId = requireNonEmptyString(
    transaction.merchantAccountId,
    'transaction.merchantAccountId'
  );
  const currency = requireNonEmptyString(transaction.currencyIsoCode, 'transaction.currencyIsoCode')
    .toUpperCase();
  if (!STOREFRONT_PAYMENT_METHODS.has(paymentMethod)) {
    throw new TypeError(`paymentMethod must be one of ${[...STOREFRONT_PAYMENT_METHODS].join(', ')}`);
  }
  if (!STOREFRONT_KINDS.has(kind)) {
    throw new TypeError(`kind must be one of ${[...STOREFRONT_KINDS].join(', ')}`);
  }
  if (orderId !== null && orderId !== undefined && typeof orderId !== 'string') {
    throw new TypeError('orderId must be a string when given');
  }

  const state = usableCatalogState(catalogService);
  if (!state) return null;

  const account = activeAccount(catalogService, merchantAccountId);
  const status = typeof transaction.status === 'string' ? transaction.status : null;
  const writer = storeWithClock(store, now);
  const event = writer.append({
    type: 'transaction',
    stage: 2,
    source: STOREFRONT_SOURCE,
    endpoint: 'storefront/pay',
    scenarioId: STOREFRONT_SCENARIO_ID,
    storefrontKind: kind,
    orderId: orderId ?? null,
    resolvedMerchantAccountId: merchantAccountId,
    responseMerchantAccountId: merchantAccountId,
    verified: Boolean(account),
    paymentMethodType: paymentMethod,
    responsePaymentInstrumentType: transaction.paymentInstrumentType ?? null,
    ...threeDSecureFields(transaction, paymentMethod),
    amount: transaction.amount ?? null,
    currency,
    braintreeId,
    outcome: status === 'authorized' ? 'authorized' : 'succeeded',
    transactionStatus: status,
    request: { source: STOREFRONT_SOURCE, kind, paymentMethod },
    response: { success: true, transaction: summarizeTransaction(transaction) },
  });
  if (!event) return null;
  return { eventId: event.id };
}

module.exports = {
  STOREFRONT_KINDS,
  STOREFRONT_PAYMENT_METHODS,
  STOREFRONT_SCENARIO_ID,
  STOREFRONT_SOURCE,
  recordStorefrontTransaction,
};
