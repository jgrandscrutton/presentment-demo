'use strict';

// Input checks run before any Braintree call: trims and rejects blank identifiers,
// amounts and transaction sources, and checks that the SDK offers the operation.
// Throws the error classes from ./errors.js. Used by every operation module.

const {
  IdentifierRequiredError,
  InvalidTransactionSourceError,
  MerchantAccountIdRequiredError,
  TransactionIdRequiredError,
} = require('./errors');

const RECURRING_TRANSACTION_SOURCES = new Set(['recurring_first', 'recurring']);

function requireMerchantAccountId(merchantAccountId, operation) {
  if (typeof merchantAccountId !== 'string' || merchantAccountId.trim() === '') {
    throw new MerchantAccountIdRequiredError(operation);
  }

  return merchantAccountId.trim();
}

function requireTransactionId(transactionId, operation) {
  if (typeof transactionId !== 'string' || transactionId.trim() === '') {
    throw new TransactionIdRequiredError(operation);
  }

  return transactionId.trim();
}

function requireIdentifier(value, identifierName, operation) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new IdentifierRequiredError(identifierName, operation);
  }

  return value.trim();
}

function requireSignedWebhookField(value, identifierName, operation) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new IdentifierRequiredError(identifierName, operation);
  }

  // Signature validation must receive the exact form value sent by Braintree.
  return value;
}

function optionalTransactionSource(transactionSource) {
  if (transactionSource === undefined) return undefined;
  if (
    typeof transactionSource !== 'string' ||
    !RECURRING_TRANSACTION_SOURCES.has(transactionSource)
  ) {
    throw new InvalidTransactionSourceError(transactionSource);
  }

  return transactionSource;
}

function optionalTrimmedAmount(amount) {
  if (amount === undefined || amount === null) return undefined;
  if (typeof amount !== 'string' && typeof amount !== 'number') {
    throw new TypeError('amount must be a string or finite number');
  }

  const resolved = typeof amount === 'string' ? amount.trim() : String(amount);
  if (resolved === '' || (typeof amount === 'number' && !Number.isFinite(amount))) {
    throw new TypeError('amount must be a non-empty finite value');
  }

  return resolved;
}

function requireOperation(operation, candidate) {
  if (typeof candidate !== 'function') {
    throw new TypeError(`The Braintree gateway does not support ${operation}`);
  }

  return candidate;
}

module.exports = {
  optionalTransactionSource,
  optionalTrimmedAmount,
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
  requireSignedWebhookField,
  requireTransactionId,
};
