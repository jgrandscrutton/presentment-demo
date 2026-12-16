'use strict';

// Demo preset generation from the discovered catalog: order, currencies and fallbacks.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DISPUTE_TEST_CARD,
  UNSUPPORTED_CURRENCY_FALLBACKS,
  buildDemoScenarios,
  discoveredCurrencies,
} = require('../lib/demo/scenarios');
const { validateDemoPaymentAmount } = require('../lib/money/sandbox-amounts');

function account(
  merchantAccountId,
  currency,
  paymentTypes,
  label = merchantAccountId,
  isDefault = false,
  threeDSecurePolicy = 'optional'
) {
  return {
    merchantAccountId,
    currency,
    paymentTypes,
    label,
    status: 'active',
    assignmentState: paymentTypes.length > 0 ? 'assigned' : 'available_not_assigned',
    routingReasons: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, 'Matched by test policy'])
    ),
    isDefault,
    threeDSecurePolicy,
  };
}

test('demo scenarios are generated from discovered currencies in presentation order', () => {
  const catalog = [
    account('usd-account', 'USD', ['one_time', 'recurring'], 'United States'),
    account('gbp-account', 'GBP', ['one_time', 'recurring'], 'United Kingdom'),
    account('eur-account', 'EUR', ['one_time', 'recurring'], 'Europe'),
  ];

  assert.deepEqual(discoveredCurrencies(catalog), ['EUR', 'GBP', 'USD']);

  const scenarios = buildDemoScenarios(catalog);
  assert.deepEqual(
    scenarios.map((scenario) => scenario.id),
    [
      'eur-one-time',
      'eur-recurring',
      'eur-processor-declined',
      'eur-authorize-capture',
      'eur-dispute',
      'jpy-no-route',
    ]
  );
  const unsupported = scenarios.find((scenario) => scenario.unsupported);
  assert.equal(unsupported.id, 'jpy-no-route');
  assert.equal(unsupported.currency, 'JPY');
  assert.ok(Object.isFrozen(scenarios));
  assert.ok(scenarios.every(Object.isFrozen));
  assert.ok(
    scenarios.every(
      (scenario) => validateDemoPaymentAmount(
        scenario.amount,
        scenario.currency,
        scenario.expectedOutcome
      ).valid
    )
  );
  assert.ok(
    scenarios
      .filter((scenario) => scenario.role !== 'authorize-capture')
      .every((scenario) => scenario.transactionMode === 'submit_for_settlement')
  );
  assert.equal(
    scenarios.find((scenario) => scenario.role === 'authorize-capture').transactionMode,
    'authorize_only'
  );
  const dispute = scenarios.find((scenario) => scenario.disputeScenario);
  assert.equal(dispute.id, 'eur-dispute');
  assert.equal(dispute.sandboxCardNumber, DISPUTE_TEST_CARD);
  assert.equal(dispute.expectedOutcome, 'approved');
});

test('the recurring preset follows the home currency and does not add one per currency', () => {
  const catalog = [
    account('usd-sale', 'USD', ['one_time'], 'USD sales'),
    account('usd-recurring', 'USD', ['recurring'], 'USD subscriptions'),
    account('eur-shared', 'EUR', ['one_time', 'recurring'], 'EUR shared'),
  ];

  const scenarios = buildDemoScenarios(catalog);
  const eur = scenarios.find((scenario) => scenario.id === 'eur-recurring');

  assert.equal(eur.recurringModel, 'merchant_managed');
  assert.equal(eur.usesDifferentAccount, false);
  assert.equal(eur.subtitle, 'You run the schedule: save the card, then bill each cycle.');
  assert.doesNotMatch(eur.subtitle, /Preview only/i);
  assert.equal(scenarios.some((scenario) => scenario.id === 'usd-recurring'), false);
});

test('a recurring preset that uses a separate account says so in plain words', () => {
  const catalog = [
    account('eur-sales', 'EUR', ['one_time'], 'EUR sales'),
    account('eur-billing', 'EUR', ['recurring'], 'EUR subscriptions'),
  ];

  const recurring = buildDemoScenarios(catalog).find(
    (scenario) => scenario.id === 'eur-recurring'
  );

  assert.equal(recurring.usesDifferentAccount, true);
  assert.equal(recurring.subtitle, 'You run the schedule: save the card, then bill each cycle, on a separate account.');
});

test('a discovered JPY route advances the unsupported scenario to CHF', () => {
  const catalog = [
    account('jpy-account', 'JPY', ['one_time', 'recurring'], 'Japan'),
  ];

  const scenarios = buildDemoScenarios(catalog);
  assert.deepEqual(UNSUPPORTED_CURRENCY_FALLBACKS.slice(0, 2), ['JPY', 'CHF']);
  assert.deepEqual(
    scenarios.map((scenario) => scenario.id),
    [
      'jpy-one-time',
      'jpy-recurring',
      'jpy-processor-declined',
      'jpy-authorize-capture',
      'jpy-dispute',
      'chf-no-route',
    ]
  );
  assert.equal(scenarios[0].amount.includes('.'), false);
  const unsupported = scenarios.find((scenario) => scenario.unsupported);
  assert.equal(unsupported.currency, 'CHF');
});

test('the four lead presets come first (purchase, bank check, PayPal, recurring), then the rest in order', () => {
  const accounts = [
    {
      ...account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true),
      paymentMethods: ['card', 'paypal'],
    },
    account('eur-sca', 'EUR', ['one_time'], 'EU Store', false, 'required'),
    account('usd-store', 'USD', ['one_time'], 'US Store'),
  ];
  const plans = [
    { id: 'gbp-monthly', name: 'UK monthly', currency: 'GBP', price: '10.00', billingFrequency: 1 },
  ];

  const scenarios = buildDemoScenarios(accounts, { plans });
  assert.deepEqual(
    scenarios.map((scenario) => scenario.id),
    [
      'gbp-one-time',
      'eur-sca',
      'gbp-paypal',
      'gbp-recurring',
      'gbp-authorize-capture',
      'gbp-dispute',
      'jpy-no-route',
      'gbp-subscription',
      'gbp-processor-declined',
    ]
  );
  const byId = Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario]));
  assert.equal(byId['gbp-paypal'].paymentMethod, 'paypal');
  assert.equal(byId['gbp-subscription'].recurringModel, 'braintree_subscription');
  assert.equal(byId['gbp-subscription'].planId, 'gbp-monthly');
  assert.equal(byId['gbp-authorize-capture'].transactionMode, 'authorize_only');
  assert.equal(byId['eur-sca'].currency, 'EUR');
});

test('preset lead lines describe the payment without repeating the merchant account', () => {
  const catalog = [
    { ...account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true), paymentMethods: ['card', 'paypal'] },
    account('eur-sca', 'EUR', ['one_time'], 'EU Store', false, 'required'),
  ];
  const plans = [
    { id: 'gbp-monthly', name: 'UK monthly', currency: 'GBP', price: '10.00', billingFrequency: 1 },
  ];

  const scenarios = buildDemoScenarios(catalog, { plans });
  const byId = Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario]));

  assert.equal(byId['gbp-one-time'].subtitle, 'A one-time card payment in GBP.');
  assert.equal(byId['eur-sca'].subtitle, 'The bank confirms the cardholder (3D Secure 2)');
  assert.doesNotMatch(byId['eur-sca'].subtitle, /Strong Customer Authentication/);
  assert.equal(byId['gbp-paypal'].subtitle, 'The customer approves the payment in PayPal.');
  assert.equal(byId['gbp-recurring'].subtitle,
    'You run the schedule: save the card, then bill each cycle.');
  assert.equal(byId['gbp-subscription'].subtitle, 'Braintree runs the schedule · Plan UK monthly');
  assert.equal(byId['gbp-authorize-capture'].subtitle, 'Holds the funds until you capture them in Activity.');
  assert.equal(byId['jpy-no-route'].subtitle,
    'No merchant account takes this currency, so nothing is sent to Braintree.');

  for (const scenario of scenarios) {
    assert.doesNotMatch(scenario.subtitle, /Routes to|routes to|Safe stop|stops before/);
    for (const label of ['UK Store', 'EU Store']) {
      assert.equal(scenario.subtitle.includes(label), false, scenario.id);
    }
  }
});

test('no Braintree Subscription preset is offered without a discovered plan', () => {
  const catalog = [
    account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true),
  ];

  const scenarios = buildDemoScenarios(catalog, { plans: [] });
  assert.equal(scenarios.some((scenario) => scenario.role === 'subscription'), false);
});

test('sandbox decline scenarios use the connected gateway default currency', () => {
  const catalog = [
    account('eur-account', 'EUR', ['one_time', 'recurring'], 'Europe'),
    account('usd-default', 'USD', ['one_time', 'recurring'], 'US default', true),
  ];

  const scenarios = buildDemoScenarios(catalog);
  const declineScenarios = scenarios.filter((scenario) => scenario.expectedOutcome !== 'approved');

  assert.deepEqual(
    declineScenarios.map((scenario) => ({
      id: scenario.id,
      currency: scenario.currency,
      amount: scenario.amount,
      outcome: scenario.expectedOutcome,
    })),
    [
      {
        id: 'usd-processor-declined',
        currency: 'USD',
        amount: '2001.00',
        outcome: 'processor_declined',
      },
    ]
  );
  assert.equal(scenarios.some((scenario) => scenario.id === 'usd-gateway-rejected'), false);
});

test('the dispute preset uses an optional 3D Secure route instead of an impossible required route', () => {
  const catalog = [
    account('eur-default', 'EUR', ['one_time'], 'EUR default', true, 'required'),
    account('gbp-optional', 'GBP', ['one_time'], 'GBP optional', false, 'optional'),
  ];

  const scenarios = buildDemoScenarios(catalog);
  const dispute = scenarios.find((scenario) => scenario.disputeScenario);
  const declines = scenarios.filter((scenario) => scenario.expectedOutcome !== 'approved');

  assert.equal(dispute.id, 'gbp-dispute');
  assert.equal(dispute.currency, 'GBP');
  assert.deepEqual(
    declines.map((scenario) => scenario.currency),
    ['EUR']
  );
});

test('the dispute preset is omitted when every one-time route requires 3D Secure', () => {
  const catalog = [
    account('eur-required', 'EUR', ['one_time'], 'EUR required', true, 'required'),
    account('usd-required', 'USD', ['one_time'], 'USD required', false, 'required'),
  ];

  const scenarios = buildDemoScenarios(catalog);

  assert.equal(scenarios.some((scenario) => scenario.disputeScenario), false);
  assert.equal(
    scenarios.filter((scenario) => scenario.expectedOutcome !== 'approved').length,
    1
  );
});

test('unsupported fallback skips every currency already present in discovery', () => {
  const catalog = UNSUPPORTED_CURRENCY_FALLBACKS.map((currency, index) =>
    account(`account-${index}`, currency, ['one_time', 'recurring'])
  );

  const scenarios = buildDemoScenarios(catalog);
  assert.equal(scenarios.some((scenario) => scenario.unsupported), false);
});

test('preset titles name what each one proves, and the unsupported currency matches its option label', () => {
  const catalog = [
    { ...account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true), paymentMethods: ['card', 'paypal'] },
    account('eur-sca', 'EUR', ['one_time'], 'EU Store', false, 'required'),
  ];
  const byId = Object.fromEntries(buildDemoScenarios(catalog).map((scenario) => [scenario.id, scenario]));

  assert.equal(byId['eur-sca'].title, 'EUR purchase with a bank check');
  assert.equal(byId['gbp-processor-declined'].title, 'GBP bank decline');
  assert.equal(byId['gbp-authorize-capture'].title, 'GBP authorise now, capture later');
  assert.equal(byId['jpy-no-route'].title, 'JPY no merchant account');
});

test('the fraud, alternate-currency and gateway-rejection presets are gone', () => {
  const catalog = [
    account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true),
    account('usd-store', 'USD', ['one_time']),
  ];
  const scenarios = buildDemoScenarios(catalog);
  const ids = scenarios.map((scenario) => scenario.id);

  assert.equal(ids.some((id) => /fraud|gateway-rejected|usd-one-time/.test(id)), false);
  assert.equal(
    scenarios.some((scenario) => scenario.optional || scenario.fraudScenario || scenario.cardTriggeredOutcome),
    false
  );
});

test('every preset id is unique, so each one can be opened by its own ?preset= id', () => {
  const catalog = [
    { ...account('gbp-store', 'GBP', ['one_time', 'recurring'], 'UK Store', true), paymentMethods: ['card', 'paypal'] },
    account('eur-sca', 'EUR', ['one_time'], 'EU Store', false, 'required'),
    account('usd-store', 'USD', ['one_time'], 'US Store'),
  ];
  const plans = [{ id: 'gbp-monthly', name: 'UK monthly', currency: 'GBP', price: '10.00', billingFrequency: 1 }];
  const ids = buildDemoScenarios(catalog, { plans }).map((scenario) => scenario.id);

  assert.equal(new Set(ids).size, ids.length);
});

// The notes promise these lead orders; the builder decides them from the roles it finds.
function leadRoles(scenarios) {
  return scenarios.filter((scenario) => scenario.lead).map((scenario) => scenario.role);
}

test('the lead presets follow the notes when a Sandbox has no bank check or no PayPal route', () => {
  const recurring = ['one_time', 'recurring'];
  const bankCheck = account('gbp-store', 'GBP', recurring, 'UK Store', true, 'required');
  const plain = account('gbp-store', 'GBP', recurring, 'UK Store', true, 'optional');
  const withPayPal = (value) => ({ ...value, paymentMethods: ['card', 'paypal'] });
  const cardOnly = (value) => ({ ...value, paymentMethods: ['card'] });

  assert.deepEqual(
    leadRoles(buildDemoScenarios([withPayPal(bankCheck)], { plans: [] })),
    ['purchase', 'sca', 'wallet', 'recurring'],
    'all four lead presets, in order'
  );
  assert.deepEqual(
    leadRoles(buildDemoScenarios([cardOnly(bankCheck)])),
    ['purchase', 'sca', 'recurring'],
    'no PayPal: the PayPal lead is left out and recurring billing moves up'
  );
  assert.deepEqual(
    leadRoles(buildDemoScenarios([withPayPal(plain)])),
    ['purchase', 'wallet', 'recurring', 'processor-decline'],
    'no bank check: bank decline takes the fourth lead slot'
  );
  assert.deepEqual(
    leadRoles(buildDemoScenarios([cardOnly(plain)])),
    ['purchase', 'recurring', 'processor-decline'],
    'neither: home purchase, recurring billing and bank decline, in that order'
  );
});
