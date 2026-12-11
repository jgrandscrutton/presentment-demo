const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The storefront payment script runs for real in a vm sandbox with small DOM, fetch, Braintree and panel stubs.
// No Braintree or PayPal call is made. The panel stub records every step the script reports.
// Covers Express checkout, Pay by bank, the Google Pay failure step and the customer-type differences at checkout.
const root = path.join(__dirname, '..');
const scriptSource = fs.readFileSync(path.join(root, 'public', 'scripts', 'storefront-payment.js'), 'utf8');
const view = name => fs.readFileSync(path.join(root, 'views', name), 'utf8');
const flush = (ms = 15) => new Promise(resolve => setTimeout(resolve, ms));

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

// Builds the page the script expects: a payment container, the card form, the save box (checkout only), the Pay by bank panel and the wallet slots.
function page({ kind = 'cart', saveCard = false } = {}) {
  const container = el({ dataset: { storefrontPayment: '', kind } });
  const feedback = el(), cardFeedback = el(), cardSubmit = el(), wallets = el(), paypalRoot = el(), availability = el();
  const expressLabel = el({ hidden: true });
  const form = el();
  const local = el({ hidden: true });
  const localCopy = el();
  const localFeedback = el();
  const ideal = el({ dataset: { paymentType: 'ideal', countryCode: 'NL' } });
  const bancontact = el({ dataset: { paymentType: 'bancontact', countryCode: 'BE' } });
  const saveBox = el();
  const savedRoot = el();
  local.query['[data-local-copy]'] = localCopy;
  local.query['[data-local-feedback]'] = localFeedback;
  local.queryAll['[data-local-method]'] = [ideal, bancontact];
  container.query = {
    '[data-payment-feedback]': feedback, '[data-card-feedback]': cardFeedback, '[data-card-submit]': cardSubmit, '[data-card-form]': form,
    '[data-express-wallets]': wallets, '[data-paypal-buttons]': paypalRoot, '[data-wallet-availability]': availability,
    '[data-express-label]': expressLabel, '[data-local-payments]': local, '[data-local-feedback]': localFeedback,
    '[data-saved-methods]': savedRoot,
    ...(saveCard ? { '[data-save-card]': saveBox } : {}),
  };
  container.queryAll = { '[data-wallet-action], [data-local-method]': [] };
  return { container, feedback, cardFeedback, cardSubmit, expressLabel, form, local, localCopy, localFeedback, ideal, bancontact, paypalRoot, saveBox, savedRoot };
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
    fetches: [], hostedCreates: [], verifies: [], order: [], steps: [], assigned: [],
    paypalButtons: {}, lp: undefined, lpCreates: 0,
  };
  const quote = {
    id: 'quote-1', amount: options.quoteAmount || '11.99', currency: 'GBP', consentText: 'Consent', email: 'buyer@example.test',
    billingAddress: { givenName: 'Test', surname: 'Buyer', countryCodeAlpha2: 'GB' },
    paymentOptions: { flow: 'checkout', amount: '11.99', currency: 'GBP', intent: 'capture' },
    ...(options.localPayment ? { localPayment: options.localPayment } : {}),
  };
  const routes = {
    '/api/storefront/quote': () => (options.quoteFails ? [500, { error: 'Quote unavailable' }] : [200, quote]),
    '/api/storefront/client-token': () => [200, { clientToken: 'TOKEN_' + 'a'.repeat(64), returningCustomer: false, environment: 'TEST' }],
    '/api/storefront/persona': () => (options.persona === 'fails' ? [500, { error: 'unavailable' }] : [200, options.persona || { mode: 'guest' }]),
    '/api/billing': () => [200, { methods: options.methods || [] }],
    '/api/billing/payment-methods/m-card/nonce': () => [200, { nonce: 'tokencc_saved_2701', type: 'CreditCard', details: { bin: '400000', lastFour: '2701' } }],
    '/api/storefront/local-payment/start': () => [200, { ok: true }],
    '/api/storefront/pay': () => [200, { success: true, redirect: '/checkout/confirmation' }],
  };
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    log.fetches.push({ url, body });
    const handler = routes[url];
    const [status, data] = handler ? handler(body) : [404, { error: 'not found' }];
    return { ok: status < 400, json: async () => data };
  };
  // Hosted Fields validity is not read by the storefront script any more: the card form submits and tokenizes as before.
  const hostedFieldsCreate = async config => {
    log.hostedCreates.push(config);
    log.order.push('create');
    const instance = {
      teardown: async () => {},
      tokenize: async () => {
        log.order.push('tokenize');
        if (options.tokenizeError) throw Object.assign(new Error('All fields are empty. Cannot tokenize empty card fields.'), { code: options.tokenizeError });
        const number = options.typedNumber || '4111111111111111';
        const last4 = number.slice(-4);
        return { type: 'CreditCard', nonce: `tokencc_nonce_${last4}`, details: { bin: number.slice(0, 6), lastFour: last4, cardType: 'Visa', expirationMonth: '01', expirationYear: '29' } };
      },
    };
    return instance;
  };
  const lpInstance = {
    startPayment: async config => {
      log.lp = clone({ paymentType: config.paymentType, paymentTypeCountryCode: config.paymentTypeCountryCode, amount: config.amount, currencyCode: config.currencyCode, address: config.address, fallback: config.fallback, email: config.email });
      // A start failure rejects before the bank window opens, so onPaymentStart never runs.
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
        const outcome = BANK[last4] || { liabilityShifted: true, threeDSecureInfo: { status: 'authenticate_successful', enrolled: 'N' } };
        return { nonce: `tokencc_3ds_${last4}`, liabilityShifted: outcome.liabilityShifted, liabilityShiftPossible: true, threeDSecureInfo: outcome.threeDSecureInfo };
      },
    }) },
    googlePayment: { create: async () => { if (options.googleError) throw Object.assign(new Error('Google Pay is not enabled for this merchant'), { code: options.googleError }); throw new Error('Google Pay is not used in these tests'); } },
    paypalCheckout: { create: async () => ({
      loadPayPalSDK: async () => {},
      createPayment: async () => 'EC-1',
      tokenizePayment: async () => ({ nonce: 'tokenpp_nonce_0001', details: { email: 'buyer@example.test', payerId: 'PAYER-123' } }),
    }) },
    ...(options.noLocalPayment ? {} : { localPayment: { create: async () => { log.lpCreates += 1; if (options.lpCreateFails) throw new Error("not enabled"); return lpInstance; } } }),
  };
  const paypal = {
    FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
    Buttons: opts => { log.paypalButtons[opts.fundingSource] = opts; return { isEligible: () => !options.noPayPal, render: async () => {} }; },
  };
  const panel = options.noPanel ? undefined : {
    // Objects built inside the vm realm are copied into this realm, so deepStrictEqual compares them as plain data.
    step: step => log.steps.push(clone(step)),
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
  return log;
}

function stepNamed(log, title) { return log.steps.find(step => step.title === title); }

// Express checkout

test('the Express checkout label stays hidden until a wallet is on the page, then shows', async () => {
  const hidden = page({ kind: 'device' });
  mount(hidden, { noPayPal: true });
  await flush();
  assert.equal(hidden.expressLabel.hidden, true, 'no wallet means no label');

  const shown = page({ kind: 'device' });
  mount(shown);
  await flush();
  assert.equal(shown.expressLabel.hidden, false, 'a PayPal button reveals the label');
});

test('express PayPal sends the order amount from the quote, and a complete payment goes to confirmation', async () => {
  const parts = page({ kind: 'device' });
  const log = mount(parts);
  await flush();
  assert.equal(log.paypalButtons.paypal.fundingSource, 'paypal');
  assert.ok(log.paypalButtons.paylater, 'Pay Later is offered on one-time pages');
  await log.paypalButtons.paypal.onApprove({ orderID: 'EC-1' });
  await flush();
  const pay = log.fetches.find(item => item.url === '/api/storefront/pay');
  assert.equal(pay.body.nonce, 'tokenpp_nonce_0001');
  assert.deepEqual(log.assigned, ['/checkout/confirmation']);
});

// Pay by bank

test('Pay by bank stays hidden when the quote has no EUR amount', async () => {
  const parts = page();
  const log = mount(parts);
  await flush();
  assert.equal(parts.local.hidden, true);
  assert.equal(log.lpCreates, 0, 'the local payment client is not even created without a EUR amount');
});

test('Pay by bank stays hidden, with no narration, when the local payment client cannot be created', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, lpCreateFails: true });
  await flush();
  assert.equal(parts.local.hidden, true);
  assert.equal(stepNamed(log, 'Pay by bank unavailable'), undefined, 'the unavailable note is not narrated');
});

test('Pay by bank stays hidden, with no narration, when the local payment script is absent', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, noLocalPayment: true });
  await flush();
  assert.equal(parts.local.hidden, true);
  assert.equal(stepNamed(log, 'Pay by bank unavailable'), undefined, 'the unavailable note is not narrated');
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
  assert.equal(log.verifies.length, 0, 'bank payments skip 3D Secure');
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

test('the euro charge uses en-GB formatting with a thousands separator', async () => {
  const parts = page();
  mount(parts, { localPayment: { amount: '1414.82', currency: 'EUR', rate: '1.18', methods: ['ideal'] } });
  await flush();
  assert.equal(parts.localCopy.textContent, 'Charged in euros: €1,414.82 at a demo exchange rate of 1.18 euros to the pound. No real money moves.');
});

test('a Pay by bank start failure says the bank payment could not start, and the Technical line carries Braintree\'s code', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, lpStartFails: true });
  await flush();
  await parts.ideal.emit('click');
  await flush();
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/local-payment/start'), false, 'no payment id is recorded when the bank window never opened');
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/pay'), false, 'nothing is charged');
  assert.equal(parts.localFeedback.textContent, 'The bank payment could not start. Try again or use another payment method.');
  const step = stepNamed(log, 'Bank payment did not start');
  assert.deepEqual(step, {
    title: 'Bank payment did not start', kind: 'error',
    business: 'The bank payment could not start. This Sandbox may not have iDEAL or Bancontact switched on for the euro account.',
    technical: 'localPayment.startPayment: LOCAL_PAYMENT_START_FAILED',
  });
  assert.equal(JSON.stringify(log.steps).includes('buyer@example.test'), false, 'the raw email never reaches the panel');
});

test('a Google Pay create failure is narrated with the error code, and no Google Pay button is offered', async () => {
  const log = mount(page(), { googleError: 'GOOGLE_PAY_NOT_ENABLED', secureContext: true });
  await flush();
  const step = stepNamed(log, 'Google Pay unavailable');
  assert.deepEqual(step, {
    title: 'Google Pay unavailable', kind: 'info',
    business: 'Google Pay is not offered on this checkout.',
    technical: 'googlePayment.create: GOOGLE_PAY_NOT_ENABLED',
  });
  assert.equal(log.steps.some(item => item.title === 'Google Pay ready'), false, 'no Google Pay readiness is claimed');
});

// Narration stays on the plain API: title, business, technical and kind only

test('every step the storefront script reports uses the plain drawer API', async () => {
  const parts = page();
  const log = mount(parts, { localPayment: { amount: '13.92', currency: 'EUR', rate: '1.18', methods: ['ideal'] }, lpStartFails: true, googleError: 'GOOGLE_PAY_NOT_ENABLED', secureContext: true });
  await flush();
  await parts.ideal.emit('click');
  await flush();
  assert.ok(log.steps.length > 0);
  for (const step of log.steps) {
    for (const key of Object.keys(step)) assert.ok(['title', 'business', 'technical', 'kind'].includes(key), `${step.title} carries ${key}`);
    assert.ok(['info', 'done', 'success', 'error'].includes(step.kind), step.kind);
  }
  assert.doesNotMatch(scriptSource, /setStage|technicalOnly|redact|trace|scenario|journey/i);
});

// Customer types at checkout: the server renders the save option from the persona, and the script sends it only when it is ticked

test('the script does not re-read the persona, because the server renders the save option', async () => {
  const log = mount(page({ kind: 'cart' }), { methods: [] });
  await flush();
  assert.equal(log.fetches.some(item => item.url === '/api/storefront/persona'), false);
});

test('a ticked save box sends save with the card, and an unticked one does not', async () => {
  for (const ticked of [true, false]) {
    const parts = page({ kind: 'cart', saveCard: true });
    parts.saveBox.checked = ticked;
    const log = mount(parts);
    await flush();
    await parts.form.emit('submit');
    await flush();
    const pay = log.fetches.findLast(item => item.url === '/api/storefront/pay');
    assert.equal(pay.body.savePaymentMethod, ticked);
  }
});

test('a saved card on its own reveals the Express checkout label, with no wallet on the page', async () => {
  const parts = page({ kind: 'device' });
  mount(parts, { noPayPal: true, methods: [{ id: 'm-card', label: 'Visa ··2701', type: 'CreditCard' }] });
  await flush();
  assert.equal(parts.expressLabel.hidden, false, 'a saved card is an express option too');
});

test('a saved card names the amount on a one-time purchase, and drops the amount while the quote is unavailable', async () => {
  const methods = [{ id: 'm-card', label: 'Visa ··2701', type: 'CreditCard' }];
  const priced = page({ kind: 'device' });
  mount(priced, { methods });
  await flush();
  assert.equal(priced.savedRoot.children[1].textContent, 'Pay £11.99 with Visa ··2701');
  const unpriced = page({ kind: 'device' });
  mount(unpriced, { methods, quoteFails: true });
  await flush();
  assert.equal(unpriced.savedRoot.children[1].textContent, 'Use Visa ··2701', 'no amount is claimed without a quote');
});

test('a plan names the saved card for the plan, and its start button shows what is charged today', async () => {
  const methods = [{ id: 'm-card', label: 'Visa ··2701', type: 'CreditCard' }];
  const charged = page({ kind: 'plan', saveCard: true });
  charged.cardSubmit.textContent = 'Start plan';
  mount(charged, { methods });
  await flush();
  assert.equal(charged.savedRoot.children[1].textContent, 'Use Visa ··2701 for this plan');
  assert.equal(charged.cardSubmit.textContent, 'Start plan · £11.99 today');
  const free = page({ kind: 'plan', saveCard: true });
  free.cardSubmit.textContent = 'Start plan';
  mount(free, { quoteAmount: '0.00' });
  await flush();
  assert.equal(free.cardSubmit.textContent, 'Start plan', 'nothing is charged today, so the button says only Start plan');
});

test('a returning customer sees the saved card with its amount and pays through 3D Secure', async () => {
  const parts = page({ kind: 'cart', saveCard: true });
  const methods = [{ id: 'm-card', label: 'Visa ··2701', type: 'CreditCard' }];
  const log = mount(parts, { methods });
  await flush();
  const [select, button] = parts.savedRoot.children;
  assert.equal(select.hidden, true, 'one saved card needs no picker');
  assert.equal(button.textContent, 'Pay £11.99 with Visa ··2701');
  select.value = 'm-card';
  await button.onclick();
  await flush();
  assert.ok(log.fetches.some(item => item.url === '/api/billing/payment-methods/m-card/nonce'), 'the saved card nonce is requested');
  assert.equal(log.verifies.at(-1).nonce, 'tokencc_saved_2701', 'the saved card is re-checked with 3D Secure');
  const pay = log.fetches.findLast(item => item.url === '/api/storefront/pay');
  assert.equal(pay.body.nonce, 'tokencc_3ds_2701');
  assert.deepEqual(log.assigned, ['/checkout/confirmation']);
});

test('a shopper with no saved method sees no saved-method control', async () => {
  const parts = page({ kind: 'cart', saveCard: true });
  mount(parts, { methods: [] });
  await flush();
  assert.equal(parts.savedRoot.children.length, 0);
});

// Checkout markup and styles

test('the checkout offers the save option only as a hideable line, and no scenario picker remains', () => {
  const checkout = view('checkout-payment.hbs');
  assert.match(checkout, /\{\{#if persona\.canSaveCard\}\}\n\s*<label class="billing-consent"><input type="checkbox" data-save-card> Save this card for future purchases\.<\/label>\n\s*\{\{\/if\}\}/);
  assert.doesNotMatch(checkout, /scenario|data-stage/);
  assert.doesNotMatch(view('partials/card-payment.hbs'), /scenario|data-stage/);
  assert.match(checkout, /<div class="co-panel" style="margin-top:20px" data-local-payments hidden>/);
  assert.match(checkout, /data-payment-type="ideal" data-country-code="NL"/);
  assert.match(checkout, /data-payment-type="bancontact" data-country-code="BE"/);
});

test('the payment step runs Pay with PayPal, then Pay by card, then Pay by bank, and has no express block', () => {
  const checkout = view('checkout-payment.hbs');
  const paypal = checkout.indexOf('Pay with PayPal');
  const card = checkout.indexOf('Pay by card');
  const bank = checkout.indexOf('Pay by bank');
  assert.ok(paypal !== -1 && paypal < card && card < bank, 'PayPal comes first, then the card form, then Pay by bank');
  assert.match(checkout, /data-paypal-buttons/, 'PayPal and Pay Later render in the PayPal panel');
  assert.doesNotMatch(checkout, /\{\{> express-checkout\}\}/, 'Express checkout is on the device page and the basket only');
  assert.match(checkout, /<p data-payment-feedback class="payment-feedback" role="status" aria-live="polite"><\/p>/, 'the shared script keeps a status line');
});

test('the express block is one partial, in order: saved methods, PayPal, wallets, a Technical-only note, then feedback', () => {
  const partial = view('partials/express-checkout.hbs');
  const order = ['<div class="express-block">', 'data-saved-methods', 'data-paypal-buttons', 'data-express-wallets', 'data-wallet-availability', 'data-payment-feedback'].map(marker => partial.indexOf(marker));
  assert.ok(order.every(index => index !== -1), 'every part is present');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the parts come in the planned order');
  assert.match(partial, /<p data-wallet-availability class="payment-demo-note" data-audience="technical"><\/p>/, 'the wallet note is Technical-only');
  assert.match(partial, /<p data-payment-feedback class="payment-feedback" role="status" aria-live="polite">Loading secure payment options…<\/p>/);
});

test('the device page and basket include the shared express block inside their payment containers', () => {
  for (const name of ['device-detail.hbs', 'cart.hbs']) {
    const text = view(name);
    assert.match(text, /\{\{> express-checkout\}\}/, `${name} includes the partial`);
    assert.ok(text.indexOf('data-storefront-payment') < text.indexOf('{{> express-checkout}}'), `${name} includes it inside the payment container`);
    assert.doesNotMatch(text, /<p data-wallet-availability/, `${name} takes its wallet note from the partial`);
  }
});

test('the express label sits above the wallets on the device page and the basket', () => {
  assert.match(view('device-detail.hbs'), /<p class="express-checkout-label" data-express-label hidden>Express checkout<\/p>/);
  assert.match(view('cart.hbs'), /<p class="express-checkout-label" data-express-label hidden>Express checkout<\/p>/);
  assert.doesNotMatch(view('device-detail.hbs'), /data-stage/);
  assert.doesNotMatch(view('cart.hbs'), /data-stage/);
});

test('the stylesheet hides Technical-only detail in Business view, and the layout loads the view setting before first paint', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'style.css'), 'utf8');
  assert.match(css, /html:not\(\[data-audience="technical"\]\) \[data-audience="technical"\] \{ display: none !important; \}/);
  assert.match(css, /\.local-method-options \{ display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 0; \}/);
  assert.doesNotMatch(css, /scenario-/);
  assert.match(view('partials/express-checkout.hbs'), /data-wallet-availability class="payment-demo-note" data-audience="technical"/, 'the wallet note is Technical-only on every page that shows it');
  const layout = view('layouts/main.hbs');
  const head = layout.slice(0, layout.indexOf('</head>'));
  assert.match(head, /<script src="\/scripts\/console\/common\.js"><\/script>/, 'common.js sets data-audience in the head');
});
