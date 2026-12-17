'use strict';

// "Check for disputes now": asks the Disputes API about each recent verified sale
// (a read-only search) and records what it finds, so the inbox does not depend on
// the webhook tunnel. Used by disputes/service.js, which routes/disputes.js calls.

const { ApiProblem, logUnexpectedError } = require('../http');
const { activeAccount } = require('../catalog-access');
const { requireCatalogState } = require('../root-events');
const { appendDisputeSearchResult } = require('./discovery');
const { safeDisputeSummary } = require('./summary');

// Each recent transaction costs one read-only Braintree search, so one check
// is bounded to this many transactions.
const MAX_CHECKED_TRANSACTIONS = 10;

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
      logUnexpectedError(logger, 'Dispute check search error:', error);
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

module.exports = {
  MAX_CHECKED_TRANSACTIONS,
  recentLinkedTransactions,
  runDisputeCheck,
};
