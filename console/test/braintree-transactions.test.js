'use strict';

// Sale, lookup, capture, void, settlement and refund operations
// (lib/braintree/transactions.js and transaction-lifecycle.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  InvalidTransactionSourceError,
  MerchantAccountIdRequiredError,
  TransactionIdRequiredError,
  TransactionMerchantAccountMismatchError,
  UnknownMerchantAccountError,
} = require('../lib/braintree/errors');
const {
  createRecordingGateway,
  createMutableCatalog,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('sale rejects a missing merchant account before calling Braintree', async () => {
  for (const merchantAccountId of [undefined, null, '', '   ']) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.createSale({
        merchantAccountId,
        amount: '25.00',
        paymentMethodNonce: 'fake-valid-nonce',
      }),
      (error) =>
        error instanceof MerchantAccountIdRequiredError &&
        error.code === 'MERCHANT_ACCOUNT_ID_REQUIRED'
    );
    assert.deepEqual(recording.calls.sale, []);
  }
});

test('sale sends the exact explicit merchant account ID and transaction options', async () => {
  const gatewayResult = {
    success: true,
    transaction: { id: 'txn-demo-1', merchantAccountId: 'vmUSD' },
  };
  const recording = createRecordingGateway({ saleResponse: gatewayResult });
  const client = createValidatedClient(recording.gateway);

  const result = await client.createSale({
    merchantAccountId: 'vmUSD',
    amount: '25.00',
    paymentMethodNonce: 'fake-valid-nonce',
    orderId: 'routing-demo-usd',
    submitForSettlement: true,
  });

  assert.strictEqual(result, gatewayResult);
  assert.deepEqual(recording.calls.sale, [
    {
      amount: '25.00',
      merchantAccountId: 'vmUSD',
      options: { submitForSettlement: true },
      paymentMethodNonce: 'fake-valid-nonce',
      orderId: 'routing-demo-usd',
    },
  ]);
});

test('sale maps the server-owned 3D Secure requirement only to nonce transactions', async () => {
  for (const threeDSecureRequired of [true, false]) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await client.createSale({
      merchantAccountId: 'paypal',
      amount: '18.50',
      paymentMethodNonce: 'three-d-secure-nonce',
      threeDSecureRequired,
    });

    assert.deepEqual(recording.calls.sale, [{
      amount: '18.50',
      merchantAccountId: 'paypal',
      options: {
        submitForSettlement: true,
        threeDSecure: { required: threeDSecureRequired },
      },
      paymentMethodNonce: 'three-d-secure-nonce',
    }]);
  }
});

test('sale rejects invalid or non-nonce 3D Secure options before calling Braintree', async () => {
  for (const threeDSecureRequired of [null, 'true', 1]) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.createSale({
        merchantAccountId: 'vmUSD',
        amount: '25.00',
        paymentMethodNonce: 'fake-valid-nonce',
        threeDSecureRequired,
      }),
      /threeDSecureRequired must be a boolean/
    );
    assert.deepEqual(recording.calls.sale, []);
  }

  for (const source of [
    { paymentMethodToken: 'vault-token-123' },
    { customerId: 'customer-123' },
  ]) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.createSale({
        merchantAccountId: 'vmUSD',
        amount: '25.00',
        ...source,
        threeDSecureRequired: true,
      }),
      /threeDSecureRequired can only be used with paymentMethodNonce/
    );
    assert.deepEqual(recording.calls.sale, []);
  }
});

test('sale forwards only recurring transaction sources at the top level', async () => {
  for (const transactionSource of ['recurring_first', 'recurring']) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await client.createSale({
      merchantAccountId: 'vmUSD2',
      amount: '25.00',
      paymentMethodToken: 'vault-token-123',
      transactionSource,
    });

    assert.deepEqual(recording.calls.sale, [{
      amount: '25.00',
      merchantAccountId: 'vmUSD2',
      options: { submitForSettlement: true },
      paymentMethodToken: 'vault-token-123',
      transactionSource,
    }]);
    assert.equal(
      Object.hasOwn(recording.calls.sale[0].options, 'transactionSource'),
      false
    );
  }
});

test('sale rejects unsupported transaction sources before calling Braintree', async () => {
  for (const transactionSource of [null, '', 'recurring_first ', 'unscheduled', true]) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.createSale({
        merchantAccountId: 'vmUSD2',
        amount: '25.00',
        paymentMethodToken: 'vault-token-123',
        transactionSource,
      }),
      (error) =>
        error instanceof InvalidTransactionSourceError &&
        error.code === 'INVALID_TRANSACTION_SOURCE'
    );
    assert.deepEqual(recording.calls.sale, []);
  }
});

test('sale accepts each supported payment source independently', async () => {
  const cases = [
    ['paymentMethodNonce', 'fake-valid-nonce'],
    ['paymentMethodToken', 'vault-token-123'],
    ['customerId', 'customer-123'],
  ];

  for (const [field, value] of cases) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await client.createSale({
      merchantAccountId: 'paypal',
      amount: '18.50',
      [field]: value,
    });

    assert.equal(recording.calls.sale.length, 1);
    assert.equal(recording.calls.sale[0].merchantAccountId, 'paypal');
    assert.equal(recording.calls.sale[0][field], value);
    assert.deepEqual(
      Object.keys(recording.calls.sale[0]).filter((key) => cases.some(([name]) => name === key)),
      [field]
    );
  }
});

test('sale requires exactly one payment source and never calls Braintree on failure', async () => {
  const invalidSources = [
    {},
    { paymentMethodNonce: '   ' },
    {
      paymentMethodNonce: 'fake-valid-nonce',
      paymentMethodToken: 'vault-token-123',
    },
    {
      paymentMethodNonce: 'fake-valid-nonce',
      customerId: 'customer-123',
    },
    {
      paymentMethodToken: 'vault-token-123',
      customerId: 'customer-123',
    },
  ];

  for (const sources of invalidSources) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.createSale({
        merchantAccountId: 'vmUSD',
        amount: '25.00',
        ...sources,
      }),
      /requires exactly one paymentMethodNonce, paymentMethodToken, or customerId/
    );
    assert.deepEqual(recording.calls.sale, []);
  }
});

test('transaction operations require a transaction ID before calling Braintree', async () => {
  const operations = [
    ['findTransaction', 'find'],
    ['captureTransaction', 'capture'],
    ['voidTransaction', 'void'],
    ['settleTransaction', 'settle'],
    ['refundTransaction', 'refund'],
  ];

  for (const [method, callName] of operations) {
    for (const transactionId of [undefined, null, '', '   ']) {
      const recording = createRecordingGateway();
      const client = createValidatedClient(recording.gateway);

      await assert.rejects(
        client[method]({ transactionId, merchantAccountId: 'vmUSD' }),
        (error) =>
          error instanceof TransactionIdRequiredError &&
          error.code === 'TRANSACTION_ID_REQUIRED'
      );
      assert.deepEqual(recording.calls[callName], []);
    }
  }
});

test('transaction operations trim IDs and call the corresponding SDK APIs', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  const found = await client.findTransaction({
    transactionId: '  txn-demo  ',
    merchantAccountId: ' vmUSD ',
  });
  assert.equal(found.id, 'txn-demo');

  await client.captureTransaction({
    transactionId: ' txn-demo ',
    merchantAccountId: ' vmUSD ',
  });
  await client.captureTransaction({
    transactionId: 'txn-demo',
    merchantAccountId: 'vmUSD',
    amount: ' 9.50 ',
  });
  await client.voidTransaction({
    transactionId: ' txn-demo ',
    merchantAccountId: 'vmUSD',
  });
  const settled = await client.settleTransaction({
    transactionId: ' txn-demo ',
    merchantAccountId: 'vmUSD',
  });
  assert.equal(settled.success, true);
  assert.equal(settled.transaction.status, 'settled');
  await client.refundTransaction({
    transactionId: ' txn-demo ',
    merchantAccountId: ' vmUSD ',
  });
  await client.refundTransaction({
    transactionId: 'txn-demo',
    merchantAccountId: 'vmUSD',
    amount: ' 4.25 ',
  });

  assert.deepEqual(recording.calls.find, ['txn-demo']);
  assert.deepEqual(recording.calls.capture, [
    ['txn-demo'],
    ['txn-demo', '9.50'],
  ]);
  assert.deepEqual(recording.calls.void, ['txn-demo']);
  assert.deepEqual(recording.calls.settle, ['txn-demo']);
  assert.deepEqual(recording.calls.refund, [
    ['txn-demo', { merchantAccountId: 'vmUSD' }],
    ['txn-demo', { merchantAccountId: 'vmUSD', amount: '4.25' }],
  ]);
});

test('sandbox settlement normalizes direct and Result-like SDK response shapes', async () => {
  const transaction = {
    id: 'txn-demo',
    status: 'settled',
    merchantAccountId: 'vmUSD',
  };
  const cases = [
    ['direct transaction', transaction],
    ['Result wrapper', { success: true, transaction, message: 'Settled' }],
    ['nested transaction without success', { transaction }],
  ];

  for (const [label, settleResponse] of cases) {
    const recording = createRecordingGateway({ settleResponse });
    const client = createValidatedClient(recording.gateway);
    const result = await client.settleTransaction({
      transactionId: 'txn-demo',
      merchantAccountId: 'vmUSD',
    });

    assert.equal(result.success, true, label);
    assert.strictEqual(result.transaction, transaction, label);
    assert.deepEqual(recording.calls.settle, ['txn-demo'], label);
  }
});

test('sandbox settlement preserves explicit failures without inventing a transaction', async () => {
  const recording = createRecordingGateway({
    settleResponse: { success: false, message: 'Settlement declined' },
  });
  const client = createValidatedClient(recording.gateway);

  const result = await client.settleTransaction({
    transactionId: 'txn-demo',
    merchantAccountId: 'vmUSD',
  });

  assert.equal(result.success, false);
  assert.equal(result.transaction, null);
  assert.equal(result.message, 'Settlement declined');
});

test('sandbox settlement rejects successful missing or mismatched transactions', async () => {
  for (const [settleResponse, actualMerchantAccountId] of [
    [{ success: true }, null],
    [{
      success: true,
      transaction: { id: 'txn-demo', merchantAccountId: 'vmUSD2' },
    }, 'vmUSD2'],
  ]) {
    const recording = createRecordingGateway({ settleResponse });
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.settleTransaction({
        transactionId: 'txn-demo',
        merchantAccountId: 'vmUSD',
      }),
      (error) =>
        error instanceof TransactionMerchantAccountMismatchError &&
        error.actualMerchantAccountId === actualMerchantAccountId
    );
    assert.deepEqual(recording.calls.settle, ['txn-demo']);
  }
});

test('unknown or stale accounts are blocked before every transaction operation', async () => {
  const recording = createRecordingGateway();
  const catalog = createMutableCatalog([['stale-account', 'active']]);
  const client = createValidatedClient(recording.gateway, catalog);
  catalog.replace([['replacement-account', 'active']]);

  for (const method of [
    'findTransaction',
    'captureTransaction',
    'voidTransaction',
    'settleTransaction',
    'refundTransaction',
  ]) {
    await assert.rejects(
      client[method]({
        transactionId: 'txn-demo',
        merchantAccountId: 'stale-account',
      }),
      UnknownMerchantAccountError
    );
  }

  for (const callName of ['find', 'capture', 'void', 'settle', 'refund']) {
    assert.deepEqual(recording.calls[callName], []);
  }
});

test('transaction lookup fails closed when Braintree returns a different account', async () => {
  const recording = createRecordingGateway({
    findResponse: { id: 'txn-cross-account', merchantAccountId: 'vmUSD2' },
  });
  const client = createValidatedClient(recording.gateway);

  await assert.rejects(
    client.findTransaction({
      transactionId: 'txn-cross-account',
      merchantAccountId: 'vmUSD',
    }),
    (error) =>
      error instanceof TransactionMerchantAccountMismatchError &&
      error.code === 'TRANSACTION_MERCHANT_ACCOUNT_MISMATCH' &&
      error.actualMerchantAccountId === 'vmUSD2'
  );
  assert.deepEqual(recording.calls.find, ['txn-cross-account']);
});
