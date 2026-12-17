'use strict';

// Checks shared by every operation: merchant account freshness, catalog
// failures, identifier rules and missing SDK APIs (lib/braintree/client.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  IdentifierRequiredError,
  UnknownMerchantAccountError,
} = require('../lib/braintree/errors');
const { CatalogUnavailableError } = require('../lib/catalog/errors');
const {
  createRecordingGateway,
  createMutableCatalog,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('unknown and inactive IDs are blocked before client-token or sale gateway calls', async () => {
  for (const [merchantAccountId, status] of [
    ['unknown-account', undefined],
    ['inactive-account', 'suspended'],
  ]) {
    const recording = createRecordingGateway();
    const catalog = createMutableCatalog([
      ['active-account', 'active'],
      ...(status ? [[merchantAccountId, status]] : []),
    ]);
    const client = createValidatedClient(recording.gateway, catalog);

    await assert.rejects(
      client.generateClientToken({ merchantAccountId }),
      (error) =>
        error instanceof UnknownMerchantAccountError &&
        error.code === 'UNKNOWN_MERCHANT_ACCOUNT'
    );
    await assert.rejects(
      client.createSale({
        merchantAccountId,
        amount: '1.00',
        paymentMethodNonce: 'fake-valid-nonce',
      }),
      (error) =>
        error instanceof UnknownMerchantAccountError &&
        error.code === 'UNKNOWN_MERCHANT_ACCOUNT'
    );

    assert.deepEqual(recording.calls.clientToken, []);
    assert.deepEqual(recording.calls.sale, []);
  }
});

test('an ID removed by refresh is stale and blocked before every gateway call', async () => {
  const recording = createRecordingGateway();
  const catalog = createMutableCatalog([['previous-account', 'active']]);
  const client = createValidatedClient(recording.gateway, catalog);

  catalog.replace([['replacement-account', 'active']]);

  await assert.rejects(
    client.generateClientToken({ merchantAccountId: 'previous-account' }),
    UnknownMerchantAccountError
  );
  await assert.rejects(
    client.createSale({
      merchantAccountId: 'previous-account',
      amount: '1.00',
      paymentMethodNonce: 'fake-valid-nonce',
    }),
    UnknownMerchantAccountError
  );
  assert.deepEqual(recording.calls.clientToken, []);
  assert.deepEqual(recording.calls.sale, []);
});

test('an unavailable catalog fails closed before every gateway call', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway, {
    assertMerchantAccountId() {
      throw new CatalogUnavailableError('Discovery failed safely.');
    },
  });

  await assert.rejects(
    client.generateClientToken({ merchantAccountId: 'candidate-account' }),
    CatalogUnavailableError
  );
  await assert.rejects(
    client.createSale({
      merchantAccountId: 'candidate-account',
      amount: '1.00',
      paymentMethodNonce: 'fake-valid-nonce',
    }),
    CatalogUnavailableError
  );
  assert.deepEqual(recording.calls.clientToken, []);
  assert.deepEqual(recording.calls.sale, []);
});

test('vault and subscription wrappers require non-empty identifiers', async () => {
  const cases = [
    ['createVaultedCustomer', 'customerCreate', {
      customerId: ' ',
      paymentMethodNonce: 'fake-valid-nonce',
      merchantAccountId: 'vmUSD',
    }, 'customerId'],
    ['createVaultedCustomer', 'customerCreate', {
      customerId: 'demo-customer',
      paymentMethodNonce: null,
      merchantAccountId: 'vmUSD',
    }, 'paymentMethodNonce'],
    ['findCustomer', 'customerFind', {
      customerId: '',
      merchantAccountId: 'vmUSD',
    }, 'customerId'],
    ['createSubscription', 'subscriptionCreate', {
      merchantAccountId: 'vmUSD',
      paymentMethodToken: '',
      planId: 'plan-usd',
    }, 'paymentMethodToken'],
    ['createSubscription', 'subscriptionCreate', {
      merchantAccountId: 'vmUSD',
      paymentMethodToken: 'vault-token-123',
      planId: undefined,
    }, 'planId'],
    ['findSubscription', 'subscriptionFind', {
      subscriptionId: ' ',
      merchantAccountId: 'vmUSD',
    }, 'subscriptionId'],
    ['cancelSubscription', 'subscriptionCancel', {
      subscriptionId: null,
      merchantAccountId: 'vmUSD',
    }, 'subscriptionId'],
  ];

  for (const [method, callName, input, identifierName] of cases) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client[method](input),
      (error) =>
        error instanceof IdentifierRequiredError &&
        error.identifierName === identifierName
    );
    assert.deepEqual(recording.calls[callName], []);
  }
});

test('a stale account blocks every vault and subscription SDK call', async () => {
  const recording = createRecordingGateway();
  const catalog = createMutableCatalog([['stale-account', 'active']]);
  const client = createValidatedClient(recording.gateway, catalog);
  catalog.replace([['replacement-account', 'active']]);

  const operations = [
    ['createVaultedCustomer', {
      customerId: 'demo-customer',
      paymentMethodNonce: 'fake-valid-nonce',
      merchantAccountId: 'stale-account',
    }],
    ['findCustomer', {
      customerId: 'demo-customer',
      merchantAccountId: 'stale-account',
    }],
    ['createSubscription', {
      merchantAccountId: 'stale-account',
      paymentMethodToken: 'vault-token-123',
      planId: 'plan-usd',
    }],
    ['findSubscription', {
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'stale-account',
    }],
    ['cancelSubscription', {
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'stale-account',
    }],
  ];

  for (const [method, input] of operations) {
    await assert.rejects(client[method](input), UnknownMerchantAccountError);
  }

  for (const callName of [
    'customerCreate',
    'customerFind',
    'subscriptionCreate',
    'subscriptionFind',
    'subscriptionCancel',
  ]) {
    assert.deepEqual(recording.calls[callName], []);
  }
});

test('new operation APIs are checked lazily so existing minimal fakes still work', async () => {
  const minimalGateway = {
    clientToken: { async generate() { return { clientToken: 'token' }; } },
    transaction: { async sale() { return { success: true }; } },
  };
  const client = createValidatedClient(minimalGateway);

  assert.equal(
    await client.generateClientToken({ merchantAccountId: 'vmUSD' }),
    'token'
  );
  await assert.rejects(
    client.captureTransaction({
      transactionId: 'txn-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support transaction capture/
  );
  await assert.rejects(
    client.createVaultedCustomer({
      customerId: 'demo-customer',
      paymentMethodNonce: 'fake-valid-nonce',
      merchantAccountId: 'vmUSD',
    }),
    /does not support customer creation/
  );
  await assert.rejects(
    client.findCustomer({
      customerId: 'demo-customer',
      merchantAccountId: 'vmUSD',
    }),
    /does not support customer lookup/
  );
  await assert.rejects(
    client.createSubscription({
      merchantAccountId: 'vmUSD',
      paymentMethodToken: 'vault-token-123',
      planId: 'plan-usd',
    }),
    /does not support subscription creation/
  );
  await assert.rejects(
    client.findSubscription({
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support subscription lookup/
  );
  await assert.rejects(
    client.cancelSubscription({
      subscriptionId: 'subscription-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support subscription cancellation/
  );
  await assert.rejects(
    client.parseWebhookNotification({
      btSignature: 'signature',
      btPayload: 'payload',
    }),
    /does not support webhook notification parsing/
  );
  await assert.rejects(
    client.findDispute({
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support dispute lookup/
  );
  await assert.rejects(
    client.acceptDispute({
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support dispute acceptance/
  );
  await assert.rejects(
    client.addDisputeTextEvidence({
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
      content: 'evidence',
    }),
    /does not support dispute text evidence/
  );
  await assert.rejects(
    client.finalizeDispute({
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
    }),
    /does not support dispute finalization/
  );
});
