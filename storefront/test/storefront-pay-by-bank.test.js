const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const devices = require('../../data/devices');

// The gateway stub is installed before the app loads, so no test ever reaches Braintree.
// This file covers the Pay by bank server path only: the EUR account, the started bank payment and the EUR sale.
const device = devices[0];
const sales = [], creates = [];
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
const { convertGbpAmount } = require('../../console/lib/money/demo-fx');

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
    return { status: response.status, text, json: () => JSON.parse(text) };
  };
}

async function quoteDevice(request, extra = {}) {
  return (await request('/api/storefront/quote', { kind: 'device', deviceId: device.id, storageIndex: 0, ...extra })).json();
}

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

    const count = sales.length;
    const paid = await request('/api/storefront/pay', approved);
    assert.equal(paid.status, 200);
    const sale = sales.at(-1);
    assert.equal(sales.length, count + 1);
    assert.equal(sale.amount, local.amount);
    assert.equal(sale.merchantAccountId, 'eur-sandbox');
    assert.equal(sale.customerId, undefined);
    assert.equal(sale.options.storeInVaultOnSuccess, undefined);
    assert.equal(sale.options.threeDSecure, undefined);

    const confirmation = await request('/checkout/confirmation');
    // The euro amount is formatted en-GB, with a thousands separator: €1,414.82.
    const euros = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(Number(local.amount));
    assert.equal(euros, '€1,414.82');
    assert.match(confirmation.text, new RegExp(`Charged in euros: ${euros.replace(/[.,]/g, '\\$&')} at a demo exchange rate of 1\\.18\\. No real money moves\\.`));
    assert.match(confirmation.text, new RegExp(`Order reference MC-${prepared.id.slice(0, 8).toUpperCase()}<`), 'a bank payment shows the order reference');
    assert.doesNotMatch(confirmation.text, /sandbox-transaction|declined-/, 'a bank payment never shows the transaction ID');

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
