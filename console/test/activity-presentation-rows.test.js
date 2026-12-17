'use strict';

// How each Activity row reads in the Business view: statuses, disputes, sample
// webhooks, preset titles, row controls, order and text size.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const { VIEW_ALL, buildActivityViewModel } = require('../presentation/activity');
const {
  account,
  catalogService,
  storeWith,
  transaction,
  routeDecision,
  businessText,
  rowsById,
} = require('./support/activity-fixtures');

const template = createViewEngine();
const ROOT = path.join(__dirname, '..');

function disputeSearch(overrides = {}) {
  return {
    id: 'dispute-search-1',
    timestamp: '2026-10-20T10:00:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'dispute_search',
    source: 'disputes_api',
    scenarioId: null,
    intent: null,
    resolvedMerchantAccountId: 'account-gbp',
    responseMerchantAccountId: 'account-gbp',
    verified: true,
    amount: '10.00',
    currency: 'GBP',
    outcome: 'found',
    disputeId: 'dispute-abc',
    disputeStatus: 'dispute_opened',
    disputeReason: 'product_not_received',
    braintreeId: 'txn-1',
    relatedEventId: 'transaction-1',
    ...overrides,
  };
}

function webhook(overrides = {}) {
  return {
    id: 'webhook-1',
    timestamp: '2026-10-20T10:05:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'webhook',
    webhookKind: 'dispute_opened',
    outcome: 'verified',
    verified: true,
    braintreeId: null,
    relatedEventId: null,
    ...overrides,
  };
}

test('persisted statuses read as plain words in the Business view', async () => {
  const store = storeWith([
    transaction({ id: 'settling', response: { transaction: { status: 'submitted_for_settlement' } } }),
    transaction({ id: 'authorised', response: { transaction: { status: 'authorized' } } }),
    transaction({ id: 'pending', response: { transaction: { status: 'settlement_pending' } } }),
    transaction({ id: 'settled', response: { transaction: { status: 'settled' } } }),
    transaction({ id: 'voided', response: { transaction: { status: 'voided' } } }),
    transaction({ id: 'unmapped', response: { transaction: { status: 'some_new_state' } } }),
    {
      id: 'past-due',
      timestamp: '2026-10-20T11:00:00.000Z',
      gatewayMerchantId: 'gateway-current',
      type: 'subscription',
      scenarioId: 'gbp-recurring',
      intent: { currency: 'GBP', paymentType: 'recurring' },
      resolvedMerchantAccountId: 'account-gbp',
      verified: true,
      currency: 'GBP',
      amount: '5.00',
      subscriptionId: 'sub-1',
      subscriptionStatus: 'past_due',
      braintreeId: 'txn-sub',
    },
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const byId = rowsById(model);

  assert.equal(byId.get('settling').statusLabel, 'Submitted for settlement');
  assert.equal(byId.get('authorised').statusLabel, 'Awaiting capture');
  assert.equal(byId.get('pending').statusLabel, 'Settlement pending');
  assert.equal(byId.get('settled').statusLabel, 'Settled');
  assert.equal(byId.get('voided').statusLabel, 'Voided');
  assert.equal(byId.get('unmapped').statusLabel, 'Some new state');
  assert.equal(byId.get('past-due').statusLabel, 'Past due');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<span class="status status--passed"><span class="status-icon" aria-hidden="true">✓<\/span>Submitted for settlement<\/span>/);
  assert.doesNotMatch(businessText(html), /submitted_for_settlement|some_new_state/);
});

test('dispute_opened and dispute_search rows read as plain disputes with their reason humanised', async () => {
  const store = storeWith([
    transaction(),
    disputeSearch(),
    {
      id: 'dispute-action-1',
      timestamp: '2026-10-20T10:30:00.000Z',
      gatewayMerchantId: 'gateway-current',
      type: 'dispute_action',
      action: 'accept',
      verified: true,
      amount: '10.00',
      currency: 'GBP',
      outcome: 'succeeded',
      braintreeId: 'txn-1',
      relatedEventId: 'transaction-1',
    },
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const byId = rowsById(model);
  const search = byId.get('dispute-search-1');

  assert.equal(search.categoryLabel, 'Disputes');
  assert.equal(search.statusLabel, 'Dispute opened');
  assert.equal(search.scenarioLabel, 'Reason · Product not received');
  assert.equal(search.canOperate, false);
  assert.equal(search.operationHeading, 'Recorded event');
  assert.equal(byId.get('dispute-action-1').categoryLabel, 'Disputes');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<strong>Reason · Product not received<\/strong>/);
  assert.doesNotMatch(businessText(html), /product_not_received|dispute_opened/);
});

test('sample webhooks are labelled as sample, never operable, and never linked to the Control Panel', async () => {
  const store = storeWith([
    webhook({ id: 'sample-hook', sample: true, webhookKind: 'subscription_went_past_due' }),
    webhook({ id: 'real-hook', webhookKind: 'dispute_won' }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const byId = rowsById(model);
  const sample = byId.get('sample-hook');
  const real = byId.get('real-hook');

  assert.equal(sample.sample, true);
  assert.doesNotMatch(sample.operationReason, /signed locally|Braintree SDK/, 'business copy names no SDK detail');
  assert.match(sample.operationReason, /made for this demo only and do not exist in Braintree/);
  assert.equal(sample.canOperate, false);
  assert.equal(sample.controlPanelUrl, null);
  assert.equal(sample.scenarioLabel, 'Subscription went past due');
  assert.equal(real.canOperate, false);
  assert.equal(real.scenarioLabel, 'Dispute won');
  assert.equal(real.categoryLabel, 'Webhooks');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<span class="log-sample-tag">Sample<\/span>/);
  assert.doesNotMatch(
    html,
    /id="event-sample-hook"[^>]*data-operable="true"/
  );
  assert.doesNotMatch(html, /data-operable="true"/);
});

test('a sample disputes or webhook record never shows canOperate even when its ids look live', () => {
  const store = storeWith([
    webhook({ id: 'sample-with-live-ids', sample: true, type: 'webhook', braintreeId: 'txn-1' }),
    disputeSearch({ id: 'dispute-with-live-ids', verified: true, gatewayMerchantId: 'gateway-current' }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });

  for (const row of model.rows) {
    assert.equal(row.canOperate, false, row.id);
  }
});

test('preset titles replace scenario IDs, and an unknown scenario falls back to a plain label', async () => {
  const store = storeWith([
    transaction({ id: 'known', scenarioId: 'gbp-one-time' }),
    transaction({ id: 'unknown', scenarioId: 'retired-scenario-id', intent: { currency: 'GBP', paymentType: 'recurring' } }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const byId = rowsById(model);

  assert.equal(byId.get('known').scenarioLabel, 'GBP one-time purchase');
  assert.equal(byId.get('unknown').scenarioLabel, 'Recurring billing');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  const visible = businessText(html);
  assert.doesNotMatch(visible, /gbp-one-time|retired-scenario-id/);
  assert.match(html, /<strong>GBP one-time purchase<\/strong>/);
  assert.match(html, /<strong>Recurring billing<\/strong>/);
});

test('business view has no snake_case words and no Technical-only detail', async () => {
  const store = storeWith([
    routeDecision(),
    transaction(),
    transaction({
      id: 'three-ds-failed',
      verified: false,
      threeDSecurePolicy: 'required',
      threeDSecureStatus: 'authenticate_rejected',
      liabilityShifted: false,
      threeDSecureVerification: { policy: 'required', performed: true, status: 'authenticate_rejected', liabilityShifted: false, passed: false },
    }),
    disputeSearch(),
    webhook({ sample: true }),
    webhook({ id: 'real-hook', webhookKind: 'subscription_charged_unsuccessfully' }),
  ]);
  const model = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL },
  });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  const visible = businessText(html);

  assert.doesNotMatch(visible, /\b[a-z]+_[a-z]+\b/);
  assert.match(visible, /Showing 6 entries/);
  assert.doesNotMatch(visible, /Showing \d+ of \d+/);
  assert.match(visible, /Authentication rejected/);
  assert.match(visible, /Route matched/);
  assert.doesNotMatch(visible, /Open in Sandbox Control Panel/);
  assert.doesNotMatch(html, /Open in Sandbox Control Panel/);
  assert.doesNotMatch(html, /data-audience/);
});

test('rows stay newest first and no row is open until a presenter or deep link opens it', async () => {
  const store = storeWith([
    transaction({ id: 'older', timestamp: '2026-10-19T09:00:00.000Z' }),
    routeDecision({ id: 'newer-route', timestamp: '2026-10-21T09:00:00.000Z' }),
    transaction({ id: 'newest', timestamp: '2026-10-20T09:00:00.000Z' }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  assert.deepEqual(model.rows.map((row) => row.id), ['newest', 'older']);

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /id="event-newest"[^>]*data-operable=/);
  assert.match(html, /id="event-older"[^>]*data-operable=/);
  assert.doesNotMatch(html, /<details class="transaction-log-entry"[^>]*\sopen[\s>]/);
  assert.doesNotMatch(html, /data-payment-row/);
});

test('log CSS and the log view never use text under 12px', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'activity.css'), 'utf8');
  const view = fs.readFileSync(path.join(ROOT, 'views', 'activity.hbs'), 'utf8');

  for (const [source, name] of [[css, 'activity.css'], [view, 'activity.hbs']]) {
    for (const match of source.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
      assert.ok(Number(match[1]) >= 12, `${name} declares ${match[0]}`);
    }
    for (const match of source.matchAll(/style="[^"]*"/g)) {
      for (const size of match[0].matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
        assert.ok(Number(size[1]) >= 12, `${name} inline ${size[0]}`);
      }
    }
  }
});

test('a live payment row offers its controls under a matching heading, and a read-only row does not', async () => {
  const live = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'live-payment' })]),
  });
  const liveRow = rowsById(live).get('live-payment');
  assert.equal(liveRow.canOperate, true);
  assert.equal(liveRow.operationHeading, 'Live transaction controls');
  const liveHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), live);
  assert.match(liveHtml, /<strong>Capture payment<\/strong>/);
  assert.doesNotMatch(liveHtml, /Capture authorization/);

  const followUp = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({ id: 'original-payment' }),
      transaction({
        id: 'follow-up-action',
        type: 'transaction_action',
        action: 'capture',
        relatedEventId: 'original-payment',
      }),
    ]),
  });
  const followUpRow = rowsById(followUp).get('follow-up-action');
  assert.equal(followUpRow.canOperate, false);
  assert.equal(followUpRow.operationHeading, 'Transaction details');
  const followUpHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), followUp);
  // The original payment is still listed and keeps its own live heading; the
  // follow-up row must not add a second one.
  assert.equal(followUpHtml.match(/Live transaction controls/g).length, 1);
  assert.match(followUpHtml, /Only original transaction rows can be operated on\./);
});

test('a read-only row on an inactive account uses plain copy, not catalog jargon', () => {
  const model = buildActivityViewModel({
    service: catalogService({ accounts: [account({ status: 'inactive' })] }),
    store: storeWith([transaction({ id: 'retired-account-payment' })]),
  });
  const row = rowsById(model).get('retired-account-payment');
  assert.equal(row.canOperate, false);
  assert.equal(row.operationReason, 'This account is no longer in use, so this payment is read-only.');
  assert.doesNotMatch(row.operationReason, /catalog/);
});

test('the Activity list is not a live region and has no reset control', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'listed-payment' })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<div class="log-list">/);
  assert.doesNotMatch(html, /class="log-list" aria-live/);
  assert.doesNotMatch(html, /local-reset-status|data-local-reset|Clear activity history/);
});

test('a sample webhook shows a visible Sample tag in Business view, and an explanation slot is rendered when the row has one', async () => {
  const store = storeWith([
    webhook({ id: 'sample-explained', sample: true, webhookKind: 'dispute_opened' }),
  ]);
  const model = buildActivityViewModel({ service: catalogService(), store });
  const row = rowsById(model).get('sample-explained');
  assert.equal(row.sample, true);

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(businessText(html), /\bSample\b/);
  assert.match(html, /<span class="log-sample-tag">Sample<\/span>/);

  const explained = await template.render(path.join(ROOT, 'views', 'activity.hbs'), {
    ...model,
    rows: model.rows.map((entry) => ({
      ...entry,
      webhookExplanation: 'A customer or their bank has disputed a payment, and a response is needed.',
    })),
  });
  assert.match(
    explained,
    /<p class="log-explain">A customer or their bank has disputed a payment, and a response is needed\.<\/p>/
  );
  // The route fills the explanation for known kinds, so the row carries one now.
  assert.ok(row.webhookExplanation, 'the activity row carries the webhook explanation for its kind');
  const unexplained = await template.render(path.join(ROOT, 'views', 'activity.hbs'), {
    ...model,
    rows: model.rows.map((entry) => ({ ...entry, webhookExplanation: null })),
  });
  assert.equal(
    unexplained.includes('log-explain'),
    false,
    'no explanation slot is filled until the row carries one'
  );
});
