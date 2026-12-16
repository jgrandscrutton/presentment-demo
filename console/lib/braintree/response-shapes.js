'use strict';

// Reads the parts of a Braintree response (customer, payment method, card
// verification, subscription) whatever shape the SDK returned. Pure functions
// with no network access. Used by summaries.js and route-proof.js.

const { redact } = require('../inspector/redact');
const { PAYMENT_METHOD_CARD, PAYMENT_METHOD_PAYPAL } = require('../payment-methods');

function serializeValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

function pickSafeFields(value, fields) {
  if (!value || typeof value !== 'object') return null;

  return redact(Object.fromEntries(
    fields
      .filter((field) => value[field] !== undefined && value[field] !== null)
      .map((field) => [field, serializeValue(value[field])])
  ));
}

function getCustomer(resultOrCustomer) {
  if (resultOrCustomer?.customer && typeof resultOrCustomer.customer === 'object') {
    return resultOrCustomer.customer;
  }

  if (
    resultOrCustomer &&
    typeof resultOrCustomer === 'object' &&
    (
      Array.isArray(resultOrCustomer.creditCards) ||
      Array.isArray(resultOrCustomer.paypalAccounts) ||
      Array.isArray(resultOrCustomer.paymentMethods)
    )
  ) {
    return resultOrCustomer;
  }

  return null;
}

function getPaymentMethod(resultOrCustomer, customer = getCustomer(resultOrCustomer)) {
  for (const candidate of [
    resultOrCustomer?.paymentMethod,
    resultOrCustomer?.creditCard,
    resultOrCustomer?.paypalAccount,
  ]) {
    if (candidate && typeof candidate === 'object') return candidate;
  }

  const paymentMethods = [
    ...(Array.isArray(customer?.creditCards) ? customer.creditCards : []),
    ...(Array.isArray(customer?.paypalAccounts) ? customer.paypalAccounts : []),
    ...(Array.isArray(customer?.paymentMethods) ? customer.paymentMethods : []),
  ].filter((candidate) => candidate && typeof candidate === 'object');

  return paymentMethods.find((candidate) => candidate.default === true) ||
    paymentMethods[0] ||
    null;
}

function getVaultPaymentMethodInfo(resultOrCustomer) {
  const customer = getCustomer(resultOrCustomer);
  if (resultOrCustomer?.paypalAccount && typeof resultOrCustomer.paypalAccount === 'object') {
    return { paymentMethod: resultOrCustomer.paypalAccount, type: PAYMENT_METHOD_PAYPAL };
  }
  if (resultOrCustomer?.creditCard && typeof resultOrCustomer.creditCard === 'object') {
    return { paymentMethod: resultOrCustomer.creditCard, type: PAYMENT_METHOD_CARD };
  }

  const paypalAccounts = Array.isArray(customer?.paypalAccounts)
    ? customer.paypalAccounts.filter((candidate) => candidate && typeof candidate === 'object')
    : [];
  const creditCards = Array.isArray(customer?.creditCards)
    ? customer.creditCards.filter((candidate) => candidate && typeof candidate === 'object')
    : [];
  const selectedPayPal = paypalAccounts.find((candidate) => candidate.default === true) ||
    paypalAccounts[0];
  const selectedCard = creditCards.find((candidate) => candidate.default === true) ||
    creditCards[0];
  if (selectedPayPal && !selectedCard) {
    return { paymentMethod: selectedPayPal, type: PAYMENT_METHOD_PAYPAL };
  }
  if (selectedCard) {
    return { paymentMethod: selectedCard, type: PAYMENT_METHOD_CARD };
  }

  const paymentMethod = getPaymentMethod(resultOrCustomer, customer);
  const constructorName = paymentMethod?.constructor?.name;
  const explicitType = String(
    paymentMethod?.paymentInstrumentType || paymentMethod?.type || ''
  ).trim().toLowerCase();
  const type = constructorName === 'PayPalAccount' ||
    explicitType === PAYMENT_METHOD_PAYPAL ||
    explicitType === 'paypal_account'
    ? PAYMENT_METHOD_PAYPAL
    : paymentMethod
      ? PAYMENT_METHOD_CARD
      : null;
  return { paymentMethod, type };
}

function getCardVerification(resultOrCustomer) {
  for (const candidate of [
    resultOrCustomer?.verification,
    resultOrCustomer?.creditCardVerification,
  ]) {
    if (candidate && typeof candidate === 'object') return candidate;
  }

  const customer = getCustomer(resultOrCustomer);
  const paymentMethod = getPaymentMethod(resultOrCustomer, customer);
  if (paymentMethod?.verification && typeof paymentMethod.verification === 'object') {
    return paymentMethod.verification;
  }

  const paymentMethods = [
    ...(Array.isArray(customer?.creditCards) ? customer.creditCards : []),
    ...(Array.isArray(customer?.paymentMethods) ? customer.paymentMethods : []),
  ];
  return paymentMethods.find(
    (candidate) => candidate?.verification && typeof candidate.verification === 'object'
  )?.verification || null;
}

function optionalCurrencyText(value) {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().toUpperCase()
    : null;
}

function normalizeIdentifier(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function getSubscription(subscriptionOrResult) {
  if (
    subscriptionOrResult?.subscription &&
    typeof subscriptionOrResult.subscription === 'object'
  ) {
    return subscriptionOrResult.subscription;
  }

  if (
    subscriptionOrResult &&
    typeof subscriptionOrResult === 'object' &&
    (
      Object.hasOwn(subscriptionOrResult, 'merchantAccountId') ||
      Object.hasOwn(subscriptionOrResult, 'planId') ||
      Array.isArray(subscriptionOrResult.transactions)
    )
  ) {
    return subscriptionOrResult;
  }

  return null;
}

module.exports = {
  getCardVerification,
  getCustomer,
  getSubscription,
  getVaultPaymentMethodInfo,
  optionalCurrencyText,
  normalizeIdentifier,
  pickSafeFields,
  serializeValue,
};
