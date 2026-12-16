'use strict';

/**
 * Braintree products this demo does not show live. The Run a payment page lists
 * them under "Also available" in the presenter notes panel. The storefront carries the
 * shopper journey; this list records the honest status of each product that sits
 * outside it.
 *
 * Keep copy in plain English and do not write currency codes as literals.
 */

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
    name: 'iDEAL and Bancontact',
    availability: 'Euro account needed',
    reason:
      'The storefront offers these on Pay by bank for one-off orders, and only when the Sandbox has an active euro account. This console does not run them. The payer approves in their bank app, and the result can arrive later by webhook.',
  }),
  Object.freeze({
    id: 'blik',
    name: 'BLIK',
    availability: 'Polish zloty account needed',
    reason:
      'BLIK takes Polish zloty, not euros, so it is not on the euro Pay by bank list and the storefront does not offer it. This console does not run it. The payer approves in their bank app, and the result can arrive later by webhook.',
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
};
