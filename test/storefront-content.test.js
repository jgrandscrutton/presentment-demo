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

// Handlebars escapes these in attribute and text output, so the raw catalogue strings need the same escaping to match the HTML.
const escapeHtml = value => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

test('home features four devices from the catalogue, each a whole-card link with the upfront price and no monthly price', async () => {
  const home = (await browser()('/')).text;
  const featured = ['iphone-16-pro', 'samsung-s25-ultra', 'google-pixel-9-pro', 'nothing-phone-3'];
  assert.match(home, /<h2 class="section-title">Featured devices<\/h2>/);
  const cards = [...home.matchAll(/<a href="\/devices\/([^"]+)" class="product-card">([\s\S]*?)<\/a>/g)];
  assert.deepEqual(cards.map(([, id]) => id), featured);
  for (const [, id, body] of cards) {
    const device = devices.find(item => item.id === id);
    assert.ok(body.includes(`<p class="product-card-brand">${device.brand}</p>`), `${id} brand`);
    assert.ok(body.includes(`<p class="product-card-name">${device.name}</p>`), `${id} name`);
    assert.ok(body.includes(`>${formatMoney(device.storage[0].upfrontPrice)}</div>`), `${id} upfront price`);
    assert.doesNotMatch(body, /\/mo|monthly|data-paylater/i, `${id} carries no monthly price or Pay Later message`);
    if (device.badge) assert.ok(body.includes(`>${device.badge}</span>`), `${id} shows its data badge`);
    else assert.doesNotMatch(body, /product-badge/, `${id} has no badge in the data`);
  }
  assert.doesNotMatch(home, /Best value/, 'the Nothing card no longer invents a badge');
});

test('the home hero badge quotes the cheapest fixed plan, and the home plan cards come from the plan data', async () => {
  const home = (await browser()('/')).text;
  const lowest = Math.min(...fixedPlans.map(plan => plan.baseMonthlyPrice));
  assert.ok(shopperText(home).includes(`From ${formatMoney(lowest)} /month`), 'the hero badge reads From £8 /month');
  assert.doesNotMatch(home, /£29/, 'the old hard-coded hero price is gone');
  for (const plan of fixedPlans) {
    assert.ok(home.includes(`<p class="plan-tagline">${escapeHtml(plan.tagline)}</p>`), `${plan.id} tagline`);
    for (const feature of plan.features) assert.ok(home.includes(`<li>${escapeHtml(feature)}</li>`), `${plan.id} feature ${feature}`);
    assert.ok(home.includes(`>Choose ${plan.name}</a>`), `${plan.id} button`);
  }
  assert.match(home, /<div class="plan-card featured">\s*<div class="plan-featured-tag">Most popular<\/div>/, 'the badged plan keeps the featured styling');
});

test('Pay Later appears once per page in its place: the home band, one line on /devices, and under the device price', async () => {
  const request = browser();
  const count = html => (html.match(/data-paylater-message/g) || []).length;

  const home = (await request('/')).text;
  assert.equal(count(home), 1, 'home has one slot');
  assert.match(home, /<section class="paylater-banner" data-paylater-band>[\s\S]*?<div data-paylater-message data-paylater-placement="home" data-paylater-layout="flex"><\/div>/);
  assert.doesNotMatch(home, /data-paylater-amount/, 'the home slot carries no amount');

  const listing = (await request('/devices')).text;
  assert.equal(count(listing), 1, 'the devices page has one slot');
  assert.match(listing, /<div class="results-row">\s*<p[^>]*>Showing \d+ devices?<\/p>\s*<div data-paylater-message data-paylater-placement="category" data-paylater-layout="text"><\/div>\s*<\/div>/);
  assert.doesNotMatch(listing.slice(listing.indexOf('class="product-grid"')), /data-paylater/, 'no slot inside the product cards');
  assert.doesNotMatch(listing, /paylater-band/, 'the listing has no band');

  const device = (await request('/devices/iphone-16-pro')).text;
  assert.equal(count(device), 1, 'the device page has one slot');
  assert.match(device, /<div class="detail-price-block">\s*<div class="detail-price"><span id="price-upfront">£1,199<\/span><\/div>\s*<div data-paylater-message data-paylater-amount="1199" data-paylater-placement="product" data-paylater-layout="text"><\/div>\s*<\/div>/);
});

test('plans and the plan pages carry no Pay Later message, and /basic carries none either', async () => {
  const request = browser();
  for (const pagePath of ['/plans', '/plans/basic', '/plans/autotopup', '/basic']) {
    const html = (await request(pagePath)).text;
    assert.doesNotMatch(html, /data-paylater/, `${pagePath} has no Pay Later`);
  }
});

test('the device page keeps the colour and storage pickers in the info column, under the price and above Add to basket', async () => {
  const html = (await browser()('/devices/iphone-16-pro')).text;
  const visualAt = html.indexOf('class="detail-visual"');
  const infoAt = html.indexOf('class="detail-info"');
  const priceAt = html.indexOf('class="detail-price-block"');
  const colourAt = html.indexOf('class="colour-pill');
  const storageAt = html.indexOf('class="storage-pill');
  const basketAt = html.indexOf('id="add-to-basket"');
  assert.ok(visualAt > 0 && infoAt > visualAt, 'the image card comes before the info column');
  assert.doesNotMatch(html.slice(visualAt, infoAt), /colour-pill|storage-pill/, 'the image card holds only the badge and emoji');
  assert.ok(infoAt < priceAt && priceAt < colourAt && colourAt < storageAt && storageAt < basketAt, 'price, then colour, then storage, then Add to basket');
  assert.match(html, /<p class="detail-label">Colour<\/p>/);
  assert.match(html, /<p class="detail-label">Storage<\/p>/);
});

test('the basket feedback line sits straight under Add to basket, and the express area follows it', async () => {
  const html = (await browser()('/devices/iphone-16-pro')).text;
  assert.match(html, /<button id="add-to-basket"[^>]*>Add to basket<\/button>\s*<\/div>\s*<p id="basket-feedback" class="basket-feedback" role="status" hidden><\/p>\s*<div class="detail-paypal-actions">/);
  assert.doesNotMatch(html, /id="basket-feedback" style=/, 'the old inline-styled feedback div is gone');
  assert.match(html, /<div data-storefront-payment data-kind="device" data-device-id="iphone-16-pro">/);
  assert.match(html, /<p class="express-checkout-label" data-express-label hidden>Express checkout<\/p>/);
});

test('the device page reduces the hero padding and tagline margin, and drops the trust strip', async () => {
  for (const pagePath of ['/devices/iphone-16-pro', '/plans/basic', '/plans/autotopup']) {
    const html = (await browser()(pagePath)).text;
    assert.doesNotMatch(html, /class="detail-trust"/, pagePath);
    assert.doesNotMatch(shopperText(html), /Secure checkout|Use on any device/, pagePath);
  }
  const device = (await browser()('/devices/iphone-16-pro')).text;
  assert.match(device, /\.detail-hero \{ background: var\(--pp-white\); padding: 32px 0;/);
  assert.match(device, /\.detail-tagline \{ color: var\(--pp-muted\); font-size: 1rem; margin-bottom: 16px;/);
});

test('related devices and other plans are whole-card links, like the listing cards', async () => {
  const request = browser();
  const device = (await request('/devices/iphone-16-pro')).text;
  assert.doesNotMatch(device, /<div class="product-card">/, 'no inert product cards');
  const related = device.slice(device.indexOf('You might also like'));
  assert.ok((related.match(/<a href="\/devices\/[^"]+" class="product-card">/g) || []).length > 0, 'related devices are links');
  assert.doesNotMatch(related, />View</, 'related devices have no View button');

  const plan = (await request('/plans/basic')).text;
  const others = plan.slice(plan.indexOf('Other plans'));
  assert.doesNotMatch(others, /<div class="plan-card/, 'no inert plan cards');
  assert.match(others, /<a href="\/plans\/[^"]+" class="plan-card/, 'other plans are links');
});

test('the contract selector sits under the price in the right column, and the image card keeps only the badge and icon', async () => {
  const html = (await browser()('/plans/standard')).text;
  const visualAt = html.indexOf('class="detail-visual"');
  const infoAt = html.indexOf('class="detail-info"');
  const priceAt = html.indexOf('class="detail-price-block"');
  const contractAt = html.indexOf('class="contract-options"');
  const paymentAt = html.indexOf('class="plan-signin-notice"');
  assert.ok(visualAt > 0 && infoAt > visualAt);
  assert.doesNotMatch(html.slice(visualAt, infoAt), /contract-pill|plan-name|Fixed cost/, 'the image card has no selector or label');
  assert.ok(infoAt < priceAt && priceAt < contractAt && contractAt < paymentAt, 'price, then contract length, then the payment block');
  assert.match(html, /<h1 class="detail-title">Standard plan<\/h1>/);
  assert.match(html, /<title>Standard plan \| Merchant/);
});

test('a guest sees the sign-in notice in place of the plan payment block, and no card submit', async () => {
  const request = browser();
  for (const pagePath of ['/plans/basic', '/plans/autotopup', '/basic']) {
    const html = (await request(pagePath)).text;
    assert.match(html, /Plans save your payment method, so you need to be signed in\./, pagePath);
    assert.doesNotMatch(html, /data-card-submit/, pagePath);
    assert.doesNotMatch(html, /data-storefront-payment/, `${pagePath} has no payment container for a guest`);
  }
});

test('the Choose a customer button renders only when the console is available, and carries the switcher opener', () => {
  for (const relative of ['views/plan-detail.hbs', 'views/basic.hbs']) {
    assert.match(read(relative), /\{\{#if consoleAvailable\}\}\s*<button type="button" class="btn btn-outline" data-open-persona-menu>Choose a customer<\/button>\s*\{\{\/if\}\}/, relative);
  }
});

test('the card button defaults to Continue securely, and the plan page asks for Start plan', () => {
  assert.match(read('views/partials/card-payment.hbs'), /data-card-submit disabled>\{\{#if submitLabel\}\}\{\{submitLabel\}\}\{\{else\}\}Continue securely\{\{\/if\}\}<\/button>/);
  assert.match(read('views/plan-detail.hbs'), /\{\{> card-payment submitLabel="Start plan"\}\}/);
});

test('the catalogue pages use sentence case in their headings and titles', async () => {
  const request = browser();
  const listing = (await request('/devices')).text;
  assert.match(listing, /<h1 style="[^"]*">All devices<\/h1>/);
  assert.match(listing, /<title>Devices \| Merchant/);
  const plans = (await request('/plans')).text;
  assert.match(plans, /data-target="fixed-section">Fixed cost<\/button>/);
  assert.match(plans, /data-target="payg-section">Pay as you go<\/button>/);
  const payg = (await request('/plans/autotopup')).text;
  assert.match(payg, /<h1 class="detail-title">Auto Top-up plan<\/h1>/);
  assert.match(payg, /<p class="detail-label" style="margin-bottom:6px">\s*Pay as you go\s*<\/p>/);
});
