'use strict';

// The routing rules page: the signed-out read-only map, the editor, and the page copy.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONSOLE_PAGES } = require('../pages');

const {
  account,
  catalogFixture,
  writerFixture,
  startRouter,
  clockFixture,
  businessText,
  authenticate,
  ROOT,
} = require('./support/routing-rules');
const {
  buildRouteMappingViewModel,
} = require('../presentation/route-mapping');
const {
  createRoutingRulesRouter,
} = require('../routes/routing-rules');

test('route mapping model exposes active same-currency choices and read-only facts', () => {
  const state = catalogFixture().getState();
  state.accounts[1].label = '<script>not markup</script>';
  const model = buildRouteMappingViewModel(state);

  assert.deepEqual(model.routeGroups.map((group) => group.currency), ['GBP', 'USD']);
  const usd = model.routeGroups.find((group) => group.currency === 'USD');
  assert.deepEqual(
    usd.routes[0].options.map((option) => option.merchantAccountId),
    ['usd-billing', 'usd-sales']
  );
  assert.equal(
    usd.routes[0].options.some((option) => option.merchantAccountId === 'gbp-default'),
    false
  );
  assert.equal(
    usd.routes[0].options.some((option) => option.merchantAccountId === 'usd-suspended'),
    false
  );
  assert.equal(usd.routes[0].options.find((option) => option.selected).merchantAccountId, 'usd-sales');
  assert.equal(model.accounts[1].label, '<script>not markup</script>');
});

test('with no presenter passcode, the routing map still shows but nothing can be changed', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: '',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const response = await fetch(`${baseUrl}/demo/routes`);
  const html = await response.text();

  // The map is read-only, so it is shown (200), but editing is switched off.
  assert.equal(response.status, 200);
  assert.match(html, /<table class="data-table route-table route-readonly">/);
  assert.match(html, /<td data-label="One-time payments">GBP gbp-default<\/td>/);
  assert.doesNotMatch(html, /<select/, 'no route can be changed without a passcode');
  assert.doesNotMatch(html, /Check and save routes/);
  // The rules themselves are working (the map shows), so the page says only editing is off.
  assert.match(html, /<p class="route-note route-editing-off">Editing is switched off: no presenter passcode is set for this demo\.<\/p>/);
  assert.doesNotMatch(html, /Routing rules are switched off/);
  assert.doesNotMatch(html, /notice--warning/, 'a working read-only map gets a quiet note, not a warning');
  assert.doesNotMatch(html, /DEMO_PRESENTER_PASSCODE/);
  assert.doesNotMatch(html, /name="passcode"/);
  assert.doesNotMatch(html, /Sign in with the presenter passcode/, 'switched-off routing gives no sign-in instructions');
  assert.doesNotMatch(html, /Open the readiness check/, 'switched-off routing has no readiness link: the check cannot fix it');
});

test('the sign-in button is named Unlock routing rules, and the page is titled Routing rules', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'presenter-secret-value',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const html = await (await fetch(`${baseUrl}/demo/routes`)).text();

  assert.match(html, /<button class="primary-button" type="submit">Unlock routing rules<\/button>/);
  assert.doesNotMatch(html, /Open routing rules/);
  assert.match(html, /<title>Routing rules/);
  assert.doesNotMatch(html, /Presenter routing rules/);
});

test('every demo navigation includes protected route mapping', () => {
  for (const filename of [
    'payments.hbs',
    'activity.hbs',
    'disputes.hbs',
    'readiness.hbs',
    'routing-rules.hbs',
  ]) {
    const contents = require('node:fs').readFileSync(
      path.join(ROOT, 'views', filename),
      'utf8'
    );
    assert.match(contents, /\{\{> console\/header /, filename);
  }
  // The routing rules link is a registry page that the shared header lists (page-registry.test.js renders it).
  assert.ok(CONSOLE_PAGES.some((page) => page.key === 'routes' && page.path === '/demo/routes'));
});

test('the restore area is reachable on the routing rules page and the page carries no raw error codes in business markup', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const html = await (await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } })).text();

  assert.match(html, /<section class="route-restore-section" id="restore"/);
  assert.match(html, /Restore starting routing/);
  const visible = businessText(html);
  assert.doesNotMatch(visible, /overlay|catalog|gateway default|DEMO_PRESENTER_PASSCODE/i);
  assert.doesNotMatch(visible, /\b[A-Z]{4,}_[A-Z_]+\b/);
});

test('the editor is one compact currency table, with eligible accounts open by default', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const html = await (await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } })).text();

  assert.match(html, /<table class="data-table route-table">/);
  assert.match(html, /<select id="route_USD_one_time" name="route_USD_one_time">/);
  assert.match(html, /<select id="route_USD_recurring" name="route_USD_recurring">/);
  assert.match(html, /<details class="route-accounts" open>\s*<summary>Eligible accounts<\/summary>/);
  assert.doesNotMatch(businessText(html), /Current:/);
  assert.doesNotMatch(businessText(html), /Saving does not create/);
});

test('routing rule labels match across the console: a rejected or ignored policy needs review, and no policy file means automatic routing', () => {
  const labelFor = (policyStatus) => buildRouteMappingViewModel({
    ...catalogFixture().getState(),
    policyStatus,
  }).policyStatusLabel;

  assert.equal(labelFor('applied'), 'Your routing rules are in use');
  assert.equal(labelFor('none'), 'Automatic routing only');
  assert.equal(labelFor('not_loaded'), 'Automatic routing only');
  assert.equal(labelFor('rejected'), 'Routing rules need review');
  assert.equal(labelFor('ignored'), 'Routing rules need review');
});

test('signed out, the routing page is a read-only map with a compact sign-in under it', async (t) => {
  const catalog = catalogFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: catalog,
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const response = await fetch(`${baseUrl}/demo/routes`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Which merchant account takes each currency and payment type\. Unlock to change them\./);
  assert.match(html, /<table class="data-table route-table route-readonly">/);
  assert.match(html, /<td data-label="One-time payments">GBP gbp-default<\/td>/);
  assert.match(html, /<td data-label="Recurring billing">USD usd-billing<\/td>/);
  assert.match(html, /<td data-label="One-time payments">USD usd-sales<\/td>/);
  assert.doesNotMatch(html, /<select/, 'no selects are offered without the passcode');
  assert.doesNotMatch(html, /Check and save routes/);
  assert.doesNotMatch(html, /Restore starting routing/, 'restore stays signed-in only');
  assert.match(html, /<form class="route-login-form" action="\/demo\/routes\/login" method="post">/);
  assert.match(html, /<input id="presenter-passcode" name="passcode" type="password"/);
  assert.match(html, /<button class="primary-button" type="submit">Unlock routing rules<\/button>/);
  assert.match(html, /name="_csrf" value="[^"]+"/);
  assert.match(html, /<details class="route-accounts">\s*<summary>Eligible accounts<\/summary>/, 'closed when signed out');
  assert.equal(catalog.refreshCount, 0, 'a signed-out view never refreshes the catalog');
  assert.equal(writer.calls.hasBaseline.length, 0, 'a signed-out view reads no restore state');
  // The sign-in sits under the map, not above it.
  assert.ok(html.indexOf('route-readonly') < html.indexOf('route-login-form'));
});

test('signed out, a route with no account says Not assigned', async (t) => {
  const state = catalogFixture().getState();
  state.accounts = state.accounts.filter((account) => account.merchantAccountId !== 'usd-billing');
  const router = createRoutingRulesRouter({
    catalogService: { getState: () => structuredClone(state), refresh: async () => structuredClone(state) },
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const html = await (await fetch(`${baseUrl}/demo/routes`)).text();

  assert.match(html, /<td data-label="Recurring billing">Not assigned<\/td>/);
});

test('signed out, a catalog that is not loaded shows the readiness notice instead of the map', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: {
      getState: () => ({ status: 'failed', accounts: [], error: null }),
      refresh: async () => ({ status: 'failed', accounts: [], error: null }),
    },
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const response = await fetch(`${baseUrl}/demo/routes`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.doesNotMatch(html, /route-readonly/);
  assert.match(html, /<strong>Editing is unavailable<\/strong>/);
  assert.match(html, /<button class="primary-button" type="submit">Unlock routing rules<\/button>/);
});

test('the routing caption and the Euro bank check note show in both states', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const caption = /Each Braintree merchant account takes payments in one currency, so Merchant &amp; Co\. has a merchant account for each currency it sells in\./;
  const note = /<\/table>\s*<p class="route-note">Euro accounts require the bank check by default in this demo\. The routing policy can change this\.<\/p>/;

  const signedOut = await (await fetch(`${baseUrl}/demo/routes`)).text();
  assert.match(signedOut, caption);
  assert.match(signedOut, note);

  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const signedIn = await (await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } })).text();
  assert.match(signedIn, caption);
  assert.match(signedIn, note);
  assert.ok(signedIn.indexOf('route-explainer') < signedIn.indexOf('<table class="data-table route-table">'), 'the caption sits above the routing table');
});
