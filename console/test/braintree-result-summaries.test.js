'use strict';

// Gateway result and transaction summaries, and merchant-account route
// verification (lib/braintree/result.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  summarizeGatewayResult,
  summarizeTransaction,
  verifyMerchantAccount,
} = require('../lib/braintree/result');

test('gateway result summary keeps routing proof and omits payment and credential secrets', () => {
  const createdAt = new Date('2026-10-14T09:30:00.000Z');
  const rawResult = {
    success: true,
    message: 'Approved',
    clientToken: 'client-token-secret',
    privateKey: 'private-key-secret',
    transaction: {
      id: 'txn-proof-1',
      status: 'submitted_for_settlement',
      amount: '25.00',
      currencyIsoCode: 'USD',
      merchantAccountId: 'vmUSD',
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
      createdAt,
      paymentMethodNonce: 'nonce-secret',
      paymentMethodToken: 'vault-token-secret',
      publicKey: 'public-key-secret',
      privateKey: 'private-key-secret',
      creditCard: {
        number: '4111111111111111',
        cvv: '123',
      },
      customer: {
        paymentMethods: [{ token: 'nested-token-secret' }],
      },
    },
  };

  const summary = summarizeGatewayResult(rawResult);

  assert.deepEqual(summary, {
    success: true,
    message: 'Approved',
    transaction: {
      id: 'txn-proof-1',
      status: 'submitted_for_settlement',
      amount: '25.00',
      currencyIsoCode: 'USD',
      merchantAccountId: 'vmUSD',
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
      createdAt: '2026-10-14T09:30:00.000Z',
    },
    validationErrors: [],
  });

  const serialized = JSON.stringify(summary);
  for (const secret of [
    'client-token-secret',
    'nonce-secret',
    'vault-token-secret',
    'public-key-secret',
    'private-key-secret',
    '4111111111111111',
    'nested-token-secret',
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(serialized.includes('paymentMethodNonce'), false);
  assert.equal(serialized.includes('paymentMethodToken'), false);
  assert.equal(serialized.includes('privateKey'), false);
});

test('transaction summary returns null for absent data and only includes allowlisted fields', () => {
  assert.equal(summarizeTransaction(null), null);
  assert.deepEqual(
    summarizeTransaction({
      id: 'txn-safe-1',
      merchantAccountId: 'paypal',
      arbitrarySdkField: 'do-not-copy',
    }),
    {
      id: 'txn-safe-1',
      merchantAccountId: 'paypal',
    }
  );
});

test('transaction summary includes safe refund relationship fields', () => {
  assert.deepEqual(
    summarizeTransaction({
      id: 'txn-original',
      refundIds: ['refund-1', 'refund-2'],
      refundedTransactionId: 'txn-parent',
      paymentMethodToken: 'do-not-copy',
    }),
    {
      id: 'txn-original',
      refundIds: ['refund-1', 'refund-2'],
      refundedTransactionId: 'txn-parent',
    }
  );
});

test('transaction summary exposes only safe 3D Secure evidence', () => {
  const summary = summarizeTransaction({
    id: 'txn-three-d-secure',
    threeDSecureInfo: {
      status: 'authenticate_successful',
      liabilityShiftPossible: true,
      liabilityShifted: true,
      cavv: 'secret-cavv',
      eciFlag: 'secret-eci',
      threeDSecureServerTransactionId: 'secret-server-transaction-id',
    },
  });

  assert.deepEqual(summary, {
    id: 'txn-three-d-secure',
    threeDSecureInfo: {
      status: 'authenticate_successful',
      liabilityShiftPossible: true,
      liabilityShifted: true,
    },
  });
  assert.doesNotMatch(JSON.stringify(summary), /secret-/);
});

test('merchant-account verification reports a matching route', () => {
  const verification = verifyMerchantAccount(
    { transaction: { merchantAccountId: 'paypal2' } },
    'paypal2'
  );

  assert.deepEqual(verification, {
    passed: true,
    expectedMerchantAccountId: 'paypal2',
    actualMerchantAccountId: 'paypal2',
    explanation: 'Braintree returned the merchant account selected by the routing engine.',
  });
});

test('merchant-account verification reports mismatched and absent returned routes', () => {
  assert.deepEqual(
    verifyMerchantAccount(
      { transaction: { merchantAccountId: 'vmUSD2' } },
      'vmUSD'
    ),
    {
      passed: false,
      expectedMerchantAccountId: 'vmUSD',
      actualMerchantAccountId: 'vmUSD2',
      explanation: 'The merchant account returned by Braintree did not match the selected route.',
    }
  );

  assert.deepEqual(verifyMerchantAccount({}, 'vmUSD'), {
    passed: false,
    expectedMerchantAccountId: 'vmUSD',
    actualMerchantAccountId: null,
    explanation: 'The merchant account returned by Braintree did not match the selected route.',
  });
});
