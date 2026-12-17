'use strict';

// Accept, add text evidence and finalise: what each action checks before Braintree,
// and what it records after.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  rootEvent,
  webhookEvent,
  evidenceAudit,
  fakeCatalog,
  fakeStore,
  fakeGateway,
  harness,
} = require('./support/disputes-route-harness');

test('historical, unlinked, mismatched, and inactive dispute events are read-only before Braintree', async (t) => {
  const cases = [
    ['historical gateway', webhookEvent({ gatewayMerchantId: 'old-gateway' }), fakeCatalog(), 'HISTORICAL_GATEWAY_READ_ONLY'],
    ['unlinked webhook', webhookEvent({ verified: false, relatedEventId: null }), fakeCatalog(), 'UNLINKED_DISPUTE_READ_ONLY'],
    ['account mismatch', webhookEvent({ responseMerchantAccountId: 'other-account' }), fakeCatalog(), 'DISPUTE_ROUTE_UNVERIFIED'],
    ['transaction mismatch', webhookEvent({ braintreeId: 'other-transaction' }), fakeCatalog(), 'DISPUTE_TRANSACTION_UNVERIFIED'],
    ['currency mismatch', webhookEvent({ currency: 'EUR' }), fakeCatalog(), 'DISPUTE_CURRENCY_UNVERIFIED'],
    ['inactive account', webhookEvent(), fakeCatalog({ accounts: [] }), 'MERCHANT_ACCOUNT_INACTIVE'],
  ];

  for (const [name, event, catalog, code] of cases) {
    await t.test(name, async () => {
      const store = fakeStore([rootEvent(), event]);
      const demo = harness({ store, catalog });
      const response = await demo.status();
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, code);
      assert.deepEqual(demo.gateway.calls.find, []);
    });
  }
});

test('a live dispute currency mismatch blocks actions', async () => {
  const demo = harness({ gateway: fakeGateway({ currencyIsoCode: 'EUR' }) });
  const response = await demo.status();
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'DISPUTE_CURRENCY_MISMATCH');
  assert.deepEqual(demo.gateway.calls.accept, []);
});

test('accept requires confirmation, refetches live state, and records a non-replayable action', async () => {
  const demo = harness();
  const missingConfirmation = await demo.action('accept');
  assert.equal(missingConfirmation.status, 400);
  assert.equal(missingConfirmation.body.error.code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(demo.gateway.calls.accept, []);

  const response = await demo.action('accept', { confirm: true });
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.dispute.status, 'accepted');
  assert.equal(response.body.actions.accept.allowed, false);
  assert.equal(response.body.retrySafe, false);
  assert.deepEqual(demo.gateway.calls.accept, [{
    disputeId: 'dispute-demo',
    merchantAccountId: 'usd-sales',
  }]);
  assert.equal(demo.gateway.calls.find.length, 2);
  assert.equal(demo.store.appended.length, 1);
  assert.equal(demo.store.appended[0].type, 'dispute_action');
  assert.equal(demo.store.appended[0].action, 'accept');
  assert.equal(demo.store.appended[0].relatedEventId, 'webhook-event');
});

test('text evidence is validated, sent once, and never persisted or returned', async () => {
  const demo = harness();
  const emptyEvidence = await demo.action('evidence', { evidence: '   ' });
  assert.equal(emptyEvidence.status, 400);
  assert.equal(emptyEvidence.body.error.code, 'INVALID_EVIDENCE');

  const evidence = 'private-demo-evidence-should-not-persist';
  const response = await demo.action('evidence', { evidence });
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.retrySafe, false);
  assert.deepEqual(demo.gateway.calls.evidence, [{
    disputeId: 'dispute-demo',
    merchantAccountId: 'usd-sales',
    content: evidence,
  }]);
  assert.doesNotMatch(JSON.stringify(response.body), new RegExp(evidence));
  assert.doesNotMatch(JSON.stringify(demo.store.appended), new RegExp(evidence));
  assert.deepEqual(demo.store.appended[0].request, {
    action: 'evidence',
    evidenceProvided: true,
  });
});

test('finalize requires an open dispute and explicit confirmation', async () => {
  const withEvidence = () => fakeStore([rootEvent(), webhookEvent(), evidenceAudit()]);
  const closed = harness({ store: withEvidence(), gateway: fakeGateway({ status: 'won' }) });
  const closedResponse = await closed.action('finalize', { confirm: true });
  assert.equal(closedResponse.status, 409);
  assert.equal(closedResponse.body.error.code, 'ACTION_NOT_ALLOWED');
  assert.deepEqual(closed.gateway.calls.finalize, []);

  const open = harness({ store: withEvidence() });
  const response = await open.action('finalize', { confirm: true });
  assert.equal(response.status, 200);
  assert.equal(response.body.dispute.status, 'disputed');
  assert.equal(response.body.actions.finalize.allowed, false);
  assert.deepEqual(open.gateway.calls.finalize, [{
    disputeId: 'dispute-demo',
    merchantAccountId: 'usd-sales',
  }]);
});

test('finalize without text evidence from this app is refused before any Braintree call', async () => {
  const demo = harness();
  const response = await demo.action('finalize', { confirm: true });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'ACTION_NOT_ALLOWED');
  assert.equal(response.body.error.message, 'Add text evidence to this dispute before finalising it.');
  assert.deepEqual(demo.gateway.calls.find, []);
  assert.deepEqual(demo.gateway.calls.finalize, []);
  assert.deepEqual(demo.store.appended, []);
});

test('a failed evidence submission does not unlock finalise', async () => {
  const store = fakeStore([rootEvent(), webhookEvent(), evidenceAudit({ outcome: 'failed' })]);
  const demo = harness({ store });
  const response = await demo.action('finalize', { confirm: true });
  assert.equal(response.status, 409);
  assert.deepEqual(demo.gateway.calls.finalize, []);
});

test('evidence submitted in an earlier session still unlocks finalise after a reload', async () => {
  const demo = harness({ store: fakeStore([rootEvent(), webhookEvent(), evidenceAudit()]) });
  const response = await demo.status();
  assert.equal(response.status, 200);
  assert.equal(response.body.actions.evidenceSubmitted, true);
  assert.equal(response.body.actions.finalize.allowed, true);
  assert.equal(response.body.actions.finalize.reason, null);
});

test('a dispute with no evidence from this app reports finalise as locked, with a reason', async () => {
  const demo = harness();
  const response = await demo.status();
  assert.equal(response.body.actions.evidenceSubmitted, false);
  assert.equal(response.body.actions.finalize.allowed, false);
  assert.equal(response.body.actions.finalize.reason, 'Add text evidence to this dispute before finalising it.');
  assert.equal(response.body.actions.evidence.allowed, true);
});

test('a successful evidence submit reports finalise as available in the same response', async () => {
  const demo = harness();
  const response = await demo.action('evidence', { evidence: 'Signed delivery note' });
  assert.equal(response.status, 200);
  assert.equal(response.body.actions.evidenceSubmitted, true);
  assert.equal(response.body.actions.finalize.allowed, true);
});
