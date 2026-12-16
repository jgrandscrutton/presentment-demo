'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createViewEngine } = require('../view-engine');

// The router keeps its per-install cookie secret in the console data folder. Point
// that folder at a temporary directory before the router module loads, so tests
// never create or read the real secret.
const TEST_DATA_DIRECTORY = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-demo-cookie-test-'));
process.env.ROUTING_DEMO_DATA_DIR = TEST_DATA_DIRECTORY;
process.on('exit', () => fs.rmSync(TEST_DATA_DIRECTORY, { recursive: true, force: true }));

const {
  RESTORE_CONFIRMATION,
  assignmentsFromRequest,
  buildRouteMappingViewModel,
  createRoutingRulesRouter,
} = require('../routes/routing-rules');

const ROOT = path.join(__dirname, '..');

function account(id, currency, paymentTypes, options = {}) {
  return {
    key: id,
    merchantAccountId: id,
    label: options.label || `${currency} ${id}`,
    currency,
    status: options.status || 'active',
    isDefault: options.isDefault === true,
    paymentTypes,
    paymentMethods: options.status === 'suspended' ? [] : ['card', 'paypal'],
    threeDSecurePolicy: options.policy || 'optional',
  };
}

function catalogFixture() {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'gateway-current',
    discoveredAt: '2026-11-17T10:00:00.000Z',
    policyStatus: 'applied',
    error: null,
    accounts: [
      account('gbp-default', 'GBP', ['one_time', 'recurring'], {
        isDefault: true,
      }),
      account('usd-sales', 'USD', ['one_time']),
      account('usd-billing', 'USD', ['recurring']),
      account('usd-suspended', 'USD', [], { status: 'suspended' }),
    ],
  };
  let refreshCount = 0;
  return {
    get refreshCount() {
      return refreshCount;
    },
    getState() {
      return structuredClone(state);
    },
    async refresh() {
      refreshCount += 1;
      return structuredClone(state);
    },
  };
}

function writerFixture() {
  let baselineAvailable = false;
  const calls = { save: [], restore: [], hasBaseline: [] };
  return {
    calls,
    async hasBaseline(args) {
      calls.hasBaseline.push(structuredClone(args));
      return baselineAvailable;
    },
    async save(args) {
      calls.save.push({
        merchantId: args.merchantId,
        accounts: structuredClone(args.accounts),
        assignments: structuredClone(args.assignments),
      });
      baselineAvailable = true;
      await args.refresh();
    },
    async restore(args) {
      calls.restore.push({ merchantId: args.merchantId });
      await args.refresh();
    },
  };
}

async function startRouter(t, router) {
  const app = express();
  app.set('views', path.join(ROOT, 'views'));
  app.engine('hbs', createViewEngine().engine);
  app.set('view engine', 'hbs');
  app.use(express.urlencoded({ extended: false }));
  app.use('/demo/routes', router);
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return res.status(500).type('text/plain').send(error.message);
  });
  const server = await new Promise((resolve, reject) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    listening.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('The route-editor test server could not bind a loopback port.');
  }
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${address.port}`;
}

function sessionCookie(response, fallback = '') {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';', 1)[0] : fallback;
}

function hiddenCsrf(html) {
  const match = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(match, 'the response should contain a CSRF token');
  return match[1];
}

const COOKIE_PREFIX = 'merchant-demo.presenter=';
const HOUR_MS = 60 * 60_000;

function clockFixture(start = Date.UTC(2026, 11, 1, 9, 0, 0)) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
  };
}

// Visible text only: every tag removed.
function businessText(html) {
  return html.replace(/<[^>]+>/g, ' ');
}

function cookieValue(cookie) {
  assert.ok(cookie.startsWith(COOKIE_PREFIX), 'cookie should use the presenter cookie name');
  return cookie.slice(COOKIE_PREFIX.length);
}

async function loginPage(baseUrl) {
  const response = await fetch(`${baseUrl}/demo/routes`);
  const html = await response.text();
  return { response, html, csrf: hiddenCsrf(html), cookie: sessionCookie(response) };
}

async function attemptLogin(baseUrl, passcode) {
  const page = await loginPage(baseUrl);
  const response = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: page.csrf, passcode },
    page.cookie
  );
  return { response, html: await response.text(), cookie: sessionCookie(response, page.cookie) };
}

async function editorStatus(baseUrl, cookie) {
  const response = await fetch(`${baseUrl}/demo/routes`, { headers: cookie ? { cookie } : {} });
  const html = await response.text();
  return { status: response.status, html, signedIn: /Check and save routes/.test(html) };
}

async function postForm(baseUrl, routePath, form, cookie = '') {
  return fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    redirect: 'manual',
    headers: cookie ? { cookie } : {},
    body: new URLSearchParams(form),
  });
}

async function authenticate(baseUrl, passcode) {
  const loginPage = await fetch(`${baseUrl}/demo/routes`, { redirect: 'manual' });
  const loginHtml = await loginPage.text();
  const loginCookie = sessionCookie(loginPage);
  const response = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: hiddenCsrf(loginHtml), passcode },
    loginCookie
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/demo/routes');
  return sessionCookie(response, loginCookie);
}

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

test('submitted assignments are derived only from current catalog routes', () => {
  const state = catalogFixture().getState();
  const result = assignmentsFromRequest(state, {
    route_GBP_one_time: 'gbp-default',
    route_GBP_recurring: 'gbp-default',
    route_USD_one_time: 'usd-billing',
    route_USD_recurring: 'usd-sales',
    merchantId: 'browser-controlled',
    privateKey: 'must-be-ignored',
    route_EUR_one_time: 'unknown',
  });

  assert.deepEqual(result.assignments, [
    { currency: 'GBP', paymentType: 'one_time', merchantAccountId: 'gbp-default' },
    { currency: 'GBP', paymentType: 'recurring', merchantAccountId: 'gbp-default' },
    { currency: 'USD', paymentType: 'one_time', merchantAccountId: 'usd-billing' },
    { currency: 'USD', paymentType: 'recurring', merchantAccountId: 'usd-sales' },
  ]);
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

test('protected editor uses an HttpOnly strict cookie and never echoes the passcode', async (t) => {
  const passcode = 'presenter-secret-value';
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: passcode,
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);

  const loginPage = await fetch(`${baseUrl}/demo/routes`);
  const loginHtml = await loginPage.text();
  const initialSetCookie = loginPage.headers.get('set-cookie');
  assert.match(initialSetCookie, /HttpOnly/i);
  assert.match(initialSetCookie, /SameSite=Strict/i);
  assert.match(initialSetCookie, /Path=\/demo\/routes/i);
  assert.match(initialSetCookie, /Max-Age=1800/);
  assert.doesNotMatch(initialSetCookie, /Secure/i);
  assert.doesNotMatch(loginHtml, new RegExp(passcode));

  const wrong = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: hiddenCsrf(loginHtml), passcode: 'wrong' },
    sessionCookie(loginPage)
  );
  const wrongHtml = await wrong.text();
  assert.equal(wrong.status, 401);
  assert.match(wrongHtml, /not accepted/);
  assert.doesNotMatch(wrongHtml, new RegExp(passcode));

  const cookie = await authenticate(baseUrl, passcode);
  const editor = await fetch(`${baseUrl}/demo/routes`, {
    headers: { cookie },
  });
  const editorHtml = await editor.text();
  assert.equal(editor.status, 200);
  assert.match(editorHtml, /Check and save routes/);
  assert.match(editorHtml, /<table class="data-table route-table">/);
  assert.doesNotMatch(editorHtml, new RegExp(passcode));
  assert.equal(editor.headers.get('cache-control'), 'no-store');
  assert.match(editor.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(editor.headers.get('referrer-policy'), 'same-origin', 'own form posts keep their Origin');
});

test('save requires authentication and CSRF, then passes only server-owned catalog authority', async (t) => {
  const service = catalogFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: service,
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);

  const unauthorized = await postForm(baseUrl, '/demo/routes/save', {});
  assert.equal(unauthorized.status, 401);
  assert.equal(writer.calls.save.length, 0);

  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const editor = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  const editorHtml = await editor.text();
  const csrf = hiddenCsrf(editorHtml);

  const rejected = await postForm(
    baseUrl,
    '/demo/routes/save',
    { _csrf: 'wrong-token' },
    cookie
  );
  assert.equal(rejected.status, 403);
  assert.equal(writer.calls.save.length, 0);

  const saved = await postForm(
    baseUrl,
    '/demo/routes/save',
    {
      _csrf: csrf,
      route_GBP_one_time: 'gbp-default',
      route_GBP_recurring: 'gbp-default',
      route_USD_one_time: 'usd-billing',
      route_USD_recurring: 'usd-sales',
      merchantId: 'attacker-merchant',
      privateKey: 'attacker-secret',
    },
    cookie
  );
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get('location'), '/demo/routes?notice=saved');
  assert.equal(writer.calls.save.length, 1);
  assert.equal(writer.calls.save[0].merchantId, 'gateway-current');
  assert.deepEqual(
    writer.calls.save[0].assignments.filter((item) => item.currency === 'USD'),
    [
      { currency: 'USD', paymentType: 'one_time', merchantAccountId: 'usd-billing' },
      { currency: 'USD', paymentType: 'recurring', merchantAccountId: 'usd-sales' },
    ]
  );
  assert.equal(
    Object.hasOwn(writer.calls.save[0], 'privateKey'),
    false
  );
  assert.equal(service.refreshCount, 1);
});

test('restore requires explicit confirmation and refreshes the server-owned merchant policy', async (t) => {
  const service = catalogFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: service,
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const editor = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  const csrf = hiddenCsrf(await editor.text());

  const unconfirmed = await postForm(
    baseUrl,
    '/demo/routes/restore',
    { _csrf: csrf },
    cookie
  );
  assert.equal(unconfirmed.status, 400);
  assert.equal(writer.calls.restore.length, 0);

  const restored = await postForm(
    baseUrl,
    '/demo/routes/restore',
    { _csrf: csrf, confirmRestore: RESTORE_CONFIRMATION },
    cookie
  );
  assert.equal(restored.status, 303);
  assert.equal(restored.headers.get('location'), '/demo/routes?notice=restored');
  assert.deepEqual(writer.calls.restore, [{ merchantId: 'gateway-current' }]);
  assert.equal(service.refreshCount, 1);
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
    assert.match(
      require('node:fs').readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8'),
      /href="\/demo\/routes"/
    );
  }
});

test('a wrong passcode is refused in plain words, with the code kept to technical markup', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);

  const attempt = await attemptLogin(baseUrl, 'wrong');
  assert.equal(attempt.response.status, 401);
  assert.match(attempt.html, /<strong>Passcode not accepted<\/strong>/);
  assert.match(attempt.html, /<span>That presenter passcode was not accepted\.<\/span>/);
  assert.doesNotMatch(attempt.html, /correct-passcode|wrong/);
});

test('five failed attempts lock sign-in for 60 seconds, and clearing cookies does not bypass the lock', async (t) => {
  const clock = clockFixture();
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const baseUrl = await startRouter(t, router);

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = await attemptLogin(baseUrl, 'wrong');
    assert.equal(result.response.status, 401, `attempt ${attempt}`);
  }

  // Fresh page loads carry no session state, so they cannot reset the counter.
  const locked = await attemptLogin(baseUrl, 'correct-passcode');
  assert.equal(locked.response.status, 429);
  assert.match(locked.html, /<strong>Too many attempts<\/strong>/);
  assert.doesNotMatch(locked.html, /correct-passcode/);

  clock.advance(59_000);
  assert.equal((await attemptLogin(baseUrl, 'correct-passcode')).response.status, 429);

  clock.advance(1_000);
  const accepted = await attemptLogin(baseUrl, 'correct-passcode');
  assert.equal(accepted.response.status, 303);
  assert.equal(accepted.response.headers.get('location'), '/demo/routes');
});

test('a successful sign-in resets the failure counter', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    assert.equal((await attemptLogin(baseUrl, 'wrong')).response.status, 401);
  }
  assert.equal((await attemptLogin(baseUrl, 'correct-passcode')).response.status, 303);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    assert.equal((await attemptLogin(baseUrl, 'wrong')).response.status, 401, `after reset ${attempt}`);
  }
});

test('login refuses a forged CSRF token and never signs in', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const page = await loginPage(baseUrl);

  const forged = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: 'forged-token-value-that-is-long-enough', passcode: 'correct-passcode' },
    page.cookie
  );
  assert.equal(forged.status, 403);
  assert.match(await forged.text(), /This form has expired/);

  const withoutCookie = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: page.csrf, passcode: 'correct-passcode' }
  );
  assert.equal(withoutCookie.status, 403);
  assert.equal((await editorStatus(baseUrl, page.cookie)).signedIn, false);
});

test('a signed-in session survives recreating the router with the same passcode', async (t) => {
  const clock = clockFixture();
  const before = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const beforeUrl = await startRouter(t, before);
  const cookie = await authenticate(beforeUrl, 'correct-passcode');

  const after = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const afterUrl = await startRouter(t, after);
  const restarted = await editorStatus(afterUrl, cookie);
  assert.equal(restarted.status, 200);
  assert.equal(restarted.signedIn, true);
});

test('a signed-in session is rejected once the passcode changes', async (t) => {
  const clock = clockFixture();
  const original = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const originalUrl = await startRouter(t, original);
  const cookie = await authenticate(originalUrl, 'correct-passcode');

  const changed = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'new-passcode',
    now: clock.now,
  });
  const changedUrl = await startRouter(t, changed);
  const result = await editorStatus(changedUrl, cookie);
  assert.equal(result.status, 200);
  assert.equal(result.signedIn, false);
  assert.match(result.html, /name="passcode"/);
});

test('a signed-in session expires after 8 hours', async (t) => {
  const clock = clockFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  assert.equal((await editorStatus(baseUrl, cookie)).signedIn, true);

  clock.advance(8 * HOUR_MS + 1);
  const expired = await editorStatus(baseUrl, cookie);
  assert.equal(expired.signedIn, false);

  const save = await postForm(baseUrl, '/demo/routes/save', { _csrf: 'x' }, cookie);
  assert.equal(save.status, 401);
  assert.equal(writer.calls.save.length, 0);
});

test('every signed-in request renews the 8-hour window, but the session still ends 8 hours after sign-in', async (t) => {
  const clock = clockFixture();
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clock.now,
  });
  const baseUrl = await startRouter(t, router);
  let cookie = await authenticate(baseUrl, 'correct-passcode');

  clock.advance(7 * HOUR_MS);
  const renewedResponse = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  assert.match(await renewedResponse.text(), /Check and save routes/);
  assert.match(renewedResponse.headers.get('set-cookie'), /Max-Age=28800/);
  cookie = sessionCookie(renewedResponse, cookie);

  // Still inside the renewed window, but past the absolute limit from sign-in.
  clock.advance(2 * HOUR_MS);
  const result = await editorStatus(baseUrl, cookie);
  assert.equal(result.signedIn, false);
});

test('the signing key uses a per-install secret: a cookie does not verify with another install\'s secret', async (t) => {
  const clock = clockFixture();
  const firstSecret = path.join(TEST_DATA_DIRECTORY, 'install-a', 'presenter-cookie.secret');
  const secondSecret = path.join(TEST_DATA_DIRECTORY, 'install-b', 'presenter-cookie.secret');
  const first = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    cookieSecretFile: firstSecret,
    now: clock.now,
  });
  const firstUrl = await startRouter(t, first);
  const cookie = await authenticate(firstUrl, 'correct-passcode');
  assert.equal((await editorStatus(firstUrl, cookie)).signedIn, true);

  // The same passcode with a different per-install secret must not accept it.
  const second = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    cookieSecretFile: secondSecret,
    now: clock.now,
  });
  const secondUrl = await startRouter(t, second);
  assert.equal((await editorStatus(secondUrl, cookie)).signedIn, false);
});

test('the cookie secret is created once with mode 0600, reused after a restart, and never sent to a browser', async (t) => {
  const clock = clockFixture();
  const file = path.join(TEST_DATA_DIRECTORY, 'secret-reuse', 'presenter-cookie.secret');
  assert.equal(fs.existsSync(file), false, 'nothing is written until the console is used');
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    cookieSecretFile: file,
    now: clock.now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');

  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const stored = fs.readFileSync(file, 'utf8').trim();
  assert.match(stored, /^[A-Za-z0-9_-]{43}$/);
  const page = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  assert.doesNotMatch(await page.text(), new RegExp(stored));
  assert.doesNotMatch(JSON.stringify([...page.headers]), new RegExp(stored));

  const restarted = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    cookieSecretFile: file,
    now: clock.now,
  });
  const restartedUrl = await startRouter(t, restarted);
  assert.equal((await editorStatus(restartedUrl, cookie)).signedIn, true);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), stored, 'the secret is not replaced on restart');
});

test('a malformed cookie secret file is not overwritten, and the console keeps working with a warning', async (t) => {
  const file = path.join(TEST_DATA_DIRECTORY, 'malformed', 'presenter-cookie.secret');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'not a secret\n');
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(message);
  t.after(() => { console.warn = originalWarn; });
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    cookieSecretFile: file,
  });
  const baseUrl = await startRouter(t, router);
  const response = await fetch(`${baseUrl}/demo/routes`);
  assert.equal(response.status, 200);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not a secret\n');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /will not survive a restart/);
});

test('signed-in cookies use HttpOnly, SameSite=Strict, the route path and an 8-hour Max-Age', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const page = await loginPage(baseUrl);
  const login = await postForm(
    baseUrl,
    '/demo/routes/login',
    { _csrf: page.csrf, passcode: 'correct-passcode' },
    page.cookie
  );
  const setCookie = login.headers.get('set-cookie');
  assert.match(setCookie, /^merchant-demo\.presenter=/);
  assert.match(setCookie, /Path=\/demo\/routes/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Max-Age=28800/);
  assert.doesNotMatch(setCookie, /Secure/);
  assert.doesNotMatch(setCookie, /correct-passcode/);
});

test('tampered, malformed and oversized cookies are treated as signed out without throwing', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const value = cookieValue(cookie);
  const [encoded, signature] = value.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({
    v: 1, auth: true, iat: 0, exp: 9_999_999_999_999, csrf: 'a'.repeat(43),
  })).toString('base64url');
  // Flip a middle character; the final base64url character carries only
  // partial data bits, so changing it can decode to the same signature.
  const flipped = `${signature.slice(0, 10)}${signature[10] === 'A' ? 'B' : 'A'}${signature.slice(11)}`;

  const candidates = [
    `${COOKIE_PREFIX}${encoded}.${flipped}`,
    `${COOKIE_PREFIX}${forgedPayload}.${signature}`,
    `${COOKIE_PREFIX}not-a-session`,
    `${COOKIE_PREFIX}a.b.c`,
    `${COOKIE_PREFIX}.`,
    `${COOKIE_PREFIX}${'x'.repeat(3000)}`,
  ];
  for (const candidate of candidates) {
    const result = await editorStatus(baseUrl, candidate);
    assert.equal(result.status, 200, candidate.slice(0, 40));
    assert.equal(result.signedIn, false, candidate.slice(0, 40));
  }
});

test('logout clears the presenter cookie with the same path and flags', async (t) => {
  const router = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    now: clockFixture().now,
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const editor = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  const csrf = hiddenCsrf(await editor.text());

  const response = await postForm(baseUrl, '/demo/routes/logout', { _csrf: csrf }, cookie);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/demo/routes');
  const cleared = response.headers.get('set-cookie');
  assert.match(cleared, /^merchant-demo\.presenter=;/);
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /Path=\/demo\/routes/);
  assert.match(cleared, /HttpOnly/);
  assert.match(cleared, /SameSite=Strict/);
});

test('the presenter cookie is Secure behind an HTTPS proxy only when remote access is on', async (t) => {
  const forwarded = { 'x-forwarded-proto': 'https' };
  const remote = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    environment: { ROUTING_DEMO_ALLOW_REMOTE: 'true' },
    now: clockFixture().now,
  });
  const remoteUrl = await startRouter(t, remote);
  const viaProxy = await fetch(`${remoteUrl}/demo/routes`, { headers: forwarded });
  assert.match(viaProxy.headers.get('set-cookie'), /; Secure/);
  const plainRemote = await fetch(`${remoteUrl}/demo/routes`);
  assert.doesNotMatch(plainRemote.headers.get('set-cookie'), /Secure/);

  const local = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    environment: {},
    now: clockFixture().now,
  });
  const localUrl = await startRouter(t, local);
  const forwardedLocal = await fetch(`${localUrl}/demo/routes`, { headers: forwarded });
  assert.doesNotMatch(forwardedLocal.headers.get('set-cookie'), /Secure/);
});

test('the presenter cookie is Secure behind an HTTPS proxy when the console is public, as on Render', async (t) => {
  const forwarded = { 'x-forwarded-proto': 'https' };
  for (const environment of [{ ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }, { RENDER: 'true' }]) {
    const router = createRoutingRulesRouter({
      catalogService: catalogFixture(),
      policyWriter: writerFixture(),
      presenterPasscode: 'correct-passcode',
      environment,
      now: clockFixture().now,
    });
    const baseUrl = await startRouter(t, router);
    const viaProxy = await fetch(`${baseUrl}/demo/routes`, { headers: forwarded });
    assert.match(viaProxy.headers.get('set-cookie'), /; Secure/, JSON.stringify(environment));
  }

  const lockedOnRender = createRoutingRulesRouter({
    catalogService: catalogFixture(),
    policyWriter: writerFixture(),
    presenterPasscode: 'correct-passcode',
    environment: { RENDER: 'true', ROUTING_DEMO_PUBLIC_CONSOLE: 'false' },
    now: clockFixture().now,
  });
  const lockedUrl = await startRouter(t, lockedOnRender);
  const locked = await fetch(`${lockedUrl}/demo/routes`, { headers: forwarded });
  assert.doesNotMatch(locked.headers.get('set-cookie'), /Secure/, 'a console kept on this computer never trusts the forwarded scheme');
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
