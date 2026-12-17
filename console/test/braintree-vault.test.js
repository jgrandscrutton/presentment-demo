'use strict';

// Client tokens, payment method nonce inspection, vaulted customers and
// customer lookup (lib/braintree/vault.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  IdentifierRequiredError,
  MerchantAccountIdRequiredError,
} = require('../lib/braintree/errors');
const {
  createRecordingGateway,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('client-token generation rejects a missing merchant account before calling Braintree', async () => {
  for (const merchantAccountId of [undefined, null, '', '   ']) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.generateClientToken({ merchantAccountId }),
      (error) =>
        error instanceof MerchantAccountIdRequiredError &&
        error.code === 'MERCHANT_ACCOUNT_ID_REQUIRED'
    );
    assert.deepEqual(recording.calls.clientToken, []);
  }
});

test('client-token generation sends the exact explicit merchant account ID', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  const token = await client.generateClientToken({ merchantAccountId: 'paypal2' });

  assert.equal(token, 'generated-client-token');
  assert.deepEqual(recording.calls.clientToken, [{ merchantAccountId: 'paypal2' }]);
});

test('vault and customer wrappers send exact SDK request shapes', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  const created = await client.createVaultedCustomer({
    customerId: ' demo-customer ',
    paymentMethodNonce: ' fake-valid-nonce ',
    merchantAccountId: ' vmUSD ',
  });
  const found = await client.findCustomer({
    customerId: ' demo-customer ',
    merchantAccountId: ' vmUSD ',
  });

  assert.equal(created.success, true);
  assert.equal(found.id, 'demo-customer');
  assert.deepEqual(recording.calls.customerCreate, [{
    id: 'demo-customer',
    paymentMethodNonce: 'fake-valid-nonce',
    creditCard: {
      options: {
        verifyCard: true,
        verificationMerchantAccountId: 'vmUSD',
        makeDefault: true,
      },
    },
  }]);
  assert.deepEqual(recording.calls.customerFind, ['demo-customer']);
});

test('payment method nonce inspection trims the nonce and returns SDK metadata unchanged', async () => {
  const expected = {
    type: 'PayPalAccount',
    details: { payerInfo: { email: 'buyer@example.test' } },
  };
  const recording = createRecordingGateway({
    paymentMethodNonceResponse: expected,
  });
  const client = createValidatedClient(recording.gateway);

  const inspected = await client.inspectPaymentMethodNonce({
    paymentMethodNonce: ' paypal-nonce ',
  });

  assert.equal(inspected, expected);
  assert.deepEqual(recording.calls.paymentMethodNonceFind, ['paypal-nonce']);
});

test('payment method nonce inspection rejects missing values before the SDK call', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  await assert.rejects(
    client.inspectPaymentMethodNonce({ paymentMethodNonce: ' ' }),
    (error) =>
      error instanceof IdentifierRequiredError &&
      error.code === 'PAYMENT_METHOD_NONCE_REQUIRED'
  );
  assert.deepEqual(recording.calls.paymentMethodNonceFind, []);
});

test('PayPal vault creation omits card verification options', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  await client.createVaultedCustomer({
    customerId: 'demo-paypal-customer',
    paymentMethodNonce: 'paypal-nonce',
    merchantAccountId: 'vmUSD',
    paymentMethod: 'paypal',
  });

  assert.deepEqual(recording.calls.customerCreate, [{
    id: 'demo-paypal-customer',
    paymentMethodNonce: 'paypal-nonce',
  }]);
});

test('vault creation rejects unsupported method identifiers before the SDK call', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  await assert.rejects(
    client.createVaultedCustomer({
      customerId: 'demo-wallet-customer',
      paymentMethodNonce: 'wallet-nonce',
      merchantAccountId: 'vmUSD',
      paymentMethod: 'venmo',
    }),
    /supports card or paypal/
  );
  assert.deepEqual(recording.calls.customerCreate, []);
});
