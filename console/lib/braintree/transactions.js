'use strict';

// Sale, lookup, capture, void, Sandbox settlement and refund operations. Every
// operation checks the merchant account against the catalog before the Braintree
// call and rejects a returned transaction that belongs to another account.
// Used through ./client.js.

const { assertReturnedMerchantAccount } = require('./ownership');
const {
  optionalTransactionSource,
  optionalTrimmedAmount,
  requireMerchantAccountId,
  requireOperation,
  requireTransactionId,
} = require('./validation');

function normalizeSettlementResponse(response) {
  const isObject = response && typeof response === 'object';
  const nestedTransaction = isObject && response.transaction &&
    typeof response.transaction === 'object'
    ? response.transaction
    : null;
  const directTransaction = !nestedTransaction && isObject &&
    typeof response.id === 'string' && response.id.trim() !== ''
    ? response
    : null;
  const transaction = nestedTransaction || directTransaction;
  const explicitSuccess = isObject && typeof response.success === 'boolean'
    ? response.success
    : null;
  const success = explicitSuccess ?? Boolean(transaction?.id);

  return {
    ...(nestedTransaction ? response : {}),
    success,
    transaction,
    message: typeof response?.message === 'string' && response.message.trim() !== ''
      ? response.message
      : success
        ? null
        : 'Braintree did not return a settled transaction.',
  };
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
    const paymentSources = [paymentMethodNonce, paymentMethodToken, customerId].filter(
      (value) => typeof value === 'string' && value.trim() !== ''
    );

    if (paymentSources.length !== 1) {
      throw new TypeError(
        'Transaction sale requires exactly one paymentMethodNonce, paymentMethodToken, or customerId'
      );
    }
    if (
      threeDSecureRequired !== undefined &&
      typeof threeDSecureRequired !== 'boolean'
    ) {
      throw new TypeError('threeDSecureRequired must be a boolean when provided');
    }
    if (
      threeDSecureRequired !== undefined &&
      !(typeof paymentMethodNonce === 'string' && paymentMethodNonce.trim() !== '')
    ) {
      throw new TypeError(
        'threeDSecureRequired can only be used with paymentMethodNonce'
      );
    }

    const request = {
      amount,
      merchantAccountId: resolvedMerchantAccountId,
      options: {
        submitForSettlement: Boolean(submitForSettlement),
        ...(threeDSecureRequired === undefined
          ? {}
          : { threeDSecure: { required: threeDSecureRequired } }),
      },
    };

    if (typeof paymentMethodNonce === 'string' && paymentMethodNonce.trim() !== '') {
      request.paymentMethodNonce = paymentMethodNonce;
    }
    if (typeof paymentMethodToken === 'string' && paymentMethodToken.trim() !== '') {
      request.paymentMethodToken = paymentMethodToken;
    }
    if (typeof customerId === 'string' && customerId.trim() !== '') {
      request.customerId = customerId;
    }
    if (typeof orderId === 'string' && orderId.trim() !== '') {
      request.orderId = orderId.trim();
    }
    if (resolvedTransactionSource !== undefined) {
      request.transactionSource = resolvedTransactionSource;
    }
    if (typeof deviceData === 'string' && deviceData.trim() !== '') {
      // Forwarded to Braintree only; never logged or stored by this wrapper.
      request.deviceData = deviceData.trim();
    }

    return gateway.transaction.sale(request);
  }

  async function findTransaction({ transactionId, merchantAccountId } = {}) {
    const resolvedTransactionId = requireTransactionId(
      transactionId,
      'Transaction lookup'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Transaction lookup'
    );
    const find = requireOperation('transaction lookup', gateway?.transaction?.find);

    // Keep this check adjacent to the SDK call. A catalog refresh can invalidate
    // an account without requiring this gateway client to be recreated.
    validateMerchantAccountId(resolvedMerchantAccountId);
    const transaction = await find.call(gateway.transaction, resolvedTransactionId);
    assertReturnedMerchantAccount(transaction, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
      requireTransaction: true,
    });

    return transaction;
  }

  async function captureTransaction({ transactionId, merchantAccountId, amount } = {}) {
    const resolvedTransactionId = requireTransactionId(
      transactionId,
      'Transaction capture'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Transaction capture'
    );
    const resolvedAmount = optionalTrimmedAmount(amount);
    const submitForSettlement = requireOperation(
      'transaction capture',
      gateway?.transaction?.submitForSettlement
    );

    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = resolvedAmount === undefined
      ? await submitForSettlement.call(gateway.transaction, resolvedTransactionId)
      : await submitForSettlement.call(
          gateway.transaction,
          resolvedTransactionId,
          resolvedAmount
        );
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
    });

    return result;
  }

  async function voidTransaction({ transactionId, merchantAccountId } = {}) {
    const resolvedTransactionId = requireTransactionId(
      transactionId,
      'Transaction void'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Transaction void'
    );
    const voidOperation = requireOperation('transaction void', gateway?.transaction?.void);

    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = await voidOperation.call(gateway.transaction, resolvedTransactionId);
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
    });

    return result;
  }

  async function settleTransaction({ transactionId, merchantAccountId } = {}) {
    const resolvedTransactionId = requireTransactionId(
      transactionId,
      'Sandbox transaction settlement'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Sandbox transaction settlement'
    );
    const settle = requireOperation(
      'sandbox transaction settlement',
      gateway?.testing?.settle
    );

    validateMerchantAccountId(resolvedMerchantAccountId);
    const response = await settle.call(gateway.testing, resolvedTransactionId);
    // The Node SDK's Sandbox testing helper returns the Transaction directly,
    // while other versions or adapters can return a Result-like wrapper.
    // Normalize every observed shape so callers always receive an explicit
    // success flag and transaction field.
    const result = normalizeSettlementResponse(response);
    assertReturnedMerchantAccount(result.transaction, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
      requireTransaction: result.success === true,
    });

    return result;
  }

  async function refundTransaction({ transactionId, merchantAccountId, amount } = {}) {
    const resolvedTransactionId = requireTransactionId(
      transactionId,
      'Transaction refund'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Transaction refund'
    );
    const resolvedAmount = optionalTrimmedAmount(amount);
    const refund = requireOperation('transaction refund', gateway?.transaction?.refund);
    const options = {
      merchantAccountId: resolvedMerchantAccountId,
    };
    if (resolvedAmount !== undefined) options.amount = resolvedAmount;

    // Passing merchantAccountId is deliberate even for a full refund: omission
    // permits Braintree to use the gateway default account.
    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = await refund.call(
      gateway.transaction,
      resolvedTransactionId,
      options
    );
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
    });

    return result;
  }
  return {
    createSale,
    findTransaction,
    captureTransaction,
    voidTransaction,
    settleTransaction,
    refundTransaction,
  };
}

module.exports = {
  createTransactionOperations,
};
