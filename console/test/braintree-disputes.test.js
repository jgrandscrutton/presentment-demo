'use strict';

// Dispute find, accept, evidence and finalize, including route checks
// (lib/braintree/disputes.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DisputeMerchantAccountMismatchError,
  IdentifierRequiredError,
  MerchantAccountIdRequiredError,
  UnknownMerchantAccountError,
} = require('../lib/braintree/errors');
const {
  createRecordingGateway,
  createMutableCatalog,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('dispute wrappers refetch the dispute, verify its route, and call exact SDK APIs', async () => {
  const recording = createRecordingGateway();
  const client = createValidatedClient(recording.gateway);

  const found = await client.findDispute({
    disputeId: ' dispute-demo ',
    merchantAccountId: ' vmUSD ',
  });
  assert.equal(found.dispute.id, 'dispute-demo');

  const accepted = await client.acceptDispute({
    disputeId: ' dispute-demo ',
    merchantAccountId: ' vmUSD ',
  });
  assert.equal(accepted.dispute.status, 'accepted');

  const plainEvidence = await client.addDisputeTextEvidence({
    disputeId: ' dispute-demo ',
    merchantAccountId: ' vmUSD ',
    content: ' proof of delivery ',
  });
  assert.equal(plainEvidence.success, true);

  await client.addDisputeTextEvidence({
    disputeId: 'dispute-demo',
    merchantAccountId: 'vmUSD',
    content: ' tracking-123 ',
    category: ' TRACKING_NUMBER ',
    sequenceNumber: '2',
  });

  const finalized = await client.finalizeDispute({
    disputeId: ' dispute-demo ',
    merchantAccountId: ' vmUSD ',
  });
  assert.equal(finalized.success, true);

  assert.deepEqual(recording.calls.disputeFind, [
    'dispute-demo',
    'dispute-demo',
    'dispute-demo',
    'dispute-demo',
    'dispute-demo',
  ]);
  assert.deepEqual(recording.calls.disputeAccept, ['dispute-demo']);
  assert.deepEqual(recording.calls.disputeEvidence, [
    ['dispute-demo', 'proof of delivery'],
    ['dispute-demo', {
      content: 'tracking-123',
      category: 'TRACKING_NUMBER',
      sequenceNumber: '2',
    }],
  ]);
  assert.deepEqual(recording.calls.disputeFinalize, ['dispute-demo']);
});

test('dispute wrappers require identifiers and merchant accounts before SDK calls', async () => {
  const cases = [
    ['findDispute', { disputeId: ' ', merchantAccountId: 'vmUSD' }, IdentifierRequiredError],
    ['acceptDispute', { disputeId: 'dispute-demo', merchantAccountId: null }, MerchantAccountIdRequiredError],
    ['addDisputeTextEvidence', {
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
      content: '',
    }, IdentifierRequiredError],
    ['finalizeDispute', { disputeId: undefined, merchantAccountId: 'vmUSD' }, IdentifierRequiredError],
  ];

  for (const [method, input, ErrorClass] of cases) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(client[method](input), ErrorClass);
    assert.deepEqual(recording.calls.disputeFind, []);
    assert.deepEqual(recording.calls.disputeAccept, []);
    assert.deepEqual(recording.calls.disputeEvidence, []);
    assert.deepEqual(recording.calls.disputeFinalize, []);
  }
});

test('stale accounts and mismatched dispute routes fail before dispute mutations', async () => {
  const stale = createRecordingGateway();
  const catalog = createMutableCatalog([['stale-account', 'active']]);
  const staleClient = createValidatedClient(stale.gateway, catalog);
  catalog.replace([['replacement-account', 'active']]);

  for (const [method, input] of [
    ['findDispute', { disputeId: 'dispute-demo', merchantAccountId: 'stale-account' }],
    ['acceptDispute', { disputeId: 'dispute-demo', merchantAccountId: 'stale-account' }],
    ['addDisputeTextEvidence', {
      disputeId: 'dispute-demo',
      merchantAccountId: 'stale-account',
      content: 'evidence',
    }],
    ['finalizeDispute', { disputeId: 'dispute-demo', merchantAccountId: 'stale-account' }],
  ]) {
    await assert.rejects(staleClient[method](input), UnknownMerchantAccountError);
  }
  assert.deepEqual(stale.calls.disputeFind, []);
  assert.deepEqual(stale.calls.disputeAccept, []);
  assert.deepEqual(stale.calls.disputeEvidence, []);
  assert.deepEqual(stale.calls.disputeFinalize, []);

  const mismatch = createRecordingGateway({
    disputeFindResponse: {
      success: true,
      dispute: {
        id: 'dispute-demo',
        status: 'open',
        merchantAccountId: 'vmUSD2',
      },
    },
  });
  await assert.rejects(
    createValidatedClient(mismatch.gateway).acceptDispute({
      disputeId: 'dispute-demo',
      merchantAccountId: 'vmUSD',
    }),
    (error) =>
      error instanceof DisputeMerchantAccountMismatchError &&
      error.code === 'DISPUTE_MERCHANT_ACCOUNT_MISMATCH' &&
      error.actualMerchantAccountId === 'vmUSD2'
  );
  assert.deepEqual(mismatch.calls.disputeFind, ['dispute-demo']);
  assert.deepEqual(mismatch.calls.disputeAccept, []);
});

test('successful dispute acceptance requires a response on the verified route', async () => {
  for (const [disputeAcceptResponse, actualMerchantAccountId] of [
    [{ success: true }, null],
    [{
      success: true,
      dispute: {
        id: 'dispute-demo',
        status: 'accepted',
        merchantAccountId: 'vmUSD2',
      },
    }, 'vmUSD2'],
  ]) {
    const recording = createRecordingGateway({ disputeAcceptResponse });
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.acceptDispute({
        disputeId: 'dispute-demo',
        merchantAccountId: 'vmUSD',
      }),
      (error) =>
        error instanceof DisputeMerchantAccountMismatchError &&
        error.actualMerchantAccountId === actualMerchantAccountId
    );
    assert.deepEqual(recording.calls.disputeFind, ['dispute-demo']);
    assert.deepEqual(recording.calls.disputeAccept, ['dispute-demo']);
  }
});
