'use strict';

/**
 * Raw merchant ID from the environment. BRAINTREE_MERCHANT_ID takes precedence
 * over the legacy MERCHANT_ID. The value is returned untrimmed and may be
 * undefined; callers that need a validated ID should use getMerchantId().
 */
function readMerchantId(environment = process.env) {
  return environment.BRAINTREE_MERCHANT_ID || environment.MERCHANT_ID;
}

/**
 * Trimmed, required merchant ID. Throws when the environment has no non-blank
 * value, so callers never receive an empty merchant ID.
 */
function getMerchantId(environment = process.env) {
  const merchantId = readMerchantId(environment);
  if (
    typeof merchantId !== 'string' ||
    merchantId.trim() === ''
  ) {
    throw new Error('Missing Braintree Sandbox configuration: MERCHANT_ID');
  }

  return merchantId.trim();
}

module.exports = {
  getMerchantId,
  readMerchantId,
};
