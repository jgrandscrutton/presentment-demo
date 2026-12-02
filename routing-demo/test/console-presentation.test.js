'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createRoutingDemoApp } = require('..');

const ROOT = path.join(__dirname, '..');

function sentinel(label) {
  const router = express.Router();
  router.get('/', (req, res) => res.type('text/plain').send(label));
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
  const app = express().use(createRoutingDemoApp({
    routers: {
      demo: brokenDemoRouter(),
      demoLog: sentinel('log'),
      demoDisputes: sentinel('disputes'),
      demoPreflight: sentinel('preflight'),
      demoRoutes: sentinel('routes'),
      demoOperations: sentinel('ops'),
      demoRecurringApi: sentinel('recurring'),
      demoApi: sentinel('api'),
    },
    store: { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 },
  }));
  const server = await new Promise((resolve) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('browser 404 and 503 responses render the branded console page with a way back', async (t) => {
  const base = await startHost(t);
  const html = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

  const notFound = await fetch(`${base}/demo/not-a-page`, { headers: html });
  assert.equal(notFound.status, 404);
  assert.match(notFound.headers.get('content-type'), /text\/html/);
  const notFoundBody = await notFound.text();
  assert.match(notFoundBody, /could not find that page/);
  assert.match(notFoundBody, /Back to Start here/);
  assert.match(notFoundBody, /class="routing-demo"/);

  const unavailable = await fetch(`${base}/demo/broken`, { headers: html });
  assert.equal(unavailable.status, 503);
  const unavailableBody = await unavailable.text();
  assert.match(unavailableBody, /gateway is unavailable/);
  assert.match(unavailableBody, /Back to Start here/);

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

function loadCommonScript(target) {
  const source = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'console', 'common.js'), 'utf8');
  const context = vm.createContext(target);
  vm.runInContext(source, context, { filename: 'common.js' });
  return context;
}

function fakeDocument() {
  const attributes = {};
  const classes = new Set();
  const options = [];
  return {
    attributes,
    classes,
    options,
    documentElement: {
      setAttribute(name, value) { attributes[name] = value; },
      getAttribute(name) { return attributes[name] ?? null; },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
      },
    },
    querySelectorAll: () => options,
    addEventListener() {},
  };
}

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    data,
  };
}

test('the Business / Technical choice is remembered, defaults to Business, and validates input', () => {
  const storage = memoryStorage();
  const doc = fakeDocument();
  const context = loadCommonScript({ localStorage: storage, document: doc });
  const demo = context.MerchantDemo;

  assert.equal(demo.getAudience(context), 'business', 'business is the default');
  demo.setAudience(doc, 'technical', context);
  assert.equal(doc.attributes['data-audience'], 'technical');
  assert.equal(storage.data[demo.AUDIENCE_KEY], 'technical');
  assert.equal(demo.getAudience(context), 'technical');

  assert.throws(() => demo.setAudience(doc, "admin", context), { name: "RangeError" });
  assert.equal(demo.getAudience(context), 'technical', 'invalid input is ignored');
});

test('a remembered choice is applied before the page is shown, even without a DOM', () => {
  const storage = memoryStorage({ 'merchantCo.consoleView': 'technical', 'merchantCo.presenterBar': 'hidden' });
  const doc = fakeDocument();
  loadCommonScript({ localStorage: storage, document: doc });

  assert.equal(doc.attributes['data-audience'], 'technical');
  assert.equal(doc.classes.has('presenter-bar-hidden'), true);

  const headless = loadCommonScript({});
  assert.equal(headless.MerchantDemo.getAudience(headless), 'business', 'works with blocked storage');
});

test('the console header offers both views as buttons with pressed state', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /data-audience-option="business"[^>]*aria-pressed="true"/);
  assert.match(header, /data-audience-option="technical"[^>]*aria-pressed="false"/);
  assert.match(header, /aria-label="Detail level"/);

  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'audience.css'), 'utf8');
  assert.match(css, /html:not\(\[data-audience="technical"\]\) \[data-audience="technical"\]\s*{\s*display: none/);
});

test('the navigation has the agreed sections and no in-console link to the old runner path', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  for (const label of ['Start here', 'Run a payment', 'Activity', 'Disputes', 'Readiness check', 'Routing rules']) {
    assert.match(header, new RegExp(`>${label}<`), label);
  }
  assert.match(header, /href="\/demo\/payments"/);
  assert.doesNotMatch(header, /href="\/demo#runner"/);
  assert.doesNotMatch(header, /href="\/demo"[^>]*>Run a payment/);
});

test('the runner preview markup marks technical detail for the Technical view', () => {
  const runner = fs.readFileSync(path.join(ROOT, 'views', 'demo.hbs'), 'utf8');
  assert.match(runner, /<details class="inspector-details" data-audience="technical">\s*<summary>Request the browser sent/);
  assert.match(runner, /<pre id="request-json">/);
});

test('storefront presenter bar partial is registered with the storefront engine', () => {
  const app = fs.readFileSync(path.join(ROOT, '..', 'app.js'), 'utf8');
  assert.match(app, /namespace: 'console'/);
  const layout = fs.readFileSync(path.join(ROOT, '..', 'views', 'layouts', 'main.hbs'), 'utf8');
  assert.match(layout, /\{\{> console\/presenter-bar\}\}/);
  assert.match(layout, /\/scripts\/console\/common\.js/);
  assert.match(layout, /\/scripts\/console\/presenter-bar\.js/);
  assert.doesNotMatch(layout, /3\.134\.0/);
  assert.match(layout, /3\.148\.0\/js\/three-d-secure\.min\.js/);
});

test('the storefront engine renders the presenter bar partial with its links and no console chrome', async () => {
  const exphbs = require('express-handlebars');
  const engine = exphbs.create({
    extname: '.hbs',
    defaultLayout: false,
    partialsDir: [
      path.join(ROOT, '..', 'views', 'partials'),
      { dir: path.join(ROOT, 'views', 'partials', 'console'), namespace: 'console' },
    ],
  });
  const partials = await engine.getPartials();
  assert.ok(partials['console/presenter-bar'], 'the namespaced partial is discovered');
  for (const [name, partial] of Object.entries(partials)) engine.handlebars.registerPartial(name, partial);
  const template = engine.handlebars.compile('{{> console/presenter-bar}}');
  const bar = template({ consoleAvailable: true }).replace(/<script>[\s\S]*?<\/script>/, '');
  assert.match(bar, /class="presenter-bar" id="presenter-bar"/);
  assert.match(bar, /Merchant &amp; Co\. demo/);
  assert.match(bar, /href="\/demo">Start here/);
  assert.match(bar, /href="\/">Storefront/);
  assert.match(bar, /href="\/demo\/payments">Merchant console/);
  assert.match(bar, /Braintree Sandbox/);
  assert.match(bar, /aria-expanded="true">Hide bar/);
  assert.doesNotMatch(bar, /class="routing-demo"|site-header/);

  // Viewers who cannot reach the console (tunnel, LAN) get no dead console links.
  const remote = template({ consoleAvailable: false }).replace(/<script>[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(remote, /href="\/demo/);
  assert.match(remote, /href="\/">Storefront/);
  assert.match(remote, /runs on the presenting computer/);
});
