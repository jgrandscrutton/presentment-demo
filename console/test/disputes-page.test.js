'use strict';

// The Disputes page and its safe data: the webhook projection, trusted context,
// allowlisted fields, the page script, the empty state and the card's action order.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  actionState,
  activityRows,
  requireDisputeContext,
  safeDisputeSummary,
} = require('../routes/disputes');
const { hasRoute } = require('./support/routes');
const { DISPUTES_PAGE_SCRIPTS, readPublicScript } = require('./support/browser-scripts');
const { fakeCatalog, fakeStore, harness } = require('./support/disputes-route-harness');

const ROOT = path.join(__dirname, '..');
// The Disputes page's scripts, concatenated in load order.
const disputesPageScript = () => DISPUTES_PAGE_SCRIPTS.map(readPublicScript).join('\n');

test('disputes page uses the consolidated safe webhook projection without a parallel endpoint', async () => {
  const demo = harness();
  const page = await demo.page();
  assert.equal(page.status, 200);
  assert.equal(page.view, 'disputes');
  assert.equal(page.body.layout, false);
  assert.equal(hasRoute(demo.router, 'get', '/activity'), false);

  const disputes = activityRows(demo.catalog, demo.store);
  assert.deepEqual(disputes[0], {
    eventId: 'webhook-event',
    receivedAt: '2026-11-02T12:00:00.000Z',
    webhookKind: 'dispute_opened',
    disputeId: 'dispute-demo',
    disputeStatus: 'open',
    disputeReason: 'fraud',
    transactionId: 'txn-disputed',
    merchantAccountId: 'usd-sales',
    amount: '10.00',
    currency: 'USD',
    linked: true,
    saleEventId: 'root-event',
    saleScenarioId: 'sandbox-dispute-usd',
    actionable: true,
    source: 'signed_webhook',
    sample: false,
  });
  assert.doesNotMatch(JSON.stringify(disputes), /request|response|payload|signature/i);
});

test('live status derives dispute and account identifiers only from the signed event context', async () => {
  const demo = harness();
  const response = await demo.status();
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.dispute.status, 'open');
  assert.equal(response.body.dispute.customer, undefined);
  assert.equal(response.body.actions.accept.allowed, true);
  assert.deepEqual(demo.gateway.calls.find, [{
    disputeId: 'dispute-demo',
    merchantAccountId: 'usd-sales',
  }]);
});

test('helpers derive trusted context and expose only allowlisted dispute fields', () => {
  const context = requireDisputeContext('webhook-event', fakeCatalog(), fakeStore());
  assert.equal(context.disputeId, 'dispute-demo');
  assert.equal(context.merchantAccountId, 'usd-sales');

  const summary = safeDisputeSummary({
    id: 'dispute-demo',
    status: 'OPEN',
    amountDisputed: '10.00',
    merchantAccountId: 'usd-sales',
    transactionDetails: { id: 'txn-disputed' },
    customer: { email: 'secret@example.test' },
  });
  assert.equal(summary.status, 'open');
  assert.equal(summary.customer, undefined);
  assert.equal(actionState({ status: 'open' }).accept.allowed, true);
  assert.equal(actionState({ status: 'lost' }).accept.allowed, false);
  assert.equal(actionState({ status: 'open' }).finalize.allowed, false);
  assert.equal(actionState({ status: 'open' }, { evidenceSubmitted: true }).finalize.allowed, true);
  assert.equal(actionState({ status: 'lost' }, { evidenceSubmitted: true }).finalize.allowed, false);
});

test('browser dispute UI polls without reload, preserves drafts, and uses textContent', () => {
  const script = disputesPageScript();
  const view = fs.readFileSync(path.join(ROOT, 'views', 'disputes.hbs'), 'utf8');
  assert.match(script, /setInterval\(refreshActivity, 5000\)/);
  assert.match(script, /\/api\/demo\/webhooks\/activity/);
  assert.doesNotMatch(script, /\/demo\/disputes\/activity/);
  assert.match(script, /LIVE_STATUS_TTL_MS = 30000/);
  assert.match(script, /liveStatusCache/);
  assert.match(script, /textContent/);
  assert.match(script, /draftEvidence/);
  assert.match(script, /actionsInProgress/);
  assert.doesNotMatch(script, /innerHTML/);
  assert.doesNotMatch(script, /location\.reload/);
  assert.match(script, /window\.confirm/);
  assert.match(view, /aria-live="polite"/);
  assert.match(view, /Chargebacks on this demo's sales\. Accept them or send evidence from here\.</);
  assert.match(script, /Sample only\. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned\./);
  assert.doesNotMatch(script, /Sample only\. It was signed locally/, 'business copy names no SDK detail');
  assert.match(script, /The sample was not recorded\. Try again\./);
  assert.doesNotMatch(script, /sample was signed/, 'the failure copy names no SDK step');
  // One page-level live region for action outcomes. The card status line stays non-live.
  assert.match(view, /<p id="dispute-action-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.doesNotMatch(view, /<div id="dispute-list"[^>]*aria-live/);
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'disputes.css'), 'utf8');
  assert.doesNotMatch(css, /dispute-tool-status\[data-state="(?:success|error)"\]::before/);
  // The empty state's run link is rendered from the request-time preset, never a literal id.
  assert.match(view, /<a class="secondary-link" href="\{\{chargebackPreset\.href\}\}">Run a chargeback dispute<\/a>/);
  assert.match(view, /No disputes yet\. After a chargeback payment, come back and check again, or send a sample\./);
  assert.doesNotMatch(view, /the link below/, 'the run control is styled as a button, so the copy does not call it a link');
  assert.match(view, /No disputes yet\. Check again once one arrives, or send a sample\./, 'the no-route branch');
  assert.doesNotMatch(view, /Run a chargeback dispute from this console/, 'the sentence does not restate the link');
  assert.doesNotMatch(view, /Check after a sale/);
  assert.match(view, /No dispute test route in this Sandbox\./);
  assert.doesNotMatch(view, /gbp-dispute|usd-dispute|eur-dispute/);
});

// A catalogue that the runner can build presets from, with the same account
// shape the scenario tests use. Only what the preset builder reads is set.
function presetAccount(merchantAccountId, currency, { isDefault = false, threeDSecurePolicy = 'optional' } = {}) {
  return {
    merchantAccountId,
    currency,
    label: merchantAccountId,
    status: 'active',
    paymentTypes: ['one_time'],
    assignmentState: 'assigned',
    routingReasons: { one_time: 'Matched by test policy' },
    isDefault,
    threeDSecurePolicy,
  };
}

function presetCatalog(accounts) {
  return {
    ...fakeCatalog(),
    getPublicMerchantAccounts: () => structuredClone(accounts),
  };
}

test('the empty state links to the chargeback preset the runner builds, and sales carry their preset titles', async () => {
  const demo = harness({
    catalog: presetCatalog([presetAccount('gbp-sales', 'GBP', { isDefault: true })]),
  });
  const page = await demo.page();

  assert.equal(page.body.chargebackPreset.id, 'gbp-dispute');
  assert.equal(page.body.chargebackPreset.href, '/demo/payments?preset=gbp-dispute');
  const titles = JSON.parse(page.body.saleTitlesJson);
  assert.equal(titles['gbp-dispute'], 'GBP chargeback dispute');
  assert.equal(typeof titles['gbp-one-time'], 'string');
});

test('with no dispute test route, or no readable catalogue, the page has no run link', async () => {
  const noRoute = await harness({
    catalog: presetCatalog([presetAccount('gbp-sales', 'GBP', { isDefault: true, threeDSecurePolicy: 'required' })]),
  }).page();
  assert.equal(noRoute.body.chargebackPreset, null);
  assert.equal(Object.hasOwn(JSON.parse(noRoute.body.saleTitlesJson), 'gbp-dispute'), false);

  const unreadable = await harness().page();
  assert.equal(unreadable.status, 200, 'the page still renders without a catalogue list');
  assert.equal(unreadable.body.chargebackPreset, null);
  assert.equal(unreadable.body.saleTitlesJson, '{}');
});

test('the dispute card reads Accept, then Add text evidence, then Finalise, and Activity is a tertiary link after the actions', () => {
  const script = disputesPageScript();
  const accept = script.indexOf('buttons.append(accept);');
  const evidence = script.indexOf('buttons.append(evidence);');
  const finalize = script.indexOf('buttons.append(finalize);');
  assert.ok(accept > 0, 'Accept is appended first');
  assert.ok(accept < evidence && evidence < finalize, 'the evidence disclosure sits between Accept and Finalise');
  assert.match(script, /node\('a', 'tertiary-link', 'Open this payment in Activity'\)/);
  assert.doesNotMatch(script, /node\('a', 'secondary-link', 'Open this payment in Activity'\)/);
});
