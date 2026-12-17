// Helpers the billing modules share: the error that stops an operation, pence as pounds text, and the Braintree not-found check.
// Used by every module in services/billing/ except reconcile.js.
const { httpError } = require('../http-error');

// Stops a billing operation with a message the shopper can read. Refusals default to 400; callers pass 409, 502 or 503 when that is the truth.
function fail(message, status = 400) { throw httpError(message, status); }

// Pence as the two-decimal text Braintree takes: 760 becomes '7.60'.
const pounds = pence => (pence / 100).toFixed(2);

// Braintree reports a customer, subscription or plan that does not exist in more than one shape.
const isNotFound = error => error?.type === 'notFoundError' || error?.name === 'NotFoundError' || error?.statusCode === 404;

module.exports = { fail, pounds, isNotFound };
