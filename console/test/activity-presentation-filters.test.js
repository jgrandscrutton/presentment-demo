'use strict';

// The Activity page's filters, count, lead and empty states (presentation/activity.js
// and views/activity.hbs).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const {
  LEGACY_FILTER,
  VIEW_ALL,
  VIEW_PAYMENTS,
  buildActivityViewModel,
} = require('../presentation/activity');
const {
  catalogService,
  storeWith,
  transaction,
  routeDecision,
  businessText,
} = require('./support/activity-fixtures');

const template = createViewEngine();
const ROOT = path.join(__dirname, '..');

test('route decisions are hidden by default and shown only by the all-events view', () => {
  const store = storeWith([routeDecision(), transaction()]);
  const payments = buildActivityViewModel({ service: catalogService(), store });
  const all = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL },
  });
  const unknown = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { view: 'routes-only' },
  });

  assert.equal(payments.selectedView, VIEW_PAYMENTS);
  assert.deepEqual(payments.rows.map((row) => row.id), ['transaction-1']);
  assert.equal(payments.visibleCount, 1);
  assert.equal(payments.totalCount, 1);
  assert.equal(payments.hiddenCount, 1);

  assert.equal(all.selectedView, VIEW_ALL);
  assert.deepEqual(all.rows.map((row) => row.id), ['transaction-1', 'route-1']);
  assert.equal(all.visibleCount, 2);
  assert.equal(all.totalCount, 2);
  assert.equal(all.hiddenCount, 0);

  assert.equal(unknown.selectedView, VIEW_PAYMENTS);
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
  const model = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { view: VIEW_ALL, gateway: LEGACY_FILTER, currency: 'GBP', account: 'account-gbp' },
  });

  assert.deepEqual(model.rows.map((row) => row.id), ['legacy-transaction']);
  assert.equal(model.visibleCount, 1);
  assert.equal(model.totalCount, 3);
  assert.equal(model.hiddenCount, 0);
});

test('the count says "of N" only when a filter hides rows, and uses entry or entries', async () => {
  const store = storeWith([
    transaction(),
    transaction({
      id: 'legacy-transaction',
      gatewayMerchantId: undefined,
      braintreeId: 'txn-legacy',
    }),
  ]);
  const filtered = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { gateway: LEGACY_FILTER },
  });
  assert.equal(filtered.filtersHideRows, true);
  const filteredHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), filtered);
  assert.match(businessText(filteredHtml), /Showing 1 of 2 entries/);

  const single = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([transaction()]),
  });
  assert.equal(single.filtersHideRows, false);
  assert.equal(single.entryNoun, 'entry');
  const singleHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), single);
  assert.match(businessText(singleHtml), /Showing 1 entry\b/);
  assert.doesNotMatch(businessText(singleHtml), /Showing \d+ of \d+/);
});

test('the filter form keeps Currency and Merchant account, with no Show or Gateway select', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([transaction()]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);

  assert.match(html, /<span>Currency<\/span>\s*<select name="currency">/);
  assert.match(html, /<span>Merchant account<\/span>\s*<select name="account">/);
  assert.match(html, /<button class="secondary-button" type="submit">Apply filters<\/button>/);
  assert.doesNotMatch(html, /<select name="view">|<select name="gateway">/);
});

test('the empty state links to Run a payment, with no hidden-route note or Show all link', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([routeDecision()]),
  });
  assert.equal(model.hasRows, false);

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<strong>No payments yet<\/strong>/);
  assert.match(html, /<a class="primary-link" href="\/demo\/payments">Run a payment<\/a>/);
  assert.match(html, /<p>Run a payment to see it here\.<\/p>/);
  assert.doesNotMatch(html, /No events match these filters/);
  assert.doesNotMatch(html, /Show all events|route decision hidden/);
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
  const model = buildActivityViewModel({
    service: catalogService(),
    store,
    query: { currency: 'CAD' },
  });
  assert.equal(model.hasRows, false);
  assert.equal(model.hiddenRoutesOnly, false);
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<strong>No events match these filters<\/strong>/);
  assert.doesNotMatch(html, /No payments yet/);
});

test('the Activity lead names Reports as the place for storefront sales, with no separate Open reports link', async () => {
  const model = buildActivityViewModel({ service: catalogService(), store: storeWith([]) });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.doesNotMatch(html, /Open reports/);
  assert.match(
    html,
    /<p class="page-lead">Payments run from this console, with proof of where each went\. Storefront sales show in <a href="\/demo\/reports">Reports<\/a>\.<\/p>/
  );
});

test('an empty store hides the filters and count, and a filter that hides everything keeps them', async () => {
  const empty = buildActivityViewModel({ service: catalogService(), store: storeWith([]) });
  const emptyHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), empty);
  assert.match(emptyHtml, /<strong>No payments yet<\/strong>/);
  assert.match(emptyHtml, /Payments you run from this console appear here\./);
  assert.match(emptyHtml, /<a class="primary-link" href="\/demo\/payments">Run a payment<\/a>/);
  assert.doesNotMatch(emptyHtml, /class="log-filters"/);
  assert.doesNotMatch(emptyHtml, /Showing 0 entries/);
  assert.doesNotMatch(emptyHtml, /No events match these filters/);

  // Only a route decision is recorded, and the default view hides it.
  const filteredOut = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([routeDecision()]),
  });
  assert.equal(filteredOut.hasRows, false);
  assert.equal(filteredOut.nothingRecorded, false);
  const filteredHtml = await template.render(path.join(ROOT, 'views', 'activity.hbs'), filteredOut);
  assert.match(filteredHtml, /<strong>No payments yet<\/strong>/);
  assert.match(filteredHtml, /class="log-filters"/);
  assert.doesNotMatch(filteredHtml, /No activity yet/);
});
