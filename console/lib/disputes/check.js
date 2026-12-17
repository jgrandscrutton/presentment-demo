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

// The disputes already recorded on this gateway. A dispute found again is a status
// update; anything else is new.
function knownDisputeIdsFor(store, gatewayMerchantId) {
  return new Set(
    store
      .list()
      .filter((event) => event?.gatewayMerchantId === gatewayMerchantId && typeof event.disputeId === 'string')
      .map((event) => event.disputeId)
  );
}

// Records each dispute that a search returned, counting what was found and what
// was new in the tally.
function recordSearchResults({ store, disputes, candidate, gatewayMerchantId, knownDisputeIds, tally }) {
  for (const dispute of disputes) {
    if (!dispute) continue;
    tally.found += 1;
    const appended = appendDisputeSearchResult(store, {
      dispute,
      root: candidate.root,
      gatewayMerchantId,
    });
    if (!appended) continue;
    tally.recorded += 1;
    const disputeId = safeDisputeSummary(dispute).id;
    if (knownDisputeIds.has(disputeId)) tally.statusUpdates += 1;
    else tally.newDisputes += 1;
    knownDisputeIds.add(disputeId);
  }
}

// One read-only dispute search for one transaction. A failure is counted and
// logged, and the check carries on with the next transaction.
async function searchTransaction({ client, store, logger, candidate, gatewayMerchantId, knownDisputeIds, tally }) {
  try {
    const disputes = await client.searchDisputes({
      transactionId: candidate.transactionId,
      merchantAccountId: candidate.merchantAccountId,
    });
    tally.searched += 1;
    recordSearchResults({ store, disputes, candidate, gatewayMerchantId, knownDisputeIds, tally });
  } catch (error) {
    tally.failedSearches += 1;
    logUnexpectedError(logger, 'Dispute check search error:', error);
  }
}

// The check fails only when there were transactions to search and none answered.
function assertSomeSearchAnswered(candidates, tally) {
  if (candidates.length > 0 && tally.searched === 0) {
    throw new ApiProblem(
      502,
      'BRAINTREE_DISPUTE_SEARCH_FAILED',
      'Braintree did not answer the dispute check. Wait a moment and try again.',
      { retrySafe: true }
    );
  }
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
  const gatewayMerchantId = state.gatewayMerchantId;
  const { candidates, inactiveAccounts } = recentLinkedTransactions({
    store,
    service: catalog(),
    gatewayMerchantId,
  });
  const client = gateway();
  const knownDisputeIds = knownDisputeIdsFor(store, gatewayMerchantId);
  const tally = {
    searched: 0,
    failedSearches: 0,
    found: 0,
    recorded: 0,
    newDisputes: 0,
    statusUpdates: 0,
  };

  for (const candidate of candidates) {
    await searchTransaction({
      client,
      store,
      logger,
      candidate,
      gatewayMerchantId,
      knownDisputeIds,
      tally,
    });
  }
  assertSomeSearchAnswered(candidates, tally);

  return {
    success: true,
    checkedAt: new Date().toISOString(),
    checkedTransactions: candidates.length,
    skippedInactiveAccounts: inactiveAccounts,
    failedSearches: tally.failedSearches,
    found: tally.found,
    recorded: tally.recorded,
    newDisputes: tally.newDisputes,
    statusUpdates: tally.statusUpdates,
  };
}

module.exports = {
  MAX_CHECKED_TRANSACTIONS,
  recentLinkedTransactions,
  runDisputeCheck,
};
