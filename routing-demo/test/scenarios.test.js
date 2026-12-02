'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DISPUTE_TEST_CARD,
  UNSUPPORTED_CURRENCY_FALLBACKS,
  buildDemoScenarios,
  discoveredCurrencies,
} = require('../lib/demo/scenarios');
const { validateDemoPaymentAmount } = require('../lib/currency');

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
      'gbp-one-time',
      'eur-recurring',
      'eur-authorize-capture',
      'eur-processor-declined',
      'eur-gateway-rejected',
      'eur-dispute',
      'eur-fraud-review',
      'eur-fraud-rejected',
      'jpy-no-route',
    ]
  );
  assert.equal(scenarios.at(-1).unsupported, true);
  assert.equal(scenarios.at(-1).currency, 'JPY');
  assert.ok(Object.isFrozen(scenarios));
  assert.ok(scenarios.every(Object.isFrozen));
  assert.ok(
    scenarios.every(
      (scenario) => validateDemoPaymentAmount(
        scenario.amount,
        scenario.currency,
        // Card-triggered outcomes are checked by their test card, not an amount.
        scenario.cardTriggeredOutcome ? 'approved' : scenario.expectedOutcome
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
      'jpy-authorize-capture',
      'jpy-processor-declined',
      'jpy-gateway-rejected',
      'jpy-dispute',
      'jpy-fraud-review',
      'jpy-fraud-rejected',
      'chf-no-route',
    ]
  );
  assert.equal(scenarios[0].amount.includes('.'), false);
  assert.equal(scenarios.at(-1).currency, 'CHF');
  assert.equal(scenarios.at(-1).unsupported, true);
});

test('presets follow the UK pitch: home purchase, bank check, PayPal, subscription, then unsupported currency', () => {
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
      'usd-one-time',
      'gbp-paypal',
      'gbp-recurring',
      'gbp-subscription',
      'gbp-authorize-capture',
      'gbp-processor-declined',
      'gbp-gateway-rejected',
      'gbp-dispute',
      'gbp-fraud-review',
      'gbp-fraud-rejected',
      'jpy-no-route',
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
  assert.equal(byId['eur-sca'].subtitle,
    'A one-time card payment in EUR that needs a bank check (Strong Customer Authentication).');
  assert.equal(byId['gbp-paypal'].subtitle, 'The customer approves the payment in PayPal.');
  assert.equal(byId['gbp-recurring'].subtitle,
    'You run the schedule: save the card, then bill each cycle.');
  assert.equal(byId['gbp-subscription'].subtitle, 'Braintree runs the schedule · Plan UK monthly');
  assert.equal(byId['gbp-authorize-capture'].subtitle, 'Holds the funds until you capture them.');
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
  // Amount-triggered declines only; the fraud rejection is triggered by its card.
  const declineScenarios = scenarios.filter(
    (scenario) => scenario.expectedOutcome !== 'approved' && !scenario.fraudScenario
  );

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
      {
        id: 'usd-gateway-rejected',
        currency: 'USD',
        amount: '5001.00',
        outcome: 'gateway_rejected',
      },
    ]
  );
});

test('the dispute preset uses an optional 3D Secure route instead of an impossible required route', () => {
  const catalog = [
    account('eur-default', 'EUR', ['one_time'], 'EUR default', true, 'required'),
    account('gbp-optional', 'GBP', ['one_time'], 'GBP optional', false, 'optional'),
  ];

  const scenarios = buildDemoScenarios(catalog);
  const dispute = scenarios.find((scenario) => scenario.disputeScenario);
  const declines = scenarios.filter((scenario) =>
    scenario.expectedOutcome !== 'approved' && !scenario.fraudScenario
  );

  assert.equal(dispute.id, 'gbp-dispute');
  assert.equal(dispute.currency, 'GBP');
  assert.deepEqual(
    declines.map((scenario) => scenario.currency),
    ['EUR', 'EUR']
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
    2
  );
});

test('unsupported fallback skips every currency already present in discovery', () => {
  const catalog = UNSUPPORTED_CURRENCY_FALLBACKS.map((currency, index) =>
    account(`account-${index}`, currency, ['one_time', 'recurring'])
  );

  const scenarios = buildDemoScenarios(catalog);
  assert.equal(scenarios.some((scenario) => scenario.unsupported), false);
});
