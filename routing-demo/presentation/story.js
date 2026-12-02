'use strict';

const { PAYMENT_METHOD_PAYPAL } = require('../lib/payment-methods');

/**
 * The sales story for the "Start here" hub. Two shapes live here:
 *
 * - STORY_STOPS: the five stops on the first screen, in the order the
 *   presenter walks them (about ten minutes).
 * - STORY_STEPS: the full walkthrough, eight numbered steps, then one close
 *   line on Reports. It sits under a collapsed disclosure on the hub.
 *
 * Each step has a title, one plain-English value sentence, one muted line that
 * says where the step ends and which products it shows, and one primary link
 * (at most one secondary). Console steps name the scenario presets they prefer,
 * in order; the hub resolves the first preset that exists in the discovered
 * catalog at request time. A step with `fallback: 'none'` shows its
 * `unavailable` note instead of a link when no preset matches. Preset IDs are
 * never hard-coded here.
 *
 * Keep copy in plain English and do not write currency codes as literals.
 */

// Predicates over the scenario list produced by lib/demo/scenarios.js, plus
// threeDSecurePolicy, which the demo router adds from the route each preset
// resolves to. Each one reads only fields the catalogue sets, and treats a
// missing field as "not this kind of preset", so a rename degrades to a
// missing link rather than a wrong one.
const isCardPurchase = (scenario) =>
  scenario.paymentType === 'one_time' &&
  (scenario.paymentMethod === undefined || scenario.paymentMethod === 'card') &&
  scenario.expectedOutcome === 'approved' &&
  scenario.transactionMode !== 'authorize_only' &&
  !scenario.unsupported &&
  !scenario.disputeScenario &&
  !scenario.fraudScenario;

// The home purchase can also sit on a required route, so the bank-check step
// matches on its own role and not on the policy alone.
const isApprovedOneTime = (scenario) =>
  isCardPurchase(scenario) && scenario.role === 'purchase';

const isRequiredThreeDSecure = (scenario) =>
  isCardPurchase(scenario) && scenario.role === 'sca' && scenario.threeDSecurePolicy === 'required';

const isPayPal = (scenario) =>
  scenario.paymentType === 'one_time' &&
  scenario.paymentMethod === PAYMENT_METHOD_PAYPAL &&
  scenario.expectedOutcome === 'approved' &&
  !scenario.unsupported;

const isMerchantRecurring = (scenario) =>
  scenario.paymentType === 'recurring' &&
  scenario.recurringModel !== 'braintree_subscription' &&
  scenario.expectedOutcome === 'approved' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

const isApprovedRecurring = (scenario) => isMerchantRecurring(scenario);

const isRecurringOnOtherAccount = (scenario) =>
  isMerchantRecurring(scenario) && scenario.usesDifferentAccount === true;

const isSubscription = (scenario) =>
  scenario.paymentType === 'recurring' &&
  scenario.recurringModel === 'braintree_subscription';

const isAuthorizeCapture = (scenario) =>
  scenario.paymentType === 'one_time' &&
  scenario.transactionMode === 'authorize_only' &&
  !scenario.unsupported &&
  !scenario.disputeScenario;

const isDispute = (scenario) => scenario.disputeScenario === true;

const isProcessorDecline = (scenario) =>
  scenario.expectedOutcome === 'processor_declined' && !scenario.unsupported;

// Fraud rejection presets also carry expectedOutcome 'gateway_rejected', so
// they are excluded here: this predicate is the plain Braintree rejection.
const isGatewayRejection = (scenario) =>
  scenario.expectedOutcome === 'gateway_rejected' &&
  !scenario.unsupported &&
  !scenario.fraudScenario;

const isUnsupportedRoute = (scenario) => scenario.unsupported === true;

// The device page carries the storefront wallets, PayPal Checkout and Pay Later.
const STOREFRONT_DEVICE_PATH = '/devices/iphone-16-pro';
const STOREFRONT_BASKET_PATH = '/cart';
const ACTIVITY_PATH = '/demo/log';
const DISPUTES_PATH = '/demo/disputes';
const REPORTS_PATH = '/demo/reports?window=7d';

const STORY_STEPS = Object.freeze([
  Object.freeze({
    id: 'shopper-checkout',
    title: 'Shopper checkout in the storefront',
    value:
      "Shoppers pay on the store's own checkout. Card fields, PayPal and Pay Later messages appear on the product and checkout pages. Apple Pay appears in Safari on Apple devices when the store runs on a secure (HTTPS) address.",
    endsOn: 'the storefront checkout, before Place order',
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
      "Every payment run from this console is routed by rule to a merchant account. Storefront checkout uses the store's own account and is not routed by these rules.",
    endsOn: "Activity, on the payment's row",
    products: Object.freeze(['Multiple merchant accounts', 'Sale']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a payment',
      prefer: Object.freeze([isApprovedOneTime]),
      fallback: 'runner',
    }),
  }),
  Object.freeze({
    id: 'strong-customer-authentication',
    title: 'Bank check on routes that require it',
    value:
      'Each route sets whether a bank check is required or optional. The proof shows whether liability for fraud chargebacks moved to the bank, and only when Braintree says it did.',
    endsOn: "Activity, on the payment's row",
    products: Object.freeze(['3D Secure 2', 'Hosted Fields']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a payment with a bank check',
      // No fallback to the one-time preset: it would promise a check it does not run.
      prefer: Object.freeze([isRequiredThreeDSecure]),
      fallback: 'none',
      unavailable: 'No bank check route in this Sandbox.',
    }),
  }),
  Object.freeze({
    id: 'paypal-through-braintree',
    title: 'PayPal and Pay Later in the same console',
    value:
      'The buyer approves in a PayPal Sandbox window, with Pay Later beside PayPal. The result is routed like a card payment.',
    endsOn: "Activity, on the payment's row",
    products: Object.freeze(['PayPal Checkout', 'Pay Later messaging']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a PayPal payment',
      prefer: Object.freeze([isPayPal]),
      fallback: 'none',
      unavailable: 'No PayPal route in this Sandbox.',
    }),
  }),
  Object.freeze({
    id: 'recurring-revenue',
    title: 'Recurring revenue',
    value:
      'The customer agrees once. The business then charges the saved card again on its own schedule, without the customer present.',
    // Used instead of `value` when a discovered preset charges a saved card on a different account.
    crossAccount: Object.freeze({
      when: isRecurringOnOtherAccount,
      value:
        'The customer agrees once. The business then charges the saved card again on its own schedule, through a different merchant account.',
    }),
    endsOn: 'Run a payment, on the recurring actions',
    products: Object.freeze(['Customer vault', 'Subscriptions']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Set up recurring billing',
      prefer: Object.freeze([isRecurringOnOtherAccount, isApprovedRecurring]),
      fallback: 'runner',
    }),
    // Optional: shown only when a Braintree Subscription preset was discovered.
    secondary: Object.freeze({
      kind: 'console',
      label: 'Start a Braintree subscription',
      prefer: Object.freeze([isSubscription]),
      optional: true,
    }),
  }),
  Object.freeze({
    id: 'payment-operations',
    title: 'Payment operations',
    value:
      'A payment can be authorised now and captured later. Capture, void and refund are separate actions, and the activity log records each one.',
    endsOn: 'Activity, ready to capture',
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
      label: 'Authorise now, capture later',
      prefer: Object.freeze([isAuthorizeCapture]),
      fallback: 'runner',
    }),
    secondary: Object.freeze({
      kind: 'console',
      href: ACTIVITY_PATH,
      label: 'Open the activity log',
    }),
  }),
  Object.freeze({
    id: 'disputes-and-webhooks',
    title: 'Chargeback disputes',
    value:
      'A settled sale can be disputed in the Sandbox. Only sales made in this console can be linked to a case, and accept or evidence actions appear only on a linked case.',
    endsOn: 'Disputes',
    products: Object.freeze(['Disputes API', 'Webhooks']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Run a chargeback dispute',
      prefer: Object.freeze([isDispute]),
      fallback: 'none',
      unavailable: 'No dispute test route in this Sandbox.',
    }),
    secondary: Object.freeze({
      kind: 'console',
      href: DISPUTES_PATH,
      label: 'Open disputes',
    }),
  }),
  Object.freeze({
    id: 'safe-failure-handling',
    title: 'Safe failure handling',
    value:
      'A bank decline and a Braintree rejection each stop with a plain reason, and nothing is approved. The runner also stops an unsupported currency before anything is sent.',
    endsOn: 'the result in Run a payment',
    products: Object.freeze(['Sale']),
    destination: Object.freeze({
      kind: 'console',
      label: 'Try a declined payment',
      prefer: Object.freeze([isProcessorDecline, isGatewayRejection, isUnsupportedRoute]),
      fallback: 'runner',
    }),
  }),
]);

// The five stops on the "Start here" hub, in pitch order. Each stop has a
// title, one plain outcome line and one primary destination, plus at most one
// quiet secondary link. Destinations resolve the same way as the walkthrough
// steps: console presets come from the discovered catalogue at request time,
// and no preset ID is written here. The stops are the first thing the room
// sees, so each outcome names what the audience will see, not the feature list.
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
      "Card with a bank check, PayPal with Pay Later, and PayPal's returning customer view when a buyer has one saved. Open What's happening to follow each step.",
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


// The close line after the eighth step. It is not a numbered step. It sits
// inside the walkthrough; the fifth stop on the hub links to the same screen.
const STORY_CLOSE = Object.freeze({
  title: 'Close on Reports',
  value:
    'One report covers every merchant account, grouped by account and currency. Payments from this console appear after a short search delay. Storefront sales appear here too, but not in Activity or Disputes.',
  link: Object.freeze({
    kind: 'console',
    href: REPORTS_PATH,
    label: 'Open reports',
  }),
});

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
  STOREFRONT_BASKET_PATH,
  STOREFRONT_DEVICE_PATH,
  STORY_CLOSE,
  STORY_STEPS,
  STORY_STOPS,
};
