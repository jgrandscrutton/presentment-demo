'use strict';

// Trusted context for dispute actions. A dispute can start an action only when
// it came from a verified webhook or the Disputes API check, and when its
// linked transaction, merchant account and currency all agree with the
// current gateway. It also says whether this app recorded text evidence for a
// dispute, which finalising needs. Every failure is an ApiProblem.

const { ApiProblem } = require('../http');
const { activeAccount } = require('../catalog-access');
const {
  EVENT_ID_PATTERN,
  requireCatalogState,
  requireRootEvent,
} = require('../root-events');
const { disputeFrom, currencyCodeOrNull, safeDisputeSummary } = require('./summary');

// Signed webhooks and Disputes API search results can both start an action.
// Both still have to pass every check below.
const DISPUTE_EVENT_TYPES = new Set(['webhook', 'dispute_search']);

function assertDisputeEventShape(event) {
  if (event.sample === true) {
    throw new ApiProblem(
      409,
      'SAMPLE_DISPUTE_READ_ONLY',
      'This sample dispute was made for the demonstration. It does not exist in Braintree, so it cannot be checked or actioned.'
    );
  }
  if (
    !DISPUTE_EVENT_TYPES.has(event.type) ||
    typeof event.disputeId !== 'string' ||
    !EVENT_ID_PATTERN.test(event.disputeId)
  ) {
    throw new ApiProblem(
      409,
      'DISPUTE_WEBHOOK_REQUIRED',
      'Dispute actions require a verified dispute webhook event.'
    );
  }
}

// The local transaction a dispute is linked to. It must be a verified root
// transaction (one with no related event) on the current gateway.
function requireLinkedTransaction(event, store, gatewayMerchantId) {
  if (event.verified !== true || typeof event.relatedEventId !== 'string') {
    throw new ApiProblem(
      409,
      'UNLINKED_DISPUTE_READ_ONLY',
      'This dispute could not be linked to a verified local transaction and is read-only.'
    );
  }

  const root = store.get(event.relatedEventId);
  if (
    !root ||
    root.type !== 'transaction' ||
    root.relatedEventId ||
    root.verified !== true ||
    root.gatewayMerchantId !== gatewayMerchantId
  ) {
    throw new ApiProblem(
      409,
      'LINKED_TRANSACTION_INVALID',
      'The linked transaction is missing or no longer trusted, so this dispute is read-only.'
    );
  }
  return root;
}

// The one merchant account that the dispute, its event and the linked sale all
// name. Any disagreement, or a blank account, is refused.
function requireVerifiedMerchantAccount(event, root) {
  const merchantAccountId =
    event.responseMerchantAccountId ||
    event.resolvedMerchantAccountId ||
    root.responseMerchantAccountId ||
    root.resolvedMerchantAccountId;
  if (
    typeof merchantAccountId !== 'string' ||
    merchantAccountId.trim() === '' ||
    (event.resolvedMerchantAccountId && event.resolvedMerchantAccountId !== merchantAccountId) ||
    (event.responseMerchantAccountId && event.responseMerchantAccountId !== merchantAccountId) ||
    (root.resolvedMerchantAccountId && root.resolvedMerchantAccountId !== merchantAccountId) ||
    (root.responseMerchantAccountId && root.responseMerchantAccountId !== merchantAccountId)
  ) {
    throw new ApiProblem(
      409,
      'DISPUTE_ROUTE_UNVERIFIED',
      'The dispute and linked transaction do not agree on a verified merchant account.'
    );
  }
  return merchantAccountId;
}

function requireActiveMerchantAccount(service, merchantAccountId) {
  const account = activeAccount(service, merchantAccountId);
  if (!account) {
    throw new ApiProblem(
      409,
      'MERCHANT_ACCOUNT_INACTIVE',
      'The dispute merchant account is not active in the current catalog.'
    );
  }
  return account;
}

// The dispute, the linked sale and the merchant account must all use one
// currency. Returns it.
function requireAgreedCurrency(event, root, account) {
  const rootCurrency = currencyCodeOrNull(root.currency || root.intent?.currency);
  const eventCurrency = currencyCodeOrNull(event.currency);
  const accountCurrency = currencyCodeOrNull(account.currency);
  const currencies = [rootCurrency, eventCurrency, accountCurrency].filter(Boolean);
  if (currencies.length === 0 || currencies.some((currency) => currency !== currencies[0])) {
    throw new ApiProblem(
      409,
      'DISPUTE_CURRENCY_UNVERIFIED',
      'The dispute, linked transaction, and merchant account do not agree on a currency.'
    );
  }
  return currencies[0];
}

// The linked sale's Braintree transaction ID, which the webhook must match when
// it names one.
function requireMatchingTransactionId(event, root) {
  const transactionId = typeof root.braintreeId === 'string'
    ? root.braintreeId.trim()
    : '';
  if (
    transactionId === '' ||
    (event.braintreeId && event.braintreeId !== transactionId)
  ) {
    throw new ApiProblem(
      409,
      'DISPUTE_TRANSACTION_UNVERIFIED',
      'The webhook does not match its linked Braintree transaction.'
    );
  }
  return transactionId;
}

// Resolves a dispute webhook event into the trusted context used for live
// dispute calls. Every failure is an ApiProblem.
function requireDisputeContext(eventId, service, store) {
  const { event, state } = requireRootEvent(eventId, service, store, {
    noun: 'dispute event',
    checkShape: assertDisputeEventShape,
    readCatalog: (catalog) => requireCatalogState(catalog, {
      requireGatewayString: true,
      message: 'Merchant account discovery is unavailable. Refresh the gateway catalog first.',
    }),
    historicalMessage: 'This dispute belongs to a different or unknown gateway configuration and is read-only.',
  });

  const root = requireLinkedTransaction(event, store, state.gatewayMerchantId);
  const merchantAccountId = requireVerifiedMerchantAccount(event, root);
  const account = requireActiveMerchantAccount(service, merchantAccountId);
  const currency = requireAgreedCurrency(event, root, account);
  const transactionId = requireMatchingTransactionId(event, root);

  return {
    event,
    root,
    disputeId: String(event.disputeId).trim(),
    transactionId,
    merchantAccountId: merchantAccountId.trim(),
    gatewayMerchantId: state.gatewayMerchantId,
    currency,
  };
}

// Live-dispute check: the gateway dispute must match the trusted context.
function assertLiveDispute(dispute, context) {
  const summary = safeDisputeSummary(dispute);
  if (!summary.id || summary.id !== context.disputeId) {
    throw new ApiProblem(
      502,
      'BRAINTREE_RESPONSE_INVALID',
      'Braintree did not return the expected dispute. No action was requested.'
    );
  }
  if (summary.transactionId && summary.transactionId !== context.transactionId) {
    throw new ApiProblem(
      502,
      'DISPUTE_TRANSACTION_MISMATCH',
      'The live dispute belongs to a different transaction. No action was requested.'
    );
  }
  if (summary.merchantAccountId && summary.merchantAccountId !== context.merchantAccountId) {
    throw new ApiProblem(
      502,
      'DISPUTE_ACCOUNT_MISMATCH',
      'The live dispute belongs to a different merchant account. No action was requested.'
    );
  }
  if (summary.currency && summary.currency !== context.currency) {
    throw new ApiProblem(
      502,
      'DISPUTE_CURRENCY_MISMATCH',
      'The live dispute uses a different currency from its linked transaction. No action was requested.'
    );
  }
  return summary;
}

async function findLiveDispute(client, context) {
  const dispute = disputeFrom(await client.findDispute({
    disputeId: context.disputeId,
    merchantAccountId: context.merchantAccountId,
  }));
  assertLiveDispute(dispute, context);
  return dispute;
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

module.exports = {
  findLiveDispute,
  hasSubmittedEvidence,
  requireDisputeContext,
};
