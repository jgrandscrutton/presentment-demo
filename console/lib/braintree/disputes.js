'use strict';

// Search, find, accept, evidence and finalize operations for Braintree disputes.
// Wired up by ./client.js.

const { assertReturnedDisputeRoute } = require('./ownership');
const {
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
  requireTransactionId,
} = require('./validation');

function createDisputeOperations({ gateway, validateMerchantAccountId }) {
  /**
   * Read-only dispute search for one transaction on one merchant account.
   * Braintree's dispute search filters transactionId with an exact match, so
   * callers search per transaction. Every returned dispute must belong to the
   * requested transaction and merchant account, or the whole search fails.
   */
  async function searchDisputes({ transactionId, merchantAccountId } = {}) {
    const resolvedTransactionId = requireTransactionId(transactionId, 'Dispute search');
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute search'
    );
    const search = requireOperation('dispute search', gateway?.dispute?.search);

    validateMerchantAccountId(resolvedMerchantAccountId);
    const disputes = await new Promise((resolve, reject) => {
      search.call(
        gateway.dispute,
        (criteria) => {
          criteria.transactionId().is(resolvedTransactionId);
          criteria.merchantAccountId().in([resolvedMerchantAccountId]);
        },
        (error, results) => (error ? reject(error) : resolve(results))
      );
    });
    if (!Array.isArray(disputes)) {
      throw new TypeError('Braintree dispute search returned an unexpected result');
    }
    for (const dispute of disputes) {
      assertReturnedDisputeRoute(dispute, {
        disputeId: dispute?.id ?? null,
        merchantAccountId: resolvedMerchantAccountId,
        requireDispute: true,
      });
      const linkedTransactionId = dispute?.transactionDetails?.id ?? dispute?.transaction?.id ?? null;
      if (linkedTransactionId !== null && linkedTransactionId !== resolvedTransactionId) {
        throw new TypeError('Braintree dispute search returned a dispute for another transaction');
      }
    }
    return disputes;
  }

  async function findDispute({ disputeId, merchantAccountId } = {}) {
    const resolvedDisputeId = requireIdentifier(
      disputeId,
      'disputeId',
      'Dispute lookup'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute lookup'
    );
    const find = requireOperation('dispute lookup', gateway?.dispute?.find);

    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = await find.call(gateway.dispute, resolvedDisputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
      requireDispute: true,
    });
    return result;
  }

  async function acceptDispute({ disputeId, merchantAccountId } = {}) {
    const resolvedDisputeId = requireIdentifier(
      disputeId,
      'disputeId',
      'Dispute acceptance'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute acceptance'
    );
    const accept = requireOperation('dispute acceptance', gateway?.dispute?.accept);

    await findDispute({
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
    });
    const result = await accept.call(gateway.dispute, resolvedDisputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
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
    const resolvedDisputeId = requireIdentifier(
      disputeId,
      'disputeId',
      'Dispute text evidence'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute text evidence'
    );
    const resolvedContent = requireIdentifier(
      content,
      'content',
      'Dispute text evidence'
    );
    const addTextEvidence = requireOperation(
      'dispute text evidence',
      gateway?.dispute?.addTextEvidence
    );

    let evidence = resolvedContent;
    if (category !== undefined || sequenceNumber !== undefined) {
      evidence = { content: resolvedContent };
      if (category !== undefined) {
        evidence.category = requireIdentifier(
          category,
          'category',
          'Dispute text evidence'
        );
      }
      if (sequenceNumber !== undefined) evidence.sequenceNumber = sequenceNumber;
    }

    await findDispute({
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
    });
    return addTextEvidence.call(gateway.dispute, resolvedDisputeId, evidence);
  }

  async function finalizeDispute({ disputeId, merchantAccountId } = {}) {
    const resolvedDisputeId = requireIdentifier(
      disputeId,
      'disputeId',
      'Dispute finalization'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Dispute finalization'
    );
    const finalize = requireOperation('dispute finalization', gateway?.dispute?.finalize);

    await findDispute({
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
    });
    const result = await finalize.call(gateway.dispute, resolvedDisputeId);
    assertReturnedDisputeRoute(result, {
      disputeId: resolvedDisputeId,
      merchantAccountId: resolvedMerchantAccountId,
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
