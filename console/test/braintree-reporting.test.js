'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_SEARCH_RESULTS_CAP,
  createReportingOperations,
  summarizeSearchTransaction,
} = require('../lib/braintree/reporting');

function fakeGateway({ transactions = [], settlement = null, searchError = null } = {}) {
  const calls = { searches: [], settlements: [] };
  return {
    calls,
    transaction: {
      search(builder) {
        const criteria = {
          merchantAccountId: () => ({ in: (ids) => { criteria.ids = ids; } }),
          createdAt: () => ({ between: (min, max) => { criteria.window = [min, max]; } }),
        };
        builder(criteria);
        calls.searches.push(criteria);
        if (searchError) throw searchError;
        return (async function* stream() {
          for (const transaction of transactions) yield transaction;
        })();
      },
    },
    settlementBatchSummary: {
      async generate(criteria) {
        calls.settlements.push(criteria);
        if (settlement instanceof Error) throw settlement;
        return settlement || { success: true, settlementBatchSummary: { records: [] } };
      },
    },
  };
}

function operations(gateway, { known = ['usd-sales', 'gbp-sales'] } = {}) {
  return createReportingOperations({
    gateway,
    validateMerchantAccountId(id) {
      if (!known.includes(id)) throw new Error(`unknown ${id}`);
      return { merchantAccountId: id };
    },
  });
}

const WINDOW = { createdAfter: new Date('2026-11-30T10:00:00Z'), createdBefore: new Date('2026-12-01T10:00:00Z') };

test('transaction search filters by every given merchant account and the createdAt window', async () => {
  const gateway = fakeGateway({ transactions: [{ id: 'a', merchantAccountId: 'usd-sales' }] });
  const result = await operations(gateway).searchTransactions({
    merchantAccountIds: [' usd-sales ', 'gbp-sales', 'usd-sales'],
    ...WINDOW,
    maxResults: 50,
  });
  assert.equal(result.transactions.length, 1);
  assert.equal(result.truncated, false);
  const [criteria] = gateway.calls.searches;
  assert.deepEqual(criteria.ids, ['usd-sales', 'gbp-sales']);
  assert.deepEqual(criteria.window, [WINDOW.createdAfter, WINDOW.createdBefore]);
});

test('transaction search stops at the cap and reports the result as truncated', async () => {
  const transactions = Array.from({ length: 30 }, (_, index) => ({ id: `t-${index}`, merchantAccountId: 'usd-sales' }));
  const result = await operations(fakeGateway({ transactions })).searchTransactions({
    merchantAccountIds: ['usd-sales'],
    ...WINDOW,
    maxResults: 5,
  });
  assert.equal(result.transactions.length, 5);
  assert.equal(result.truncated, true);
  const capped = await operations(fakeGateway({ transactions })).searchTransactions({
    merchantAccountIds: ['usd-sales'],
    ...WINDOW,
    maxResults: MAX_SEARCH_RESULTS_CAP * 10,
  });
  assert.equal(capped.transactions.length, 30);
});

test('transaction search refuses unknown merchant accounts and missing windows before calling Braintree', async () => {
  const gateway = fakeGateway();
  await assert.rejects(operations(gateway).searchTransactions({ merchantAccountIds: ['unknown'], ...WINDOW }));
  await assert.rejects(operations(gateway).searchTransactions({ merchantAccountIds: [], ...WINDOW }));
  await assert.rejects(operations(gateway).searchTransactions({ merchantAccountIds: ['usd-sales'] }));
  assert.equal(gateway.calls.searches.length, 0);
});

test('summaries keep only report fields and never copy customer, billing or card data', () => {
  const summary = summarizeSearchTransaction({
    id: 'txn-1',
    status: 'settled',
    amount: '10.00',
    currencyIsoCode: 'gbp',
    merchantAccountId: 'gbp-sales',
    createdAt: new Date('2026-11-30T12:00:00Z'),
    orderId: 'order-42',
    paymentInstrumentType: 'credit_card',
    customer: { email: 'person@example.com', firstName: 'Pat' },
    billing: { postalCode: 'SW1A 1AA' },
    creditCard: { number: '4111111111111111', cardholderName: 'Pat Example' },
  });
  assert.deepEqual(summary, {
    id: 'txn-1',
    type: null,
    refundedTransactionId: null,
    status: 'settled',
    amount: '10.00',
    currency: 'GBP',
    merchantAccountId: 'gbp-sales',
    createdAt: '2026-11-30T12:00:00.000Z',
    orderId: 'order-42',
    paymentInstrumentType: 'credit_card',
  });
  assert.doesNotMatch(JSON.stringify(summary), /person@example|Pat|SW1A|4111|cardholder/);
});

test('a credit (refund) keeps its type and the sale it reverses', () => {
  const summary = summarizeSearchTransaction({
    id: 'refund-1',
    type: 'credit',
    refundedTransactionId: 'sale-1',
    status: 'submitted_for_settlement',
    amount: '4.00',
    currencyIsoCode: 'GBP',
    merchantAccountId: 'gbp-sales',
    createdAt: new Date('2026-11-30T12:00:00Z'),
  });
  assert.equal(summary.type, 'credit');
  assert.equal(summary.refundedTransactionId, 'sale-1');
});

test('transaction search does not filter on type, so sales and refunds both come back', async () => {
  const gateway = fakeGateway({
    transactions: [{ id: 'a', type: 'sale', merchantAccountId: 'usd-sales' }, { id: 'b', type: 'credit', merchantAccountId: 'usd-sales' }],
  });
  const result = await operations(gateway).searchTransactions({ merchantAccountIds: ['usd-sales'], ...WINDOW, maxResults: 50 });
  assert.deepEqual(result.transactions.map((transaction) => transaction.type), ['sale', 'credit']);
  assert.equal(gateway.calls.searches[0].type, undefined);
});

test('settlement summary requests one settlement date and maps the records as returned', async () => {
  const gateway = fakeGateway({
    settlement: {
      success: true,
      settlementBatchSummary: {
        records: [{ merchantAccountId: 'gbp-sales', cardType: 'Visa', kind: 'capture', count: 3, amountSettled: '30.00' }],
      },
    },
  });
  const result = await operations(gateway).settlementBatchSummary({ settlementDate: '2026-12-01' });
  assert.equal(result.success, true);
  assert.equal(result.settlementDate, '2026-12-01');
  assert.deepEqual(result.records, [{ merchantAccountId: 'gbp-sales', cardType: 'Visa', kind: 'capture', count: 3, amountSettled: '30.00' }]);
  assert.deepEqual(gateway.calls.settlements, [{ settlementDate: '2026-12-01' }]);
});

test('settlement summary rejects a malformed date and reports a failed response without throwing', async () => {
  const gateway = fakeGateway({ settlement: { success: false, message: 'nope' } });
  await assert.rejects(operations(gateway).settlementBatchSummary({ settlementDate: '01/12/2026' }));
  const result = await operations(gateway).settlementBatchSummary({ settlementDate: '2026-12-01' });
  assert.deepEqual(result, { success: false, message: 'nope', records: [] });
  assert.equal(gateway.calls.settlements.length, 1);
});
