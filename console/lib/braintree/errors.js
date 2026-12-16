'use strict';

// Error classes thrown by the Braintree operations before or after a gateway call.
// Each has a stable `code`; the API layer turns them into problem responses.

const { MerchantAccountNotFoundError } = require('../catalog/errors');

class MerchantAccountIdRequiredError extends TypeError {
  constructor(operation) {
    super(`${operation} requires an explicit merchantAccountId`);
    this.name = 'MerchantAccountIdRequiredError';
    this.code = 'MERCHANT_ACCOUNT_ID_REQUIRED';
  }
}

class UnknownMerchantAccountError extends MerchantAccountNotFoundError {
  constructor(merchantAccountId) {
    super(merchantAccountId);
    this.name = 'UnknownMerchantAccountError';
  }
}

class TransactionIdRequiredError extends TypeError {
  constructor(operation) {
    super(`${operation} requires a transactionId`);
    this.name = 'TransactionIdRequiredError';
    this.code = 'TRANSACTION_ID_REQUIRED';
  }
}

class TransactionMerchantAccountMismatchError extends Error {
  constructor({ transactionId, expectedMerchantAccountId, actualMerchantAccountId }) {
    super(
      `Transaction ${transactionId} belongs to merchant account ` +
      `${actualMerchantAccountId || '(missing)'}, not ${expectedMerchantAccountId}`
    );
    this.name = 'TransactionMerchantAccountMismatchError';
    this.code = 'TRANSACTION_MERCHANT_ACCOUNT_MISMATCH';
    this.transactionId = transactionId;
    this.expectedMerchantAccountId = expectedMerchantAccountId;
    this.actualMerchantAccountId = actualMerchantAccountId ?? null;
  }
}

class IdentifierRequiredError extends TypeError {
  constructor(identifierName, operation) {
    super(`${operation} requires a non-empty ${identifierName}`);
    this.name = 'IdentifierRequiredError';
    this.code = `${identifierName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}_REQUIRED`;
    this.identifierName = identifierName;
  }
}

class InvalidTransactionSourceError extends TypeError {
  constructor(transactionSource) {
    super(
      'Transaction sale transactionSource must be recurring_first or recurring when provided'
    );
    this.name = 'InvalidTransactionSourceError';
    this.code = 'INVALID_TRANSACTION_SOURCE';
    this.transactionSource = transactionSource ?? null;
  }
}

class SubscriptionMerchantAccountMismatchError extends Error {
  constructor({ subscriptionId, expectedMerchantAccountId, actualMerchantAccountId }) {
    super(
      `Subscription ${subscriptionId || '(missing)'} belongs to merchant account ` +
      `${actualMerchantAccountId || '(missing)'}, not ${expectedMerchantAccountId}`
    );
    this.name = 'SubscriptionMerchantAccountMismatchError';
    this.code = 'SUBSCRIPTION_MERCHANT_ACCOUNT_MISMATCH';
    this.subscriptionId = subscriptionId ?? null;
    this.expectedMerchantAccountId = expectedMerchantAccountId;
    this.actualMerchantAccountId = actualMerchantAccountId ?? null;
  }
}

class DisputeMerchantAccountMismatchError extends Error {
  constructor({ disputeId, expectedMerchantAccountId, actualMerchantAccountId }) {
    super(
      `Dispute ${disputeId || '(missing)'} belongs to merchant account ` +
      `${actualMerchantAccountId || '(missing)'}, not ${expectedMerchantAccountId}`
    );
    this.name = 'DisputeMerchantAccountMismatchError';
    this.code = 'DISPUTE_MERCHANT_ACCOUNT_MISMATCH';
    this.disputeId = disputeId ?? null;
    this.expectedMerchantAccountId = expectedMerchantAccountId;
    this.actualMerchantAccountId = actualMerchantAccountId ?? null;
  }
}

module.exports = {
  DisputeMerchantAccountMismatchError,
  IdentifierRequiredError,
  InvalidTransactionSourceError,
  MerchantAccountIdRequiredError,
  SubscriptionMerchantAccountMismatchError,
  TransactionIdRequiredError,
  TransactionMerchantAccountMismatchError,
  UnknownMerchantAccountError,
};
