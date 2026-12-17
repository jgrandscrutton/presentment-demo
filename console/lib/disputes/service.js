'use strict';

// Disputes page service: dispute status, the activity rows and the sample
// notifications. The accept, evidence and finalise actions live in
// disputes/actions.js and the Disputes API check in disputes/check.js; both are
// re-exported here so routes/disputes.js and the tests keep one import path.
// Every status read re-reads the dispute from Braintree and passes the trusted
// context from disputes/authority.js. Disputes API discovery lives in
// disputes/discovery.js.

const crypto = require('node:crypto');

const { ApiProblem, logUnexpectedError } = require('../http');
const { readCatalogState } = require('../catalog-access');
const { requireCatalogState } = require('../root-events');
const {
  SUPPORTED_WEBHOOK_KINDS,
  appendWebhookEvent,
  disputeActivityRows,
  summarizeWebhookNotification,
} = require('../webhooks/events');
const { actionState, safeDisputeSummary } = require('./summary');
const { findLiveDispute, hasSubmittedEvidence, requireDisputeContext } = require('./authority');
const { disputeScenarioContext } = require('./presets');
const { runDisputeAction } = require('./actions');
const {
  MAX_CHECKED_TRANSACTIONS,
  recentLinkedTransactions,
  runDisputeCheck,
} = require('./check');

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
    logUnexpectedError(logger, 'Dispute status error:', error);
    throw error;
  }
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
  getDisputeStatus,
  recentLinkedTransactions,
  runDisputeAction,
  runDisputeCheck,
  runSampleWebhook,
};
