'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { CONSOLE_PAGES } = require('../pages');
const { disputeActivityRows } = require('../lib/webhooks/events');
const { createReadinessRouter } = require('../routes/readiness');
const { DISPUTES_PAGE_SCRIPTS, readPublicScript } = require('./support/browser-scripts');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
// The Disputes page's scripts, concatenated in load order.
const disputesPageScript = () => DISPUTES_PAGE_SCRIPTS.map(readPublicScript).join('\n');

test('the console header offers Reports and a Reset demo place in the Presenter menu', () => {
  // Reports is a registry page that the header lists; Reset demo is a link on the readiness page, not a page.
  assert.ok(CONSOLE_PAGES.some((page) => page.group === 'main' && page.path === '/demo/reports' && page.label === 'Reports'));
  const header = read('views', 'partials', 'console', 'header.hbs');
  assert.match(header, /href="\/demo\/preflight#reset-demo">Reset demo</);
});

test('the disputes page labels sources in plain English and keeps sample disputes read-only in markup', () => {
  const view = read('views', 'disputes.hbs');
  const script = disputesPageScript();
  for (const id of [
    'check-disputes-button',
    'check-disputes-status',
    'sample-webhook-form',
    'sample-webhook-kind',
    'sample-webhook-status',
  ]) {
    assert.match(view, new RegExp(`id="${id}"`), id);
  }
  assert.match(view, /data-endpoint="\/demo\/disputes\/check"/);
  assert.match(view, /data-endpoint="\/demo\/disputes\/sample-webhook"/);
  // The sample tool offers the three dispute kinds only. The server still accepts
  // the subscription kinds for its own tests, but the page never offers them.
  for (const kind of ['dispute_opened', 'dispute_won', 'dispute_lost']) {
    assert.match(view, new RegExp(`<option value="${kind}">`), kind);
  }
  assert.doesNotMatch(view, /<option value="subscription_/);
  assert.match(view, /<details class="dispute-sample">\s*<summary>Send a sample notification<\/summary>/);
  assert.match(script, /'dispute-sample-tag', 'Sample'/);
  assert.match(script, /dispute\.sample === true/);
  assert.match(script, /card\.dataset\.linked = String\(dispute\.linked === true && !isSample\)/);
  assert.doesNotMatch(view, /HTTPS tunnel exposes/);
});

test('the Disputes check is the primary action, and the console sheets set no one-off heading sizes', () => {
  const view = read('views', 'disputes.hbs');
  assert.match(view, /<button id="check-disputes-button" class="primary-button" type="button"/);
  for (const sheet of ['activity', 'disputes', 'reports', 'readiness', 'routing-rules']) {
    const css = read('public', 'css', 'console', `${sheet}.css`);
    assert.doesNotMatch(css, /\bh[1-4]\s*\{[^}]*font-size/, `${sheet}.css`);
  }
});

test('the disputes client script is a classic script that runs in a vm without modules', () => {
  const script = disputesPageScript();
  assert.doesNotMatch(script, /^\s*(import|export)\s/m);
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'disputes-page.js' }));
});

test('sample and Disputes API rows are never actionable and carry their source', () => {
  const events = [
    {
      id: 'root',
      type: 'transaction',
      gatewayMerchantId: 'gw',
      verified: true,
      braintreeId: 'txn-1',
      responseMerchantAccountId: 'usd-sales',
      resolvedMerchantAccountId: 'usd-sales',
      currency: 'USD',
    },
    {
      id: 'api-dispute',
      type: 'dispute_search',
      source: 'disputes_api',
      gatewayMerchantId: 'gw',
      disputeId: 'dispute-api',
      disputeStatus: 'open',
      braintreeId: 'txn-1',
      relatedEventId: 'root',
      verified: true,
      timestamp: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'sample-dispute',
      type: 'webhook',
      sample: true,
      gatewayMerchantId: 'gw',
      webhookKind: 'dispute_opened',
      disputeId: 'sample-dispute-1',
      disputeStatus: 'open',
      braintreeId: 'txn-sample',
      relatedEventId: 'root',
      verified: true,
      timestamp: '2026-12-01T10:05:00.000Z',
    },
  ];
  const rows = disputeActivityRows(events, 'gw');
  const api = rows.find((row) => row.disputeId === 'dispute-api');
  const sample = rows.find((row) => row.disputeId === 'sample-dispute-1');
  assert.equal(api.source, 'disputes_api');
  assert.equal(api.actionable, true);
  assert.equal(sample.source, 'sample');
  assert.equal(sample.sample, true);
  assert.equal(sample.actionable, false);
});

function saleFixture(overrides = {}) {
  return {
    id: 'sale-1',
    type: 'transaction',
    gatewayMerchantId: 'gw',
    scenarioId: 'gbp-dispute',
    verified: true,
    braintreeId: 'txn-1',
    responseMerchantAccountId: 'gbp-sales',
    resolvedMerchantAccountId: 'gbp-sales',
    currency: 'GBP',
    timestamp: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function disputeFixture(overrides = {}) {
  return {
    id: 'dispute-event-1',
    type: 'webhook',
    gatewayMerchantId: 'gw',
    webhookKind: 'dispute_opened',
    webhookTimestamp: '2026-12-01T10:05:00.000Z',
    disputeId: 'dispute-1',
    disputeStatus: 'open',
    braintreeId: 'txn-1',
    relatedEventId: 'sale-1',
    verified: true,
    amount: '10.00',
    currency: 'GBP',
    timestamp: '2026-12-01T10:05:00.000Z',
    ...overrides,
  };
}

test('a linked live dispute names its sale and carries the sale event id and scenario id', () => {
  const rows = disputeActivityRows([saleFixture(), disputeFixture()], 'gw');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].linked, true);
  assert.equal(rows[0].saleEventId, 'sale-1');
  assert.equal(rows[0].saleScenarioId, 'gbp-dispute');
});

test('an unlinked live dispute never carries a sale link, even if a sale event exists', () => {
  const rows = disputeActivityRows(
    [saleFixture(), disputeFixture({ verified: false })],
    'gw'
  );
  assert.equal(rows[0].linked, false);
  assert.equal(rows[0].saleEventId, null);
  assert.equal(rows[0].saleScenarioId, null);
});

test('a sample dispute never carries a sale link, even when it points at a real sale', () => {
  const rows = disputeActivityRows(
    [saleFixture(), disputeFixture({ id: 'sample-1', sample: true, disputeId: 'sample-d-1' })],
    'gw'
  );
  assert.equal(rows[0].sample, true);
  assert.equal(rows[0].linked, true, 'the sample is marked linked by its record, not by its sale');
  assert.equal(rows[0].saleEventId, null);
  assert.equal(rows[0].saleScenarioId, null);
  assert.equal(rows[0].actionable, false);
});

test('a linked dispute whose sale event is missing gets no sale event id, and no scenario id', () => {
  const rows = disputeActivityRows([disputeFixture()], 'gw');
  assert.equal(rows[0].linked, true);
  assert.equal(rows[0].saleEventId, null);
  assert.equal(rows[0].saleScenarioId, null);
});

test('a sale event from another gateway is not linked, and a sale with no scenario id gives a null scenario id', () => {
  const foreign = disputeActivityRows(
    [saleFixture({ gatewayMerchantId: 'other' }), disputeFixture()],
    'gw'
  );
  assert.equal(foreign[0].saleEventId, null);

  const noScenario = disputeActivityRows(
    [saleFixture({ scenarioId: undefined }), disputeFixture()],
    'gw'
  );
  assert.equal(noScenario[0].saleEventId, 'sale-1');
  assert.equal(noScenario[0].saleScenarioId, null);
});

test('an unsafe scenario id on the sale is dropped, and the sale event id is still given', () => {
  const rows = disputeActivityRows(
    [saleFixture({ scenarioId: '<b>gbp</b> dispute' }), disputeFixture()],
    'gw'
  );
  assert.equal(rows[0].saleEventId, 'sale-1');
  assert.equal(rows[0].saleScenarioId, null);
});

test('the readiness check labels a sample notification as a sample, not a delivery from Braintree', async () => {
  const store = {
    list: () => [{
      id: 'sample-event',
      type: 'webhook',
      sample: true,
      gatewayMerchantId: 'gw',
      webhookKind: 'dispute_opened',
      webhookTimestamp: '2026-12-01T10:05:00.000Z',
      verified: false,
      timestamp: '2026-12-01T10:05:00.000Z',
    }],
  };
  const router = createReadinessRouter({
    catalogService: {
      getState: () => ({ status: 'failed', gatewayMerchantId: null, accounts: [], error: { message: 'x' } }),
      getPublicMerchantAccounts: () => [],
      getMerchantAccounts: () => [],
      refresh: async () => ({ status: 'failed' }),
    },
    store,
    environment: {},
  });
  const layer = router.stack.find((candidate) => candidate.route?.path === '/' && candidate.route.methods.get);
  const model = await new Promise((resolve, reject) => {
    const response = { set() { return this; }, status() { return this; }, render(view, body) { resolve(body); } };
    Promise.resolve(layer.route.stack[0].handle({ query: {} }, response, reject)).catch(reject);
  });
  // A sample is signed locally, so it is never shown as the receiver's evidence.
  assert.equal(model.latestWebhook, null);
});

test('the readiness check has a Reset demo section that is wired to the local reset only', () => {
  const view = read('views', 'readiness.hbs');
  assert.match(view, /id="reset-demo"/);
  assert.match(view, /id="presenter-reset-button"[^>]*data-reset-endpoint="\/demo\/log\/reset"/);
  assert.match(view, /href="\/demo\/routes#restore"/);
  assert.doesNotMatch(view, /Open routing rules/);
});
