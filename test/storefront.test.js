const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');
const { quote } = require('../services/storefront-quote');
const devices = require('../data/devices');
const paymentRouter = require('../routes/storefront-payment');
const braintree = require('braintree');
const { buyerCountryFor } = require('../config/braintree-environment');

const device = devices[0];
const sales = [];
const account = { id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' };
const customers = new Map();
const subscriptions = new Map();
const missing = () => { throw Object.assign(new Error('Not found'), { type: 'notFoundError' }); };
const gateway = {
  merchantAccount: { all: callback => callback(null, [account]), find: async () => account },
  clientToken: { generate: async () => ({ clientToken: 'test-client-token' }) },
  customer: { find: async id => customers.get(id) || missing(), create: async data => { customers.set(data.id, data); return { success: true, customer: data }; } },
  paymentMethod: { delete: async () => ({ success: true }), create: async data => ({ success: true, paymentMethod: { token: `vault-${data.customerId}`, email: 'buyer@example.test' } }) },
  plan: { all: async () => [{ id: 'monthly-gbp', currencyIsoCode: 'GBP', billingFrequency: 1 }] },
  subscription: {
    find: async id => subscriptions.get(id) || missing(),
    create: async data => { const subscription = { ...data, status: 'Pending' }; subscriptions.set(data.id, subscription); return { success: true, subscription }; },
    cancel: async id => { subscriptions.get(id).status = 'Canceled'; return { success: true }; },
  },
  webhookNotification: { parse: async (signature, payload) => { if (signature !== 'verified-test-signature') throw new Error('Invalid signature'); return JSON.parse(payload); } },
  paymentMethodNonce: { find: async nonce => nonce.startsWith('card') ? { type: 'CreditCard', threeDSecureInfo: { liabilityShifted: nonce === 'card-verified' } } : { type: 'PayPalAccount' } },
  transaction: { sale: async options => {
    sales.push(options);
    return options.paymentMethodNonce === 'declined' ? { success: false, message: 'Processor declined' } : { success: true, transaction: { id: `sandbox-transaction-${sales.length}`, amount: options.amount, ...(options.options.storeInVaultOnSuccess ? { paypalAccount: { token: `vault-${options.customerId}`, payerEmail: 'buyer@example.test' } } : {}) } };
  } },
};
const gatewayPath = require.resolve('../config/braintree');
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
process.env.MERCHANT_ACCOUNT_ID = '';
process.env.PAYMENTS_DB_PATH = ':memory:';
const app = require('../app');
let server;
let base;
before(async () => {
  server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

function browser() {
  let cookie;
  return async function request(path, body) {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location'), text, json: () => JSON.parse(text) };
  };
}

test('device and basket prices come from the catalogue, ignoring submitted prices', () => {
  const result = quote({ kind: 'device', deviceId: device.id, amount: '0.01' });
  assert.equal(result.amount, device.storage[0].upfrontPrice.toFixed(2));
  const cart = [{ deviceId: device.id, colour: device.colours[0], size: device.storage[0].size, quantity: 2, upfrontPrice: 0.01 }];
  assert.equal(quote({ kind: 'cart' }, cart).amount, (device.storage[0].upfrontPrice * 2).toFixed(2));
});

test('plan choices calculate discounts and top-ups in GBP', () => {
  const fixed = quote({ kind: 'plan', planId: 'basic', contractLengthId: '12month' });
  assert.equal(fixed.amount, '7.60');
  assert.equal(fixed.currency, 'GBP');
  assert.equal(fixed.paymentOptions.planType, 'SUBSCRIPTION');
  const topup = quote({ kind: 'plan', planId: 'autotopup', topUpAmount: 30, threshold: 5 });
  assert.equal(topup.amount, '30.00');
  assert.equal(topup.paymentOptions.planMetadata.billingCycles[0].pricingScheme.reloadThresholdAmount, '5.00');
  assert.equal(quote({ kind: 'plan', planId: 'variable' }).paymentOptions.planType, 'RECURRING');
});

test('invalid catalogue choices and quantities are rejected', () => {
  for (const input of [
    { kind: 'device', deviceId: 'unknown' }, { kind: 'device', deviceId: device.id, storageIndex: -1 },
    { kind: 'device', deviceId: device.id, colour: '<script>' },
    { kind: 'plan', planId: 'basic', contractLengthId: 'free' },
    { kind: 'plan', planId: 'autotopup', topUpAmount: 0.01 },
    { kind: 'cart' },
  ]) assert.throws(() => quote(input, []));
});

test('the restored storefront, plans and existing Braintree demos render', async () => {
  const request = browser();
  for (const path of ['/', '/devices', `/devices/${device.id}`, '/plans', '/plans/basic', '/plans/variable', '/plans/autotopup', '/cart', '/basic', '/billing']) {
    const page = await request(path);
    assert.equal(page.status, 200, path);
    assert.doesNotMatch(page.text, /web-sdk\/v6|PAYPAL_CONFIG|\/scripts\/paypal-checkout\.js|\/api\/paypal/);
  }
  const home = await request('/');
  assert.match(home.text, /Merchant &amp; Co\./);
  assert.match(home.text, /\/css\/style\.css/);
});

test('basket selections, quantity updates and checkout steps persist in the session', async () => {
  const request = browser();
  assert.equal((await request('/checkout')).location, '/cart');
  assert.equal((await request('/cart/add', { deviceId: device.id, storageIndex: 0 })).json().cartCount, 1);
  const basket = await request('/cart');
  assert.match(basket.text, /Your basket/);
  assert.match(basket.text, /data-storefront-payment/);
  assert.equal((await request('/checkout')).status, 200);
  assert.equal((await request('/checkout/account', { email: 'buyer@example.test' })).location, '/checkout/shipping');
  assert.equal((await request('/checkout/shipping', { firstName: 'Test', lastName: 'Buyer', line1: '1 Test Road', city: 'London', postcode: 'SW1A 1AA', country: 'GB' })).location, '/checkout/payment');
  const payment = await request('/checkout/payment');
  assert.equal(payment.status, 200);
  assert.match(payment.text, /hosted-fields\.min\.js/);
  assert.match(payment.text, /three-d-secure\.min\.js/);
  assert.ok(payment.text.indexOf('data-saved-methods') < payment.text.indexOf('data-card-form'), 'the button payments come before the card form');
  assert.doesNotMatch(payment.text, /paypalClientId/);
  assert.equal((await request('/checkout/payment', {})).status, 400);
  assert.equal((await request('/checkout/confirmation')).status, 302);
});

test('the save option on checkout follows the customer type: guests have none, signed-in customers have it', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: device.id, storageIndex: 0 });
  await request('/checkout/account', { email: 'buyer@example.test' });
  await request('/checkout/shipping', { firstName: 'Test', lastName: 'Buyer', line1: '1 Test Road', city: 'London', postcode: 'SW1A 1AA', country: 'GB' });
  assert.doesNotMatch((await request('/checkout/payment')).text, /data-save-card/, 'a guest cannot save a card');
  assert.equal((await request('/api/storefront/persona', { mode: 'first-time' })).status, 200);
  assert.match((await request('/checkout/payment')).text, /data-save-card/, 'a first-time customer can save a card');
});

test('Braintree client tokens use a GBP merchant account', async () => {
  const result = await browser()('/api/storefront/client-token');
  assert.equal(result.status, 200);
  assert.equal(result.json().clientToken, 'test-client-token');
});

test('successful Braintree payment records a receipt and clears the paid basket', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: device.id });
  const prepared = (await request('/api/storefront/quote', { kind: 'cart', amount: '0.01' })).json();
  const paid = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-approved', amount: '0.01' });
  assert.equal(paid.status, 200);
  assert.equal(sales.at(-1).amount, device.storage[0].upfrontPrice.toFixed(2));
  assert.equal(sales.at(-1).merchantAccountId, 'gbp-sandbox');
  assert.equal(sales.at(-1).options.submitForSettlement, true);
  const confirmation = (await request('/checkout/confirmation')).text;
  assert.match(confirmation, /Your payment has been processed successfully/);
  assert.doesNotMatch(confirmation, /sandbox-transaction/, 'the transaction ID is not shown to the shopper');
  assert.match(confirmation, new RegExp(`Order reference MC-${prepared.id.slice(0, 8).toUpperCase()}<`), 'the order reference is the first eight characters of the quote ID');
  assert.match((await request('/cart')).text, /Your basket is empty/);
  const count = sales.length;
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-approved' })).status, 200);
  assert.equal(sales.length, count, 'retries must not create another charge');
});

test('a declined payment keeps the basket and does not create a receipt', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: device.id });
  const prepared = (await request('/api/storefront/quote', { kind: 'cart' })).json();
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'declined' })).status, 400);
  assert.match((await request('/cart')).text, /Order summary/);
  assert.equal((await request('/checkout/confirmation')).status, 302);
});

test('changing the basket invalidates an earlier payment quote', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: device.id });
  const prepared = (await request('/api/storefront/quote', { kind: 'cart' })).json();
  await request('/cart/add', { deviceId: device.id });
  const count = sales.length;
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-approved' })).status, 409);
  assert.equal(sales.length, count);
});

test('card payments require gateway-confirmed 3D Secure authentication', async () => {
  const request = browser();
  const prepared = (await request('/api/storefront/quote', { kind: 'device', deviceId: device.id })).json();
  const count = sales.length;
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'card-unverified', method: 'paypal' })).status, 400);
  assert.equal(sales.length, count);
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'card-verified' })).status, 200);
  assert.deepEqual(sales.at(-1).options.threeDSecure, { required: true });
});

test('a USD merchant account is rejected before issuing a storefront token', async () => {
  const isolated = express();
  isolated.use(session({ secret: 'test-only', resave: false, saveUninitialized: false }));
  isolated.use(paymentRouter({ ...gateway, merchantAccount: { all: callback => callback(null, [{ id: 'usd', default: true, currencyIsoCode: 'USD' }]) } }));
  const instance = await new Promise(resolve => { const listening = isolated.listen(0, '127.0.0.1', () => resolve(listening)); });
  try {
    const response = await fetch(`http://127.0.0.1:${instance.address().port}/client-token`);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /GBP/);
  } finally { await new Promise(resolve => instance.close(resolve)); }
});

test('a setup-only usage plan confirms the saved method and shows the order reference, never a transaction ID', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'first-time' });
  const salesBefore = sales.length;
  const prepared = (await request('/api/storefront/quote', { kind: 'plan', planId: 'variable' })).json();
  const paid = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-plan', billingConsent: true });
  assert.equal(paid.status, 200);
  assert.equal(sales.length, salesBefore, 'nothing is charged today');
  const confirmation = (await request('/checkout/confirmation')).text;
  assert.match(confirmation, /Your payment method has been saved/);
  assert.match(confirmation, new RegExp(`Order reference MC-${prepared.id.slice(0, 8).toUpperCase()}<`), 'a setup-only plan shows the order reference');
  assert.doesNotMatch(confirmation, /sandbox-transaction/, 'a setup-only plan shows no transaction ID');
});

test('billing API owns saved methods and cancellation; another session cannot access them', async () => {
  const owner = browser(); const stranger = browser();
  await owner('/api/storefront/persona', { mode: 'first-time' });
  const prepared = (await owner('/api/storefront/quote', { kind: 'plan', planId: 'basic' })).json();
  assert.equal((await owner('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-plan' })).status, 400);
  assert.equal((await owner('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-plan', billingConsent: true })).status, 200);
  const summary = (await owner('/api/billing')).json();
  assert.equal(summary.agreements.length, 1); assert.equal(summary.methods.length, 1);
  assert.doesNotMatch(JSON.stringify(summary), /vault-/);
  const agreement = summary.agreements[0]; const method = summary.methods[0];
  assert.equal((await stranger(`/api/billing/agreements/${agreement.id}/cancel`, {})).status, 404);
  assert.equal((await stranger(`/api/billing/payment-methods/${method.id}/nonce`, {})).status, 404);
  assert.equal((await owner(`/api/billing/payment-methods/${method.id}/remove`, {})).status, 409);
  assert.equal((await owner(`/api/billing/agreements/${agreement.id}/cancel`, {})).status, 200);
  assert.equal((await owner(`/api/billing/payment-methods/${method.id}/remove`, {})).status, 200);
});

test('webhook processing requires a valid Braintree signature and deduplicates delivery', async () => {
  const request = browser();
  assert.equal((await request('/api/webhooks/braintree', { kind: 'subscription_charged_successfully' })).status, 400);
  assert.equal((await request('/api/webhooks/braintree', { bt_signature: 'forged', bt_payload: '{}' })).status, 400);
  const body = { bt_signature: 'verified-test-signature', bt_payload: JSON.stringify({ kind: 'check', timestamp: '2026-11-23T10:00:00Z' }) };
  assert.equal((await request('/api/webhooks/braintree', body)).status, 200);
  assert.equal((await request('/api/webhooks/braintree', body)).status, 200);
  const activity = (await request('/api/webhooks/activity')).json();
  assert.equal(activity.count, 1); assert.equal(activity.events[0].data.verified, true);
});

test('legacy billing pages redirect to the functional demo and retired payment endpoints cannot create one-off-only plans', async () => {
  const request = browser();
  assert.equal((await request('/subscription')).location, '/basic?type=subscription');
  assert.equal((await request('/api/create-subscription', { nonce: 'anything' })).status, 410);
});

// Pay Later: one message per page, in its planned place. Home has its banner, /devices one category line, the device page its price line,
// and the basket and checkout payment their Total line. Plans, the account and shipping steps, confirmation, 404, basic and billing have none.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const storefrontScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'storefront-payment.js'), 'utf8');
const storefrontPageScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'storefront.js'), 'utf8');
// Every opening tag that carries a Pay Later slot, and the placement each one names.
const slotTags = text => text.match(/<[^>]*data-paylater-message[^>]*>/g) || [];
const placementOf = tag => tag.match(/data-paylater-placement="([^"]+)"/)?.[1];

test('each storefront page carries its Pay Later message in its planned place, and no page has the site-wide strip', async () => {
  const request = browser();
  const expected = {
    '/': ['home'],
    '/devices': ['category'],
    [`/devices/${device.id}`]: ['product'],
    '/plans': [], '/plans/basic': [], '/plans/variable': [], '/plans/autotopup': [],
    '/basic': [], '/billing': [], '/nope-not-a-page': [],
  };
  for (const [path, placements] of Object.entries(expected)) {
    const page = await request(path);
    assert.deepEqual(slotTags(page.text).map(placementOf), placements, `${path} message placements`);
    assert.doesNotMatch(page.text, /paylater-strip|data-paylater-site-message/, `${path} has no strip`);
  }
  assert.match((await request('/')).text, /<section class="paylater-banner" data-paylater-band>/, 'home keeps its banner band');
});

test('the basket and each checkout step carry one message under the Total, and the empty basket carries none', async () => {
  const request = browser();
  const empty = await request('/cart');
  assert.deepEqual(slotTags(empty.text), [], 'the empty basket has no summary, so no message');
  assert.doesNotMatch(empty.text, /data-storefront-payment/);
  await request('/cart/add', { deviceId: device.id, storageIndex: 0 });
  const basket = await request('/cart');
  assert.deepEqual(slotTags(basket.text).map(placementOf), ['cart']);
  assert.match(basket.text, /data-paylater-amount="\d+\.\d{2}"/);
  await request('/checkout/account', { email: 'buyer@example.test' });
  assert.deepEqual(slotTags((await request('/checkout')).text).map(placementOf), ['payment'], 'the account step has one message under the Total');
  await request('/checkout/shipping', { firstName: 'Test', lastName: 'Buyer', line1: '1 Test Road', city: 'London', postcode: 'SW1A 1AA', country: 'GB' });
  assert.deepEqual(slotTags((await request('/checkout/shipping')).text).map(placementOf), ['payment'], 'the shipping step has one message under the Total');
  const payment = await request('/checkout/payment');
  assert.deepEqual(slotTags(payment.text).map(placementOf), ['payment']);
  assert.match(payment.text, /data-paylater-amount=/);
  assert.equal((await request('/checkout/shipping')).status, 200);
});

test('the scripts load on every page; card and wallet scripts only on payment pages', async () => {
  const request = browser();
  for (const path of ['/', '/devices', '/plans', '/billing', '/nope-not-a-page']) {
    const page = await request(path);
    assert.match(page.text, /js\/client\.min\.js/, path);
    assert.match(page.text, /js\/paypal-checkout\.min\.js/, path);
    assert.match(page.text, /\/scripts\/storefront-payment\.js/, path);
  }
  assert.doesNotMatch((await request('/')).text, /hosted-fields\.min\.js/);
  assert.doesNotMatch((await request('/billing')).text, /hosted-fields\.min\.js/);
  assert.match((await request('/devices/' + device.id)).text, /hosted-fields\.min\.js/);
});

test('pages without a payment container render no PayPal buttons', async () => {
  const request = browser();
  for (const path of ['/', '/devices', '/plans', '/billing']) {
    assert.doesNotMatch((await request(path)).text, /data-paypal-buttons/, path);
  }
});

test('the Vault flow never asks for the Pay Later funding source, and the one-time flow does', () => {
  assert.match(storefrontScript, /const sources = recurring \? \[paypal\.FUNDING\.PAYPAL\] : \[paypal\.FUNDING\.PAYPAL, paypal\.FUNDING\.PAYLATER\];/);
  const vault = storefrontScript.match(/const sdkOptions = recurring\s*\?\s*(\{[^}]*\})/);
  assert.ok(vault, 'the Vault options are declared');
  assert.match(vault[1], /vault: true/);
  assert.doesNotMatch(vault[1], /enable-funding|paylater/i);
  const oneTime = storefrontScript.match(/: (\{ currency: 'GBP'[^}]*\})/);
  assert.ok(oneTime, 'the one-time options are declared');
  assert.match(oneTime[1], /components: 'buttons,messages'/);
  assert.match(oneTime[1], /'enable-funding': 'paylater'/);
});

test('buyer-country is sent only when the server flags a Sandbox gateway', () => {
  assert.equal((storefrontScript.match(/'buyer-country'/g) || []).length, 1, 'one place sets it');
  assert.doesNotMatch(storefrontScript, /getConfiguration/, 'the script no longer reads the undocumented client configuration');
  assert.match(storefrontScript, /const buyerCountry = document\.body\.dataset\.buyerCountry;/);
  assert.match(storefrontScript, /loadPayPalSDK\(buyerCountry \? \{ \.\.\.sdkOptions, 'buyer-country': buyerCountry \} : sdkOptions\)/);
});

test('the buyer-country flag is GB for Sandbox and absent for any other environment', () => {
  assert.equal(buyerCountryFor(braintree.Environment.Sandbox), 'GB');
  assert.equal(buyerCountryFor(braintree.Environment.Production), undefined);
  assert.equal(buyerCountryFor(undefined), undefined, 'an unset environment sends nothing');
});

test('the storefront body carries the buyer-country flag only in Sandbox', async () => {
  const page = await browser()('/devices');
  assert.match(page.text, /<body data-buyer-country="GB">/, 'the storefront gateway is Sandbox');
});

test('a message reveals its band only when PayPal renders a message into it', () => {
  assert.match(storefrontScript, /if \(shown\) element\.closest\('\[data-paylater-band\]'\)\?\.removeAttribute\('hidden'\);/);
});

test('a message reserves its height while it is shown, and its band collapses with it when it is empty', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  assert.ok(css.includes('[data-paylater-message]:not([hidden]) { min-height: 22px; }'), 'text messages reserve 22px');
  assert.ok(css.includes('[data-paylater-band] [data-paylater-message]:not([hidden]) { aspect-ratio: 20 / 1; }'), 'the banner reserves a 20:1 frame');
  assert.match(css, /\[hidden\] \{ display: none !important; \}/);
  assert.match(storefrontScript, /else \{ element\.replaceChildren\(\); element\.hidden = true; collapseBand\(element\); \}/);
});

test('amount messages are rebuilt on amount change, never updated in place', () => {
  assert.doesNotMatch(storefrontScript, /\.update\(/);
  assert.match(storefrontScript, /Promise\.resolve\(previous\?\.close\?\.\(\)\)\.catch/, 'the old instance is closed without being awaited');
  assert.match(storefrontScript, /messageAmounts\.get\(element\) !== element\.dataset\.paylaterAmount/);
});

test('the device page amount is the only Pay Later message, inside the price block that storefront.js updates', async () => {
  const page = await browser()(`/devices/${device.id}`);
  const [first] = slotTags(page.text);
  assert.match(first, /data-paylater-amount=/, 'the device message carries the amount');
  assert.equal(placementOf(first), 'product');
  const block = page.text.indexOf('class="detail-price-block"');
  assert.ok(block !== -1 && block < page.text.indexOf(first), 'the message sits inside the price block');
  assert.match(storefrontPageScript, /document\.querySelector\('\.detail-price-block \[data-paylater-message\]'\)/, 'storefront.js narrows its update to the price block');
});

test('every page has a storefront icon, so browsers stop requesting a missing favicon', async () => {
  const page = await browser()('/');
  assert.match(page.text, /<link rel="icon" href="data:image\/svg\+xml,/);
});

test('the order confirmation page shows no Pay Later message', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: device.id });
  const prepared = (await request('/api/storefront/quote', { kind: 'cart' })).json();
  assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: 'paypal-approved' })).status, 200);
  const confirmation = await request('/checkout/confirmation');
  assert.equal(confirmation.status, 200);
  assert.deepEqual(slotTags(confirmation.text), []);
});

// Runs the real storefront-payment.js message code against small DOM, observer and PayPal stubs (no PayPal call).
function messageHarness({ render, close, noBraintree = false, noMessages = false, sdkFails = false, tokenFails = false } = {}) {
  const realSetTimeout = setTimeout;
  const flush = (ms = 40) => new Promise(resolve => realSetTimeout(resolve, ms));
  const observers = [], calls = [], closes = [];
  // The band starts visible, as the banner's markup has it, and is hidden only when its message does not show.
  const band = { hidden: false, removeAttribute(name) { if (name === 'hidden') this.hidden = false; } };
  const body = { dataset: { buyerCountry: 'GB' } };
  const elements = [];
  const notify = target => { for (const observer of observers) if (!observer.disconnected && observer.target === target) observer.callback([{ target }]); };
  const insert = (target, child = {}) => { target.children.push(child); notify(target); };
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const paypal = {
    FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
    Messages(options) {
      calls.push(options);
      const instance = {
        render: target => (render ? render(target, insert, options) : (insert(target, { amount: options.amount }), Promise.resolve())),
        close: () => { closes.push(options.amount); return close ? close() : Promise.resolve(); },
      };
      return instance;
    },
  };
  const sandbox = {
    console, Promise, MutationObserver: FakeObserver, paypal,
    // Waits longer than MESSAGE_WAIT_MS (8 seconds) are shortened to 200ms so the tests run quickly.
    setTimeout: (callback, ms) => realSetTimeout(callback, ms > 1000 ? 200 : ms),
    clearTimeout,
    fetch: async () => (tokenFails ? Promise.reject(new Error('offline')) : { ok: true, json: async () => ({ clientToken: 'test-token' }) }),
    document: {
      body,
      querySelector: () => null,
      querySelectorAll: selector => (selector.includes('data-paylater') ? elements : []),
      // A small DOM node: enough for a message slot (dataset, children, isConnected, remove) and for status text.
      createElement: () => ({
        textContent: '', classList: { add() {}, remove() {} }, dataset: {}, children: [], parent: null,
        get childElementCount() { return this.children.length; },
        get isConnected() { return Boolean(this.parent && this.parent.children.includes(this)); },
        remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; },
      }),
    },
    braintree: { client: { create: async () => ({}) }, paypalCheckout: { create: async () => ({ loadPayPalSDK: async () => { if (sdkFails) throw new Error('SDK script failed'); } }) } },
  };
  if (noBraintree) delete sandbox.braintree;
  if (noMessages) delete paypal.Messages;
  sandbox.window = sandbox;
  const element = ({ amount, placement, layout, inBand = false }) => ({
    dataset: {
      ...(amount === undefined ? {} : { paylaterAmount: amount }),
      ...(placement === undefined ? {} : { paylaterPlacement: placement }),
      ...(layout === undefined ? {} : { paylaterLayout: layout }),
    },
    hidden: false,
    children: [],
    get childElementCount() { return this.children.length; },
    replaceChildren(...nodes) {
      for (const node of this.children) node.parent = null;
      this.children.splice(0, this.children.length, ...nodes);
      for (const node of nodes) node.parent = this;
    },
    closest: selector => (inBand && selector.includes('data-paylater-band') ? band : null),
  });
  return {
    calls, closes, band, insert,
    async start(descriptions) {
      elements.push(...descriptions.map(element));
      vm.runInNewContext(storefrontScript, sandbox);
      await flush();
      return elements;
    },
    async setAmount(target, amount) {
      target.dataset.paylaterAmount = amount;
      for (const observer of observers) if (!observer.disconnected && observer.target === body) observer.callback([{ target }]);
      await flush();
    },
    flush,
  };
}

test('a device page amount is shown after a storage change, even when the old message never closes', async () => {
  const harness = messageHarness({ close: () => new Promise(() => {}) });
  const [message] = await harness.start([{ amount: '1199' }]);
  assert.equal(message.children.length, 1);
  await harness.setAmount(message, '1329');
  assert.equal(harness.calls.at(-1).amount, 1329, 'a new message is rendered with the new amount');
  assert.equal(message.children.length, 1, 'exactly one message is shown');
  assert.deepEqual(message.children[0].children.map(frame => frame.amount), [1329], 'the shown message carries the new amount');
  assert.equal(message.hidden, false);
  assert.deepEqual(harness.closes, [1199], 'the old message is asked to close');
});

test('a late frame from the old amount never stays on screen after a storage change', async () => {
  // The first render (1199) lands its frame after the second render (1529) has started, as the live Sandbox showed.
  const harness = messageHarness({
    render: (target, insert, options) => {
      if (options.amount === 1199) setTimeout(() => insert(target, { amount: 1199 }), 60);
      else insert(target, { amount: options.amount });
      return Promise.resolve();
    },
  });
  const [message] = await harness.start([{ amount: '1199' }]);
  await harness.setAmount(message, '1529');
  await harness.flush(150);
  assert.equal(message.children.length, 1, 'one slot on screen');
  assert.deepEqual(message.children[0].children.map(frame => frame.amount), [1529], 'only the new amount is shown');
  assert.equal(message.hidden, false);
});

test('a throwing close never blocks the new amount', async () => {
  const harness = messageHarness({ close: () => { throw new Error('already gone'); } });
  const [message] = await harness.start([{ amount: '1199' }]);
  await harness.setAmount(message, '1529');
  assert.equal(harness.calls.at(-1).amount, 1529);
  assert.equal(message.children.length, 1);
  assert.equal(message.hidden, false);
});

test('a message whose frame lands after render resolves is still shown, and reveals its band', async () => {
  const harness = messageHarness({ render: (target, insert) => { setTimeout(() => insert(target), 30); return Promise.resolve(); } });
  const [message] = await harness.start([{ inBand: true }]);
  await harness.flush(120);
  assert.equal(message.children.length, 1, 'PayPal inserted its frame late');
  assert.equal(message.hidden, false);
  assert.equal(harness.band.hidden, false, 'the band reveals once a message is in it');
});

test('the band stays reserved while PayPal is still rendering', async () => {
  const harness = messageHarness({ render: () => new Promise(() => {}) });
  await harness.start([{ inBand: true }]);
  assert.equal(harness.band.hidden, false, 'no collapse before PayPal has answered');
});

test('a message that never shows is hidden with no gap, and collapses its band', async () => {
  const harness = messageHarness({ render: () => Promise.resolve() });
  const [message] = await harness.start([{ inBand: true }]);
  await harness.flush(400);
  assert.equal(message.children.length, 0);
  assert.equal(message.hidden, true);
  assert.equal(harness.band.hidden, true, 'the empty band collapses');
});

test('a render that throws leaves the element empty and hidden, and collapses its band', async () => {
  const harness = messageHarness({ render: () => Promise.reject(new Error('PayPal unavailable')) });
  const [message] = await harness.start([{ amount: '699', inBand: true }]);
  assert.equal(message.children.length, 0);
  assert.equal(message.hidden, true);
  assert.equal(harness.band.hidden, true);
});

test('a failed SDK load hides every message and collapses its band rather than leaving an empty band', async () => {
  const harness = messageHarness({ noBraintree: true });
  const [message] = await harness.start([{ inBand: true }]);
  assert.equal(message.hidden, true, 'no Braintree script, so no message can render');
  assert.equal(harness.band.hidden, true);
  assert.equal(harness.calls.length, 0, 'PayPal Messages was never called');
});

test('a PayPal SDK script that fails to load hides every message and collapses its band', async () => {
  const harness = messageHarness({ sdkFails: true });
  const [message] = await harness.start([{ amount: '1199', inBand: true }]);
  assert.equal(message.hidden, true);
  assert.equal(harness.band.hidden, true);
  assert.equal(harness.calls.length, 0, 'PayPal Messages was never called');
});

test('a failed token fetch hides every message and collapses its band', async () => {
  const harness = messageHarness({ tokenFails: true });
  const [message] = await harness.start([{ amount: '1199', inBand: true }]);
  assert.equal(message.hidden, true);
  assert.equal(harness.band.hidden, true);
  assert.equal(harness.calls.length, 0, 'no token, so no message is rendered');
});

test('a PayPal build without Messages hides every message and collapses its band', async () => {
  const harness = messageHarness({ noMessages: true });
  const [message] = await harness.start([{ inBand: true }]);
  assert.equal(message.hidden, true);
  assert.equal(harness.band.hidden, true);
});

test('a message takes its placement and layout from its own slot, with no container fallback', async () => {
  const harness = messageHarness();
  await harness.start([{ amount: '1199', placement: 'product', layout: 'text' }, { placement: 'home', layout: 'flex' }]);
  assert.equal(harness.calls.length, 2);
  assert.equal(harness.calls[0].placement, 'product');
  assert.equal(harness.calls[0].style.layout, 'text');
  assert.equal(harness.calls[1].placement, 'home');
  assert.equal(harness.calls[1].style.layout, 'flex');
  assert.equal(harness.calls[1].style.ratio, '20x1');
  assert.doesNotMatch(storefrontScript, /ppStyleLayout|data-pp-style-layout|paylater-strip|collapseStrip|collapseStrips/, 'the container fallback and strip code are gone');
});

test('the shop nav, footer and presenter bar carry no billing links', async () => {
  const request = browser();
  for (const path of ['/', '/devices', '/plans', '/billing']) {
    const page = (await request(path)).text;
    const nav = page.match(/<nav class="nav">[\s\S]*?<\/nav>/)[0];
    const footer = page.match(/<footer class="footer">[\s\S]*?<\/footer>/)[0];
    const bar = page.match(/<aside class="presenter-bar"[\s\S]*?<\/aside>/)[0];
    assert.doesNotMatch(nav + footer, /href="#"/, path);
    assert.doesNotMatch(nav, /Webhooks|>Demo</, path);
    assert.doesNotMatch(nav, /href="\/basic"|href="\/billing"/, path);
    assert.doesNotMatch(footer, /href="\/webhook-activity"|href="\/basic"|href="\/billing"/, path);
    assert.doesNotMatch(footer, /Account<\/p>/, 'the footer has no empty Account column');
    assert.doesNotMatch(footer, /Privacy|Terms|Cookies|Latest Phones|Pay As You Go/, path);
    assert.doesNotMatch(footer, /security of PayPal/, path);
    assert.doesNotMatch(bar, /presenter-bar-backoffice|Billing models|href="\/basic"|href="\/billing"/, path);
  }
});

test('the storefront no longer serves the webhook activity page, and its files are gone', async () => {
  assert.equal((await browser()('/webhook-activity')).status, 404);
  for (const file of ['views/webhook-activity.hbs', 'views/index.hbs', 'views/bundled.hbs', 'views/installments.hbs', 'views/recurring.hbs', 'views/subscription.hbs', 'views/unscheduled.hbs', 'views/success.hbs', 'views/layouts/store.hbs', 'public/scripts/payment-flow.js', 'public/stylesheets/style.css', 'public/img/pp-logo.png']) {
    assert.equal(fs.existsSync(path.join(__dirname, '..', file)), false, `${file} is deleted`);
  }
});

test('the stylesheet has no dead tab, card-wrapper, strip or PayPal v6 element rules, and keeps the panel border and empty-slot rules', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  // A class must end at a token boundary, so the live .card-field-number and .card-fields rules are not read as the dead .card-field.
  for (const selector of ['.co-tab', '.form-check', '.card-input-wrap', '.card-icons', '.card-fields-container', '.card-field', '.card-fields-row', '.footer-bottom-links', 'paypal-message', 'paypal-pay-later-button', 'Promo strip', '.paylater-strip']) {
    const dead = selector.startsWith('.') ? new RegExp(`${selector.replace(/\./g, '\\.')}(?![\\w-])`) : null;
    assert.equal(dead ? dead.test(css) : css.includes(selector), false, selector);
  }
  assert.match(css, /\.co-panel \{\s*background: #fff;\s*border: 1px solid #E0E8F0;\s*border-radius: var\(--radius\);/);
  assert.match(css, /\[data-saved-methods\]:empty, \[data-express-wallets\]:empty, \[data-paypal-buttons\]:empty, \.payment-demo-note:empty \{ display: none; \}/);
  assert.match(css, /\.footer-grid \{\s*display: grid;\s*grid-template-columns: 2fr 1fr;/);
});

test('the storefront client script uses bank wording and no developer copy', () => {
  assert.doesNotMatch(storefrontScript, /issuer/i);
  assert.doesNotMatch(storefrontScript, /Check Billing/);
  assert.match(storefrontScript, /PayPal could not complete checkout\. Wait a moment, then try again\./);
});

test('the devices list has one Pay Later line in its results row, and no per-card messages', async () => {
  const page = await browser()('/devices');
  assert.deepEqual(slotTags(page.text).map(placementOf), ['category'], 'one category message');
  assert.doesNotMatch(page.text, /data-paylater-band/, 'the count line has no collapsing band, so the count is never hidden');
  assert.doesNotMatch(page.text, /paylater-strip/);
});

test('the shell layout carries no Pay Later markup, so each page supplies its own message', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'views', 'layouts', 'main.hbs'), 'utf8');
  assert.doesNotMatch(layout, /paylater/i);
});

test('the basket feedback is built from DOM nodes, with a View basket link and no HTML from the server', () => {
  assert.match(storefrontPageScript, /feedback\.replaceChildren\('Added to basket\. ', viewBasket\);/);
  assert.match(storefrontPageScript, /viewBasket\.href = '\/cart';/);
  assert.match(storefrontPageScript, /viewBasket\.textContent = 'View basket';/);
  assert.match(storefrontPageScript, /feedback\.removeAttribute\('hidden'\);/);
  assert.doesNotMatch(storefrontPageScript, /innerHTML/);
});

test('both storefront scripts parse as classic scripts', () => {
  for (const source of [storefrontPageScript, storefrontScript]) assert.doesNotThrow(() => new vm.Script(source));
});

test('the PayPal buttons append every eligible target before any renders, and use a 45px height', () => {
  assert.match(storefrontScript, /style: \{ layout: 'vertical', shape: 'pill', label: 'pay', height: 45 \}/);
  assert.match(storefrontScript, /if \(buttons\.isEligible\(\)\) \{ const target = document\.createElement\('div'\); target\.className = 'paypal-target'; root\.appendChild\(target\); eligible\.push\(\{ source, buttons, target \}\); \}/);
  assert.match(storefrontScript, /for \(const \{ source, buttons, target \} of eligible\) \{ await buttons\.render\(target\); shown\.push\(source\); \}/);
});

test('a plan card button names the first payment, and a saved card names its amount', () => {
  assert.match(storefrontScript, /`Start plan · \$\{poundsLabel\(activeQuote\.amount\)\} today`/);
  assert.match(storefrontScript, /: 'Start plan';/);
  assert.match(storefrontScript, /`Pay \$\{poundsLabel\(amount\)\} with \$\{method\.label\}`/);
  assert.match(storefrontScript, /`Use \$\{method\.label\} for this plan`/);
});
