'use strict';

// Search, find, accept, evidence and finalize operations for Braintree disputes.
// Each operation checks the merchant account against the catalog before the
// Braintree call and checks that the returned dispute belongs to that account.
// Used through ./client.js.

const { assertReturnedDisputeRoute } = require('./ownership');
const {
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
  requireTransactionId,
} = require('./validation');

// The dispute ID is checked first, then the merchant account; `operation` labels
// the error message.
function resolveDisputeTarget({ disputeId, merchantAccountId } = {}, operation) {
  return {
    disputeId: requireIdentifier(disputeId, 'disputeId', operation),
    merchantAccountId: requireMerchantAccountId(merchantAccountId, operation),
  };
}

// Text evidence is a plain string unless a category or sequence number is given.
function buildTextEvidence({ content, category, sequenceNumber }) {
  if (category === undefined && sequenceNumber === undefined) return content;

  const evidence = { content };
  if (category !== undefined) {
    evidence.category = requireIdentifier(category, 'category', 'Dispute text evidence');
  }
  if (sequenceNumber !== undefined) evidence.sequenceNumber = sequenceNumber;
  return evidence;
}

// Search results must be an array, and every dispute must belong to the requested
// transaction and merchant account, or the whole search fails.
function assertSearchResults(disputes, { transactionId, merchantAccountId }) {
  if (!Array.isArray(disputes)) {
    throw new TypeError('Braintree dispute search returned an unexpected result');
  }

  for (const dispute of disputes) {
    assertReturnedDisputeRoute(dispute, {
      disputeId: dispute?.id ?? null,
      merchantAccountId,
      requireDispute: true,
    });
    const linkedTransactionId = dispute?.transactionDetails?.id ?? dispute?.transaction?.id ?? null;
    if (linkedTransactionId !== null && linkedTransactionId !== transactionId) {
      throw new TypeError('Braintree dispute search returned a dispute for another transaction');
    }
  }
}

function createDisputeOperations({ gateway, validateMerchantAccountId }) {
  // Runs the SDK search with the criteria callback and resolves with its results.
  function runDisputeSearch(search, { transactionId, merchantAccountId }) {
    return new Promise((resolve, reject) => {
      search.call(
        gateway.dispute,
        (criteria) => {
          criteria.transactionId().is(transactionId);
          criteria.merchantAccountId().in([merchantAccountId]);
        },
        (error, results) => (error ? reject(error) : resolve(results))
      );
    });
  }

  /**
   * Read-only dispute search for one transaction on one merchant account.
   * Braintree's dispute search filters transactionId with an exact match, so
   * callers search per transaction.
   */
  async function searchDisputes({ transactionId, merchantAccountId } = {}) {
    const resolvedTransactionId = requireTransactionId(transactionId, 'Dispute search');
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute search'
    );
    const search = requireOperation('dispute search', gateway?.dispute?.search);

    validateMerchantAccountId(resolvedMerchantAccountId);
    const disputes = await runDisputeSearch(search, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
    });
    assertSearchResults(disputes, {
      transactionId: resolvedTransactionId,
      merchantAccountId: resolvedMerchantAccountId,
    });
    return disputes;
  }

  async function findDispute(input = {}) {
    const target = resolveDisputeTarget(input, 'Dispute lookup');
    const find = requireOperation('dispute lookup', gateway?.dispute?.find);

    validateMerchantAccountId(target.merchantAccountId);
    const result = await find.call(gateway.dispute, target.disputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: target.disputeId,
      merchantAccountId: target.merchantAccountId,
      requireDispute: true,
    });
    return result;
  }

  // Every mutation re-reads the dispute first, so it only acts on a dispute that
  // belongs to the selected account.
  async function acceptDispute(input = {}) {
    const target = resolveDisputeTarget(input, 'Dispute acceptance');
    const accept = requireOperation('dispute acceptance', gateway?.dispute?.accept);

    await findDispute(target);
    const result = await accept.call(gateway.dispute, target.disputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: target.disputeId,
      merchantAccountId: target.merchantAccountId,
      requireDispute: result?.success === true,
    });
    return result;
  }

  async function addDisputeTextEvidence({
    disputeId,
    merchantAccountId,
    content,
    category,
    sequenceNumber,
  } = {}) {
    const target = resolveDisputeTarget({ disputeId, merchantAccountId }, 'Dispute text evidence');
    const resolvedContent = requireIdentifier(content, 'content', 'Dispute text evidence');
    const addTextEvidence = requireOperation(
      'dispute text evidence',
      gateway?.dispute?.addTextEvidence
    );

    const evidence = buildTextEvidence({ content: resolvedContent, category, sequenceNumber });
    await findDispute(target);
    return addTextEvidence.call(gateway.dispute, target.disputeId, evidence);
  }

  async function finalizeDispute(input = {}) {
    const target = resolveDisputeTarget(input, 'Dispute finalization');
    const finalize = requireOperation('dispute finalization', gateway?.dispute?.finalize);

    await findDispute(target);
    const result = await finalize.call(gateway.dispute, target.disputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: target.disputeId,
      merchantAccountId: target.merchantAccountId,
    });
    return result;
  }

  return {
    findDispute,
    searchDisputes,
    acceptDispute,
    addDisputeTextEvidence,
    finalizeDispute,
  };
}

module.exports = {
  createDisputeOperations,
};
