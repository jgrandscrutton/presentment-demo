/*
 * "How this payment ran": payload shape (agreed with the console runner, C1).
 *
 * The server attaches this object to the one-time payment response
 * (POST /api/demo/payments/one-time) as `narration`, on success, on a 422
 * and on every error response. The recurring first payment attaches it to
 * POST /api/demo/recurring/start only when that response is the merchant-run
 * first charge (transactionSource 'recurring_first').
 *
 *   narration: {
 *     steps: [
 *       { key: string, kind: 'done' | 'success' | 'error' | 'info', business: string, technical: string }
 *     ]
 *   }
 *
 * kind (drives the colour of the numbered circle):
 *   'done'    a step that happened and is neutral, for example details received (grey or neutral)
 *   'success' Braintree or the bank approved what was asked (green)
 *   'error'   a refusal, a block, or a result that differs from the plan (red)
 *   'info'    what happens next, or a status this screen does not describe (blue)
 *
 * business: plain outcome copy, sentence case, no raw IDs, codes or JSON.
 * technical: the Braintree API name (for example transaction.sale) and raw
 *   codes. Render it only in the Technical view, in muted monospace. It is
 *   always present, so the Business and Technical switch works without a re-run.
 *
 * A step appears only when it happened, so there is no fixed count. Steps come
 * from the returned result and route, never from the planned outcome. The
 * usual order is: details, token, bank check (only if one ran), routing,
 * Braintree's answer, what happens next. Stops before Braintree replace the
 * last two with a single error step.
 */

'use strict';

const { detectGatewayOutcome } = require('../lib/payments/one-time-observation');
const { liabilityState, outcomeLabel } = require('../public/scripts/console/labels');

const UNKNOWN_STATUS_COPY =
  'Braintree returned a status this screen does not describe yet. The record is in Activity.';

// Codes raised after Braintree answered, when the payment did not verify.
const POST_SALE_VERIFICATION_CODES = new Set([
  'ROUTE_VERIFICATION_FAILED',
  'PAYMENT_METHOD_VERIFICATION_FAILED',
  'THREE_D_SECURE_VERIFICATION_FAILED',
]);

// Codes raised before any transaction was requested, by the bank check.
const BANK_CHECK_BLOCK_CODES = new Set([
  'THREE_D_SECURE_REQUIRED',
  'THREE_D_SECURE_AUTHENTICATION_FAILED',
]);

// Codes raised before Braintree was asked for a transaction.
const PRE_BRAINTREE_NO_ROUTE = 'NO_ROUTE';

function step(key, kind, business, technical) {
  return { key, kind, business, technical };
}

function hasNonce(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function errorCodeOf(body) {
  return typeof body.error?.code === 'string' ? body.error.code : null;
}

function isPayPal(body) {
  return body.request?.paymentMethod === 'paypal';
}

// Whether Braintree approved the payment. Null when the response does not say.
function paymentApprovedOf(body) {
  if (typeof body.paymentApproved === 'boolean') return body.paymentApproved;
  if (typeof body.braintreeResult?.success === 'boolean') return body.braintreeResult.success;
  return null;
}

function transactionStatusOf(body) {
  return body.braintreeResult?.transaction?.status ?? body.transactionStatus ?? 'none';
}

// The planned and returned outcomes. Uses the server's own comparison when it
// sent one; otherwise (the recurring first charge) it reads the returned result.
function outcomeOf(body) {
  if (body.demoOutcome && typeof body.demoOutcome === 'object') return body.demoOutcome;
  if (!body.braintreeResult) return null;
  const actual = detectGatewayOutcome(body.braintreeResult);
  const expected = body.request?.expectedOutcome ?? null;
  return {
    expected,
    actual,
    matched: expected === null ? null : expected === actual,
  };
}

function bankCheckStep(verification, paymentApproved) {
  if (!verification || verification.applicable !== true) return null;
  const required = verification.required === true;
  const performed = verification.performed === true;
  const shifted = verification.liabilityShifted;
  const technical = verification.status
    ? `threeDSecureInfo status ${verification.status}, liabilityShifted ${shifted}`
    : 'threeDSecureInfo not returned';

  if (performed && shifted === true) {
    // Liability moves only on an approved payment; the shared rule decides.
    const state = liabilityState({ paymentApproved, liabilityShifted: shifted });
    if (state === 'moved') {
      return step('bank_check', 'success',
        'Bank check passed. Liability for fraud chargebacks moved to the bank.', technical);
    }
    if (state === 'not_approved') {
      return step('bank_check', 'success',
        'Bank check passed. The payment was not approved, so no liability moved.', technical);
    }
    return step('bank_check', 'info',
      'Bank check passed. The liability shift is not confirmed.', technical);
  }
  if (performed && required) {
    return step('bank_check', 'error', shifted === false
      ? 'Bank check did not move liability for fraud chargebacks to the bank. This account requires that.'
      : 'Braintree did not confirm that liability moved to the bank. This account requires that.', technical);
  }
  if (performed) {
    return step('bank_check', 'info', shifted === false
      ? 'Bank check finished. Liability for fraud chargebacks did not move to the bank.'
      : 'Bank check finished. Braintree did not say whether liability moved to the bank.', technical);
  }
  if (required) {
    return step('bank_check', 'error',
      'This account requires a bank check, and none was completed for this card.', technical);
  }
  return null;
}

function routingStep(body, route, answered) {
  // No route object in the body means there is nothing to narrate about routing.
  if (!route) return null;
  if (route.matched !== true) {
    return step('routing', 'error',
      'No merchant account is set up for this payment, so nothing was sent to Braintree.',
      route.technicalReason ? `route: ${route.technicalReason}` : 'no matching route');
  }
  // A matched route that Braintree never answered is covered by the stop step.
  if (!answered) return null;
  const accountId = route.account?.merchantAccountId ?? 'none';
  const label = route.account?.label;
  const verified = body.verification?.passed === true && body.currencyVerification?.passed !== false;
  if (verified && label) {
    return step('routing', 'done',
      `Braintree used the account the rule chose: ${label}.`,
      `merchantAccountId ${accountId}`);
  }
  return step('routing', 'error',
    'Braintree returned the payment on a different account or currency from the one the rule chose.',
    `expected merchantAccountId ${accountId}, returned ${body.verification?.actualMerchantAccountId ?? 'none'}`);
}

const KNOWN_OUTCOMES = new Set(['approved', 'processor_declined', 'gateway_rejected']);

function answerStep(body, outcome) {
  const code = errorCodeOf(body);
  const status = transactionStatusOf(body);
  const processorCode = body.braintreeResult?.transaction?.processorResponseCode;
  const rejection = body.braintreeResult?.transaction?.gatewayRejectionReason;
  const differs = outcome.matched === false || code === 'UNEXPECTED_DEMO_OUTCOME';

  // A status this screen cannot name is never described as success. When it
  // also differs from the plan, the mismatch line leads.
  if (!KNOWN_OUTCOMES.has(outcome.actual)) {
    return differs
      ? step('answer', 'error', `Different from the plan. ${UNKNOWN_STATUS_COPY}`, `transaction.sale · status ${status}`)
      : step('answer', 'info', UNKNOWN_STATUS_COPY, `transaction.sale · status ${status}`);
  }

  if (differs) {
    return step('answer', 'error',
      'Different from the plan. Braintree returned a result this test did not expect. Do not retry. Check it in Activity first.',
      `transaction.sale · expected ${outcome.expected}, returned ${outcome.actual}, status ${status}`);
  }
  if (POST_SALE_VERIFICATION_CODES.has(code)) {
    return step('answer', 'error',
      'Different from the plan. Braintree returned the payment, but it did not verify against the plan. Do not retry.',
      `transaction.sale · ${code} · status ${status}`);
  }

  const asPlanned = outcome.matched === true ? ', as this test planned' : '';
  if (outcome.actual === 'approved') {
    const authorised = body.request?.transactionMode === 'authorize_only';
    return step('answer', 'success',
      authorised ? 'Authorised, not yet captured.' : 'Approved.',
      `transaction.sale · status ${status}`);
  }
  if (outcome.actual === 'processor_declined') {
    const declined = outcomeLabel(outcome.actual, body.request?.paymentMethod);
    return step('answer', 'error', `${declined}${asPlanned}.`,
      `transaction.sale · status ${status} · processorResponseCode ${processorCode ?? 'none'}`);
  }
  if (outcome.actual === 'gateway_rejected') {
    return step('answer', 'error', `${outcomeLabel(outcome.actual, body.request?.paymentMethod)}${asPlanned}.`,
      `transaction.sale · status ${status} · gatewayRejectionReason ${rejection ?? 'none'}`);
  }
  return step('answer', 'info', UNKNOWN_STATUS_COPY, `transaction.sale · status ${status}`);
}

function stopStep(body) {
  return step('stopped', 'error',
    body.error?.message || 'The payment stopped before Braintree was asked.',
    `error code ${errorCodeOf(body) ?? 'none'}`);
}

function nextStep(body, outcome, code) {
  const status = transactionStatusOf(body);
  if (code === PRE_BRAINTREE_NO_ROUTE) {
    return step('next', 'info',
      'No money moved. Check Readiness to see which merchant accounts are set up.',
      'no routing rule matched');
  }
  if (code === 'BRAINTREE_REQUEST_FAILED' || (code === 'BRAINTREE_RECURRING_FAILED' && !outcome)) {
    return step('next', 'info',
      'This screen cannot tell whether Braintree took the payment. Check the Sandbox Control Panel before you retry.',
      'no usable transaction.sale result');
  }
  if (BANK_CHECK_BLOCK_CODES.has(code)) {
    return step('next', 'info',
      'No money moved. Nothing was sent to Braintree. Complete the bank check and try again.',
      'no transaction.sale request was made');
  }
  if (POST_SALE_VERIFICATION_CODES.has(code) || outcome?.matched === false || code === 'UNEXPECTED_DEMO_OUTCOME') {
    return step('next', 'info', 'Do not retry. Check the payment in Activity first.',
      `status ${status}`);
  }
  if (!outcome && code) {
    return step('next', 'info',
      'No money moved. Nothing was sent to Braintree. Correct the item above, then try again.',
      `error code ${code}`);
  }
  if (!outcome) {
    return step('next', 'info', 'Check the payment in Activity before you try again.', 'no result recorded');
  }
  if (outcome.actual === 'approved') {
    const authorised = body.request?.transactionMode === 'authorize_only';
    return authorised
      ? step('next', 'info', 'Capture it in Activity when you are ready. Until then it is only an authorisation.',
        'transaction.sale · submitForSettlement false')
      : step('next', 'info', 'It is submitted for settlement. Braintree settles it later, and Activity shows it.',
        'transaction.sale · submitForSettlement true');
  }
  if (outcome.actual === 'processor_declined') {
    return step('next', 'info', 'No money moved. The decline is recorded in Activity.',
      `status ${status}`);
  }
  if (outcome.actual === 'gateway_rejected') {
    return step('next', 'info', 'No money moved. The rejection is recorded in Activity.',
      `status ${status}`);
  }
  return step('next', 'info', 'Check the payment in Activity before you try again.',
    `status ${status}`);
}

/**
 * Builds the narration for one payment run from the response body that is
 * sent to the browser (success, 422 or error). `nonceSent` is true when the
 * request carried a payment method nonce. `endpoint` labels the request in
 * the technical line. Pure: no I/O.
 */
function buildPaymentNarration({ body, nonceSent = false, endpoint = 'payments/one-time' } = {}) {
  const source = body && typeof body === 'object' ? body : {};
  const code = errorCodeOf(source);
  const route = source.route && typeof source.route === 'object' ? source.route : null;
  const outcome = outcomeOf(source);
  const steps = [
    step('details', 'done', 'Payment details received.', `POST ${endpoint}`),
  ];

  if (nonceSent) {
    steps.push(isPayPal(source)
      ? step('one_time_token', 'done', 'PayPal approval turned into a one-time token.', 'paypalCheckout.tokenizePayment')
      : step('one_time_token', 'done', 'Card details turned into a one-time token. Our server never sees the card number.', 'hostedFields.tokenize'));
  }

  const bank = bankCheckStep(source.threeDSecureVerification, paymentApprovedOf(source));
  if (bank) steps.push(bank);

  const routing = routingStep(source, route, Boolean(outcome));
  if (routing) steps.push(routing);

  if (outcome) {
    steps.push(answerStep(source, outcome));
  } else if (code && code !== PRE_BRAINTREE_NO_ROUTE && !BANK_CHECK_BLOCK_CODES.has(code) && route?.matched === true) {
    steps.push(stopStep(source));
  } else if (!code) {
    steps.push(step('answer', 'info', UNKNOWN_STATUS_COPY, 'no result recorded'));
  }

  steps.push(nextStep(source, outcome, code));
  return { steps };
}

module.exports = {
  buildPaymentNarration,
  hasNonce,
};
