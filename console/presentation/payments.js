'use strict';

/**
 * Run a payment page (/demo/payments) view model: the scenario presets, the
 * currency and plan options, the initial form values and the discovery notes.
 * Built from the catalogue and the scenario list; the page's scripts read the
 * values from markup. Read by routes/payments.js and the payment tests.
 */

const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { getCurrencyAmountRange, getCurrencySymbol } = require('../lib/money/currency');
const { DEMO_FX_METADATA, getDemoAmount, getDemoRate } = require('../lib/money/demo-fx');
const { getSandboxOutcomeAmount } = require('../lib/money/sandbox-amounts');
const {
  buildDemoScenarios,
  discoveredCurrencies,
} = require('../lib/demo/scenarios');
const {
  PAYMENT_METHOD_CARD,
  PAYMENT_METHOD_LABELS,
} = require('../lib/payment-methods');
const {
  RECURRING_MODEL_LABELS,
  OUTCOME_LABELS,
} = require('../public/scripts/console/labels');
const { resolveRoute } = require('../lib/routing/resolve-route');
const { assertSandboxConfiguration } = require('../lib/braintree/config');

const RUNNER_PATH = '/demo/payments';

// A link to one runner preset. Every preset id resolves through ?preset=.
function presetHref(presetId) {
  return `${RUNNER_PATH}?preset=${encodeURIComponent(presetId)}`;
}

const CATALOG_STATUS_LABELS = Object.freeze({
  ok: 'Connected',
  failed: 'Not connected',
  not_run: 'Not checked yet',
});

const POLICY_STATUS_LABELS = Object.freeze({
  applied: 'Your routing rules are in use',
  none: 'Automatic routing only',
  not_loaded: 'Automatic routing only',
  ignored: 'Routing rules need review',
  rejected: 'Routing rules need review',
});

// The Simulate the result choices, in the order the presenter reads them.
const OUTCOME_CHOICES = Object.freeze(['approved', 'processor_declined', 'gateway_rejected']);

function discoveredDateLabel(value) {
  if (!value) return 'Not yet checked';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(date) + ' UTC';
  } catch {
    return date.toISOString();
  }
}

// The chip beside the selected preset: the payment method for a wallet, the bank
// check when this route requires it, and the plan when Braintree runs the schedule.
function presetChipLabel(scenario) {
  if (scenario.unsupported) return '';
  const chips = [];
  if (scenario.paymentMethod && scenario.paymentMethod !== PAYMENT_METHOD_CARD) {
    chips.push(PAYMENT_METHOD_LABELS[scenario.paymentMethod] || scenario.paymentMethod);
  } else if (scenario.threeDSecurePolicy === 'required') {
    chips.push('3D Secure required');
  }
  if (scenario.recurringModel === 'braintree_subscription') {
    chips.push('Plan available');
  }
  return chips.join(' · ');
}

// Business-readable account names, keyed by merchant account ID. The form
// carries them as JSON so the console can name a returned account.
function accountLabelsFor(catalog) {
  const labels = {};
  for (const account of catalog) {
    if (account?.merchantAccountId && account.label) {
      labels[account.merchantAccountId] = account.label;
    }
  }
  return labels;
}

function currencyDisplayName(currency) {
  try {
    return new Intl.DisplayNames(['en-GB'], { type: 'currency' }).of(currency) || currency;
  } catch {
    return currency;
  }
}

function buildCurrencyOption(currency, unsupported = false) {
  const range = getCurrencyAmountRange(currency);
  const rate = getDemoRate(currency);

  return {
    code: currency,
    label: unsupported
      ? `${currency} — no merchant account`
      : `${currency} — ${currencyDisplayName(currency)}`,
    symbol: getCurrencySymbol(currency),
    minimum: range.minimum,
    maximum: range.maximum,
    step: range.step,
    demoAmount: getDemoAmount(currency),
    demoRate: `1 ${rate.baseCurrency} = ${rate.rate} ${currency}`,
    processorDeclinedAmount: getSandboxOutcomeAmount(
      currency,
      'processor_declined'
    ),
    gatewayRejectedAmount: getSandboxOutcomeAmount(
      currency,
      'gateway_rejected'
    ),
  };
}

function outcomeOptionsFor(selectedOutcome) {
  return OUTCOME_CHOICES.map((value) => ({
    value,
    label: OUTCOME_LABELS[value],
    selected: value === selectedOutcome,
  }));
}

function planDisplayLabel(plan) {
  const cadence = Number.isInteger(plan.billingFrequency) && plan.billingFrequency > 0
    ? `every ${plan.billingFrequency} ${plan.billingFrequency === 1 ? 'month' : 'months'}`
    : 'plan schedule';
  const price = plan.price ? `${plan.price} ${plan.currency}` : plan.currency;
  return `${plan.name} · ${price} · ${cadence}`;
}

function toPlanView(plan, supportedCurrencies) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;

  const id = typeof plan.id === 'string' ? plan.id.trim() : '';
  const currency = typeof plan.currency === 'string'
    ? plan.currency.trim().toUpperCase()
    : '';
  if (
    id === '' ||
    !/^[A-Z]{3}$/.test(currency) ||
    !supportedCurrencies.has(currency)
  ) {
    return null;
  }

  const name = typeof plan.name === 'string' && plan.name.trim() !== ''
    ? plan.name.trim()
    : id;
  const description = typeof plan.description === 'string'
    ? plan.description.trim()
    : '';
  const price = typeof plan.price === 'string' || typeof plan.price === 'number'
    ? String(plan.price).trim()
    : '';
  const parsedFrequency = Number(plan.billingFrequency);
  const billingFrequency = Number.isInteger(parsedFrequency) && parsedFrequency > 0
    ? parsedFrequency
    : null;
  const view = {
    id,
    name,
    description,
    currency,
    price,
    billingFrequency,
  };

  return {
    ...view,
    label: planDisplayLabel(view),
  };
}

function toPlanDiscoveryView(planDiscovery) {
  const source = planDiscovery && typeof planDiscovery === 'object'
    ? planDiscovery
    : {};
  const status = typeof source.status === 'string' && source.status.trim() !== ''
    ? source.status.trim()
    : 'not_run';
  const message = typeof source.message === 'string' && source.message.trim() !== ''
    ? source.message.trim()
    : typeof source.error?.message === 'string' && source.error.message.trim() !== ''
      ? source.error.message.trim()
    : status === 'ok'
      ? 'Plans loaded from Braintree Sandbox.'
      : 'Plan discovery has not completed.';

  return { status, message };
}

// The buyer-country query parameter is for Sandbox testing only. It is sent only
// when the environment explicitly says sandbox. An unset environment passes the
// startup check (assertSandboxConfiguration accepts it) but is not a Sandbox signal.
function sandboxBuyerCountry(environment = process.env) {
  const configured = environment.BRAINTREE_ENVIRONMENT ?? environment.environment;
  if (configured == null || String(configured).trim() === '') return '';
  try {
    assertSandboxConfiguration(environment);
    return 'GB';
  } catch {
    return '';
  }
}

// The page before any catalogue data: discovery notes and empty option lists.
function baseViewModel(state) {
  return {
    title: 'Run a payment',
    buyerCountry: sandboxBuyerCountry(),
    catalogAvailable: false,
    catalogStatusLabel: CATALOG_STATUS_LABELS[state?.status] || 'Not checked yet',
    gatewayMerchantId: state?.gatewayMerchantId || 'Not configured',
    discoveredAt: state?.discoveredAt || null,
    discoveredAtLabel: discoveredDateLabel(state?.discoveredAt),
    policyStatus: state?.policyStatus || 'not_loaded',
    policyStatusLabel: POLICY_STATUS_LABELS[state?.policyStatus] || 'Automatic routing only',
    discoveryError:
      state?.error?.message || 'Merchant account discovery has not completed.',
    accountCount: 0,
    currencyCount: 0,
    accountLabelsJson: '{}',
    currencyOptions: [],
    scenarios: [],
    leadScenarios: [],
    morePresets: [],
    morePaymentTypesOpen: false,
    recurringModels: Object.entries(RECURRING_MODEL_LABELS).map(([value, label]) => ({
      value,
      label,
    })),
    initialRecurringModel: 'merchant_managed',
    planOptions: [],
    hasPlans: false,
    initialPlanId: '',
    planDiscoveryStatus: 'not_run',
    planDiscoveryMessage: 'Plan discovery has not completed.',
    initialScenarioId: 'unavailable',
    initialCurrency: '',
    initialPaymentType: 'one_time',
    initialTransactionMode: 'submit_for_settlement',
    outcomeOptions: outcomeOptionsFor('approved'),
    initialAmount: '',
    initialCurrencySymbol: '—',
    initialDemoRate: 'Demo rate unavailable',
    initialInputMode: 'decimal',
    initialMinimum: '0.01',
    initialMaximum: '1999.99',
    initialStep: '0.01',
    demoFxLabel: DEMO_FX_METADATA.label,
    demoFxBaseCurrency: DEMO_FX_METADATA.baseCurrency,
  };
}

// The 3D Secure policy of the route a scenario resolves to, for presentation
// (story beats prefer presets on a required-authentication route).
function routeThreeDSecurePolicy(scenario, catalog) {
  const decision = resolveRoute(
    { currency: scenario.currency, paymentType: scenario.paymentType },
    catalog
  );
  return decision.matched ? decision.account?.threeDSecurePolicy || null : null;
}

// A planned decline or rejection is the expected result, not a failure, so the
// tile says "Expected: ..." in lower case after the colon.
function expectedResultLabel(outcomeText) {
  return `Expected: ${outcomeText.charAt(0).toLowerCase()}${outcomeText.slice(1)}`;
}

function scenarioOutcome(scenario) {
  if (scenario.unsupported) {
    return { outcomeLabel: 'Stops before Braintree', outcomeClass: 'stop' };
  }
  if (scenario.disputeScenario) {
    return { outcomeLabel: 'Opens a dispute', outcomeClass: 'dispute' };
  }
  if (scenario.expectedOutcome === 'processor_declined') {
    return {
      outcomeLabel: expectedResultLabel(OUTCOME_LABELS.processor_declined),
      outcomeClass: 'processor_declined',
    };
  }
  if (scenario.expectedOutcome === 'gateway_rejected') {
    return {
      outcomeLabel: expectedResultLabel(OUTCOME_LABELS.gateway_rejected),
      outcomeClass: 'gateway_rejected',
    };
  }
  return { outcomeLabel: 'Approved', outcomeClass: 'approved' };
}

function scenarioViews(catalog, state) {
  return [...buildDemoScenarios(catalog, { plans: state.plans })].map((scenario) => {
    const threeDSecurePolicy = routeThreeDSecurePolicy(scenario, catalog);
    return {
      ...scenario,
      threeDSecurePolicy,
      chipLabel: presetChipLabel({ ...scenario, threeDSecurePolicy }),
      paymentMethod: scenario.paymentMethod || 'card',
      planId: scenario.planId || '',
      ...scenarioOutcome(scenario),
    };
  });
}

function planOptionsFor(plans, supportedCurrencies) {
  const supportedCurrencySet = new Set(supportedCurrencies);
  return (Array.isArray(plans) ? plans : [])
    .map((plan) => toPlanView(plan, supportedCurrencySet))
    .filter(Boolean)
    .sort((left, right) =>
      left.currency.localeCompare(right.currency) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id)
    );
}

// One currency option per discovered currency, plus the unsupported currency of
// any scenario that stops before Braintree.
function currencyOptionsFor(supportedCurrencies, scenarios) {
  const options = supportedCurrencies.map((currency) => buildCurrencyOption(currency));
  const unsupportedScenario = scenarios.find((scenario) => scenario.unsupported);
  if (unsupportedScenario) {
    options.push(buildCurrencyOption(unsupportedScenario.currency, true));
  }
  return options;
}

// The preset the page opens on: the one named by ?preset=, else the first.
function focusScenarioFor(scenarios, requestedScenario) {
  return requestedScenario || scenarios[0] || null;
}

function presetSection(scenarios, requestedScenario, focusScenario) {
  // The home one-time purchase: where a failed result sends the presenter next.
  const homeScenario = scenarios.find((scenario) => scenario.role === 'purchase') || null;
  const presets = scenarios.map((scenario) => ({
    ...scenario,
    isActive: focusScenario?.id === scenario.id,
    isPreselected: requestedScenario?.id === scenario.id,
  }));

  return {
    scenarios: presets,
    // The four lead presets show first; the rest sit under "More payment
    // types", which opens itself when a preset from it is the one selected.
    leadScenarios: presets.filter((scenario) => scenario.lead),
    morePresets: presets.filter((scenario) => !scenario.lead),
    morePaymentTypesOpen: presets.some((scenario) => !scenario.lead && scenario.isActive),
    activeScenarioId: focusScenario?.id || 'manual',
    preselectedScenarioId: requestedScenario?.id || null,
    homePresetId: homeScenario?.id || null,
    homePresetHref: homeScenario ? presetHref(homeScenario.id) : null,
    initialScenarioId: focusScenario?.id || 'manual',
  };
}

// The form's first values: the focused preset's, or the currency's demo defaults.
function initialFormSection(focusScenario, currencyOptions, initialCurrency) {
  const initialCurrencyOption = currencyOptions.find(
    (currency) => currency.code === initialCurrency
  );
  return {
    initialCurrency,
    initialPaymentType: focusScenario?.paymentType || 'one_time',
    initialTransactionMode:
      focusScenario?.transactionMode || 'submit_for_settlement',
    outcomeOptions: outcomeOptionsFor(focusScenario?.expectedOutcome || 'approved'),
    initialRecurringModel: focusScenario?.recurringModel || 'merchant_managed',
    initialSubtitle: focusScenario?.subtitle || '',
    initialChip: focusScenario?.chipLabel || '',
    initialAmount:
      focusScenario?.amount || initialCurrencyOption?.demoAmount || '',
    initialCurrencySymbol: initialCurrencyOption?.symbol || initialCurrency || '—',
    initialDemoRate: initialCurrencyOption?.demoRate || 'Demo rate unavailable',
    initialInputMode: initialCurrencyOption?.step === '1' ? 'numeric' : 'decimal',
    initialMinimum: initialCurrencyOption?.minimum || '0.01',
    initialMaximum: initialCurrencyOption?.maximum || '1999.99',
    initialStep: initialCurrencyOption?.step || '0.01',
  };
}

function planSection(planOptions, planDiscovery, initialCurrency) {
  return {
    planOptions,
    hasPlans: planOptions.length > 0,
    initialPlanId:
      planOptions.find((plan) => plan.currency === initialCurrency)?.id || '',
    planDiscoveryStatus: planDiscovery.status,
    planDiscoveryMessage: planDiscovery.message,
  };
}

function discoveryState(catalogService) {
  try {
    return catalogService.getState();
  } catch {
    return {
      status: 'failed',
      error: { message: 'Merchant account discovery is unavailable.' },
    };
  }
}

// The runner's whole view once the catalogue is connected.
function connectedViewModel(catalog, state, presetId) {
  const scenarios = scenarioViews(catalog, state);
  const requested = typeof presetId === 'string'
    ? scenarios.find((scenario) => scenario.id === presetId) || null
    : null;
  const supportedCurrencies = discoveredCurrencies(catalog);
  const planOptions = planOptionsFor(state.plans, supportedCurrencies);
  const currencyOptions = currencyOptionsFor(supportedCurrencies, scenarios);
  const focusScenario = focusScenarioFor(scenarios, requested);
  const initialCurrency = focusScenario?.currency || currencyOptions[0]?.code || '';

  return {
    catalogAvailable: true,
    discoveryError: null,
    accountCount: catalog.length,
    currencyCount: supportedCurrencies.length,
    accountLabelsJson: JSON.stringify(accountLabelsFor(catalog)),
    currencyOptions,
    ...presetSection(scenarios, requested, focusScenario),
    ...planSection(planOptions, toPlanDiscoveryView(state.planDiscovery), initialCurrency),
    ...initialFormSection(focusScenario, currencyOptions, initialCurrency),
  };
}

/**
 * `presetId` preselects a scenario from the runner's own list. Unknown or
 * missing IDs are ignored and the first scenario stays selected.
 */
function buildPaymentsViewModel(
  catalogService = getRuntimeCatalogService(),
  { presetId = null } = {}
) {
  const state = discoveryState(catalogService);
  const model = baseViewModel(state);
  if (state?.status !== 'ok') {
    return model;
  }

  try {
    const catalog = catalogService.getPublicMerchantAccounts();
    return {
      ...model,
      ...connectedViewModel(catalog, state, presetId),
    };
  } catch {
    return {
      ...model,
      discoveryError: 'The discovered merchant account catalog could not be prepared for the demo.',
    };
  }
}

module.exports = {
  RUNNER_PATH,
  buildPaymentsViewModel,
  presetHref,
};
