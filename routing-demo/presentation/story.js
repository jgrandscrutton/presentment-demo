'use strict';

/**
 * The sales story for the "Start here" hub, in pitch order.
 *
 * Each beat has a title, one plain-English value sentence, the Braintree
 * products it shows, and exactly one primary link. Console beats name the
 * scenario presets they prefer, in order; the hub resolves the first preset
 * that exists in the discovered catalog at request time, and otherwise links
 * to the runner without a preset. Preset IDs are never hard-coded here.
 *
 * To add a beat or a coverage entry, append to the arrays below. Keep copy
 * in plain English and do not write currency codes as quoted literals.
 */

// Predicates over the scenario list produced by lib/demo/scenarios.js
// (plus threeDSecurePolicy, which the demo router adds from the route).
const isApprovedOneTime = (scenario) =>
  scenario.paymentType === 'one_time' &&
  scenario.expectedOutcome === 'approved' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

const isApprovedRecurring = (scenario) =>
  scenario.paymentType === 'recurring' &&
  scenario.expectedOutcome === 'approved' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

const isRequiredThreeDSecure = (scenario) =>
  isApprovedOneTime(scenario) && scenario.threeDSecurePolicy === 'required';

const isProcessorDecline = (scenario) =>
  scenario.expectedOutcome === 'processor_declined' && !scenario.unsupported;

const isGatewayRejection = (scenario) =>
  scenario.expectedOutcome === 'gateway_rejected' && !scenario.unsupported;

const isUnsupportedRoute = (scenario) => scenario.unsupported === true;

const isRecurringOnOtherAccount = (scenario) =>
  isApprovedRecurring(scenario) && scenario.usesDifferentAccount === true;

// The device page carries the storefront wallets, PayPal Checkout and Pay Later.
const STOREFRONT_DEVICE_PATH = '/devices/iphone-16-pro';

const STORY_BEATS = Object.freeze([
  Object.freeze({
    id: 'shopper-checkout',
    title: 'Shopper checkout in the storefront',
    value:
      'A shopper pays by card, Apple Pay, Google Pay or PayPal on one page, and card payments are checked for authentication before money moves.',
    products: Object.freeze([
      'Hosted Fields',
      '3D Secure 2',
      'Apple Pay',
      'Google Pay',
      'PayPal Checkout',
      'Pay Later messaging',
      'Customer vault',
    ]),
    destination: Object.freeze({
      kind: 'storefront',
      href: STOREFRONT_DEVICE_PATH,
      label: 'Open a device in the storefront',
      note: 'Add a device to the basket, then choose Checkout for the card form. Apple Pay needs an HTTPS address registered in the Braintree Sandbox Control Panel and an Apple device signed in to a Sandbox tester account. On plain http://localhost it does not appear.',
    }),
  }),
  Object.freeze({
    id: 'smart-routing',
    title: 'Routing across merchant accounts',
    value:
      'Every payment goes to the right merchant account for its currency and payment type. The server decides, not the browser, and it checks the account Braintree returns.',
    products: Object.freeze([
      'Multiple merchant accounts',
      'Sale',
    ]),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a payment',
      prefer: Object.freeze([isApprovedOneTime]),
    }),
  }),
  Object.freeze({
    id: 'strong-customer-authentication',
    title: 'Strong Customer Authentication with 3D Secure 2',
    value:
      'Each route sets whether card authentication is required or optional. The route preview shows the policy, and whether liability for fraud chargebacks moved to the bank.',
    products: Object.freeze([
      '3D Secure 2',
      'Hosted Fields',
    ]),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a payment with a bank check',
      prefer: Object.freeze([isRequiredThreeDSecure, isApprovedOneTime]),
    }),
  }),
  Object.freeze({
    id: 'paypal-through-braintree',
    title: 'PayPal through Braintree',
    value:
      'PayPal Checkout runs through Braintree, so PayPal payments sit in the same account, reporting and refund process as card payments.',
    products: Object.freeze([
      'PayPal Checkout',
      'Pay Later messaging',
    ]),
    destination: Object.freeze({
      kind: 'storefront',
      href: STOREFRONT_DEVICE_PATH,
      label: 'Open PayPal in the storefront',
      note: 'PayPal Checkout buttons and Pay Later messages sit under the price on the device page.',
    }),
  }),
  Object.freeze({
    id: 'recurring-revenue',
    title: 'Recurring revenue',
    value:
      'Billing you run from this server, Braintree Subscriptions, and saved cards, all from one customer record.',
    // Used instead of `value` when a discovered preset charges a saved card on a different account.
    crossAccount: Object.freeze({
      when: isRecurringOnOtherAccount,
      value:
        'Billing you run from this server, Braintree Subscriptions, and one saved card reused on another merchant account, all from one customer record.',
    }),
    products: Object.freeze([
      'Customer vault',
      'Subscriptions',
    ]),
    destination: Object.freeze({
      kind: 'console',
      label: 'Set up recurring billing',
      prefer: Object.freeze([isRecurringOnOtherAccount, isApprovedRecurring]),
    }),
  }),
  Object.freeze({
    id: 'payment-operations',
    title: 'Payment operations',
    value:
      'Authorise, capture, refund and void from one activity log, with each step recorded and the Braintree status checked live. In the Sandbox only, the log can also settle a sale on demand. A read-only report shows payments across every merchant account.',
    products: Object.freeze([
      'Authorisation',
      'Capture',
      'Refund',
      'Void',
      'Transaction search',
      'Settlement batch summary',
    ]),
    destination: Object.freeze({
      kind: 'console',
      href: '/demo/log',
      label: 'Open the activity log',
    }),
  }),
  Object.freeze({
    id: 'disputes-and-webhooks',
    title: 'Disputes and webhooks',
    value:
      'Disputes arrive as signed Braintree notifications, or you can ask Braintree for them directly. Each one is linked to a sale made in this demo before any action is offered.',
    products: Object.freeze([
      'Disputes API',
      'Webhooks',
    ]),
    destination: Object.freeze({
      kind: 'console',
      href: '/demo/disputes',
      label: 'Open disputes',
    }),
  }),
  Object.freeze({
    id: 'safe-failure-handling',
    title: 'Safe failure handling',
    value:
      'Declines, gateway rejections and unsupported currencies each stop cleanly with a plain reason, so the customer and the merchant know what happened.',
    products: Object.freeze([
      'Sale',
    ]),
    destination: Object.freeze({
      kind: 'console',
      label: 'Try a declined payment',
      prefer: Object.freeze([isProcessorDecline, isGatewayRejection, isUnsupportedRoute]),
    }),
  }),
  Object.freeze({
    id: 'billing-models',
    title: 'Billing models in the storefront',
    value:
      'Subscriptions, recurring billing, instalments, hybrid plans and unscheduled payments, shown as the customer would see them.',
    products: Object.freeze([
      'Subscriptions',
      'Customer vault',
    ]),
    destination: Object.freeze({
      kind: 'storefront',
      href: '/basic?type=subscription',
      label: 'Open billing models',
      note: 'Other billing models are one click away on the same page.',
    }),
  }),
]);

// Braintree products this demo does not show live, and the honest reason.
const ALSO_AVAILABLE = Object.freeze([
  Object.freeze({
    id: 'venmo',
    name: 'Venmo',
    availability: 'US merchants · USD only',
    reason:
      'Venmo is offered only to US merchants paying in USD, so it cannot be shown on the UK merchant accounts used here.',
  }),
  Object.freeze({
    id: 'ach-direct-debit',
    name: 'ACH Direct Debit',
    availability: 'US merchants',
    reason:
      'ACH is a US bank-debit method and needs a US merchant account and bank onboarding.',
  }),
  Object.freeze({
    id: 'local-payment-methods',
    name: 'iDEAL, Bancontact and BLIK',
    availability: 'EU local payment methods',
    reason:
      'The payer completes these in their own bank app, so the result arrives later by webhook. Live completion needs a public HTTPS receiver and a payer who approves the bank step.',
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
    id: 'account-updater',
    name: 'Account Updater',
    availability: 'US-centric',
    reason:
      'Account Updater keeps stored cards current with US card networks, so its value is limited for this UK-focused demo.',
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
  STORY_BEATS,
};
