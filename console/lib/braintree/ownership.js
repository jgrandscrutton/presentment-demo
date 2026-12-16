'use strict';

// Rejects a Braintree response whose transaction, subscription or dispute belongs
// to a different merchant account than the one the request selected. Used by the
// transaction, subscription and dispute operations.

const {
  DisputeMerchantAccountMismatchError,
  SubscriptionMerchantAccountMismatchError,
  TransactionMerchantAccountMismatchError,
} = require('./errors');

function assertReturnedMerchantAccount(
  transaction,
  { transactionId, merchantAccountId, requireTransaction = false }
) {
  if (!transaction && !requireTransaction) return;

  const actualMerchantAccountId = transaction?.merchantAccountId ?? null;
  if (actualMerchantAccountId !== merchantAccountId) {
    throw new TransactionMerchantAccountMismatchError({
      transactionId,
      expectedMerchantAccountId: merchantAccountId,
      actualMerchantAccountId,
    });
  }
}

function getReturnedSubscription(response) {
  if (response?.subscription && typeof response.subscription === 'object') {
    return response.subscription;
  }

  if (
    response &&
    typeof response === 'object' &&
    (
      Object.hasOwn(response, 'merchantAccountId') ||
      Object.hasOwn(response, 'planId') ||
      Array.isArray(response.transactions)
    )
  ) {
    return response;
  }

  return null;
}

function assertReturnedSubscriptionRoute(
  response,
  { subscriptionId, merchantAccountId, requireSubscription = false }
) {
  const subscription = getReturnedSubscription(response);
  if (!subscription && !requireSubscription) return;

  const resolvedSubscriptionId = subscription?.id ?? subscriptionId ?? null;
  const actualMerchantAccountId = subscription?.merchantAccountId ?? null;
  if (actualMerchantAccountId !== merchantAccountId) {
    throw new SubscriptionMerchantAccountMismatchError({
      subscriptionId: resolvedSubscriptionId,
      expectedMerchantAccountId: merchantAccountId,
      actualMerchantAccountId,
    });
  }

  if (!Array.isArray(subscription.transactions)) return;
  for (const transaction of subscription.transactions) {
    assertReturnedMerchantAccount(transaction, {
      transactionId: transaction?.id ?? null,
      merchantAccountId,
      requireTransaction: true,
    });
  }
}

function getReturnedDispute(response) {
  if (response?.dispute && typeof response.dispute === 'object') {
    return response.dispute;
  }

  if (
    response &&
    typeof response === 'object' &&
    (
      Object.hasOwn(response, 'merchantAccountId') ||
      Object.hasOwn(response, 'status') ||
      Object.hasOwn(response, 'transactionDetails')
    )
  ) {
    return response;
  }

  return null;
}

function assertReturnedDisputeRoute(
  response,
  { disputeId, merchantAccountId, requireDispute = false }
) {
  const dispute = getReturnedDispute(response);
  if (!dispute && !requireDispute) return;

  const resolvedDisputeId = dispute?.id ?? disputeId ?? null;
  const actualMerchantAccountId = dispute?.merchantAccountId ?? null;
  if (actualMerchantAccountId !== merchantAccountId) {
    throw new DisputeMerchantAccountMismatchError({
      disputeId: resolvedDisputeId,
      expectedMerchantAccountId: merchantAccountId,
      actualMerchantAccountId,
    });
  }
}

module.exports = {
  assertReturnedDisputeRoute,
  assertReturnedMerchantAccount,
  assertReturnedSubscriptionRoute,
};
