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

function resolveAction(rawAction) {
  const action = normalizeStatus(rawAction);
  if (!ACTIONS.has(action)) {
    throw new ApiProblem(
      404,
      'ACTION_NOT_FOUND',
      'Choose accept, evidence, or finalize.'
    );
  }
  return action;
}

// Refused locally, before any Braintree call, until this app has added evidence.
function assertFinalizeHasEvidence(store, action, context) {
  if (action === 'finalize' && !hasSubmittedEvidence(store, context.disputeId)) {
    throw new ApiProblem(
      409,
      'ACTION_NOT_ALLOWED',
      'Add text evidence to this dispute before finalising it.'
    );
  }
}

// Webhook retries and status transitions can create more than one local event for
// the same Braintree dispute. Lock the gateway identity rather than the selected
// event so those aliases cannot mutate concurrently. Returns the lock key.
function acquireActionLock(locks, context) {
  const lockKey = JSON.stringify([context.gatewayMerchantId, context.disputeId]);
  if (locks.has(lockKey)) {
    throw new ApiProblem(
      409,
      'DISPUTE_ACTION_IN_PROGRESS',
      'Another action for this dispute is still in progress. Wait for its live status before trying anything else.',
      { retrySafe: true }
    );
  }
  locks.add(lockKey);
  return lockKey;
}

function assertActionAllowed(action, before, actions) {
  if (!actions[action]?.allowed) {
    throw new ApiProblem(
      409,
      'ACTION_NOT_ALLOWED',
      actions[action]?.reason || 'That dispute action is unavailable.',
      { dispute: safeDisputeSummary(before), actions }
    );
  }
}

function requestDisputeAction(client, action, context, input) {
  const request = {
    disputeId: context.disputeId,
    merchantAccountId: context.merchantAccountId,
  };
  if (action === 'accept') return client.acceptDispute(request);
  if (action === 'evidence') {
    return client.addDisputeTextEvidence({
      ...request,
      content: input.evidence,
    });
  }
  return client.finalizeDispute(request);
}

// Audits a refused gateway result as a failed action, then raises the failure.
function throwFailedAction({ store, logger, context, action, before, result }) {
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

// The success answer, after the live dispute has been re-read and audited.
function completedActionPayload({ store, logger, context, action, after }) {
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
}

// The steps of one action. `attempt` records how far it got, so that a failure
// can say whether Braintree may already have changed the dispute.
async function performDisputeAction({
  gateway,
  catalog,
  store,
  logger,
  locks,
  eventId,
  rawAction,
  body,
  attempt,
}) {
  attempt.action = resolveAction(rawAction);
  const input = validateActionInput(attempt.action, body);
  attempt.context = requireDisputeContext(eventId, catalog(), store);
  assertFinalizeHasEvidence(store, attempt.action, attempt.context);

  attempt.lockKey = acquireActionLock(locks, attempt.context);
  attempt.lockAcquired = true;

  const client = gateway();
  const before = await findLiveDispute(client, attempt.context);
  const actions = actionState(before, {
    evidenceSubmitted: hasSubmittedEvidence(store, attempt.context.disputeId),
  });
  assertActionAllowed(attempt.action, before, actions);

  attempt.requested = true;
  const result = await requestDisputeAction(client, attempt.action, attempt.context, input);
  if (result?.success === false) {
    throwFailedAction({
      store,
      logger,
      context: attempt.context,
      action: attempt.action,
      before,
      result,
    });
  }
  if (result?.success !== true) {
    throw new Error('Braintree returned no explicit dispute-action result.');
  }
  attempt.confirmed = true;

  const after = await findLiveDispute(client, attempt.context);
  return completedActionPayload({
    store,
    logger,
    context: attempt.context,
    action: attempt.action,
    after,
  });
}

// Logs an unexpected error and returns the error to throw. Once Braintree may have
// changed the dispute, the failure says so and never suggests a retry.
function describeActionFailure(error, attempt, logger) {
  logUnexpectedError(logger, 'Dispute action error:', error);
  if (attempt.confirmed && attempt.context) {
    return new ApiProblem(
      502,
      'BRAINTREE_ACTION_OUTCOME_UNVERIFIED',
      'Braintree completed the dispute action, but its live result could not be verified. Do not retry; inspect the Sandbox Control Panel first.',
      { retrySafe: false, action: attempt.action, relatedEventId: attempt.context.event.id }
    );
  }
  if (!(error instanceof ApiProblem) && attempt.requested && attempt.context) {
    return new ApiProblem(
      502,
      'BRAINTREE_ACTION_OUTCOME_UNKNOWN',
      'The dispute action outcome is unknown. Do not retry; inspect the Sandbox Control Panel first.',
      { retrySafe: false, action: attempt.action, relatedEventId: attempt.context.event.id }
    );
  }
  return error;
}

// Runs accept, evidence or finalize for a dispute webhook event. Returns the
// success payload; every failure is thrown as an ApiProblem or the raw error.
// `locks` is the router-scoped Set of in-flight gateway dispute keys.
async function runDisputeAction({ gateway, catalog, store, logger, locks, eventId, rawAction, body }) {
  const attempt = {
    action: null,
    context: null,
    requested: false,
    confirmed: false,
    lockKey: null,
    lockAcquired: false,
  };
  try {
    // The lock is released only after the action has settled, so `return await`.
    return await performDisputeAction({
      gateway,
      catalog,
      store,
      logger,
      locks,
      eventId,
      rawAction,
      body,
      attempt,
    });
  } catch (error) {
    throw describeActionFailure(error, attempt, logger);
  } finally {
    if (attempt.lockAcquired) locks.delete(attempt.lockKey);
  }
}

module.exports = {
  runDisputeAction,
};
