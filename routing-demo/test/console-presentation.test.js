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
  const app = express().use(createRoutingDemoApp({
    routers: {
      demo: brokenDemoRouter(),
      demoLog: sentinel('log'),
      demoDisputes: sentinel('disputes'),
      demoPreflight: sentinel('preflight'),
      demoRoutes: sentinel('routes'),
      demoOperations: sentinel('ops'),
      demoRecurringApi: sentinel('recurring'),
      demoApi: catalogDownApiRouter(),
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

test('the console is Business only: common.js keeps no audience choice and writes no audience attribute', () => {
  const storage = memoryStorage({ 'merchantCo.consoleView': 'technical' });
  const doc = fakeDocument();
  const context = loadCommonScript({ sessionStorage: storage, localStorage: memoryStorage(), document: doc });
  const demo = context.MerchantDemo;

  assert.equal(demo.setAudience, undefined, 'no setAudience');
  assert.equal(demo.getAudience, undefined, 'no getAudience');
  assert.equal(doc.attributes['data-audience'], undefined, 'no data-audience is written, even from an old stored value');
});

test('the presenter bar choice is applied before the page is shown, even without a DOM', () => {
  const session = memoryStorage({ 'merchantCo.presenterBar': 'hidden' });
  const doc = fakeDocument();
  loadCommonScript({ sessionStorage: session, localStorage: memoryStorage(), document: doc });

  assert.equal(doc.classes.has('presenter-bar-hidden'), true);

  // A new session shows the bar, even when an older browser store (localStorage) says hidden.
  const newSession = fakeDocument();
  loadCommonScript({
    sessionStorage: memoryStorage(),
    localStorage: memoryStorage({ 'merchantCo.presenterBar': 'hidden' }),
    document: newSession,
  });
  assert.equal(newSession.classes.has('presenter-bar-hidden'), false, 'a new session shows the presenter bar');

  const headless = loadCommonScript({});
  assert.equal(headless.MerchantDemo.setPresenterBarHidden(null, true, headless), true, 'works with blocked storage');
});

test('the presenter bar choice is written to sessionStorage, not localStorage', () => {
  const session = memoryStorage();
  const local = memoryStorage();
  const doc = fakeDocument();
  const context = loadCommonScript({ sessionStorage: session, localStorage: local, document: doc });

  context.MerchantDemo.setPresenterBarHidden(doc, true, context);
  assert.equal(session.data['merchantCo.presenterBar'], 'hidden');
  assert.equal(Object.hasOwn(local.data, 'merchantCo.presenterBar'), false);
  assert.equal(doc.classes.has('presenter-bar-hidden'), true);
});

test('the console header has no Business / Technical switch, and the head partial links no audience.css', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.doesNotMatch(header, /audience-switch|audience-option|data-audience|Detail level|Technical/);

  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.doesNotMatch(head, /audience\.css/);
});

// The Business view is the only console view. These checks keep the switch,
// the attribute and the stylesheet from coming back.
function filesUnder(dir, extension) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full, extension);
    return entry.name.endsWith(extension) ? [full] : [];
  });
}

test('no console view carries the audience switch, data-audience or audience.css', () => {
  const views = ['demo.hbs', 'demo-log.hbs', 'demo-reports.hbs', 'demo-disputes.hbs', 'demo-preflight.hbs', 'demo-routes.hbs', 'forbidden.hbs', 'error.hbs']
    .map((name) => path.join(ROOT, 'views', name));
  const files = [...views, ...filesUnder(path.join(ROOT, 'views', 'partials', 'console'), '.hbs')];
  assert.ok(files.length >= 10, 'the console views were found');
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const pattern of [/data-audience/, /audience-switch/, /audience-option/, /audience\.css/]) {
      assert.doesNotMatch(source, pattern, `${path.relative(ROOT, file)}: ${pattern}`);
    }
  }
});

test('no console script mentions the audience choice or the Technical view', () => {
  const files = filesUnder(path.join(ROOT, 'public', 'scripts'), '.js');
  assert.ok(files.some((file) => file.endsWith(path.join('console', 'common.js'))), 'common.js was found');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /data-audience|setAudience|AUDIENCE|audience|Technical view/, path.relative(ROOT, file));
  }
});

test('no console stylesheet mentions data-audience or audience', () => {
  const files = filesUnder(path.join(ROOT, 'public', 'css', 'console'), '.css');
  assert.ok(files.length > 0, 'the console stylesheets were found');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /data-audience|audience/, path.relative(ROOT, file));
  }
});

test('the header collapses into the Menu below one width, the same width the disclosure script uses', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const script = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'console', 'common.js'), 'utf8');
  assert.match(css, /@media \(max-width: 1115px\) \{/, 'the Menu disclosure applies up to 1115px');
  assert.match(css, /@media \(min-width: 1116px\) \{\s*\.console-menu > summary \{\s*display: none/, 'the inline row starts at 1116px');
  assert.match(script, /matchMedia\(WIDE_QUERY\)/);
  assert.match(script, /WIDE_QUERY = '\(min-width: 1116px\)'/, 'common.js opens the Menu at the same width as the CSS');
});

test('the phone header keeps the brand and Presenter names for assistive tech when visually hidden', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(header, /<span class="brand-name">Merchant &amp; Co\.<\/span>/);
  assert.match(header, /<span class="presenter-menu-label">Presenter<\/span>/);
  assert.match(css, /@media \(max-width: 519px\) \{[\s\S]*?\.brand-name \{[^}]*position: absolute/);
  assert.match(css, /@media \(max-width: 479px\) \{[\s\S]*?\.presenter-menu-label \{[^}]*position: absolute/);
});

test('the navigation has the agreed sections and no in-console link to the old runner path', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  for (const label of ['Activity', 'Disputes', 'Reports', 'Run a payment', 'Readiness check', 'Routing rules']) {
    assert.match(header, new RegExp(`>${label}<`), label);
  }
  const consoleList = header.slice(header.indexOf('class="console-nav-list"'), header.indexOf('</ul>', header.indexOf('class="console-nav-list"')));
  const order = ['Run a payment', 'Activity', 'Disputes', 'Reports'].map((label) => consoleList.indexOf(`>${label}<`));
  assert.ok(order.every((index) => index > 0), 'every section is in the console list');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'Run a payment, Activity, Disputes, Reports');
  assert.doesNotMatch(header, /Routing examples/);
  assert.match(header, /href="\/demo\/payments"/);
  assert.doesNotMatch(header, /href="\/demo#runner"/);
  assert.doesNotMatch(header, /href="\/demo"[^>]*>Run a payment/);
  assert.doesNotMatch(header, />Start here</, 'the Start here hub is retired');
  assert.match(header, /<a class="brand" href="\/demo\/log">/, 'the logo opens Activity');
});

test('the runner preview has no Technical-only request inspector', () => {
  const runner = fs.readFileSync(path.join(ROOT, 'views', 'demo.hbs'), 'utf8');
  assert.doesNotMatch(runner, /data-audience|inspector-details|request-json|Request the browser sent/);
});

test('storefront presenter bar partial is registered with the storefront engine', () => {
  const app = fs.readFileSync(path.join(ROOT, '..', 'app.js'), 'utf8');
  assert.match(app, /namespace: 'console'/);
  const layout = fs.readFileSync(path.join(ROOT, '..', 'views', 'layouts', 'main.hbs'), 'utf8');
  assert.match(layout, /\{\{> console\/presenter-bar[^}]*\}\}/);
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
  assert.doesNotMatch(bar, /Start here/);
  // The header menu and the logo already cover the storefront and the console,
  // so the bar carries status and tools only.
  assert.doesNotMatch(bar, /<a\s/, 'the presenter bar has no links');
  assert.doesNotMatch(bar, /Merchant console|href="\/demo/);
  assert.match(bar, /Braintree Sandbox/);
  assert.match(bar, /aria-expanded="true">Hide bar/);
  assert.doesNotMatch(bar, /class="routing-demo"|site-header/);

  // Viewers who cannot reach the console (tunnel, LAN) get the plain note and no links.
  const remote = template({ consoleAvailable: false }).replace(/<script>[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(remote, /href="\/demo/);
  assert.doesNotMatch(remote, /<a\s/, 'remote viewers get no links either');
  assert.match(remote, /runs on the presenting computer/);
});

// A minimal DOM for the header disclosures: the primary Menu (a details
// element that is open on wide screens), the Presenter menu, and a control
// outside both. It records listeners so the tests can fire them directly.
function consoleChromeHarness({ wide }) {
  const listeners = {};
  const changeListeners = [];
  const state = { focused: null };
  const element = (classes, children = []) => {
    const node = {
      attrs: {},
      children,
      summary: null,
      classList: { contains: (name) => classes.includes(name) },
      hasAttribute: (name) => Object.hasOwn(node.attrs, name),
      setAttribute: (name, value) => { node.attrs[name] = String(value); },
      getAttribute: (name) => (Object.hasOwn(node.attrs, name) ? node.attrs[name] : null),
      removeAttribute: (name) => { delete node.attrs[name]; },
      contains: (other) => other === node || children.some((child) => child.contains(other)),
      querySelector: (selector) => (selector === 'summary' ? node.summary : null),
      focus: () => { state.focused = node; },
    };
    return node;
  };

  const consoleSummary = element([]);
  const consoleMenu = element(['console-menu'], [consoleSummary]);
  consoleMenu.summary = consoleSummary;
  consoleMenu.setAttribute('open', '');

  const presenterSummary = element([]);
  const presenterLink = element([]);
  const presenterPanel = element(['presenter-menu-panel'], [presenterLink]);
  const presenterMenu = element(['presenter-menu'], [presenterSummary, presenterPanel]);
  presenterMenu.summary = presenterSummary;

  const outside = element([]);

  const doc = {
    documentElement: {
      setAttribute() {},
      getAttribute: () => null,
      classList: { add() {}, remove() {}, contains: () => false },
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    querySelector: (selector) => (selector === '.console-menu' ? consoleMenu : null),
    querySelectorAll: (selector) => {
      if (selector === '.presenter-menu[open], .console-menu[open]') {
        return [consoleMenu, presenterMenu].filter((node) => node.hasAttribute('open'));
      }
      return [];
    },
  };

  const query = {
    matches: wide,
    addEventListener(type, fn) { if (type === 'change') changeListeners.push(fn); },
  };
  loadCommonScript({ document: doc, matchMedia: () => query });
  for (const fn of listeners.DOMContentLoaded || []) fn();

  return {
    consoleMenu,
    consoleSummary,
    presenterMenu,
    presenterLink,
    outside,
    state,
    query,
    fire(type, event) {
      for (const fn of listeners[type] || []) fn(event);
    },
    changeWidth(matches) {
      query.matches = matches;
      for (const fn of changeListeners) fn();
    },
  };
}

test('the header Menu closes on Escape below 1116px and returns focus to its summary', () => {
  const h = consoleChromeHarness({ wide: false });
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'the narrow Menu starts closed');

  h.consoleMenu.setAttribute('open', '');
  h.fire('keydown', { key: 'Escape' });
  assert.equal(h.consoleMenu.hasAttribute('open'), false);
  assert.equal(h.state.focused, h.consoleSummary, 'focus goes back to the Menu summary');
});

test('the Presenter menu closes on Escape at any width and returns focus to its summary', () => {
  for (const wide of [false, true]) {
    const h = consoleChromeHarness({ wide });
    h.presenterMenu.setAttribute('open', '');
    h.fire('keydown', { key: 'Escape' });
    assert.equal(h.presenterMenu.hasAttribute('open'), false, `Presenter closes (wide: ${wide})`);
    assert.equal(h.state.focused, h.presenterMenu.summary);
  }
});

test('a click outside closes the narrow Menu, and a click inside the Presenter panel keeps it open', () => {
  const h = consoleChromeHarness({ wide: false });
  h.consoleMenu.setAttribute('open', '');
  h.presenterMenu.setAttribute('open', '');

  h.fire('click', { target: h.presenterLink });
  assert.equal(h.presenterMenu.hasAttribute('open'), true, 'a click inside the Presenter panel keeps it open');
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'any other click closes the narrow Menu');

  h.fire('click', { target: h.outside });
  assert.equal(h.presenterMenu.hasAttribute('open'), false, 'an outside click closes the Presenter menu');
});

test('the wide header keeps the Menu open on outside clicks and Escape', () => {
  const h = consoleChromeHarness({ wide: true });
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'the wide Menu starts open');

  h.fire('click', { target: h.outside });
  h.fire('keydown', { key: 'Escape' });
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'the inline row never closes on its own');
  assert.equal(h.state.focused, null, 'Escape does not move focus off the inline row');
});

test('crossing the 1116px breakpoint closes the Menu when narrow and opens it when wide', () => {
  const h = consoleChromeHarness({ wide: true });
  h.changeWidth(false);
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'narrow closes the Menu');

  h.changeWidth(true);
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'wide opens the Menu');
});

test('the Presenter menu list has no bullets, and the open Menu marker sits inside the link padding', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(css, /\.presenter-menu-panel ul \{\s*list-style: none;\s*margin: 0;\s*padding: 0;\s*\}/);
  const marker = css.match(/\.console-menu\[open\] > \.console-nav-list a\[aria-current="page"\]::after \{([^}]*)\}/);
  assert.ok(marker, 'the open Menu marker rule exists');
  assert.match(marker[1], /left: var\(--space-1\);/, 'the 3px marker sits at 8px, clear of the 16px text inset');
});

test('the console head serves an inline favicon, so the browser never requests a missing icon', () => {
  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.match(head, /<link rel="icon" href="data:image\/svg\+xml,/);
  assert.doesNotMatch(head, /favicon\.ico/);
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

test('the storefront wallet script names no browser it cannot verify and carries no availability note', () => {
  const script = fs.readFileSync(path.join(ROOT, '..', 'public', 'scripts', 'storefront-payment.js'), 'utf8');
  assert.doesNotMatch(script, /data-wallet-availability/);
  assert.doesNotMatch(script, /Chrome/);
});

test('progress text during a card payment uses the neutral busy colour, and only errors keep the red', () => {
  const script = fs.readFileSync(path.join(ROOT, '..', 'public', 'scripts', 'storefront-payment.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, '..', 'public', 'css', 'style.css'), 'utf8');
  assert.match(script, /feedback\.classList\.add\('is-busy'\);\s*feedback\.textContent = 'Processing securely…';/);
  assert.match(script, /cardFeedback\.classList\.add\('is-busy'\); cardFeedback\.textContent = 'Authenticating your card…';/);
  assert.match(script, /feedback\.classList\.remove\('is-busy'\);\s*cardFeedback\?\.classList\.remove\('is-busy'\);/);
  const base = css.match(/\.payment-feedback \{[^}]*\}/);
  assert.ok(base && /color: #9b2c2c/.test(base[0]), 'the error red stays on the base rule');
  const busy = css.match(/\.payment-feedback\.is-busy \{([^}]*)\}/);
  assert.ok(busy, 'the busy rule exists');
  assert.doesNotMatch(busy[1], /9b2c2c/);
  assert.match(busy[1], /color: #2C2E2F/);
});

test('the console uses the storefront indigo accent, with one focus ring and no blue', () => {
  const tokens = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'tokens.css'), 'utf8');
  assert.match(tokens, /--color-accent:\s*#2e2da8;/);
  assert.match(tokens, /--color-accent-hover:\s*#1a1975;/);
  assert.match(tokens, /--color-focus-ring:\s*#2e2da8;/);
  assert.match(tokens, /--focus-ring:\s*#2e2da8;/);
  assert.match(tokens, /--color-primary-soft:\s*var\(--color-accent-soft\);/);
  assert.match(tokens, /--color-accent-decor:\s*#6c6bdd;/);
  assert.match(tokens, /--text-3xl:\s*40px;/);
  for (const file of ['tokens.css', 'base.css']) {
    const source = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', file), 'utf8');
    // The old blue is written with a character class so this file does not
    // itself trip a plain-text grep for the retired colour.
    assert.doesNotMatch(source, /2563[e]b|1d4[e]d8|eff6ff/i, file);
  }
});

test('the base layer reserves the scrollbar gutter and has one notice pattern and a panel title', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(css, /html \{[^}]*scrollbar-gutter: stable;/);
  for (const variant of ['info', 'success', 'warning', 'failed']) {
    assert.match(css, new RegExp(`\\.notice--${variant} \\{`), `notice--${variant}`);
  }
  assert.match(css, /\.panel-title \{[^}]*font-size: var\(--text-lg\);[^}]*font-weight: 600;[^}]*line-height: 28px;/);
});

test('the console footer has no inline script, so the audience and bar state come from common.js alone', () => {
  const footer = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), 'utf8');
  assert.doesNotMatch(footer, /<script/);
  assert.doesNotMatch(footer, /applyStoredState/);
});

test('the console head loads the labels script after common.js, with the indigo favicon', () => {
  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.match(head, /fill='%232e2da8'/);
  assert.doesNotMatch(head, /2563[e]b/);
  const common = head.indexOf('/scripts/console/common.js');
  const labels = head.indexOf('/scripts/console/labels.js');
  assert.ok(common > 0 && labels > common, 'labels.js follows common.js');
});

test('the retired Start here hub is gone, and /demo opens Activity or the runner', async (t) => {
  const routingDemoRouter = require('../routes/demo');
  const { ALSO_AVAILABLE } = require('../presentation/story');
  const app = express().use(createRoutingDemoApp({
    routers: {
      demo: routingDemoRouter,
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
  const base = `http://127.0.0.1:${server.address().port}`;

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

test('the console header gives a visible way back to the storefront at every width', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /<a class="header-storefront" href="\/" target="merchant-storefront" data-storefront-return>[\s\S]*Storefront[\s\S]*\(leaves the console\)/);
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const rule = css.match(/\.header-storefront \{([^}]*)\}/);
  assert.ok(rule, 'the storefront button has a rule');
  // Outlined, not filled: each page keeps one filled accent button for its own action.
  assert.match(rule[1], /background: var\(--color-surface\)/);
  assert.match(rule[1], /border: 2px solid var\(--color-accent\)/);
  assert.match(rule[1], /color: var\(--color-accent\)/);
  assert.doesNotMatch(rule[1], /transition/, 'no transition');
  assert.match(rule[1], /min-height: 44px/);
  assert.doesNotMatch(css, /\.header-storefront \{\s*display: none;/, 'it is never hidden on narrow screens');
});

test('the Presenter menu marks the current section with a soft fill, not an inset shadow or accent border', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const current = css.match(/\.presenter-menu\.is-current > summary \{([^}]*)\}/);
  assert.ok(current, 'the current rule exists');
  assert.doesNotMatch(current[1], /border-color: var\(--color-accent\)/);
  assert.doesNotMatch(current[1], /box-shadow/, 'an inset shadow reads as a border inside the button');
  assert.match(current[1], /background: var\(--color-accent-soft\)/);
  assert.match(current[1], /font-weight: 600/);
});

test('the notes panel shows a focus ring for keyboard focus only', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const hidden = css.match(/\.presenter-notes:focus \{([^}]*)\}/);
  assert.ok(hidden, 'the mouse-focus rule exists');
  assert.match(hidden[1], /outline: none/);
  const visible = css.match(/\.presenter-notes:focus-visible \{([^}]*)\}/);
  assert.ok(visible, 'the keyboard focus rule exists');
  assert.match(visible[1], /outline: 2px solid var\(--focus-ring\)/);
  assert.match(visible[1], /outline-offset: 2px/);
});

test('the recurring proof row names the payment type, not a Braintree field', () => {
  const view = fs.readFileSync(path.join(ROOT, 'views', 'demo.hbs'), 'utf8');
  assert.doesNotMatch(view, /Sent to Braintree as/);
  assert.match(view, /<div><dt>Charge type<\/dt><dd id="transaction-source-proof">—<\/dd><\/div>/);
  assert.doesNotMatch(view, /data-audience|Technical value|transaction-source-code/, 'the raw code value is not shown in the Business view');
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

test('the Presenter menu opens the notes in place, the footer keeps only the disclaimer, and the panel is shared', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /<button type="button" aria-controls="presenter-notes" aria-expanded="false">Presenter notes<\/button>/);
  assert.doesNotMatch(header, /#presenter-notes/, 'the menu no longer links to a runner hash');
  for (const label of ['Readiness check', 'Routing rules', 'Reset demo']) {
    assert.match(header, new RegExp(`>${label}<`), label);
  }

  const footer = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), 'utf8');
  assert.match(footer, /No real money moves\./);
  assert.doesNotMatch(footer, /Back to Activity/, 'the header and the logo already cover Activity');
  assert.match(footer, /\{\{> console\/presenter-notes\}\}/);

  const notes = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'presenter-notes.hbs'), 'utf8');
  assert.match(notes, /<aside id="presenter-notes"[^>]*\bhidden>/);
  assert.match(notes, /<button id="presenter-notes-close" class="secondary-button" type="button">/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'views', 'demo.hbs'), 'utf8'), /id="presenter-notes"/, 'the runner no longer carries its own copy');
});

test('the presenter notes name no currency codes, run the lead presets in order, and drop the billing note', () => {
  const notes = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'presenter-notes.hbs'), 'utf8');
  assert.doesNotMatch(notes, /\b(GBP|EUR|USD)\b/, 'no currency codes in the notes');

  const running = notes.match(/<h3>Running order<\/h3>[\s\S]*?<ol class="presenter-notes-list">([\s\S]*?)<\/ol>/);
  assert.ok(running, 'the running order list exists');
  const items = [...running[1].matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
  assert.equal(items.length, 4);
  assert.match(items[0], /home one-time purchase/);
  assert.match(items[1], /bank check/);
  assert.match(items[2], /^PayPal:/);
  assert.match(items[3], /^Recurring billing:/);
  assert.match(notes, /This Sandbox may have fewer than four/);
  assert.match(notes, /With no bank check route, bank decline takes the fourth lead slot/);
  assert.match(notes, /With no PayPal route, the PayPal item is left out and recurring billing moves up/);
  assert.match(notes, /With neither a bank check nor PayPal, the lead presets are the home purchase, recurring billing and bank decline, in that order/);
  assert.doesNotMatch(notes, /The four lead presets/);
  assert.match(notes, /Under More payment types: bank decline/);

  assert.doesNotMatch(notes, /billing models|Billing models|linked from the presenter bar/i, 'the stale billing note is gone');
  assert.match(notes, /<h3>Also available<\/h3>/);
  assert.match(notes, /\{\{#each \(alsoAvailableEntries\)\}\}/);
});

test('the notes panel renders in the footer of every console page, with Also available from the story data', async () => {
  const { createViewEngine } = require('../view-engine');
  const { ALSO_AVAILABLE } = require('../presentation/story');
  const template = createViewEngine();
  const footer = await template.render(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), {});
  assert.match(footer, /<aside id="presenter-notes" class="presenter-notes"[^>]*hidden>/);
  for (const entry of ALSO_AVAILABLE) {
    assert.ok(footer.includes(entry.name.replace(/&/g, '&amp;')), `Also available lists ${entry.name}`);
  }

  // Error pages get no res.locals, so the panel must not depend on them.
  const errorHtml = await template.render(path.join(ROOT, 'views', 'error.hbs'), {
    layout: false, title: 'x', heading: 'x', message: 'y', action: { label: 'Back to Activity', href: '/demo/log' },
  });
  assert.equal((errorHtml.match(/id="presenter-notes"/g) || []).length, 1, 'one panel on the error page');
  assert.match(errorHtml, /<aside id="presenter-notes"/);
});

// A small DOM for the shared console script. It records listeners so the
// tests can fire them, and it answers only the selectors common.js asks for.
const ORIGIN = 'http://merchant.test';
function elementStub(attributes = {}) {
  const listeners = {};
  const node = {
    attributes: { ...attributes },
    hidden: false,
    focused: 0,
    getAttribute(name) { return Object.hasOwn(node.attributes, name) ? node.attributes[name] : null; },
    setAttribute(name, value) { node.attributes[name] = String(value); },
    removeAttribute(name) { delete node.attributes[name]; },
    hasAttribute(name) { return Object.hasOwn(node.attributes, name); },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, event) { for (const fn of listeners[type] || []) fn(event); },
    focus() { node.focused += 1; },
    closest: () => null,
  };
  return node;
}

function loadConsolePage({ selectors = {}, byId = {}, local = {}, hash = '', pathname = '/demo/log' } = {}) {
  const documentListeners = {};
  const windowListeners = {};
  const doc = {
    documentElement: Object.assign(elementStub(), { classList: { add() {}, remove() {}, contains: () => false } }),
    addEventListener(type, fn) { (documentListeners[type] ||= []).push(fn); },
    fire(type, event) { for (const fn of documentListeners[type] || []) fn(event); },
    querySelector: (selector) => (selectors[selector] || [])[0] || null,
    querySelectorAll: (selector) => selectors[selector] || [],
    getElementById: (id) => byId[id] || null,
  };
  const location = { origin: ORIGIN, pathname, search: '', hash };
  const replaced = [];
  const target = {
    document: doc,
    location,
    URL,
    localStorage: memoryStorage(local),
    sessionStorage: memoryStorage(),
    history: {
      replaceState(_state, _title, url) { replaced.push(url); location.hash = ''; },
    },
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
  };
  const context = loadCommonScript(target);
  return {
    context,
    doc,
    location,
    replaced,
    fireWindow(type, event) { for (const fn of windowListeners[type] || []) fn(event); },
  };
}

function storefrontLink(href = '/') {
  return elementStub({ href, target: 'merchant-storefront', 'data-storefront-return': '' });
}

test('the console names its window merchant-console only where the storefront return link is', () => {
  const consolePage = loadConsolePage({ selectors: { '[data-storefront-return]': [storefrontLink()] } });
  consolePage.doc.fire('DOMContentLoaded');
  assert.equal(consolePage.context.name, 'merchant-console');

  // common.js also loads on storefront pages, which name their own window.
  const storefront = loadConsolePage({});
  storefront.doc.fire('DOMContentLoaded');
  assert.notEqual(storefront.context.name, 'merchant-console');
});

test('the stored storefront path is kept only when it names a page on this site outside the console and API', () => {
  const { context } = loadConsolePage({});
  const safe = context.MerchantDemo.safeStorefrontPath;

  const kept = {
    '/cart?x=1': '/cart?x=1',
    '/': '/',
    '/devices': '/devices',
    '/demos': '/demos',
    '/plans/basic?tab=1': '/plans/basic?tab=1',
  };
  for (const [input, output] of Object.entries(kept)) assert.equal(safe(input), output, input);

  const rejected = [
    '//evil',
    '/\\evil',
    '/\t/evil',
    '/demo/log',
    '/DEMO/log',
    '/api/x',
    '/health',
    'https://evil',
    '',
    null,
    undefined,
    42,
    '/cart/../demo/log',
  ];
  for (const input of rejected) assert.equal(safe(input), '/', JSON.stringify(input));
});

test('the storefront link follows the stored path on load, on click and when another tab records a page', () => {
  const link = storefrontLink();
  const page = loadConsolePage({
    selectors: { '[data-storefront-return]': [link] },
    local: { 'merchantCo.storefrontPath': '/cart?x=1' },
  });
  page.doc.fire('DOMContentLoaded');
  assert.equal(link.getAttribute('href'), '/cart?x=1', 'refreshed on load');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '/plans');
  page.doc.fire('click', { target: { closest: (selector) => (selector === '[data-storefront-return]' ? link : null) } });
  assert.equal(link.getAttribute('href'), '/plans', 'refreshed on click, before the browser follows it');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '//evil');
  page.fireWindow('storage', { key: 'merchantCo.storefrontPath' });
  assert.equal(link.getAttribute('href'), '/', 'a poisoned path falls back to the home page');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '/devices');
  page.fireWindow('storage', { key: 'merchantCo.consoleView' });
  assert.equal(link.getAttribute('href'), '/', 'other keys do not change the link');
  page.fireWindow('storage', { key: null });
  assert.equal(link.getAttribute('href'), '/devices', 'a cleared store refreshes the link');
});

function notesPage(options = {}) {
  const panel = elementStub({ id: 'presenter-notes', tabindex: '-1' });
  panel.hidden = true;
  const close = elementStub({ id: 'presenter-notes-close' });
  const menu = elementStub({ open: '' });
  const opener = elementStub({ 'aria-controls': 'presenter-notes', 'aria-expanded': 'false' });
  opener.closest = (selector) => (selector === 'details' ? menu : null);
  const page = loadConsolePage({
    ...options,
    selectors: { '[aria-controls="presenter-notes"]': [opener] },
    byId: { 'presenter-notes': panel, 'presenter-notes-close': close },
  });
  return { ...page, panel, close, menu, opener };
}

test('the presenter notes open in place from the menu, close on Escape, and return focus to the button', () => {
  const page = notesPage();
  page.doc.fire('DOMContentLoaded');
  assert.equal(page.panel.hidden, true, 'closed on a plain load');

  page.opener.fire('click', { currentTarget: page.opener });
  assert.equal(page.panel.hidden, false, 'the menu opens the panel');
  assert.equal(page.panel.focused, 1, 'the panel takes focus');
  assert.equal(page.opener.getAttribute('aria-expanded'), 'true');
  assert.equal(page.menu.hasAttribute('open'), false, 'the Presenter menu closes behind it');

  page.doc.fire('keydown', { key: 'Escape' });
  assert.equal(page.panel.hidden, true, 'Escape closes the panel');
  assert.equal(page.opener.getAttribute('aria-expanded'), 'false');
  assert.equal(page.opener.focused, 1, 'focus returns to the button');
});

test('the presenter notes close from their own button, clear the hash, and return focus', () => {
  const page = notesPage({ hash: '#presenter-notes' });
  page.doc.fire('DOMContentLoaded');
  assert.equal(page.panel.hidden, false, 'the hash opens the panel on load');

  page.close.fire('click', {});
  assert.equal(page.panel.hidden, true);
  assert.deepEqual(page.replaced, ['/demo/log'], 'the hash is cleared, keeping the path');
  assert.equal(page.location.hash, '');
  assert.equal(page.opener.focused, 0, 'no opener was recorded for a hash open, so focus stays put');

  page.opener.fire('click', { currentTarget: page.opener });
  assert.equal(page.panel.hidden, false, 'the menu opens it again after the hash is cleared');
});

test('the presenter notes open when the hash changes on the same page', () => {
  const page = notesPage({});
  page.doc.fire('DOMContentLoaded');
  page.location.hash = '#presenter-notes';
  page.fireWindow('hashchange', {});
  assert.equal(page.panel.hidden, false);
});
