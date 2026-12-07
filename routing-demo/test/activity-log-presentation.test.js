'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const {
  LEGACY_FILTER,
  VIEW_ALL,
  VIEW_PAYMENTS,
  buildDemoLogViewModel,
} = require('../routes/demo-log');

const template = createViewEngine();
const ROOT = path.join(__dirname, '..');
const SAMPLE_LABEL = 'Sample (made for this demo)';

function account(overrides = {}) {
  return {
    merchantAccountId: 'account-gbp',
    key: 'account-gbp',
    label: 'United Kingdom',
    currency: 'GBP',
    status: 'active',
    isDefault: true,
    paymentTypes: ['one_time', 'recurring'],
    assignmentState: 'assigned',
    routingReasons: { one_time: 'Matched', recurring: 'Matched' },
    threeDSecurePolicy: 'optional',
    ...overrides,
  };
}

function catalogService({ accounts = [account()], state = {} } = {}) {
  const fullState = {
    status: 'ok',
    gatewayMerchantId: 'gateway-current',
    accounts,
    plans: [],
    ...state,
  };
  return {
    getState() {
      return structuredClone(fullState);
    },
    getPublicMerchantAccounts() {
      return structuredClone(accounts);
    },
  };
}

function storeWith(events) {
  return {
    list() {
      return structuredClone(events);
    },
    clear() {
      return 0;
    },
  };
}

function transaction(overrides = {}) {
  return {
    id: 'transaction-1',
    timestamp: '2026-10-20T09:00:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'transaction',
    scenarioId: 'gbp-one-time',
    intent: { currency: 'GBP', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'account-gbp',
    responseMerchantAccountId: 'account-gbp',
    verified: true,
    threeDSecurePolicy: 'optional',
    paymentMethodType: 'credit_card',
    amount: '10.00',
    currency: 'GBP',
    outcome: 'succeeded',
    transactionStatus: 'submitted_for_settlement',
    braintreeId: 'txn-1',
    relatedEventId: null,
    response: {
      success: true,
      transaction: { id: 'txn-1', status: 'submitted_for_settlement', merchantAccountId: 'account-gbp', currencyIsoCode: 'GBP' },
    },
    ...overrides,
  };
}

function routeDecision(overrides = {}) {
  return {
    id: 'route-1',
    timestamp: '2026-10-20T08:59:00.000Z',
    gatewayMerchantId: 'gateway-current',
    type: 'route_resolution',
    scenarioId: 'gbp-one-time',
    intent: { currency: 'GBP', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'account-gbp',
    responseMerchantAccountId: null,
    verified: null,
    amount: null,
    currency: 'GBP',
    outcome: 'matched',
    braintreeId: null,
    relatedEventId: null,
    ...overrides,
  };
}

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

// Removes technical-only elements and every tag, leaving what a business
// presenter reads on screen.
function businessText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<(\w+)\b[^>]*data-audience="technical"[^>]*>[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function rowsById(model) {
  return new Map(model.rows.map((row) => [row.id, row]));
}

test('route decisions are hidden by default and shown only by the all-events view', () => {
  const store = storeWith([routeDecision(), transaction()]);
  const payments = buildDemoLogViewModel({ service: catalogService(), store });
  const all = buildDemoLogViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL },
  });
  const unknown = buildDemoLogViewModel({
    service: catalogService(),
    store,
    query: { view: 'routes-only' },
  });

  assert.equal(payments.selectedView, VIEW_PAYMENTS);
  assert.deepEqual(payments.rows.map((row) => row.id), ['transaction-1']);
  assert.equal(payments.visibleCount, 1);
  assert.equal(payments.totalCount, 1);
  assert.equal(payments.hiddenCount, 1);
  assert.match(payments.hiddenNote, /1 route decision hidden/);

  assert.equal(all.selectedView, VIEW_ALL);
  assert.deepEqual(all.rows.map((row) => row.id), ['transaction-1', 'route-1']);
  assert.equal(all.visibleCount, 2);
  assert.equal(all.totalCount, 2);
  assert.equal(all.hiddenNote, '');

  assert.equal(unknown.selectedView, VIEW_PAYMENTS);
  assert.deepEqual(unknown.viewOptions.map((option) => option.value), [VIEW_PAYMENTS, VIEW_ALL]);
  assert.equal(unknown.viewOptions.find((option) => option.selected).value, VIEW_PAYMENTS);
  assert.equal(
    all.viewOptions.find((option) => option.value === VIEW_ALL).label,
    'Include route decisions'
  );
});

test('the show filter composes with gateway, currency and account filters', () => {
  const store = storeWith([
    routeDecision(),
    transaction(),
    transaction({
      id: 'legacy-transaction',
      gatewayMerchantId: undefined,
      braintreeId: 'txn-legacy',
    }),
  ]);
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL, gateway: LEGACY_FILTER, currency: 'GBP', account: 'account-gbp' },
  });

  assert.deepEqual(model.rows.map((row) => row.id), ['legacy-transaction']);
  assert.equal(model.visibleCount, 1);
  assert.equal(model.totalCount, 3);
  assert.equal(model.hiddenCount, 0);
});

test('persisted statuses read as plain words, with the raw value kept for technical view', async () => {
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
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const byId = rowsById(model);

  assert.equal(byId.get('settling').statusLabel, 'Submitted for settlement');
  assert.equal(byId.get('authorised').statusLabel, 'Awaiting capture');
  assert.equal(byId.get('pending').statusLabel, 'Settlement pending');
  assert.equal(byId.get('settled').statusLabel, 'Settled');
  assert.equal(byId.get('voided').statusLabel, 'Voided');
  assert.equal(byId.get('unmapped').statusLabel, 'Some new state');
  assert.equal(byId.get('past-due').statusLabel, 'Past due');
  assert.equal(byId.get('settling').statusRaw, 'submitted_for_settlement');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<code class="log-technical" data-audience="technical">submitted_for_settlement<\/code>/);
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
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const byId = rowsById(model);
  const search = byId.get('dispute-search-1');

  assert.equal(search.eventTypeLabel, 'Dispute · found with the Disputes API');
  assert.equal(search.categoryLabel, 'Disputes');
  assert.equal(search.statusLabel, 'Dispute opened');
  assert.equal(search.scenarioLabel, 'Reason · Product not received');
  assert.equal(search.canOperate, false);
  assert.equal(search.operationHeading, 'Recorded event');
  assert.equal(byId.get('dispute-action-1').eventTypeLabel, 'Dispute accepted');
  assert.equal(byId.get('dispute-action-1').categoryLabel, 'Disputes');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /Dispute · found with the Disputes API/);
  assert.match(html, /<code class="log-technical" data-audience="technical">[^<]*Dispute dispute-abc[^<]*Reason code product_not_received · Type dispute_search<\/code>/);
  assert.doesNotMatch(businessText(html), /product_not_received|dispute_opened/);
});

test('sample webhooks are labelled as sample, never operable, and never linked to the Control Panel', async () => {
  const store = storeWith([
    webhook({ id: 'sample-hook', sample: true, webhookKind: 'subscription_went_past_due' }),
    webhook({ id: 'real-hook', webhookKind: 'dispute_won' }),
  ]);
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const byId = rowsById(model);
  const sample = byId.get('sample-hook');
  const real = byId.get('real-hook');

  assert.equal(sample.eventTypeLabel, SAMPLE_LABEL);
  assert.doesNotMatch(sample.operationReason, /signed locally|Braintree SDK/, 'business copy names no SDK detail');
  assert.match(sample.operationReason, /made for this demo only and do not exist in Braintree/);
  assert.equal(sample.canOperate, false);
  assert.equal(sample.controlPanelUrl, null);
  assert.equal(sample.scenarioLabel, 'Subscription went past due');
  assert.equal(real.eventTypeLabel, 'Signed webhook');
  assert.equal(real.canOperate, false);
  assert.equal(real.scenarioLabel, 'Dispute won');
  assert.equal(real.categoryLabel, 'Webhooks');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, new RegExp(SAMPLE_LABEL.replace(/[()]/g, '\\$&')));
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
  const model = buildDemoLogViewModel({ service: catalogService(), store });

  for (const row of model.rows) {
    assert.equal(row.canOperate, false, row.id);
  }
});

test('preset titles replace scenario IDs, and an unknown scenario falls back to a plain label', async () => {
  const store = storeWith([
    transaction({ id: 'known', scenarioId: 'gbp-one-time' }),
    transaction({ id: 'unknown', scenarioId: 'retired-scenario-id', intent: { currency: 'GBP', paymentType: 'recurring' } }),
  ]);
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const byId = rowsById(model);

  assert.equal(byId.get('known').scenarioLabel, 'GBP one-time purchase');
  assert.equal(byId.get('unknown').scenarioLabel, 'Recurring billing');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  const visible = businessText(html);
  assert.doesNotMatch(visible, /gbp-one-time|retired-scenario-id/);
  assert.match(html, /<code class="log-technical" data-audience="technical">Scenario gbp-one-time/);
});

test('business view has no snake_case words and technical detail stays in technical elements', async () => {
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
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL },
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  const visible = businessText(html);

  assert.doesNotMatch(visible, /\b[a-z]+_[a-z]+\b/);
  assert.match(visible, /Showing 6 of 6 events/);
  assert.match(visible, /Authentication rejected/);
  assert.match(visible, /Route matched/);
  assert.doesNotMatch(visible, /Open in Sandbox Control Panel/);
  assert.match(html, /<a href="https:\/\/sandbox\.braintreegateway\.com\/merchants\/gateway-current\/transactions\/txn-1" target="_blank" rel="noreferrer" data-audience="technical">/);
});

test('the show select is labelled and kept in the filter form with the other filters', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([transaction()]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);

  assert.match(html, /<span>Show<\/span>\s*<select name="view">/);
  assert.match(html, /<option value="payments" selected>Payments, disputes and webhooks<\/option>/);
  assert.match(html, /<option value="all" >Include route decisions<\/option>/);
  assert.match(html, /<select name="gateway">/);
});

test('the empty state links to Run a payment and keeps the no-match heading', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([routeDecision()]),
  });
  assert.equal(model.hasRows, false);

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<strong>No payments yet<\/strong>/);
  assert.match(html, /<a class="primary-link" href="\/demo\/payments">Run a payment<\/a>/);
  assert.match(html, /1 route decision hidden in this view\./);
  assert.match(html, /<a href="\/demo\/log\?view=all">Show all events<\/a>/);
  assert.doesNotMatch(html, /No events match these filters/);
  assert.equal(html.match(/Show all events/g).length, 1);
});

test('a filter that hides every payment says so, and the route-only message stays for no filter', async () => {
  const store = storeWith([
    routeDecision(),
    transaction({
      id: 'historical-cad',
      gatewayMerchantId: 'gateway-historical',
      scenarioId: 'historic-cad',
      currency: 'CAD',
      intent: { currency: 'CAD', paymentType: 'one_time' },
      resolvedMerchantAccountId: 'account-old',
      responseMerchantAccountId: 'account-old',
    }),
  ]);
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store,
    query: { currency: 'CAD' },
  });
  assert.equal(model.hasRows, false);
  assert.equal(model.hiddenRoutesOnly, false);
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<strong>No events match these filters<\/strong>/);
  assert.doesNotMatch(html, /No payments yet/);
});

test('the Activity lead names Reports as the place for storefront sales, with no separate Open reports link', async () => {
  const model = buildDemoLogViewModel({ service: catalogService(), store: storeWith([]) });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.doesNotMatch(html, /Open reports/);
  assert.match(
    html,
    /<p class="page-lead">Payments run from this console, with proof of where each went\. Storefront sales show in <a href="\/demo\/reports">Reports<\/a>\.<\/p>/
  );
});

test('rows stay newest first and no row is open until a presenter or deep link opens it', async () => {
  const store = storeWith([
    transaction({ id: 'older', timestamp: '2026-10-19T09:00:00.000Z' }),
    routeDecision({ id: 'newer-route', timestamp: '2026-10-21T09:00:00.000Z' }),
    transaction({ id: 'newest', timestamp: '2026-10-20T09:00:00.000Z' }),
  ]);
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  assert.deepEqual(model.rows.map((row) => row.id), ['newest', 'older']);

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /id="event-newest"[^>]*data-operable=/);
  assert.match(html, /id="event-older"[^>]*data-operable=/);
  assert.doesNotMatch(html, /<details class="transaction-log-entry"[^>]*\sopen[\s>]/);
  assert.doesNotMatch(html, /data-payment-row/);
});

test('a payment with no recorded 3D Secure shows a dash with the words for screen readers only', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'no-3ds', threeDSecurePolicy: null })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);

  assert.match(
    html,
    /<span class="log-three-d-secure is-neutral"><span aria-hidden="true">–<\/span><span class="visually-hidden">Not recorded<\/span><\/span>/
  );
  assert.doesNotMatch(html, /<dt>3D Secure<\/dt><dd>Not recorded<\/dd>/);
});

test('log CSS and the log view never use text under 12px', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'log.css'), 'utf8');
  const view = fs.readFileSync(path.join(ROOT, 'views', 'demo-log.hbs'), 'utf8');

  for (const [source, name] of [[css, 'log.css'], [view, 'demo-log.hbs']]) {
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

test('the lifecycle logger text no longer uses internal stage numbering', () => {
  const source = fs.readFileSync(path.join(ROOT, 'lib', 'transactions', 'lifecycle.js'), 'utf8');
  const loggerCalls = [...source.matchAll(/logger\.\w+\(\s*'([^']*)'/g)].map((match) => match[1]);

  assert.ok(loggerCalls.length > 0);
  for (const message of loggerCalls) {
    assert.doesNotMatch(message, /Stage \d/);
  }
  assert.match(source, /stage: 2/);
});

test('a live payment row offers its controls under a matching heading, and a read-only row does not', async () => {
  const live = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'live-payment' })]),
  });
  const liveRow = rowsById(live).get('live-payment');
  assert.equal(liveRow.canOperate, true);
  assert.equal(liveRow.operationHeading, 'Live transaction controls');
  const liveHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), live);
  assert.match(liveHtml, /<strong>Capture payment<\/strong>/);
  assert.doesNotMatch(liveHtml, /Capture authorization/);

  const followUp = buildDemoLogViewModel({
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
  const followUpHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), followUp);
  // The original payment is still listed and keeps its own live heading; the
  // follow-up row must not add a second one.
  assert.equal(followUpHtml.match(/Live transaction controls/g).length, 1);
  assert.match(followUpHtml, /Only original transaction rows can be operated on\./);
});

test('a read-only row on an inactive account uses plain copy, not catalog jargon', () => {
  const model = buildDemoLogViewModel({
    service: catalogService({ accounts: [account({ status: 'inactive' })] }),
    store: storeWith([transaction({ id: 'retired-account-payment' })]),
  });
  const row = rowsById(model).get('retired-account-payment');
  assert.equal(row.canOperate, false);
  assert.equal(row.operationReason, 'This account is no longer in use, so this payment is read-only.');
  assert.doesNotMatch(row.operationReason, /catalog/);
});

test('dispute steps read in the same words as the Disputes page', () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({ id: 'payment-for-dispute' }),
      ...['accept', 'evidence', 'finalize'].map((action) => ({
        id: `dispute-${action}`,
        timestamp: '2026-10-20T10:30:00.000Z',
        gatewayMerchantId: 'gateway-current',
        type: 'dispute_action',
        action,
        verified: true,
        amount: '10.00',
        currency: 'GBP',
        outcome: 'succeeded',
        braintreeId: 'txn-1',
        relatedEventId: 'payment-for-dispute',
      })),
    ]),
  });
  const byId = rowsById(model);
  assert.equal(byId.get('dispute-accept').eventTypeLabel, 'Dispute accepted');
  assert.equal(byId.get('dispute-evidence').eventTypeLabel, 'Evidence added');
  assert.equal(byId.get('dispute-finalize').eventTypeLabel, 'Evidence finalised');
});

test('the Activity list is not a live region and has no reset control', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'listed-payment' })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<div class="log-list">/);
  assert.doesNotMatch(html, /class="log-list" aria-live/);
  assert.doesNotMatch(html, /local-reset-status|data-local-reset|Clear activity history/);
});

test('Business view shows the bank check and hides the account check, the filter and the route note', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([routeDecision(), transaction({ id: 'listed-payment' })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  const business = businessText(html);

  assert.match(html, /<span>Bank check<\/span>/);
  assert.match(business, /Bank check/);
  assert.doesNotMatch(business, /Account check|Account matched/);
  assert.doesNotMatch(business, /route decision/);
  assert.doesNotMatch(business, /Show\s+Payments, disputes/);
  assert.match(html, /<span data-audience="technical">Account check<\/span>/);
  assert.match(html, /<label data-audience="technical">\s*<span>Show<\/span>/);
});

test('the account check is green only for a matched account on a payment that did not fail', () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({ id: 'matched-ok', verified: true, outcome: 'succeeded' }),
      transaction({ id: 'matched-failed', verified: true, transactionStatus: 'processor_declined', response: { success: false, transaction: { id: 'txn-failed', status: 'processor_declined', merchantAccountId: 'account-gbp', currencyIsoCode: 'GBP' } } }),
      transaction({ id: 'not-matched', verified: false, outcome: 'succeeded' }),
    ]),
  });
  const rows = rowsById(model);
  assert.equal(rows.get('matched-ok').verificationLabel, 'Account matched');
  assert.equal(rows.get('matched-ok').verificationTone, 'passed');
  assert.notEqual(rows.get('matched-failed').verificationTone, 'passed');
  assert.equal(rows.get('not-matched').verificationTone, 'failed');
});

test('an empty store hides the filters and count, and a filter that hides everything keeps them', async () => {
  const empty = buildDemoLogViewModel({ service: catalogService(), store: storeWith([]) });
  const emptyHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), empty);
  assert.match(emptyHtml, /<strong>No payments yet<\/strong>/);
  assert.match(emptyHtml, /Payments you run from this console appear here\./);
  assert.match(emptyHtml, /<a class="primary-link" href="\/demo\/payments">Run a payment<\/a>/);
  assert.doesNotMatch(emptyHtml, /class="log-filters"/);
  assert.doesNotMatch(emptyHtml, /Showing 0 of 0 events/);
  assert.doesNotMatch(emptyHtml, /No events match these filters/);

  // Only a route decision is recorded, and the default view hides it.
  const filteredOut = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([routeDecision()]),
  });
  assert.equal(filteredOut.hasRows, false);
  assert.equal(filteredOut.nothingRecorded, false);
  const filteredHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), filteredOut);
  assert.match(filteredHtml, /<strong>No payments yet<\/strong>/);
  assert.match(filteredHtml, /class="log-filters"/);
  assert.doesNotMatch(filteredHtml, /No activity yet/);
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
  const model = buildDemoLogViewModel({ service: catalogService(), store });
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

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<strong>Refund<\/strong>/);
  assert.match(html, /<strong>Capture<\/strong>/);
  assert.match(html, /<span class="status status--passed"><span class="status-icon" aria-hidden="true">✓<\/span>Refunded<\/span>/);
});

test('a payment row shows where the payment is now, not the authorisation it started as', () => {
  const plain = buildDemoLogViewModel({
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
    const model = buildDemoLogViewModel({
      service: catalogService(),
      store: storeWith([authorisedPayment(), ...actions]),
    });
    assert.equal(rowsById(model).get('payment').statusLabel, expected, name);
  }
});

test('a failed or unverified refund does not change the payment row', () => {
  const model = buildDemoLogViewModel({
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
  const model = buildDemoLogViewModel({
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
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const rows = rowsById(model);
  for (const id of ['capture', 'settle', 'refund', 'void']) {
    assert.equal(rows.get(id).threeDSecureLabel, 'Not run on this charge', id);
    assert.equal(rows.get(id).threeDSecureShortLabel, 'Not run on this charge', id);
    assert.equal(rows.get(id).threeDSecureRecorded, true, id);
    assert.equal(rows.get(id).threeDSecureClass, 'is-neutral', id);
  }
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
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
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([oneOff]),
  });
  const row = rowsById(model).get('one-off-from-vault');
  assert.equal(row.canOperate, false);
  assert.equal(row.controlPanelOnly, true);
  assert.match(row.operationReason, /taken from a saved card/);
  assert.match(row.operationReason, /Control Panel/);
  assert.doesNotMatch(row.operationReason, /original transaction/);

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<p class="readonly-note">This charge was taken from a saved card/);
  assert.match(html, /<a href="[^"]+" target="_blank" rel="noreferrer">Open in Sandbox Control Panel/);
  assert.doesNotMatch(html, /data-audience="technical">Open in Sandbox Control Panel/);
});

test('a root payment keeps its live controls and no Control Panel-only note', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([authorisedPayment()]),
  });
  const row = rowsById(model).get('payment');
  assert.equal(row.canOperate, true);
  assert.equal(row.controlPanelOnly, false);
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.doesNotMatch(html, /taken from a saved card/);
  assert.match(html, /<a href="[^"]+" target="_blank" rel="noreferrer" data-audience="technical">Open in Sandbox Control Panel/);
});

test('a passed bank check on a declined payment is never marked as liability moved', () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'declined-shifted',
        verified: true,
        threeDSecurePolicy: 'required',
        threeDSecureStatus: 'authenticate_successful',
        liabilityShifted: true,
        response: { success: false },
        threeDSecureVerification: {
          policy: 'required',
          performed: true,
          status: 'authenticate_successful',
          liabilityShifted: true,
          passed: true,
        },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('declined-shifted');
  assert.match(row.threeDSecureLabel, /No liability shift, because the payment was not approved$/);
  assert.doesNotMatch(row.threeDSecureLabel, /moved to the bank/);
  assert.notEqual(row.threeDSecureClass, 'is-verified');
});

test('a failed bank check without a challenge reads in plain words in business view, with the raw status in technical view', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'sale-2925',
        verified: false,
        threeDSecurePolicy: 'required',
        threeDSecureStatus: 'authenticate_frictionless_failed',
        liabilityShifted: false,
        threeDSecureVerification: {
          policy: 'required',
          performed: true,
          status: 'authenticate_frictionless_failed',
          liabilityShifted: false,
          passed: false,
        },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('sale-2925');
  assert.equal(
    row.threeDSecureLabel,
    'Required · Bank check failed without a challenge · Fraud chargeback liability stayed with Merchant & Co.'
  );
  assert.equal(row.threeDSecureShortLabel, 'Bank check failed without a challenge');
  assert.equal(row.threeDSecureClass, 'is-failed');
  assert.equal(row.threeDSecureStatusRaw, 'authenticate_frictionless_failed');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  const visible = businessText(html);
  assert.match(html, /<span class="log-three-d-secure is-failed">Bank check failed without a challenge<\/span>/);
  assert.match(visible, /Bank check failed without a challenge/);
  assert.doesNotMatch(visible, /Authenticate frictionless failed|authenticate_frictionless_failed/i);
  assert.match(
    html,
    /<dl class="log-facts" data-audience="technical">\s*<div><dt>3D Secure status<\/dt><dd><code>authenticate_frictionless_failed<\/code><\/dd><\/div>/
  );
});

test('an unrecognised Braintree 3D Secure status reads as a recorded bank check, never as a raw code', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'unknown-3ds-status',
        threeDSecureStatus: 'authenticate_some_new_outcome',
        threeDSecureVerification: { policy: 'optional', performed: true, status: 'authenticate_some_new_outcome', passed: true },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('unknown-3ds-status');
  assert.equal(row.threeDSecureShortLabel, 'Bank check result recorded');
  assert.equal(row.threeDSecureStatusRaw, 'authenticate_some_new_outcome');

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.doesNotMatch(businessText(html), /authenticate_some_new_outcome|Authenticate some new outcome/);
});

test('activity and the runner read one list of 3D Secure status wording', () => {
  const { readableThreeDSecureStatus } = require('../routes/demo-log');
  const shared = require('../public/scripts/console/labels');
  const source = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'demo.js'), 'utf8');
  assert.doesNotMatch(source, /authenticate_frictionless_failed/, 'the runner keeps no 3D Secure map of its own');
  assert.doesNotMatch(source, /function readableThreeDSecureStatus/, 'the runner has no local status reader');
  assert.match(source, /MerchantLabels\.threeDSecureStatusLabel/, 'the runner reads the shared labels');
  const fallback = 'Bank check result recorded';
  assert.equal(readableThreeDSecureStatus('authenticate_not_in_the_list'), fallback);
  assert.equal(readableThreeDSecureStatus(null), null);
  for (const [status, label] of Object.entries(shared.THREE_D_SECURE_STATUS_LABELS)) {
    assert.equal(readableThreeDSecureStatus(status), label, status);
  }
});

test('a sample webhook shows a visible Sample tag in Business view, and an explanation slot is rendered when the row has one', async () => {
  const store = storeWith([
    webhook({ id: 'sample-explained', sample: true, webhookKind: 'dispute_opened' }),
  ]);
  const model = buildDemoLogViewModel({ service: catalogService(), store });
  const row = rowsById(model).get('sample-explained');
  assert.equal(row.sample, true);

  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(businessText(html), /\bSample\b/);
  assert.match(html, /<span class="log-sample-tag">Sample<\/span>/);

  const explained = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), {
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
  const unexplained = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), {
    ...model,
    rows: model.rows.map((entry) => ({ ...entry, webhookExplanation: null })),
  });
  assert.equal(
    unexplained.includes('log-explain'),
    false,
    'no explanation slot is filled until the row carries one'
  );
});

// The bank check colour follows the bank check's own status, the same tone
// rule the console uses elsewhere. The account check never colours it.
test('a bank check that passed reads green even when the account check failed', async () => {
  const passedSale = transaction({
    id: 'bank-check-passed',
    verified: false,
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_successful',
    liabilityShifted: true,
    threeDSecureVerification: {
      policy: 'required',
      performed: true,
      status: 'authenticate_successful',
      liabilityShifted: true,
    },
  });
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([passedSale]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('bank-check-passed');
  assert.equal(row.threeDSecureToneClass, 'is-passed');
  assert.equal(row.threeDSecureShortLabel, 'Authenticated');
  assert.equal(row.verificationTone, 'failed', 'the account check still reports its own result');
  // The rendered bank check cell uses the tone class, so the green shows on the page.
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<span class="log-three-d-secure is-passed">Authenticated<\/span>/, 'the bank check cell is green on the page');

});

test('a failed bank check reads red, and an unrecognised or missing one reads neutral', async () => {
  const failed = transaction({
    id: 'bank-check-failed',
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_rejected',
    liabilityShifted: false,
    threeDSecureVerification: {
      policy: 'required',
      performed: true,
      status: 'authenticate_rejected',
      liabilityShifted: false,
      passed: false,
    },
  });
  const unknown = transaction({
    id: 'bank-check-unknown',
    threeDSecurePolicy: 'optional',
    threeDSecureStatus: 'lookup_enrolled',
    liabilityShifted: null,
    threeDSecureVerification: {
      policy: 'optional',
      performed: true,
      status: 'lookup_enrolled',
      liabilityShifted: null,
    },
  });
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([failed, unknown]),
    query: { view: VIEW_ALL },
  });
  const rows = rowsById(model);
  assert.equal(rows.get('bank-check-failed').threeDSecureToneClass, 'is-failed');
  assert.equal(rows.get('bank-check-unknown').threeDSecureToneClass, 'is-neutral');

});

test('the Activity stylesheet colours each bank check tone and drops the old unstyled class', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'log.css'), 'utf8');
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.notEqual(start, -1, `${selector} is styled`);
    return css.slice(start, css.indexOf('}', start));
  };
  assert.match(rule('.log-three-d-secure.is-passed'), /color: var\(--color-success-text\)/);
  assert.match(rule('.log-three-d-secure.is-failed'), /color: var\(--color-danger-text\)/);
  assert.match(rule('.log-three-d-secure.is-neutral'), /color: var\(--color-text-muted\)/);
  assert.doesNotMatch(css, /is-verified/);
});
