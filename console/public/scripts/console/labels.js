/*
 * Shared wording for the Merchant & Co. demo: every status, outcome, method,
 * 3D Secure and liability label lives here, once. The server (Node) and the
 * browser (window.MerchantLabels) read the same objects, so a word never has
 * two spellings.
 *
 * A classic script that is also CommonJS. It does no DOM work when it loads.
 * Under Node it sets module.exports and no global. In a browser, and in a
 * node:vm context with no `module`, it sets window.MerchantLabels instead.
 * Every exported object is frozen.
 */

(function () {
  'use strict';

  const paymentMethodPayPal = 'paypal';
  const UNKNOWN_OUTCOME_LABEL = 'A different result';
  const UNKNOWN_THREE_D_SECURE_LABEL = 'Bank check result recorded';

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function sentenceCase(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // Every persisted status the console or its reports can show. Anything not
  // listed here falls back to a sentence-cased version of the raw value.
  const STATUS_LABELS = Object.freeze({
    authorized: 'Awaiting capture',
    authorization_expired: 'Authorisation expired',
    submitted_for_settlement: 'Submitted for settlement',
    submitted_for_partial_settlement: 'Submitted for partial settlement',
    settling: 'Settling',
    settlement_pending: 'Settlement pending',
    settlement_declined: 'Settlement declined',
    settled: 'Settled',
    partially_settled: 'Partly settled',
    voided: 'Voided',
    refunded: 'Refunded',
    partially_refunded: 'Partly refunded',
    processor_declined: 'Declined by the bank',
    gateway_rejected: 'Rejected by Braintree',
    unrecognized: 'Not recognised',
    failed: 'Failed',
    succeeded: 'Succeeded',
    matched: 'Route matched',
    active: 'Active',
    canceled: 'Cancelled',
    cancelled: 'Cancelled',
    expired: 'Expired',
    past_due: 'Past due',
    pending: 'Pending',
    open: 'Open',
    won: 'Won',
    lost: 'Lost',
    accepted: 'Accepted',
    disputed: 'Disputed',
    under_review: 'Under review',
    dispute_opened: 'Dispute opened',
    dispute_won: 'Dispute won',
    dispute_lost: 'Dispute lost',
    verified: 'Verified',
    recorded: 'Recorded',
  });

  // Blank input gives null, so each caller decides its own fallback.
  function statusLabel(value) {
    if (typeof value !== 'string' || value.trim() === '') return null;
    const key = value.trim().toLowerCase();
    if (hasOwn(STATUS_LABELS, key)) return STATUS_LABELS[key];
    const words = key.replace(/[_\s-]+/g, ' ');
    return sentenceCase(words);
  }

  // Braintree's 3D Secure statuses, in plain words. Raw values are never shown.
  const THREE_D_SECURE_STATUS_LABELS = Object.freeze({
    authenticate_successful: 'Authenticated',
    authenticate_attempt_successful: 'Authentication attempted',
    authenticate_frictionless_failed: 'Bank check failed without a challenge',
    authenticate_rejected: 'Authentication rejected',
    authenticate_error: 'Authentication error',
    authentication_unavailable: 'Authentication unavailable',
    lookup_enrolled: 'Challenge required',
    lookup_not_enrolled: 'Card not enrolled',
    lookup_bypassed: 'Bank check skipped',
    lookup_error: 'Bank check error',
  });

  const THREE_D_SECURE_PASSED = Object.freeze(new Set([
    'authenticate_successful',
    'authenticate_attempt_successful',
  ]));
  const THREE_D_SECURE_FAILED = Object.freeze(new Set([
    'authenticate_frictionless_failed',
    'authenticate_rejected',
    'authenticate_error',
    'lookup_error',
  ]));

  function normalisedThreeDSecureStatus(status) {
    if (typeof status !== 'string' || status.trim() === '') return null;
    return status.trim().toLowerCase();
  }

  // Blank input gives null. Unknown Braintree statuses never reach the business view as raw codes.
  function threeDSecureStatusLabel(status) {
    const key = normalisedThreeDSecureStatus(status);
    if (key === null) return null;
    return hasOwn(THREE_D_SECURE_STATUS_LABELS, key)
      ? THREE_D_SECURE_STATUS_LABELS[key]
      : UNKNOWN_THREE_D_SECURE_LABEL;
  }

  function threeDSecureStatusTone(status) {
    const key = normalisedThreeDSecureStatus(status);
    if (key !== null && THREE_D_SECURE_PASSED.has(key)) return 'passed';
    if (key !== null && THREE_D_SECURE_FAILED.has(key)) return 'failed';
    return 'neutral';
  }

  // The outcome words. PayPal words its declines its own way.
  const OUTCOME_LABELS = Object.freeze({
    approved: 'Approved',
    processor_declined: 'Declined by the bank',
    gateway_rejected: 'Rejected by Braintree',
  });
  const PAYPAL_OUTCOME_LABELS = Object.freeze({
    processor_declined: 'Declined by PayPal',
    gateway_rejected: 'Rejected by Braintree',
  });

  function outcomeLabel(outcome, paymentMethod) {
    if (paymentMethod === paymentMethodPayPal && hasOwn(PAYPAL_OUTCOME_LABELS, outcome)) {
      return PAYPAL_OUTCOME_LABELS[outcome];
    }
    return hasOwn(OUTCOME_LABELS, outcome) ? OUTCOME_LABELS[outcome] : UNKNOWN_OUTCOME_LABEL;
  }

  const PAYMENT_TYPE_LABELS = Object.freeze({
    one_time: 'One-time',
    recurring: 'Recurring',
  });

  // The fuller wording the routing rules page uses; the short one above is used by the runner and the readiness page.
  const PAYMENT_TYPE_LONG_LABELS = Object.freeze({
    one_time: 'One-time payments',
    recurring: 'Recurring billing',
  });

  const TRANSACTION_MODE_LABELS = Object.freeze({
    submit_for_settlement: 'Charge now',
    authorize_only: 'Authorise now, capture later',
  });

  const RECURRING_MODEL_LABELS = Object.freeze({
    merchant_managed: 'You run the billing schedule',
    braintree_subscription: 'Braintree runs the billing schedule',
  });

  const PAYMENT_METHOD_LABELS = Object.freeze({
    card: 'Card',
    [paymentMethodPayPal]: 'PayPal',
    venmo: 'Venmo',
    apple_pay: 'Apple Pay',
    google_pay: 'Google Pay',
    local_payment: 'Local payment method',
  });

  // What a recurring record's charge was: the runner's proof line.
  const TRANSACTION_SOURCE_LABELS = Object.freeze({
    recurring_first: 'First payment of a recurring series, with the customer present',
    recurring: 'Repeat recurring charge, without the customer present',
    one_time_from_vault: 'One-off charge using the saved card',
  });

  // Braintree Authentication Insight regulationEnvironment values, said as Braintree's
  // own result. They inform only: the account's setting decides whether the bank check runs.
  const REGULATION_LABELS = Object.freeze({
    psd2: 'Authentication Insight: Braintree expects strong customer authentication rules to apply to this card payment.',
    unregulated: 'Authentication Insight: Braintree does not expect strong customer authentication rules to apply to this card payment.',
    unavailable: 'Authentication Insight: Braintree could not tell whether strong customer authentication rules apply to this card payment.',
  });
  const REGULATION_NOT_REPORTED =
    'Authentication Insight: Braintree did not report whether strong customer authentication rules apply to this card payment.';

  // Liability for fraud chargebacks. It moves to the bank only when the payment
  // was approved AND Braintree says the bank check shifted it.
  //
  //   not_applicable  the payment method has no bank check (for example PayPal)
  //   not_approved    the payment was not approved, so no liability moved
  //   moved           approved, and liability moved to the bank
  //   unconfirmed     Braintree says it moved, but the approval is not known
  //   stayed          Braintree says it did not move
  //   not_returned    Braintree did not say
  function liabilityState({ applicable = true, paymentApproved, liabilityShifted } = {}) {
    if (applicable === false) return 'not_applicable';
    if (paymentApproved === false) return 'not_approved';
    if (liabilityShifted === true) {
      return paymentApproved === true ? 'moved' : 'unconfirmed';
    }
    if (liabilityShifted === false) return 'stayed';
    return 'not_returned';
  }

  const LIABILITY_LABELS = Object.freeze({
    moved: 'Fraud chargeback liability moved to the bank',
    stayed: 'Fraud chargeback liability stayed with Merchant & Co.',
    not_approved: 'Fraud chargeback liability did not move, because the payment was not approved',
    unconfirmed: 'Not confirmed whether fraud chargeback liability moved to the bank',
    not_returned: 'Bank result not returned',
    not_applicable: 'Not applicable',
  });

  const LIABILITY_SHORT_LABELS = Object.freeze({
    moved: 'Yes',
    stayed: 'No',
    not_approved: 'Not applicable',
    unconfirmed: 'Not confirmed',
    not_returned: 'Not returned yet',
    not_applicable: 'Not applicable',
  });

  const api = Object.freeze({
    STATUS_LABELS,
    statusLabel,
    sentenceCase,
    THREE_D_SECURE_STATUS_LABELS,
    UNKNOWN_THREE_D_SECURE_LABEL,
    threeDSecureStatusLabel,
    threeDSecureStatusTone,
    OUTCOME_LABELS,
    PAYPAL_OUTCOME_LABELS,
    UNKNOWN_OUTCOME_LABEL,
    outcomeLabel,
    PAYMENT_TYPE_LABELS,
    PAYMENT_TYPE_LONG_LABELS,
    TRANSACTION_MODE_LABELS,
    RECURRING_MODEL_LABELS,
    PAYMENT_METHOD_LABELS,
    TRANSACTION_SOURCE_LABELS,
    REGULATION_LABELS,
    REGULATION_NOT_REPORTED,
    liabilityState,
    LIABILITY_LABELS,
    LIABILITY_SHORT_LABELS,
  });

  if (typeof module !== 'undefined') {
    module.exports = api;
  } else if (typeof window !== 'undefined') {
    window.MerchantLabels = api;
  }
})();
