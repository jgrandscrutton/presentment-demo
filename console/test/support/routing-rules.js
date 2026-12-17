'use strict';

// Shared setup for the routing rules tests (routing-rules*.test.js): a temporary data
// folder for the cookie secret, the catalogue and policy-writer fixtures, and the HTTP
// helpers that sign in and post forms. Required before the router modules load.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createViewEngine } = require('../../view-engine');
const { listen, closeServer, baseUrlOf } = require('./http');

// The router keeps its per-install cookie secret in the console data folder. Point
// that folder at a temporary directory before the router module loads, so tests
// never create or read the real secret.
const TEST_DATA_DIRECTORY = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-demo-cookie-test-'));
process.env.ROUTING_DEMO_DATA_DIR = TEST_DATA_DIRECTORY;
process.on('exit', () => fs.rmSync(TEST_DATA_DIRECTORY, { recursive: true, force: true }));

const ROOT = path.join(__dirname, '..', '..');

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
  const server = await listen(app);
  t.after(() => closeServer(server));
  return baseUrlOf(server);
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


module.exports = {
  ROOT,
  TEST_DATA_DIRECTORY,
  account,
  catalogFixture,
  writerFixture,
  startRouter,
  sessionCookie,
  hiddenCsrf,
  COOKIE_PREFIX,
  HOUR_MS,
  clockFixture,
  businessText,
  cookieValue,
  loginPage,
  attemptLogin,
  editorStatus,
  postForm,
  authenticate,
};
