const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const devices = require('../data/devices');
const { quote, total, basketItems } = require('../services/storefront-quote');

// Preview-only gateway: these tests never call Braintree or PayPal.
const account = { id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' };
const gateway = {
  merchantAccount: { all: callback => callback(null, [account]), find: async () => account },
  clientToken: { generate: async () => ({ clientToken: 'test-client-token' }) },
  webhookNotification: { parse: async () => { throw new Error('Invalid signature'); } },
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

// One cookie jar per browser, so basket and checkout state carry across requests.
function browser() {
  let cookie;
  return async function request(requestPath, body, { form } = {}) {
    const headers = { ...(cookie ? { Cookie: cookie } : {}) };
    let payload;
    if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const response = await fetch(base + requestPath, {
      method: payload === undefined ? 'GET' : 'POST', redirect: 'manual', headers, body: payload,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location'), text };
  };
}

const visibleText = html => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');

test('the OnePlus 13 entry no longer repeats its brand in the name', () => {
  const oneplus = devices.find(item => item.id === 'oneplus-13');
  assert.equal(oneplus.brand, 'OnePlus');
  assert.equal(oneplus.name, '13');
  assert.ok(!oneplus.name.toLowerCase().includes('oneplus'));
});

test('device pages print the OnePlus brand once', async () => {
  const request = browser();
  const detail = await request('/devices/oneplus-13');
  assert.equal(detail.status, 200);
  assert.ok(!/OnePlus\s+OnePlus/.test(visibleText(detail.text)));
  assert.match(detail.text, /<title>OnePlus 13 \| Merchant/);
  assert.match(detail.text, /<h1 class="detail-title">13<\/h1>/);
});

test('the OnePlus 13 payment description reads as brand and model', () => {
  const selection = { kind: 'device', deviceId: 'oneplus-13', storageIndex: 0, colour: 'Black Eclipse' };
  assert.equal(quote(selection).description, '1 × OnePlus 13');
  assert.equal(quote({ kind: 'device', deviceId: 'iphone-16-pro', storageIndex: 0 }).description, '1 × Apple iPhone 16 Pro');
});

test('the home page carries no unbacked offer or PayPal protection claim', async () => {
  const home = await browser()('/');
  assert.equal(home.status, 200);
  const text = visibleText(home.text);
  assert.ok(!/Limited time/i.test(text));
  assert.ok(!/6 months free/i.test(text));
  assert.ok(!/trust and security of PayPal/i.test(text));
  assert.ok(!/Buyer Protection/i.test(text));
  assert.ok(!/promo-strip/.test(home.text));
});

test('the devices page has no empty data-pp-language attribute', async () => {
  const devicesPage = await browser()('/devices');
  assert.equal(devicesPage.status, 200);
  assert.ok(!/data-pp-language/.test(devicesPage.text));
});

test('the shipping country list offers the UK and Ireland only, and the server rejects the US', async () => {
  const request = browser();
  assert.equal((await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' })).status, 200);
  assert.equal((await request('/checkout/account', { email: 'shopper@example.test' }, { form: { email: 'shopper@example.test' } })).status, 302);
  const shipping = await request('/checkout/shipping');
  assert.equal(shipping.status, 200);
  assert.ok(!/value="US"/.test(shipping.text));
  assert.match(shipping.text, /value="GB"/);
  assert.match(shipping.text, /value="IE"/);
  const fields = { firstName: 'Ada', lastName: 'Lovelace', line1: '1 Test Street', city: 'London', postcode: 'EC1A 1BB' };
  const rejected = await request('/checkout/shipping', null, { form: { ...fields, country: 'US' } });
  assert.equal(rejected.status, 400);
  const accepted = await request('/checkout/shipping', null, { form: { ...fields, country: 'GB' } });
  assert.equal(accepted.status, 302);
});

test('the basket shows the PayPal area above Checkout, with the Pay Later message above the total', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const cart = await request('/cart');
  assert.equal(cart.status, 200);
  const paypalAt = cart.text.indexOf('data-paypal-buttons');
  const checkoutAt = cart.text.indexOf('class="btn btn-primary cart-checkout"');
  const totalAt = cart.text.indexOf('class="cart-summary-total"');
  const payLaterAt = cart.text.indexOf('data-paylater-message data-paylater-amount=');
  assert.ok(paypalAt > 0 && checkoutAt > 0 && totalAt > 0 && payLaterAt > 0);
  assert.ok(paypalAt < checkoutAt, 'PayPal area sits above Checkout');
  assert.ok(payLaterAt < totalAt, 'Pay Later message sits above the total');
  assert.ok(!/href="#"/.test(cart.text));
});

test('the basket puts the PayPal buttons before the wallet note, so the buttons stay in the 1280x720 first view', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const cart = await request('/cart');
  const paypalAt = cart.text.indexOf('data-paypal-buttons');
  const availabilityAt = cart.text.indexOf('data-wallet-availability');
  const checkoutAt = cart.text.indexOf('class="btn btn-primary cart-checkout"');
  assert.ok(paypalAt > 0 && availabilityAt > 0 && checkoutAt > 0);
  assert.ok(paypalAt < availabilityAt, 'the PayPal buttons come before the long wallet note');
  assert.ok(availabilityAt < checkoutAt, 'the wallet note stays above Checkout');
});

test('the basket line subtotals add up to the displayed total, in pence', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  await request('/cart/add', { deviceId: 'samsung-s25', storageIndex: 1, colour: 'Mint' });
  await request('/cart/add', { deviceId: 'oneplus-13', storageIndex: 0, colour: 'Arctic Dawn' });
  const html = (await request('/cart')).text;
  const lines = [...html.matchAll(/class="cart-item-subtotal">£([0-9.]+)<\/div>/g)].map(match => Math.round(Number(match[1]) * 100));
  const shown = html.match(/class="cart-summary-total">[\s\S]*?<span>£([0-9.]+)<\/span>/);
  assert.equal(lines.length, 3);
  assert.ok(shown, 'total is rendered');
  assert.equal(Math.round(Number(shown[1]) * 100), lines.reduce((sum, value) => sum + value, 0));
});

test('total() sums pence exactly for a mixed basket', () => {
  const cart = [
    { deviceId: 'iphone-16-pro', size: '128GB', colour: 'Black Titanium', quantity: 3 },
    { deviceId: 'samsung-s25', size: '128GB', colour: 'Mint', quantity: 2 },
  ];
  const items = basketItems(cart);
  const expectedPence = items.reduce((sum, item) => sum + Math.round(item.upfrontPrice * 100) * item.quantity, 0);
  assert.equal(total(items), (expectedPence / 100).toFixed(2));
  assert.equal(total(items), '5295.00');
});

test('plan quotes carry a two-decimal amount that matches the pence they charge', () => {
  for (const contractLengthId of ['1month', '12month', '24month']) {
    const priced = quote({ kind: 'plan', planId: 'basic', contractLengthId });
    assert.match(priced.amount, /^\d+\.\d{2}$/);
    assert.equal(priced.billing.initialPence, Math.round(Number(priced.amount) * 100));
    assert.equal(priced.billing.amountPence, Math.round(Number(priced.amount) * 100));
  }
});

test('/basic and the plan page use UK spelling in visible copy', async () => {
  const request = browser();
  for (const page of ['/basic', '/plans/basic']) {
    const response = await request(page);
    assert.equal(response.status, 200, page);
    assert.ok(!/authoriz/i.test(visibleText(response.text)), `${page} says authorise`);
  }
});

test('the webhook activity page explains each kind in one plain sentence', async () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'views', 'webhook-activity.hbs'), 'utf8');
  const match = page.match(/var NOTIFICATION_COPY = (\{[\s\S]*?\n\});/);
  assert.ok(match, 'copy map is present');
  const copy = new Function(`return ${match[1]};`)();
  const kinds = ['subscription_charged_successfully', 'subscription_charged_unsuccessfully', 'subscription_went_past_due', 'subscription_canceled', 'subscription_expired', 'subscription_went_active', 'dispute_opened', 'dispute_won', 'dispute_lost'];
  for (const kind of kinds) {
    assert.ok(copy[kind], `${kind} has copy`);
    assert.match(copy[kind].text, /^[A-Z].*\.$/, `${kind} is one sentence`);
    assert.ok(!/_/.test(copy[kind].title + copy[kind].text), `${kind} copy has no snake_case`);
  }
  assert.ok(!/PayPal\/Braintree|Check console|billing agreement in PayPal/.test(page));
});

test('the webhook activity page is served and keeps the Sandbox empty-state pointer', async () => {
  const response = await browser()('/webhook-activity');
  assert.equal(response.status, 200);
  assert.ok(!/PayPal\/Braintree/.test(response.text));
  assert.ok(!/Check console/.test(response.text));
  assert.match(response.text, /presenter guide explains the set-up/);
});

// Delivery, returns and support promises are not backed by anything in the demo, so no shopper page may show them.
const UNBACKED_OFFERS = [/next-day delivery/i, /30-day returns/i, /24\/7 support/i];

test('no shopper page carries an unbacked delivery, returns or support offer', async () => {
  const request = browser();
  const pages = [
    ['/', (await request('/')).text],
    ['/devices/iphone-16-pro', (await request('/devices/iphone-16-pro')).text],
  ];
  const installments = await request('/installments');
  assert.equal(installments.status, 302);
  assert.equal(installments.location, '/basic?type=installments');
  pages.push(['/installments', (await request(installments.location)).text]);
  for (const [pagePath, html] of pages) {
    const text = visibleText(html);
    for (const pattern of UNBACKED_OFFERS) assert.ok(!pattern.test(text), `${pagePath} still shows ${pattern}`);
  }
});

test('the installments template carries no unbacked offer either', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'views', 'installments.hbs'), 'utf8');
  for (const pattern of UNBACKED_OFFERS) assert.ok(!pattern.test(source), `installments.hbs still shows ${pattern}`);
});
