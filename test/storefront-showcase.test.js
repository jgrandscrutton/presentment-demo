const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The storefront payment script runs for real in a vm sandbox with small DOM, fetch, Braintree and panel stubs.
// No Braintree or PayPal call is made. The panel stub records every step and stage the script reports.
const root = path.join(__dirname, '..');
const scriptSource = fs.readFileSync(path.join(root, 'public', 'scripts', 'storefront-payment.js'), 'utf8');
const view = name => fs.readFileSync(path.join(root, 'views', name), 'utf8');
const flush = (ms = 15) => new Promise(resolve => setTimeout(resolve, ms));

const SCENARIO_IDS = ['frictionless-pass', 'challenge-pass', 'challenge-fail', 'frictionless-fail', 'own'];
const EXPECTED_PASS = 'Bank check passes. Braintree authorises the payment.';
const EXPECTED_FAIL = 'Bank check fails, so the store stops before taking payment. Nothing is charged.';
const CARD_BY_SCENARIO = { 'frictionless-pass': '4000000000002701', 'challenge-pass': '4000000000002503', 'challenge-fail': '4000000000002370', 'frictionless-fail': '4000000000002925' };

const clone = value => JSON.parse(JSON.stringify(value));

function el(options = {}) {
  const classes = new Set();
  const node = {
    dataset: { ...(options.dataset || {}) }, hidden: options.hidden || false, textContent: '', value: '', checked: false, disabled: false, style: {},
    children: [], listeners: {}, attributes: {}, query: {}, queryAll: {},
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
      toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
    },
    addEventListener: (type, fn) => { (node.listeners[type] ||= []).push(fn); },
    async emit(type, event = {}) { for (const fn of node.listeners[type] || []) await fn({ preventDefault() {}, currentTarget: node, ...event }); },
    setAttribute(name, value) { node.attributes[name] = String(value); },
    getAttribute(name) { return node.attributes[name] ?? null; },
    removeAttribute(name) { delete node.attributes[name]; },
    querySelector: selector => node.query[selector] ?? null,
    querySelectorAll: selector => node.queryAll[selector] ?? [],
    closest: () => null,
    replaceChildren(...items) { node.children = items; },
    appendChild(child) { node.children.push(child); return child; },
    append(...items) { node.children.push(...items); },
    remove() {}, focus() {}, reportValidity: () => true,
    get childElementCount() { return node.children.length; },
    get isConnected() { return true; },
  };
  return node;
}

// Builds the page the script expects: a payment container, the card form with its scenario picker, the Pay by bank panel and the wallet slots.
function page({ stage = 'checkout', kind = 'cart', express = false } = {}) {
  const container = el({ dataset: { storefrontPayment: '', kind, stage } });
  const feedback = el(), cardFeedback = el(), cardSubmit = el(), wallets = el(), paypalRoot = el(), availability = el();
  const expressLabel = el({ hidden: true });
  const form = el();
  const pills = SCENARIO_IDS.map(id => Object.assign(el({ dataset: { scenario: id } }), { disabled: true }));
  const pickerOutcome = el();
  const picker = el();
  picker.queryAll['[data-scenario]'] = pills;
  picker.query['[data-scenario-outcome]'] = pickerOutcome;
  const local = el({ hidden: true });
  const localCopy = el();
  const ideal = el({ dataset: { paymentType: 'ideal', countryCode: 'NL' } });
  const bancontact = el({ dataset: { paymentType: 'bancontact', countryCode: 'BE' } });
  const localFeedback = el();
  local.query['[data-local-copy]'] = localCopy;
  local.query['[data-local-feedback]'] = localFeedback;
  local.queryAll['[data-local-method]'] = [ideal, bancontact];
  container.query = {
    '[data-payment-feedback]': feedback, '[data-card-feedback]': cardFeedback, '[data-card-submit]': cardSubmit, '[data-card-form]': form,
    '[data-express-wallets]': wallets, '[data-paypal-buttons]': paypalRoot, '[data-wallet-availability]': availability,
    '[data-express-label]': expressLabel, '[data-scenario-picker]': picker, '[data-local-payments]': local, '[data-local-feedback]': localFeedback,
  };
  container.queryAll = { '[data-wallet-action], [data-local-method]': [] };
  return { container, feedback, cardFeedback, cardSubmit, expressLabel, form, pills, pickerOutcome, local, localCopy, localFeedback, ideal, bancontact, paypalRoot };
}

// Test card behaviour: the nonce carries the card's last four digits, and the bank outcome follows them.
const BANK = {
  2701: { liabilityShifted: true, threeDSecureInfo: { status: 'authenticate_successful', enrolled: 'N' } },
  2503: { liabilityShifted: true, threeDSecureInfo: { status: 'authenticate_successful', enrolled: 'Y' } },
  2370: { liabilityShifted: false, threeDSecureInfo: { status: 'authenticate_failed', enrolled: 'Y' } },
  2925: { liabilityShifted: false, threeDSecureInfo: { status: 'authenticate_attempt_successful', enrolled: 'Y' } },
};

function mount(pageParts, options = {}) {
  const log = {
    fetches: [], hostedCreates: [], teardowns: 0, verifies: [], order: [], steps: [], stages: [], assigned: [],
    paypalButtons: {}, paypalOptions: undefined, lp: undefined, lpCreates: 0, bankNoted: false,
  };
  const quote = {
    id: 'quote-1', amount: '11.99', currency: 'GBP', consentText: 'Consent', email: 'buyer@example.test',
    billingAddress: { givenName: 'Test', surname: 'Buyer', countryCodeAlpha2: 'GB' },
    paymentOptions: { flow: 'checkout', amount: '11.99', currency: 'GBP', intent: 'capture' },
    ...(options.localPayment ? { localPayment: options.localPayment } : {}),
  };
  const routes = {
    '/api/storefront/quote': () => [200, quote],
    '/api/storefront/client-token': () => [200, {
      clientToken: 'TOKEN_' + 'a'.repeat(2000), returningCustomer: false, environment: 'TEST',
      trace: [{ endpoint: 'clientToken.generate', request: { merchantAccountId: 'gbp-sandbox' }, response: { clientToken: '[2006 characters]' } }],
    }],
    '/api/billing': () => [200, { methods: [] }],
    '/api/storefront/local-payment/start': () => [200, { ok: true }],
    '/api/storefront/pay': () => (options.payFails ? [409, { error: 'Your checkout has changed.', trace: [{ endpoint: 'transaction.sale', response: { success: false } }] }]
      : [200, { success: true, redirect: '/checkout/confirmation', trace: [{ endpoint: 'transaction.sale', request: { amount: '11.99' }, response: { success: true } }] }]),
  };
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    log.fetches.push({ url, body });
    if (url === '/api/storefront/client-token' && options.tokenGate) await options.tokenGate;
    const handler = routes[url];
    const [status, data] = handler ? handler(body) : [404, { error: 'not found' }];
    return { ok: status < 400, json: async () => data };
  };
  let currentNumber = '';
  // Hosted Fields validity: a prefilled or typed number makes the form complete. setValid lets a test type or clear the fields.
  log.instances = [];
  log.setValid = valid => { const latest = log.instances.at(-1); latest.valid = valid; for (const fn of latest.handlers) fn(); };
  const hostedFieldsCreate = async config => {
    log.hostedCreates.push(config);
    log.order.push('create');
    const handlers = [];
    const instance = {
      valid: Boolean(config.fields.number.prefill || options.typedNumber), handlers,
      on: (event, fn) => { if (event === 'validityChange') handlers.push(fn); },
      getState: () => ({ fields: { number: { isValid: instance.valid }, expirationDate: { isValid: instance.valid }, cvv: { isValid: instance.valid } } }),
      teardown: async () => { log.teardowns += 1; log.order.push('teardown'); },
      tokenize: async () => {
        log.order.push('tokenize');
        if (options.tokenizeError) throw Object.assign(new Error('All fields are empty. Cannot tokenize empty card fields.'), { code: options.tokenizeError });
        const number = config.fields.number.prefill || options.typedNumber || '4111111111111111';
        const last4 = number.slice(-4);
        return { type: 'CreditCard', nonce: `tokencc_nonce_${last4}`, details: { bin: number.slice(0, 6), lastFour: last4, cardType: 'Visa', expirationMonth: '01', expirationYear: '29' } };
      },
    };
    currentNumber = config.fields.number.prefill;
    log.instances.push(instance);
    return instance;
  };
  const lpInstance = {
    startPayment: async config => {
      log.lp = clone({ paymentType: config.paymentType, paymentTypeCountryCode: config.paymentTypeCountryCode, amount: config.amount, currencyCode: config.currencyCode, address: config.address, fallback: config.fallback, email: config.email });
      // A start failure rejects before the bank window opens, so onPaymentStart never runs.
      if (options.lpStartFails) log.lpStartAttempts = (log.lpStartAttempts || 0) + 1;
      if (options.lpStartFails) throw Object.assign(new Error('Local payment could not start'), { code: 'LOCAL_PAYMENT_START_FAILED', details: { httpStatus: 422, originalError: { message: 'Payment type not enabled' } } });
      await config.onPaymentStart({ paymentId: 'pay-1' }, () => { log.lpStarted = true; });
      if (options.lpCloses) { const error = new Error('closed'); error.code = 'LOCAL_PAYMENT_WINDOW_CLOSED'; throw error; }
      return { type: 'LocalPayment', nonce: 'tokenlp_nonce_0001' };
    },
  };
  const braintree = {
    client: { create: async ({ authorization }) => ({ authorization }) },
    hostedFields: { create: hostedFieldsCreate },
    threeDSecure: { create: async () => ({
      verifyCard: async opts => {
        const last4 = opts.nonce.slice(-4);
        log.verifies.push(opts);
        log.order.push('verify');
        if (options.verifyError && last4 === '2925') throw Object.assign(new Error('Merchants should prompt customers for another form of payment'), { code: 'THREEDS_LOOKUP' });
        const outcome = (options.bank || BANK)[last4] || { liabilityShifted: true, threeDSecureInfo: { status: 'authenticate_successful', enrolled: 'N' } };
        return { nonce: `tokencc_3ds_${last4}`, liabilityShifted: outcome.liabilityShifted, liabilityShiftPossible: true, threeDSecureInfo: outcome.threeDSecureInfo };
      },
    }) },
    googlePayment: { create: async () => { if (options.googleError) throw Object.assign(new Error('Google Pay is not enabled for this merchant'), { code: options.googleError }); throw new Error('Google Pay is not used in these tests'); } },
    paypalCheckout: { create: async () => ({
      loadPayPalSDK: async () => {},
      createPayment: async opts => { log.paypalOptions = opts; log.order.push('paypal.createPayment'); return 'EC-1'; },
      tokenizePayment: async () => ({ nonce: 'tokenpp_nonce_0001', details: { email: 'buyer@example.test', payerId: 'PAYER-123' } }),
    }) },
    ...(options.noLocalPayment ? {} : { localPayment: { create: async () => { log.lpCreates += 1; if (options.lpCreateFails) throw new Error('not enabled'); return lpInstance; } } }),
  };
  const paypal = {
    FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
    Buttons: opts => { log.paypalButtons[opts.fundingSource] = opts; return { isEligible: () => true, render: async () => {} }; },
  };
  const panel = options.noPanel ? undefined : {
    // Objects built inside the vm realm are copied into this realm, so deepStrictEqual compares them as plain data.
    step: step => log.steps.push(clone(step)),
    setStage: (key, opts) => log.stages.push({ key, skipped: [...(opts?.skipped || [])] }),
  };
  const sandbox = {
    console, Promise, setTimeout, clearTimeout, JSON,
    MutationObserver: class { observe() {} disconnect() {} },
    fetch, braintree, paypal,
    document: {
      body: { dataset: { buyerCountry: 'GB' } },
      querySelector: selector => (selector === '[data-storefront-payment]' ? pageParts.container : null),
      querySelectorAll: () => [],
      createElement: () => el(),
      head: { appendChild() {} },
    },
    location: { href: 'https://shop.test/checkout/payment', protocol: 'http:', assign: url => log.assigned.push(url) },
    MerchantNarration: panel,
    // Google Pay only runs in a secure context, so its tests switch this on.
    isSecureContext: Boolean(options.secureContext),
  };
  sandbox.window = sandbox;
  vm.runInNewContext(scriptSource, sandbox);
  log.currentNumber = () => currentNumber;
  return log;
}

function stagesOf(log) { return log.stages.map(item => item.key); }
function pillFor(parts, id) { return parts.pills.find(pill => pill.dataset.scenario === id); }
function stepNamed(log, title) { return log.steps.find(step => step.title === title); }

// Page load and stage tracker

test('each page loads its own stage: product, basket or checkout, and a plan skips Basket and Checkout', async () => {
  for (const [stage, kind, expected] of [['product', 'device', []], ['basket', 'cart', []], ['checkout', 'cart', []]]) {
    const log = mount(page({ stage, kind }));
    await flush();
    assert.deepEqual(log.stages[0], { key: stage, skipped: expected }, `${stage} page`);
  }
  const plan = mount(page({ stage: 'product', kind: 'plan' }));
  await flush();
  assert.deepEqual(plan.stages[0], { key: 'product', skipped: ['basket', 'checkout'] }, 'a plan has no basket');
});

test('the client token step carries the server trace, with the token already masked', async () => {
  const log = mount(page({ stage: 'product', kind: 'device' }));
  await flush();
  const step = stepNamed(log, 'Payment connection ready');
  assert.equal(step.endpoint, 'GET /api/storefront/client-token');
  assert.equal(step.stage, 'product');
  assert.deepEqual(step.response, { clientToken: '[2006 characters]' });
  assert.equal(JSON.stringify(log.steps).includes('TOKEN_aaaa'), false, 'the raw client token never reaches the panel');
});

// Express checkout

test('express PayPal from the product page skips Basket and Checkout, and the stages run in order', async () => {
  const parts = page({ stage: 'product', kind: 'device' });
  const log = mount(parts);
  await flush();
  assert.equal(parts.expressLabel.hidden, false, 'the Express checkout label appears once PayPal is ready');
  await log.paypalButtons.paypal.createOrder();
  await flush();
  await log.paypalButtons.paypal.onApprove({ orderID: 'EC-1' });
  await flush();
  const after = log.stages.slice(1);
  assert.deepEqual(after.map(item => item.key), ['payment-details', 'authorisation', 'confirmation']);
  for (const item of after) assert.deepEqual(item.skipped, ['basket', 'checkout', 'authentication'], `${item.key} skips basket, checkout and 3D Secure`);
  assert.deepEqual(log.assigned, ['/checkout/confirmation']);
  const confirmed = stepNamed(log, 'Order confirmed');
  assert.equal(confirmed, log.steps.at(-1), 'the last step is Order confirmed');
  assert.equal(confirmed.stage, 'confirmation');
  assert.ok(confirmed.response && 'trace' in confirmed.response, 'Order confirmed carries the server trace');
});

test('express from the basket skips only Checkout: the Basket stage was visited, so it is not marked skipped', async () => {
  const log = mount(page({ stage: 'basket', kind: 'cart' }));
  await flush();
  assert.deepEqual(log.stages[0], { key: 'basket', skipped: [] }, 'the basket page loads with nothing skipped');
  await log.paypalButtons.paypal.createOrder();
  await flush();
  assert.deepEqual(log.stages.at(-1), { key: 'payment-details', skipped: ['checkout', 'authentication'] });
  assert.equal(log.stages.slice(1).some(item => item.skipped.includes('basket')), false, 'basket is never skipped from the basket');
});

// Card flow, 3D Secure scenarios and Hosted Fields re-create

test('a card scenario re-creates Hosted Fields with the test card prefilled, tearing the old fields down first', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  assert.deepEqual(log.order, ['create'], 'the page starts with Hosted Fields and no prefill');
  assert.equal(log.hostedCreates[0].fields.number.prefill, undefined);
  await pillFor(parts, 'challenge-fail').emit('click');
  await flush();
  assert.deepEqual(log.order, ['create', 'teardown', 'create']);
  const prefilled = log.hostedCreates[1].fields;
  assert.equal(prefilled.number.prefill, '4000000000002370');
  assert.equal(prefilled.expirationDate.prefill, '01/29');
  assert.equal(prefilled.cvv.prefill, '123');
  assert.equal(pillFor(parts, 'challenge-fail').attributes['aria-pressed'], 'true');
  assert.equal(pillFor(parts, 'own').attributes['aria-pressed'], 'false');
  assert.match(parts.pickerOutcome.textContent, /Test card ending 2370\. The bank page asks for code 1234, then the check fails\./);
});

test('the own-card scenario re-creates Hosted Fields with nothing prefilled', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  await pillFor(parts, 'frictionless-pass').emit('click');
  await flush();
  await pillFor(parts, 'own').emit('click');
  await flush();
  assert.deepEqual(log.order, ['create', 'teardown', 'create', 'teardown', 'create']);
  const own = log.hostedCreates.at(-1).fields;
  assert.equal(own.number.prefill, undefined);
  assert.equal(own.expirationDate.prefill, undefined);
  assert.equal(own.cvv.prefill, undefined);
  assert.equal(parts.pickerOutcome.textContent, 'Nothing is filled in. Enter any test card.');
});

for (const [id, expected, shifted] of [
  ['frictionless-pass', EXPECTED_PASS, true],
  ['challenge-pass', EXPECTED_PASS, true],
  ['challenge-fail', EXPECTED_FAIL, false],
  ['frictionless-fail', EXPECTED_FAIL, false],
]) {
  test(`scenario ${id}: expected and actual are shown, and the store ${shifted ? 'authorises' : 'stops before payment'}`, async () => {
    const parts = page();
    const log = mount(parts);
    await flush();
    await pillFor(parts, id).emit('click');
    await flush();
    await parts.form.emit('submit');
    await flush();
    const verified = log.verifies.at(-1);
    assert.equal(verified.bin, CARD_BY_SCENARIO[id].slice(0, 6), 'the bank check runs on the prefilled card');
    const step = stepNamed(log, shifted ? 'Bank check passed' : 'Bank check did not pass');
    assert.equal(step.expected, shifted ? 'Pass' : 'Fail', 'the expected result is the scenario\'s, in plain words');
    assert.equal(step.actual, shifted ? 'Pass' : 'Fail', 'Braintree returned the same outcome');
    assert.equal(step.business, shifted
      ? 'Bank check passes. Braintree authorises the payment.'
      : 'Bank check fails, so the store stops before taking payment. Nothing is charged.', 'one plain sentence per scenario');
    assert.doesNotMatch(step.business, /different|Expected|Braintree returned/, 'the sentence does not repeat the comparison box');
    assert.equal(step.stage, 'authentication');
    assert.equal(step.endpoint, 'threeDSecure.verifyCard()');
    if (shifted) {
      assert.deepEqual(log.assigned, ['/checkout/confirmation'], 'a passing bank check goes on to authorisation');
      assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), true);
    } else {
      assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false, 'nothing is sent to be charged');
      assert.deepEqual(log.assigned, []);
      assert.equal(parts.cardFeedback.textContent, 'Card authentication was not completed. Please try again.');
    }
  });
}

test('a bank check that disagrees with the scenario is said plainly', async () => {
  const parts = page();
  const log = mount(parts, { bank: { ...BANK, 2370: { liabilityShifted: true, threeDSecureInfo: { status: 'authenticate_successful', enrolled: 'Y' } } } });
  await flush();
  await pillFor(parts, 'challenge-fail').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  const step = stepNamed(log, 'Bank check passed');
  assert.equal(step.expected, 'Fail', 'the comparison box shows the scenario\'s expected result');
  assert.equal(step.actual, 'Pass', 'and what Braintree returned, so the panel can say they differ');
  assert.doesNotMatch(step.business, /different/, 'the sentence leaves the comparison to the panel');
});

test('the own card has no expected outcome, so no expected line is shown', async () => {
  const parts = page();
  const log = mount(parts, { typedNumber: '4000000000002370' });
  await flush();
  await pillFor(parts, 'own').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  const step = log.steps.find(item => item.endpoint === 'threeDSecure.verifyCard()');
  assert.equal(step.expected, undefined);
  assert.doesNotMatch(step.business, /Expected:/);
});

test('a bank check that errors stops the payment and says the bank check did not complete', async () => {
  const parts = page();
  const log = mount(parts, { verifyError: true });
  await flush();
  await pillFor(parts, 'frictionless-fail').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  const step = stepNamed(log, 'Bank check did not complete');
  assert.equal(step.kind, 'error');
  assert.equal(step.expected, 'Fail');
  assert.equal(step.actual, undefined, 'no comparison is shown when the bank check did not complete');
  assert.deepEqual(step.response, { error: 'Merchants should prompt customers for another form of payment' });
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false);
});

test('card stages run checkout, payment details, 3D Secure, authorisation and confirmation, with nothing skipped on checkout', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  await pillFor(parts, 'challenge-pass').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  assert.deepEqual(stagesOf(log), ['checkout', 'payment-details', 'authentication', 'authorisation', 'confirmation']);
  for (const item of log.stages.slice(1)) assert.deepEqual(item.skipped, [], `${item.key} skips nothing on checkout`);
});

test('a failed payment shows the server trace on the step, and the stage stays at authorisation', async () => {
  const parts = page();
  const log = mount(parts, { payFails: true });
  await flush();
  await pillFor(parts, 'frictionless-pass').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  const step = stepNamed(log, 'Payment not completed');
  assert.equal(step.stage, 'authorisation');
  assert.equal(step.response.success, false);
  assert.deepEqual(step.response.trace, [{ endpoint: 'transaction.sale', response: { success: false } }]);
  assert.equal(log.stages.at(-1).key, 'authorisation');
});

// Pay by bank

test('Pay by bank stays hidden when the quote has no EUR amount', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  assert.equal(parts.local.hidden, true);
  assert.equal(log.lpCreates, 0, 'the local payment client is not even created without a EUR amount');
});

test('Pay by bank stays hidden, with a panel note, when the local payment client cannot be created', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal', 'bancontact'] }, lpCreateFails: true });
  await flush();
  assert.equal(parts.local.hidden, true);
  const note = stepNamed(log, 'Pay by bank unavailable');
  assert.equal(note.technical, 'Local payment methods are not enabled in this Sandbox');
});

test('Pay by bank stays hidden when the local payment script is absent', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, noLocalPayment: true });
  await flush();
  assert.equal(parts.local.hidden, true);
  assert.ok(stepNamed(log, 'Pay by bank unavailable'));
});

test('Pay by bank shows the euro charge and the demo rate when local payments are available', async () => {
  const parts = page();
  mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal', 'bancontact'] } });
  await flush();
  assert.equal(parts.local.hidden, false);
  assert.equal(parts.localCopy.textContent, 'Charged in euros: €13.92 at a demo exchange rate of 1.18 euros to the pound. No real money moves.');
});

test('an iDEAL payment starts the bank window, records the payment id, and charges the stored euro amount', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal', 'bancontact'] } });
  await flush();
  await parts.ideal.emit('click');
  await flush();
  assert.equal(log.lp.paymentType, 'ideal');
  assert.equal(log.lp.amount, '13.92');
  assert.equal(log.lp.currencyCode, 'EUR');
  assert.deepEqual(log.lp.address, { countryCode: 'NL' });
  assert.equal(log.lp.paymentTypeCountryCode, 'NL', 'iDEAL passes its country as paymentTypeCountryCode');
  assert.equal(log.lp.fallback.buttonText, 'Return to Merchant & Co.');
  assert.equal(log.lp.fallback.url, 'https://shop.test/checkout/payment');
  assert.equal(log.lpStarted, true);
  const start = log.fetches.find(item => item.url === '/api/storefront/local-payment/start');
  assert.deepEqual(start.body, { quoteId: 'quote-1', paymentId: 'pay-1' });
  const pay = log.fetches.find(item => item.url === '/api/storefront/pay');
  assert.equal(pay.body.localPayment.paymentType, 'ideal');
  assert.equal(pay.body.savePaymentMethod, false, 'bank payments are never saved');
  assert.equal(pay.body.nonce, 'tokenlp_nonce_0001');
  assert.equal(pay.body.amount, undefined, 'the client sends no amount');
  assert.deepEqual(log.assigned, ['/checkout/confirmation']);
  assert.deepEqual(stagesOf(log).slice(0, 4), ['checkout', 'payment-details', 'authorisation', 'confirmation']);
  for (const item of log.stages.slice(1)) assert.ok(item.skipped.includes('authentication'), `${item.key} skips 3D Secure for bank payments`);
});

test('a closed bank window is cancelled in plain words, and nothing is charged', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, lpCloses: true });
  await flush();
  await parts.bancontact.emit('click');
  await flush();
  assert.equal(parts.localFeedback.textContent, 'Bank payment cancelled. Nothing was charged.');
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false);
  assert.equal(log.lp.paymentType, 'bancontact', 'the Bancontact button passes its own payment type');
});

// Scenario pills and Place order: the two first-attempt and empty-form fixes

test('scenario pills stay disabled until the client token and first card fields are ready, then the prefill works first time', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const parts = page();
  const log = mount(parts, { tokenGate: gate });
  await flush();
  assert.ok(parts.pills.every(pill => pill.disabled === true), 'every pill is disabled while the client token is pending');
  assert.equal(log.hostedCreates.length, 0, 'no Hosted Fields exist yet');
  release();
  await flush();
  assert.ok(parts.pills.every(pill => pill.disabled === false), 'the pills enable once the first card fields are ready');
  assert.equal(parts.pills.every(pill => pill.attributes['aria-disabled'] === 'false'), true);
  await pillFor(parts, 'frictionless-pass').emit('click');
  await flush();
  const prefilled = log.hostedCreates.at(-1).fields;
  assert.equal(prefilled.number.prefill, '4000000000002701', 'the number is prefilled');
  assert.equal(prefilled.expirationDate.prefill, '01/29', 'the expiry is prefilled');
  assert.equal(prefilled.cvv.prefill, '123', 'the CVV is prefilled');
  assert.match(parts.pickerOutcome.textContent, /Test card ending 2701\. No bank page\. Bank check passes\./);
});

test('Place order stays disabled until number, expiry and CVV are all valid, then follows the shopper\'s typing', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  assert.equal(parts.cardSubmit.disabled, true, 'an empty card form cannot be placed');
  log.setValid(true);
  await flush();
  assert.equal(parts.cardSubmit.disabled, false, 'a complete card form can be placed');
  log.setValid(false);
  await flush();
  assert.equal(parts.cardSubmit.disabled, true, 'clearing a field disables Place order again');
});

test('a prefilled scenario enables Place order straight away', async () => {
  const parts = page();
  await flush();
  await pillFor(parts, 'challenge-pass').emit('click');
  await flush();
  assert.equal(parts.cardSubmit.disabled, false);
});

test('Enter on an empty card form says what is missing and never reaches tokenize', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  await parts.form.emit('submit');
  await flush();
  assert.equal(parts.cardFeedback.textContent, 'Enter your card details to continue.');
  assert.equal(log.order.includes('tokenize'), false, 'nothing is tokenized');
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false);
});

for (const [code, plain] of [
  ['HOSTED_FIELDS_FIELDS_EMPTY', 'Enter your card details to continue.'],
  ['HOSTED_FIELDS_FIELDS_INVALID', 'Check your card details and try again.'],
  ['HOSTED_FIELDS_TOKENIZATION_NETWORK_ERROR', 'We could not check your card details. Try again or choose another payment option.'],
]) {
  test(`a tokenize error (${code}) is said in plain UK English, with Braintree's wording kept out of Business view`, async () => {
    const parts = page();
    const log = mount(parts, { tokenizeError: code });
    await flush();
    await pillFor(parts, 'frictionless-pass').emit('click');
    await flush();
    await parts.form.emit('submit');
    await flush();
    assert.equal(parts.cardFeedback.textContent, plain);
    const step = stepNamed(log, 'Card details not accepted');
    assert.equal(step.business, plain);
    assert.deepEqual(step.response, { error: code }, 'the code is kept for Technical view');
    assert.doesNotMatch(JSON.stringify(log.steps), /All fields are empty|Cannot tokenize/, 'Braintree\'s sentence never reaches the panel');
    assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false);
  });
}

test('a bank check error shows the store\'s own line, not the bank wording', async () => {
  const parts = page();
  const log = mount(parts, { verifyError: true });
  await flush();
  await pillFor(parts, 'frictionless-fail').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  assert.equal(parts.cardFeedback.textContent, 'Card authentication was not completed. Please try again.');
  assert.doesNotMatch(parts.cardFeedback.textContent, /Merchants should/);
  assert.equal(stepNamed(log, 'Bank check did not complete').response.error, 'Merchants should prompt customers for another form of payment', 'the panel keeps the detail for Technical view');
});

// Redaction and panel behaviour

test('nothing the panel shows carries a nonce, client token, email, full card number, CVV or device data', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  await pillFor(parts, 'frictionless-pass').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  const shown = JSON.stringify(log.steps);
  assert.doesNotMatch(shown, /tokencc_nonce_/, 'the card nonce is masked');
  assert.doesNotMatch(shown, /tokencc_3ds_/, 'the verified nonce is masked');
  assert.doesNotMatch(shown, /TOKEN_a/, 'the client token is masked');
  assert.doesNotMatch(shown, /4000000000002701/, 'the full card number is never shown');
  assert.doesNotMatch(shown, /buyer@example\.test/, 'the email is masked');
  assert.doesNotMatch(shown, /"cvv":/i, 'no CVV key is shown');
  assert.match(shown, /400000••••••2701/, 'only the BIN and last four show');
  assert.match(shown, /b\*\*\*@example\.test/, 'the email keeps its first letter and domain');
  const pay = log.steps.find(step => step.endpoint === 'POST /api/storefront/pay');
  assert.equal(pay.request.nonce, 'tokencc_…2701', 'the request nonce is masked to its last four');
  assert.equal(pay.request.quoteId, 'quote-1');
});

test('PayPal tokenisation shows a masked email and a collected payer id, never the raw values', async () => {
  const log = mount(page({ stage: 'product', kind: 'device' }));
  await flush();
  await log.paypalButtons.paypal.createOrder();
  await flush();
  await log.paypalButtons.paypal.onApprove({ orderID: 'EC-1' });
  await flush();
  const approved = stepNamed(log, 'Approved in PayPal');
  assert.deepEqual(approved.response, { nonce: 'tokenpp_…0001', details: { email: 'b***@example.test', payerId: '[payer id collected]' } });
  assert.doesNotMatch(JSON.stringify(log.steps), /PAYER-123/);
});

test('the panel is optional: a payment still completes without it', async () => {
  const parts = page();
  const log = mount(parts, { noPanel: true });
  await flush();
  await pillFor(parts, 'frictionless-pass').emit('click');
  await flush();
  await parts.form.emit('submit');
  await flush();
  assert.deepEqual(log.assigned, ['/checkout/confirmation']);
});

test('the scenario picker and Pay by bank markup match the script', () => {
  const checkout = view('checkout-payment.hbs');
  const card = view('partials/card-payment.hbs');
  for (const id of SCENARIO_IDS) {
    assert.match(checkout, new RegExp(`data-scenario="${id}"`), `checkout offers ${id}`);
    assert.match(card, new RegExp(`data-scenario="${id}"`), `card partial offers ${id}`);
  }
  assert.match(scriptSource, /id: 'frictionless-pass'/);
  assert.match(scriptSource, /id: 'own'/);
  assert.match(checkout, /data-stage="checkout"/);
  assert.match(checkout, /<div class="co-panel" style="margin-top:20px" data-local-payments hidden>/);
  assert.match(checkout, /data-payment-type="ideal" data-country-code="NL"/);
  assert.match(checkout, /data-payment-type="bancontact" data-country-code="BE"/);
  for (const name of ['checkout-payment.hbs', 'partials/card-payment.hbs']) {
    assert.equal((view(name).match(/class="scenario-pill" disabled data-scenario=/g) || []).length, SCENARIO_IDS.length, `${name}: every pill renders disabled until the picker is wired`);
  }
  assert.match(view('device-detail.hbs'), /data-stage="product"[\s\S]*data-express-label hidden>Express checkout</);
  assert.match(view('cart.hbs'), /data-stage="basket"[\s\S]*data-express-label hidden>Express checkout</);
});

test('the showcase copy keeps the rules: bank wording and the euro charge line', () => {
  assert.doesNotMatch(scriptSource, /issuer/i);
  assert.doesNotMatch(scriptSource, /Check Billing/);
  assert.match(scriptSource, /Charged in euros: \$\{euros\} at a demo exchange rate/);
  assert.match(scriptSource, /No real money moves\./);
});

// Storefront-wide audience rule, euro formatting, Pay by bank start errors and Google Pay

test('the euro charge uses en-GB formatting with a thousands separator', async () => {
  const parts = page();
  mount(parts, { localPayment: { amount: '1414.82', currency: 'EUR', rate: '1.18', methods: ['ideal'] } });
  await flush();
  assert.equal(parts.localCopy.textContent, 'Charged in euros: €1,414.82 at a demo exchange rate of 1.18 euros to the pound. No real money moves.');
});

test('a Pay by bank start failure is logged with the endpoint, the redacted options and Braintree\'s code, and says the bank payment could not start', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, lpStartFails: true });
  await flush();
  await parts.ideal.emit('click');
  await flush();
  assert.equal(log.lpStartAttempts, 1, 'startPayment was tried once');
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/local-payment/start'), false, 'no payment id is recorded when the bank window never opened');
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false, 'nothing is charged');
  assert.equal(parts.localFeedback.textContent, 'The bank payment could not start. Try again or use another payment method.');
  const step = stepNamed(log, 'Bank payment did not start');
  assert.ok(step, 'the failure is logged');
  assert.equal(step.kind, 'error');
  assert.equal(step.stage, 'payment-details');
  assert.equal(step.endpoint, 'localPayment.startPayment()');
  assert.equal(step.business, 'The bank payment could not start. This Sandbox may not have iDEAL or Bancontact switched on for the euro account.');
  assert.equal(step.request.paymentType, 'ideal');
  assert.equal(step.request.paymentTypeCountryCode, 'NL');
  assert.equal(step.request.currencyCode, 'EUR');
  assert.equal(step.request.email, 'b***@example.test', 'the email is masked in the request');
  assert.deepEqual(step.response, {
    code: 'LOCAL_PAYMENT_START_FAILED', message: 'Local payment could not start', details: { httpStatus: 422, originalError: { message: 'Payment type not enabled' } },
  });
  assert.equal(JSON.stringify(log.steps).includes('buyer@example.test'), false, 'the raw email never reaches the panel');
});

test('a Google Pay create failure is logged as a Technical-only step with the error code, and no Google Pay button is offered', async () => {
  const log = mount(page(), { googleError: 'GOOGLE_PAY_NOT_ENABLED', secureContext: true });
  await flush();
  const step = stepNamed(log, 'Google Pay unavailable');
  assert.ok(step, 'the failure is logged');
  assert.equal(step.technicalOnly, true, 'the step is for Technical view only');
  assert.equal(step.business, '', 'Business view has no line for it');
  assert.equal(step.technical, 'googlePayment.create: GOOGLE_PAY_NOT_ENABLED');
  assert.equal(step.endpoint, 'googlePayment.create()');
  assert.deepEqual(step.response, { code: 'GOOGLE_PAY_NOT_ENABLED', message: 'Google Pay is not enabled for this merchant' });
  assert.equal(log.steps.some(item => item.title === 'Google Pay ready'), false, 'no Google Pay readiness is claimed');
});

test('the storefront stylesheet hides Technical-only detail in Business view, and the layout loads the view setting before first paint', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'style.css'), 'utf8');
  assert.match(css, /html:not\(\[data-audience="technical"\]\) \[data-audience="technical"\] \{ display: none !important; \}/);
  assert.match(view('device-detail.hbs'), /data-audience="technical"/, 'the device page wallet note is Technical-only');
  const layout = view('layouts/main.hbs');
  const head = layout.slice(0, layout.indexOf('</head>'));
  assert.match(head, /<script src="\/scripts\/console\/common\.js"><\/script>/, 'common.js sets data-audience in the head');
});
