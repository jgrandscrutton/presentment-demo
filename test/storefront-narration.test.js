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
  // The wrapper passes each step on, after redactStep (P2's redaction of request and response).
  assert.match(script, /const narrate = step => \{ try \{ window\.MerchantNarration\?\.step\((?:redactStep\(step\)|step)\); \} catch/);
  assert.doesNotMatch(script, /MerchantNarration\.step\((?!step\)|redactStep\(step\)\))/, 'every step is passed through narrate()');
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
function drawerPage({ payment = false, storage = {}, pathname = '/cart', reducedMotion = false } = {}) {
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
  byId['narration-stage-list'] = fakeElement();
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

test('a payment page starts a fresh journey only when none is stored, and other pages show the stored one read-only', () => {
  const none = drawerPage({ payment: true });
  assert.equal(none.api.readLog().length, 0);
  assert.equal(none.drawer.getAttribute('data-writable'), 'true');
  assert.equal(none.byId['narration-clear'].hidden, true, 'nothing to clear yet');

  // A stored journey that has not finished carries on across a payment page load.
  const stored = { [LOG]: seedLog([{ title: 'Old run', business: 'Old', kind: 'done', at: new Date().toISOString() }]) };
  const carried = drawerPage({ storage: stored, payment: true });
  assert.equal(carried.api.readLog().length, 1, 'the journey is kept across a payment page load');
  assert.equal(carried.byId['narration-clear'].hidden, false, 'Clear is offered on a payment page');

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

test('the presenter bar toggle opens the drawer on storefront pages and does nothing on console pages', () => {
  const script = read('routing-demo/public/scripts/console/presenter-bar.js');
  const build = (pathname, { bar = true } = {}) => {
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
      document, location: { pathname }, console,
      MerchantDemo: { setPresenterBarHidden() {}, applyStoredState() {} },
      MerchantNarration: { toggle: () => { calls += 1; } },
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(script, context);
    return { narration, click: () => narration.listeners.click && narration.listeners.click.forEach(handler => handler()), calls: () => calls };
  };
  const shop = build('/devices/phone');
  shop.click();
  assert.equal(shop.calls(), 1, 'the storefront toggle opens the drawer');
  const consolePage = build('/demo/payments');
  consolePage.click();
  assert.equal(consolePage.calls(), 0, 'inert on console pages');
  assert.doesNotThrow(() => build('/demo', { bar: false }), 'a page without the bar is untouched');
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
  // Start here is gone; the console link opens the Activity log.
  assert.doesNotMatch(withFlag, /Start here/);
  assert.match(withFlag, /href="\/demo\/log">Merchant console</);
  assert.match(withFlag, /href="\/">Storefront</);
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

test('the Storefront link is current only when no other presenter bar link matches the page', () => {
  const script = read('routing-demo/public/scripts/console/presenter-bar.js');
  const linkFor = href => {
    const attributes = {};
    return { href, pathname: href, attributes,
      getAttribute: name => (name === 'href' ? href : Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null),
      setAttribute: (name, value) => { attributes[name] = String(value); } };
  };
  const currentMarks = pathname => {
    const links = ['/', '/demo', '/demo/payments', '/basic', '/billing'].map(linkFor);
    const bar = { querySelector: () => fakeElement(), querySelectorAll: () => links };
    const document = {
      getElementById: id => (id === 'presenter-bar' ? bar : null),
      querySelector: () => null,
      documentElement: fakeElement(),
    };
    const context = { document, location: { pathname }, console, MerchantDemo: { setPresenterBarHidden() {}, applyStoredState() {} } };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(script, context);
    return Object.fromEntries(links.map(link => [link.href, link.attributes['aria-current'] ?? null]));
  };
  assert.deepEqual(currentMarks('/devices/phone'), { '/': 'true', '/demo': null, '/demo/payments': null, '/basic': null, '/billing': null });
  assert.deepEqual(currentMarks('/basic'), { '/': null, '/demo': null, '/demo/payments': null, '/basic': 'page', '/billing': null });
  assert.equal(currentMarks('/')['/'], 'page');
});

// ---- Developer panel: redaction, stage tracker, endpoints, requests and responses ----

const STAGE = 'merchantCo.narrationStage';
// Objects built inside the vm context have another realm's prototypes, so compare through JSON.
const plain = value => JSON.parse(JSON.stringify(value));
const STAGE_KEYS = ['product', 'basket', 'checkout', 'payment-details', 'authentication', 'authorisation', 'confirmation'];

test('redact masks nonces, client tokens, device data, emails and card numbers, and never keeps a CVV', () => {
  const { api } = drawerPage({ payment: true });
  assert.equal(api.redact('tokencc_bh_abcdef_ghijkl_mnopqr_stuvwx_4f2a'), 'tokencc_…4f2a');
  const token = `eyJ${'a'.repeat(2181)}`;
  assert.equal(token.length, 2184);
  assert.equal(api.redact({ clientToken: token }).clientToken, '[client token, 2,184 characters]');
  assert.equal(api.redact(token), '[client token, 2,184 characters]');
  assert.equal(api.redact({ clientToken: '[2184 characters]' }).clientToken, '[2184 characters]', 'placeholders stay as they are');
  assert.equal(api.redact({ deviceData: '{"correlation_id":"abc"}' }).deviceData, '[device data collected]');
  assert.equal(api.redact({ email: 'tom.smith@example.com' }).email, 't***@example.com');
  assert.equal(api.redact('Receipt to tom.smith@example.com'), 'Receipt to t***@example.com');
  assert.equal(api.redact({ number: '4000000000002701' }).number, '400000******2701');
  assert.equal(api.redact('card 4000 0000 0000 2701 used'), 'card 400000******2701 used');
  assert.equal(api.redact({ cvv: '123' }).cvv, '[not shown]');
  assert.equal(JSON.stringify(api.redact({ cvv: '123', securityCode: '456' })).includes('123'), false);
  const nested = api.redact({
    transaction: { paymentMethodNonce: 'tokencc_bh_x_y_z_1111_2222', creditCard: { number: '4000000000002503', bin: '400000', last4: '2503' } },
    items: [{ email: 'a@b.co' }],
  });
  assert.equal(nested.transaction.paymentMethodNonce, 'tokencc_…2222');
  assert.equal(nested.transaction.creditCard.number, '400000******2503');
  assert.equal(nested.transaction.creditCard.last4, '2503', 'the last four digits stay');
  assert.equal(nested.items[0].email, 'a***@b.co');
});

test('redact is safe to run twice, so a value redacted by a caller and again by the panel reads the same', () => {
  const { api } = drawerPage({ payment: true });
  const sample = { nonce: 'tokencc_bh_a_b_c_d_4f2a', email: 'tom@example.com', number: '4000000000002701', cvv: '123', clientToken: `eyJ${'b'.repeat(300)}` };
  const once = api.redact(sample);
  assert.deepEqual(api.redact(once), once);
});

test('step keeps the endpoint and a redacted request and response, even when a caller forgets to redact', () => {
  const page = drawerPage({ payment: true });
  const entry = page.api.step({
    title: 'Card details secured',
    business: 'Card details were turned into a one-time token.',
    technical: 'hostedFields.tokenize',
    kind: 'done',
    endpoint: 'hostedFields.tokenize()',
    request: { fields: { number: { prefill: '4000000000002701' } } },
    response: { type: 'CreditCard', nonce: 'tokencc_bh_a_b_c_d_9999', details: { bin: '400000', last4: '2701' }, email: 'tom@example.com' },
  });
  assert.equal(entry.endpoint, 'hostedFields.tokenize()');
  assert.equal(entry.request.fields.number.prefill, '400000******2701');
  assert.equal(entry.response.nonce, 'tokencc_…9999');
  assert.equal(entry.response.email, 't***@example.com');
  assert.equal(entry.response.details.last4, '2701');
  const stored = page.sessionStorage.data[LOG];
  assert.doesNotMatch(stored, /bh_a_b_c_d|4000000000002701|tom@example/, 'nothing raw reaches storage');
});

test('setStage marks earlier stages done, skipped ones as skipped, and the current stage; it survives a redirect', () => {
  const page = drawerPage({ payment: true });
  assert.deepEqual(plain(page.api.readStage()), { current: null, skipped: [] });
  for (const key of STAGE_KEYS) assert.ok(page.api.setStage(key), key);
  assert.equal(page.api.setStage('nope'), null, 'unknown stages are ignored');
  page.api.setStage('product');
  page.api.setStage('payment-details', { skipped: ['basket', 'checkout', 'not-a-stage'] });
  assert.deepEqual(plain(page.api.readStage()), { current: 'payment-details', skipped: ['basket', 'checkout'] });

  const list = page.byId['narration-stage-list'];
  const classes = list.children.map(item => item.className);
  assert.equal(list.children.length, 7);
  assert.match(classes[0], /is-done/);
  assert.match(classes[1], /is-skipped/);
  assert.match(classes[2], /is-skipped/);
  assert.match(classes[3], /is-current/);
  assert.match(classes[4], /is-pending/);
  assert.equal(list.children[3].getAttribute('aria-current'), 'step');
  assert.equal(list.children[1].children[0].textContent, 'Basket');
  assert.equal(list.children[1].children[1].textContent, 'skipped');

  page.api.setStage('authentication');
  assert.deepEqual(plain(page.api.readStage().skipped), ['basket', 'checkout'], 'skipped stages are kept until a new list is given');

  const confirmation = drawerPage({ storage: page.sessionStorage.data, pathname: '/checkout/confirmation' });
  assert.deepEqual(plain(confirmation.api.readStage()), { current: 'authentication', skipped: ['basket', 'checkout'] });
  const carriedPayment = drawerPage({ storage: page.sessionStorage.data, payment: true });
  assert.deepEqual(plain(carriedPayment.api.readStage()), { current: 'authentication', skipped: ['basket', 'checkout'] }, 'an unfinished journey keeps its tracker on a payment page');
});

test('a step can move the tracker, for example straight to 3D Secure on an express payment', () => {
  const page = drawerPage({ payment: true });
  page.api.setStage('product');
  page.api.step({ title: 'Bank check passed', business: 'The bank confirmed the shopper.', kind: 'success', stage: 'authentication' });
  assert.equal(page.api.readStage().current, 'authentication');
  assert.equal(page.api.readLog().length, 1);
});

test('the 3D Secure step shows Expected beside Braintree returned, and says plainly when they differ', () => {
  const page = drawerPage({ payment: true });
  page.api.step({ title: 'Bank check passed', business: 'The bank confirmed the shopper.', kind: 'success', expected: 'Pass', returned: 'Pass' });
  page.api.step({ title: 'Bank check did not pass', business: 'The store stopped.', kind: 'error', expected: 'Pass', returned: 'Fail' });
  const list = page.byId['narration-steps'];
  const compareOf = index => list.children[index].children[1].children.find(child => child.className === 'narration-compare');
  const same = compareOf(0);
  assert.deepEqual(same.children[0].children.map(child => child.textContent), ['Expected', 'Pass', 'Braintree returned', 'Pass']);
  assert.equal(same.children.length, 1, 'no difference line when they match');
  const differ = compareOf(1);
  assert.equal(differ.children[1].className, 'narration-differ');
  assert.match(differ.children[1].textContent, /^They differ\./);
});

test('P2 sends the bank result as actual, and it is compared as Braintree returned', () => {
  const page = drawerPage({ payment: true });
  page.api.step({ title: 'Bank check passed', business: 'The bank confirmed the shopper.', kind: 'success', expected: 'Pass', actual: 'Pass' });
  page.api.step({ title: 'Bank check did not pass', business: 'The store stopped.', kind: 'error', expected: 'Pass', actual: 'Fail' });
  const list = page.byId['narration-steps'];
  const compareOf = index => list.children[index].children[1].children.find(child => child.className === 'narration-compare');
  assert.deepEqual(compareOf(0).children[0].children.map(child => child.textContent), ['Expected', 'Pass', 'Braintree returned', 'Pass']);
  assert.equal(compareOf(0).children.length, 1, 'no difference line when the words match');
  assert.match(compareOf(1).children[1].textContent, /^They differ\./);
  assert.equal(page.api.readLog()[1].returned, 'Fail');
});

test('endpoint, request and response appear only in a collapsible block, with copy buttons, and only for steps that have them', () => {
  const page = drawerPage({ payment: true });
  page.api.step({ title: 'Plain step', business: 'Nothing to show.', kind: 'done' });
  page.api.step({
    title: 'Payment sent', business: 'Our server asked Braintree.', kind: 'info', endpoint: 'POST /api/storefront/pay',
    request: { quoteId: 'quote-1', nonce: 'tokencc_bh_1_2_3_4_5678' }, response: { trace: [{ endpoint: 'transaction.sale' }] },
  });
  const list = page.byId['narration-steps'];
  const plainBody = list.children[0].children[1];
  assert.equal(plainBody.children.some(child => child.className === 'narration-raw'), false);
  const raw = list.children[1].children[1].children.find(child => child.className === 'narration-raw');
  assert.ok(raw, 'the raw block exists');
  assert.equal(raw.children.find(child => child.className === 'narration-endpoint').textContent, 'POST /api/storefront/pay');
  const blocks = raw.children.filter(child => child.className === 'narration-json');
  assert.equal(blocks.length, 2, 'a request block and a response block');
  const requestPre = blocks[0].children[1];
  assert.equal(requestPre.className, 'narration-pre');
  assert.match(requestPre.textContent, /"nonce": "tokencc_…5678"/);
  assert.doesNotMatch(requestPre.textContent, /bh_1_2_3_4/);
  const copy = blocks[0].children[0].children[1];
  assert.equal(copy.className, 'narration-copy');
  assert.equal(copy.textContent, 'Copy');
  assert.match(blocks[1].children[1].textContent, /"endpoint": "transaction\.sale"/);
});

test('Technical detail is the only place requests and responses show, and the stage tracker is sticky', () => {
  const css = read('public/css/narration.css');
  assert.match(css, /\.narration-stages \{[^}]*position: sticky;[^}]*top: 0;/);
  assert.match(css, /\.narration-raw \{\s*display: none;/);
  assert.match(css, /\.narration-drawer\[data-detail="technical"\] \.narration-raw \{\s*display: block;/);
  assert.match(css, /\.narration-stage\.is-current \{/);
  assert.doesNotMatch(css, /body \{|\.nav \{|\.container \{/, 'no page-wide rule moves');
});

test('the storefront layout loads the local payment script only on payment pages, and has a home for the stage tracker', () => {
  const layout = read('views/layouts/main.hbs');
  const paymentBlock = layout.match(/\{\{#if storefrontPayment\}\}([\s\S]*?)\{\{\/if\}\}/);
  assert.ok(paymentBlock, 'the payment scripts sit in one block');
  assert.match(paymentBlock[1], /https:\/\/js\.braintreegateway\.com\/web\/3\.148\.0\/js\/local-payment\.min\.js" defer/);
  assert.doesNotMatch(layout.replace(paymentBlock[0], ''), /local-payment\.min\.js/, 'not loaded on other pages');
  assert.match(layout, /<ol class="narration-stage-list" id="narration-stage-list"><\/ol>/);
});

// ---- Journey continuity, scrolling to new steps, Close focus and Technical layout (F1) ----

test('the journey carries on from device to basket to checkout, and a page load does not reset it', () => {
  const device = drawerPage({ payment: true, pathname: '/devices/phone' });
  device.api.setStage('product');
  device.api.step({ title: 'Payment connection ready', business: 'Connected to Braintree.', kind: 'done', stage: 'product' });

  const basket = drawerPage({ storage: device.sessionStorage.data, payment: true, pathname: '/cart' });
  assert.deepEqual(basket.api.readLog().map(step => step.title), ['Payment connection ready'], 'the device step is still there on the basket');
  assert.equal(basket.api.readStage().current, 'product');
  basket.api.setStage('basket');
  basket.api.step({ title: 'Basket checked', business: 'The basket is ready.', kind: 'done', stage: 'basket' });

  const checkout = drawerPage({ storage: basket.sessionStorage.data, payment: true, pathname: '/checkout/payment' });
  assert.deepEqual(checkout.api.readLog().map(step => step.title), ['Payment connection ready', 'Basket checked'], 'and on checkout');
  assert.equal(checkout.api.readStage().current, 'basket');
  assert.equal(checkout.byId['narration-steps'].children.length, 2, 'the panel shows the whole journey on checkout');
});

test('a payment page after a finished journey (stage confirmation) starts a fresh one, and other pages keep the finished one', () => {
  const finished = drawerPage({ payment: true, pathname: '/checkout/payment' });
  finished.api.setStage('confirmation');
  finished.api.step({ title: 'Order confirmed', business: 'Your order is confirmed.', kind: 'success', stage: 'confirmation' });

  const confirmation = drawerPage({ storage: finished.sessionStorage.data, pathname: '/checkout/confirmation' });
  assert.equal(confirmation.api.readLog().length, 1, 'the confirmation page shows the finished journey');
  const shop = drawerPage({ storage: confirmation.sessionStorage.data, pathname: '/' });
  assert.equal(shop.api.readLog().length, 1, 'a page without a payment container does not reset it');

  const nextPurchase = drawerPage({ storage: shop.sessionStorage.data, payment: true, pathname: '/devices/tablet' });
  assert.equal(nextPurchase.api.readLog().length, 0, 'the next payment page starts afresh');
  assert.deepEqual(plain(nextPurchase.api.readStage()), { current: null, skipped: [] });
  assert.equal(nextPurchase.byId['narration-steps'].children.length, 0);
});

test('Clear resets the journey by hand, tracker included', () => {
  const page = drawerPage({ payment: true });
  page.api.setStage('checkout');
  page.api.step({ title: 'Card fields ready', business: 'Card details go straight to Braintree.', kind: 'done', stage: 'checkout' });
  page.byId['narration-clear'].listeners.click[0]();
  assert.equal(page.api.readLog().length, 0);
  assert.deepEqual(plain(page.api.readStage()), { current: null, skipped: [] });
  const next = drawerPage({ storage: page.sessionStorage.data, payment: true, pathname: '/cart' });
  assert.equal(next.api.readLog().length, 0, 'the cleared journey stays cleared on the next page');
});

test('a new step scrolls the open panel to the newest step, and a closed panel does not scroll', () => {
  const page = drawerPage({ payment: true });
  const scrolls = [];
  page.drawer.scrollTo = options => scrolls.push(options);
  page.api.step({ title: 'Closed step', business: 'Nothing is shown.', kind: 'done' });
  assert.equal(scrolls.length, 0, 'a closed panel does not scroll');

  page.api.open();
  page.api.step({ title: 'Bank check passed', business: 'Expected: Pass Braintree returned: liability shifted.', kind: 'success', expected: 'Pass', returned: 'Pass' });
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

test('Technical view widens the panel to 440px only, keeps max-width 90vw, and code blocks never wrap mid-token', () => {
  const css = read('public/css/narration.css');
  assert.match(css, /\.narration-drawer\[data-detail="technical"\] \{\s*width: 440px;\s*\}/);
  const base = css.match(/\.narration-drawer \{([^}]*)\}/);
  assert.match(base[1], /width: 340px;/, 'Business keeps the narrow panel');
  assert.match(base[1], /max-width: 90vw;/);
  const pre = css.match(/\.narration-pre \{([^}]*)\}/);
  assert.ok(pre, 'the code block rule exists');
  assert.match(pre[1], /white-space: pre;/);
  assert.match(pre[1], /overflow-x: auto;/);
  assert.match(pre[1], /font-size: 11px;/);
  assert.doesNotMatch(pre[1], /pre-wrap|anywhere/);
});
