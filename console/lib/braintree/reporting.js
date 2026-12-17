'use strict';

// Read-only reports over the Sandbox gateway: transaction search across merchant
// accounts and the settlement batch summary. Reports carry only the fields below,
// never customer or card data. Used through ./gateway.js by routes/reports.js.

const { requireOperation } = require('./validation');
const { IdentifierRequiredError, MerchantAccountIdRequiredError } = require('./errors');

const MAX_SEARCH_RESULTS_CAP = 500;

function uniqueMerchantAccountIds(values) {
  const ids = [...new Set((Array.isArray(values) ? values : [])
    .filter((value) => typeof value === 'string' && value.trim() !== '')
    .map((value) => value.trim()))];
  if (ids.length === 0) throw new MerchantAccountIdRequiredError('Transaction search');
  return ids;
}

// Reports return at most this many rows, however many the caller asks for.
function searchLimit(maxResults) {
  return Number.isInteger(maxResults) && maxResults > 0
    ? Math.min(maxResults, MAX_SEARCH_RESULTS_CAP)
    : 50;
}

// Reads the SDK stream until the limit is reached, then reports whether more existed.
async function collectSearchSummaries(stream, limit) {
  const transactions = [];
  for await (const transaction of stream) {
    if (!transaction) continue;
    transactions.push(summarizeSearchTransaction(transaction));
    if (transactions.length >= limit) return { transactions, truncated: true };
  }
  return { transactions, truncated: false };
}

function isoOrNull(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// Keeps only the fields the report needs. Customer, billing, card and payment
// token fields are never copied out of the SDK object. `type` tells a sale
// ('sale') from a refund ('credit'); a refund names the sale it reverses.
function summarizeSearchTransaction(transaction) {
  return {
    id: typeof transaction?.id === 'string' ? transaction.id : null,
    type: typeof transaction?.type === 'string' ? transaction.type : null,
    refundedTransactionId: typeof transaction?.refundedTransactionId === 'string'
      && transaction.refundedTransactionId !== ''
      ? transaction.refundedTransactionId
      : null,
    status: typeof transaction?.status === 'string' ? transaction.status : null,
    amount: typeof transaction?.amount === 'string' || typeof transaction?.amount === 'number'
      ? String(transaction.amount)
      : null,
    currency: typeof transaction?.currencyIsoCode === 'string'
      ? transaction.currencyIsoCode.toUpperCase()
      : null,
    merchantAccountId: typeof transaction?.merchantAccountId === 'string'
      ? transaction.merchantAccountId
      : null,
    createdAt: isoOrNull(transaction?.createdAt),
    orderId: typeof transaction?.orderId === 'string' && transaction.orderId !== ''
      ? transaction.orderId
      : null,
    paymentInstrumentType: typeof transaction?.paymentInstrumentType === 'string'
      ? transaction.paymentInstrumentType
      : null,
  };
}

function createReportingOperations({ gateway, validateMerchantAccountId }) {
  if (typeof validateMerchantAccountId !== 'function') {
    throw new TypeError('A merchant account validator is required');
  }

  /**
   * Read-only transaction search across the given merchant accounts for a time
   * window. Stops after `maxResults` so a busy account cannot make the page
   * page through everything.
   */
  async function searchTransactions({
    merchantAccountIds,
    createdAfter,
    createdBefore,
    maxResults,
  } = {}) {
    const ids = uniqueMerchantAccountIds(merchantAccountIds);
    for (const id of ids) validateMerchantAccountId(id);
    if (!(createdAfter instanceof Date) || !(createdBefore instanceof Date)) {
      throw new IdentifierRequiredError('createdAt window', 'Transaction search');
    }
    const limit = searchLimit(maxResults);
    const search = requireOperation('transaction search', gateway?.transaction?.search);

    // No `type` filter: sales and refunds (credits) are both returned, and the
    // report tells them apart from summarizeSearchTransaction().type.
    const stream = search.call(gateway.transaction, (criteria) => {
      criteria.merchantAccountId().in(ids);
      criteria.createdAt().between(createdAfter, createdBefore);
    });
    return collectSearchSummaries(stream, limit);
  }

  /**
   * Settlement batch summary for one settlement date (YYYY-MM-DD). Braintree
   * returns one record per merchant account, card type and kind (sale or
   * refund), with keys camel-cased by the SDK: cardType, count,
   * merchantAccountId, kind and amountSettled. Records are passed through as
   * returned; there is no currency key (the currency comes from the account).
   */
  async function settlementBatchSummary({ settlementDate } = {}) {
    if (typeof settlementDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(settlementDate)) {
      throw new IdentifierRequiredError('settlementDate', 'Settlement batch summary');
    }
    const generate = requireOperation(
      'settlement batch summary',
      gateway?.settlementBatchSummary?.generate
    );
    const result = await generate.call(gateway.settlementBatchSummary, { settlementDate });
    if (!result || result.success !== true) {
      return { success: false, message: result?.message || null, records: [] };
    }
    const records = Array.isArray(result.settlementBatchSummary?.records)
      ? result.settlementBatchSummary.records
      : [];
    return {
      success: true,
      settlementDate,
      records: records.filter((record) => record && typeof record === 'object'),
    };
  }

  return Object.freeze({
    searchTransactions,
    settlementBatchSummary,
  });
}

module.exports = {
  MAX_SEARCH_RESULTS_CAP,
  createReportingOperations,
  summarizeSearchTransaction,
};
