'use strict';

/**
 * Activity row wording for the console's Activity page: the labels, tones and 3-D
 * Secure and account-check copy that routes/activity.js turns each persisted
 * event into. Pure functions of the event records and the catalogue, so the page
 * and its tests read the same words.
 */

const { buildDemoScenarios } = require('../lib/demo/scenarios');
const { formatCurrencyAmount } = require('../lib/money/currency');
const {
  PAYMENT_METHOD_LABELS,
  normalizePaymentMethod,
  paymentMethodFromInstrumentType,
} = require('../lib/payment-methods');
const merchantLabels = require('../public/scripts/console/labels');

// Row titles for follow-up actions, so a presenter can see what each row did.
// The original payment's preset name stays on the row as context.
const ACTION_ROW_TITLES = Object.freeze({
  capture: 'Capture',
  void: 'Void',
  settle: 'Settled in Sandbox',
  refund: 'Refund',
});
const REFUND_STATUSES = new Set([
  'submitted_for_settlement',
  'settling',
  'settlement_pending',
  'settled',
]);

const CATEGORY_BY_TYPE = new Map([
  ['transaction', 'Payments'],
  ['transaction_action', 'Payments'],
  ['three_d_secure', 'Payments'],
  ['subscription', 'Lifecycle'],
  ['subscription_action', 'Lifecycle'],
  ['vault', 'Lifecycle'],
  ['dispute_action', 'Disputes'],
  ['dispute_search', 'Disputes'],
  ['webhook', 'Webhooks'],
  ['route_resolution', 'Routing'],
]);

function uniqueStrings(values) {
  return [...new Set(values.filter(
    (value) => typeof value === 'string' && value.trim() !== ''
  ).map((value) => value.trim()))].sort((left, right) => left.localeCompare(right));
}

function safeCatalogState(service) {
  try {
    return service.getState();
  } catch {
    return {
      status: 'failed',
      gatewayMerchantId: null,
      accounts: [],
    };
  }
}

function currentAccounts(service, state) {
  if (state.status !== 'ok') return [];
  try {
    return service.getPublicMerchantAccounts();
  } catch {
    try {
      return service.getMerchantAccounts();
    } catch {
      return Array.isArray(state.accounts) ? structuredClone(state.accounts) : [];
    }
  }
}

// Preset titles come from the same builder the runner uses, so a scenario ID
// in the log reads as the title the presenter chose on the payments page.
function presetTitlesFor(service, state) {
  const titles = new Map();
  if (state.status !== 'ok') return titles;
  try {
    const catalog = service.getPublicMerchantAccounts();
    for (const scenario of buildDemoScenarios(catalog, { plans: state.plans })) {
      if (scenario?.id && scenario.title) titles.set(scenario.id, scenario.title);
    }
  } catch {
    // Without a discovered catalog the log falls back to plain labels.
  }
  return titles;
}

function selectedValue(raw, allowed, fallback) {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  return allowed.has(candidate) ? candidate : fallback;
}

function displayAmount(event) {
  if (!event.amount || !event.currency) return '—';
  try {
    return formatCurrencyAmount(event.amount, event.currency);
  } catch {
    return `${event.amount} ${event.currency}`;
  }
}

// Sentence-case wording for any persisted token: underscores and hyphens
// become spaces, and only the first letter is capitalised.
function humanise(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/[_\s-]+/g, ' ').toLowerCase();
  if (text === '') return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Whether Braintree approved the payment this record describes. Null when the
// record does not say, so the shared liability rule never assumes approval.
function paymentApprovedFromEvent(event) {
  if (typeof event.response?.success === 'boolean') return event.response.success;
  if (typeof event.braintreeResult?.success === 'boolean') return event.braintreeResult.success;
  const outcome = typeof event.outcome === 'string' ? event.outcome : '';
  if (outcome === 'succeeded' || outcome === 'authorized' || outcome === 'unexpected_approved') {
    return true;
  }
  if (/^(expected|unexpected)_/.test(outcome)) return false;
  return null;
}

function accountIdFrom(event) {
  return event.responseMerchantAccountId || event.resolvedMerchantAccountId || null;
}

function eventStatus(event) {
  return event.response?.transaction?.status ||
    event.response?.subscription?.status ||
    event.braintreeResult?.transaction?.status ||
    event.subscriptionStatus ||
    event.transactionStatus ||
    event.disputeStatus ||
    null;
}

function paymentMethodLabel(value) {
  if (typeof value !== 'string' || value.trim() === '') return '—';
  const canonical = normalizePaymentMethod(value) || paymentMethodFromInstrumentType(value);
  return PAYMENT_METHOD_LABELS[canonical] || humanise(value) || '—';
}

// Unknown Braintree statuses never reach the page as raw codes.
function readableThreeDSecureStatus(value) {
  return merchantLabels.threeDSecureStatusLabel(value);
}

// The nested verification record a payment may carry, or an empty record.
function verificationRecordOf(event) {
  return event.threeDSecureVerification &&
    typeof event.threeDSecureVerification === 'object' &&
    !Array.isArray(event.threeDSecureVerification)
    ? event.threeDSecureVerification
    : {};
}

// The Braintree status as recorded. It sets the bank-check colour and is never shown as text.
function rawThreeDSecureStatus(event) {
  const verification = verificationRecordOf(event);
  const value = event.threeDSecureStatus ?? verification.status ?? null;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

// The bank check's colour follows the tone rule the console uses elsewhere:
// passed green, failed red, neutral muted. A sale can fail its
// account check (verified false) yet still have a passed bank check, so the
// account check never colours it. A summary that says no check ran on this
// charge has no bank result to colour, so it stays neutral even when the
// stored status belongs to an earlier saved-card check.
function threeDSecureTone(event, threeDSecure) {
  const label = threeDSecure.label || '';
  if (
    label === 'Not recorded' ||
    label.includes(NOT_RUN_ON_CHARGE) ||
    label.startsWith('Saved payment') ||
    label.startsWith('Not applicable')
  ) {
    return 'neutral';
  }
  const status = rawThreeDSecureStatus(event);
  if (status !== null) return merchantLabels.threeDSecureStatusTone(status);
  return threeDSecure.className === 'is-failed' ? 'failed' : 'neutral';
}

function policyLabelFor(policy) {
  if (policy === 'required') return 'Required';
  if (policy === 'optional') return 'Optional';
  return 'Policy not recorded';
}

// The bank check's facts for one charge: the stored fields, with the nested
// verification record as the fallback for each.
function bankCheckFacts(event) {
  const verification = verificationRecordOf(event);
  const policy = event.threeDSecurePolicy || verification.policy || null;
  const status = event.threeDSecureStatus ?? verification.status ?? null;
  const liabilityShifted = event.liabilityShifted ?? verification.liabilityShifted ?? null;
  const liability = merchantLabels.liabilityState({
    paymentApproved: paymentApprovedFromEvent(event),
    liabilityShifted,
  });
  return {
    policy,
    status,
    liabilityShifted,
    liability,
    liabilityLabel: merchantLabels.LIABILITY_LABELS[liability],
    performed: verification.performed,
    evidenceScope: event.threeDSecureEvidenceScope || verification.evidenceScope || null,
    transactionAuthenticated:
      event.transactionThreeDSecureAuthenticated ?? verification.transactionAuthenticated ?? null,
    failed: verification.passed === false || event.verified === false,
    recurringEvidence: Boolean(event.recurringModel) ||
      ['recurring', 'recurring_first'].includes(event.transactionSource) ||
      ['subscription', 'subscription_action'].includes(event.type),
  };
}

// True when no bank-check field was recorded at all for this charge.
function noBankCheckRecorded(facts) {
  return !facts.policy &&
    facts.status === null &&
    facts.liabilityShifted === null &&
    facts.performed === undefined &&
    !facts.evidenceScope &&
    facts.transactionAuthenticated === null;
}

// A saved-card check is named for when it happened, so its label never reads as
// the bank check on the charge.
function vaultSetupSummary(facts, statusLabel) {
  return {
    label: `Checked when saved · ${statusLabel} · ${facts.liabilityLabel}`,
    className: facts.failed ? 'is-failed' : 'is-neutral',
  };
}

function notAuthenticatedScopeLabel(evidenceScope) {
  if (evidenceScope === 'subscription_transaction') return 'Recurring charge';
  if (evidenceScope === 'vaulted_one_time_transaction') return 'One-off charge on a saved card';
  return '3D Secure evidence';
}

function recordedCheckSummary(facts, statusLabel) {
  let className = 'is-neutral';
  if (facts.liability === 'moved' && !facts.failed) {
    className = 'is-verified';
  } else if (facts.failed) {
    className = 'is-failed';
  }
  return {
    label: `${policyLabelFor(facts.policy)} · ${statusLabel} · ${facts.liabilityLabel}`,
    className,
  };
}

// The 3D Secure cell and its colour for one payment record.
function threeDSecureSummary(event) {
  const canonicalMethod = normalizePaymentMethod(event.paymentMethodType) ||
    paymentMethodFromInstrumentType(event.paymentMethodType);
  if (canonicalMethod === 'paypal') {
    return {
      label: 'Not applicable · PayPal',
      className: 'is-neutral',
    };
  }

  // A capture, settle, refund or void is a follow-up to a payment that was
  // already checked. It runs no bank check of its own, so it uses the same
  // wording as any other charge without one.
  if (event.type === 'transaction_action') {
    return {
      label: NOT_RUN_ON_CHARGE,
      className: 'is-neutral',
    };
  }

  const facts = bankCheckFacts(event);
  if (noBankCheckRecorded(facts)) {
    return {
      label: 'Not recorded',
      className: 'is-neutral',
    };
  }

  const statusLabel = readableThreeDSecureStatus(facts.status) ||
    (facts.performed === false ? NOT_RUN_ON_CHARGE : 'Status unavailable');
  if (!facts.evidenceScope && facts.recurringEvidence) {
    return {
      label: `Saved payment · ${NOT_RUN_ON_CHARGE}`,
      className: 'is-neutral',
    };
  }
  if (facts.evidenceScope === 'vault_setup') {
    return vaultSetupSummary(facts, statusLabel);
  }
  if (facts.transactionAuthenticated === false) {
    return {
      label: `${notAuthenticatedScopeLabel(facts.evidenceScope)} · ${NOT_RUN_ON_CHARGE}`,
      className: 'is-neutral',
    };
  }
  return recordedCheckSummary(facts, statusLabel);
}

// Presentation only: a short glyph-and-label state for the status component.
// Colour never carries the meaning alone; the label and glyph always render.
const PASSED_STATUSES = new Set([
  'settled', 'settling', 'submitted_for_settlement', 'submitted_for_partial_settlement',
  'partially_settled', 'refunded', 'partially_refunded',
]);
const FAILED_STATUSES = new Set([
  'failed', 'processor_declined', 'gateway_rejected', 'settlement_declined', 'authorization_expired',
]);
const TONE_ICONS = Object.freeze({ passed: '✓', failed: '✕', neutral: '–' });

function statusTone(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (PASSED_STATUSES.has(key)) return 'passed';
  if (FAILED_STATUSES.has(key)) return 'failed';
  return 'neutral';
}

// The account check is green only when the account matched and the payment did
// not fail, so a failed payment never shows a green check beside it.
function accountCheckTone(verified, paymentTone) {
  if (verified === false) return 'failed';
  if (verified === true && paymentTone !== 'failed') return 'passed';
  return 'neutral';
}

function accountCheckLabel(verified) {
  if (verified === true) return 'Account matched';
  if (verified === false) return 'Not verified';
  return 'Not applicable';
}

// The full 3D Secure sentence stays in the expanded row. The table shows the
// outcome: the scope or policy segment is skipped, so a failed check keeps its
// failure wording (the red colour is only a secondary cue).
const SCOPED_THREE_D_SECURE_LABELS = [
  'Required', 'Optional', 'Policy not recorded', 'Checked when saved',
  'Recurring charge', 'One-off charge on a saved card',
];
const NOT_RUN_ON_CHARGE = 'Not run on this charge';
const SAVED_CARD_CHARGE_REASON = 'This charge was taken from a saved card, so Activity cannot refund or void it. Use the Sandbox Control Panel link below.';

// A saved-card check is named for when it happened, so it is never read as the
// bank check on the charge. Its table cell keeps whether that check failed.
function threeDSecureShortLabel(label, className = '') {
  const text = String(label || '').trim();
  if (text === '') return 'Not recorded';
  if (text.endsWith(NOT_RUN_ON_CHARGE)) return NOT_RUN_ON_CHARGE;
  if (text.startsWith('Checked when saved')) {
    return className === 'is-failed' ? 'Check failed when saved' : 'Checked when saved';
  }
  const parts = text.split(' · ');
  if (parts.length >= 3 && SCOPED_THREE_D_SECURE_LABELS.includes(parts[0])) {
    return parts[1];
  }
  return parts[0];
}


function isSampleRecord(event) {
  return event.sample === true;
}

// Plain scenario wording: a preset title when the scenario is known, otherwise
// a description built from the event itself. Raw IDs are never shown.
function scenarioLabelFor(event, presetTitles) {
  const preset = event.scenarioId ? presetTitles.get(event.scenarioId) : null;
  if (preset) return preset;
  if (event.type === 'dispute_search' && event.disputeReason) {
    return `Reason · ${humanise(event.disputeReason)}`;
  }
  if (event.webhookKind) return humanise(event.webhookKind);
  if (event.intent?.paymentType === 'one_time') return 'One-time payment';
  if (event.intent?.paymentType === 'recurring') return 'Recurring billing';
  return humanise(event.intent?.paymentType) || 'Manual';
}

// Later actions change where a payment is, so its row shows the latest
// successful action rather than the authorisation it started as. Refunds are
// added up against the original amount, so a part refund reads as partly
// refunded. Events arrive oldest first, so the last action in the list is the
// latest one.
function currentStateByPayment(events) {
  const rootsById = new Map(events.map((event) => [event.id, event]));
  const actionsByRoot = new Map();
  for (const event of events) {
    if (event.type !== 'transaction_action' || event.verified !== true) continue;
    if (typeof event.relatedEventId !== 'string') continue;
    const succeeded = eventStatus(event) && statusTone(eventStatus(event)) !== 'failed';
    if (!succeeded) continue;
    const list = actionsByRoot.get(event.relatedEventId) || [];
    list.push(event);
    actionsByRoot.set(event.relatedEventId, list);
  }

  const current = new Map();
  for (const [rootId, actions] of actionsByRoot) {
    const refunds = actions.filter((event) => event.action === 'refund');
    if (refunds.length > 0) {
      const refunded = refunds.reduce((sum, event) => sum + (Number(event.amount) || 0), 0);
      const original = Number(rootsById.get(rootId)?.amount);
      const partly = Number.isFinite(original) && refunded + 1e-9 < original;
      current.set(rootId, partly ? 'partially_refunded' : 'refunded');
    } else {
      current.set(rootId, eventStatus(actions[actions.length - 1]));
    }
  }
  return current;
}

function statusLabelForRow(event, statusRaw) {
  if (
    event.type === 'transaction_action' &&
    event.action === 'refund' &&
    REFUND_STATUSES.has(String(statusRaw || '').toLowerCase())
  ) {
    return 'Refunded';
  }
  return merchantLabels.statusLabel(statusRaw) || 'Recorded';
}

function labelForAccount(accountId, accountMap) {
  if (!accountId) return { label: 'No merchant account', raw: null };
  const account = accountMap.get(accountId);
  return {
    label: account?.label || 'Historical / unavailable account',
    raw: accountId,
  };
}

module.exports = {
  ACTION_ROW_TITLES,
  CATEGORY_BY_TYPE,
  SAVED_CARD_CHARGE_REASON,
  TONE_ICONS,
  accountCheckLabel,
  accountCheckTone,
  accountIdFrom,
  currentAccounts,
  currentStateByPayment,
  displayAmount,
  eventStatus,
  isSampleRecord,
  labelForAccount,
  paymentMethodLabel,
  presetTitlesFor,
  readableThreeDSecureStatus,
  safeCatalogState,
  scenarioLabelFor,
  selectedValue,
  statusLabelForRow,
  statusTone,
  threeDSecureShortLabel,
  threeDSecureSummary,
  threeDSecureTone,
  uniqueStrings,
};
