const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const devices = require('../data/devices');

// The gateway stub is installed before the app loads, so no test ever reaches Braintree.
const device = devices[0];
const sales = [], creates = [], recorded = [];
let accounts = [{ id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' }];
const customers = new Map();
const missing = () => { throw Object.assign(new Error('Not found'), { type: 'notFoundError' }); };
const CARD = 'tokencc_verified_8Hq3Zk1Wp7Rb4f2a';
const PAYPAL = 'tokenpp_approved_6Yt2Nq9Vc1Ld0a3b';
const LOCAL = 'tokenlpm_approved_5Ff6Gg7Hh8Ii9j0k';
const DECLINED = 'tokencc_verified_declined_0Aa1Bb2Cc3Dd';
const TIMEOUT = 'tokencc_verified_timeout_0Aa1Bb2Cc3Dd';
const CLIENT_TOKEN = 'eyJ2ZXJzaW9uIjoyLCJhdXRob3JpemF0aW9uRmluZ2VycHJpbnQiOiJzZWNyZXQtZmluZ2VycHJpbnQifQ==';
const gateway = {
  merchantAccount: { all: callback => callback(null, accounts), find: async id => accounts.find(item => item.id === id) },
  clientToken: { generate: async () => ({ clientToken: CLIENT_TOKEN }) },
  customer: { find: async id => customers.get(id) || missing(), create: async data => { customers.set(data.id, data); return { success: true, customer: data }; } },
  paymentMethod: {
    create: async data => {
      creates.push(data);
      if (data.paymentMethodNonce === DECLINED) return { success: false, message: 'Do Not Honor' };
      return {
        success: true,
        paymentMethod: { token: `vault-${data.customerId}`, bin: '411111', last4: '1111', cardType: 'Visa' },
        verification: { status: 'verified', processorResponseCode: '1000', processorResponseText: 'Approved', threeDSecureInfo: { status: 'authenticate_successful', liabilityShifted: true, liabilityShiftPossible: true, enrolled: 'Y' } },
      };
    },
    delete: async () => ({ success: true }),
  },
  plan: { all: async () => [{ id: 'monthly-gbp', currencyIsoCode: 'GBP', billingFrequency: 1 }] },
  paymentMethodNonce: { find: async nonce => nonce.startsWith('tokencc_') ? { type: 'CreditCard', threeDSecureInfo: { liabilityShifted: nonce.includes('verified') } } : { type: 'PayPalAccount' } },
  transaction: {
    sale: async options => {
      sales.push(options);
      const base = { id: `sandbox-transaction-${sales.length}`, status: 'submitted_for_settlement', type: 'sale', amount: options.amount, currencyIsoCode: options.merchantAccountId === 'eur-sandbox' ? 'EUR' : 'GBP', merchantAccountId: options.merchantAccountId, processorResponseCode: '1000', processorResponseText: 'Approved' };
      if (options.paymentMethodNonce === DECLINED) {
        return { success: false, message: 'Do Not Honor', errors: { deepErrors: () => [{ code: '2001', message: 'Insufficient Funds' }] }, transaction: { id: `declined-${sales.length}`, status: 'processor_declined', amount: options.amount, processorResponseCode: '2001', processorResponseText: 'Insufficient Funds', creditCard: { bin: '411111', last4: '1111', cardType: 'Visa', maskedNumber: '411111******1111', expirationMonth: '01', expirationYear: '29' } } };
      }
      if (options.paymentMethodNonce === TIMEOUT) throw Object.assign(new Error('Gateway timed out'), { type: 'gatewayTimeoutError', statusCode: 504 });
      if (options.paymentMethodNonce === PAYPAL) return { success: true, transaction: { ...base, paymentInstrumentType: 'paypal_account', paypalAccount: { payerEmail: 'buyer@example.test', payerId: 'PAYER123', token: 'vault-paypal' } } };
      if (options.paymentMethodNonce === LOCAL) return { success: true, transaction: { ...base, paymentInstrumentType: 'local_payment' } };
      return { success: true, transaction: { ...base, paymentInstrumentType: 'credit_card', creditCard: { token: `vault-card-${sales.length}`, bin: '411111', last4: '1111', cardType: 'Visa', maskedNumber: '411111******1111', expirationMonth: '01', expirationYear: '29' }, threeDSecureInfo: { status: 'authenticate_successful', liabilityShifted: true, liabilityShiftPossible: true, enrolled: 'Y' } } };
    },
  },
};
const gatewayPath = require.resolve('../config/braintree');
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
process.env.MERCHANT_ACCOUNT_ID = '';
process.env.PAYMENTS_DB_PATH = ':memory:';
const app = require('../app');
const routingDemo = require('../routing-demo');
const { convertGbpAmount } = require('../routing-demo/lib/money/demo-fx');
const { redactNonce, redactEmail } = require('../services/billing-service');

let server;
let base;
const defaultRecorder = input => { recorded.push(input); return { eventId: `evt-${recorded.length}` }; };
before(async () => {
  routingDemo.recordStorefrontTransaction = defaultRecorder;
  server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

// Local viewers reach the server on loopback. A remote viewer is simulated with a forwarding header, which the console treats as not local.
function browser({ remote = false } = {}) {
  let cookie;
  return async function request(path, body) {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(remote ? { 'X-Forwarded-For': '203.0.113.9' } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await response.text();
    return { status: response.status, text, json: () => JSON.parse(text) };
  };
}

async function quoteDevice(request, extra = {}) {
  return (await request('/api/storefront/quote', { kind: 'device', deviceId: device.id, storageIndex: 0, ...extra })).json();
}

test('redaction masks nonces, emails and never keeps a whole nonce or address', () => {
  const nonce = redactNonce(CARD);
  assert.match(nonce, /^tokencc_…/);
  assert.ok(nonce.endsWith(CARD.slice(-4)));
  assert.doesNotMatch(nonce, /8Hq3Zk1Wp7Rb/);
  assert.equal(redactNonce('short'), '[nonce]');
  assert.equal(redactNonce(undefined), undefined);
  assert.equal(redactEmail('buyer@example.test'), 'b***@example.test');
  assert.equal(redactEmail('not-an-email'), undefined);
});

test('local viewers see the client token call in the trace, and the token itself stays out of it', async () => {
  const request = browser();
  const response = await request('/api/storefront/client-token');
  assert.equal(response.status, 200);
  const { trace } = response.json();
  assert.deepEqual(trace.map(entry => entry.endpoint), ['clientToken.generate']);
  assert.deepEqual(trace[0].response, { clientToken: `[${CLIENT_TOKEN.length} characters]` });
  assert.doesNotMatch(JSON.stringify(trace), /eyJ2ZXJz/);
});

test('remote viewers get no trace on the client token or on payment', async () => {
  const remote = browser({ remote: true });
  const token = await remote('/api/storefront/client-token');
  assert.equal(token.status, 200);
  assert.equal(token.json().trace, undefined);
  const prepared = await quoteDevice(remote);
  const paid = await remote('/api/storefront/pay', { quoteId: prepared.id, nonce: CARD, email: 'buyer@example.test' });
  assert.equal(paid.status, 200);
  assert.equal(paid.json().trace, undefined);
  assert.doesNotMatch(paid.text, /"trace"/);
});

test('a card sale traces the redacted request and response, and the console records it once', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  const count = sales.length, recordedBefore = recorded.length;
  const paid = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: CARD, email: 'buyer@example.test' });
  assert.equal(paid.status, 200);
  const { trace } = paid.json();
  assert.deepEqual(trace.map(entry => entry.endpoint), ['transaction.sale']);
  const [sale] = trace;
  assert.equal(sale.request.paymentMethodNonce, redactNonce(CARD));
  assert.equal(sale.request.customer.email, 'b***@example.test');
  assert.equal(sale.request.amount, device.storage[0].upfrontPrice.toFixed(2));
  assert.equal(sale.response.success, true);
  assert.equal(sale.response.transaction.id, `sandbox-transaction-${count + 1}`);
  assert.deepEqual(sale.response.transaction.creditCard, { bin: '411111', last4: '1111', cardType: 'Visa' });
  assert.equal(sale.response.transaction.threeDSecureInfo.liabilityShifted, true);
  const traceText = JSON.stringify(trace);
  for (const secret of [CARD, 'buyer@example.test', 'maskedNumber', '411111******1111', 'expirationMonth', 'vault-card', 'paymentMethodToken']) assert.doesNotMatch(traceText, new RegExp(secret.replace(/[*.]/g, '\\$&')), secret);
  assert.equal(sales.length, count + 1);
  assert.equal(recorded.length, recordedBefore + 1);
  assert.deepEqual({ paymentMethod: recorded.at(-1).paymentMethod, kind: recorded.at(-1).kind, orderId: recorded.at(-1).orderId }, { paymentMethod: 'card', kind: 'device', orderId: prepared.id });
  assert.equal(recorded.at(-1).transaction.id, sale.response.transaction.id);
  const confirmation = await request('/checkout/confirmation');
  assert.match(confirmation.text, /href="\/demo\/log#event-evt-\d+"/);
  assert.match(confirmation.text, /View in the merchant console/);
});

test('remote confirmation pages never link to the merchant console', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  await request('/api/storefront/pay', { quoteId: prepared.id, nonce: PAYPAL });
  const local = await request('/checkout/confirmation');
  assert.match(local.text, /View in the merchant console/);
  const remote = browser({ remote: true });
  const remoteQuote = await quoteDevice(remote);
  await remote('/api/storefront/pay', { quoteId: remoteQuote.id, nonce: PAYPAL });
  const page = await remote('/checkout/confirmation');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /View in the merchant console|\/demo\/log#event/);
});

test('a PayPal sale traces the payer email masked', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  const paid = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: PAYPAL });
  assert.equal(paid.status, 200);
  assert.equal(paid.json().trace[0].response.transaction.paypalAccount.payerEmail, 'b***@example.test');
  assert.equal(recorded.at(-1).paymentMethod, 'paypal');
  assert.doesNotMatch(paid.text, /buyer@example\.test/);
});

test('a declined sale returns the Braintree codes and the trace, and records nothing', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  const recordedBefore = recorded.length;
  const declined = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: DECLINED });
  assert.equal(declined.status, 400);
  const { trace, error } = declined.json();
  assert.equal(error, 'Do Not Honor');
  assert.equal(trace.length, 1);
  assert.equal(trace[0].endpoint, 'transaction.sale');
  assert.equal(trace[0].response.success, false);
  assert.deepEqual(trace[0].response.codes, ['2001']);
  assert.equal(trace[0].response.transaction.processorResponseCode, '2001');
  assert.equal(trace[0].response.transaction.creditCard.maskedNumber, undefined);
  assert.equal(recorded.length, recordedBefore);
});

test('an interrupted gateway call is traced with its error, and the trace comes back with the failure', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  const failed = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: TIMEOUT });
  assert.equal(failed.status, 502);
  const { trace } = failed.json();
  assert.equal(trace.length, 1);
  assert.equal(trace[0].endpoint, 'transaction.sale');
  assert.equal(trace[0].response.success, false);
  assert.equal(trace[0].response.statusCode, 504);
  assert.equal(trace[0].response.type, 'gatewayTimeoutError');
});

test('saving a card on a zero-value plan traces paymentMethod.create with verification, and charges nothing', async () => {
  const request = browser();
  const prepared = (await request('/api/storefront/quote', { kind: 'plan', planId: 'variable' })).json();
  const count = sales.length, creating = creates.length;
  const saved = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: CARD, billingConsent: true, email: 'buyer@example.test' });
  assert.equal(saved.status, 200);
  assert.equal(creates.length, creating + 1);
  assert.equal(sales.length, count);
  const { trace } = saved.json();
  assert.deepEqual(trace.map(entry => entry.endpoint), ['paymentMethod.create']);
  assert.equal(trace[0].request.customerId, '[saved customer]');
  assert.equal(trace[0].request.paymentMethodNonce, redactNonce(CARD));
  assert.deepEqual(trace[0].request.options, { verifyCard: true, verificationMerchantAccountId: 'gbp-sandbox' });
  assert.equal(trace[0].response.verification.status, 'verified');
  assert.doesNotMatch(JSON.stringify(trace), /vault-|buyer@example/);
});

test('a console recording failure never fails the checkout', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  routingDemo.recordStorefrontTransaction = () => { throw new Error('console store unavailable'); };
  try {
    const paid = await request('/api/storefront/pay', { quoteId: prepared.id, nonce: PAYPAL });
    assert.equal(paid.status, 200);
    assert.equal(paid.json().success, true);
    const confirmation = await request('/checkout/confirmation');
    assert.equal(confirmation.status, 200);
    assert.match(confirmation.text, /sandbox-transaction/);
    assert.doesNotMatch(confirmation.text, /View in the merchant console/);
  } finally { routingDemo.recordStorefrontTransaction = defaultRecorder; }
});

test('a console without the recording function still completes the checkout', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  const recorder = routingDemo.recordStorefrontTransaction;
  routingDemo.recordStorefrontTransaction = undefined;
  try {
    assert.equal((await request('/api/storefront/pay', { quoteId: prepared.id, nonce: PAYPAL })).status, 200);
  } finally { routingDemo.recordStorefrontTransaction = recorder; }
});

test('pay by bank is not offered when no active EUR account exists', async () => {
  const request = browser();
  const prepared = await quoteDevice(request);
  assert.equal(prepared.localPayment, undefined);
});

test('pay by bank quotes the EUR amount, starts the bank payment, and charges the quoted amount on the EUR account', async () => {
  accounts = [...accounts, { id: 'eur-sandbox', currencyIsoCode: 'EUR', status: 'active' }];
  try {
    const request = browser();
    const prepared = await quoteDevice(request);
    const local = prepared.localPayment;
    assert.deepEqual(local, { amount: convertGbpAmount(prepared.amount, 'EUR'), currency: 'EUR', rate: '1.18', methods: ['ideal', 'bancontact'] });
    assert.doesNotMatch(JSON.stringify(prepared), /eur-sandbox/);

    const approved = { quoteId: prepared.id, nonce: LOCAL, localPayment: { paymentType: 'ideal' } };
    assert.equal((await request('/api/storefront/pay', approved)).status, 409, 'the bank payment must start first');
    assert.equal((await request('/api/storefront/local-payment/start', { quoteId: prepared.id })).status, 400);
    assert.equal((await request('/api/storefront/local-payment/start', { quoteId: prepared.id, paymentId: 'bank-payment-1234' })).status, 200);
    assert.equal((await request('/api/storefront/pay', { ...approved, localPayment: { paymentType: 'sofort' } })).status, 400);
    assert.equal((await request('/api/storefront/pay', { ...approved, amount: '0.01' })).status, 400);

    const count = sales.length, recordedBefore = recorded.length;
    const paid = await request('/api/storefront/pay', approved);
    assert.equal(paid.status, 200);
    const sale = sales.at(-1);
    assert.equal(sales.length, count + 1);
    assert.equal(sale.amount, local.amount);
    assert.equal(sale.merchantAccountId, 'eur-sandbox');
    assert.equal(sale.customerId, undefined);
    assert.equal(sale.options.storeInVaultOnSuccess, undefined);
    assert.equal(sale.options.threeDSecure, undefined);
    assert.equal(recorded.length, recordedBefore + 1);
    assert.equal(recorded.at(-1).paymentMethod, 'local_payment');
    assert.deepEqual(paid.json().trace.map(entry => entry.endpoint), ['transaction.sale']);
    assert.equal(paid.json().trace[0].request.amount, local.amount);

    const confirmation = await request('/checkout/confirmation');
    // The euro amount is formatted en-GB, with a thousands separator: €1,414.82.
    const euros = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(Number(local.amount));
    assert.equal(euros, '€1,414.82');
    assert.match(confirmation.text, new RegExp(`Charged in euros: ${euros.replace(/[.,]/g, '\\$&')} at a demo exchange rate of 1\\.18\\. No real money moves\\.`));

    assert.equal((await request('/api/storefront/pay', approved)).status, 200, 'a retry returns the receipt');
    assert.equal(sales.length, count + 1, 'a retry never charges again');
  } finally {
    accounts = accounts.filter(item => item.id !== 'eur-sandbox');
  }
});

test('pay by bank is never offered for plans, and local payments never vault or bill', async () => {
  accounts = [...accounts, { id: 'eur-sandbox', currencyIsoCode: 'EUR', status: 'active' }];
  try {
    const request = browser();
    const plan = (await request('/api/storefront/quote', { kind: 'plan', planId: 'basic', contractLengthId: '12month' })).json();
    assert.equal(plan.localPayment, undefined);
    const bank = (await quoteDevice(request));
    assert.ok(bank.localPayment);
    await request('/api/storefront/local-payment/start', { quoteId: bank.id, paymentId: 'bank-payment-5678' });
    const count = sales.length;
    const paid = await request('/api/storefront/pay', { quoteId: bank.id, nonce: LOCAL, localPayment: { paymentType: 'bancontact' }, savePaymentMethod: true, email: 'buyer@example.test' });
    assert.equal(paid.status, 200);
    assert.equal(sales.length, count + 1);
    assert.equal(sales.at(-1).customerId, undefined);
    assert.deepEqual(sales.at(-1).customer, { email: "buyer@example.test" }, "the guest email is sent for the order, never vaulted");
    assert.equal(sales.at(-1).options.storeInVaultOnSuccess, undefined);
  } finally {
    accounts = accounts.filter(item => item.id !== 'eur-sandbox');
  }
});
