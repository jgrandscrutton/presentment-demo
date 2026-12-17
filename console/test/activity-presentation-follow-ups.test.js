'use strict';

// Activity rows for follow-up actions (capture, settle, refund, void) and the
// payment rows they update, plus the lifecycle logger wording.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const { buildActivityViewModel } = require('../presentation/activity');
const { catalogService, storeWith, transaction, rowsById } = require('./support/activity-fixtures');

const template = createViewEngine();
const ROOT = path.join(__dirname, '..');

test('the lifecycle logger text no longer uses internal stage numbering', () => {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'transactions', 'lifecycle.js'), 'utf8');
  const loggerCalls = [...source.matchAll(/logger\.\w+\(\s*'([^']*)'/g)].map((match) => match[1]);

  assert.ok(loggerCalls.length > 0);
  for (const message of loggerCalls) {
    assert.doesNotMatch(message, /Stage \d/);
  }
  assert.match(source, /stage: 2/);
});

function followUp(id, action, overrides = {}) {
  return transaction({
    id,
    type: 'transaction_action',
    action,
    relatedEventId: 'payment',
    originalBraintreeId: 'txn-1',
    scenarioId: 'gbp-authorize-capture',
    timestamp: '2026-10-20T09:05:00.000Z',
    outcome: 'succeeded',
    response: { success: true, transaction: { status: 'submitted_for_settlement' } },
    ...overrides,
  });
}

function authorisedPayment(overrides = {}) {
  return transaction({
    id: 'payment',
    scenarioId: 'gbp-authorize-capture',
    response: { success: true, transaction: { id: 'txn-1', status: 'authorized' } },
    transactionStatus: 'authorized',
    amount: '12.17',
    ...overrides,
  });
}

test('action rows are named for what they did, and keep the payment as context', async () => {
  const store = storeWith([
    authorisedPayment(),
    followUp('capture', 'capture', { amount: '12.17', timestamp: '2026-10-20T09:01:00.000Z' }),
    followUp('refund', 'refund', {
      amount: '12.17',
      timestamp: '2026-10-20T09:03:00.000Z',
      response: { success: true, transaction: { status: 'submitted_for_settlement' } },
    }),
    followUp('void', 'void', { response: { success: true, transaction: { status: 'voided' } } }),
    followUp('settle', 'settle', { response: { success: true, transaction: { status: 'settled' } } }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const byId = rowsById(model);
  const payment = byId.get('payment');

  assert.equal(byId.get('capture').rowTitle, 'Capture');
  assert.equal(byId.get('capture').statusLabel, 'Submitted for settlement');
  assert.equal(byId.get('refund').rowTitle, 'Refund');
  assert.equal(byId.get('refund').statusLabel, 'Refunded');
  assert.equal(byId.get('void').rowTitle, 'Void');
  assert.equal(byId.get('settle').rowTitle, 'Settled in Sandbox');
  assert.equal(byId.get('settle').statusLabel, 'Settled');
  assert.equal(byId.get('refund').rowContext, payment.scenarioLabel);
  assert.equal(payment.rowTitle, payment.scenarioLabel);

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<strong>Refund<\/strong>/);
  assert.match(html, /<strong>Capture<\/strong>/);
  assert.match(html, /<span class="status status--passed"><span class="status-icon" aria-hidden="true">✓<\/span>Refunded<\/span>/);
});

test('a payment row shows where the payment is now, not the authorisation it started as', () => {
  const plain = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([authorisedPayment()]),
  });
  assert.equal(rowsById(plain).get('payment').statusLabel, 'Awaiting capture');

  const cases = [
    ['capture', [followUp('capture', 'capture')], 'Submitted for settlement'],
    ['void', [followUp('void', 'void', { response: { success: true, transaction: { status: 'voided' } } })], 'Voided'],
    ['settle', [
      followUp('capture', 'capture'),
      followUp('settle', 'settle', { response: { success: true, transaction: { status: 'settled' } } }),
    ], 'Settled'],
    ['full refund', [
      followUp('capture', 'capture'),
      followUp('settle', 'settle', { response: { success: true, transaction: { status: 'settled' } } }),
      followUp('refund', 'refund', { amount: '12.17' }),
    ], 'Refunded'],
    ['part refund', [
      followUp('settle', 'settle', { response: { success: true, transaction: { status: 'settled' } } }),
      followUp('refund', 'refund', { amount: '5.00' }),
    ], 'Partly refunded'],
    ['two part refunds that add up', [
      followUp('settle', 'settle', { response: { success: true, transaction: { status: 'settled' } } }),
      followUp('refund-1', 'refund', { amount: '5.00' }),
      followUp('refund-2', 'refund', { amount: '7.17' }),
    ], 'Refunded'],
  ];
  for (const [name, actions, expected] of cases) {
    const model = buildActivityViewModel({
      service: catalogService(),
      store: storeWith([authorisedPayment(), ...actions]),
    });
    assert.equal(rowsById(model).get('payment').statusLabel, expected, name);
  }
});

test('a failed or unverified refund does not change the payment row', () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      authorisedPayment(),
      followUp('refund', 'refund', {
        verified: false,
        outcome: 'gateway_error',
        response: undefined,
        transactionStatus: null,
      }),
    ]),
  });
  assert.equal(rowsById(model).get('payment').statusLabel, 'Awaiting capture');
});

test('a charge with no bank check of its own never reads as a failed check, even when unverified', () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'unverified-saved-card-charge',
        verified: false,
        threeDSecureEvidenceScope: 'vaulted_one_time_transaction',
        transactionThreeDSecureAuthenticated: false,
      }),
    ]),
  });
  const row = rowsById(model).get('unverified-saved-card-charge');
  assert.equal(row.threeDSecureLabel, 'One-off charge on a saved card · Not run on this charge');
  assert.equal(row.threeDSecureClass, 'is-neutral');
  assert.equal(row.threeDSecureShortLabel, 'Not run on this charge');
});

test('capture, settle, refund and void rows say no bank check ran on the charge, not that it was not recorded', async () => {
  const store = storeWith([
    authorisedPayment(),
    followUp('capture', 'capture', { amount: '12.17', timestamp: '2026-10-20T09:01:00.000Z' }),
    followUp('settle', 'settle', { timestamp: '2026-10-20T09:02:00.000Z' }),
    followUp('refund', 'refund', { amount: '12.17', timestamp: '2026-10-20T09:03:00.000Z' }),
    followUp('void', 'void', { timestamp: '2026-10-20T09:04:00.000Z' }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const rows = rowsById(model);
  for (const id of ['capture', 'settle', 'refund', 'void']) {
    assert.equal(rows.get(id).threeDSecureLabel, 'Not run on this charge', id);
    assert.equal(rows.get(id).threeDSecureShortLabel, 'Not run on this charge', id);
    assert.equal(rows.get(id).threeDSecureRecorded, true, id);
    assert.equal(rows.get(id).threeDSecureClass, 'is-neutral', id);
  }
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.equal(html.match(/<span class="log-three-d-secure is-neutral">Not run on this charge<\/span>/g).length, 4);
  assert.doesNotMatch(html, /<span class="visually-hidden">Not recorded<\/span>/);
});

test('a one-off charge from a saved card is named as Control Panel only, with its link shown in the business view', async () => {
  const oneOff = transaction({
    id: 'one-off-from-vault',
    relatedEventId: 'recurring-root',
    billingCycle: 'one_time_from_vault',
    timestamp: '2026-10-20T09:10:00.000Z',
    response: { success: true, transaction: { id: 'exxrv9ww', status: 'submitted_for_settlement' } },
    transactionStatus: 'submitted_for_settlement',
  });
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([oneOff]),
  });
  const row = rowsById(model).get('one-off-from-vault');
  assert.equal(row.canOperate, false);
  assert.equal(row.controlPanelOnly, true);
  assert.match(row.operationReason, /taken from a saved card/);
  assert.match(row.operationReason, /Control Panel/);
  assert.doesNotMatch(row.operationReason, /original transaction/);

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<p class="readonly-note">This charge was taken from a saved card/);
  assert.match(html, /<a href="[^"]+" target="_blank" rel="noreferrer">Open in Sandbox Control Panel/);
  assert.doesNotMatch(html, /data-audience/);
});

test('a root payment keeps its live controls and no Control Panel link', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([authorisedPayment()]),
  });
  const row = rowsById(model).get('payment');
  assert.equal(row.canOperate, true);
  assert.equal(row.controlPanelOnly, false);
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.doesNotMatch(html, /taken from a saved card/);
  assert.doesNotMatch(html, /Open in Sandbox Control Panel/);
});
