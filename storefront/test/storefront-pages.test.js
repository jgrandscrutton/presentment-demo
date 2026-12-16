const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const devices = require('../../data/devices');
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

test('the OnePlus 13 entry carries its full name, and the display name does not repeat the brand', () => {
  const oneplus = devices.find(item => item.id === 'oneplus-13');
  assert.equal(oneplus.brand, 'OnePlus');
  assert.equal(oneplus.name, 'OnePlus 13');
  assert.equal(oneplus.displayName, 'OnePlus 13');
});

test('device pages print the OnePlus brand once', async () => {
  const request = browser();
  const detail = await request('/devices/oneplus-13');
  assert.equal(detail.status, 200);
  assert.ok(!/OnePlus\s+OnePlus/.test(visibleText(detail.text)));
  assert.match(detail.text, /<title>OnePlus 13 \| Merchant/);
  assert.match(detail.text, /<h1 class="detail-title">OnePlus 13<\/h1>/);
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

test('the basket summary runs Total, Pay Later, Checkout, then the express payments', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const cart = await request('/cart');
  assert.equal(cart.status, 200);
  const totalAt = cart.text.indexOf('class="cart-summary-total"');
  const payLaterAt = cart.text.indexOf('data-paylater-message data-paylater-amount=');
  const checkoutAt = cart.text.indexOf('class="btn btn-primary cart-checkout"');
  const paypalAt = cart.text.indexOf('data-paypal-buttons');
  assert.ok(totalAt > 0 && payLaterAt > 0 && checkoutAt > 0 && paypalAt > 0);
  assert.ok(totalAt < payLaterAt, 'the Pay Later message sits under the total');
  assert.ok(payLaterAt < checkoutAt, 'Checkout comes after the message');
  assert.ok(checkoutAt < paypalAt, 'the PayPal area comes after Checkout, so it stays in the first view');
  assert.match(cart.text, /data-paylater-placement="cart" data-paylater-layout="text"/);
  assert.ok(!/href="#"/.test(cart.text));
});

test('the basket puts Checkout before the PayPal buttons, and shows no wallet availability note', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const cart = await request('/cart');
  const paypalAt = cart.text.indexOf('data-paypal-buttons');
  const checkoutAt = cart.text.indexOf('class="btn btn-primary cart-checkout"');
  assert.ok(paypalAt > 0 && checkoutAt > 0);
  assert.ok(checkoutAt < paypalAt, 'Checkout comes before the PayPal buttons');
  assert.doesNotMatch(cart.text, /data-wallet-availability|data-audience/);
});

test('the basket is titled Your basket, with Continue shopping as a text link under the items', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const cart = await request('/cart');
  assert.match(cart.text, /<h1>Your basket<\/h1>/);
  assert.match(cart.text, /<title>Your basket/);
  assert.match(cart.text, /<p class="cart-continue"><a href="\/devices">&larr; Continue shopping<\/a><\/p>/);
  assert.match(cart.text, /<h2 class="cart-summary-title">Order summary<\/h2>/);
  assert.doesNotMatch(cart.text, /Your Basket|Order Summary/);
});

test('the checkout steps share one breadcrumb, and the Pay Later slot appears once per step, under the total', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  await request('/checkout/account', null, { form: { email: 'shopper@example.test' } });
  const account = await request('/checkout');
  assert.equal(account.status, 200);
  assert.match(account.text, /<p class="page-breadcrumb">/);
  assert.doesNotMatch(account.text, /checkout-breadcrumb/);
  assert.match(account.text, /<h2 class="co-section-title">Contact details<\/h2>/);
  assert.equal((account.text.match(/data-paylater-message/g) || []).length, 1, 'one Pay Later slot on the account step');
  assert.ok(account.text.indexOf('class="cart-summary-total"') < account.text.indexOf('data-paylater-placement="payment"'), 'the slot sits under the total');
  await request('/checkout/shipping', null, { form: { firstName: 'Ada', lastName: 'Lovelace', line1: '1 Test Street', city: 'London', postcode: 'EC1A 1BB', country: 'GB' } });
  const shipping = await request('/checkout/shipping');
  assert.equal((shipping.text.match(/data-paylater-message/g) || []).length, 1, 'one Pay Later slot on the shipping step');
  assert.match(shipping.text, /<a href="\/checkout" class="co-change">/, 'the guest contact has a Change link');
  const payment = await request('/checkout/payment');
  assert.equal((payment.text.match(/data-paylater-message/g) || []).length, 1, 'one Pay Later slot on the payment step');
  assert.match(payment.text, /<h2 class="co-section-title">Pay with PayPal or a wallet<\/h2>/);
  assert.match(payment.text, /data-saved-methods[\s\S]*data-paypal-buttons[\s\S]*data-express-wallets/, 'saved card, PayPal and Pay Later, then the wallets');
  assert.doesNotMatch(payment.text, /Express checkout/, 'the payment step names no Express checkout');
  assert.match(payment.text, /<h2 class="co-section-title">Pay by card<\/h2>/);
  assert.match(payment.text, /data-payment-feedback/);
  assert.match(payment.text, /<p class="detail-label">Shipping to<\/p>/);
  assert.match(payment.text, /<a href="\/checkout\/shipping" class="co-change">Change<\/a>/);
  assert.ok(payment.text.indexOf('>Pay by card<') < payment.text.indexOf('data-local-payments'), 'pay by bank comes last');
});

test('the basket line subtotals add up to the displayed total, in pence', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  await request('/cart/add', { deviceId: 'samsung-s25', storageIndex: 1, colour: 'Mint' });
  await request('/cart/add', { deviceId: 'oneplus-13', storageIndex: 0, colour: 'Arctic Dawn' });
  const html = (await request('/cart')).text;
  const lines = [...html.matchAll(/class="cart-item-subtotal">£([0-9.,]+)<\/div>/g)].map(match => Math.round(Number(match[1].replace(/,/g, '')) * 100));
  const shown = html.match(/class="cart-summary-total">[\s\S]*?<span>£([0-9.,]+)<\/span>/);
  assert.equal(lines.length, 3);
  assert.ok(shown, 'total is rendered');
  assert.equal(Math.round(Number(shown[1].replace(/,/g, '')) * 100), lines.reduce((sum, value) => sum + value, 0));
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

// The confirmation page renders with a fixed order, so its receipt rule is tested without a payment.
function renderConfirmation(order) {
  return new Promise((resolve, reject) => {
    app.render('checkout-confirmation', { title: 'Order confirmed | Checkout', order }, (error, html) => (error ? reject(error) : resolve(html)));
  });
}

test('the confirmation page has one heading, Order confirmed, and labels the total as paid today', async () => {
  const html = await renderConfirmation({ transactionId: 'preview-txn-0002', total: 1199, cart: [] });
  assert.match(html, /<h1>Order confirmed<\/h1>/);
  assert.doesNotMatch(html, /Order Confirmed/);
  assert.match(html, /Paid today/);
  assert.doesNotMatch(html, /Total paid/);
  assert.doesNotMatch(html, /Thank you for your order!<\/h2>/);
  assert.match(html, /Thank you for your order\. Your payment has been processed successfully\./);
  const template = fs.readFileSync(path.join(__dirname, '..', 'views', 'checkout-confirmation.hbs'), 'utf8');
  assert.doesNotMatch(template, /<h2/, 'the confirmation page has no second heading');
});

test('the confirmation shows size and colour only when the line has them', async () => {
  const plan = await renderConfirmation({ total: '0.00', cart: [{ displayName: 'Basic plan', emoji: '📄', quantity: 1, upfrontPrice: 0 }] });
  assert.match(plan, /Basic plan/);
  assert.doesNotMatch(plan, /co-summary-meta/, 'a plan line has no size or colour meta');
  const device = await renderConfirmation({ total: '1199.00', cart: [{ displayName: 'OnePlus 13', emoji: '📱', size: '256GB', colour: 'Black Eclipse', quantity: 1, upfrontPrice: 1199 }] });
  assert.match(device, /<p class="co-summary-meta">256GB · Black Eclipse × 1<\/p>/);
});

test('the confirmation page never shows the transaction ID', async () => {
  const html = await renderConfirmation({ transactionId: 'preview-txn-0001', total: 1199, cart: [] });
  assert.doesNotMatch(html, /preview-txn-0001/);
  assert.doesNotMatch(html, /Transaction:/);
  assert.match(html, /Order summary/, 'the rest of the receipt still renders');
});

test('the confirmation page shows the order reference under the lead when the route supplies one', async () => {
  const html = await renderConfirmation({ transactionId: 'preview-txn-0003', orderReference: 'MC-1A2B3C4D', total: 1199, cart: [] });
  assert.match(html, /<p class="confirmation-reference">Order reference MC-1A2B3C4D<\/p>/);
  assert.ok(html.indexOf('confirmation-reference') > html.indexOf('confirmation-lead'), 'the reference follows the lead');
  assert.doesNotMatch(html, /preview-txn-0003/, 'the transaction ID stays hidden next to the reference');
});

test('the confirmation page shows no order reference when the order has none', async () => {
  const html = await renderConfirmation({ transactionId: 'preview-txn-0004', total: 1199, cart: [] });
  assert.doesNotMatch(html, /Order reference/);
  assert.doesNotMatch(html, /<p class="confirmation-reference">/);
  assert.match(html, /Order summary/, 'the rest of the receipt still renders');
});

const readFile = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('a failed payment setup or quote hides the billing terms and consent, so "Preparing" never stays on screen', () => {
  const script = readFile('public/scripts/storefront-payment.js');
  assert.match(script, /const showBillingRows = visible => \{ for \(const row of billingRows\(\)\) row\.hidden = !visible; \};/);
  assert.match(script, /catch \(error\) \{ feedback\.textContent = error\.message; collapseAll\(\); showBillingRows\(false\);/, 'the page setup failure hides the rows');
  assert.match(script, /if \(version === quoteVersion\) \{ feedback\.textContent = error\.message; showBillingRows\(false\); \}/, 'a failed quote hides them too');
  assert.match(script, /showBillingRows\(true\);/, 'a ready quote shows them again');
  assert.match(script, /const sources = recurring \? \[paypal\.FUNDING\.PAYPAL\] : \[paypal\.FUNDING\.PAYPAL, paypal\.FUNDING\.PAYLATER\];/, 'the funding-source line stays byte-identical');
});

test('the device and plan cards stay in view at desktop widths, and release when the columns stack', () => {
  for (const file of ['views/device-detail.hbs', 'views/plan-detail.hbs']) {
    const view = readFile(file);
    assert.match(view, /\.detail-visual \{[^}]*position: sticky;[^}]*top: 84px;[^}]*align-self: start;/, `${file}: the card is sticky, below the nav, and not stretched`);
    const stacked = view.slice(view.indexOf('@media (max-width: 860px)'));
    assert.match(stacked, /\.detail-visual \{ position: relative; top: auto; \}/, `${file}: the card scrolls with the page when the columns stack`);
  }
});

test('the basket shows a unit price only for more than one, as "each", and the line total always', async () => {
  const request = browser();
  await request('/cart/add', { deviceId: 'iphone-16-pro', storageIndex: 0, colour: 'Black Titanium' });
  const single = await request('/cart');
  assert.doesNotMatch(single.text, /class="cart-item-price"/, 'one item shows only its line total');
  const size = single.text.match(/name="size" value="([^"]*)"/)[1];
  const colour = single.text.match(/name="colour" value="([^"]*)"/)[1];
  await request('/cart/update', { deviceId: 'iphone-16-pro', size, colour, quantity: 2 });
  const pair = await request('/cart');
  assert.match(pair.text, /class="cart-item-price">[^<]+ each<\/p>/, 'two or more show the unit price as each');
  assert.match(pair.text, /class="cart-item-subtotal">[^<]+<\/div>/, 'the line total stays');
});

test('the basket express label sits 12px above the first PayPal button, and the shared spacing is unchanged', () => {
  const cart = readFile('views/cart.hbs');
  assert.match(cart, /\.cart-express \.express-checkout-label \{ margin: 0; \}/);
  assert.match(cart, /\.cart-express \[data-paypal-buttons\] > div:first-child \{ margin-top: 0; \}/);
  const css = readFile('public/css/style.css');
  assert.match(css, /\.express-checkout-label \{[^}]*margin: 0 0 8px; \}/, 'the shared label rule, used on the device page, is unchanged');
  assert.match(css, /\[data-paypal-buttons\] > div \{ margin-top: 10px; \}/, 'the shared button spacing, used elsewhere, is unchanged');
});

test('the home Pay Later band is slim: 10px or less of vertical padding around the 20/1 message', () => {
  const css = readFile('public/css/style.css');
  const band = css.match(/\.paylater-banner \{ padding: ([\d.]+)px 0; background: #f5f7ff; \}/);
  assert.ok(band, 'the band keeps one padding rule');
  assert.ok(Number(band[1]) <= 10, `band padding ${band[1]}px is more than 10px`);
  assert.match(css, /\[data-paylater-band\] \[data-paylater-message\]:not\(\[hidden\]\) \{ aspect-ratio: 20 \/ 1; \}/, 'the message still reserves its 20/1 height');
});

test('no storefront view carries an audience attribute, so nothing is hidden by a Business or Technical switch', () => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  const files = walk(path.join(__dirname, '..', 'views'));
  assert.ok(files.length > 10, 'the views are found');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /data-audience|Technical/, `${path.relative(path.join(__dirname, '..'), file)} has no audience or Technical wording`);
  }
});
