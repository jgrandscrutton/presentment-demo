'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { disputeActivityRows } = require('../lib/webhooks/events');
const { createDemoPreflightRouter } = require('../routes/demo-preflight');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

test('the console header offers Reports and a Reset demo place in the Presenter menu', () => {
  const header = read('views', 'partials', 'console', 'header.hbs');
  assert.match(header, /href="\/demo\/reports"[^>]*>Reports</);
  assert.match(header, /href="\/demo\/preflight#reset-demo">Reset demo</);
});

test('the disputes page labels sources in plain English and keeps sample disputes read-only in markup', () => {
  const view = read('views', 'demo-disputes.hbs');
  const script = read('public', 'scripts', 'demo-disputes.js');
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
  for (const kind of [
    'dispute_opened',
    'dispute_won',
    'dispute_lost',
    'subscription_charged_successfully',
    'subscription_charged_unsuccessfully',
    'subscription_went_past_due',
  ]) {
    assert.match(view, new RegExp(`<option value="${kind}">`), kind);
  }
  assert.match(script, /Found with the Disputes API/);
  assert.match(script, /Signed webhook/);
  assert.match(script, /Sample \(signed locally by the Braintree SDK\)/);
  assert.match(script, /dispute\.sample === true/);
  assert.match(script, /card\.dataset\.linked = String\(dispute\.linked === true && !isSample\)/);
  assert.doesNotMatch(view, /HTTPS tunnel exposes/);
});

test('the disputes client script is a classic script that runs in a vm without modules', () => {
  const script = read('public', 'scripts', 'demo-disputes.js');
  assert.doesNotMatch(script, /^\s*(import|export)\s/m);
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'demo-disputes.js' }));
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
  const router = createDemoPreflightRouter({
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
  const view = read('views', 'demo-preflight.hbs');
  assert.match(view, /id="reset-demo"/);
  assert.match(view, /id="presenter-reset-button"[^>]*data-reset-endpoint="\/demo\/log\/reset"/);
  assert.match(view, /href="\/demo\/routes"/);
});
