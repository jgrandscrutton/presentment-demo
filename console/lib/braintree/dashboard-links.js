'use strict';

// Links from console rows to the Braintree Sandbox dashboard. Returns null unless
// both IDs are safe identifiers, so a stored value can never build a foreign URL.
// Used through ./result.js.

const { SAFE_IDENTIFIER_PATTERN } = require('../values');

const SANDBOX_BASE_URL = 'https://sandbox.braintreegateway.com';

function buildSandboxResourceUrl(merchantId, collection, resourceId) {
  if (
    typeof merchantId !== 'string' ||
    !SAFE_IDENTIFIER_PATTERN.test(merchantId) ||
    typeof resourceId !== 'string' ||
    !SAFE_IDENTIFIER_PATTERN.test(resourceId)
  ) {
    return null;
  }

  return `${SANDBOX_BASE_URL}/merchants/${encodeURIComponent(
    merchantId
  )}/${collection}/${encodeURIComponent(resourceId)}`;
}

function buildSandboxTransactionUrl(merchantId, transactionId) {
  return buildSandboxResourceUrl(merchantId, 'transactions', transactionId);
}

function buildSandboxSubscriptionUrl(merchantId, subscriptionId) {
  return buildSandboxResourceUrl(merchantId, 'subscriptions', subscriptionId);
}

module.exports = {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
};
