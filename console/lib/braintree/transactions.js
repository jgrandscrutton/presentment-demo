'use strict';

// Sale operation: checks the merchant account and the payment source, maps the
// 3D Secure requirement and calls Braintree. Every request names its merchant
// account explicitly. Lookup, capture, void, settlement and refund live in
// ./transaction-lifecycle.js. Used through ./client.js.

const { requireMerchantAccountId, optionalTransactionSource } = require('./validation');

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// A sale needs exactly one of: a nonce, a vaulted token or a customer.
function assertOnePaymentSource({ paymentMethodNonce, paymentMethodToken, customerId }) {
  const sources = [paymentMethodNonce, paymentMethodToken, customerId].filter(isNonBlankString);
  if (sources.length !== 1) {
    throw new TypeError(
      'Transaction sale requires exactly one paymentMethodNonce, paymentMethodToken, or customerId'
    );
  }
}

// The 3D Secure option is only meaningful for a nonce; it is never sent otherwise.
function assertThreeDSecureOption({ threeDSecureRequired, paymentMethodNonce }) {
  if (threeDSecureRequired === undefined) return;
  if (typeof threeDSecureRequired !== 'boolean') {
    throw new TypeError('threeDSecureRequired must be a boolean when provided');
  }
  if (!isNonBlankString(paymentMethodNonce)) {
    throw new TypeError('threeDSecureRequired can only be used with paymentMethodNonce');
  }
}

function buildSaleRequest({
  merchantAccountId,
  amount,
  paymentMethodNonce,
  paymentMethodToken,
  customerId,
  orderId,
  submitForSettlement,
  transactionSource,
  threeDSecureRequired,
  deviceData,
}) {
  const request = {
    amount,
    merchantAccountId,
    options: {
      submitForSettlement: Boolean(submitForSettlement),
      ...(threeDSecureRequired === undefined
        ? {}
        : { threeDSecure: { required: threeDSecureRequired } }),
    },
  };

  if (isNonBlankString(paymentMethodNonce)) request.paymentMethodNonce = paymentMethodNonce;
  if (isNonBlankString(paymentMethodToken)) request.paymentMethodToken = paymentMethodToken;
  if (isNonBlankString(customerId)) request.customerId = customerId;
  if (isNonBlankString(orderId)) request.orderId = orderId.trim();
  if (transactionSource !== undefined) request.transactionSource = transactionSource;
  if (isNonBlankString(deviceData)) {
    // Forwarded to Braintree only; never logged or stored by this wrapper.
    request.deviceData = deviceData.trim();
  }

  return request;
}

function createTransactionOperations({ gateway, validateMerchantAccountId }) {
  async function createSale({
    merchantAccountId,
    amount,
    paymentMethodNonce,
    paymentMethodToken,
    customerId,
    orderId,
    submitForSettlement = true,
    transactionSource,
    threeDSecureRequired,
    deviceData,
  } = {}) {
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Transaction sale'
    );
    validateMerchantAccountId(resolvedMerchantAccountId);
    const resolvedTransactionSource = optionalTransactionSource(transactionSource);
    assertOnePaymentSource({ paymentMethodNonce, paymentMethodToken, customerId });
    assertThreeDSecureOption({ threeDSecureRequired, paymentMethodNonce });

    const request = buildSaleRequest({
      merchantAccountId: resolvedMerchantAccountId,
      amount,
      paymentMethodNonce,
      paymentMethodToken,
      customerId,
      orderId,
      submitForSettlement,
      transactionSource: resolvedTransactionSource,
      threeDSecureRequired,
      deviceData,
    });

    return gateway.transaction.sale(request);
  }

  return {
    createSale,
  };
}

module.exports = {
  createTransactionOperations,
};
