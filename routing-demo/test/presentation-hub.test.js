'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');

const {
  ALSO_AVAILABLE,
  SHOWN_PRODUCTS,
  STOREFRONT_BASKET_PATH,
  STOREFRONT_DEVICE_PATH,
  STORY_STOPS,
} = require('../presentation/story');
const { buildHubViewModel } = require('../presentation/hub');
const { createDemoRouter, buildDemoViewModel } = require('../routes/demo');
const { createRoutingDemoApp } = require('..');

const ROOT = path.join(__dirname, '..');

function account(id, currency, paymentTypes, options = {}) {
  return {
    key: id,
    merchantAccountId: id,
    label: options.label || `${currency} ${id}`,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: options.paymentMethods || ['card'],
    threeDSecurePolicy: options.threeDSecurePolicy || 'optional',
    paymentTypeSources: Object.fromEntries(paymentTypes.map((type) => [type, 'policy'])),
    routingReasons: Object.fromEntries(paymentTypes.map((type) => [type, 'fixture'])),
    environment: 'sandbox',
    status: 'active',
    isDefault: options.isDefault === true,
    roleSource: 'policy',
    assignmentState: 'assigned',
    purpose: 'Fixture account.',
  };
}

function catalogService(accounts, plans = []) {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'fixture-gateway',
    discoveredAt: '2026-12-01T10:00:00.000Z',
    error: null,
    warnings: [],
    policyStatus: 'applied',
    accounts,
    planDiscovery: { status: 'ok', discoveredAt: null, error: null },
    plans,
  };
  return {
    getState: () => structuredClone(state),
    getPublicMerchantAccounts: () => structuredClone(accounts),
    getMerchantAccounts: () => structuredClone(accounts),
    refresh: async () => structuredClone(state),
  };
}

const HEALTHY = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], { isDefault: true, threeDSecurePolicy: 'required' }),
  account('gbp-billing', 'GBP', ['recurring']),
  account('eur-sales', 'EUR', ['one_time', 'recurring'], { threeDSecurePolicy: 'optional' }),
]);

// Every kind of preset the stops can point at: a bank-check route, a
// Braintree Subscription plan, and a dispute preset.
const FULL = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], {
    isDefault: true,
    threeDSecurePolicy: 'required',
    paymentMethods: ['card', 'paypal'],
  }),
  account('gbp-billing', 'GBP', ['recurring']),
  account('eur-sales', 'EUR', ['one_time', 'recurring'], { threeDSecurePolicy: 'optional' }),
], [{ id: 'gbp-monthly', name: 'GBP monthly', currency: 'GBP' }]);

// Every one-time route requires a bank check: no dispute preset exists.
const BANK_CHECK_ONLY = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], { isDefault: true, threeDSecurePolicy: 'required' }),
]);

function hubFor(service) {
  const model = buildDemoViewModel(service);
  return buildHubViewModel({
    scenarios: model.scenarios,
    catalogAvailable: model.catalogAvailable,
    discoveryError: model.discoveryError,
  });
}

function stopById(hub, id) {
  const stop = hub.stops.find((candidate) => candidate.id === id);
  assert.ok(stop, `${id} is on the hub`);
  return stop;
}

function presetOf(model, link) {
  const id = new URL(link.href, 'http://x').searchParams.get('preset');
  assert.ok(id, `${link.href} names a preset`);
  const scenario = model.scenarios.find((candidate) => candidate.id === id);
  assert.ok(scenario, `${id} is a discovered preset`);
  return scenario;
}

function routeHandler(router, method, routePath) {
  const layer = router.stack.find(
    (candidate) => candidate.route?.path === routePath && candidate.route.methods[method]
  );
  assert.ok(layer, `${method.toUpperCase()} ${routePath} is registered`);
  return layer.route.stack[0].handle;
}

function invoke(handler, request = {}) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(value) {
        this.statusCode = value;
        return this;
      },
      render(view, model) {
        resolve({ status: this.statusCode, view, model: structuredClone(model) });
      },
      redirect(status, location) {
        resolve({ status, location });
      },
    };
    Promise.resolve(handler(request, response)).catch(reject);
  });
}

test('every also-available entry explains why it is not shown', () => {
  assert.equal(ALSO_AVAILABLE.length, 5);
  for (const entry of ALSO_AVAILABLE) {
    assert.ok(entry.name && entry.availability, entry.id);
    assert.ok(entry.reason.length > 40, `${entry.id} has a real reason`);
  }
});

test('the also-available list is UK-trimmed: US-only methods are in the docs, not on the hub', () => {
  const names = ALSO_AVAILABLE.map((entry) => entry.id);
  assert.deepEqual(names, [
    'klarna-pay-now',
    'local-payment-methods',
    'sepa-direct-debit',
    'fastlane',
    'level-2-3-data',
  ]);
  for (const entry of ALSO_AVAILABLE) {
    assert.doesNotMatch(entry.name + entry.availability, /Venmo|ACH|Account Updater|Trustly|Drop-in/i, entry.id);
  }
  const klarna = ALSO_AVAILABLE.find((entry) => entry.id === 'klarna-pay-now');
  assert.equal(klarna.availability, 'Unverified for this account');
  assert.match(klarna.reason, /Control Panel/);
  const local = ALSO_AVAILABLE.find((entry) => entry.id === 'local-payment-methods');
  assert.equal(local.availability, 'Euro account needed');
});

test('the five stops follow the presenter path, and each has an outcome and one destination', () => {
  assert.deepEqual(
    STORY_STOPS.map((stop) => stop.id),
    ['find-a-phone', 'shopper-pays', 'routed-and-proven', 'operate-and-dispute', 'the-numbers']
  );
  for (const stop of STORY_STOPS) {
    assert.ok(stop.title && stop.outcome, `${stop.id} has a title and an outcome`);
    assert.ok(stop.destination.label, `${stop.id} has a button label`);
    assert.doesNotMatch(stop.outcome, /:/, `${stop.id} has no colon`);
    assert.doesNotMatch(stop.outcome, /_|\{|\}|[A-Z]{2,}_/, `${stop.id} has no raw codes`);
  }
  assert.equal(STORY_STOPS[0].destination.href, STOREFRONT_DEVICE_PATH);
  assert.equal(STORY_STOPS[1].destination.href, STOREFRONT_BASKET_PATH);
  assert.equal(STORY_STOPS[4].destination.href, '/demo/reports?window=7d');
  assert.equal(
    STORY_STOPS[1].outcome,
    'Card with a bank check, or PayPal with Pay Later. A returning PayPal buyer sees their saved account.'
  );
  assert.doesNotMatch(STORY_STOPS.map((stop) => stop.outcome).join(' '), /What's happening|Pay Later (now|today|instantly|for free)|interest-free|6 months|trust and security/i);
});

test('the shown-products list is frozen, unique, and contains the key products', () => {
  assert.ok(Object.isFrozen(SHOWN_PRODUCTS));
  assert.equal(SHOWN_PRODUCTS.length, 18);
  assert.equal(new Set(SHOWN_PRODUCTS).size, SHOWN_PRODUCTS.length, 'no product is listed twice');
  for (const name of ['Hosted Fields', '3D Secure 2', 'Apple Pay', 'PayPal Checkout', 'Pay Later messaging', 'Customer vault', 'Sale', 'Webhooks']) {
    assert.ok(SHOWN_PRODUCTS.includes(name), `${name} is shown`);
  }
  for (const name of SHOWN_PRODUCTS) {
    assert.doesNotMatch(name, /^(Settle|Processor declines|Gateway rejections|Unsupported currency|Smart routing|Server-side routing|Merchant-managed billing)$/);
  }
  assert.doesNotMatch(SHOWN_PRODUCTS.join(' '), /Venmo|Trustly|Drop-in|Klarna/);
});

test('the lead stops resolve to the lead presets, the basket, and the disputes fallback', () => {
  const model = buildDemoViewModel(FULL);
  const hub = hubFor(FULL);
  const stop = (id) => hub.stops.find((candidate) => candidate.id === id);

  assert.equal(stop('find-a-phone').link.leavesConsole, true);
  assert.equal(stop('shopper-pays').link.href, '/cart');
  assert.equal(stop('shopper-pays').link.label, 'Open the basket');

  const routed = stop('routed-and-proven');
  assert.equal(routed.link.label, 'Run a payment');
  assert.equal(presetOf(model, routed.link).role, 'purchase');
  assert.equal(routed.secondaryLink.label, 'Try a bank decline');
  assert.equal(presetOf(model, routed.secondaryLink).expectedOutcome, 'processor_declined');

  const operate = stop('operate-and-dispute');
  assert.equal(operate.link.label, 'Authorise now, capture later');
  assert.equal(presetOf(model, operate.link).transactionMode, 'authorize_only');
  assert.equal(operate.secondaryLink.label, 'Run a chargeback dispute');
  assert.equal(presetOf(model, operate.secondaryLink).disputeScenario, true);

  assert.equal(stop('the-numbers').link.href, '/demo/reports?window=7d');
});

test('with no dispute preset, operate-and-dispute offers Open disputes under its own label', () => {
  const hub = hubFor(BANK_CHECK_ONLY);
  const operate = hub.stops.find((stop) => stop.id === 'operate-and-dispute');
  assert.equal(operate.secondaryLink.href, '/demo/disputes');
  assert.equal(operate.secondaryLink.label, 'Open disputes');
  assert.doesNotMatch(operate.secondaryLink.href, /preset=/);
});

test('an optional link with no preset is left off, and the stop keeps its runner link', () => {
  const hub = buildHubViewModel({ scenarios: [], catalogAvailable: true });
  const routed = hub.stops.find((stop) => stop.id === 'routed-and-proven');
  assert.equal(routed.secondaryLink, null, 'no decline preset means no optional link');
  assert.equal(routed.link.href, '/demo/payments');
  assert.equal(routed.unavailable, '');
  assert.equal(hub.stops.length, 5);
});

test('with discovery down, stops still link to the runner and name no route as missing', () => {
  const hub = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  const routed = hub.stops.find((stop) => stop.id === 'routed-and-proven');
  assert.equal(routed.link.href, '/demo/payments');
  assert.equal(routed.unavailable, '');
  assert.equal(hub.stops.find((stop) => stop.id === 'find-a-phone').link.href, STOREFRONT_DEVICE_PATH);
  assert.equal(hub.stops.length, 5);
  assert.equal(hub.discoveryError, 'Down.');
});

test('console stops deep-link to a discovered preset and fall back to the runner otherwise', () => {
  const model = buildDemoViewModel(HEALTHY);
  const hub = buildHubViewModel({
    scenarios: model.scenarios,
    catalogAvailable: true,
  });
  const consoleLinks = hub.stops
    .flatMap((stop) => [stop.link, stop.secondaryLink])
    .filter((link) => link?.href.startsWith('/demo/payments'));
  assert.ok(consoleLinks.length >= 2);
  for (const link of consoleLinks) {
    const id = new URL(link.href, 'http://x').searchParams.get('preset');
    if (id) assert.ok(model.scenarios.some((scenario) => scenario.id === id), link.href);
  }
  assert.ok(consoleLinks.some((link) => link.href.includes('?preset=')), 'some stops find a preset');

  const unavailable = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  assert.equal(unavailable.catalogAvailable, false);
  assert.equal(unavailable.stops.filter((stop) => stop.link?.href.includes('?preset=')).length, 0);
  assert.equal(stopById(unavailable, 'routed-and-proven').link.href, '/demo/payments');
  assert.equal(unavailable.discoveryError, 'Down.');
});

test('the operate stop links to the capture preset when one exists', () => {
  const model = buildDemoViewModel(HEALTHY);
  const stop = stopById(hubFor(HEALTHY), 'operate-and-dispute');
  assert.equal(stop.link.label, 'Authorise now, capture later');
  assert.equal(presetOf(model, stop.link).transactionMode, 'authorize_only');
});

test('while discovery is unavailable, the stops say so and never claim a route is missing', () => {
  const hub = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  for (const stop of hub.stops) {
    assert.doesNotMatch(stop.unavailable, /No .* route in this Sandbox/, stop.id);
  }
});

test('only stop 1 has the primary button, and the view model marks it', () => {
  const hub = hubFor(FULL);
  assert.deepEqual(hub.stops.map((stop) => stop.primary), [true, false, false, false, false]);
});

test('the storefront is visited at stops 1 and 2, and both pages exist in the storefront', () => {
  const devices = require('../../data/devices');
  const storefrontLinks = STORY_STOPS
    .flatMap((stop) => [stop.destination, stop.secondary])
    .filter((action) => action && action.kind === 'storefront');
  assert.deepEqual(storefrontLinks.map((action) => action.href), [STOREFRONT_DEVICE_PATH, STOREFRONT_BASKET_PATH]);
  const deviceMatch = STOREFRONT_DEVICE_PATH.match(/^\/devices\/([a-z0-9-]+)$/);
  assert.ok(deviceMatch, 'the device path has the expected shape');
  assert.ok(
    devices.some((device) => device.id === deviceMatch[1]),
    `${STOREFRONT_DEVICE_PATH} must name a device in the storefront catalogue`
  );
});

test('the hub keeps the storefront billing models out of the main path', () => {
  const hrefs = STORY_STOPS
    .flatMap((stop) => [stop.destination, stop.secondary])
    .filter(Boolean)
    .map((action) => action.href)
    .filter(Boolean);
  assert.equal(hrefs.some((href) => href.startsWith('/basic')), false);
});

test('GET /demo renders the hub with five stops and the shown products', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const hub = await invoke(routeHandler(router, 'get', '/'), { query: {} });
  assert.equal(hub.status, 200);
  assert.equal(hub.view, 'start');
  assert.equal(hub.model.title, 'Start here');
  assert.equal(hub.model.stops.length, 5);
  assert.equal(hub.model.stops[0].link.href, STOREFRONT_DEVICE_PATH);
  assert.equal(hub.model.coverage.shown.length, 18);
  assert.ok(hub.model.coverage.shown.includes('Apple Pay'));
  for (const removed of ['steps', 'close', 'doors', 'accountCount', 'currencyCount', 'runnerPath']) {
    assert.equal(hub.model[removed], undefined, `${removed} is no longer in the hub model`);
  }
  assert.equal(hub.model.coverage.alsoAvailable, undefined, 'also available moved to the presenter notes');
});

test('GET /demo?preset= redirects with 302 to the runner, and the runner preselects only valid presets', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const redirect = await invoke(routeHandler(router, 'get', '/'), { query: { preset: 'eur-sales-one-time' } });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.location, '/demo/payments?preset=eur-sales-one-time');

  const runner = routeHandler(router, 'get', '/payments');
  const valid = await invoke(runner, { query: { preset: 'eur-dispute' } });
  assert.equal(valid.view, 'demo');
  assert.equal(valid.model.preselectedScenarioId, 'eur-dispute');
  assert.equal(valid.model.activeScenarioId, 'eur-dispute');
  assert.equal(valid.model.initialCurrency, 'EUR');

  const unknown = await invoke(runner, { query: { preset: 'not-a-preset' } });
  assert.equal(unknown.model.preselectedScenarioId, null);
  assert.equal(unknown.model.activeScenarioId, unknown.model.scenarios[0].id);
});

test('the runner marks the preselected preset for the browser and keeps the Sandbox-only copy', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const runner = await invoke(routeHandler(router, 'get', '/payments'), { query: { preset: 'eur-dispute' } });
  const selected = runner.model.scenarios.filter((scenario) => scenario.isActive);
  assert.deepEqual(selected.map((scenario) => scenario.id), ['eur-dispute']);
  assert.ok(runner.model.scenarios.find((scenario) => scenario.id === 'eur-dispute').isPreselected);
});

test('discovery failure still gives the hub a notice and working links', async () => {
  const failed = {
    getState: () => ({ status: 'failed', error: { message: 'Sandbox is unreachable.' }, accounts: [] }),
    getPublicMerchantAccounts: () => { throw new Error('unavailable'); },
    getMerchantAccounts: () => { throw new Error('unavailable'); },
  };
  const router = createDemoRouter({ getCatalogService: () => failed });
  const hub = await invoke(routeHandler(router, 'get', '/'), { query: {} });
  assert.equal(hub.model.catalogAvailable, false);
  assert.match(hub.model.discoveryError, /Sandbox is unreachable/);
  assert.equal(hub.model.stops[0].link.href, STOREFRONT_DEVICE_PATH);
});

test('the Start here view has the H1, the promise, the notice, five stops and the chips', () => {
  const source = fs.readFileSync(path.join(ROOT, 'views', 'start.hbs'), 'utf8');
  assert.match(source, /\{\{> console\/header current="start"/);
  assert.match(source, /<h1 id="page-title">Start here<\/h1>/);
  assert.match(source, /<p class="page-lead start-promise">\{\{valueProposition\}\}<\/p>/);
  assert.match(source, /class="notice notice--warning" role="status"/);
  assert.match(source, /href="\/demo\/preflight"/);
  assert.match(source, /class="product-chips"/);
  assert.match(source, /Shown in this demo/);
  assert.match(source, /Five stops, in order/);
  assert.match(source, /class="\{\{#if primary\}\}primary-button\{\{else\}\}secondary-link\{\{\/if\}\} stop-button"/);
  assert.doesNotMatch(source, /beat-|start-walkthrough|start-questions|coverage-also|story-close|Full walkthrough|Questions|page-actions|doors|start-notice/);
});

function sentinelRouter(label) {
  const router = express.Router();
  router.get('/', (req, res) => res.type('text/plain').send(label));
  return router;
}

test('the console hub mounts with its real view engine and answers the redirect over HTTP', async (t) => {
  const demo = createDemoRouter({ getCatalogService: () => HEALTHY });
  const app = express().use(createRoutingDemoApp({
    routers: {
      demo,
      demoLog: sentinelRouter('log'),
      demoDisputes: sentinelRouter('disputes'),
      demoPreflight: sentinelRouter('preflight'),
      demoRoutes: sentinelRouter('routes'),
      demoOperations: sentinelRouter('ops'),
      demoRecurringApi: sentinelRouter('recurring'),
      demoApi: sentinelRouter('api'),
    },
    catalogService: HEALTHY,
    store: { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 },
  }));
  const server = await new Promise((resolve) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const hub = await fetch(`${base}/demo`, { redirect: 'manual' });
  assert.equal(hub.status, 200);
  const html = await hub.text();
  assert.match(html, /<h1 id="page-title">Start here<\/h1>/);
  assert.match(html, /<p class="page-lead start-promise">Every payment routed to the right merchant account, with proof\.<\/p>/);
  assert.match(html, /class="routing-demo"/);
  assert.equal((html.match(/class="stop-card"/g) || []).length, 5, 'five numbered stops');
  assert.equal((html.match(/class="stop-list"[\s\S]*?<\/ol>/)[0].match(/class="primary-button/g) || []).length, 1, 'exactly one primary button in the stops');
  assert.match(html, /<a class="primary-button stop-button" href="\/devices\/iphone-16-pro">Open a phone in the storefront<span class="visually-hidden"> \(leaves the console\)<\/span><\/a>/);
  assert.ok((html.match(/<li>/g) || []).length >= 9, 'at least nine shown-product chips');
  assert.ok(html.indexOf('class="stop-list"') < html.indexOf('class="start-shown"'), 'the stops come before the chips');
  assert.doesNotMatch(html, /class="beat-card"|start-questions|coverage-also|Full walkthrough/);
  assert.doesNotMatch(html, /class="page-actions"/);
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/, 'the console serves an inline favicon');
  assert.doesNotMatch(html, /Nine steps|\/basic\?type=subscription/);

  const redirect = await fetch(`${base}/demo?preset=eur-one-time`, { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/demo/payments?preset=eur-one-time');

  const favicon = await fetch(`${base}/favicon.ico`, { redirect: 'manual' });
  assert.notEqual(favicon.status, 200, 'the browser does not need to request /favicon.ico');
});

test('the Level 2 and 3 reason says the data is optional and that this demo does not send it', () => {
  const entry = ALSO_AVAILABLE.find((item) => item.id === 'level-2-3-data');
  assert.ok(entry, 'Level 2 and 3 is listed');
  assert.doesNotMatch(entry.reason, /must be sent/, 'the data is optional, not required on every sale');
  assert.match(entry.reason, /can lower card costs/);
  assert.match(entry.reason, /Braintree support confirms eligibility/);
  assert.match(entry.reason, /This demo does not send it\./);
});
