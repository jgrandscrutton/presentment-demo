'use strict';

const express = require('express');

const {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
} = require('../lib/braintree/result');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const eventStore = require('../lib/events/store');
const { buildDemoScenarios } = require('../lib/demo/scenarios');
const { formatCurrencyAmount } = require('../lib/currency');
const { redact } = require('../lib/inspector/redact');
const { explainWebhookKind } = require('../lib/webhooks/events');
const {
  PAYMENT_METHOD_LABELS,
  normalizePaymentMethod,
  paymentMethodFromInstrumentType,
} = require('../lib/payment-methods');

const ALL_FILTER = '__all__';
const LEGACY_FILTER = '__legacy__';
const VIEW_PAYMENTS = 'payments';
const VIEW_ALL = 'all';
const ROUTE_DECISION_TYPE = 'route_resolution';
const RESET_CONFIRMATION_HEADER = 'X-Demo-Reset-Confirmation';
const RESET_CONFIRMATION_VALUE = 'clear-local-demo-events';
const RESET_SCOPE = 'local_event_store';
const SAMPLE_WEBHOOK_LABEL = 'Sample (signed locally by the Braintree SDK)';

// Readable wording for persisted status values. Anything not listed here is
// humanised generically, and the raw value stays in a technical-only element.
const STATUS_LABELS = new Map([
  ['authorized', 'Authorised'],
  ['authorization_expired', 'Authorisation expired'],
  ['submitted_for_settlement', 'Submitted for settlement'],
  ['settling', 'Settling'],
  ['settlement_pending', 'Settlement pending'],
  ['settled', 'Settled'],
  ['settlement_declined', 'Settlement declined'],
  ['partially_settled', 'Partly settled'],
  ['voided', 'Voided'],
  ['refunded', 'Refunded'],
  ['partially_refunded', 'Partly refunded'],
  ['processor_declined', 'Declined by the bank'],
  ['gateway_rejected', 'Rejected by Braintree'],
  ['failed', 'Failed'],
  ['succeeded', 'Succeeded'],
  ['matched', 'Route matched'],
  ['active', 'Active'],
  ['canceled', 'Cancelled'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
  ['past_due', 'Past due'],
  ['pending', 'Pending'],
  ['open', 'Open'],
  ['won', 'Won'],
  ['lost', 'Lost'],
  ['accepted', 'Accepted'],
  ['disputed', 'Disputed'],
  ['under_review', 'Under review'],
  ['dispute_opened', 'Dispute opened'],
  ['dispute_won', 'Dispute won'],
  ['dispute_lost', 'Dispute lost'],
  ['verified', 'Verified'],
  ['recorded', 'Recorded'],
]);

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

// Plain copy for Braintree's 3D Secure statuses. These words must match the
// runner's readableThreeDSecureStatus in public/scripts/demo.js; the activity
// presentation test pins the two lists equal. Raw values stay in Technical view.
const THREE_D_SECURE_LABELS = new Map([
  ['authenticate_successful', 'Authenticated'],
  ['authenticate_attempt_successful', 'Authentication attempted'],
  ['authenticate_frictionless_failed', 'Bank check failed without a challenge'],
  ['authenticate_rejected', 'Authentication rejected'],
  ['authenticate_error', 'Authentication error'],
  ['authentication_unavailable', 'Authentication unavailable'],
  ['lookup_enrolled', 'Challenge required'],
  ['lookup_not_enrolled', 'Card not enrolled'],
  ['lookup_bypassed', 'Bank check skipped'],
  ['lookup_error', 'Bank check error'],
]);
const UNKNOWN_THREE_D_SECURE_LABEL = 'Bank check result recorded';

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

function displayTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || 'Unknown time';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/London',
  }).format(date);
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

function statusLabelFor(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  return STATUS_LABELS.get(value.trim().toLowerCase()) || humanise(value);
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

// Unknown Braintree statuses never reach the business view as raw codes.
function readableThreeDSecureStatus(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const status = value.trim().toLowerCase();
  return THREE_D_SECURE_LABELS.get(status) || UNKNOWN_THREE_D_SECURE_LABEL;
}

// The Braintree status as recorded, for Technical view only.
function rawThreeDSecureStatus(event) {
  const verification = event.threeDSecureVerification &&
    typeof event.threeDSecureVerification === 'object' &&
    !Array.isArray(event.threeDSecureVerification)
    ? event.threeDSecureVerification
    : {};
  const value = event.threeDSecureStatus ?? verification.status ?? null;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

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

  const verification = event.threeDSecureVerification &&
    typeof event.threeDSecureVerification === 'object' &&
    !Array.isArray(event.threeDSecureVerification)
    ? event.threeDSecureVerification
    : {};
  const policy = event.threeDSecurePolicy || verification.policy || null;
  const status = event.threeDSecureStatus ?? verification.status ?? null;
  const liabilityShifted = event.liabilityShifted ?? verification.liabilityShifted ?? null;
  const performed = verification.performed;
  const evidenceScope = event.threeDSecureEvidenceScope ||
    verification.evidenceScope ||
    null;
  const transactionAuthenticated =
    event.transactionThreeDSecureAuthenticated ??
    verification.transactionAuthenticated ??
    null;

  if (
    !policy &&
    status === null &&
    liabilityShifted === null &&
    performed === undefined &&
    !evidenceScope &&
    transactionAuthenticated === null
  ) {
    return {
      label: 'Not recorded',
      className: 'is-neutral',
    };
  }

  const policyLabel = policy === 'required'
    ? 'Required'
    : policy === 'optional'
      ? 'Optional'
      : 'Policy not recorded';
  const statusLabel = readableThreeDSecureStatus(status) ||
    (performed === false ? NOT_RUN_ON_CHARGE : 'Status unavailable');
  const liabilityLabel = liabilityShifted === true
    ? 'Fraud chargeback liability moved to the bank'
    : liabilityShifted === false
      ? 'Fraud chargeback liability stayed with Merchant & Co.'
      : 'Bank result not returned';
  const failed = verification.passed === false || event.verified === false;
  const recurringEvidence = Boolean(event.recurringModel) ||
    ['recurring', 'recurring_first'].includes(event.transactionSource) ||
    ['subscription', 'subscription_action'].includes(event.type);

  if (!evidenceScope && recurringEvidence) {
    return {
      label: `Saved payment · ${NOT_RUN_ON_CHARGE}`,
      className: 'is-neutral',
    };
  }

  if (evidenceScope === 'vault_setup') {
    return {
      label: `Checked when saved · ${statusLabel} · ${
        liabilityShifted === true
          ? 'Fraud chargeback liability moved to the bank'
          : liabilityShifted === false
            ? 'Fraud chargeback liability stayed with Merchant & Co.'
            : 'Bank result not returned'
      }`,
      className: failed ? 'is-failed' : 'is-neutral',
    };
  }

  if (transactionAuthenticated === false) {
    const scopeLabel = evidenceScope === 'subscription_transaction'
      ? 'Recurring charge'
      : evidenceScope === 'vaulted_one_time_transaction'
        ? 'One-off charge on a saved card'
        : '3D Secure evidence';
    return {
      label: `${scopeLabel} · ${NOT_RUN_ON_CHARGE}`,
      className: 'is-neutral',
    };
  }

  return {
    label: `${policyLabel} · ${statusLabel} · ${liabilityLabel}`,
    className: liabilityShifted === true && !failed
      ? 'is-verified'
      : failed
        ? 'is-failed'
        : 'is-neutral',
  };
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

function verificationTone(verified) {
  if (verified === true) return 'passed';
  if (verified === false) return 'failed';
  return 'neutral';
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

// Dispute steps read the same as the Disputes page ("Finalise evidence").
const DISPUTE_ACTION_LABELS = Object.freeze({
  accept: 'Dispute accepted',
  evidence: 'Evidence added',
  finalize: 'Evidence finalised',
});

function eventTypeLabel(event) {
  if (event.type === 'webhook') {
    return isSampleRecord(event) ? SAMPLE_WEBHOOK_LABEL : 'Signed webhook';
  }
  if (event.type === 'dispute_search') {
    return 'Dispute · found with the Disputes API';
  }

  const labels = {
    route_resolution: 'Route decision',
    transaction: 'Payment',
    transaction_action: `Action · ${humanise(event.action) || 'Operation'}`,
    three_d_secure: '3D Secure',
    vault: 'Vault verification',
    subscription: 'Subscription',
    subscription_action: `Subscription · ${humanise(event.action) || 'Operation'}`,
    dispute_action: DISPUTE_ACTION_LABELS[event.action] || `Dispute · ${humanise(event.action) || 'Operation'}`,
  };

  return labels[event.type] || humanise(event.type) || 'Recorded event';
}

// Plain scenario wording: a preset title when the scenario is known, otherwise
// a description built from the event itself. Raw IDs stay in technical detail.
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

function technicalReferenceFor(event) {
  return [
    event.scenarioId ? `Scenario ${event.scenarioId}` : null,
    event.webhookKind ? `Webhook kind ${event.webhookKind}` : null,
    event.disputeId ? `Dispute ${event.disputeId}` : null,
    event.disputeReason ? `Reason code ${event.disputeReason}` : null,
    `Type ${event.type || 'unknown'}`,
  ].filter(Boolean).join(' · ');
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
  return statusLabelFor(statusRaw) || 'Recorded';
}

function labelForAccount(accountId, accountMap) {
  if (!accountId) return { label: 'No merchant account', raw: null };
  const account = accountMap.get(accountId);
  return {
    label: account?.label || 'Historical / unavailable account',
    raw: accountId,
  };
}

function option(value, label, selected) {
  return { value, label, selected: value === selected };
}

function viewIncludes(view, event) {
  return view === VIEW_ALL || event.type !== ROUTE_DECISION_TYPE;
}

function buildDemoLogViewModel({
  service,
  store = eventStore,
  query = {},
} = {}) {
  if (!service || typeof service.getState !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (!store || typeof store.list !== 'function') {
    throw new TypeError('A readable event store is required');
  }

  const state = safeCatalogState(service);
  const accounts = currentAccounts(service, state);
  const accountMap = new Map(accounts.map((account) => [account.merchantAccountId, account]));
  const presetTitles = presetTitlesFor(service, state);
  const allEvents = store.list().map((event) => redact(event));
  const currentGateway = state.gatewayMerchantId || null;
  const historicalGateways = uniqueStrings(
    allEvents.map((event) => event.gatewayMerchantId)
  ).filter((gateway) => gateway !== currentGateway);
  const hasLegacy = allEvents.some((event) => !event.gatewayMerchantId);
  const gatewayValues = new Set([
    ALL_FILTER,
    ...(currentGateway ? [currentGateway] : []),
    ...historicalGateways,
    ...(hasLegacy ? [LEGACY_FILTER] : []),
  ]);
  const defaultGateway = currentGateway || ALL_FILTER;
  const gatewayFilter = selectedValue(query.gateway, gatewayValues, defaultGateway);
  const viewFilter = selectedValue(
    query.view,
    new Set([VIEW_PAYMENTS, VIEW_ALL]),
    VIEW_PAYMENTS
  );

  const currencies = uniqueStrings(allEvents.map((event) => event.currency));
  const accountIds = uniqueStrings(allEvents.map(accountIdFrom));
  const currencyFilter = selectedValue(
    query.currency,
    new Set([ALL_FILTER, ...currencies]),
    ALL_FILTER
  );
  const accountFilter = selectedValue(
    query.account,
    new Set([ALL_FILTER, ...accountIds]),
    ALL_FILTER
  );

  const inView = allEvents.filter((event) => viewIncludes(viewFilter, event));
  const hiddenCount = allEvents.length - inView.length;

  const filtered = inView.filter((event) => {
    const gatewayMatches = gatewayFilter === ALL_FILTER ||
      (gatewayFilter === LEGACY_FILTER
        ? !event.gatewayMerchantId
        : event.gatewayMerchantId === gatewayFilter);
    const currencyMatches = currencyFilter === ALL_FILTER ||
      event.currency === currencyFilter;
    const accountMatches = accountFilter === ALL_FILTER ||
      accountIdFrom(event) === accountFilter;
    return gatewayMatches && currencyMatches && accountMatches;
  });

  const activeAccountIds = new Set(
    accounts
      .filter((account) => account.status === 'active')
      .map((account) => account.merchantAccountId)
  );
  const currentStates = currentStateByPayment(allEvents);
  const rows = filtered.reverse().map((event) => {
    const accountId = accountIdFrom(event);
    const account = labelForAccount(accountId, accountMap);
    const sample = isSampleRecord(event);
    const isWebhook = event.type === 'webhook';
    const isDisputeRecord = ['dispute_action', 'dispute_search'].includes(event.type);
    const isTransactionRecord = ['transaction', 'transaction_action'].includes(event.type);
    const isRootTransaction = event.type === 'transaction' && !event.relatedEventId;
    const isCurrentGateway = Boolean(
      currentGateway && event.gatewayMerchantId === currentGateway
    );
    const canOperate = Boolean(
      !sample &&
      isRootTransaction &&
      isCurrentGateway &&
      event.verified === true &&
      event.braintreeId &&
      activeAccountIds.has(accountId)
    );
    // A charge taken from a saved card (one-off or a later cycle) is linked to
    // its recurring payment. Activity cannot act on it, so it names the Control
    // Panel as the place to refund or void it.
    const savedCardCharge = event.type === 'transaction' && Boolean(event.relatedEventId);
    const controlPanelUrl = sample
      ? null
      : event.type === 'subscription' || event.type === 'subscription_action'
        ? buildSandboxSubscriptionUrl(event.gatewayMerchantId, event.subscriptionId)
        : buildSandboxTransactionUrl(event.gatewayMerchantId, event.braintreeId);
    const threeDSecure = threeDSecureSummary(event);
    const currentRaw = event.type === 'transaction' ? currentStates.get(event.id) : null;
    const statusRaw = currentRaw || eventStatus(event) || event.outcome || null;
    const scenarioLabel = scenarioLabelFor(event, presetTitles);
    const actionTitle = event.type === 'transaction_action'
      ? ACTION_ROW_TITLES[event.action]
      : undefined;
    const paymentMethod = paymentMethodLabel(event.paymentMethodType);

    return {
      ...event,
      timestampLabel: displayTimestamp(event.timestamp),
      amountLabel: displayAmount(event),
      scenarioLabel,
      // An action row is named for what it did; its context is the payment.
      rowTitle: actionTitle || scenarioLabel,
      rowContext: actionTitle ? scenarioLabel : paymentMethod,
      scenarioId: event.scenarioId || null,
      technicalReference: technicalReferenceFor(event),
      eventTypeLabel: eventTypeLabel(event),
      webhookExplanation: explainWebhookKind(event.webhookKind),
      categoryLabel: CATEGORY_BY_TYPE.get(event.type) || 'Activity',
      accountLabel: account.label,
      accountId: account.raw,
      statusLabel: statusLabelForRow(event, statusRaw),
      statusRaw,
      paymentMethodLabel: paymentMethod,
      threeDSecureLabel: threeDSecure.label,
      threeDSecureRecorded: threeDSecure.label !== 'Not recorded',
      threeDSecureStatusRaw: rawThreeDSecureStatus(event),
      threeDSecureClass: threeDSecure.className,
      verificationLabel: event.verified === true
        ? 'Verified'
        : event.verified === false
          ? 'Not verified'
          : 'Not applicable',
      verificationTone: verificationTone(event.verified),
      verificationIcon: TONE_ICONS[verificationTone(event.verified)],
      statusTone: statusTone(statusRaw),
      statusIcon: TONE_ICONS[statusTone(statusRaw)],
      threeDSecureShortLabel: threeDSecureShortLabel(threeDSecure.label, threeDSecure.className),
      canOperate,
      operationHeading: canOperate
        ? 'Live transaction controls'
        : isTransactionRecord && !sample
          ? 'Transaction details'
          : 'Recorded event',
      operationReason: canOperate
        ? 'Checking live Braintree status…'
        : sample
          ? `${SAMPLE_WEBHOOK_LABEL} records are for demonstration only. There is no live Braintree record to operate on.`
          : isDisputeRecord
            ? 'Dispute records are evidence only here. Respond to disputes from the Disputes page.'
            : isWebhook
              ? 'Signed webhooks are evidence only. There are no live controls for them.'
              : event.type === ROUTE_DECISION_TYPE
                ? 'This route decision is a record only. Use Run a payment for any next step.'
                : !isTransactionRecord
                  ? 'This saved method or subscription record is a record only. Use Run a payment for any next step.'
                  : savedCardCharge
                    ? SAVED_CARD_CHARGE_REASON
                    : !isRootTransaction
                      ? 'Only original transaction rows can be operated on.'
                    : !isCurrentGateway
                      ? 'Historical and legacy gateway events are read-only.'
                      : !activeAccountIds.has(accountId)
                        ? 'This account is no longer in use, so this payment is read-only.'
                        : 'The original route was not verified.',
      isFollowUp: Boolean(event.relatedEventId),
      inspectorJson: JSON.stringify(event, null, 2),
      controlPanelUrl,
      // The one read-only charge whose refund or void happens in the Control
      // Panel. Its link is shown to the business view too, not only the technical view.
      controlPanelOnly: Boolean(savedCardCharge && !sample && controlPanelUrl),
    };
  });

  const historicalOptions = historicalGateways.map((gateway, index) =>
    option(
      gateway,
      historicalGateways.length > 1
        ? `Historical gateway ${index + 1}`
        : 'Historical gateway',
      gatewayFilter
    )
  );
  const gatewayOptions = [
    option(ALL_FILTER, 'All gateways', gatewayFilter),
    ...(currentGateway
      ? [option(currentGateway, 'Current gateway', gatewayFilter)]
      : []),
    ...historicalOptions,
    ...(hasLegacy
      ? [option(LEGACY_FILTER, 'Legacy · gateway not recorded', gatewayFilter)]
      : []),
  ];
  const currencyOptions = [
    option(ALL_FILTER, 'All currencies', currencyFilter),
    ...currencies.map((currency) => option(currency, currency, currencyFilter)),
  ];
  const accountLabelCounts = new Map();
  for (const accountId of accountIds) {
    const label = labelForAccount(accountId, accountMap).label;
    accountLabelCounts.set(label, (accountLabelCounts.get(label) || 0) + 1);
  }
  const accountOptions = [
    option(ALL_FILTER, 'All merchant accounts', accountFilter),
    ...accountIds.map((accountId) => {
      const account = labelForAccount(accountId, accountMap);
      const duplicated = accountLabelCounts.get(account.label) > 1;
      const currency = accountMap.get(accountId)?.currency;
      return option(
        accountId,
        duplicated && currency ? `${account.label} · ${currency}` : account.label,
        accountFilter
      );
    }),
  ];
  const viewOptions = [
    option(VIEW_PAYMENTS, 'Payments, disputes and webhooks', viewFilter),
    option(VIEW_ALL, 'Include route decisions', viewFilter),
  ];
  const hiddenNote = viewFilter === VIEW_PAYMENTS && hiddenCount > 0
    ? `${hiddenCount} route ${hiddenCount === 1 ? 'decision' : 'decisions'} hidden in this view`
    : '';
  // Only route decisions exist and the presenter chose no filter: nothing was
  // filtered out, so the empty state must not say it was.
  const filtersApplied = currencyFilter !== ALL_FILTER ||
    accountFilter !== ALL_FILTER ||
    gatewayFilter !== defaultGateway;
  const hiddenRoutesOnly = inView.length === 0 && hiddenCount > 0 && !filtersApplied;

  return {
    title: 'Activity',
    catalogAvailable: state.status === 'ok',
    catalogStatus: state.status || 'not_run',
    currentGateway: currentGateway || 'Unavailable',
    selectedView: viewFilter,
    selectedGateway: gatewayFilter,
    selectedCurrency: currencyFilter,
    selectedAccount: accountFilter,
    viewOptions,
    gatewayOptions,
    currencyOptions,
    accountOptions,
    rows,
    hasRows: rows.length > 0,
    nothingRecorded: allEvents.length === 0,
    visibleCount: rows.length,
    totalCount: inView.length,
    hiddenCount,
    hiddenNote,
    hiddenRoutesOnly,
  };
}

function createDemoLogRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  const router = express.Router();

  router.get('/', (req, res, next) => {
    try {
      return res.render('demo-log', {
        layout: false,
        ...buildDemoLogViewModel({
          service: catalogService || getCatalogService(),
          store,
          query: req.query || {},
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/reset', (req, res) => {
    if (!req.is('application/json')) {
      return res.status(415).json({
        success: false,
        error: {
          code: 'RESET_JSON_REQUIRED',
          message: 'Clearing the activity history accepts only an explicit JSON request.',
        },
      });
    }
    if (
      req.get(RESET_CONFIRMATION_HEADER) !== RESET_CONFIRMATION_VALUE ||
      req.body?.scope !== RESET_SCOPE
    ) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'RESET_CONFIRMATION_REQUIRED',
          message: 'Confirm the local-only clear from the Activity page before continuing.',
        },
      });
    }
    if (typeof store?.clear !== 'function') {
      return res.status(503).json({
        success: false,
        error: {
          code: 'RESET_UNAVAILABLE',
          message: 'The activity history cannot be cleared right now. Nothing in Braintree was changed.',
        },
      });
    }

    try {
      const removed = store.clear();
      return res.status(200).json({
        success: true,
        clearedLocalEvents: Number.isInteger(removed) && removed >= 0 ? removed : 0,
        braintreeObjectsChanged: false,
      });
    } catch {
      return res.status(500).json({
        success: false,
        error: {
          code: 'RESET_FAILED',
          message: 'Local demo history could not be cleared. Nothing in Braintree was changed.',
        },
      });
    }
  });

  return router;
}

const router = createDemoLogRouter();
router.ALL_FILTER = ALL_FILTER;
router.LEGACY_FILTER = LEGACY_FILTER;
router.VIEW_PAYMENTS = VIEW_PAYMENTS;
router.VIEW_ALL = VIEW_ALL;
router.RESET_CONFIRMATION_HEADER = RESET_CONFIRMATION_HEADER;
router.RESET_CONFIRMATION_VALUE = RESET_CONFIRMATION_VALUE;
router.RESET_SCOPE = RESET_SCOPE;
router.buildDemoLogViewModel = buildDemoLogViewModel;
router.createDemoLogRouter = createDemoLogRouter;

module.exports = router;
module.exports.ALL_FILTER = ALL_FILTER;
module.exports.LEGACY_FILTER = LEGACY_FILTER;
module.exports.VIEW_PAYMENTS = VIEW_PAYMENTS;
module.exports.VIEW_ALL = VIEW_ALL;
module.exports.RESET_CONFIRMATION_HEADER = RESET_CONFIRMATION_HEADER;
module.exports.RESET_CONFIRMATION_VALUE = RESET_CONFIRMATION_VALUE;
module.exports.RESET_SCOPE = RESET_SCOPE;
module.exports.buildDemoLogViewModel = buildDemoLogViewModel;
module.exports.readableThreeDSecureStatus = readableThreeDSecureStatus;
module.exports.THREE_D_SECURE_LABELS = THREE_D_SECURE_LABELS;
module.exports.createDemoLogRouter = createDemoLogRouter;
