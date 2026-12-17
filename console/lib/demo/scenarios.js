'use strict';

// The demo presets for "Run a payment", built from the discovered catalog so a
// preset is only offered when the Sandbox accounts can take it. Each preset has
// one small builder below; buildDemoScenarios orders them for presentation.
// Used by presentation/payments.js, disputes/presets.js and the scenario tests.

const { getDemoAmount } = require('../money/demo-fx');
const { getSandboxOutcomeAmount } = require('../money/sandbox-amounts');
const { resolveRoute } = require('../routing/resolve-route');
const { PAYMENT_METHOD_PAYPAL } = require('../payment-methods');

const UNSUPPORTED_CURRENCY_FALLBACKS = Object.freeze([
  'JPY',
  'CHF',
  'SEK',
  'NOK',
  'PLN',
  'CZK',
]);

// Official Braintree Sandbox dispute trigger. This is test data, not a credential.
const DISPUTE_TEST_CARD = '4023898493988028';

// The lead presets, in the order a presenter shows them: the home purchase, the
// bank check (the only preset that opens the 3D Secure picker), PayPal and
// recurring billing. Everything else sits under "More payment types". The hub
// finds presets by role, not by position.
const LEAD_ROLE_ORDER = Object.freeze([
  'purchase',
  'sca',
  'wallet',
  'recurring',
]);

// With no bank-check route in the Sandbox there is no sca preset, so the bank
// decline takes the fourth lead slot instead.
const FALLBACK_LEAD_ROLE_ORDER = Object.freeze([
  'purchase',
  'wallet',
  'recurring',
  'processor-decline',
]);

// Presentation order for the rest, by role (spec section 4). Each role appears
// at most once, so the sort is deterministic.
const PRESENTATION_ROLE_ORDER = Object.freeze([
  'sca',
  'authorize-capture',
  'dispute',
  'unsupported',
  'subscription',
]);

function presentationRank(scenario, leadOrder) {
  const leadRank = leadOrder.indexOf(scenario.role);
  if (leadRank !== -1) return leadRank;
  const rank = PRESENTATION_ROLE_ORDER.indexOf(scenario.role);
  return leadOrder.length + (rank === -1 ? PRESENTATION_ROLE_ORDER.length : rank);
}

function scenarioId(currency, suffix) {
  return `${currency.toLowerCase()}-${suffix}`;
}

function discoveredCurrencies(catalog) {
  return [...new Set(catalog.map((account) => account.currency))]
    .filter((currency) => typeof currency === 'string' && /^[A-Z]{3}$/.test(currency))
    .sort();
}

// The home currency leads the presentation: the gateway default account's
// currency when it can take a one-time payment, otherwise the first
// discovered currency that can.
function homeCurrency(catalog, currencies) {
  const defaultAccount = catalog.find(
    (account) => account?.isDefault === true && account?.status === 'active'
  );
  const candidates = [defaultAccount?.currency, ...currencies].filter(Boolean);

  return candidates.find((currency) =>
    resolveRoute({ currency, paymentType: 'one_time' }, catalog).matched
  ) || null;
}

function normalizedPlans(plans) {
  if (!Array.isArray(plans)) return [];

  return plans
    .filter((plan) => plan && typeof plan === 'object' && typeof plan.id === 'string')
    .map((plan) => ({
      id: plan.id.trim(),
      name: typeof plan.name === 'string' && plan.name.trim() !== ''
        ? plan.name.trim()
        : plan.id.trim(),
      currency: typeof plan.currency === 'string' ? plan.currency.trim().toUpperCase() : '',
    }))
    .filter((plan) => plan.id !== '' && /^[A-Z]{3}$/.test(plan.currency));
}

function withPaymentDefaults(scenario) {
  return {
    expectedOutcome: 'approved',
    transactionMode: 'submit_for_settlement',
    ...scenario,
  };
}

function oneTimeRoute(catalog, currency) {
  return resolveRoute({ currency, paymentType: 'one_time' }, catalog);
}

function recurringRoute(catalog, currency) {
  return resolveRoute({ currency, paymentType: 'recurring' }, catalog);
}

// A route that requires a bank check (3D Secure) on its account.
function isRequiredRoute(decision) {
  return decision.account?.threeDSecurePolicy === 'required';
}

// 1. Home one-time purchase.
function purchasePreset({ home }) {
  if (!home) return null;
  return withPaymentDefaults({
    id: scenarioId(home, 'one-time'),
    role: 'purchase',
    currency: home,
    paymentType: 'one_time',
    amount: getDemoAmount(home),
    title: `${home} one-time purchase`,
    subtitle: `A one-time card payment in ${home}.`,
  });
}

// 2. One-time purchase that needs a bank check (the account requires it).
// A required route on another currency is preferred; the home currency is
// used only when its own route is the one that requires the bank check.
function bankCheckPreset({ catalog, home, ordered }) {
  const currency = ordered.find((candidate) =>
    candidate !== home && isRequiredRoute(oneTimeRoute(catalog, candidate))
  ) || (home && isRequiredRoute(oneTimeRoute(catalog, home)) ? home : null);
  if (!currency) return null;
  return withPaymentDefaults({
    id: scenarioId(currency, 'sca'),
    role: 'sca',
    currency,
    paymentType: 'one_time',
    amount: getDemoAmount(currency),
    title: `${currency} purchase with a bank check`,
    subtitle: 'The bank confirms the cardholder (3D Secure 2)',
  });
}

// 3. PayPal, on the first one-time route that enables it.
function paypalPreset({ catalog, ordered }) {
  const currency = ordered.find((candidate) => {
    const decision = oneTimeRoute(catalog, candidate);
    return decision.matched &&
      Array.isArray(decision.account?.paymentMethods) &&
      decision.account.paymentMethods.includes(PAYMENT_METHOD_PAYPAL);
  }) || null;
  if (!currency) return null;
  return withPaymentDefaults({
    id: scenarioId(currency, PAYMENT_METHOD_PAYPAL),
    role: 'wallet',
    currency,
    paymentType: 'one_time',
    paymentMethod: PAYMENT_METHOD_PAYPAL,
    amount: getDemoAmount(currency),
    title: `${currency} PayPal purchase`,
    subtitle: 'The customer approves the payment in PayPal.',
  });
}

// 4. Recurring billing run by the merchant from this server.
function merchantManagedRecurringPreset({ catalog, home }) {
  if (!home || !recurringRoute(catalog, home).matched) return null;
  const recurring = recurringRoute(catalog, home);
  const oneTime = oneTimeRoute(catalog, home);
  const usesDifferentAccount = Boolean(
    oneTime.matched &&
    oneTime.account.merchantAccountId !== recurring.account.merchantAccountId
  );
  return withPaymentDefaults({
    id: scenarioId(home, 'recurring'),
    role: 'recurring',
    currency: home,
    paymentType: 'recurring',
    amount: getDemoAmount(home),
    title: `${home} recurring billing`,
    subtitle: usesDifferentAccount
      ? 'You run the schedule: save the card, then bill each cycle, on a separate account.'
      : 'You run the schedule: save the card, then bill each cycle.',
    recurringModel: 'merchant_managed',
    usesDifferentAccount,
  });
}

// 5. Braintree Subscription, on a recurring route with a discovered plan.
// Cards cannot start a subscription on a required-authentication route.
function subscriptionPreset({ catalog, planList, ordered }) {
  const currency = ordered.find((candidate) => {
    const decision = recurringRoute(catalog, candidate);
    return planList.some((plan) => plan.currency === candidate) &&
      decision.matched &&
      !isRequiredRoute(decision);
  }) || null;
  if (!currency) return null;
  const plan = planList.find((candidate) => candidate.currency === currency);
  return withPaymentDefaults({
    id: scenarioId(currency, 'subscription'),
    role: 'subscription',
    currency,
    paymentType: 'recurring',
    amount: getDemoAmount(currency),
    title: `${currency} Braintree Subscription`,
    subtitle: `Braintree runs the schedule · Plan ${plan.name}`,
    recurringModel: 'braintree_subscription',
    planId: plan.id,
    usesDifferentAccount: false,
  });
}

// 6. Authorise now, capture later, on the home purchase route.
function authorizeCapturePreset({ catalog, home }) {
  if (!home || !oneTimeRoute(catalog, home).matched) return null;
  return withPaymentDefaults({
    id: scenarioId(home, 'authorize-capture'),
    role: 'authorize-capture',
    currency: home,
    paymentType: 'one_time',
    amount: getDemoAmount(home),
    title: `${home} authorise now, capture later`,
    subtitle: 'Holds the funds until you capture them in Activity.',
    transactionMode: 'authorize_only',
  });
}

// 7. Sandbox bank decline on the home currency.
function bankDeclinePreset({ home }) {
  if (!home) return null;
  return withPaymentDefaults({
    id: scenarioId(home, 'processor-declined'),
    role: 'processor-decline',
    currency: home,
    paymentType: 'one_time',
    amount: getSandboxOutcomeAmount(home, 'processor_declined'),
    title: `${home} bank decline`,
    subtitle: 'Simulated card decline · fixed Sandbox trigger amount',
    expectedOutcome: 'processor_declined',
  });
}

// 8. Dispute workflow. The Sandbox dispute card is submitted without 3D
// Secure, so only advertise it where the resolved route permits that flow.
function disputePreset({ catalog, ordered }) {
  const currency = ordered.find((candidate) => {
    const decision = oneTimeRoute(catalog, candidate);
    return decision.matched && decision.account?.threeDSecurePolicy === 'optional';
  }) || null;
  if (!currency) return null;
  return withPaymentDefaults({
    id: scenarioId(currency, 'dispute'),
    role: 'dispute',
    currency,
    paymentType: 'one_time',
    amount: getDemoAmount(currency),
    title: `${currency} chargeback dispute`,
    subtitle: 'Settled sale, then an open Sandbox dispute',
    disputeScenario: true,
    sandboxCardNumber: DISPUTE_TEST_CARD,
  });
}

// 9. Unsupported currency: the runner stops before Braintree is called.
function unsupportedPreset({ currencies }) {
  const currency = UNSUPPORTED_CURRENCY_FALLBACKS.find(
    (candidate) => !currencies.includes(candidate)
  );
  if (!currency) return null;
  return withPaymentDefaults({
    id: scenarioId(currency, 'no-route'),
    role: 'unsupported',
    currency,
    paymentType: 'one_time',
    amount: getDemoAmount(currency),
    title: `${currency} no merchant account`,
    subtitle: 'No merchant account takes this currency, so nothing is sent to Braintree.',
    unsupported: true,
  });
}

const PRESET_BUILDERS = Object.freeze([
  purchasePreset,
  bankCheckPreset,
  paypalPreset,
  merchantManagedRecurringPreset,
  subscriptionPreset,
  authorizeCapturePreset,
  bankDeclinePreset,
  disputePreset,
  unsupportedPreset,
]);

/**
 * Builds the runner's presets from the discovered catalog.
 *
 * `plans` is the discovered Braintree plan list (optional). It only decides
 * whether the Braintree Subscription preset exists and which plan it names.
 */
function buildDemoScenarios(catalog, { plans = [] } = {}) {
  if (!Array.isArray(catalog)) {
    throw new TypeError('Routing catalog must be an array');
  }

  const currencies = discoveredCurrencies(catalog);
  const home = homeCurrency(catalog, currencies);
  const context = {
    catalog,
    currencies,
    home,
    ordered: home
      ? [home, ...currencies.filter((currency) => currency !== home)]
      : [],
    planList: normalizedPlans(plans),
  };
  const scenarios = PRESET_BUILDERS
    .map((buildPreset) => buildPreset(context))
    .filter(Boolean);

  const leadOrder = scenarios.some((scenario) => scenario.role === 'sca')
    ? LEAD_ROLE_ORDER
    : FALLBACK_LEAD_ROLE_ORDER;

  return Object.freeze(
    [...scenarios]
      .sort((left, right) => presentationRank(left, leadOrder) - presentationRank(right, leadOrder))
      .map((scenario) => Object.freeze({
        ...scenario,
        lead: leadOrder.includes(scenario.role),
      }))
  );
}

module.exports = {
  DISPUTE_TEST_CARD,
  FALLBACK_LEAD_ROLE_ORDER,
  LEAD_ROLE_ORDER,
  UNSUPPORTED_CURRENCY_FALLBACKS,
  buildDemoScenarios,
  discoveredCurrencies,
};
