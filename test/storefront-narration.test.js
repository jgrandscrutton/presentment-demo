const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const session = require('express-session');
const { createPaymentStore } = require('../services/payment-store');
const { createBillingService } = require('../services/billing-service');
const createStorefrontPaymentRouter = require('../routes/storefront-payment');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// A tiny stand-in for DOM elements: enough for the storefront scripts to run without a browser.
function fakeElement({ dataset = {}, query = {} } = {}) {
  const attributes = {};
  return {
    dataset: { ...dataset }, query, attributes, children: [], listeners: {},
    hidden: false, disabled: false, checked: false, value: '', textContent: '', className: '', style: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute(name, value) { attributes[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
    removeAttribute(name) { delete attributes[name]; },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    appendChild(child) { this.children.push(child); return child; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    querySelector(selector) { return query[selector] || null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    focus() {}, reportValidity() { return true; }, remove() {},
  };
}

// Runs the storefront payment script for one page kind. Braintree, PayPal and fetch are stubs that record calls.
async function runStorefrontPayment({ kind, returningPayPal = false, returningCustomer = returningPayPal, withContainer = true }) {
  const paypalCheckoutOptions = [];
  const sdkOptions = [];
  const buttons = [];
  const narrations = [];
  const requests = [];
  const root = fakeElement();
  const container = fakeElement({ dataset: { kind, deviceId: 'device-1', planId: 'plan-1' }, query: { '[data-paypal-buttons]': root } });
  const document = fakeElement();
  document.body = fakeElement({ dataset: {} });
  document.createElement = () => fakeElement();
  document.querySelector = selector => (selector === '[data-storefront-payment]' && withContainer ? container : null);
  // A page without a payment container still has a Pay Later message slot (the site-wide strip).
  const messageSlot = fakeElement({ dataset: {} });
  document.querySelectorAll = selector => (!withContainer && String(selector).includes('data-paylater') ? [messageSlot] : []);
  const context = {
    console, Promise, Map, Set, JSON, Number, String, Object, Array, Date, Error, RegExp, Math,
    setTimeout, clearTimeout, location: { protocol: 'http:' },
    document,
    fetch: async (url, options = {}) => {
      requests.push({ url, body: options.body ? JSON.parse(options.body) : undefined });
      const bodies = {
        '/api/storefront/quote': { id: 'quote-1', amount: '10.00', currency: 'GBP', paymentOptions: {}, consentText: '' },
        '/api/storefront/client-token': { clientToken: 'token', environment: 'TEST', returningCustomer, returningPayPal },
        '/api/billing': { methods: [] },
      };
      return { ok: true, json: async () => bodies[url] || {} };
    },
    MerchantNarration: { step: step => narrations.push(step) },
    braintree: {
      client: { create: async () => ({}) },
      paypalCheckout: {
        create: async options => {
          paypalCheckoutOptions.push(options);
          return { loadPayPalSDK: async options => { sdkOptions.push(options); }, createPayment: async () => 'x', tokenizePayment: async () => ({ nonce: 'n' }) };
        },
      },
    },
    paypal: {
      FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
      Buttons: options => { buttons.push(options.fundingSource); return { isEligible: () => true, render: async () => {} }; },
    },
  };
  context.window = context;
  context.braintree.hostedFields = undefined;
  vm.createContext(context);
  vm.runInContext(read('public/scripts/storefront-payment.js'), context);
  for (let tick = 0; tick < 20; tick += 1) await new Promise(resolve => setImmediate(resolve));
  return { paypalCheckoutOptions, sdkOptions, buttons, narrations, requests };
}

test('the returning PayPal option is passed on one-time pages only, and only when the server flags a saved PayPal account', async () => {
  const device = await runStorefrontPayment({ kind: 'device', returningPayPal: true });
  assert.equal(device.paypalCheckoutOptions.length, 1);
  assert.equal(device.paypalCheckoutOptions[0].autoSetDataUserIdToken, true);
  const basket = await runStorefrontPayment({ kind: 'cart', returningPayPal: true });
  assert.equal(basket.paypalCheckoutOptions[0].autoSetDataUserIdToken, true);
  const noSaved = await runStorefrontPayment({ kind: 'device', returningPayPal: false });
  assert.equal(noSaved.paypalCheckoutOptions[0].autoSetDataUserIdToken, undefined);
});

test('Vault pages never receive the returning PayPal option, even when the server flags a saved account', async () => {
  for (const kind of ['plan', 'demo']) {
    const page = await runStorefrontPayment({ kind, returningPayPal: true });
    assert.equal(page.paypalCheckoutOptions[0].autoSetDataUserIdToken, undefined, kind);
    assert.deepEqual(page.sdkOptions[0].vault, true, kind);
    assert.equal(page.buttons.includes('paylater'), false, `${kind} keeps Pay Later off`);
  }
});

test('one-time pages keep Pay Later and the GB buyer country exactly as before', async () => {
  const page = await runStorefrontPayment({ kind: 'device', returningPayPal: true });
  assert.equal(page.sdkOptions[0].currency, 'GBP');
  assert.equal(page.sdkOptions[0]['enable-funding'], 'paylater');
  assert.deepEqual(page.buttons, ['paypal', 'paylater']);
});

test('the returning PayPal SDK load carries no amount in dataAttributes, on any page kind (decision: the amount is sent at click time)', async () => {
  for (const kind of ['device', 'cart', 'plan', 'demo']) {
    const page = await runStorefrontPayment({ kind, returningPayPal: true });
    assert.equal(page.sdkOptions.length, 1, kind);
    assert.equal(page.sdkOptions[0].dataAttributes, undefined, `${kind} must not send dataAttributes`);
    assert.equal(page.sdkOptions[0].amount, undefined, `${kind} must not send a stale amount in the SDK options`);
  }
  const source = read('public/scripts/storefront-payment.js');
  assert.match(source, /No amount in the SDK dataAttributes, by decision/);
  assert.match(source, /wallet\.createPayment\(activeQuote\.paymentOptions\)/);
  assert.doesNotMatch(source, /dataAttributes\s*:/, 'no dataAttributes option is ever passed to the SDK');
});

test('the drawer hears only real events: token, PayPal and Pay Later ready, and the returning customer step', async () => {
  const returning = await runStorefrontPayment({ kind: 'device', returningPayPal: true });
  const titles = returning.narrations.map(step => step.title);
  assert.deepEqual(titles, ['Payment connection ready', 'PayPal ready', 'Returning PayPal customer', 'Pay Later available']);
  const token = returning.narrations[0];
  assert.equal(token.business, 'Connected to Braintree for a returning customer.');
  assert.equal(token.technical, 'clientToken.generate with customerId');

  const plain = await runStorefrontPayment({ kind: 'device', returningPayPal: false });
  assert.deepEqual(plain.narrations.map(step => step.title), ['Payment connection ready', 'PayPal ready', 'Pay Later available']);
  assert.equal(plain.narrations[0].business, 'Connected to Braintree.');
});

test('pages without a payment container add nothing to the drawer, so order confirmation ends on Order confirmed', async () => {
  const page = await runStorefrontPayment({ kind: 'cart', withContainer: false });
  assert.ok(page.requests.some(request => request.url === '/api/storefront/client-token'), 'the token still loads for Pay Later messages');
  assert.deepEqual(page.narrations, []);
});

test('the storefront script runs without the drawer, and the drawer is only ever given real events', async () => {
  const withoutDrawer = await runStorefrontPayment({ kind: 'device', returningPayPal: true });
  assert.ok(withoutDrawer.buttons.length > 0);
  const script = read('public/scripts/storefront-payment.js');
  assert.match(script, /const narrate = step => \{ try \{ window\.MerchantNarration\?\.step\(step\); \} catch/);
  assert.doesNotMatch(script, /MerchantNarration\.step\((?!step\))/, 'every step is passed through narrate()');
});

test('the client token says a returning customer only when the customer exists, and a returning PayPal only with a saved PayPal account', async () => {
  const calls = [];
  const gateway = {
    merchantAccount: { all: callback => callback(null, [{ id: 'gbp', default: true, currencyIsoCode: 'GBP' }]), find: async () => ({ id: 'gbp', currencyIsoCode: 'GBP' }) },
    clientToken: { generate: async options => { calls.push(options); return { clientToken: 'token' }; } },
  };
  const store = createPaymentStore(':memory:');
  const billing = createBillingService({ gateway, store });
  const owner = 'owner-1';
  const serve = async (setup) => {
    const app = express();
    app.use(session({ secret: 'test-only', resave: false, saveUninitialized: false }));
    app.use((req, res, next) => { req.session.billingOwner = owner; next(); });
    app.use(createStorefrontPaymentRouter(gateway, { store, billing }));
    setup();
    const instance = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    try {
      const response = await fetch(`http://127.0.0.1:${instance.address().port}/client-token`);
      return response.json();
    } finally { await new Promise(resolve => instance.close(resolve)); }
  };
  const reset = () => { for (const kind of ['customer', 'method']) for (const record of store.list(kind)) store.db.exec(`DELETE FROM records WHERE kind='${kind}'`); };

  reset();
  let token = await serve(() => {});
  assert.equal(token.returningCustomer, false);
  assert.equal(token.returningPayPal, false);
  assert.equal(calls.at(-1).customerId, undefined);

  reset();
  store.put('customer', owner, owner, { id: 'ps_owner', owner, ready: true });
  token = await serve(() => {});
  assert.equal(token.returningCustomer, true);
  assert.equal(token.returningPayPal, false, 'a customer with no saved PayPal is not a returning PayPal customer');
  assert.equal(calls.at(-1).customerId, 'ps_owner');

  store.put('method', 'card-1', owner, { id: 'card-1', owner, token: 't-card', type: 'CreditCard', label: 'Visa', removed: false });
  token = await serve(() => {});
  assert.equal(token.returningPayPal, false, 'a saved card is not a PayPal account');

  store.put('method', 'pp-1', owner, { id: 'pp-1', owner, token: 't-pp', type: 'PayPalAccount', label: 'PayPal', removed: true });
  token = await serve(() => {});
  assert.equal(token.returningPayPal, false, 'a removed PayPal account does not count');

  store.put('method', 'pp-2', owner, { id: 'pp-2', owner, token: 't-pp2', type: 'PayPalAccount', label: 'PayPal', removed: false });
  token = await serve(() => {});
  assert.equal(token.returningPayPal, true);
  assert.equal(JSON.stringify(token).includes('pp-2'), false, 'no saved-method id reaches the client');
  assert.equal(billing.hasSavedPayPal(owner), true);
  assert.equal(billing.hasSavedPayPal('someone-else'), false);
});

test('the saved-method control lists cards only on one-time pages, and keeps PayPal on Vault pages', () => {
  const script = read('public/scripts/storefront-payment.js');
  assert.match(script, /const oneTime = !recurring && \['device', 'cart'\]\.includes\(container\?\.dataset\.kind\);/);
  assert.match(script, /const methods = oneTime \? saved\.filter\(method => method\.type !== 'PayPalAccount'\) : saved;/);
});

test('the one-time option is gated by the page kind and the server flag, in one place', () => {
  const script = read('public/scripts/storefront-payment.js');
  assert.equal((script.match(/paypalCheckout\.create\(/g) || []).length, 1, 'one PayPal Checkout instance');
  assert.match(script, /const returning = oneTime && tokenData\?\.returningPayPal === true;/);
  assert.match(script, /braintree\.paypalCheckout\.create\(\{ client, \.\.\.\(returning \? \{ autoSetDataUserIdToken: true \} : \{\}\) \}\)/);
});

// The drawer script against a small fake DOM. Each call gets a fresh page; sessionStorage can be shared across pages.
function drawerPage({ payment = false, storage = {}, pathname = '/cart', reducedMotion = false, demo } = {}) {
  const byId = {};
  const toggle = fakeElement();
  toggle.setAttribute('data-narration-toggle', '');
  toggle.focused = false;
  toggle.focus = () => { toggle.focused = true; };
  const closeButton = fakeElement();
  const detailButtons = ['business', 'technical'].map(name => {
    const button = fakeElement();
    button.setAttribute('data-narration-detail', name);
    return button;
  });
  const documentListeners = {};
  const drawer = fakeElement();
  byId['narration-drawer'] = drawer;
  byId['narration-heading'] = fakeElement();
  byId['narration-steps'] = fakeElement();
  byId['narration-empty'] = fakeElement();
  byId['narration-clear'] = fakeElement();
  const document = {
    readyState: 'complete',
    documentElement: fakeElement(),
    getElementById: id => byId[id] || null,
    querySelector: selector => {
      if (selector === '[data-storefront-payment]') return payment ? fakeElement() : null;
      if (selector === '[data-narration-close]') return closeButton;
      return null;
    },
    querySelectorAll: selector => {
      if (selector === '[data-narration-toggle]') return [toggle];
      if (selector === '[data-narration-detail]') return detailButtons;
      return [];
    },
    createElement: () => fakeElement(),
    addEventListener: (type, handler) => { (documentListeners[type] ||= []).push(handler); },
  };
  const sessionStorage = {
    data: { ...storage },
    getItem(key) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null; },
    setItem(key, value) { this.data[key] = String(value); },
  };
  const context = {
    document, sessionStorage, Date, JSON, Array, String, Number, Math, Object, Error, console, location: { pathname },
    matchMedia: query => ({ matches: reducedMotion && query.includes('prefers-reduced-motion'), media: query }),
    MerchantDemo: demo,
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('public/scripts/narration-drawer.js'), context);
  return { api: context.MerchantNarration, drawer, toggle, closeButton, detailButtons, byId, documentListeners, sessionStorage, context };
}

const LOG = 'merchantCo.narrationLog';
const OPEN = 'merchantCo.narrationOpen';
const DETAIL = 'merchantCo.consoleView';
const seedLog = steps => JSON.stringify(steps);

test('the drawer starts closed, and an open choice is remembered across pages in the session', () => {
  const closed = drawerPage();
  assert.equal(closed.drawer.hidden, true);
  assert.equal(closed.toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(closed.sessionStorage.data[OPEN], undefined, 'nothing is stored until the presenter acts');

  closed.api.open();
  assert.equal(closed.drawer.hidden, false);
  assert.equal(closed.sessionStorage.data[OPEN], 'open');
  assert.equal(closed.toggle.getAttribute('aria-expanded'), 'true');

  const nextPage = drawerPage({ storage: closed.sessionStorage.data, pathname: '/checkout/confirmation' });
  assert.equal(nextPage.drawer.hidden, false, 'still open after the redirect');
  nextPage.api.close(false);
  assert.equal(nextPage.sessionStorage.data[OPEN], 'closed');
  assert.equal(drawerPage({ storage: nextPage.sessionStorage.data }).drawer.hidden, true);
});

test('a payment page starts a fresh log, and other pages show the last log read-only', () => {
  const previous = { storage: { [LOG]: seedLog([{ title: 'Old run', business: 'Old', kind: 'done', at: new Date().toISOString() }]) } };
  const payment = drawerPage({ ...previous, payment: true });
  assert.equal(payment.api.readLog().length, 0);
  assert.equal(payment.drawer.getAttribute('data-writable'), 'true');
  assert.equal(payment.byId['narration-clear'].hidden, true, 'nothing to clear yet');

  const confirmed = drawerPage({ storage: { [LOG]: seedLog([{ title: 'Order confirmed', business: 'Your order is confirmed.', kind: 'success', at: new Date().toISOString() }]) }, pathname: '/checkout/confirmation' });
  assert.equal(confirmed.api.readLog().length, 1, 'the redirect continues the log');
  assert.equal(confirmed.drawer.getAttribute('data-writable'), 'false');
  assert.equal(confirmed.byId['narration-clear'].hidden, true, 'read-only pages cannot clear it');
  assert.equal(confirmed.byId['narration-empty'].hidden, true, 'the empty note is hidden when there are steps');
});

test('steps are appended from real calls only, unknown kinds fall back to done, and the log keeps the newest 30', () => {
  const page = drawerPage({ payment: true });
  assert.equal(page.api.step(null), null);
  assert.equal(page.api.step('text'), null);
  assert.equal(page.api.readLog().length, 0, 'nothing appears until a real event');
  page.api.step({ title: 'Card fields ready', business: 'Card details go straight to Braintree.', technical: 'hostedFields.create', kind: 'mystery' });
  const [first] = page.api.readLog();
  assert.equal(first.kind, 'done');
  assert.match(first.at, /^\d{4}-\d{2}-\d{2}T/);
  for (let index = 0; index < 35; index += 1) page.api.step({ title: `Step ${index}`, business: 'Outcome', kind: 'success' });
  const steps = page.api.readLog();
  assert.equal(steps.length, 30);
  assert.equal(steps[0].title, 'Step 5');
  assert.equal(steps.at(-1).title, 'Step 34');
});

test('the newest info step is the current (blue) one, and an earlier info step reads as done', () => {
  const page = drawerPage({ payment: true });
  page.api.step({ title: 'Payment sent to Braintree', business: 'Our server is asking Braintree.', technical: 'transaction.sale', kind: 'info' });
  const list = page.byId['narration-steps'];
  assert.match(list.children[0].className, /is-current/);
  page.api.step({ title: 'Payment approved', business: 'Braintree approved the payment.', kind: 'success' });
  assert.doesNotMatch(list.children[0].className, /is-current/);
  assert.match(list.children[0].className, /is-done/);
  assert.match(list.children[1].className, /is-success/);
  assert.equal(list.children[0].children[1].children[2].textContent, 'transaction.sale', 'the technical line is in the DOM for the Technical view');
});

test('Business is the default for a new session, and only the two known choices are stored', () => {
  const fresh = drawerPage();
  assert.equal(fresh.drawer.getAttribute('data-detail'), 'business');
  assert.equal(fresh.detailButtons[0].getAttribute('aria-pressed'), 'true');
  fresh.api.setDetail('technical');
  assert.equal(fresh.sessionStorage.data[DETAIL], 'technical');
  assert.equal(fresh.drawer.getAttribute('data-detail'), 'technical');
  assert.equal(fresh.detailButtons[1].getAttribute('aria-pressed'), 'true');
  fresh.api.setDetail('console');
  assert.equal(fresh.sessionStorage.data[DETAIL], 'business', 'an unknown value falls back to Business');
  assert.equal(drawerPage({ storage: { [DETAIL]: 'nonsense' } }).drawer.getAttribute('data-detail'), 'business');
});

test('Escape closes the open drawer and returns focus to the toggle', () => {
  const page = drawerPage();
  page.api.open();
  page.toggle.focused = false;
  const keydown = page.documentListeners.keydown[0];
  keydown({ key: 'a' });
  assert.equal(page.drawer.hidden, false, 'other keys do nothing');
  keydown({ key: 'Escape' });
  assert.equal(page.drawer.hidden, true);
  assert.equal(page.toggle.focused, true);
});

test('the drawer is a fixed overlay, so opening it cannot reflow the page', () => {
  const css = read('public/css/narration.css');
  const drawer = css.match(/\.narration-drawer \{([^}]*)\}/);
  assert.ok(drawer, 'the drawer rule exists');
  assert.match(drawer[1], /position: fixed;/);
  assert.match(drawer[1], /width: 340px;/);
  assert.match(drawer[1], /max-width: 90vw;/);
  assert.match(drawer[1], /box-shadow:/);
  assert.doesNotMatch(css, /body \{|\.nav \{|\.container \{/, 'no page-wide rule moves');
  assert.doesNotMatch(css, /margin-(left|right)/);
});

test('the presenter bar toggle opens the drawer on storefront pages, and the script has no console path checks', () => {
  const script = read('routing-demo/public/scripts/console/presenter-bar.js');
  assert.doesNotMatch(script, /\/demo/, 'no branch on the console path');
  assert.doesNotMatch(script, /pathname/, 'the bar does not look at the page path');
  assert.doesNotMatch(script, /aria-current/, 'the bar marks no links as current');
  const build = ({ bar = true } = {}) => {
    const toggleButton = fakeElement();
    const narration = fakeElement();
    let calls = 0;
    const barElement = bar ? {
      querySelector: selector => (selector === '.presenter-toggle' ? toggleButton : selector === '[data-narration-toggle]' ? narration : null),
      querySelectorAll: () => [],
    } : null;
    const document = {
      getElementById: id => (id === 'presenter-bar' ? barElement : null),
      querySelector: () => null,
      documentElement: fakeElement(),
    };
    const context = {
      document, location: { pathname: '/devices/phone' }, console,
      MerchantDemo: { setPresenterBarHidden() {}, applyStoredState() {} },
      MerchantNarration: { toggle: () => { calls += 1; } },
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(script, context);
    return { narration, click: () => narration.listeners.click && narration.listeners.click.forEach(handler => handler()), calls: () => calls };
  };
  const shop = build();
  shop.click();
  assert.equal(shop.calls(), 1, 'the storefront toggle opens the drawer');
  assert.doesNotThrow(() => build({ bar: false }), 'a page without the bar is untouched');
});

test('the presenter bar partial shows the What\'s happening toggle only when the storefront passes the flag', async () => {
  const exphbs = require('express-handlebars');
  const engine = exphbs.create({
    extname: '.hbs',
    defaultLayout: false,
    partialsDir: [
      path.join(ROOT, 'views', 'partials'),
      { dir: path.join(ROOT, 'routing-demo', 'views', 'partials', 'console'), namespace: 'console' },
    ],
  });
  const partials = await engine.getPartials();
  for (const [name, partial] of Object.entries(partials)) engine.handlebars.registerPartial(name, partial);
  const withFlag = engine.handlebars.compile('{{> console/presenter-bar narrationToggle=true}}')({ consoleAvailable: true });
  const withoutFlag = engine.handlebars.compile('{{> console/presenter-bar}}')({ consoleAvailable: true });
  assert.match(withFlag, /class="presenter-narration-toggle" data-narration-toggle aria-controls="narration-drawer" aria-expanded="false">What's happening</);
  assert.doesNotMatch(withoutFlag, /data-narration-toggle/);
  assert.match(withoutFlag, /class="presenter-toggle"/);
});

test('the storefront layout loads the drawer before the payment script, and renders the closed drawer', () => {
  const layout = read('views/layouts/main.hbs');
  assert.match(layout, /<link rel="stylesheet" href="\/css\/narration\.css">/);
  assert.match(layout, /\{\{> console\/presenter-bar narrationToggle=true\}\}/);
  const drawerScript = layout.indexOf('/scripts/narration-drawer.js');
  const paymentScript = layout.indexOf('/scripts/storefront-payment.js" defer');
  assert.ok(drawerScript > 0 && drawerScript < paymentScript, 'drawer first');
  assert.match(layout, /<aside class="narration-drawer" id="narration-drawer"[^>]* hidden>/);
  assert.match(layout, /<ol class="narration-steps" id="narration-steps" aria-live="polite">/);
});

test('the drawer sits below the presenter bar and the shop nav, and caps its height', () => {
  const css = read('public/css/narration.css');
  const drawer = css.match(/\.narration-drawer \{([^}]*)\}/);
  assert.ok(drawer, 'the drawer rule exists');
  assert.match(drawer[1], /top: 140px;/);
  assert.match(drawer[1], /max-height: min\(420px, calc\(100vh - 160px\)\);/);
  assert.match(drawer[1], /width: 340px;/, 'the width stays fixed');
  assert.match(css, /\.presenter-bar-hidden \.narration-drawer \{\s*top: 104px;\s*\}/);
});

test('the presenter bar keeps its title and status, with no links and no current-page marking', () => {
  const exphbs = require('express-handlebars');
  const engine = exphbs.create({
    extname: '.hbs',
    defaultLayout: false,
    partialsDir: [
      path.join(ROOT, 'views', 'partials'),
      { dir: path.join(ROOT, 'routing-demo', 'views', 'partials', 'console'), namespace: 'console' },
    ],
  });
  return engine.getPartials().then(partials => {
    for (const [name, partial] of Object.entries(partials)) engine.handlebars.registerPartial(name, partial);
    const remote = engine.handlebars.compile('{{> console/presenter-bar narrationToggle=true}}')({ consoleAvailable: false });
    const local = engine.handlebars.compile('{{> console/presenter-bar narrationToggle=true}}')({ consoleAvailable: true });
    for (const html of [remote, local]) {
      assert.match(html, /Merchant &amp; Co\. demo/);
      assert.match(html, /Braintree Sandbox/);
      assert.match(html, /What's happening/);
      assert.match(html, /Hide bar/);
      assert.doesNotMatch(html, /<a /, 'the bar has no links');
      assert.doesNotMatch(html, /aria-current/);
      assert.doesNotMatch(html, /presenter-bar-nav|presenter-bar-sep/);
    }
    assert.match(remote, /<span class="presenter-bar-note">The merchant console runs on the presenting computer\.<\/span>/);
    assert.doesNotMatch(local, /presenting computer/, 'the note is for remote viewers only');
    assert.doesNotMatch(local, /Storefront|Merchant console<\/a>/);
  });
});

test('the drawer opens on the left when the page says so, and the default stays on the right', () => {
  const css = read('public/css/narration.css');
  assert.match(css, /\.narration-drawer\[data-drawer-side="left"\] \{\s*left: 16px;\s*right: auto;\s*\}/);
  const layout = read('views/layouts/main.hbs');
  assert.match(layout, /<aside class="narration-drawer" id="narration-drawer" data-detail="business" data-writable="false" aria-labelledby="narration-heading" data-drawer-side="\{\{drawerSide\}\}" hidden>/);
  const base = css.match(/\.narration-drawer \{([^}]*)\}/)[1];
  assert.match(base, /right: 16px;/, 'the base rule is unchanged');
});

test('choosing Business or Technical in the drawer also switches the page audience', () => {
  const calls = [];
  const demo = { setAudience: (doc, audience, target) => calls.push({ audience, hasDocument: Boolean(doc), target }) };
  const page = drawerPage({ demo });
  page.api.setDetail('technical');
  assert.equal(calls.length >= 1, true);
  const last = calls.at(-1);
  assert.equal(last.audience, 'technical');
  assert.equal(last.hasDocument, true);
  assert.ok(last.target && last.target.MerchantNarration, 'the helper gets the window, where the drawer lives');
  page.api.setDetail('business');
  assert.equal(calls.at(-1).audience, 'business');
});

test('the drawer still works on a page without the shared helper', () => {
  const page = drawerPage();
  assert.doesNotThrow(() => page.api.setDetail('technical'));
  assert.equal(page.drawer.getAttribute('data-detail'), 'technical');
});

test('a new step scrolls the open panel to the newest step, and a closed panel does not scroll', () => {
  const page = drawerPage({ payment: true });
  const scrolls = [];
  page.drawer.scrollTo = options => scrolls.push(options);
  page.api.step({ title: 'Closed step', business: 'Nothing is shown.', kind: 'done' });
  assert.equal(scrolls.length, 0, 'a closed panel does not scroll');

  page.api.open();
  page.api.step({ title: 'Bank check passed', business: 'The bank confirmed the shopper.', kind: 'success' });
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].behavior, 'smooth');
  assert.equal(typeof scrolls[0].top, 'number');
  assert.ok(scrolls[0].top >= 0, 'never scrolls above the top');
});

test('reduced motion moves the panel to the new step without animation', () => {
  const page = drawerPage({ payment: true, reducedMotion: true });
  const scrolls = [];
  page.drawer.scrollTo = options => scrolls.push(options);
  page.api.open();
  page.api.step({ title: 'Bank check passed', business: 'The bank confirmed the shopper.', kind: 'success' });
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].behavior, 'auto');
});

test('Close with the mouse leaves focus where it is, and Close from the keyboard returns it to the toggle', () => {
  const mouse = drawerPage();
  mouse.api.open();
  mouse.closeButton.listeners.click[0]({ detail: 1 });
  assert.equal(mouse.drawer.hidden, true);
  assert.equal(mouse.toggle.focused, false, 'no focus ring is drawn on the toggle after a mouse click');

  const keyboard = drawerPage();
  keyboard.api.open();
  keyboard.closeButton.listeners.click[0]({ detail: 0 });
  assert.equal(keyboard.drawer.hidden, true);
  assert.equal(keyboard.toggle.focused, true, 'keyboard users keep their place');
});

test('the presenter bar toggle shows its ring for keyboard focus only', () => {
  const css = read('public/css/narration.css');
  assert.match(css, /\.presenter-narration-toggle:focus-visible \{/);
  assert.doesNotMatch(css, /presenter-narration-toggle:focus(?!-visible)/, 'no plain :focus ring');
});

test('the drawer has no stage tracker, request and response blocks, or Technical width change', () => {
  const script = read('public/scripts/narration-drawer.js');
  const css = read('public/css/narration.css');
  assert.doesNotMatch(script, /setStage|redact|technicalOnly|narration-stage|narration-raw|narration-compare/);
  assert.doesNotMatch(css, /narration-stages|narration-stage|narration-raw|narration-pre|narration-compare/);
  assert.doesNotMatch(css, /data-detail="technical"\] \{/, 'Technical view keeps the same width');
  assert.match(css, /\.narration-drawer \{[^}]*width: 340px;/);
});
