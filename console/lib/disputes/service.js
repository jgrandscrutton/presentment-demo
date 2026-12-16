'use strict';

const crypto = require('node:crypto');

const { ApiProblem, normalizeStatus } = require('../http');
const { activeAccount, readCatalogState } = require('../catalog-access');
const { requireCatalogState } = require('../root-events');
const {
  SUPPORTED_WEBHOOK_KINDS,
  appendWebhookEvent,
  disputeActivityRows,
  summarizeWebhookNotification,
} = require('../webhooks/events');
const { actionState, safeDisputeSummary } = require('./summary');
const { findLiveDispute, requireDisputeContext } = require('./authority');
const { appendDisputeSearchResult } = require('./discovery');
const { disputeScenarioContext } = require('./presets');

const ACTIONS = new Set(['accept', 'evidence', 'finalize']);
const MAX_EVIDENCE_LENGTH = 4000;
// Each recent transaction costs one read-only Braintree search, so one check
// is bounded to this many transactions.
const MAX_CHECKED_TRANSACTIONS = 10;

function validateActionInput(action, rawBody) {
  const body = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? rawBody
    : {};
  const allowedFields = action === 'evidence' ? new Set(['evidence']) : new Set(['confirm']);
  const unexpected = Object.keys(body).filter((key) => !allowedFields.has(key));
  if (unexpected.length > 0) {
    throw new ApiProblem(
      400,
      'UNEXPECTED_ACTION_INPUT',
      'Dispute and merchant account identifiers are resolved from the signed webhook event.'
    );
  }

  if (action === 'accept' || action === 'finalize') {
    if (body.confirm !== true) {
      throw new ApiProblem(
        400,
        'CONFIRMATION_REQUIRED',
        `Explicit confirmation is required before ${action === 'accept' ? 'accepting' : 'finalising'} a dispute.`
      );
    }
    return {};
  }

  const evidence = typeof body.evidence === 'string' ? body.evidence.trim() : '';
  if (evidence === '' || evidence.length > MAX_EVIDENCE_LENGTH) {
    throw new ApiProblem(
      400,
      'INVALID_EVIDENCE',
      `Evidence must contain between 1 and ${MAX_EVIDENCE_LENGTH} characters.`
    );
  }
  return { evidence };
}

function appendActionAudit(store, context, action, liveDispute, success) {
  const summary = safeDisputeSummary(liveDispute);
  return store.append({
    type: 'dispute_action',
    stage: 4,
    action,
    endpoint: `disputes/${action}`,
    scenarioId: context.root.scenarioId,
    intent: context.root.intent,
    resolvedMerchantAccountId: context.merchantAccountId,
    responseMerchantAccountId: summary.merchantAccountId || context.merchantAccountId,
    verified:
      (!summary.merchantAccountId || summary.merchantAccountId === context.merchantAccountId) &&
      (!summary.transactionId || summary.transactionId === context.transactionId),
    amount: summary.amountDisputed || context.event.amount || null,
    currency: summary.currency || context.currency,
    outcome: success ? 'succeeded' : 'failed',
    transactionStatus: null,
    braintreeId: context.transactionId,
    originalBraintreeId: context.transactionId,
    relatedEventId: context.event.id,
    disputeId: context.disputeId,
    disputeStatus: summary.status,
    disputeReason: summary.reason || context.event.disputeReason || null,
    request: {
      action,
      ...(action === 'evidence' ? { evidenceProvided: true } : {}),
    },
    response: { success: Boolean(success), dispute: summary },
  });
}

// True when this app recorded a successful text evidence submission for the
// dispute. Finalising is refused without one, so a reload keeps the same answer.
function hasSubmittedEvidence(store, disputeId) {
  if (typeof disputeId !== 'string' || disputeId === '') return false;
  return store.list().some((event) =>
    event?.type === 'dispute_action' &&
    event.action === 'evidence' &&
    event.outcome === 'succeeded' &&
    event.disputeId === disputeId
  );
}

// Dispute rows for the activity panel. Uses the catalog gateway identity when
// the catalog is healthy, otherwise an empty list.
function activityRows(service, store) {
  const state = readCatalogState(service);
  const gatewayMerchantId = state?.status === 'ok' ? state.gatewayMerchantId : null;
  return disputeActivityRows(store.list(), gatewayMerchantId);
}

async function getDisputeStatus({ gateway, catalog, store, logger, eventId }) {
  try {
    const context = requireDisputeContext(eventId, catalog(), store);
    const dispute = await findLiveDispute(gateway(), context);
    return {
      success: true,
      eventId: context.event.id,
      dispute: safeDisputeSummary(dispute),
      actions: actionState(dispute, {
        evidenceSubmitted: hasSubmittedEvidence(store, context.disputeId),
      }),
    };
  } catch (error) {
    if (!(error instanceof ApiProblem)) {
      logger.error('Dispute status error:', error?.name ?? 'Error');
    }
    throw error;
  }
}

// Runs accept, evidence or finalize for a dispute webhook event. Returns the
// success payload; every failure is thrown as an ApiProblem or the raw error.
// `locks` is the router-scoped Set of in-flight gateway dispute keys.
async function runDisputeAction({ gateway, catalog, store, logger, locks, eventId, rawAction, body }) {
  let context;
  let action;
  let operationRequested = false;
  let operationConfirmed = false;
  let actionLockKey = null;
  let actionLockAcquired = false;
  try {
    action = normalizeStatus(rawAction);
    if (!ACTIONS.has(action)) {
      throw new ApiProblem(
        404,
        'ACTION_NOT_FOUND',
        'Choose accept, evidence, or finalize.'
      );
    }
    const input = validateActionInput(action, body);
    context = requireDisputeContext(eventId, catalog(), store);
    // Refused locally, before any Braintree call, until this app has added evidence.
    if (action === 'finalize' && !hasSubmittedEvidence(store, context.disputeId)) {
      throw new ApiProblem(
        409,
        'ACTION_NOT_ALLOWED',
        'Add text evidence to this dispute before finalising it.'
      );
    }
    // Webhook retries and status transitions can create more than one local
    // event for the same Braintree dispute. Lock the gateway identity rather
    // than the selected event so those aliases cannot mutate concurrently.
    actionLockKey = JSON.stringify([
      context.gatewayMerchantId,
      context.disputeId,
    ]);
    if (locks.has(actionLockKey)) {
      throw new ApiProblem(
        409,
        'DISPUTE_ACTION_IN_PROGRESS',
        'Another action for this dispute is still in progress. Wait for its live status before trying anything else.',
        { retrySafe: true }
      );
    }
    locks.add(actionLockKey);
    actionLockAcquired = true;
    const client = gateway();
    const before = await findLiveDispute(client, context);
    const actions = actionState(before, {
      evidenceSubmitted: hasSubmittedEvidence(store, context.disputeId),
    });
    if (!actions[action]?.allowed) {
      throw new ApiProblem(
        409,
        'ACTION_NOT_ALLOWED',
        actions[action]?.reason || 'That dispute action is unavailable.',
        { dispute: safeDisputeSummary(before), actions }
      );
    }

    const request = {
      disputeId: context.disputeId,
      merchantAccountId: context.merchantAccountId,
    };
    operationRequested = true;
    let result;
    if (action === 'accept') result = await client.acceptDispute(request);
    if (action === 'evidence') {
      result = await client.addDisputeTextEvidence({
        ...request,
        content: input.evidence,
      });
    }
    if (action === 'finalize') result = await client.finalizeDispute(request);

    if (result?.success === false) {
      try {
        appendActionAudit(store, context, action, before, false);
      } catch (auditError) {
        logger.error('Dispute action audit error (failed action):', auditError?.name ?? 'Error');
      }
      throw new ApiProblem(
        422,
        'BRAINTREE_DISPUTE_ACTION_FAILED',
        result.message || 'Braintree did not complete the dispute action.'
      );
    }
    if (result?.success !== true) {
      throw new Error('Braintree returned no explicit dispute-action result.');
    }
    operationConfirmed = true;

    const after = await findLiveDispute(client, context);
    let auditEventId = null;
    let audit = { persisted: true };
    try {
      auditEventId = appendActionAudit(store, context, action, after, true).id;
    } catch (auditError) {
      logger.error('Dispute action audit error:', auditError?.name ?? 'Error');
      audit = {
        persisted: false,
        warning:
          'Braintree returned a result, but the local audit event could not be saved. Do not retry; inspect the Sandbox Control Panel.',
      };
    }

    // Evidence that just succeeded is audited above, so it counts as submitted.
    const evidenceSubmitted = action === 'evidence' || hasSubmittedEvidence(store, context.disputeId);
    return {
      success: true,
      action,
      dispute: safeDisputeSummary(after),
      actions: actionState(after, { evidenceSubmitted }),
      auditEventId,
      audit,
      // A confirmed gateway mutation is never safe to replay automatically,
      // even when the local audit write succeeded.
      retrySafe: false,
    };
  } catch (error) {
    if (!(error instanceof ApiProblem)) {
      logger.error('Dispute action error:', error?.name ?? 'Error');
    }
    if (operationConfirmed && context) {
      throw new ApiProblem(
        502,
        'BRAINTREE_ACTION_OUTCOME_UNVERIFIED',
        'Braintree completed the dispute action, but its live result could not be verified. Do not retry; inspect the Sandbox Control Panel first.',
        { retrySafe: false, action, relatedEventId: context.event.id }
      );
    }
    if (!(error instanceof ApiProblem) && operationRequested && context) {
      throw new ApiProblem(
        502,
        'BRAINTREE_ACTION_OUTCOME_UNKNOWN',
        'The dispute action outcome is unknown. Do not retry; inspect the Sandbox Control Panel first.',
        { retrySafe: false, action, relatedEventId: context.event.id }
      );
    }
    throw error;
  } finally {
    if (actionLockAcquired) locks.delete(actionLockKey);
  }
}

// Recent verified transactions on the current gateway, newest first, that sit
// on an active merchant account. Each transaction appears once.
function recentLinkedTransactions({ store, service, gatewayMerchantId }) {
  const events = store.list();
  const seen = new Set();
  const candidates = [];
  let inactiveAccounts = 0;
  for (let index = events.length - 1; index >= 0 && candidates.length < MAX_CHECKED_TRANSACTIONS; index -= 1) {
    const root = events[index];
    if (
      root?.type !== 'transaction' ||
      root.relatedEventId ||
      root.verified !== true ||
      root.gatewayMerchantId !== gatewayMerchantId
    ) {
      continue;
    }
    const transactionId = typeof root.braintreeId === 'string' ? root.braintreeId.trim() : '';
    const merchantAccountId = root.responseMerchantAccountId || root.resolvedMerchantAccountId;
    if (
      transactionId === '' ||
      typeof merchantAccountId !== 'string' ||
      root.resolvedMerchantAccountId !== root.responseMerchantAccountId ||
      seen.has(transactionId)
    ) {
      continue;
    }
    seen.add(transactionId);
    if (!activeAccount(service, merchantAccountId)) {
      inactiveAccounts += 1;
      continue;
    }
    candidates.push({ root, transactionId, merchantAccountId: merchantAccountId.trim() });
  }
  return { candidates, inactiveAccounts };
}

/**
 * "Check for disputes now": asks the Disputes API about each recent verified
 * sale (read-only dispute search) and records what it finds, so the inbox does
 * not depend on the webhook tunnel. Failures on single transactions are counted,
 * not thrown, unless every search fails.
 */
async function runDisputeCheck({ gateway, catalog, store, logger }) {
  const { state } = requireCatalogState(catalog(), {
    requireGatewayString: true,
    message: 'Merchant account discovery is unavailable. Refresh the gateway catalog first.',
  });
  const { candidates, inactiveAccounts } = recentLinkedTransactions({
    store,
    service: catalog(),
    gatewayMerchantId: state.gatewayMerchantId,
  });
  const client = gateway();
  // A dispute already in the inbox (from a webhook or an earlier check) is a
  // status update when it is recorded again; anything else is new.
  const knownDisputeIds = new Set(
    store
      .list()
      .filter((event) => event?.gatewayMerchantId === state.gatewayMerchantId && typeof event.disputeId === 'string')
      .map((event) => event.disputeId)
  );
  let searched = 0;
  let failedSearches = 0;
  let found = 0;
  let recorded = 0;
  let newDisputes = 0;
  let statusUpdates = 0;
  for (const candidate of candidates) {
    try {
      const disputes = await client.searchDisputes({
        transactionId: candidate.transactionId,
        merchantAccountId: candidate.merchantAccountId,
      });
      searched += 1;
      for (const dispute of disputes) {
        if (!dispute) continue;
        found += 1;
        const appended = appendDisputeSearchResult(store, {
          dispute,
          root: candidate.root,
          gatewayMerchantId: state.gatewayMerchantId,
        });
        if (!appended) continue;
        recorded += 1;
        const disputeId = safeDisputeSummary(dispute).id;
        if (knownDisputeIds.has(disputeId)) statusUpdates += 1;
        else newDisputes += 1;
        knownDisputeIds.add(disputeId);
      }
    } catch (error) {
      failedSearches += 1;
      if (!(error instanceof ApiProblem)) {
        logger.error('Dispute check search error:', error?.name ?? 'Error');
      }
    }
  }
  if (candidates.length > 0 && searched === 0) {
    throw new ApiProblem(
      502,
      'BRAINTREE_DISPUTE_SEARCH_FAILED',
      'Braintree did not answer the dispute check. Wait a moment and try again.',
      { retrySafe: true }
    );
  }

  return {
    success: true,
    checkedAt: new Date().toISOString(),
    checkedTransactions: candidates.length,
    skippedInactiveAccounts: inactiveAccounts,
    failedSearches,
    found,
    recorded,
    newDisputes,
    statusUpdates,
  };
}

// Sample notifications: built locally by the Braintree SDK, then parsed by the
// same SDK signature check and recorded through the webhook recorder. Their
// IDs are invented, so the event carries `sample: true` and stays read-only.
async function runSampleWebhook({ gateway, catalog, store, kind, randomHex = () => crypto.randomBytes(4).toString('hex') }) {
  if (typeof kind !== 'string' || !SUPPORTED_WEBHOOK_KINDS.has(kind)) {
    throw new ApiProblem(
      400,
      'SAMPLE_KIND_UNSUPPORTED',
      'Choose one of the sample notifications listed on this page.'
    );
  }
  const { state } = requireCatalogState(catalog(), {
    requireGatewayString: true,
    message: 'Merchant account discovery is unavailable. Refresh the gateway catalog first.',
  });
  const client = gateway();
  const idPrefix = kind.startsWith('dispute_') ? 'sample-dispute' : 'sample-subscription';
  const sampleId = `${idPrefix}-${randomHex()}`;
  const signed = client.createSampleWebhookSignature({ kind, id: sampleId });
  const notification = await client.parseWebhookNotification(signed);
  const summary = summarizeWebhookNotification(notification);
  if (summary.kind !== kind || !summary.entityId || !summary.webhookTimestamp) {
    throw new ApiProblem(
      502,
      'SAMPLE_WEBHOOK_INVALID',
      'The sample notification could not be read back, so nothing was recorded.'
    );
  }
  // The SDK's sample dispute is in US dollars. Show it in the home currency so a
  // sample never reads as a dollar case next to the store's own sales.
  const homeCurrency = disputeScenarioContext(catalog()).homeCurrency;
  if (summary.dispute && homeCurrency) {
    summary.dispute = { ...summary.dispute, currency: homeCurrency };
  }
  const appended = appendWebhookEvent(store, summary, state.gatewayMerchantId, { sample: true });
  return {
    success: true,
    sample: true,
    kind,
    sampleId,
    eventId: appended?.id ?? null,
    recorded: appended !== null,
  };
}

module.exports = {
  MAX_CHECKED_TRANSACTIONS,
  activityRows,
  appendActionAudit,
  getDisputeStatus,
  hasSubmittedEvidence,
  recentLinkedTransactions,
  runDisputeAction,
  runDisputeCheck,
  runSampleWebhook,
  validateActionInput,
};
