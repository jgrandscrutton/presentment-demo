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
const SAMPLE_LABEL = 'Sample (signed locally by the Braintree SDK)';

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
  assert.equal(byId.get('authorised').statusLabel, 'Authorised');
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
  assert.match(html, /No events match these filters/);
  assert.match(html, /<a href="\/demo\/payments">Run a payment<\/a>/);
  assert.match(html, /1 route decision hidden in this view/);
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

test('the Activity list is not a live region, but the reset status still announces', async () => {
  const model = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'listed-payment' })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), model);
  assert.match(html, /<div class="log-list">/);
  assert.doesNotMatch(html, /class="log-list" aria-live/);
  assert.match(html, /id="local-reset-status" class="log-reset-status" role="status" aria-live="polite"/);
});

test('an empty store says No activity yet, and a filter that hides everything says so', async () => {
  const empty = buildDemoLogViewModel({ service: catalogService(), store: storeWith([]) });
  const emptyHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), empty);
  assert.match(emptyHtml, /<strong>No activity yet<\/strong>/);
  assert.match(emptyHtml, /Run a payment to see it here\./);
  assert.doesNotMatch(emptyHtml, /No events match these filters/);

  // Only a route decision is recorded, and the default view hides it.
  const filteredOut = buildDemoLogViewModel({
    service: catalogService(),
    store: storeWith([routeDecision()]),
  });
  assert.equal(filteredOut.hasRows, false);
  assert.equal(filteredOut.nothingRecorded, false);
  const filteredHtml = await template.render(path.join(ROOT, 'views', 'demo-log.hbs'), filteredOut);
  assert.match(filteredHtml, /<strong>No events match these filters<\/strong>/);
  assert.match(filteredHtml, /Try other filters to see more\./);
  assert.doesNotMatch(filteredHtml, /No activity yet/);
});
