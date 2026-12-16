'use strict';

const SANDBOX_BASE_URL = 'https://sandbox.braintreegateway.com';
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;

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
