'use strict';

const {
  DEFAULT_PAYMENT_METHODS,
  IMPLEMENTED_PAYMENT_METHODS,
  normalizePaymentMethod,
} = require('../payment-methods');

// Missing values select card. A blank string also selects card only when the
// caller opts in; otherwise it goes through normalisation and is invalid.
function resolvePaymentMethod(value, { blankIsDefault = false } = {}) {
  if (value === undefined || value === null) return 'card';
  if (blankIsDefault && typeof value === 'string' && value.trim() === '') return 'card';
  return normalizePaymentMethod(value);
}

function isSupportedPaymentMethod(paymentMethod) {
  return Boolean(paymentMethod) && IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod);
}

function accountSupportsPaymentMethod(account, paymentMethod) {
  const configured = Array.isArray(account?.paymentMethods)
    ? account.paymentMethods
    : DEFAULT_PAYMENT_METHODS;
  return configured.includes(paymentMethod);
}

// Returns the problem for an unsupported method, or for a method the matched
// route does not allow, or null. The caller builds each problem so its codes,
// messages and details stay route-specific.
function paymentMethodProblem(account, paymentMethod, { matched = true, invalid, unavailable }) {
  if (!isSupportedPaymentMethod(paymentMethod)) return invalid();
  if (!matched || accountSupportsPaymentMethod(account, paymentMethod)) return null;
  return unavailable(paymentMethod);
}

// Persisted event type for a payment method (vault and transaction writers).
function paymentMethodTypeFor(paymentMethod) {
  return paymentMethod === 'paypal' ? 'paypal_account' : 'credit_card';
}

module.exports = {
  accountSupportsPaymentMethod,
  isSupportedPaymentMethod,
  paymentMethodProblem,
  paymentMethodTypeFor,
  resolvePaymentMethod,
};
