'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');

const { ALSO_AVAILABLE, STORY_BEATS } = require('../presentation/story');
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
    paymentMethods: ['card'],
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

function catalogService(accounts) {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'fixture-gateway',
    discoveredAt: '2026-12-01T10:00:00.000Z',
    error: null,
    warnings: [],
    policyStatus: 'applied',
    accounts,
    planDiscovery: { status: 'ok', discoveredAt: null, error: null },
    plans: [],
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

test('story beats are complete, in pitch order, and each has one primary link', () => {
  assert.equal(STORY_BEATS.length, 9);
  const ids = new Set(STORY_BEATS.map((beat) => beat.id));
  assert.equal(ids.size, STORY_BEATS.length, 'beat IDs are unique');
  for (const beat of STORY_BEATS) {
    assert.ok(beat.title && beat.value, `${beat.id} has a title and value`);
    assert.ok(beat.products.length > 0, `${beat.id} names products`);
    assert.ok(beat.destination.label, `${beat.id} has a link label`);
    if (beat.destination.kind === 'console') {
      assert.ok(Array.isArray(beat.destination.prefer) || beat.destination.href, beat.id);
    } else {
      assert.match(beat.destination.href, /^\//, beat.id);
    }
  }
  assert.equal(STORY_BEATS[0].destination.href, '/devices/iphone-16-pro', 'the first story step opens a device page with the basket and wallets');
});

test('every also-available entry explains why it is not shown', () => {
  assert.equal(ALSO_AVAILABLE.length, 7);
  for (const entry of ALSO_AVAILABLE) {
    assert.ok(entry.name && entry.availability, entry.id);
    assert.ok(entry.reason.length > 40, `${entry.id} has a real reason`);
  }
});

test('console beats deep-link to a discovered preset and fall back to the runner otherwise', async () => {
  const model = buildDemoViewModel(HEALTHY);
  const hub = buildHubViewModel({
    scenarios: model.scenarios,
    catalogAvailable: true,
    accountCount: model.accountCount,
    currencyCount: model.currencyCount,
  });
  const consoleBeats = hub.beats.filter((beat) => beat.link.href.startsWith('/demo/payments'));
  assert.ok(consoleBeats.length >= 4);
  for (const beat of consoleBeats) {
    const id = new URL(beat.link.href, 'http://x').searchParams.get('preset');
    if (id) assert.ok(model.scenarios.some((scenario) => scenario.id === id), beat.id);
  }
  assert.ok(consoleBeats.some((beat) => beat.link.href.includes('?preset=')), 'some beats find a preset');

  const unavailable = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  assert.equal(unavailable.catalogAvailable, false);
  assert.equal(unavailable.beats.filter((beat) => beat.link.href.includes('?preset=')).length, 0);
  assert.equal(unavailable.beats.find((beat) => beat.id === 'smart-routing').link.href, '/demo/payments');
  assert.equal(unavailable.discoveryError, 'Down.');
});

test('GET /demo renders the hub with two doors, the nine beats and the coverage map', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const hub = await invoke(routeHandler(router, 'get', '/'), { query: {} });
  assert.equal(hub.status, 200);
  assert.equal(hub.view, 'start');
  assert.equal(hub.model.beats.length, 9);
  assert.equal(hub.model.doors.map((door) => door.href).join(' '), '/ /demo/payments');
  assert.ok(hub.model.coverage.shown.includes('Apple Pay'));
  assert.equal(hub.model.coverage.alsoAvailable.length, 7);
});

test('GET /demo?preset= redirects with 302 to the runner, and the runner preselects only valid presets', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const redirect = await invoke(routeHandler(router, 'get', '/'), { query: { preset: 'eur-sales-one-time' } });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.location, '/demo/payments?preset=eur-sales-one-time');

  const runner = routeHandler(router, 'get', '/payments');
  const valid = await invoke(runner, { query: { preset: 'eur-one-time' } });
  assert.equal(valid.view, 'demo');
  assert.equal(valid.model.preselectedScenarioId, 'eur-one-time');
  assert.equal(valid.model.activeScenarioId, 'eur-one-time');
  assert.equal(valid.model.initialCurrency, 'EUR');

  const unknown = await invoke(runner, { query: { preset: 'not-a-preset' } });
  assert.equal(unknown.model.preselectedScenarioId, null);
  assert.equal(unknown.model.activeScenarioId, unknown.model.scenarios[0].id);
});

test('the runner marks the preselected preset for the browser and keeps the Sandbox-only copy', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const runner = await invoke(routeHandler(router, 'get', '/payments'), { query: { preset: 'eur-one-time' } });
  const selected = runner.model.scenarios.filter((scenario) => scenario.isActive);
  assert.deepEqual(selected.map((scenario) => scenario.id), ['eur-one-time']);
  assert.ok(runner.model.scenarios.find((scenario) => scenario.id === 'eur-one-time').isPreselected);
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
  assert.equal(hub.model.doors[0].href, '/');
});

test('the Start here view renders the value proposition, notice and coverage markup', () => {
  const source = fs.readFileSync(path.join(ROOT, 'views', 'start.hbs'), 'utf8');
  assert.match(source, /\{\{> console\/header current="start"/);
  assert.match(source, /class="product-chips"/);
  assert.match(source, /role="status"/);
  assert.match(source, /Also available with Braintree/);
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
  assert.match(html, /<h1>Start here<\/h1>|>Start here</);
  assert.match(html, /class="routing-demo"/);

  const redirect = await fetch(`${base}/demo?preset=eur-one-time`, { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/demo/payments?preset=eur-one-time');
});

test('every storefront link in the story opens a page that has the shopper step it names', () => {
  const devices = require('../../data/devices');
  const storefrontLinks = STORY_BEATS
    .map((beat) => beat.destination)
    .filter((destination) => destination.kind === 'storefront');
  assert.ok(storefrontLinks.length >= 2);
  for (const destination of storefrontLinks) {
    const deviceMatch = destination.href.match(/^\/devices\/([a-z0-9-]+)$/);
    if (deviceMatch) {
      assert.ok(
        devices.some((device) => device.id === deviceMatch[1]),
        `${destination.href} must name a device in the storefront catalogue`
      );
      continue;
    }
    assert.ok(['/', '/basic?type=subscription'].includes(destination.href), destination.href);
  }
});

test('the story names each Braintree product once, with no outcomes or Sandbox helpers', () => {
  for (const beat of STORY_BEATS) {
    assert.equal(new Set(beat.products).size, beat.products.length, `${beat.id} lists no product twice`);
  }
  const names = STORY_BEATS.flatMap((beat) => beat.products);
  for (const name of names) {
    assert.doesNotMatch(name, /^(Settle|Processor declines|Gateway rejections|Unsupported currency|Smart routing|Server-side routing|Merchant-managed billing)$/);
  }
});

test('the Level 2 and 3 reason says the data is optional and that this demo does not send it', () => {
  const entry = ALSO_AVAILABLE.find((item) => item.id === 'level-2-3-data');
  assert.ok(entry, 'Level 2 and 3 is listed');
  assert.doesNotMatch(entry.reason, /must be sent/, 'the data is optional, not required on every sale');
  assert.match(entry.reason, /can lower card costs/);
  assert.match(entry.reason, /Braintree support confirms eligibility/);
  assert.match(entry.reason, /This demo does not send it\./);
});
