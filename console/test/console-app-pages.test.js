'use strict';

// Pages the console app answers itself: /demo opens Activity or the runner, and the
// branded 404, 503 and forbidden pages. API callers keep their plain error bodies.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');

const { createConsoleApp } = require('..');
const { listen, closeServer, baseUrlOf } = require('./support/http');
const { sentinelRouter, emptyStore } = require('./support/fixtures');

const ROOT = path.join(__dirname, '..');

function catalogDownApiRouter() {
  const router = express.Router();
  router.get('/catalog-down', (req, res, next) => {
    const error = new Error('Discovery is down.');
    error.code = 'CATALOG_UNAVAILABLE';
    next(error);
  });
  return router;
}

function brokenDemoRouter() {
  const router = express.Router();
  router.get('/broken', (req, res, next) => {
    const error = new Error('Discovery is down.');
    error.code = 'CATALOG_UNAVAILABLE';
    next(error);
  });
  router.get('/crash', (req, res, next) => next(new Error('secret stack detail')));
  return router;
}

async function startHost(t) {
  const app = express().use(createConsoleApp({
    routers: {
      payments: brokenDemoRouter(),
      activity: sentinelRouter('log'),
      disputes: sentinelRouter('disputes'),
      readiness: sentinelRouter('preflight'),
      routingRules: sentinelRouter('routes'),
      transactionsApi: sentinelRouter('ops'),
      recurringApi: sentinelRouter('recurring'),
      api: catalogDownApiRouter(),
    },
    store: emptyStore(),
  }));
  const server = await listen(app);
  t.after(() => closeServer(server));
  return baseUrlOf(server);
}

test('browser 404 and 503 responses render the branded console page with a way back', async (t) => {
  const base = await startHost(t);
  const html = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

  const notFound = await fetch(`${base}/demo/not-a-page`, { headers: html });
  assert.equal(notFound.status, 404);
  assert.match(notFound.headers.get('content-type'), /text\/html/);
  const notFoundBody = await notFound.text();
  assert.match(notFoundBody, /could not find that page/);
  assert.match(notFoundBody, /The link may be out of date, or the page may have moved\./);
  assert.doesNotMatch(notFoundBody, /Go to Activity/, 'the message does not restate the button');
  assert.equal((notFoundBody.match(/Back to Activity/g) || []).length, 1, 'one way back on the 404');
  assert.match(notFoundBody, /class="routing-demo"/);
  assert.doesNotMatch(notFoundBody, /Open the storefront/, 'the header carries the storefront link, not the card');
  assert.match(notFoundBody, /<a class="header-storefront" href="\/" target="merchant-storefront" data-storefront-return>/);

  const unavailable = await fetch(`${base}/demo/broken`, { headers: html });
  assert.equal(unavailable.status, 503);
  const unavailableBody = await unavailable.text();
  assert.match(unavailableBody, /<h1 id="error-title">Payments are paused\.<\/h1>/);
  assert.match(unavailableBody, /does not have the merchant accounts it needs, so it cannot run payments yet\./);
  assert.doesNotMatch(unavailableBody, /<p class="error-message">[^<]*Braintree/, 'the 503 message does not blame Braintree, because the catalog can be missing before any call');
  assert.doesNotMatch(unavailableBody, /gateway is unavailable/i, 'no jargon heading');
  assert.match(unavailableBody, /<a class="primary-link" href="\/demo\/preflight">Open the readiness check<\/a>/);
  assert.doesNotMatch(unavailableBody, /Back to Activity/, 'the 503 page has one action, the readiness check');

  const crashed = await fetch(`${base}/demo/crash`, { headers: html });
  assert.equal(crashed.status, 500);
  const crashedBody = await crashed.text();
  assert.match(crashedBody, /could not complete that request/);
  assert.doesNotMatch(crashedBody, /secret stack detail/);
});

test('API clients and non-browser callers keep their existing error bodies', async (t) => {
  const base = await startHost(t);

  const apiMissing = await fetch(`${base}/api/demo/not-an-endpoint`, { method: 'POST' });
  assert.equal(apiMissing.status, 404);
  assert.deepEqual(await apiMissing.json(), { success: false, error: 'API endpoint not found.' });

  const apiCrash = await fetch(`${base}/api/demo/broken`, {
    headers: { accept: 'application/json' },
  });
  assert.equal(apiCrash.status, 404, 'unmounted API paths keep the JSON 404');

  const plainMissing = await fetch(`${base}/demo/not-a-page`, { headers: { accept: '*/*' } });
  assert.equal(plainMissing.status, 404);
  assert.equal(await plainMissing.text(), 'Page not found.');

  const jsonCrash = await fetch(`${base}/demo/crash`, { headers: { accept: 'application/json' } });
  assert.equal(jsonCrash.status, 500);
  assert.deepEqual(await jsonCrash.json(), { success: false, error: 'Braintree request failed.' });
});

test('catalog-unavailable responses use plain words for API and text callers, never Gateway', async (t) => {
  const base = await startHost(t);

  const api = await fetch(`${base}/api/demo/catalog-down`, { headers: { accept: 'application/json' } });
  assert.equal(api.status, 503);
  const apiBody = await api.json();
  assert.equal(apiBody.success, false);
  assert.equal(apiBody.error.code, 'CATALOG_UNAVAILABLE', 'the JSON error code is kept');
  assert.match(apiBody.error.message, /^Payments are paused\. /);
  assert.doesNotMatch(apiBody.error.message, /Gateway/i);

  const plain = await fetch(`${base}/demo/broken`, { headers: { accept: 'text/plain' } });
  assert.equal(plain.status, 503);
  assert.equal(plain.headers.get('content-type').split(';')[0], 'text/plain');
  const plainBody = await plain.text();
  assert.match(plainBody, /^Payments are paused\. /);
  assert.doesNotMatch(plainBody, /Gateway/i);
});

test('the forbidden page has one primary link to the storefront, with no arrow', () => {
  const source = fs.readFileSync(path.join(ROOT, 'views', 'forbidden.hbs'), 'utf8');
  assert.match(source, /<a class="primary-link" href="\/">Open the storefront<span class="visually-hidden"> \(leaves the console\)<\/span><\/a>/);
  assert.doesNotMatch(source, /↗/);
  assert.equal((source.match(/<a /g) || []).length, 1, 'the forbidden page has one action');
});

test('error pages load no start stylesheet and show one action from the copy table', () => {
  for (const view of ['error.hbs', 'forbidden.hbs']) {
    const source = fs.readFileSync(path.join(ROOT, 'views', view), 'utf8');
    assert.doesNotMatch(source, /stylesheet="start"/, view);
  }
  const error = fs.readFileSync(path.join(ROOT, 'views', 'error.hbs'), 'utf8');
  assert.match(error, /\{\{#if action\}\}[\s\S]*href="\{\{action\.href\}\}"[\s\S]*\{\{action\.label\}\}/);
  assert.doesNotMatch(error, /Open the storefront/, 'the card drops the storefront link; the header has one');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(css, /\.error-card \{\s*padding: var\(--space-6\) 0;\s*\}/);
  assert.match(css, /\.error-message \{[^}]*margin-top: var\(--space-1\);/);
  assert.match(css, /\.error-actions \{[^}]*margin-top: var\(--space-3\);/);
});

test('the retired Start here hub is gone, and /demo opens Activity or the runner', async (t) => {
  const { createPaymentsRouter } = require('../routes/payments');
  const { ALSO_AVAILABLE } = require('../presentation/story');
  const app = express().use(createConsoleApp({
    routers: {
      payments: createPaymentsRouter(),
      activity: sentinelRouter('log'),
      disputes: sentinelRouter('disputes'),
      readiness: sentinelRouter('preflight'),
      routingRules: sentinelRouter('routes'),
      transactionsApi: sentinelRouter('ops'),
      recurringApi: sentinelRouter('recurring'),
      api: sentinelRouter('api'),
    },
    store: emptyStore(),
  }));
  const server = await listen(app);
  t.after(() => closeServer(server));
  const base = baseUrlOf(server);

  const plain = await fetch(`${base}/demo`, { redirect: 'manual' });
  assert.equal(plain.status, 302);
  assert.equal(plain.headers.get('location'), '/demo/log');

  const legacy = await fetch(`${base}/demo?preset=eur-one-time`, { redirect: 'manual' });
  assert.equal(legacy.status, 302);
  assert.equal(legacy.headers.get('location'), '/demo/payments?preset=eur-one-time');

  assert.equal(fs.existsSync(path.join(ROOT, 'views', 'start.hbs')), false, 'the Start here view is deleted');
  assert.equal(fs.existsSync(path.join(ROOT, 'public', 'css', 'console', 'start.css')), false, 'the Start here stylesheet is deleted');
  assert.equal(fs.existsSync(path.join(ROOT, 'presentation', 'hub.js')), false, 'the hub view model is deleted');

  assert.ok(ALSO_AVAILABLE.length > 0 && ALSO_AVAILABLE.every((entry) => entry.reason.length > 40));
});

test('the forbidden page carries the brand and the demo footer, names no URL, and links no console page', () => {
  const source = fs.readFileSync(path.join(ROOT, 'views', 'forbidden.hbs'), 'utf8');
  assert.match(source, /<span class="logo-mark" aria-hidden="true">M<\/span>/);
  assert.match(source, /<span class="brand-name">Merchant &amp; Co\.<\/span>/);
  assert.doesNotMatch(source, /<a class="brand"/, 'the brand is not a link on a page the viewer cannot use');
  assert.match(source, /<p>Merchant &amp; Co\. Braintree Sandbox demo\. No real money moves\.<\/p>/);
  assert.doesNotMatch(source, /presenter-notes/, 'the footer on this page omits the notes panel');
  assert.doesNotMatch(source, /http:\/\//);
});
