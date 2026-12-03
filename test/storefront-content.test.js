const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const devices = require('../data/devices');
const { fixedPlans, allPlans } = require('../data/plans');
const { formatMoney } = require('../services/format');
const { consentText, quote } = require('../services/storefront-quote');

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

const ROOT = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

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

// The words a shopper reads: no scripts, styles, markup or attribute values. The presenter bar is
// the presenter's own control strip (it names the Sandbox on purpose), so it is not shopper copy.
const shopperText = html => html
  .replace(/<aside class="presenter-bar"[\s\S]*?<\/aside>/g, ' ')
  .replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<script[\s\S]*?<\/script>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ');

test('one en-GB price format: whole pounds without pence, pence only when they matter, commas for thousands', () => {
  assert.equal(formatMoney(1199), '£1,199');
  assert.equal(formatMoney('1199.00'), '£1,199');
  assert.equal(formatMoney(7.6), '£7.60');
  assert.equal(formatMoney('7.60'), '£7.60');
  assert.equal(formatMoney(20), '£20');
  assert.equal(formatMoney(0.5), '£0.50');
  assert.equal(formatMoney(5295), '£5,295');
  assert.equal(formatMoney(10000), '£10,000');
  assert.equal(formatMoney(undefined), '');
});

test('the storefront script carries the same price format as the server, for live price updates', () => {
  const script = read('public/scripts/storefront.js');
  const match = script.match(/function formatMoney\(value\) \{[\s\S]*?\n\}\n/);
  assert.ok(match, 'storefront.js defines formatMoney');
  const clientFormat = new Function(`${match[0]}\nreturn formatMoney;`)();
  for (const value of [0, 0.5, 7.6, 7.2, 20, 999.99, 1199, 1249, 5295, 10000, '1199.00', '7.60', '19']) {
    assert.equal(clientFormat(value), formatMoney(value), String(value));
  }
});

test('every device has a display name that carries its brand exactly once', () => {
  for (const device of devices) {
    assert.ok(device.displayName.startsWith(device.brand), `${device.id} starts with its brand`);
    assert.ok(!new RegExp(`${device.brand}\\s+${device.brand}`).test(device.displayName), `${device.id} does not repeat its brand`);
  }
  const byId = Object.fromEntries(devices.map(device => [device.id, device.displayName]));
  assert.equal(byId['oneplus-13'], 'OnePlus 13');
  assert.equal(byId['samsung-s25'], 'Samsung Galaxy S25');
  assert.equal(byId['google-pixel-9-pro'], 'Google Pixel 9 Pro');
  assert.equal(byId['nothing-phone-3'], 'Nothing Phone (3)');
});

test('payment descriptions and summaries use the display name', () => {
  assert.equal(quote({ kind: 'device', deviceId: 'nothing-phone-3', storageIndex: 0 }).description, '1 × Nothing Phone (3)');
  assert.equal(quote({ kind: 'device', deviceId: 'samsung-s25', storageIndex: 0 }).items[0].displayName, 'Samsung Galaxy S25');
});

const SHOPPER_PAGES = ['/', '/devices', '/devices/oneplus-13', '/devices/iphone-16-pro', '/plans', '/plans/basic', '/plans/standard', '/plans/unlimited', '/plans/autotopup', '/basic'];

test('no shopper page says Sandbox or Installments', async () => {
  const request = browser();
  for (const pagePath of SHOPPER_PAGES) {
    const response = await request(pagePath);
    assert.equal(response.status, 200, pagePath);
    const words = shopperText(response.text);
    assert.doesNotMatch(words, /sandbox/i, `${pagePath} says Sandbox`);
    assert.doesNotMatch(words, /installment/i, `${pagePath} says Installments`);
  }
});

test('the basket and checkout pages say Sandbox nowhere, and show the display name in the summary', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'oneplus-13', storageIndex: 0, colour: 'Black Eclipse' });
  const cart = await request('/cart');
  assert.match(shopperText(cart.text), /OnePlus 13/);
  assert.doesNotMatch(shopperText(cart.text), /OnePlus OnePlus/);
  await request('/checkout/account', null, { form: { email: 'shopper@example.test' } });
  const account = await request('/checkout');
  assert.equal(account.status, 200);
  await request('/checkout/shipping', null, { form: { firstName: 'Ada', lastName: 'Lovelace', line1: '1 Test Street', city: 'London', postcode: 'EC1A 1BB', country: 'GB' } });
  const payment = await request('/checkout/payment');
  assert.equal(payment.status, 200);
  for (const response of [cart, account, payment]) {
    assert.doesNotMatch(shopperText(response.text), /sandbox/i);
    assert.match(response.text, /OnePlus 13/);
  }
});

test('no shopper page repeats the brand in the device name, and the title uses the display name', async () => {
  const request = browser();
  const nothing = await request('/devices/nothing-phone-3');
  assert.match(nothing.text, /<title>Nothing Phone \(3\) \| Merchant/);
  assert.match(nothing.text, /<h1 class="detail-title">Phone \(3\)<\/h1>/);
  assert.match(nothing.text, /Nothing Phone \(3\)<\/span>/, 'the breadcrumb uses the display name');
});

test('the Nothing Phone shows a phone emoji on the home page and on its device page, not the no-phones sign', async () => {
  const request = browser();
  const home = await request('/');
  const card = home.text.match(/<a href="\/devices\/nothing-phone-3" class="product-card">[\s\S]*?<\/a>/);
  assert.ok(card, 'the home page has the Nothing card');
  assert.ok(card[0].includes('📱'), 'the Nothing card shows a phone emoji');
  assert.ok(!card[0].includes('📵'), 'the Nothing card no longer shows the no-phones sign');
  assert.equal(devices.find(device => device.id === 'nothing-phone-3').emoji, '📱');
});

test('the home plan block names and prices match the plans, and each card links to its plan page', async () => {
  const home = (await browser()('/')).text;
  for (const plan of fixedPlans) {
    assert.match(home, new RegExp(`<p class="plan-name">${plan.name}</p>`), `${plan.name} card`);
    assert.match(home, new RegExp(`href="/plans/${plan.id}" class="btn`), `${plan.name} link`);
    assert.match(home, new RegExp(`£${plan.baseMonthlyPrice}<span>/month</span>`), `${plan.name} price`);
  }
  assert.doesNotMatch(shopperText(home), /30-day/i);
  assert.doesNotMatch(shopperText(home), /cancel anytime/i);
});

test('the device pages name real plans in their Available on chips, and each chip links to its plan', async () => {
  const request = browser();
  for (const device of ['iphone-16-pro', 'samsung-s25-ultra', 'iphone-se-4']) {
    const html = (await request(`/devices/${device}`)).text;
    const chips = [...html.matchAll(/<a href="\/plans\/([^"]+)" class="plan-chip">([^<]+)<\/a>/g)];
    assert.ok(chips.length > 0, `${device} has chips`);
    for (const [, id, label] of chips) {
      const plan = allPlans.find(item => item.id === id);
      assert.ok(plan, `${id} is a real plan`);
      assert.equal(label, plan.name);
    }
  }
});

test('fixed plan pages show prices in the pence format, and carry no cancel-anytime line beside the contracts', async () => {
  const request = browser();
  const basic = (await request('/plans/basic')).text;
  assert.match(basic, /£7\.60\/mo/, '12-month Basic price is £7.60');
  assert.match(basic, /£7\.20\/mo/, '24-month Basic price is £7.20');
  assert.doesNotMatch(shopperText(basic), /cancel anytime/i);
  assert.doesNotMatch(shopperText(basic), /30-day/i);
  const unlimited = (await request('/plans/unlimited')).text;
  assert.match(unlimited, /£33\.25\/mo/, '12-month Unlimited price is £33.25');
});

test('device prices use the grouped format, and the raw amounts stay in data attributes', async () => {
  const detail = (await browser()('/devices/iphone-16-pro')).text;
  assert.match(detail, /<span id="price-upfront">£1,199<\/span>/);
  assert.match(detail, /data-upfront="1199"/);
  assert.match(detail, /data-paylater-amount="1199"/);
});

test('the device page puts the wallet note after the PayPal buttons and marks it for the Technical view only', async () => {
  const detail = (await browser()('/devices/iphone-16-pro')).text;
  const paypalAt = detail.indexOf('data-paypal-buttons');
  const noteAt = detail.indexOf('data-wallet-availability');
  assert.ok(paypalAt > 0 && noteAt > 0);
  assert.ok(paypalAt < noteAt, 'the wallet note comes after the PayPal buttons');
  assert.match(detail, /<p data-wallet-availability class="payment-demo-note" data-audience="technical"><\/p>/);
});

test('the transaction ID on the confirmation page is Technical only', () => {
  const confirmation = read('views/checkout-confirmation.hbs');
  assert.match(confirmation, /<p class="payment-receipt" data-audience="technical">Transaction: <strong>/);
});

test('the consent text names no page the shopper cannot see, and uses the pence format', () => {
  const cases = [
    { type: 'subscription', name: 'Basic plan', amountPence: 760, initialPence: 760, cycles: 12, frequency: 'monthly' },
    { type: 'unscheduled', name: 'Auto Top-up', amountPence: 2000, initialPence: 2000, thresholdPence: 1000, cycles: 0 },
    { type: 'recurring', name: 'Variable Monthly', amountPence: 2000, initialPence: 0, cycles: 0, frequency: 'monthly' },
  ];
  for (const billing of cases) {
    const text = consentText(billing);
    assert.doesNotMatch(text, /from Billing|Billing page|manage|cancel/i, billing.type);
    assert.match(text, /£\d/, billing.type);
  }
  assert.equal(consentText(cases[0]), 'Pay £7.60 now, then £7.60 monthly for 11 further payments. Your payment method will be saved for these charges.');
});

test('customer-facing error copy has no developer wording', () => {
  for (const relative of ['routes/storefront-payment.js', 'services/billing-service.js']) {
    const source = read(relative);
    assert.doesNotMatch(source, /Check Billing/, relative);
    assert.doesNotMatch(source, /sandbox credentials/, relative);
  }
});

test('the devices page has no unused hooks, and the plans carry no unused data field', async () => {
  const html = (await browser()('/devices')).text;
  for (const hook of ['data-storefront-messaging', 'data-pp-style-logo-type', 'data-pp-style-text-color', 'id="paypal-feedback"', 'id="plan-feedback"']) {
    assert.ok(!html.includes(hook), `no ${hook} on the storefront`);
  }
  assert.ok(!read('views/devices.hbs').includes('data-storefront-messaging'));
  for (const plan of allPlans) assert.equal(Object.hasOwn(plan, 'data'), false, `${plan.id} has no data field`);
});

test('cookie-parser is gone from the app and the package files, and nothing reads cookies from the request', () => {
  assert.ok(!read('app.js').includes('cookie-parser'));
  const manifest = JSON.parse(read('package.json'));
  assert.equal(manifest.dependencies['cookie-parser'], undefined);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages[''].dependencies['cookie-parser'], undefined);
  assert.equal(lock.packages['node_modules/cookie-parser'], undefined);
  assert.equal(lock.packages['node_modules/cookie-signature'], undefined);
  assert.ok(lock.packages['node_modules/express'], 'express stays in the lock file');
  assert.ok(!/req\.cookies/.test(read('routes/index.js') + read('routes/cart.js') + read('routes/checkout.js')));
});

test('the plan picker offers the contract lengths and starts on the rolling price', async () => {
  const plan = (await browser()('/plans/standard')).text;
  assert.match(plan, /data-contract-id="12month"/);
  assert.match(plan, /id="plan-price">£20<\/span>/, 'the 1-month Standard price shows as £20');
  assert.match(plan, /data-price="19"/, 'the 12-month Standard price is £19');
});
