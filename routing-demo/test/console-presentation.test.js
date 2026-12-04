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
  assert.match(notFoundBody, /Back to Activity/);
  assert.match(notFoundBody, /class="routing-demo"/);
  assert.match(notFoundBody, /Open the storefront<span class="visually-hidden"> \(leaves the console\)<\/span>/);

  const unavailable = await fetch(`${base}/demo/broken`, { headers: html });
  assert.equal(unavailable.status, 503);
  const unavailableBody = await unavailable.text();
  assert.match(unavailableBody, /gateway is unavailable/);
  assert.match(unavailableBody, /Back to Activity/);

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

test('the Business / Technical choice lasts for the browser session, defaults to Business, and validates input', () => {
  const storage = memoryStorage();
  const doc = fakeDocument();
  const context = loadCommonScript({ sessionStorage: storage, localStorage: memoryStorage(), document: doc });
  const demo = context.MerchantDemo;

  assert.equal(demo.getAudience(context), 'business', 'business is the default');
  demo.setAudience(doc, 'technical', context);
  assert.equal(doc.attributes['data-audience'], 'technical');
  assert.equal(storage.data[demo.AUDIENCE_KEY], 'technical');
  assert.equal(demo.getAudience(context), 'technical');

  assert.throws(() => demo.setAudience(doc, "admin", context), { name: "RangeError" });
  assert.equal(demo.getAudience(context), 'technical', 'invalid input is ignored');
});

test('a choice for this session is applied before the page is shown, even without a DOM', () => {
  const session = memoryStorage({ 'merchantCo.consoleView': 'technical', 'merchantCo.presenterBar': 'hidden' });
  const doc = fakeDocument();
  loadCommonScript({ sessionStorage: session, localStorage: memoryStorage(), document: doc });

  assert.equal(doc.attributes['data-audience'], 'technical');
  assert.equal(doc.classes.has('presenter-bar-hidden'), true);

  // A new session starts on Business with the bar shown, even when an older
  // browser store (localStorage) says Technical and hidden. Both choices use sessionStorage.
  const newSession = fakeDocument();
  loadCommonScript({
    sessionStorage: memoryStorage(),
    localStorage: memoryStorage({ 'merchantCo.consoleView': 'technical', 'merchantCo.presenterBar': 'hidden' }),
    document: newSession,
  });
  assert.equal(newSession.attributes['data-audience'], 'business', 'a new session starts on Business');
  assert.equal(newSession.classes.has('presenter-bar-hidden'), false, 'a new session shows the presenter bar');

  const headless = loadCommonScript({});
  assert.equal(headless.MerchantDemo.getAudience(headless), 'business', 'works with blocked storage');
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

test('the console header offers both views as buttons with pressed state', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /data-audience-option="business"[^>]*aria-pressed="true"/);
  assert.match(header, /data-audience-option="technical"[^>]*aria-pressed="false"/);
  assert.match(header, /aria-label="Detail level"/);

  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'audience.css'), 'utf8');
  assert.match(css, /html:not\(\[data-audience="technical"\]\) \[data-audience="technical"\]\s*{\s*display: none/);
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
  assert.match(header, /href="\/demo\/payments"/);
  assert.doesNotMatch(header, /href="\/demo#runner"/);
  assert.doesNotMatch(header, /href="\/demo"[^>]*>Run a payment/);
  assert.doesNotMatch(header, />Start here</, 'the Start here hub is retired');
  assert.match(header, /<a class="brand" href="\/demo\/log">/, 'the logo opens Activity');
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
  assert.match(bar, /href="\/">Storefront/);
  assert.match(bar, /href="\/demo\/log">Merchant console/);
  assert.match(bar, /Braintree Sandbox/);
  assert.match(bar, /aria-expanded="true">Hide bar/);
  assert.doesNotMatch(bar, /class="routing-demo"|site-header/);

  // Viewers who cannot reach the console (tunnel, LAN) get no dead console links.
  const remote = template({ consoleAvailable: false }).replace(/<script>[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(remote, /href="\/demo/);
  assert.match(remote, /href="\/">Storefront/);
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

test('the forbidden page marks its storefront link as leaving the console', () => {
  for (const view of ['error.hbs', 'forbidden.hbs']) {
    const source = fs.readFileSync(path.join(ROOT, 'views', view), 'utf8');
    assert.match(source, /href="\/">Open the storefront<span class="visually-hidden"> \(leaves the console\)<\/span>/, view);
  }
});

test('the storefront explains Apple Pay in Safari only while Apple Pay is not offered, and names no browser it cannot verify', () => {
  const script = fs.readFileSync(path.join(ROOT, '..', 'public', 'scripts', 'storefront-payment.js'), 'utf8');
  assert.match(script, /if \(!results\[3\]\.value\) notes\.push\('Apple Pay appears in Safari on Apple devices, on secure \(HTTPS\) pages\.'\);/);
  assert.match(script, /if \(!results\[4\]\.value\) notes\.push\('Google Pay appears in supported browsers when enabled for this store\.'\);/);
  assert.doesNotMatch(script, /Apple Pay and Google Pay appear on supported devices/);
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

test('the selected Business / Technical chip follows the html data-audience attribute, not aria-pressed', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'audience.css'), 'utf8');
  assert.match(css, /html\[data-audience="business"\] \[data-audience-option="business"\],\s*html\[data-audience="technical"\] \[data-audience-option="technical"\] \{/);
  assert.doesNotMatch(css, /aria-pressed="true"\]/, 'the chip no longer depends on aria-pressed');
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
  for (const file of ['tokens.css', 'base.css', 'audience.css']) {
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
  assert.match(header, /<a class="header-storefront" href="\/">[\s\S]*Storefront[\s\S]*\(leaves the console\)/);
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const rule = css.match(/\.header-storefront \{([^}]*)\}/);
  assert.ok(rule && /background: var\(--color-accent\)/.test(rule[1]), 'it is a filled button');
  assert.match(rule[1], /min-height: 44px/);
  assert.doesNotMatch(css, /\.header-storefront \{\s*display: none;/, 'it is never hidden on narrow screens');
});
