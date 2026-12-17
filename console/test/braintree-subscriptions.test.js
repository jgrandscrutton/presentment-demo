'use strict';

// Subscription create, find and cancel, including returned route checks
// (lib/braintree/subscriptions.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SubscriptionMerchantAccountMismatchError,
  TransactionMerchantAccountMismatchError,
} = require('../lib/braintree/errors');
const {
  createRecordingGateway,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('subscription wrappers send exact SDK request shapes', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  const created = await client.createSubscription({
    merchantAccountId: ' vmUSD ',
    paymentMethodToken: ' vault-token-123 ',
    planId: ' plan-usd ',
  });
  const found = await client.findSubscription({
    subscriptionId: ' subscription-demo ',
    merchantAccountId: ' vmUSD ',
  });
  const canceled = await client.cancelSubscription({
    subscriptionId: ' subscription-demo ',
    merchantAccountId: ' vmUSD ',
  });

  assert.equal(created.success, true);
  assert.equal(found.id, 'subscription-demo');
  assert.equal(canceled.success, true);
  assert.deepEqual(recording.calls.subscriptionCreate, [{
    merchantAccountId: 'vmUSD',
    paymentMethodToken: 'vault-token-123',
    planId: 'plan-usd',
  }]);
  assert.deepEqual(recording.calls.subscriptionFind, ['subscription-demo']);
  assert.deepEqual(recording.calls.subscriptionCancel, ['subscription-demo']);
});

test('subscription wrappers reject returned subscription and transaction route mismatches', async () => {
  const wrongSubscription = createRecordingGateway({
    subscriptionFindResponse: {
      id: 'subscription-demo',
      merchantAccountId: 'vmUSD2',
      transactions: [],
    },
  });
  await assert.rejects(
    createValidatedClient(wrongSubscription.gateway).findSubscription({
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'vmUSD',
    }),
    (error) =>
      error instanceof SubscriptionMerchantAccountMismatchError &&
      error.code === 'SUBSCRIPTION_MERCHANT_ACCOUNT_MISMATCH' &&
      error.actualMerchantAccountId === 'vmUSD2'
  );

  const wrongTransaction = createRecordingGateway({
    subscriptionCreateResponse: {
      success: true,
      subscription: {
        id: 'subscription-demo',
        merchantAccountId: 'vmUSD',
        transactions: [{ id: 'txn-wrong-route', merchantAccountId: 'vmUSD2' }],
      },
    },
  });
  await assert.rejects(
    createValidatedClient(wrongTransaction.gateway).createSubscription({
      merchantAccountId: 'vmUSD',
      paymentMethodToken: 'vault-token-123',
      planId: 'plan-usd',
    }),
    (error) =>
      error instanceof TransactionMerchantAccountMismatchError &&
      error.transactionId === 'txn-wrong-route' &&
      error.actualMerchantAccountId === 'vmUSD2'
  );

  assert.deepEqual(wrongSubscription.calls.subscriptionFind, ['subscription-demo']);
  assert.equal(wrongTransaction.calls.subscriptionCreate.length, 1);
});

test('successful subscription mutations require a routed subscription response', async () => {
  const missingSubscription = createRecordingGateway({
    subscriptionCreateResponse: { success: true },
  });
  await assert.rejects(
    createValidatedClient(missingSubscription.gateway).createSubscription({
      merchantAccountId: 'vmUSD',
      paymentMethodToken: 'vault-token-123',
      planId: 'plan-usd',
    }),
    (error) =>
      error instanceof SubscriptionMerchantAccountMismatchError &&
      error.actualMerchantAccountId === null
  );

  const wrongCancellation = createRecordingGateway({
    subscriptionCancelResponse: {
      success: true,
      subscription: {
        id: 'subscription-demo',
        merchantAccountId: 'vmUSD2',
        transactions: [],
      },
    },
  });
  await assert.rejects(
    createValidatedClient(wrongCancellation.gateway).cancelSubscription({
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'vmUSD',
    }),
    SubscriptionMerchantAccountMismatchError
  );

  const failedResult = { success: false, message: 'Plan is invalid' };
  const expectedFailure = createRecordingGateway({
    subscriptionCreateResponse: failedResult,
  });
  const result = await createValidatedClient(
    expectedFailure.gateway
  ).createSubscription({
    merchantAccountId: 'vmUSD',
    paymentMethodToken: 'vault-token-123',
    planId: 'missing-plan',
  });
  assert.strictEqual(result, failedResult);
});
