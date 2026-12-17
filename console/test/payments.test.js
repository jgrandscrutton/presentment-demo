'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');
const { CONSOLE_NAV } = require('../pages');

const { createPaymentsRouter } = require('../routes/payments');
const { buildPaymentsViewModel } = require('../presentation/payments');

const template = createViewEngine();

function account({
  id,
  currency,
  paymentTypes = [],
  paymentMethods = ['card'],
  threeDSecurePolicy = 'optional',
  sources = {},
  isDefault = false,
  assignmentState = paymentTypes.length > 0 ? 'assigned' : 'available_not_assigned',
  roleSource = paymentTypes.length > 0 ? 'auto' : null,
}) {
  return {
    key: id,
    label: `${currency} account ${id}`,
    merchantAccountId: id,
    currency,
    paymentTypes,
    paymentMethods,
    threeDSecurePolicy,
    paymentTypeSources: sources,
    routingReasons: Object.fromEntries(
      paymentTypes.map((paymentType) => [paymentType, `Test ${paymentType} policy`])
    ),
    environment: 'sandbox',
    status: 'active',
    isDefault,
    roleSource,
    assignmentState,
    purpose:
      assignmentState === 'available_not_assigned'
        ? 'Available, not assigned.'
        : 'Assigned for the test.',
  };
}

const dynamicAccounts = Object.freeze([
  account({
    id: 'cad-primary',
    currency: 'CAD',
    paymentTypes: ['one_time', 'recurring'],
    paymentMethods: ['card', 'paypal'],
    sources: { one_time: 'auto', recurring: 'auto' },
    isDefault: true,
  }),
  account({
    id: 'jpy-purchase',
    currency: 'JPY',
    paymentTypes: ['one_time'],
    sources: { one_time: 'policy' },
    roleSource: 'policy',
  }),
  account({
    id: 'jpy-billing',
    currency: 'JPY',
    paymentTypes: ['recurring'],
    sources: { recurring: 'policy' },
    roleSource: 'policy',
  }),
  account({ id: 'jpy-spare', currency: 'JPY' }),
]);

function serviceWith({
  status = 'ok',
  accounts = dynamicAccounts,
  gatewayMerchantId = 'dynamic-gateway',
  error = null,
  warnings = [{ code: 'POLICY_NOTE', message: 'Test warning.' }],
  plans = [
    {
      id: 'cad-monthly',
      name: 'CAD Monthly',
      description: 'Monthly sandbox plan',
      currency: 'CAD',
      price: '21.36',
      billingFrequency: 1,
      internalOnly: 'must-not-leak',
    },
  ],
  planDiscovery = {
    status: 'ok',
    discoveredAt: '2026-10-15T09:30:00.000Z',
    error: null,
  },
} = {}) {
  let accountReads = 0;
  const state = {
    status,
    gatewayMerchantId,
    discoveredAt: status === 'ok' ? '2026-10-15T09:30:00.000Z' : null,
    error,
    warnings,
    policyStatus: status === 'ok' ? 'applied' : 'not_loaded',
    accounts,
    plans,
    planDiscovery,
  };

  return {
    getState() {
      return state;
    },
    getPublicMerchantAccounts() {
      accountReads += 1;
      return accounts;
    },
    get accountReads() {
      return accountReads;
    },
  };
}

// The header's menus read consoleNav, which app.js sets for every real render.
function render(model) {
  return template.render(path.join(__dirname, '..', 'views', 'payments.hbs'), { consoleNav: CONSOLE_NAV, ...model });
}

test('demo view model derives scenarios, currencies, precision, and assignments from the current catalog', () => {
  const service = serviceWith();
  const model = buildPaymentsViewModel(service);

  assert.equal(model.catalogAvailable, true);
  assert.equal(model.gatewayMerchantId, 'dynamic-gateway');
  assert.equal(model.accountCount, 4);
  assert.equal(model.currencyCount, 2);
  assert.equal(typeof JSON.parse(model.accountLabelsJson), 'object');
  assert.deepEqual(
    model.scenarios.map((scenario) => scenario.id),
    [
      'cad-one-time',
      'cad-paypal',
      'cad-recurring',
      'cad-processor-declined',
      'cad-authorize-capture',
      'cad-dispute',
      'chf-no-route',
      'cad-subscription',
    ]
  );
  assert.deepEqual(
    model.currencyOptions.map((currency) => currency.code),
    ['CAD', 'JPY', 'CHF']
  );

  const jpy = model.currencyOptions.find((currency) => currency.code === 'JPY');
  assert.equal(jpy.step, '1');
  assert.equal(jpy.minimum, '1');
  assert.equal(jpy.maximum, '1999');
  assert.doesNotMatch(jpy.demoAmount, /\./);
  assert.match(jpy.demoRate, /^1 GBP = \d+ JPY$/);
  assert.equal(jpy.processorDeclinedAmount, '2001');
  assert.equal(jpy.gatewayRejectedAmount, '5001');

  const cad = model.currencyOptions.find((currency) => currency.code === 'CAD');
  assert.equal(cad.processorDeclinedAmount, '2001.00');
  assert.equal(cad.gatewayRejectedAmount, '5001.00');

  assert.deepEqual(model.planOptions, [
    {
      id: 'cad-monthly',
      name: 'CAD Monthly',
      description: 'Monthly sandbox plan',
      currency: 'CAD',
      price: '21.36',
      billingFrequency: 1,
      label: 'CAD Monthly · 21.36 CAD · every 1 month',
    },
  ]);
  assert.equal(model.initialPlanId, 'cad-monthly');
  assert.equal(model.planDiscoveryStatus, 'ok');
  assert.equal(model.planDiscoveryMessage, 'Plans loaded from Braintree Sandbox.');
  assert.equal(Object.hasOwn(model.planOptions[0], 'internalOnly'), false);

  assert.equal(service.accountReads, 1);
});

test('demo template presents dynamic discovery metadata, demo FX labels, and raw account IDs', async () => {
  const model = buildPaymentsViewModel(serviceWith());
  const html = await render(model);

  // Account names reach the console as a label map; raw IDs stay out of the Business view.
  assert.match(html, /data-account-labels="\{&quot;/);

  assert.doesNotMatch(html, /Each payment goes to the merchant account routing picks/);
  assert.match(html, /id="payment-method-chooser"/);
  assert.match(html, /name="paymentMethod" value="card"/);
  assert.match(html, /name="paymentMethod" value="paypal"/);
  assert.match(html, /id="paypal-button"/);
  assert.match(html, /<strong>PayPal<\/strong>/);
  assert.match(html, /paypal-checkout\.min\.js/);
  assert.match(html, /three-d-secure\.min\.js/);
  assert.match(html, /id="three-d-secure-panel"/);
  assert.match(html, /4000 0000 0000 2701/);
  assert.doesNotMatch(html, /id="three-d-secure-proof"|id="three-d-secure-scope-proof"|data-audience/);
  assert.match(html, /Fixed demo rates from GBP — not live FX/);
  assert.match(html, /data-step="1"/);
  assert.match(html, /data-processor-declined-amount="2001"/);
  assert.match(html, /data-gateway-rejected-amount="5001\.00"/);
  assert.match(html, /data-dispute-scenario="true"/);
  assert.match(html, /4023 8984 9398 8028/);
  assert.doesNotMatch(html, /id="transaction-mode"/);
  assert.match(html, /id="expected-outcome"/);
  assert.match(html, /id="recurring-model"/);
  assert.match(html, /value="merchant_managed"/);
  assert.match(html, /value="braintree_subscription"/);
  assert.match(html, /id="plan-id"/);
  assert.match(html, /value="cad-monthly" data-currency="CAD"/);
  assert.match(html, /No plan available/);
  assert.match(html, /Braintree runs the billing schedule/);
  assert.match(html, /you can run the next one straight away/);
  assert.match(html, /id="run-next-cycle"/);
  assert.match(html, /id="run-vault-one-time"/);
  assert.match(html, /id="refresh-subscription"/);
  assert.match(html, /id="cancel-subscription"/);
  assert.match(html, /href="\/demo\/log"/);
  assert.doesNotMatch(html, /Available · not assigned|Reload from Braintree|Your merchant accounts/);
  assert.doesNotMatch(html, /POLICY_NOTE|Things to check/);
  assert.doesNotMatch(html, /Sandbox connected/);
  assert.doesNotMatch(html, /clientToken|paymentMethodNonce/);
  assert.doesNotMatch(html, /Preview only/);
  assert.doesNotMatch(html, /must-not-leak/);
});

test('demo template keeps the routing workflow focused and keyboard discoverable', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));

  assert.match(html, /<body class="routing-demo"/);
  assert.match(
    html,
    /<body[^>]*>\s*<a class="skip-link" href="#runner">Skip to the payment runner<\/a>/
  );
  assert.match(html, /<h1 id="page-title">Run a payment<\/h1>/);
  assert.doesNotMatch(html, /class="demo-hero"|hero-meta|hero-actions/);
  // The runner heading is screen-reader only: the page h1 is the visible title,
  // and the presets carry no visible heading row of their own.
  assert.match(html, /<h2 id="runner-title" class="visually-hidden">Choose a payment<\/h2>/);
  assert.doesNotMatch(html, /<h3>Choose a payment<\/h3>/);
  assert.doesNotMatch(html, /scenario-picker-heading/);
  assert.match(html, /<summary>More payment types <small>[^<]*Each sets the amount and the expected result\. You type the test card\.<\/small><\/summary>/);
  assert.doesNotMatch(html, /fills in safe test values/);
  assert.match(html, /aria-current="page"[^>]*>Run a payment<\/a>/);
  assert.doesNotMatch(html, /id="account-registry"|registry-title/);

  assert.doesNotMatch(html, /class="proof-strip"/);
  assert.doesNotMatch(html, /class="review-gate"/);
});

test('routing demo stylesheet exposes clean, accessible interaction contracts', () => {
  const css = ['tokens.css', 'base.css', 'payments.css']
    .map((name) => fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'console', name), 'utf8'))
    .join('\n');

  assert.match(css, /--color-focus-ring:\s*#2e2da8;/);
  assert.match(css, /--color-accent:\s*#2e2da8;/);
  assert.match(css, /--color-success:\s*#16a34a;/);
  assert.match(css, /--color-danger:\s*#dc2626;/);
  assert.match(css, /--space-1:\s*8px;/);
  assert.match(css, /--font-primary:/);
  assert.match(css, /--focus-ring:\s*#2e2da8;/);
  assert.match(css, /\.skip-link:focus(?:-visible)?\s*\{/);
  assert.match(
    css,
    /\.routing-demo[\s\S]*?outline:\s*3px solid var\(--focus-ring\);/
  );
  assert.match(
    css,
    /\.routing-demo[\s\S]*?min-height:\s*(?:44|48)px;/
  );
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?scroll-behavior:\s*auto;/
  );
});

test('plan discovery failure keeps Model A available and exposes only a safe message', () => {
  const model = buildPaymentsViewModel(serviceWith({
    plans: [],
    planDiscovery: {
      status: 'failed',
      discoveredAt: null,
      error: {
        code: 'PLAN_DISCOVERY_FAILED',
        message: 'Subscription plans could not be loaded.',
        privateDetails: 'do not expose',
      },
    },
  }));

  assert.equal(model.catalogAvailable, true);
  assert.equal(model.hasPlans, false);
  assert.equal(model.planDiscoveryStatus, 'failed');
  assert.equal(
    model.planDiscoveryMessage,
    'Subscription plans could not be loaded.'
  );
  assert.ok(model.scenarios.some((scenario) => scenario.paymentType === 'recurring'));
  assert.doesNotMatch(JSON.stringify(model), /do not expose/);
});

test('failed discovery renders a safe unavailable state and never reads stale accounts', async () => {
  const service = serviceWith({
    status: 'failed',
    accounts: [account({ id: 'stale-account', currency: 'GBP', isDefault: true })],
    error: { code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED', message: 'Safe discovery failure.' },
    warnings: [],
  });
  const model = buildPaymentsViewModel(service);
  const html = await render(model);

  assert.equal(model.catalogAvailable, false);
  assert.equal(model.accountCount, 0);
  assert.deepEqual(model.scenarios, []);
  assert.equal(service.accountReads, 0);
  assert.match(html, /couldn't load your merchant accounts/);
  assert.match(html, /Safe discovery failure\./);
  assert.match(html, /Payments are paused/);
  assert.match(html, /id="preview-route"[^>]*disabled/);
  assert.match(html, /<button id="preview-route"[^>]*hidden[^>]*>Check again<\/button>/);
  assert.doesNotMatch(html, /stale-account/);
});

test('demo router resolves the runtime service for each request instead of capturing a startup snapshot', () => {
  const services = [
    serviceWith({ status: 'failed', gatewayMerchantId: 'first-gateway' }),
    serviceWith({ status: 'failed', gatewayMerchantId: 'second-gateway' }),
  ];
  let reads = 0;
  const router = createPaymentsRouter({
    getCatalogService() {
      return services[reads++];
    },
  });
  const handler = router.stack.find((layer) => layer.route?.path === '/payments')
    .route.stack[0].handle;
  const rendered = [];
  const response = {
    render(view, model) {
      rendered.push({ view, model });
    },
  };

  handler({}, response);
  handler({}, response);

  assert.equal(reads, 2);
  assert.equal(rendered[0].view, 'payments');
  assert.equal(rendered[0].model.gatewayMerchantId, 'first-gateway');
  assert.equal(rendered[1].model.gatewayMerchantId, 'second-gateway');
});

test('demo template escapes discovered merchant account and gateway values', async () => {
  const unsafeAccount = account({
    id: '<script>alert(1)</script>',
    currency: 'GBP',
    paymentTypes: ['one_time'],
    sources: { one_time: 'policy' },
    isDefault: true,
    roleSource: 'policy',
  });
  const model = buildPaymentsViewModel(
    serviceWith({
      gatewayMerchantId: '<img src=x onerror=alert(1)>',
      accounts: [unsafeAccount],
      warnings: [],
    })
  );
  const html = await render(model);

  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
});

test('demo runtime source contains no hard-coded merchant-account IDs', () => {
  const source = ['routes/payments.js', 'presentation/payments.js']
    .map((file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'))
    .join('\n');

  for (const staticAccountId of ['paypal', 'paypal2', 'vmUSD', 'vmUSD2']) {
    assert.doesNotMatch(source, new RegExp(staticAccountId, 'i'));
  }
  assert.doesNotMatch(source, /gbp-one-time|eur-one-time|usd-one-time/i);
});

test('runner presets lead with the home purchase and label what each one needs', async () => {
  const accounts = [
    account({
      id: 'gbp-store',
      currency: 'GBP',
      paymentTypes: ['one_time', 'recurring'],
      paymentMethods: ['card', 'paypal'],
      sources: { one_time: 'auto', recurring: 'auto' },
      isDefault: true,
    }),
    account({
      id: 'eur-sca',
      currency: 'EUR',
      paymentTypes: ['one_time'],
      threeDSecurePolicy: 'required',
      sources: { one_time: 'policy' },
      roleSource: 'policy',
    }),
    account({
      id: 'usd-store',
      currency: 'USD',
      paymentTypes: ['one_time'],
      sources: { one_time: 'policy' },
      roleSource: 'policy',
    }),
  ];
  const plans = [
    {
      id: 'gbp-monthly',
      name: 'UK monthly',
      description: '',
      currency: 'GBP',
      price: '10.00',
      billingFrequency: 1,
    },
  ];
  const model = buildPaymentsViewModel(serviceWith({ accounts, plans }));
  const byId = Object.fromEntries(model.scenarios.map((scenario) => [scenario.id, scenario]));

  assert.deepEqual(
    model.scenarios.map((scenario) => scenario.id),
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
  assert.equal(model.initialScenarioId, 'gbp-one-time', 'the UK purchase is the default selection');
  assert.equal(model.scenarios.filter((scenario) => scenario.isActive).length, 1);
  assert.equal(byId['gbp-one-time'].isActive, true);

  // One chip per preset: the wallet, the required bank check, or the plan. Optional bank checks stay off the chip.
  assert.equal(byId['gbp-one-time'].chipLabel, '');
  assert.equal(byId['eur-sca'].chipLabel, '3D Secure required');
  assert.equal(byId['gbp-paypal'].chipLabel, 'PayPal');
  assert.equal(byId['gbp-subscription'].chipLabel, 'Plan available');
  assert.equal(byId['jpy-no-route'].chipLabel, '');

  const html = await render(model);
  assert.match(html, /class="scenario-preset is-selected"[^>]*data-scenario-id="gbp-one-time"/);
  // The one exception per preset travels as a chip, shown beside the selected summary.
  assert.match(html, /data-scenario-id="eur-sca"[^>]*data-chip="3D Secure required"/);
  assert.match(html, /data-scenario-id="gbp-subscription"[^>]*data-chip="Plan available"/);
  assert.match(html, /id="preset-summary"/);
  assert.doesNotMatch(html, /class="preset-badge|preset-meta|preset-badges/);
  assert.match(html, /data-payment-method="paypal"/);
  assert.match(html, /data-plan-id="gbp-monthly"/);

  // Both preset groups render through one partial, so every button carries the same attributes.
  assert.doesNotMatch(html, /data-fraud-card-number/);
  const buttons = html.match(/<button class="scenario-preset[\s\S]*?<\/button>/g) || [];
  assert.equal(buttons.length, model.scenarios.length);
  const attributeNames = (button) => [...button.matchAll(/\s(data-[a-z-]+)=/g)]
    .map((match) => match[1])
    .filter((name) => name !== 'data-preselected')
    .sort()
    .join(' ');
  const expectedAttributes = attributeNames(buttons[0]);
  for (const button of buttons) {
    assert.equal(attributeNames(button), expectedAttributes);
  }
});

test('runner copy keeps the business view free of engineering jargon and Stage labels', async () => {
  const model = buildPaymentsViewModel(serviceWith());
  const html = await render(model);
  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ');

  for (const jargon of ['intent', 'nonce', 'tokenized', 'overlay', 'Hosted Fields', 'Stage ']) {
    assert.doesNotMatch(visibleText, new RegExp(jargon, 'i'), `the page must not say "${jargon}"`);
  }
  assert.doesNotMatch(html, /Check presenter readiness/);
  assert.doesNotMatch(html, /class="advanced-options"/);
  assert.match(html, /id="copy-standard-card"/);
  assert.match(html, /id="copy-dispute-card"/);
  assert.match(html, /id="copy-three-d-secure-card"/);
  assert.match(html, /id="expected-returned"[^>]*hidden/);
});

test('the runner has no four-step bar and no lead line', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  assert.doesNotMatch(html, /runner-steps|data-runner-step|page-lead|pay-step-copy/);
  assert.doesNotMatch(html, /<span>[1-4]<\/span><div><strong>/);
});

test('runner fields are named by visible labels, and status glyphs are markup, not CSS content', async () => {
  const model = buildPaymentsViewModel(serviceWith());
  const html = await render(model);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'console', 'payments.css'), 'utf8');

  // The Amount label holds only "Amount"; the prefix and FX guidance are linked, not part of the name.
  assert.match(html, /<label for="amount">Amount<\/label>/);
  assert.match(html, /<span id="currency-prefix" aria-hidden="true">/);
  assert.match(html, /<input id="amount"[^>]*aria-describedby="amount-guidance"/);
  assert.match(html, /<small id="amount-guidance" class="amount-guidance">/);

  // Hosted-field containers are named groups; the dead aria-labels are gone.
  for (const field of ['card-number', 'expiration-date', 'cvv']) {
    assert.match(html, new RegExp(`<div id="${field}" class="hosted-field" role="group" aria-labelledby="${field}-label">`));
    assert.match(html, new RegExp(`id="${field}-label"`));
  }
  assert.doesNotMatch(html, /class="hosted-field" aria-label=/);

  // The inspector's status glyph is markup, aria-hidden.
  assert.match(html, /<span id="inspector-state-glyph"[^>]*aria-hidden="true"/);

  // The glyph is no longer generated by CSS, so screen readers cannot read it out.
  assert.doesNotMatch(css, /\.inspector-state[^{]*::before\s*\{[^}]*content:/);
  assert.doesNotMatch(css, /\.account-status[^{]*::before\s*\{[^}]*content:/);

  // The checkout status can take focus after a payment ends.
  assert.match(html, /id="checkout-status"[^>]*tabindex="-1"/);
});

test('the runner words a rejected or ignored routing policy the same way as the other pages', () => {
  for (const [policyStatus, expected] of [
    ['applied', 'Your routing rules are in use'],
    ['none', 'Automatic routing only'],
    ['rejected', 'Routing rules need review'],
    ['ignored', 'Routing rules need review'],
  ]) {
    const service = serviceWith();
    const state = service.getState();
    service.getState = () => ({ ...state, policyStatus });
    assert.equal(buildPaymentsViewModel(service).policyStatusLabel, expected, policyStatus);
  }
});

test('every runner preset id opens its own preset from ?preset=', () => {
  const service = serviceWith();
  const { scenarios } = buildPaymentsViewModel(service);
  assert.ok(scenarios.length >= 8, 'the default catalog offers several presets');

  for (const scenario of scenarios) {
    const model = buildPaymentsViewModel(service, { presetId: scenario.id });
    assert.equal(model.preselectedScenarioId, scenario.id, scenario.id);
    assert.equal(model.initialScenarioId, scenario.id, scenario.id);
  }
});

test('the no-route notice links to the approved purchase and the readiness check, and the form carries the home link', async () => {
  const model = buildPaymentsViewModel(serviceWith());
  const html = await render(model);

  assert.match(
    html,
    /<a href="\/demo\/payments\?preset(?:=|&#x3D;)cad-one-time">Run the approved purchase<\/a>/
  );
  assert.match(html, /<a href="\/demo\/preflight">Readiness check<\/a>/);
  assert.match(
    html,
    /<form id="demo-payment-form"[^>]*data-home-href="\/demo\/payments\?preset(?:=|&#x3D;)cad-one-time"/
  );
  assert.match(html, /<a id="next-step-secondary-link"[^>]*hidden><\/a>/);
  assert.match(html, /<a id="recurring-next-link"[^>]*hidden>Run the approved purchase<\/a>/);

  // The next step follows the proof of the answer and holds the Control Panel link last.
  const nextStep = html.slice(html.indexOf('<div id="next-step"'));
  const nextStepBox = nextStep.slice(0, nextStep.indexOf('</div>', nextStep.indexOf('id="control-panel-link"')) + 6);
  assert.ok(html.indexOf('id="next-step"') > html.indexOf('id="expected-returned"'));
  assert.ok(html.indexOf('id="next-step"') < html.indexOf('id="payment-narration"'));
  assert.match(nextStepBox, /<a id="control-panel-link"[^>]*hidden>/);
  assert.ok(nextStepBox.indexOf('id="control-panel-link"') > nextStepBox.indexOf('id="next-step-link"'));
});

test('How this payment ran sits below Routing and proof and is hidden until a run', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  const panel = html.match(/<section class="surface narration-panel" id="payment-narration"[^>]*>/);

  assert.ok(panel, 'the narration section is rendered');
  assert.match(panel[0], /\shidden>$/, 'hidden until a payment runs');
  assert.match(html, /<h3 id="narration-title">How this payment ran<\/h3>/);
  assert.match(html, /<ol id="narration-steps" class="narration-steps"/);
  assert.ok(html.indexOf('id="payment-narration"') > html.indexOf('id="inspector-title"'));
});

test('the bank check card hint says the typed card decides the result (R12)', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));

  assert.match(html, /Type this card for the result you chose/);
  assert.match(html, /The card you type decides the bank check\./);
  assert.doesNotMatch(html, /Choosing a result changes the card/);
});

test('the 3D Secure panel and the test-card hints sit with Card details, above the fields', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  const cardStart = html.indexOf('<fieldset id="card-fields"');
  const cardFields = html.slice(cardStart, html.indexOf('</fieldset>', cardStart));

  assert.ok(html.indexOf('id="three-d-secure-panel"') < cardStart, 'the bank check panel comes before the card fields');
  assert.ok(cardFields.indexOf('<legend>Card details</legend>') < cardFields.indexOf('id="sandbox-card-hint"'));
  assert.match(cardFields, /id="dispute-card-hint"/);
  assert.match(cardFields, /id="copy-status"/);
  assert.ok(cardFields.indexOf('id="copy-status"') < cardFields.indexOf('id="card-number"'), 'the hints sit above the fields');
});

test('PayPal buttons and the Pay Later message sit in the action bar, and the in-flow section keeps its copy and hint', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  const bar = html.slice(html.indexOf('<div class="checkout-actions">'), html.indexOf('</form>'));
  const sectionStart = html.indexOf('<section id="paypal-fields"');
  const section = html.slice(sectionStart, html.indexOf('</section>', sectionStart));

  assert.match(bar, /<div id="paypal-actions" class="paypal-actions" hidden>/);
  for (const id of ['paypal-button', 'paypal-paylater-button', 'paypal-messages']) {
    assert.match(bar, new RegExp(`id="${id}"`), id);
    assert.doesNotMatch(section, new RegExp(`id="${id}"`), id);
  }
  assert.match(section, /id="paypal-flow-copy"/);
  assert.match(section, /class="paypal-sandbox-hint"/);
  assert.ok(bar.indexOf('id="paypal-actions"') < bar.indexOf('id="run-payment"'));
});

test('the runner labels its billing schedule plainly', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));

  assert.match(html, /<span>Billing schedule<\/span>/);
  assert.doesNotMatch(html, /<span>Who runs the schedule<\/span>/);
});

test('the authorise-capture preset says it is captured in Activity, and no optional fraud group is offered', () => {
  const model = buildPaymentsViewModel(serviceWith());
  const byId = Object.fromEntries(model.scenarios.map((scenario) => [scenario.id, scenario]));

  assert.equal(byId['cad-authorize-capture'].subtitle, 'Holds the funds until you capture them in Activity.');
  assert.equal(model.scenarios.some((scenario) => scenario.optional), false);
  assert.equal(model.scenarios.some((scenario) => /fraud/.test(scenario.id)), false);
});

test('the console sends the PayPal buyer country only on Sandbox', () => {
  const unavailableCatalog = {
    getState() {
      throw new Error('discovery is unavailable in this test');
    },
  };
  const saved = process.env.BRAINTREE_ENVIRONMENT;
  try {
    // An unset environment passes the startup check but is not a Sandbox signal.
    delete process.env.BRAINTREE_ENVIRONMENT;
    assert.equal(buildPaymentsViewModel(unavailableCatalog).buyerCountry, '');
    process.env.BRAINTREE_ENVIRONMENT = '';
    assert.equal(buildPaymentsViewModel(unavailableCatalog).buyerCountry, '');
    process.env.BRAINTREE_ENVIRONMENT = 'sandbox';
    assert.equal(buildPaymentsViewModel(unavailableCatalog).buyerCountry, 'GB');
    process.env.BRAINTREE_ENVIRONMENT = 'production';
    assert.equal(buildPaymentsViewModel(unavailableCatalog).buyerCountry, '');
  } finally {
    if (saved === undefined) delete process.env.BRAINTREE_ENVIRONMENT;
    else process.env.BRAINTREE_ENVIRONMENT = saved;
  }
});

test('the runner starts with a neutral bank-check line, not a readiness claim', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '..', 'views', 'payments.hbs'),
    'utf8'
  );
  const statusLine = view.match(/id="three-d-secure-status"[^>]*>([^<]*)</);
  assert.ok(statusLine, 'the bank-check status line exists');
  assert.doesNotMatch(statusLine[1], /^Ready/);
  // The script sets the real line once the bank check is known.
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'payments', 'card.js'),
    'utf8'
  );
  assert.match(script, /setThreeDSecureStatus\(readyBankCheckMessage\(\), 'ready'\)/);
});

test('the runner exposes the Pay Later message and button containers beside PayPal', () => {
  const view = fs.readFileSync(
    path.join(__dirname, '..', 'views', 'payments.hbs'),
    'utf8'
  );
  assert.match(view, /id="paypal-paylater-button"[^>]*hidden/);
  assert.match(view, /id="paypal-messages"[^>]*hidden/);
});

test('no proof tables, More options or bank-check toggle remain, and Simulate the result is gated to PayPal', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  assert.doesNotMatch(html, /id="card-proof"|id="three-d-secure-proof"|advanced-options|three-d-secure-optional-control|data-audience/);

  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'console', 'payments.css'), 'utf8');
  assert.match(
    css,
    /#demo-payment-form:not\(\[data-payment-method="paypal"\]\) \.expected-outcome-field \{\s*display: none !important;/
  );
  // The Simulate the result select is outside More options, so Business view can show it for PayPal.
  assert.doesNotMatch(html, /<details class="advanced-options"[^>]*>[\s\S]*id="expected-outcome"/);
});

test('both preset groups render the same preset button attributes through one partial', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  const buttons = html.match(/<button class="scenario-preset[\s\S]*?<\/button>/g) || [];
  assert.ok(buttons.length >= 2);
  for (const button of buttons) {
    assert.match(button, /data-scenario-id="[^"]+"/);
    assert.match(button, /data-currency="[^"]*"/);
    assert.match(button, /data-payment-type="[^"]*"/);
    assert.match(button, /data-expected-outcome="[^"]*"/);
    assert.match(button, /aria-pressed="(true|false)"/);
  }
});

test('a planned decline or rejection tile reads as an expected result, not a failure', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  const buttons = html.match(/<button class="scenario-preset[\s\S]*?<\/button>/g) || [];
  const expectedFailures = buttons.filter((button) =>
    /data-expected-outcome="(processor_declined|gateway_rejected)"/.test(button)
  );
  assert.ok(expectedFailures.length >= 1);
  for (const button of expectedFailures) {
    assert.match(button, /Expected: (declined by the bank|rejected by Braintree)\s*<\/span>/);
    assert.match(button, /class="preset-outcome status status--neutral"/);
    assert.doesNotMatch(button, /status--failed/);
    assert.doesNotMatch(button, /✕/);
  }
});

test('the bank check line attributes the requirement to the account, with no regulation claim', async () => {
  const html = await render(buildPaymentsViewModel(serviceWith()));
  assert.match(html, /The account's setting decides whether this card needs a bank check\./);
  assert.doesNotMatch(html, /routing rules decide/);
  assert.doesNotMatch(html, /PSD2|SCA\b|Strong Customer/);
});
