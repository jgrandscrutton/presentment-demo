'use strict';

// The three dispute actions (accept, add text evidence, finalise). Each one
// re-reads the dispute from Braintree, checks it against the trusted context
// from disputes/authority.js and writes a local audit event. Used by
// disputes/service.js, which routes/disputes.js calls.

const { ApiProblem, logUnexpectedError, normalizeStatus } = require('../http');
const { recordAuditEvent } = require('../audit/record-audit');
const {
  findLiveDispute,
  hasSubmittedEvidence,
  requireDisputeContext,
} = require('./authority');
const { actionState, safeDisputeSummary } = require('./summary');

const ACTIONS = new Set(['accept', 'evidence', 'finalize']);
const MAX_EVIDENCE_LENGTH = 4000;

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
    const { auditEventId, audit } = recordAuditEvent(
      logger,
      'Dispute action audit error:',
      () => appendActionAudit(store, context, action, after, true),
      'Braintree returned a result, but the local audit event could not be saved. Do not retry; inspect the Sandbox Control Panel.'
    );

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
    logUnexpectedError(logger, 'Dispute action error:', error);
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

module.exports = {
  runDisputeAction,
};
