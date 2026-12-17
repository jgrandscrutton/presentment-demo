'use strict';

// Dispute actions whose outcome is unclear, or that overlap: no retry, no audit
// recorded as complete, and one lock per dispute.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  rootEvent,
  webhookEvent,
  evidenceAudit,
  fakeStore,
  fakeGateway,
  harness,
} = require('./support/disputes-route-harness');

test('an ambiguous gateway error disables retry and does not persist supplied evidence', async () => {
  const evidence = 'evidence-with-ambiguous-outcome';
  const demo = harness({ gateway: fakeGateway({ evidenceError: new Error('connection reset') }) });
  const response = await demo.action('evidence', { evidence });
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_ACTION_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.doesNotMatch(JSON.stringify(response.body), new RegExp(evidence));
  assert.deepEqual(demo.store.appended, []);
});

test('a mutation response without explicit success is ambiguous and never audited as complete', async () => {
  const gateway = fakeGateway();
  gateway.acceptDispute = async (request) => {
    gateway.calls.accept.push(structuredClone(request));
    return undefined;
  };
  const demo = harness({ gateway });

  const response = await demo.action('accept', { confirm: true });
  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_ACTION_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.deepEqual(demo.store.appended, []);
});

test('a post-mutation verification failure is ambiguous and must not permit retry', async () => {
  const gateway = fakeGateway();
  const originalFind = gateway.findDispute.bind(gateway);
  let findCount = 0;
  gateway.findDispute = async (request) => {
    const result = await originalFind(request);
    findCount += 1;
    if (findCount === 2) result.dispute.currencyIsoCode = 'EUR';
    return result;
  };
  const demo = harness({ gateway });

  const response = await demo.action('accept', { confirm: true });

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_ACTION_OUTCOME_UNVERIFIED');
  assert.equal(response.body.retrySafe, false);
  assert.equal(gateway.calls.accept.length, 1);
  assert.equal(gateway.calls.find.length, 2);
  assert.deepEqual(demo.store.appended, []);
});

test('concurrent actions for one dispute are rejected before a second mutation', async () => {
  const gateway = fakeGateway();
  const originalAccept = gateway.acceptDispute.bind(gateway);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  gateway.acceptDispute = async (request) => {
    await pending;
    return originalAccept(request);
  };
  // Evidence is on record, so the finalise probe reaches the lock instead of the evidence check.
  const demo = harness({ gateway, store: fakeStore([rootEvent(), webhookEvent(), evidenceAudit()]) });

  const first = demo.action('accept', { confirm: true });
  await new Promise((resolve) => setImmediate(resolve));
  const concurrent = await demo.action('finalize', { confirm: true });
  assert.equal(concurrent.status, 409);
  assert.equal(concurrent.body.error.code, 'DISPUTE_ACTION_IN_PROGRESS');
  assert.equal(concurrent.body.retrySafe, true);
  assert.deepEqual(gateway.calls.finalize, []);

  release();
  const completed = await first;
  assert.equal(completed.status, 200);
  assert.equal(gateway.calls.accept.length, 1);
});

test('concurrent actions through different webhook events for one dispute share a lock', async () => {
  const gateway = fakeGateway();
  const originalAccept = gateway.acceptDispute.bind(gateway);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  gateway.acceptDispute = async (request) => {
    await pending;
    return originalAccept(request);
  };
  const store = fakeStore([
    rootEvent(),
    webhookEvent({
      id: 'webhook-event-a',
      webhookTimestamp: '2026-11-02T12:00:00.000Z',
    }),
    webhookEvent({
      id: 'webhook-event-b',
      webhookTimestamp: '2026-11-02T12:05:00.000Z',
    }),
    evidenceAudit(),
  ]);
  const demo = harness({ gateway, store });

  const first = demo.action('accept', { confirm: true }, 'webhook-event-a');
  await new Promise((resolve) => setImmediate(resolve));
  const concurrent = await demo.action(
    'finalize',
    { confirm: true },
    'webhook-event-b'
  );
  release();
  const completed = await first;

  assert.equal(concurrent.status, 409);
  assert.equal(concurrent.body.error.code, 'DISPUTE_ACTION_IN_PROGRESS');
  assert.equal(concurrent.body.retrySafe, true);
  assert.deepEqual(gateway.calls.finalize, []);
  assert.equal(completed.status, 200);
  assert.equal(gateway.calls.accept.length, 1);
});
