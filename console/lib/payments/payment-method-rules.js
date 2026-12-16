'use strict';

// Payment-method rules for one payment or recurring start: which method was
// asked for, whether the account allows it, and the problem to return when it
// does not. Used by the payment routes, recurring and audit writers. The method
// list itself lives in lib/payment-methods.js.

const { ApiProblem } = require('../http');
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

function invalidPaymentMethodProblem(details) {
  return new ApiProblem(400, 'INVALID_PAYMENT_METHOD', 'Choose Card or PayPal.', details);
}

function unavailablePaymentMethodProblem(paymentMethod, details) {
  const label = paymentMethod === 'paypal' ? 'PayPal' : 'Card';
  return new ApiProblem(
    422,
    'PAYMENT_METHOD_UNAVAILABLE',
    `${label} is not enabled on the selected route. Choose an available method or another routing intent.`,
    details
  );
}

// Returns the problem for an unsupported method, or for a method the matched
// route does not allow, or null. `details` is the body both problems carry.
function paymentMethodProblem(account, paymentMethod, { matched = true, details = {} } = {}) {
  if (!isSupportedPaymentMethod(paymentMethod)) return invalidPaymentMethodProblem(details);
  if (!matched || accountSupportsPaymentMethod(account, paymentMethod)) return null;
  return unavailablePaymentMethodProblem(paymentMethod, details);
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
