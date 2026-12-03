'use strict';

const { PAYMENT_METHOD_PAYPAL } = require('../lib/payment-methods');

/**
 * The sales story for the "Start here" hub.
 *
 * - STORY_STOPS: the five stops on the first screen, in the order the
 *   presenter walks them (about ten minutes). Each stop has a title, one plain
 *   outcome line, one primary destination and at most one quiet secondary link.
 * - SHOWN_PRODUCTS: the Braintree products the demo shows live, listed on the
 *   hub as chips.
 * - ALSO_AVAILABLE: products the demo does not show live. They sit in the
 *   runner's presenter notes ("Not shown live"), not on the hub.
 *
 * Console stops name the scenario presets they prefer, in order; the hub
 * resolves the first preset that exists in the discovered catalog at request
 * time. A stop with `fallback: 'none'` shows its `unavailable` note instead of
 * a link when no preset matches. Preset IDs are never hard-coded here.
 *
 * Keep copy in plain English and do not write currency codes as literals.
 */

// Predicates over the scenario list produced by lib/demo/scenarios.js. Each one
// reads only fields the catalogue sets, and treats a missing field as "not this
// kind of preset", so a rename degrades to a missing link rather than a wrong one.
const isCardPurchase = (scenario) =>
  scenario.paymentType === 'one_time' &&
  (scenario.paymentMethod === undefined || scenario.paymentMethod === 'card') &&
  scenario.expectedOutcome === 'approved' &&
  scenario.transactionMode !== 'authorize_only' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

// The home purchase can also sit on a required route, so the purchase step
// matches on its own role and not on the policy alone.
const isApprovedOneTime = (scenario) =>
  isCardPurchase(scenario) && scenario.role === 'purchase';

const isAuthorizeCapture = (scenario) =>
  scenario.paymentType === 'one_time' &&
  scenario.transactionMode === 'authorize_only' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

const isDispute = (scenario) => scenario.disputeScenario === true;

const isProcessorDecline = (scenario) =>
  scenario.expectedOutcome === 'processor_declined' && !scenario.unsupported;

// The device page carries the storefront wallets, PayPal Checkout and Pay Later.
const STOREFRONT_DEVICE_PATH = '/devices/iphone-16-pro';
const STOREFRONT_BASKET_PATH = '/cart';
const DISPUTES_PATH = '/demo/disputes';
const REPORTS_PATH = '/demo/reports?window=7d';

// The products the demo shows live, in the order the hub lists them. Frozen so
// the chips and the tests read one list.
const SHOWN_PRODUCTS = Object.freeze([
  'Hosted Fields',
  '3D Secure 2',
  'Apple Pay',
  'Google Pay',
  'PayPal Checkout',
  'Pay Later messaging',
  'Customer vault',
  'Multiple merchant accounts',
  'Sale',
  'Subscriptions',
  'Authorisation',
  'Capture',
  'Refund',
  'Void',
  'Transaction search',
  'Settlement batch summary',
  'Disputes API',
  'Webhooks',
]);

// The five stops on the "Start here" hub, in pitch order. The stops are the
// first thing the room sees, so each outcome names what the audience will see,
// not the feature list.
const STORY_STOPS = Object.freeze([
  Object.freeze({
    id: 'find-a-phone',
    title: 'A shopper finds a phone',
    outcome:
      "The store's phone pages show the price and PayPal's Pay Later message, if PayPal offers it.",
    destination: Object.freeze({
      kind: 'storefront',
      href: STOREFRONT_DEVICE_PATH,
      label: 'Open a phone in the storefront',
    }),
  }),
  Object.freeze({
    id: 'shopper-pays',
    title: 'The shopper pays',
    outcome:
      'Card with a bank check, or PayPal with Pay Later. A returning PayPal buyer sees their saved account.',
    destination: Object.freeze({
      kind: 'storefront',
      href: STOREFRONT_BASKET_PATH,
      label: 'Open the basket',
    }),
  }),
  Object.freeze({
    id: 'routed-and-proven',
    title: 'The payment is routed and proven',
    outcome:
      'Run the home-currency purchase, then read which merchant account it used, what Braintree answered and the proof.',
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a payment',
      prefer: Object.freeze([isApprovedOneTime]),
      fallback: 'runner',
    }),
    secondary: Object.freeze({
      kind: 'console',
      label: 'Try a bank decline',
      prefer: Object.freeze([isProcessorDecline]),
      optional: true,
    }),
  }),
  Object.freeze({
    id: 'operate-and-dispute',
    title: 'Operate and dispute',
    outcome:
      'Authorise now and capture later. Capture, refund and void are separate actions in Activity. Then dispute a settled sale.',
    destination: Object.freeze({
      kind: 'console',
      label: 'Authorise now, capture later',
      prefer: Object.freeze([isAuthorizeCapture]),
      fallback: 'runner',
    }),
    secondary: Object.freeze({
      kind: 'console',
      label: 'Run a chargeback dispute',
      prefer: Object.freeze([isDispute]),
      fallbackHref: DISPUTES_PATH,
      fallbackLabel: 'Open disputes',
    }),
  }),
  Object.freeze({
    id: 'the-numbers',
    title: 'The numbers',
    outcome:
      'One report covers every merchant account, grouped by account and currency.',
    destination: Object.freeze({
      kind: 'console',
      href: REPORTS_PATH,
      label: 'Open reports',
    }),
  }),
]);

// Braintree products this demo does not show live, and the honest status of
// each one. US-only methods (Venmo, ACH, Account Updater) are in the docs only.
// Trustly and Drop-in are not listed: UK availability is unverified, and
// Drop-in is deprecated by Braintree.
const ALSO_AVAILABLE = Object.freeze([
  Object.freeze({
    id: 'klarna-pay-now',
    name: 'Klarna Pay Now',
    availability: 'Unverified for this account',
    reason:
      'Not yet checked on this Sandbox account. Confirm it in the Braintree Control Panel before you say it is available.',
  }),
  Object.freeze({
    id: 'local-payment-methods',
    name: 'iDEAL, Bancontact and BLIK',
    availability: 'Euro account needed',
    reason:
      'The payer completes these in their own bank app, so the result arrives later by webhook. Live completion needs a euro merchant account, a public HTTPS receiver and a payer who approves the bank step.',
  }),
  Object.freeze({
    id: 'sepa-direct-debit',
    name: 'SEPA Direct Debit',
    availability: 'Limited pilot',
    reason:
      'SEPA Direct Debit is in limited pilot, so it is not enabled for general sandbox use in this demo.',
  }),
  Object.freeze({
    id: 'fastlane',
    name: 'Fastlane',
    availability: 'Needs provisioning',
    reason:
      'Fastlane must be provisioned for the merchant by Braintree before it can run, so it cannot be switched on from this demo.',
  }),
  Object.freeze({
    id: 'level-2-3-data',
    name: 'Level 2 and Level 3 data',
    availability: 'B2B corporate cards',
    reason:
      'Sending Level 2 and 3 data with qualifying B2B purchasing-card sales can lower card costs. Braintree support confirms eligibility. This demo does not send it.',
  }),
]);

module.exports = {
  ALSO_AVAILABLE,
  SHOWN_PRODUCTS,
  STOREFRONT_BASKET_PATH,
  STOREFRONT_DEVICE_PATH,
  STORY_STOPS,
};
