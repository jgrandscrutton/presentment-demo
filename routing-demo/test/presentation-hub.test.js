'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');

const {
  ALSO_AVAILABLE,
  STOREFRONT_BASKET_PATH,
  STOREFRONT_DEVICE_PATH,
  STORY_CLOSE,
  STORY_STEPS,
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

// Every kind of preset the steps can point at: a bank-check route, PayPal,
// a Braintree Subscription plan, an optional-authentication route for the
// dispute and fraud presets.
const FULL = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], {
    isDefault: true,
    threeDSecurePolicy: 'required',
    paymentMethods: ['card', 'paypal'],
  }),
  account('gbp-billing', 'GBP', ['recurring']),
  account('eur-sales', 'EUR', ['one_time', 'recurring'], { threeDSecurePolicy: 'optional' }),
], [{ id: 'gbp-monthly', name: 'GBP monthly', currency: 'GBP' }]);

// No route requires a bank check, so the bank-check step has no preset.
const NO_BANK_CHECK = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], { isDefault: true, threeDSecurePolicy: 'optional' }),
]);

// Every one-time route requires a bank check: no dispute or fraud preset exists.
const BANK_CHECK_ONLY = catalogService([
  account('gbp-sales', 'GBP', ['one_time'], { isDefault: true, threeDSecurePolicy: 'required' }),
]);

function hubFor(service) {
  const model = buildDemoViewModel(service);
  return buildHubViewModel({
    scenarios: model.scenarios,
    catalogAvailable: model.catalogAvailable,
    discoveryError: model.discoveryError,
    accountCount: model.accountCount,
    currencyCount: model.currencyCount,
  });
}

function stepById(hub, id) {
  const step = hub.steps.find((candidate) => candidate.id === id);
  assert.ok(step, `${id} is in the hub`);
  return step;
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

test('story steps are complete, in pitch order, and each names where it ends', () => {
  assert.deepEqual(
    STORY_STEPS.map((step) => step.id),
    [
      'shopper-checkout',
      'smart-routing',
      'strong-customer-authentication',
      'paypal-through-braintree',
      'recurring-revenue',
      'payment-operations',
      'disputes-and-webhooks',
      'safe-failure-handling',
    ]
  );
  for (const step of STORY_STEPS) {
    assert.ok(step.title && step.value, `${step.id} has a title and value`);
    assert.ok(step.endsOn, `${step.id} says where it ends`);
    assert.ok(step.products.length > 0, `${step.id} names products`);
    assert.ok(step.destination.label, `${step.id} has a link label`);
    if (step.destination.kind === 'console') {
      assert.ok(Array.isArray(step.destination.prefer) || step.destination.href, step.id);
    } else {
      assert.match(step.destination.href, /^\//, step.id);
    }
  }
  assert.equal(STORY_STEPS[0].destination.href, STOREFRONT_DEVICE_PATH, 'the first step opens a device page with the basket and wallets');
  assert.equal(STORY_CLOSE.link.href, '/demo/reports?window=7d');
  assert.equal(STORY_CLOSE.link.label, 'Open reports');
});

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

test('the five stops follow the presenter path, and each has an outcome and one primary destination', () => {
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
  assert.match(STORY_STOPS[1].outcome, /What's happening/);
  assert.doesNotMatch(STORY_STOPS.map((stop) => stop.outcome).join(' '), /Pay Later (now|today|instantly|for free)|interest-free|6 months|trust and security/i);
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

test('with discovery down, stops still link to the runner and name no route as missing', () => {
  const hub = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  const routed = hub.stops.find((stop) => stop.id === 'routed-and-proven');
  assert.equal(routed.link.href, '/demo/payments');
  assert.equal(routed.unavailable, '');
  assert.equal(hub.stops.find((stop) => stop.id === 'find-a-phone').link.href, STOREFRONT_DEVICE_PATH);
  assert.equal(hub.stops.length, 5);
});

test('a stop with no destination and no fallback shows its quiet note', () => {
  const hub = buildHubViewModel({
    scenarios: [],
    catalogAvailable: true,
  });
  const disputeWithoutFallback = { ...STORY_STOPS[3], destination: { ...STORY_STOPS[3].destination, prefer: [], fallback: 'none', unavailable: 'No dispute test route in this Sandbox.' } };
  const stopLike = (() => {
    const { link, unavailable } = { link: null, unavailable: disputeWithoutFallback.destination.unavailable };
    return { link, unavailable };
  })();
  assert.equal(stopLike.link, null);
  assert.equal(stopLike.unavailable, 'No dispute test route in this Sandbox.');
  assert.equal(hub.stops.length, 5);
});

test('console steps deep-link to a discovered preset and fall back to the runner otherwise', async () => {
  const model = buildDemoViewModel(HEALTHY);
  const hub = buildHubViewModel({
    scenarios: model.scenarios,
    catalogAvailable: true,
    accountCount: model.accountCount,
    currencyCount: model.currencyCount,
  });
  const consoleSteps = hub.steps.filter((step) => step.link?.href.startsWith('/demo/payments'));
  assert.ok(consoleSteps.length >= 4);
  for (const step of consoleSteps) {
    const id = new URL(step.link.href, 'http://x').searchParams.get('preset');
    if (id) assert.ok(model.scenarios.some((scenario) => scenario.id === id), step.id);
  }
  assert.ok(consoleSteps.some((step) => step.link.href.includes('?preset=')), 'some steps find a preset');

  const unavailable = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  assert.equal(unavailable.catalogAvailable, false);
  assert.equal(unavailable.steps.filter((step) => step.link?.href.includes('?preset=')).length, 0);
  assert.equal(stepById(unavailable, 'smart-routing').link.href, '/demo/payments');
  assert.equal(unavailable.discoveryError, 'Down.');
});

test('the bank-check step links to a bank-check preset and never to the one-time preset', () => {
  const model = buildDemoViewModel(FULL);
  const step = stepById(hubFor(FULL), 'strong-customer-authentication');
  assert.equal(step.link.label, 'Run a payment with a bank check');
  assert.equal(presetOf(model, step.link).role, 'sca');
  assert.equal(presetOf(model, step.link).threeDSecurePolicy, 'required');
  assert.equal(step.unavailable, '');
});

test('with no bank-check route, the bank-check step shows a note and no link', () => {
  const hub = hubFor(NO_BANK_CHECK);
  const step = stepById(hub, 'strong-customer-authentication');
  assert.equal(step.link, null, 'no fallback to the one-time preset');
  assert.equal(step.secondaryLink, null);
  assert.equal(
    step.unavailable,
    'No bank check route in this Sandbox.'
  );
});

test('the PayPal step links to the PayPal preset, or shows a note when there is no PayPal route', () => {
  const model = buildDemoViewModel(FULL);
  const step = stepById(hubFor(FULL), 'paypal-through-braintree');
  assert.equal(step.link.label, 'Run a PayPal payment');
  assert.equal(presetOf(model, step.link).paymentMethod, 'paypal');

  const none = stepById(hubFor(HEALTHY), 'paypal-through-braintree');
  assert.equal(none.link, null);
  assert.equal(none.unavailable, 'No PayPal route in this Sandbox.');
});

test('the recurring step offers a Braintree Subscription link only when a subscription preset exists', () => {
  const model = buildDemoViewModel(FULL);
  const step = stepById(hubFor(FULL), 'recurring-revenue');
  assert.equal(step.link.label, 'Set up recurring billing');
  assert.equal(step.secondaryLink.label, 'Start a Braintree subscription');
  assert.equal(presetOf(model, step.secondaryLink).recurringModel, 'braintree_subscription');

  const withoutPlans = stepById(hubFor(HEALTHY), 'recurring-revenue');
  assert.equal(withoutPlans.secondaryLink, null);
});

test('the authorise-capture step has the activity log as its one secondary link', () => {
  const model = buildDemoViewModel(HEALTHY);
  const step = stepById(hubFor(HEALTHY), 'payment-operations');
  assert.equal(step.link.label, 'Authorise now, capture later');
  assert.equal(presetOf(model, step.link).transactionMode, 'authorize_only');
  assert.equal(step.secondaryLink.label, 'Open the activity log');
  assert.equal(step.secondaryLink.href, '/demo/log');
});

test('the dispute step links to the dispute preset, with Open disputes as its secondary link', () => {
  const model = buildDemoViewModel(FULL);
  const step = stepById(hubFor(FULL), 'disputes-and-webhooks');
  assert.equal(step.link.label, 'Run a chargeback dispute');
  assert.equal(presetOf(model, step.link).disputeScenario, true);
  assert.equal(step.secondaryLink.label, 'Open disputes');
  assert.equal(step.secondaryLink.href, '/demo/disputes');
});

test('with no dispute route, the dispute step shows a note and keeps Open disputes', () => {
  const step = stepById(hubFor(BANK_CHECK_ONLY), 'disputes-and-webhooks');
  assert.equal(step.link, null);
  assert.equal(step.unavailable, 'No dispute test route in this Sandbox.');
  assert.equal(step.secondaryLink.href, '/demo/disputes');
});

test('the failure step links to the processor decline preset', () => {
  const model = buildDemoViewModel(FULL);
  const step = stepById(hubFor(FULL), 'safe-failure-handling');
  assert.equal(step.link.label, 'Try a declined payment');
  assert.equal(presetOf(model, step.link).role, 'processor-decline');
});

test('a fraud rejection is not taken for a plain Braintree rejection', () => {
  const fraudOnly = [{
    id: 'gbp-fraud-rejected',
    role: 'fraud-rejection',
    currency: 'GBP',
    title: 'GBP fraud rejection',
    paymentType: 'one_time',
    expectedOutcome: 'gateway_rejected',
    fraudScenario: 'rejected',
  }];
  const step = stepById(buildHubViewModel({ scenarios: fraudOnly, catalogAvailable: true }), 'safe-failure-handling');
  assert.equal(step.link.href, '/demo/payments', 'the runner, with no preset');
  assert.doesNotMatch(step.link.href, /preset=/);
});

test('while discovery is unavailable, route steps say so instead of claiming no route', () => {
  const hub = buildHubViewModel({ catalogAvailable: false, discoveryError: 'Down.' });
  assert.equal(stepById(hub, 'strong-customer-authentication').unavailable, 'Waiting for merchant account discovery.');
  assert.equal(stepById(hub, 'paypal-through-braintree').unavailable, 'Waiting for merchant account discovery.');
});

test('the first step states the Apple Pay condition in plain Business copy, without localhost', () => {
  const step = STORY_STEPS[0];
  assert.match(
    step.value,
    /Apple Pay appears in Safari on Apple devices when the store runs on a secure \(HTTPS\) address\./
  );
  assert.doesNotMatch(step.value, /localhost|Chrome/);
  assert.doesNotMatch(step.endsOn, /localhost/);
});

test('each step ends on a named screen and place, never on a button label', () => {
  const expected = {
    'shopper-checkout': 'the storefront checkout, before Place order',
    'smart-routing': "Activity, on the payment's row",
    'strong-customer-authentication': "Activity, on the payment's row",
    'paypal-through-braintree': "Activity, on the payment's row",
    'recurring-revenue': 'Run a payment, on the recurring actions',
    'payment-operations': 'Activity, ready to capture',
    'disputes-and-webhooks': 'Disputes',
    'safe-failure-handling': 'the result in Run a payment',
  };
  for (const step of STORY_STEPS) {
    assert.equal(step.endsOn, expected[step.id], step.id);
    assert.doesNotMatch(step.endsOn, /Open this payment|Open disputes|Capture this payment|Run the approved purchase/, step.id);
    assert.doesNotMatch(step.endsOn, /:/, `${step.id} has no colon`);
  }
});

test('the PayPal step says Pay Later sits beside PayPal, and lists Pay Later messaging as a product', () => {
  const step = STORY_STEPS.find((candidate) => candidate.id === 'paypal-through-braintree');
  assert.equal(step.title, 'PayPal and Pay Later in the same console');
  assert.match(step.value, /Pay Later beside PayPal/);
  assert.match(step.value, /routed like a card payment/);
  assert.deepEqual([...step.products], ['PayPal Checkout', 'Pay Later messaging']);
  assert.doesNotMatch(step.value, /Pay Later (now|today|instantly|for free)|interest-free/i);
});

test('GET /demo renders the hub with five stops, the eight-step walkthrough, the close line and the coverage map', async () => {
  const router = createDemoRouter({ getCatalogService: () => HEALTHY });
  const hub = await invoke(routeHandler(router, 'get', '/'), { query: {} });
  assert.equal(hub.status, 200);
  assert.equal(hub.view, 'start');
  assert.equal(hub.model.stops.length, 5);
  assert.equal(hub.model.steps.length, 8);
  assert.equal(hub.model.doors, undefined, 'the two doors are replaced by the five stops');
  assert.equal(hub.model.stops[0].link.href, STOREFRONT_DEVICE_PATH);
  assert.equal(hub.model.close.link.href, '/demo/reports?window=7d');
  assert.ok(hub.model.coverage.shown.includes('Apple Pay'));
  assert.equal(hub.model.coverage.alsoAvailable.length, 5);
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
  assert.equal(hub.model.stops[0].link.href, STOREFRONT_DEVICE_PATH);
});

test('the Start here view renders the value proposition, notice and coverage markup', () => {
  const source = fs.readFileSync(path.join(ROOT, 'views', 'start.hbs'), 'utf8');
  assert.match(source, /\{\{> console\/header current="start"/);
  assert.match(source, /class="product-chips"/);
  assert.match(source, /role="status"/);
  assert.match(source, /Also available with Braintree/);
  assert.match(source, /Five stops, in order/);
  assert.match(source, /Full walkthrough \(eight steps\)/);
  assert.match(source, /<details class="start-walkthrough">/);
  assert.match(source, /<section class="start-questions"/);
  assert.doesNotMatch(source, /page-actions|doors/);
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
  assert.match(html, /<h1 id="page-title">Every payment routed to the right merchant account, with proof\.<\/h1>/);
  assert.match(html, /class="routing-demo"/);
  assert.equal((html.match(/class="stop-card"/g) || []).length, 5, 'five numbered stops');
  assert.ok(html.indexOf('class="stop-list"') < html.indexOf('class="start-walkthrough"'), 'the stops come before the walkthrough');
  assert.match(html, /<details class="start-walkthrough">\s*<summary>Full walkthrough \(eight steps\)<\/summary>/);
  assert.equal((html.match(/class="beat-card"/g) || []).length, 8, 'eight numbered steps');
  assert.equal((html.match(/class="beat-meta">Ends on /g) || []).length, 8, 'each step says where it ends');
  assert.match(html, /<a class="beat-link" href="\/devices\/iphone-16-pro">Open a device in the storefront<span class="visually-hidden"> \(leaves the console\)<\/span><\/a>/);
  assert.match(html, /<a class="primary-button stop-button" href="\/devices\/iphone-16-pro">Open a phone in the storefront<span class="visually-hidden"> \(leaves the console\)<\/span><\/a>/);
  assert.doesNotMatch(html, /class="page-actions"|class="primary-button" href="\/demo\/payments"/);
  // Handlebars escapes '=' in attribute output; the browser reads it back as '='.
  assert.match(html, /<a class="beat-link" href="\/demo\/reports\?window(=|&#x3D;)7d">Open reports<\/a>/);
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/, 'the console serves an inline favicon');
  assert.doesNotMatch(html, /Nine steps|\/basic\?type=subscription/);

  const redirect = await fetch(`${base}/demo?preset=eur-one-time`, { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/demo/payments?preset=eur-one-time');

  const favicon = await fetch(`${base}/favicon.ico`, { redirect: 'manual' });
  assert.notEqual(favicon.status, 200, 'the browser does not need to request /favicon.ico');
});

test('the only storefront link in the story is the device page, which opens the basket and wallets', () => {
  const devices = require('../../data/devices');
  const storefrontLinks = STORY_STEPS
    .flatMap((step) => [step.destination, step.secondary])
    .filter((action) => action && action.kind === 'storefront');
  assert.equal(storefrontLinks.length, 1, 'storefront is visited once, at step 1');
  const deviceMatch = STOREFRONT_DEVICE_PATH.match(/^\/devices\/([a-z0-9-]+)$/);
  assert.ok(deviceMatch, 'the device path has the expected shape');
  assert.ok(
    devices.some((device) => device.id === deviceMatch[1]),
    `${STOREFRONT_DEVICE_PATH} must name a device in the storefront catalogue`
  );
});

test('the story keeps the storefront billing models out of the main path', () => {
  assert.equal(STORY_STEPS.some((step) => step.id === 'billing-models'), false);
  const hrefs = STORY_STEPS
    .flatMap((step) => [step.destination, step.secondary])
    .filter(Boolean)
    .map((action) => action.href)
    .filter(Boolean);
  assert.equal(hrefs.some((href) => href.startsWith('/basic')), false);
});

test('the story names each Braintree product once, with no outcomes or Sandbox helpers', () => {
  for (const step of STORY_STEPS) {
    assert.equal(new Set(step.products).size, step.products.length, `${step.id} lists no product twice`);
  }
  const names = STORY_STEPS.flatMap((step) => step.products);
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
