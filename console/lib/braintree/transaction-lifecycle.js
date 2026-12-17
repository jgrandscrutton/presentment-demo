'use strict';

// Operations on a transaction after it exists: lookup, capture, void, Sandbox
// settlement and refund. Each one checks the merchant account against the catalog
// before the Braintree call and rejects a returned transaction that belongs to
// another account. Used through ./client.js.

const { assertReturnedMerchantAccount } = require('./ownership');
const {
  optionalTrimmedAmount,
  requireMerchantAccountId,
  requireOperation,
  requireTransactionId,
} = require('./validation');

// The Node SDK's Sandbox testing helper returns the Transaction directly, while
// other versions or adapters can return a Result-like wrapper. Every observed
// shape is normalized so callers always receive an explicit success flag and
// transaction field.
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

// The transaction ID is checked first, then the merchant account, for every
// operation; `operation` is the label used in the error message.
function resolveTransactionTarget({ transactionId, merchantAccountId } = {}, operation) {
  return {
    transactionId: requireTransactionId(transactionId, operation),
    merchantAccountId: requireMerchantAccountId(merchantAccountId, operation),
  };
}

function createTransactionLifecycleOperations({ gateway, validateMerchantAccountId }) {
  // Keep the catalog check adjacent to each SDK call. A catalog refresh can
  // invalidate an account without requiring this gateway client to be recreated.
  async function findTransaction(input = {}) {
    const target = resolveTransactionTarget(input, 'Transaction lookup');
    const find = requireOperation('transaction lookup', gateway?.transaction?.find);

    validateMerchantAccountId(target.merchantAccountId);
    const transaction = await find.call(gateway.transaction, target.transactionId);
    assertReturnedMerchantAccount(transaction, {
      transactionId: target.transactionId,
      merchantAccountId: target.merchantAccountId,
      requireTransaction: true,
    });

    return transaction;
  }

  async function captureTransaction(input = {}) {
    const target = resolveTransactionTarget(input, 'Transaction capture');
    const amount = optionalTrimmedAmount(input.amount);
    const submitForSettlement = requireOperation(
      'transaction capture',
      gateway?.transaction?.submitForSettlement
    );

    validateMerchantAccountId(target.merchantAccountId);
    const result = amount === undefined
      ? await submitForSettlement.call(gateway.transaction, target.transactionId)
      : await submitForSettlement.call(gateway.transaction, target.transactionId, amount);
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: target.transactionId,
      merchantAccountId: target.merchantAccountId,
    });

    return result;
  }

  async function voidTransaction(input = {}) {
    const target = resolveTransactionTarget(input, 'Transaction void');
    const voidOperation = requireOperation('transaction void', gateway?.transaction?.void);

    validateMerchantAccountId(target.merchantAccountId);
    const result = await voidOperation.call(gateway.transaction, target.transactionId);
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: target.transactionId,
      merchantAccountId: target.merchantAccountId,
    });

    return result;
  }

  async function settleTransaction(input = {}) {
    const target = resolveTransactionTarget(input, 'Sandbox transaction settlement');
    const settle = requireOperation(
      'sandbox transaction settlement',
      gateway?.testing?.settle
    );

    validateMerchantAccountId(target.merchantAccountId);
    const response = await settle.call(gateway.testing, target.transactionId);
    const result = normalizeSettlementResponse(response);
    assertReturnedMerchantAccount(result.transaction, {
      transactionId: target.transactionId,
      merchantAccountId: target.merchantAccountId,
      requireTransaction: result.success === true,
    });

    return result;
  }

  async function refundTransaction(input = {}) {
    const target = resolveTransactionTarget(input, 'Transaction refund');
    const amount = optionalTrimmedAmount(input.amount);
    const refund = requireOperation('transaction refund', gateway?.transaction?.refund);
    // Passing merchantAccountId is deliberate even for a full refund: omission
    // permits Braintree to use the gateway default account.
    const options = { merchantAccountId: target.merchantAccountId };
    if (amount !== undefined) options.amount = amount;

    validateMerchantAccountId(target.merchantAccountId);
    const result = await refund.call(gateway.transaction, target.transactionId, options);
    assertReturnedMerchantAccount(result?.transaction, {
      transactionId: target.transactionId,
      merchantAccountId: target.merchantAccountId,
    });

    return result;
  }

  return {
    findTransaction,
    captureTransaction,
    voidTransaction,
    settleTransaction,
    refundTransaction,
  };
}

module.exports = {
  createTransactionLifecycleOperations,
};
