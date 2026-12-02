'use strict';

const { getDemoAmount, getSandboxOutcomeAmount } = require('../currency');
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

// Fraud Protection Advanced test cards. Both need the tool enabled in the
// Sandbox Control Panel; without it the Sandbox does not return these results.
const FRAUD_REVIEW_TEST_CARD = '4111140000000002';
const FRAUD_REJECTION_TEST_CARD = '4000111111111511';

// The lead presets, in the order a presenter shows them: the home purchase,
// PayPal, recurring billing and the bank decline. Everything else sits under
// "More payment types". The hub finds presets by role, not by position.
const LEAD_ROLE_ORDER = Object.freeze([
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
  'gateway-rejection',
  'unsupported',
  'subscription',
  'alternate-purchase',
  // Optional: these need Fraud Protection Advanced in the Sandbox.
  'fraud-review',
  'fraud-rejection',
]);

function presentationRank(scenario) {
  const leadRank = LEAD_ROLE_ORDER.indexOf(scenario.role);
  if (leadRank !== -1) return leadRank;
  const rank = PRESENTATION_ROLE_ORDER.indexOf(scenario.role);
  return LEAD_ROLE_ORDER.length + (rank === -1 ? PRESENTATION_ROLE_ORDER.length : rank);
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
  const ordered = home
    ? [home, ...currencies.filter((currency) => currency !== home)]
    : [];
  const planList = normalizedPlans(plans);
  const scenarios = [];

  const oneTimeRoute = (currency) =>
    resolveRoute({ currency, paymentType: 'one_time' }, catalog);
  const recurringRoute = (currency) =>
    resolveRoute({ currency, paymentType: 'recurring' }, catalog);
  const isRequiredRoute = (decision) =>
    decision.account?.threeDSecurePolicy === 'required';

  // 1. Home one-time purchase.
  if (home) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(home, 'one-time'),
      role: 'purchase',
      currency: home,
      paymentType: 'one_time',
      amount: getDemoAmount(home),
      title: `${home} one-time purchase`,
      subtitle: `A one-time card payment in ${home}.`,
    }));
  }

  // 2. One-time purchase that needs a bank check (Strong Customer Authentication).
  // A required route on another currency is preferred; the home currency is
  // used only when its own route is the one that requires the bank check.
  const scaCurrency = ordered.find((currency) =>
    currency !== home && isRequiredRoute(oneTimeRoute(currency))
  ) || (home && isRequiredRoute(oneTimeRoute(home)) ? home : null);
  if (scaCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(scaCurrency, 'sca'),
      role: 'sca',
      currency: scaCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(scaCurrency),
      title: `${scaCurrency} purchase with a bank check`,
      subtitle: 'Strong Customer Authentication (3D Secure 2)',
    }));
  }

  // 3. A second one-time currency, preferring one without a required bank check.
  const alternateCandidates = ordered.filter((currency) =>
    currency !== home && currency !== scaCurrency && oneTimeRoute(currency).matched
  );
  const alternateCurrency = alternateCandidates.find((currency) =>
    !isRequiredRoute(oneTimeRoute(currency))
  ) || alternateCandidates[0] || null;
  if (alternateCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(alternateCurrency, 'one-time'),
      role: 'alternate-purchase',
      currency: alternateCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(alternateCurrency),
      title: `${alternateCurrency} one-time purchase`,
      subtitle: `A one-time card payment in ${alternateCurrency}.`,
    }));
  }

  // 4. PayPal, on the first one-time route that enables it.
  const paypalCurrency = ordered.find((currency) => {
    const decision = oneTimeRoute(currency);
    return decision.matched &&
      Array.isArray(decision.account?.paymentMethods) &&
      decision.account.paymentMethods.includes(PAYMENT_METHOD_PAYPAL);
  }) || null;
  if (paypalCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(paypalCurrency, PAYMENT_METHOD_PAYPAL),
      role: 'wallet',
      currency: paypalCurrency,
      paymentType: 'one_time',
      paymentMethod: PAYMENT_METHOD_PAYPAL,
      amount: getDemoAmount(paypalCurrency),
      title: `${paypalCurrency} PayPal purchase`,
      subtitle: 'The customer approves the payment in PayPal.',
    }));
  }

  // 5. Recurring billing run by the merchant from this server.
  if (home && recurringRoute(home).matched) {
    const recurring = recurringRoute(home);
    const oneTime = oneTimeRoute(home);
    const usesDifferentAccount = Boolean(
      oneTime.matched &&
      oneTime.account.merchantAccountId !== recurring.account.merchantAccountId
    );
    scenarios.push(withPaymentDefaults({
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
    }));
  }

  // 6. Braintree Subscription, on a recurring route with a discovered plan.
  // Cards cannot start a subscription on a required-authentication route.
  const subscriptionCurrency = ordered.find((currency) => {
    const decision = recurringRoute(currency);
    return planList.some((plan) => plan.currency === currency) &&
      decision.matched &&
      !isRequiredRoute(decision);
  }) || null;
  if (subscriptionCurrency) {
    const plan = planList.find((candidate) => candidate.currency === subscriptionCurrency);
    scenarios.push(withPaymentDefaults({
      id: scenarioId(subscriptionCurrency, 'subscription'),
      role: 'subscription',
      currency: subscriptionCurrency,
      paymentType: 'recurring',
      amount: getDemoAmount(subscriptionCurrency),
      title: `${subscriptionCurrency} Braintree Subscription`,
      subtitle: `Braintree runs the schedule · Plan ${plan.name}`,
      recurringModel: 'braintree_subscription',
      planId: plan.id,
      usesDifferentAccount: false,
    }));
  }

  // 7. Authorise now, capture later, on the home purchase route.
  if (home && oneTimeRoute(home).matched) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(home, 'authorize-capture'),
      role: 'authorize-capture',
      currency: home,
      paymentType: 'one_time',
      amount: getDemoAmount(home),
      title: `${home} authorise now, capture later`,
      subtitle: 'Holds the funds until you capture them in Activity.',
      transactionMode: 'authorize_only',
    }));
  }

  // 8 and 9. Sandbox decline and rejection on the home currency.
  if (home) {
    const sandboxCurrency = home;
    scenarios.push(withPaymentDefaults({
      id: scenarioId(sandboxCurrency, 'processor-declined'),
      role: 'processor-decline',
      currency: sandboxCurrency,
      paymentType: 'one_time',
      amount: getSandboxOutcomeAmount(sandboxCurrency, 'processor_declined'),
      title: `${sandboxCurrency} bank decline`,
      subtitle: 'Simulated card decline · fixed Sandbox trigger amount',
      expectedOutcome: 'processor_declined',
    }));
    scenarios.push(withPaymentDefaults({
      id: scenarioId(sandboxCurrency, 'gateway-rejected'),
      role: 'gateway-rejection',
      currency: sandboxCurrency,
      paymentType: 'one_time',
      amount: getSandboxOutcomeAmount(sandboxCurrency, 'gateway_rejected'),
      title: `${sandboxCurrency} Braintree rejection`,
      subtitle: 'Simulated gateway rejection · fixed Sandbox trigger amount',
      expectedOutcome: 'gateway_rejected',
    }));
  }

  // 10. Dispute workflow. The Sandbox dispute card is submitted without 3D
  // Secure, so only advertise it where the resolved route permits that flow.
  const disputeCurrency = ordered.find((currency) => {
    const decision = oneTimeRoute(currency);
    return decision.matched && decision.account?.threeDSecurePolicy === 'optional';
  }) || null;
  if (disputeCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(disputeCurrency, 'dispute'),
      role: 'dispute',
      currency: disputeCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(disputeCurrency),
      title: `${disputeCurrency} chargeback dispute`,
      subtitle: 'Settled sale, then an open Sandbox dispute',
      disputeScenario: true,
      sandboxCardNumber: DISPUTE_TEST_CARD,
    }));
  }

  // 10b and 10c. Fraud screening with test cards. Like the dispute preset, it
  // runs on an optional-authentication route, so no bank check is offered.
  const fraudCurrency = ordered.find((currency) => {
    const decision = oneTimeRoute(currency);
    return decision.matched && decision.account?.threeDSecurePolicy === 'optional';
  }) || null;
  if (fraudCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(fraudCurrency, 'fraud-review'),
      role: 'fraud-review',
      currency: fraudCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(fraudCurrency),
      title: `${fraudCurrency} fraud review`,
      subtitle: 'Optional. Needs Fraud Protection Advanced in the Sandbox. Braintree may flag the payment for review.',
      optional: true,
      fraudScenario: 'review',
      fraudCardNumber: FRAUD_REVIEW_TEST_CARD,
    }));
    scenarios.push(withPaymentDefaults({
      id: scenarioId(fraudCurrency, 'fraud-rejected'),
      role: 'fraud-rejection',
      currency: fraudCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(fraudCurrency),
      title: `${fraudCurrency} fraud rejection`,
      subtitle: 'Optional. Needs Fraud Protection Advanced in the Sandbox. Braintree is expected to reject it for fraud.',
      expectedOutcome: 'gateway_rejected',
      optional: true,
      fraudScenario: 'rejected',
      fraudCardNumber: FRAUD_REJECTION_TEST_CARD,
      // The card, not the amount, triggers this rejection.
      cardTriggeredOutcome: true,
    }));
  }

  // 11. Unsupported currency: the runner stops before Braintree is called.
  const unsupportedCurrency = UNSUPPORTED_CURRENCY_FALLBACKS.find(
    (currency) => !currencies.includes(currency)
  );
  if (unsupportedCurrency) {
    scenarios.push(withPaymentDefaults({
      id: scenarioId(unsupportedCurrency, 'no-route'),
      role: 'unsupported',
      currency: unsupportedCurrency,
      paymentType: 'one_time',
      amount: getDemoAmount(unsupportedCurrency),
      title: `${unsupportedCurrency} no merchant account`,
      subtitle: 'No merchant account takes this currency, so nothing is sent to Braintree.',
      unsupported: true,
    }));
  }

  return Object.freeze(
    [...scenarios]
      .sort((left, right) => presentationRank(left) - presentationRank(right))
      .map((scenario) => Object.freeze({
        ...scenario,
        lead: LEAD_ROLE_ORDER.includes(scenario.role),
      }))
  );
}

// Scenario IDs whose expected outcome is triggered by the test card rather than
// a fixed amount. A throwing catalog offers none.
function cardTriggeredScenarioIds(catalog) {
  try {
    return new Set(
      buildDemoScenarios(catalog)
        .filter((scenario) => scenario.cardTriggeredOutcome === true)
        .map((scenario) => scenario.id)
    );
  } catch {
    return new Set();
  }
}

module.exports = {
  DISPUTE_TEST_CARD,
  FRAUD_REJECTION_TEST_CARD,
  FRAUD_REVIEW_TEST_CARD,
  LEAD_ROLE_ORDER,
  UNSUPPORTED_CURRENCY_FALLBACKS,
  buildDemoScenarios,
  cardTriggeredScenarioIds,
  discoveredCurrencies,
};
