'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');
const { buildPaymentsViewModel } = require('../presentation/payments');
const { buildDemoScenarios, FALLBACK_LEAD_ROLE_ORDER, LEAD_ROLE_ORDER } = require('../lib/demo/scenarios');
const { resolveRoute } = require('../lib/routing/resolve-route');

const template = createViewEngine();

function account(id, currency, paymentTypes, {
  isDefault = false,
  paymentMethods = ['card'],
  threeDSecurePolicy = 'optional',
} = {}) {
  return {
    key: id,
    label: `${currency} store ${id}`,
    merchantAccountId: id,
    currency,
    paymentTypes,
    paymentMethods,
    threeDSecurePolicy,
    paymentTypeSources: Object.fromEntries(paymentTypes.map((type) => [type, 'auto'])),
    routingReasons: Object.fromEntries(paymentTypes.map((type) => [type, 'Test policy'])),
    environment: 'sandbox',
    status: 'active',
    isDefault,
    roleSource: paymentTypes.length > 0 ? 'auto' : null,
    assignmentState: paymentTypes.length > 0 ? 'assigned' : 'available_not_assigned',
    purpose: 'Assigned for the test.',
  };
}

const plan = { id: 'gbp-monthly', name: 'UK monthly', currency: 'GBP', price: '10.00', billingFrequency: 1 };

// A UK store with PayPal and recurring billing, a bank-check route, a US store
// and a second Braintree account: every kind of preset is discoverable.
const fullCatalog = [
  { ...account('gbp-store', 'GBP', ['one_time', 'recurring'], { isDefault: true, paymentMethods: ['card', 'paypal'] }) },
  account('eur-sca', 'EUR', ['one_time'], { threeDSecurePolicy: 'required' }),
  account('usd-store', 'USD', ['one_time']),
];

function serviceWith(accounts, plans = [plan]) {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'lead-gateway',
    discoveredAt: '2026-10-15T09:30:00.000Z',
    error: null,
    warnings: [],
    policyStatus: 'applied',
    accounts,
    plans,
    planDiscovery: { status: 'ok', discoveredAt: '2026-10-15T09:30:00.000Z', error: null },
  };
  return {
    getState: () => state,
    getPublicMerchantAccounts: () => accounts,
  };
}

function presetIdsIn(html, groupPattern) {
  const group = html.match(groupPattern);
  assert.ok(group, 'preset group is rendered');
  return [...group[0].matchAll(/data-scenario-id="([^"]+)"/g)].map((match) => match[1]);
}

test('exactly four presets are lead, in the order a presenter shows them', () => {
  const scenarios = buildDemoScenarios(fullCatalog, { plans: [plan] });
  const lead = scenarios.filter((scenario) => scenario.lead);

  assert.deepEqual(lead.map((scenario) => scenario.id), [
    'gbp-one-time',
    'eur-sca',
    'gbp-paypal',
    'gbp-recurring',
  ]);
  assert.deepEqual(LEAD_ROLE_ORDER, ['purchase', 'sca', 'wallet', 'recurring']);
  assert.deepEqual(scenarios.slice(0, 4).map((scenario) => scenario.lead), [true, true, true, true]);
});

test('the authorise and capture, disputes, no-merchant, subscriptions and bank decline are not lead', () => {
  const scenarios = buildDemoScenarios(fullCatalog, { plans: [plan] });
  const notLead = scenarios.filter((scenario) => !scenario.lead).map((scenario) => scenario.id);

  assert.deepEqual(notLead, [
    'gbp-authorize-capture',
    'gbp-dispute',
    'jpy-no-route',
    'gbp-subscription',
    'gbp-processor-declined',
  ]);
});

test('with no bank-check route, the bank decline takes the fourth lead slot', () => {
  const catalog = [
    {
      ...account('gbp-store', 'GBP', ['one_time', 'recurring'], { isDefault: true, paymentMethods: ['card', 'paypal'] }),
    },
    account('usd-store', 'USD', ['one_time']),
  ];
  const scenarios = buildDemoScenarios(catalog, { plans: [plan] });

  assert.deepEqual(FALLBACK_LEAD_ROLE_ORDER, ['purchase', 'wallet', 'recurring', 'processor-decline']);
  assert.equal(scenarios.some((scenario) => scenario.role === 'sca'), false);
  assert.deepEqual(
    scenarios.filter((scenario) => scenario.lead).map((scenario) => scenario.id),
    ['gbp-one-time', 'gbp-paypal', 'gbp-recurring', 'gbp-processor-declined']
  );
  assert.equal(scenarios.find((scenario) => scenario.id === 'gbp-processor-declined').lead, true);
});

test('without PayPal on any route there are three lead presets, and nothing is invented to fill the gap', () => {
  const catalog = [
    account('gbp-store', 'GBP', ['one_time', 'recurring'], { isDefault: true }),
  ];
  const lead = buildDemoScenarios(catalog).filter((scenario) => scenario.lead);

  assert.deepEqual(lead.map((scenario) => scenario.id), [
    'gbp-one-time',
    'gbp-recurring',
    'gbp-processor-declined',
  ]);
});

test('the home currency leads, taken from the default account, not from a fixed list', () => {
  const catalog = [
    account('usd-store', 'USD', ['one_time']),
    account('cad-store', 'CAD', ['one_time', 'recurring'], { isDefault: true }),
  ];
  const scenarios = buildDemoScenarios(catalog);

  assert.equal(scenarios[0].id, 'cad-one-time');
  assert.equal(scenarios.filter((scenario) => scenario.lead).every((scenario) => scenario.currency === 'CAD'), true);
});

test('no preset is generated for a currency without a route, except the one no-merchant-account preset', () => {
  const catalog = [
    account('cad-store', 'CAD', ['one_time'], { isDefault: true }),
    account('usd-store', 'USD', ['one_time']),
  ];
  const scenarios = buildDemoScenarios(catalog);

  for (const scenario of scenarios.filter((item) => !item.unsupported)) {
    const decision = resolveRoute(
      { currency: scenario.currency, paymentType: scenario.paymentType },
      catalog
    );
    assert.equal(decision.matched, true, scenario.id);
  }
  const unsupported = scenarios.filter((scenario) => scenario.unsupported);
  assert.equal(unsupported.length, 1);
  assert.equal(unsupported[0].lead, false);
});

test('the runner shows the four lead presets first and keeps More payment types collapsed on a plain start', async () => {
  const model = buildPaymentsViewModel(serviceWith(fullCatalog));
  const html = await template.render(path.join(__dirname, '..', 'views', 'payments.hbs'), model);

  assert.deepEqual(
    presetIdsIn(html, /<div class="scenario-presets scenario-presets--lead"[\s\S]*?<\/div>/),
    ['gbp-one-time', 'eur-sca', 'gbp-paypal', 'gbp-recurring']
  );
  assert.match(html, /<details class="more-payment-types">/);
  assert.doesNotMatch(html, /<details class="more-payment-types" open/);
  assert.match(html, /<summary>More payment types/);
  assert.equal(model.morePaymentTypesOpen, false);
  assert.equal(model.leadScenarios.length, 4);
});

test('a preset chosen from More payment types opens that group, so the selection is visible', async () => {
  const model = buildPaymentsViewModel(serviceWith(fullCatalog), { presetId: 'gbp-processor-declined' });
  const html = await template.render(path.join(__dirname, '..', 'views', 'payments.hbs'), model);

  assert.equal(model.morePaymentTypesOpen, true);
  assert.match(html, /<details class="more-payment-types" open>/);
  assert.match(html, /class="scenario-preset is-selected"[^>]*data-scenario-id="gbp-processor-declined"/);
});

test('a lead preset selected from the link keeps More payment types closed', async () => {
  const model = buildPaymentsViewModel(serviceWith(fullCatalog), { presetId: 'gbp-paypal' });
  const html = await template.render(path.join(__dirname, '..', 'views', 'payments.hbs'), model);

  assert.equal(model.morePaymentTypesOpen, false);
  assert.doesNotMatch(html, /<details class="more-payment-types" open>/);
});
