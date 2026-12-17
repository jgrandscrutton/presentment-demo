'use strict';

// Signed webhook notifications and the dispute activity rows: summarising a
// notification, recording it once, finding the sale it belongs to, and the
// rows the Activity and Disputes pages show. Used by routes/webhooks-api.js,
// presentation/activity.js and disputes/service.js.

const { normalizeStatus } = require('../http');
const { nonEmptyString, safeDate, safeString } = require('../values');

const SUPPORTED_WEBHOOK_KINDS = new Set([
  'dispute_opened',
  'dispute_won',
  'dispute_lost',
  'subscription_charged_successfully',
  'subscription_charged_unsuccessfully',
  'subscription_went_past_due',
]);

// Persisted event types that describe disputes. Signed webhooks use "webhook";
// the Disputes API check records "dispute_search" rows (see lib/disputes/discovery.js).
const DISPUTE_RECORD_TYPES = new Set(['webhook', 'dispute_search']);

const MAX_ACTIVITY_EVENTS = 50;

// Scenario ids are short, lower-case style slugs. Anything else is dropped.
const SCENARIO_ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;

// One plain sentence per supported webhook kind, for the console Activity view
// and the storefront webhook page. Describes what happened, never what to do.
const WEBHOOK_EXPLANATIONS = Object.freeze({
  dispute_opened: "A customer or their bank has disputed a payment, and a response is needed.",
  dispute_won: "The dispute was decided in the merchant's favour.",
  dispute_lost: "The dispute was decided against the merchant, so the disputed amount is taken back.",
  subscription_charged_successfully: "A scheduled charge on a subscription was paid.",
  subscription_charged_unsuccessfully: "A scheduled charge on a subscription was declined or failed.",
  subscription_went_past_due: "A subscription has an unpaid charge, so it is past due.",
});

// The plain sentence for a webhook kind, or null when the kind is not one we
// describe. Callers show nothing rather than a guess.
function explainWebhookKind(kind) {
  const key = safeString(kind, 120);
  return key && Object.hasOwn(WEBHOOK_EXPLANATIONS, key) ? WEBHOOK_EXPLANATIONS[key] : null;
}

function latestSubscriptionTransaction(subscription) {
  return Array.isArray(subscription?.transactions) && subscription.transactions.length > 0
    ? subscription.transactions[0]
    : null;
}

function summarizeDisputeNotification(notification, kind, webhookTimestamp) {
  const dispute = notification?.dispute || {};
  const transactionId = safeString(
    dispute?.transaction?.id || dispute?.transactionDetails?.id,
    300
  );
  return {
    kind,
    webhookTimestamp,
    entityType: 'dispute',
    entityId: safeString(dispute.id, 300),
    transactionId,
    dispute: {
      id: safeString(dispute.id, 300),
      status: safeString(dispute.status, 120),
      reason: safeString(dispute.reason, 120),
      kind: safeString(dispute.kind, 120),
      amount: safeString(dispute.amount, 80),
      currency: safeString(dispute.currencyIsoCode, 12)?.toUpperCase() || null,
      merchantAccountId: safeString(
        dispute.merchantAccountId || dispute?.transaction?.merchantAccountId,
        300
      ),
      transactionId,
      receivedDate: safeDate(dispute.receivedDate),
      replyByDate: safeDate(dispute.replyByDate),
    },
    subscription: null,
  };
}

function summarizeSubscriptionNotification(notification, kind, webhookTimestamp) {
  const subscription = notification?.subscription || {};
  const transaction = latestSubscriptionTransaction(subscription);
  return {
    kind,
    webhookTimestamp,
    entityType: 'subscription',
    entityId: safeString(subscription.id, 300),
    transactionId: safeString(transaction?.id, 300),
    dispute: null,
    subscription: {
      id: safeString(subscription.id, 300),
      status: safeString(subscription.status, 120),
      planId: safeString(subscription.planId, 300),
      price: safeString(subscription.price, 80),
      balance: safeString(subscription.balance, 80),
      merchantAccountId: safeString(subscription.merchantAccountId, 300),
      nextBillingDate: safeDate(subscription.nextBillingDate),
      transaction: transaction
        ? {
            id: safeString(transaction.id, 300),
            status: safeString(transaction.status, 120),
            amount: safeString(transaction.amount, 80),
            currency: safeString(transaction.currencyIsoCode, 12)?.toUpperCase() || null,
            merchantAccountId: safeString(transaction.merchantAccountId, 300),
          }
        : null,
    },
  };
}

// Dispute kinds are the ones that start with "dispute_"; every other kind is a
// subscription notification.
function summarizeWebhookNotification(notification) {
  const kind = safeString(notification?.kind, 120);
  const webhookTimestamp = safeDate(notification?.timestamp);

  if (kind?.startsWith('dispute_')) {
    return summarizeDisputeNotification(notification, kind, webhookTimestamp);
  }
  return summarizeSubscriptionNotification(notification, kind, webhookTimestamp);
}

function isTrustedRootEvent(event, gatewayMerchantId) {
  if (!event || event.relatedEventId || event.verified !== true) return false;
  if (gatewayMerchantId && event.gatewayMerchantId !== gatewayMerchantId) return false;
  const resolved = nonEmptyString(event.resolvedMerchantAccountId);
  const returned = nonEmptyString(event.responseMerchantAccountId);
  return Boolean(resolved && returned && resolved === returned);
}

function rootEventCurrency(event) {
  return safeString(event?.currency || event?.intent?.currency, 12)?.toUpperCase() || null;
}

function findRelatedEvent(events, summary, gatewayMerchantId) {
  const candidates = [...events].reverse();

  if (summary.entityType === 'dispute' && summary.transactionId) {
    return candidates.find(
      (event) =>
        event.type === 'transaction' &&
        event.braintreeId === summary.transactionId &&
        isTrustedRootEvent(event, gatewayMerchantId) &&
        (!summary.dispute?.merchantAccountId ||
          summary.dispute.merchantAccountId === event.responseMerchantAccountId) &&
        (!summary.dispute?.currency ||
          summary.dispute.currency === rootEventCurrency(event))
    ) || null;
  }

  if (summary.entityType === 'subscription' && summary.entityId) {
    return candidates.find(
      (event) =>
        event.type === 'subscription' &&
        event.subscriptionId === summary.entityId &&
        isTrustedRootEvent(event, gatewayMerchantId) &&
        (!summary.subscription?.merchantAccountId ||
          summary.subscription.merchantAccountId === event.responseMerchantAccountId) &&
        (!summary.subscription?.transaction?.merchantAccountId ||
          summary.subscription.transaction.merchantAccountId ===
            event.responseMerchantAccountId) &&
        (!summary.subscription?.transaction?.currency ||
          summary.subscription.transaction.currency === rootEventCurrency(event))
    ) || null;
  }

  return null;
}

function sameWebhookIdentity(candidate, proposed) {
  if (
    candidate?.type !== 'webhook' ||
    proposed?.type !== 'webhook' ||
    candidate.gatewayMerchantId !== proposed.gatewayMerchantId ||
    candidate.webhookKind !== proposed.webhookKind ||
    candidate.webhookTimestamp !== proposed.webhookTimestamp
  ) {
    return false;
  }

  if (proposed.disputeId) return candidate.disputeId === proposed.disputeId;
  if (proposed.subscriptionId) {
    return candidate.subscriptionId === proposed.subscriptionId;
  }
  return false;
}

function outcomeFor(summary) {
  if (summary.kind === 'subscription_charged_successfully') return 'succeeded';
  if (summary.kind === 'subscription_charged_unsuccessfully') return 'failed';
  if (summary.kind === 'subscription_went_past_due') return 'past_due';
  return summary.dispute?.status || summary.kind?.replace(/^dispute_/, '') || 'received';
}

// `options.sample` marks a notification that was signed locally with the SDK
// sample builder. Sample IDs do not exist in Braintree, so the flag is what keeps
// them read-only everywhere (authority, inbox and log).
function appendWebhookEvent(store, summary, gatewayMerchantId, options = {}) {
  const events = store.list();
  const related = findRelatedEvent(events, summary, gatewayMerchantId);
  const subscriptionStatus =
    summary.subscription?.status ||
    (summary.kind === 'subscription_went_past_due' ? 'past_due' : null);
  const amount =
    summary.dispute?.amount ||
    summary.subscription?.transaction?.amount ||
    summary.subscription?.price ||
    summary.subscription?.balance ||
    related?.amount ||
    null;
  const currency =
    summary.dispute?.currency ||
    summary.subscription?.transaction?.currency ||
    related?.currency ||
    related?.intent?.currency ||
    null;

  return store.appendIfAbsent({
    type: 'webhook',
    stage: 4,
    ...(options.sample === true ? { sample: true } : {}),
    endpoint: 'braintree-webhook',
    scenarioId: `webhook-${summary.kind}`,
    webhookKind: summary.kind,
    webhookTimestamp: summary.webhookTimestamp,
    disputeId: summary.dispute?.id || null,
    disputeStatus: summary.dispute?.status || null,
    disputeReason: summary.dispute?.reason || null,
    subscriptionId: summary.subscription?.id || null,
    subscriptionStatus,
    braintreeId: summary.transactionId,
    relatedEventId: related?.id || null,
    resolvedMerchantAccountId: related?.resolvedMerchantAccountId || null,
    responseMerchantAccountId: related?.responseMerchantAccountId || null,
    verified: Boolean(related),
    amount,
    currency,
    outcome: outcomeFor(summary),
    request: {
      contentType: 'application/x-www-form-urlencoded',
      webhookKind: summary.kind,
    },
    response: summary,
  }, sameWebhookIdentity);
}

function activityEvent(event) {
  return {
    ...event,
    auditType: event.type,
    type: event.webhookKind,
    receivedAt: event.webhookTimestamp || event.timestamp,
    data: event.response,
  };
}

function disputeSource(event) {
  if (event?.sample === true) return 'sample';
  return event?.type === 'dispute_search' ? 'disputes_api' : 'signed_webhook';
}

// The sale that a linked dispute belongs to: the transaction event whose id the
// dispute record points at. Returns null when that sale is not in the list.
function findSaleEvent(events, saleEventId, currentGateway) {
  if (!saleEventId) return null;
  return events.find(
    (event) =>
      event?.type === 'transaction' &&
      event.id === saleEventId &&
      event.gatewayMerchantId === currentGateway
  ) || null;
}

// A dispute record names a dispute and an event ID, and belongs to this gateway.
function isDisputeRecord(event, currentGateway) {
  return DISPUTE_RECORD_TYPES.has(event?.type) &&
    event.gatewayMerchantId === currentGateway &&
    Boolean(nonEmptyString(event.disputeId)) &&
    Boolean(nonEmptyString(event.id));
}

// The Activity row for one dispute record, with the linked sale when there is one.
function disputeActivityRow(event, events, currentGateway) {
  const disputeStatus = normalizeStatus(event.disputeStatus) || 'unknown';
  const linked = event.verified === true && nonEmptyString(event.relatedEventId) !== null;
  const sample = event.sample === true;
  // Only a linked real sale names itself and links to Activity. Samples and
  // unlinked disputes carry null, so the client never offers a sale link for them.
  const saleEvent = linked && !sample
    ? findSaleEvent(events, nonEmptyString(event.relatedEventId), currentGateway)
    : null;
  const saleScenarioId = safeString(saleEvent?.scenarioId, 120);
  return {
    eventId: nonEmptyString(event.id),
    source: disputeSource(event),
    sample,
    receivedAt: safeString(event.webhookTimestamp || event.timestamp, 80),
    webhookKind: safeString(event.webhookKind, 120) || 'dispute',
    disputeId: nonEmptyString(event.disputeId),
    disputeStatus,
    disputeReason: safeString(event.disputeReason, 300),
    transactionId: safeString(event.braintreeId, 300),
    merchantAccountId: safeString(
      event.responseMerchantAccountId || event.resolvedMerchantAccountId,
      300
    ),
    amount: safeString(event.amount, 80),
    currency: safeString(event.currency, 12)?.toUpperCase() || null,
    linked,
    saleEventId: saleEvent ? safeString(saleEvent.id, 120) : null,
    saleScenarioId: saleScenarioId && SCENARIO_ID_PATTERN.test(saleScenarioId) ? saleScenarioId : null,
    // Sample disputes never exist in Braintree, so they are never actionable.
    actionable: linked && !sample && disputeStatus === 'open',
  };
}

// The newest row for each dispute, up to MAX_ACTIVITY_EVENTS, newest first.
function disputeActivityRows(events, gatewayMerchantId) {
  const currentGateway = nonEmptyString(gatewayMerchantId);
  if (!currentGateway || !Array.isArray(events)) return [];

  const seenDisputes = new Set();
  const rows = [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (rows.length >= MAX_ACTIVITY_EVENTS) break;
    const event = events[index];
    if (!isDisputeRecord(event, currentGateway)) continue;

    const disputeId = nonEmptyString(event.disputeId);
    if (seenDisputes.has(disputeId)) continue;
    seenDisputes.add(disputeId);
    rows.push(disputeActivityRow(event, events, currentGateway));
  }
  return rows;
}

module.exports = {
  MAX_ACTIVITY_EVENTS,
  SUPPORTED_WEBHOOK_KINDS,
  activityEvent,
  appendWebhookEvent,
  disputeActivityRows,
  explainWebhookKind,
  summarizeWebhookNotification,
  WEBHOOK_EXPLANATIONS,
};
