const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const session = require('express-session');
const devices = require('../data/devices');
const paymentRouter = require('../routes/storefront-payment');
const { createPaymentStore } = require('../services/payment-store');

// The gateway stub is installed before the app loads, so no test ever reaches Braintree.
const device = devices[0];
const CARD_NUMBER = '4000000000002701';
const RETURNING_ID = 'bt-customer-jordan';
const clientTokens = [], customerCreates = [], sales = [];
const customers = new Map();
let failCustomerCreate = false;
const missing = () => { throw Object.assign(new Error('Not found'), { type: 'notFoundError' }); };
function stubGateway() {
  return {
    merchantAccount: { all: callback => callback(null, [{ id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' }]), find: async () => ({ id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' }) },
    clientToken: { generate: async options => { clientTokens.push(options); return { clientToken: 'test-client-token' }; } },
    customer: {
      find: async id => customers.get(id) || missing(),
      // Mirrors Braintree: a request without an id gets one back, with the card vaulted on the customer.
      create: async data => {
        customerCreates.push(data);
        if (failCustomerCreate) return { success: false, message: 'Sandbox rejected the request' };
        const id = data.id || RETURNING_ID;
        const customer = { id, firstName: data.firstName, lastName: data.lastName, email: data.email, creditCards: data.creditCard ? [{ token: 'vault-card-2701', last4: '2701', cardType: 'Visa', bin: '400000' }] : [] };
        customers.set(id, customer);
        return { success: true, customer };
      },
    },
    paymentMethod: { delete: async () => ({ success: true }) },
    paymentMethodNonce: { find: async nonce => ({ type: 'CreditCard', threeDSecureInfo: { liabilityShifted: true } }), create: async () => ({ paymentMethodNonce: { nonce: 'nonce-from-vault', details: { bin: '400000' } } }) },
    plan: { all: async () => [{ id: 'monthly-gbp', currencyIsoCode: 'GBP', billingFrequency: 1 }] },
    transaction: { sale: async options => { sales.push(options); return { success: true, transaction: { id: `sandbox-transaction-${sales.length}`, amount: options.amount, creditCard: { token: `vault-card-${sales.length}`, last4: '1111', cardType: 'Visa', bin: '411111' } } }; } },
  };
}

const gateway = stubGateway();
const gatewayPath = require.resolve('../config/braintree');
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
process.env.MERCHANT_ACCOUNT_ID = '';
process.env.PAYMENTS_DB_PATH = ':memory:';
const app = require('../app');
const { store } = require('../config/payment-runtime');
let server;
let base;
before(async () => {
  server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

// A browser keeps one session cookie, as a shopper's browser does.
function browser(baseUrl = base) {
  let cookie;
  return async function request(path, body) {
    const response = await fetch(baseUrl + path, {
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

// Raw requests let a test choose the Host and forwarding headers, as a tunnel or another computer on the network would send them.
function rawRequest(path, { method = 'GET', headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const outgoing = http.request({
      host: '127.0.0.1', port: server.address().port, path, method,
      headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }), ...headers },
    }, response => {
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, text }));
    });
    outgoing.on('error', reject);
    if (payload !== undefined) outgoing.write(payload);
    outgoing.end();
  });
}

// Captures everything the server writes to the console while the work runs, so card data can be checked for.
async function captureConsole(work) {
  const lines = [];
  const originals = {};
  for (const level of ['log', 'info', 'warn', 'error']) {
    originals[level] = console[level];
    console[level] = (...args) => lines.push(args.map(value => (value instanceof Error ? `${value.message} ${value.stack}` : String(value))).join(' '));
  }
  try { return { result: await work(), output: lines.join('\n') }; } finally { Object.assign(console, originals); }
}

test('a new shopper starts as a guest, with no saved methods and no Sandbox customer', async () => {
  const request = browser();
  const persona = (await request('/api/storefront/persona')).json();
  assert.equal(persona.mode, 'guest');
  assert.equal(persona.signedIn, false);
  assert.equal(persona.canSaveCard, false);
  assert.deepEqual(persona.savedMethods, []);
  assert.equal(customerCreates.length, 0);
});

test('the first switch to returning creates the Sandbox customer with the 2701 test card, and never logs the card', async () => {
  const request = browser();
  const { result: switched, output } = await captureConsole(() => request('/api/storefront/persona', { mode: 'returning' }));
  assert.equal(switched.status, 200);
  const view = switched.json();
  assert.equal(view.mode, 'returning');
  assert.equal(view.name, 'Jordan Lee');
  assert.equal(view.email, 'jordan.lee@example.com');
  assert.equal(view.signedIn, true);
  assert.equal(view.canSaveCard, true);
  assert.deepEqual(view.savedMethods.map(({ label, type }) => ({ label, type })), [{ label: 'Visa ··2701', type: 'CreditCard' }]);
  assert.doesNotMatch(switched.text, /4000000000002701|expirationDate|cvv/, 'the response never carries card details');
  assert.doesNotMatch(output, /4000000000002701|\b123\b/, 'the card is never logged');

  assert.equal(customerCreates.length, 1);
  const [create] = customerCreates;
  assert.equal(create.id, undefined, 'Braintree assigns the customer id');
  assert.deepEqual(create, {
    firstName: 'Jordan', lastName: 'Lee', email: 'jordan.lee@example.com',
    creditCard: { number: CARD_NUMBER, expirationDate: '01/2029', cvv: '123', cardholderName: 'Jordan Lee', options: { verifyCard: false } },
  });
  const stored = store.get('customer', 'demo-returning-customer', 'demo-returning-customer');
  assert.deepEqual({ id: stored.id, ready: stored.ready }, { id: RETURNING_ID, ready: true });
});

test('later switches to returning reuse the customer, and the client token carries its id', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'guest' });
  const again = await request('/api/storefront/persona', { mode: 'returning' });
  assert.equal(again.status, 200);
  assert.equal(customerCreates.length, 1, 'no second customer is created');
  const token = (await request('/api/storefront/client-token')).json();
  assert.equal(token.returningCustomer, true);
  assert.equal(clientTokens.at(-1).customerId, RETURNING_ID);
});

test('first-time and guest shoppers never inherit the returning customer', async () => {
  const request = browser();
  const firstTime = (await request('/api/storefront/persona', { mode: 'first-time' })).json();
  assert.equal(firstTime.mode, 'first-time');
  assert.equal(firstTime.name, 'Alex Morgan');
  assert.equal(firstTime.signedIn, true);
  assert.deepEqual(firstTime.savedMethods, []);
  const tokenFirst = (await request('/api/storefront/client-token')).json();
  assert.equal(tokenFirst.returningCustomer, false);
  assert.equal(clientTokens.at(-1).customerId, undefined);

  const guest = (await request('/api/storefront/persona', { mode: 'guest' })).json();
  assert.equal(guest.name, 'Guest');
  assert.equal(guest.signedIn, false);
  assert.equal(guest.canSaveCard, false);
  assert.deepEqual(guest.savedMethods, []);
  assert.deepEqual((await request('/api/storefront/persona')).json(), guest);
  assert.equal(customerCreates.length, 1, 'switching to first-time or guest creates no customer');
});

test('an unknown persona is refused and the shopper keeps their current one', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'first-time' });
  const refused = await request('/api/storefront/persona', { mode: 'admin' });
  assert.equal(refused.status, 400);
  assert.equal((await request('/api/storefront/persona')).json().mode, 'first-time');
});

test('signed-in checkout shows the persona and prefills the address, which stays editable', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'returning' });
  assert.equal((await request('/cart/add', { deviceId: device.id, storageIndex: 0, colour: device.colours[0] })).status, 200);

  const account = await request('/checkout');
  assert.equal(account.status, 200);
  assert.match(account.text, /data-signed-in-account/);
  assert.match(account.text, /Signed in as <strong[^>]*>Jordan Lee<\/strong> \(jordan\.lee@example\.com\)/);
  assert.doesNotMatch(account.text, /guest-email/, 'a signed-in shopper is not asked for an email');

  assert.equal((await request('/checkout/account', {})).location, '/checkout/shipping');
  const shipping = await request('/checkout/shipping');
  assert.match(shipping.text, /id="ship-first"[^>]*value="Jordan"/);
  assert.match(shipping.text, /id="ship-line1"[^>]*value="12 Example Road"/);
  assert.match(shipping.text, /id="ship-postcode"[^>]*value="LS1 4AP"/);
});

test('guest checkout asks for an email, and the signed-in details are cleared on switching', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'first-time' });
  await request('/cart/add', { deviceId: device.id, storageIndex: 0, colour: device.colours[0] });
  assert.equal((await request('/checkout')).text.includes('data-signed-in-account'), true);
  await request('/api/storefront/persona', { mode: 'guest' });
  const guest = await request('/checkout');
  assert.match(guest.text, /id="guest-email"/);
  assert.doesNotMatch(guest.text, /data-signed-in-account/);
  assert.equal((await request('/checkout/shipping')).location, '/checkout');
});

test('a failed Sandbox provisioning shows a plain error and leaves the session on its previous persona', async () => {
  const isolatedGateway = stubGateway();
  isolatedGateway.customer.create = async data => { customerCreates.push(data); return { success: false, message: `rejected ${data.creditCard.number}` }; };
  const isolatedStore = createPaymentStore(':memory:');
  const isolated = express();
  isolated.use(express.json());
  isolated.use(session({ secret: 'test-only', resave: false, saveUninitialized: false }));
  isolated.use('/api/storefront', paymentRouter(isolatedGateway, { store: isolatedStore }));
  const instance = await new Promise(resolve => { const listening = isolated.listen(0, '127.0.0.1', () => resolve(listening)); });
  try {
    const request = browser(`http://127.0.0.1:${instance.address().port}`);
    const previous = (await request('/api/storefront/persona')).json();
    const count = customerCreates.length;
    const { result: failed, output } = await captureConsole(() => request('/api/storefront/persona', { mode: 'returning' }));
    assert.equal(failed.status, 502);
    assert.match(failed.json().error, /Could not set up the returning customer/);
    assert.doesNotMatch(failed.text, /4000000000002701/);
    assert.doesNotMatch(output, /4000000000002701/, 'a provider rejection never reaches the logs with card data');
    assert.equal(customerCreates.length, count + 1);
    assert.deepEqual((await request('/api/storefront/persona')).json(), previous, 'the session stays on the previous persona');
    assert.equal(isolatedStore.get('customer', 'demo-returning-customer', 'demo-returning-customer'), undefined, 'no ready customer is stored');
  } finally { await new Promise(resolve => instance.close(resolve)); }
});

test('provisioning creates no billing agreements', () => {
  assert.deepEqual(store.list('agreement', 'demo-returning-customer'), []);
});

// Guests never vault: the checkout hides the save box, and a posted flag must not save a card either.
test('a guest checkout never saves a card, even when the request asks for it', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'guest' });
  const quoted = (await request('/api/storefront/quote', { kind: 'device', deviceId: device.id, storageIndex: 0, colour: device.colours[0] })).json();
  const creates = customerCreates.length, saleCount = sales.length;
  const paid = await request('/api/storefront/pay', { quoteId: quoted.id, nonce: 'nonce-guest-card', email: 'guest@example.com', savePaymentMethod: true });
  assert.equal(paid.status, 200, paid.text);
  assert.equal(sales.length, saleCount + 1, 'the sale itself still goes through');
  assert.equal(customerCreates.length, creates, 'no Braintree customer is created for a guest');
  assert.equal(sales.at(-1).options.storeInVaultOnSuccess, undefined, 'the card is not vaulted');
  assert.equal(sales.at(-1).customerId, undefined);
});

// Positive control for the test above: a signed-in shopper who ticks save does get a vaulted card.
test('a first-time customer who ticks save gets a Braintree customer and a vaulted card', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'first-time' });
  const quoted = (await request('/api/storefront/quote', { kind: 'device', deviceId: device.id, storageIndex: 0, colour: device.colours[0] })).json();
  const creates = customerCreates.length;
  const paid = await request('/api/storefront/pay', { quoteId: quoted.id, nonce: 'nonce-first-time-card', savePaymentMethod: true });
  assert.equal(paid.status, 200, paid.text);
  assert.equal(customerCreates.length, creates + 1);
  assert.equal(sales.at(-1).options.storeInVaultOnSuccess, true);
  assert.equal(typeof sales.at(-1).customerId, 'string');
});

test('a guest cannot start a plan, because plans always save a payment method', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'guest' });
  const quoted = (await request('/api/storefront/quote', { kind: 'plan', planId: 'basic', contractLengthId: '12month' })).json();
  assert.ok(quoted.id, 'the guest can see the plan quote');
  const creates = customerCreates.length, saleCount = sales.length;
  const refused = await request('/api/storefront/pay', { quoteId: quoted.id, nonce: 'nonce-guest-plan', email: 'guest@example.com', billingConsent: true });
  assert.equal(refused.status, 409);
  assert.match(refused.json().error, /guests cannot buy one/);
  assert.equal(sales.length, saleCount, 'nothing is charged');
  assert.equal(customerCreates.length, creates, 'no customer is created');
});

test('a remote visitor cannot switch the shared shopper, but can still read it', async () => {
  const request = browser();
  await request('/api/storefront/persona', { mode: 'first-time' });
  const count = customerCreates.length;
  const hostRefused = await rawRequest('/api/storefront/persona', { method: 'POST', headers: { host: 'demo.example.ngrok.app' }, body: { mode: 'returning' } });
  const forwardedRefused = await rawRequest('/api/storefront/persona', { method: 'POST', headers: { host: '127.0.0.1', 'x-forwarded-for': '203.0.113.9' }, body: { mode: 'returning' } });
  assert.equal(hostRefused.status, 403);
  assert.equal(forwardedRefused.status, 403);
  assert.equal(customerCreates.length, count, 'the returning customer is not provisioned from a remote request');
  const readable = await rawRequest('/api/storefront/persona', { headers: { host: 'demo.example.ngrok.app' } });
  assert.equal(readable.status, 200);
  assert.equal(JSON.parse(readable.text).mode, 'guest', 'a remote visitor sees a fresh session, not the presenter\'s');
  assert.equal((await request('/api/storefront/persona')).json().mode, 'first-time', 'the presenter keeps their persona');
});
