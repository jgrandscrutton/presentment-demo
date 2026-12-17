'use strict';

// Routing rules sign-in: the presenter cookie, the passcode lock, sign-out and the secret file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  TEST_DATA_DIRECTORY,
  catalogFixture,
  writerFixture,
  startRouter,
  sessionCookie,
  hiddenCsrf,
  COOKIE_PREFIX,
  HOUR_MS,
  clockFixture,
  cookieValue,
  loginPage,
  attemptLogin,
  editorStatus,
  postForm,
  authenticate,
} = require('./support/routing-rules');
const {
  createRoutingRulesRouter,
} = require('../routes/routing-rules');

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
