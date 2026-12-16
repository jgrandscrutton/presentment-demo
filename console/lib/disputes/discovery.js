'use strict';

// Disputes API results: the row built from one dispute the search returned, and
// the once-per-dispute record that stores it. Used by disputes/service.js.

const { normalizeStatus } = require('../http');
const { currencyCodeOrNull, safeDisputeSummary } = require('./summary');

const DISPUTE_SEARCH_TYPE = 'dispute_search';

/**
 * Builds the persisted row for a dispute returned by the Disputes API. The row
 * is linked (verified) only when the dispute agrees with the local transaction
 * it was searched from: same transaction, same merchant account and, when
 * Braintree returns one, the same currency. Anything else stays read-only.
 */
function disputeSearchEvent({ dispute, root, gatewayMerchantId }) {
  const summary = safeDisputeSummary(dispute);
  const transactionId = typeof root.braintreeId === 'string' ? root.braintreeId.trim() : '';
  const rootAccountId = root.responseMerchantAccountId || root.resolvedMerchantAccountId || null;
  const rootCurrency = currencyCodeOrNull(root.currency || root.intent?.currency);
  const linkedTransactionId = summary.transactionId || transactionId;
  const verified = Boolean(
    summary.id &&
    transactionId &&
    linkedTransactionId === transactionId &&
    rootAccountId &&
    summary.merchantAccountId === rootAccountId &&
    (summary.currency === null || currencyCodeOrNull(summary.currency) === rootCurrency)
  );

  return {
    type: DISPUTE_SEARCH_TYPE,
    source: 'disputes_api',
    endpoint: 'braintree-dispute-search',
    scenarioId: 'dispute-search',
    gatewayMerchantId,
    disputeId: summary.id,
    disputeStatus: normalizeStatus(summary.status) || null,
    disputeReason: summary.reason,
    braintreeId: transactionId,
    relatedEventId: root.id,
    resolvedMerchantAccountId: root.resolvedMerchantAccountId || null,
    responseMerchantAccountId: root.responseMerchantAccountId || null,
    verified,
    amount: summary.amountDisputed,
    currency: summary.currency || rootCurrency,
    outcome: normalizeStatus(summary.status) || 'unknown',
    request: { source: 'disputes_api', transactionIdFilter: true },
    response: summary,
  };
}

/**
 * Records a Disputes API result once per dispute, status and transaction, so
 * repeated checks do not fill the log with copies.
 */
function appendDisputeSearchResult(store, { dispute, root, gatewayMerchantId }) {
  const event = disputeSearchEvent({ dispute, root, gatewayMerchantId });
  if (!event.disputeId) return null;
  return store.appendIfAbsent(event, (candidate) =>
    candidate.type === DISPUTE_SEARCH_TYPE &&
    candidate.gatewayMerchantId === event.gatewayMerchantId &&
    candidate.disputeId === event.disputeId &&
    candidate.disputeStatus === event.disputeStatus &&
    candidate.braintreeId === event.braintreeId
  );
}

module.exports = {
  appendDisputeSearchResult,
  disputeSearchEvent,
};
