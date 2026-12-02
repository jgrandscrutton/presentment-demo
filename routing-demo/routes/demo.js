'use strict';

const express = require('express');

const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const {
  DEMO_FX_METADATA,
  getCurrencyAmountRange,
  getCurrencySymbol,
  getDemoAmount,
  getDemoRate,
  getSandboxOutcomeAmount,
} = require('../lib/currency');
const {
  buildDemoScenarios,
  discoveredCurrencies,
} = require('../lib/demo/scenarios');
const {
  PAYMENT_METHOD_CARD,
  PAYMENT_METHOD_LABELS,
} = require('../lib/payment-methods');
const { resolveRoute } = require('../lib/routing/resolve-route');
const { lowValueExemptionLimitFor } = require('../lib/three-d-secure');
const { assertSandboxConfiguration } = require('../lib/braintree/config');
const {
  RUNNER_PATH,
  buildHubViewModel,
} = require('../presentation/hub');

const PAYMENT_TYPE_LABELS = Object.freeze({
  one_time: 'One-time',
  recurring: 'Recurring',
});

// A link to one runner preset. Every preset id resolves through ?preset=.
function presetHref(presetId) {
  return `${RUNNER_PATH}?preset=${encodeURIComponent(presetId)}`;
}

const ASSIGNMENT_LABELS = Object.freeze({
  assigned: 'Assigned',
  available_not_assigned: 'Available · not assigned',
  inactive: 'Inactive · not eligible',
});

const ROLE_SOURCE_LABELS = Object.freeze({
  policy: 'Your routing rules',
  auto: 'Automatic',
  mixed: 'Your rules and automatic',
});

const RECURRING_MODEL_LABELS = Object.freeze({
  merchant_managed: 'You run the billing schedule',
  braintree_subscription: 'Braintree runs the billing schedule',
});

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

// Short badges for each preset. Card routes say what the bank check is; the
// Wallet and subscription presets say what the customer or Braintree does.
const THREE_D_SECURE_BADGES = Object.freeze({
  required: '3D Secure required',
  optional: '3D Secure optional',
});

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

function presetBadges(scenario) {
  if (scenario.unsupported) return [];

  const badges = [];
  if (scenario.paymentMethod && scenario.paymentMethod !== PAYMENT_METHOD_CARD) {
    badges.push({
      label: PAYMENT_METHOD_LABELS[scenario.paymentMethod] || scenario.paymentMethod,
      tone: 'wallet',
    });
  } else if (THREE_D_SECURE_BADGES[scenario.threeDSecurePolicy]) {
    badges.push({
      label: THREE_D_SECURE_BADGES[scenario.threeDSecurePolicy],
      tone: scenario.threeDSecurePolicy,
    });
  }
  if (scenario.recurringModel === 'braintree_subscription') {
    badges.push({ label: 'Plan available', tone: 'plan' });
  }
  return badges;
}

const THREE_D_SECURE_POLICY_LABELS = Object.freeze({
  required: 'Required',
  optional: 'Optional',
});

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
    name: currencyDisplayName(currency),
    label: unsupported
      ? `${currency} — no merchant account`
      : `${currency} — ${currencyDisplayName(currency)}`,
    symbol: getCurrencySymbol(currency),
    minimum: range.minimum,
    maximum: range.maximum,
    step: range.step,
    decimalPlaces: range.decimalPlaces,
    demoAmount: getDemoAmount(currency),
    lowValueExemptionLimit: lowValueExemptionLimitFor(currency),
    demoRate: `1 ${rate.baseCurrency} = ${rate.rate} ${currency}`,
    processorDeclinedAmount: getSandboxOutcomeAmount(
      currency,
      'processor_declined'
    ),
    gatewayRejectedAmount: getSandboxOutcomeAmount(
      currency,
      'gateway_rejected'
    ),
    unsupported,
  };
}

// Shown beside the account status as an aria-hidden glyph, so screen readers
// hear only the status words.
const ACCOUNT_STATUS_GLYPHS = Object.freeze({ active: '✓', pending: '!', suspended: '!' });

function toAccountView(account) {
  const paymentTypes = Array.isArray(account.paymentTypes)
    ? account.paymentTypes
    : [];
  const paymentMethods = Array.isArray(account.paymentMethods)
    ? account.paymentMethods
    : [];

  return {
    ...account,
    statusClass: `status-${String(account.status || 'unknown').replace(/[^a-z0-9_-]/gi, '-')}`,
    statusLabel: account.status === 'active' ? 'Active' : String(account.status || 'Unknown').replace(/_/g, ' '),
    statusGlyph: ACCOUNT_STATUS_GLYPHS[account.status] || '',
    paymentTypes: paymentTypes.map((paymentType) => {
      const source = account.paymentTypeSources?.[paymentType] || account.roleSource;
      return {
        key: paymentType,
        label: PAYMENT_TYPE_LABELS[paymentType] || paymentType,
        source,
        sourceLabel: ROLE_SOURCE_LABELS[source] || 'Unspecified',
      };
    }),
    paymentMethods: paymentMethods.map((paymentMethod) => ({
      key: paymentMethod,
      label: PAYMENT_METHOD_LABELS[paymentMethod] || paymentMethod,
    })),
    hasPaymentTypes: paymentTypes.length > 0,
    roleSourceLabel: ROLE_SOURCE_LABELS[account.roleSource] || 'None',
    assignmentStateLabel:
      ASSIGNMENT_LABELS[account.assignmentState] || account.assignmentState || 'Unknown',
    threeDSecurePolicyLabel:
      THREE_D_SECURE_POLICY_LABELS[account.threeDSecurePolicy] || 'Not configured',
    threeDSecurePolicyClass:
      account.threeDSecurePolicy === 'required' ? 'is-required' : 'is-optional',
  };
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

function baseViewModel(state) {
  return {
    title: 'Run a payment',
    buyerCountry: sandboxBuyerCountry(),
    catalogAvailable: false,
    catalogStatus: state?.status || 'not_run',
    catalogStatusLabel: CATALOG_STATUS_LABELS[state?.status] || 'Not checked yet',
    gatewayMerchantId: state?.gatewayMerchantId || 'Not configured',
    discoveredAt: state?.discoveredAt || null,
    discoveredAtLabel: discoveredDateLabel(state?.discoveredAt),
    policyStatus: state?.policyStatus || 'not_loaded',
    policyStatusLabel: POLICY_STATUS_LABELS[state?.policyStatus] || 'Automatic routing only',
    discoveryError:
      state?.error?.message || 'Merchant account discovery has not completed.',
    warnings: [],
    hasWarnings: false,
    accounts: [],
    accountCount: 0,
    activeAccountCount: 0,
    currencyCount: 0,
    currenciesLabel: 'Unavailable',
    currencyOptions: [],
    scenarios: [],
    leadScenarios: [],
    morePresets: [],
    morePaymentTypesOpen: false,
    firstScenario: null,
    recurringModels: Object.entries(RECURRING_MODEL_LABELS).map(([value, label]) => ({
      value,
      label,
    })),
    initialRecurringModel: 'merchant_managed',
    planOptions: [],
    planAvailability: [],
    hasPlans: false,
    initialPlanId: '',
    planDiscoveryStatus: 'not_run',
    planDiscoveryMessage: 'Plan discovery has not completed.',
    initialScenarioId: 'unavailable',
    initialCurrency: '',
    initialPaymentType: 'one_time',
    initialTransactionMode: 'submit_for_settlement',
    initialExpectedOutcome: 'approved',
    initialAmount: '',
    initialCurrencySymbol: '—',
    initialDemoRate: 'Demo rate unavailable',
    initialInputMode: 'decimal',
    initialMinimum: '0.01',
    initialMaximum: '1999.99',
    initialStep: '0.01',
    demoFxLabel: DEMO_FX_METADATA.label,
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

/**
 * `presetId` preselects a scenario from the runner's own list. Unknown or
 * missing IDs are ignored and the first scenario stays selected.
 */
function buildDemoViewModel(
  catalogService = getRuntimeCatalogService(),
  { presetId = null } = {}
) {
  let state;

  try {
    state = catalogService.getState();
  } catch {
    state = {
      status: 'failed',
      error: { message: 'Merchant account discovery is unavailable.' },
    };
  }

  const model = baseViewModel(state);
  if (state?.status !== 'ok') {
    return model;
  }

  try {
    const catalog = catalogService.getPublicMerchantAccounts();
    const accounts = catalog.map(toAccountView);
    const scenarios = [...buildDemoScenarios(catalog, { plans: state.plans })].map((scenario) => {
      let outcomeLabel = 'Approved';
      let outcomeClass = 'approved';

      if (scenario.unsupported) {
        outcomeLabel = 'Stops before Braintree';
        outcomeClass = 'stop';
      } else if (scenario.disputeScenario) {
        outcomeLabel = 'Opens a dispute';
        outcomeClass = 'dispute';
      } else if (scenario.fraudScenario === 'review') {
        outcomeLabel = 'Approved, flagged for review';
        outcomeClass = 'approved';
      } else if (scenario.expectedOutcome === 'processor_declined') {
        outcomeLabel = 'Declined by the bank';
        outcomeClass = 'processor_declined';
      } else if (scenario.expectedOutcome === 'gateway_rejected') {
        outcomeLabel = 'Rejected by Braintree';
        outcomeClass = 'gateway_rejected';
      }

      const threeDSecurePolicy = routeThreeDSecurePolicy(scenario, catalog);
      const badges = presetBadges({ ...scenario, threeDSecurePolicy });
      return {
        ...scenario,
        threeDSecurePolicy,
        badges,
        // The one exception shown next to the selected preset. The 3D Secure
        // "optional" badge is policy, not a prerequisite, so it stays out.
        chipLabel: badges
          .filter((badge) => badge.tone !== 'optional')
          .map((badge) => badge.label)
          .join(' · '),
        paymentMethod: scenario.paymentMethod || 'card',
        planId: scenario.planId || '',
        outcomeLabel,
        outcomeClass,
      };
    });
    const requestedScenario = typeof presetId === 'string'
      ? scenarios.find((scenario) => scenario.id === presetId) || null
      : null;
    const supportedCurrencies = discoveredCurrencies(catalog);
    const supportedCurrencySet = new Set(supportedCurrencies);
    const planOptions = (Array.isArray(state.plans) ? state.plans : [])
      .map((plan) => toPlanView(plan, supportedCurrencySet))
      .filter(Boolean)
      .sort((left, right) =>
        left.currency.localeCompare(right.currency) ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id)
      );
    const planAvailability = supportedCurrencies.map((currency) => {
      const planCount = planOptions.filter((plan) => plan.currency === currency).length;
      return {
        currency,
        available: planCount > 0,
        planCount,
        message: planCount > 0
          ? `${planCount} ${planCount === 1 ? 'plan' : 'plans'} available`
          : 'No plan available',
      };
    });
    const planDiscovery = toPlanDiscoveryView(state.planDiscovery);
    const unsupportedScenario = scenarios.find((scenario) => scenario.unsupported);
    const currencyOptions = supportedCurrencies.map((currency) =>
      buildCurrencyOption(currency)
    );

    if (unsupportedScenario) {
      currencyOptions.push(buildCurrencyOption(unsupportedScenario.currency, true));
    }

    const firstScenario = scenarios[0] || null;
    // The home one-time purchase: where a failed result sends the presenter next.
    const homeScenario = scenarios.find((scenario) => scenario.role === 'purchase') || null;
    const focusScenario = requestedScenario || firstScenario;
    const initialCurrency = focusScenario?.currency || currencyOptions[0]?.code || '';
    const initialCurrencyOption = currencyOptions.find(
      (currency) => currency.code === initialCurrency
    );
    const warnings = Array.isArray(state.warnings)
      ? state.warnings.map((item) => ({
          code: item?.code || 'CATALOG_WARNING',
          message: item?.message || 'The discovered catalog has a warning.',
          technicalDetail: item?.technicalDetail || '',
        }))
      : [];

    const presets = scenarios.map((scenario) => ({
      ...scenario,
      isActive: focusScenario?.id === scenario.id,
      isPreselected: requestedScenario?.id === scenario.id,
    }));

    return {
      ...model,
      catalogAvailable: true,
      discoveryError: null,
      warnings,
      hasWarnings: warnings.length > 0,
      accounts,
      accountCount: accounts.length,
      activeAccountCount: accounts.filter((account) => account.status === 'active').length,
      currencyCount: supportedCurrencies.length,
      currenciesLabel: supportedCurrencies.join(' · '),
      currencyOptions,
      scenarios: presets,
      // The four lead presets show first; the rest sit under "More payment
      // types", which opens itself when a preset from it is the one selected.
      leadScenarios: presets.filter((scenario) => scenario.lead),
      morePresets: presets.filter((scenario) => !scenario.lead),
      morePaymentTypesOpen: presets.some((scenario) => !scenario.lead && scenario.isActive),
      firstScenario,
      activeScenarioId: focusScenario?.id || 'manual',
      preselectedScenarioId: requestedScenario?.id || null,
      homePresetId: homeScenario?.id || null,
      homePresetHref: homeScenario ? presetHref(homeScenario.id) : null,
      planOptions,
      planAvailability,
      hasPlans: planOptions.length > 0,
      initialPlanId:
        planOptions.find((plan) => plan.currency === initialCurrency)?.id || '',
      planDiscoveryStatus: planDiscovery.status,
      planDiscoveryMessage: planDiscovery.message,
      initialScenarioId: focusScenario?.id || 'manual',
      initialCurrency,
      initialPaymentType: focusScenario?.paymentType || 'one_time',
      initialTransactionMode:
        focusScenario?.transactionMode || 'submit_for_settlement',
      initialExpectedOutcome: focusScenario?.expectedOutcome || 'approved',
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
  } catch {
    return {
      ...model,
      catalogStatus: 'failed',
      discoveryError: 'The discovered merchant account catalog could not be prepared for the demo.',
    };
  }
}

function createDemoRouter({ getCatalogService = getRuntimeCatalogService } = {}) {
  if (typeof getCatalogService !== 'function') {
    throw new TypeError('getCatalogService must be a function');
  }

  const router = express.Router();

  // Start here: the hub. Old runner links with ?preset= move to the runner.
  router.get('/', (req, res) => {
    if (typeof req.query?.preset === "string") {
      return res.redirect(
        302,
        `${RUNNER_PATH}?preset=${encodeURIComponent(req.query.preset)}`
      );
    }
    const model = buildDemoViewModel(getCatalogService());
    return res.render('start', {
      layout: false,
      ...buildHubViewModel({
        scenarios: model.scenarios,
        catalogAvailable: model.catalogAvailable,
        discoveryError: model.discoveryError,
        accountCount: model.accountCount,
        currencyCount: model.currencyCount,
      }),
    });
  });

  router.get('/payments', (req, res) => {
    const presetId = typeof req.query?.preset === "string" ? req.query.preset : null;
    res.render('demo', {
      layout: false,
      ...buildDemoViewModel(getCatalogService(), { presetId }),
    });
  });

  return router;
}

const router = createDemoRouter();
router.buildDemoViewModel = buildDemoViewModel;
router.createDemoRouter = createDemoRouter;

module.exports = router;
module.exports.buildDemoViewModel = buildDemoViewModel;
module.exports.createDemoRouter = createDemoRouter;
