'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const {
  LIST_LIMIT,
  SCAN_LIMIT,
  buildReportViewModel,
  createDemoReportsRouter,
  sumAmounts,
} = require('../routes/demo-reports');
const { createRoutingDemoApp } = require('..');

const ROOT = path.join(__dirname, '..');
const NOW = new Date('2026-12-01T10:00:00.000Z');

function catalog({ status = 'ok', accounts } = {}) {
  const list = accounts || [
    { merchantAccountId: 'usd-sales', label: 'US Store', currency: 'USD', status: 'active' },
    { merchantAccountId: 'gbp-sales', label: 'UK Store', currency: 'GBP', status: 'active' },
    { merchantAccountId: 'eur-paused', label: 'EU Store', currency: 'EUR', status: 'inactive' },
  ];
  return {
    getState: () => ({ status, gatewayMerchantId: 'gateway-demo', accounts: list }),
  };
}

function reporting({ transactions = [], searchError = null, settlement = null, settlementError = null, calls = {} } = {}) {
  return {
    async searchTransactions(options) {
      calls.search = options;
      if (searchError) throw searchError;
      const limited = transactions.slice(0, options.maxResults);
      return { transactions: limited, truncated: transactions.length > options.maxResults };
    },
    async settlementBatchSummary(options) {
      calls.settlement = options;
      if (settlementError) throw settlementError;
      return settlement || { success: true, settlementDate: options.settlementDate, records: [] };
    },
  };
}

function payment(index, overrides = {}) {
  return {
    id: `txn-${index}`,
    status: 'settled',
    amount: '10.00',
    currency: 'GBP',
    merchantAccountId: 'gbp-sales',
    createdAt: new Date(NOW.getTime() - index * 60_000).toISOString(),
    orderId: `order-${index}`,
    paymentInstrumentType: 'credit_card',
    ...overrides,
  };
}

const silentLogger = { error() {} };

test('totals add amounts exactly per account and currency, counting only captured payments', async () => {
  const transactions = [
    payment(1, { amount: '10.10', status: 'settled' }),
    payment(2, { amount: '0.20', status: 'settled' }),
    payment(3, { amount: '50.00', status: 'processor_declined' }),
    payment(4, { amount: '5.00', currency: 'USD', merchantAccountId: 'usd-sales', status: 'authorized' }),
  ];
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions }), now: NOW, logger: silentLogger });
  const gbp = model.totals.find((total) => total.merchantAccountId === 'gbp-sales');
  assert.equal(gbp.count, 3);
  assert.equal(gbp.completedCount, 2);
  assert.equal(gbp.completedAmountLabel, '£10.30');
  const usd = model.totals.find((total) => total.merchantAccountId === 'usd-sales');
  assert.equal(usd.completedCount, 0, 'an uncaptured authorisation is not completed');
  assert.equal(usd.completedAmountLabel, 'US$0.00');
  assert.equal(usd.authorisedCount, 1);
  assert.equal(model.hasTotals, true);
});

test('refunds (credit transactions) are shown as refunds, not payments, and reduce the net value', async () => {
  const transactions = [
    payment(1, { amount: '10.00', status: 'settled' }),
    payment(2, { id: 'refund-1', type: 'credit', amount: '4.00', status: 'submitted_for_settlement', refundedTransactionId: 'txn-1' }),
    payment(3, { id: 'refund-failed', type: 'credit', amount: '2.00', status: 'processor_declined' }),
  ];
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions }), now: NOW, logger: silentLogger });
  const gbp = model.totals.find((total) => total.merchantAccountId === 'gbp-sales');
  assert.equal(gbp.count, 1, 'refunds are not counted as payments');
  assert.equal(gbp.completedCount, 1);
  assert.equal(gbp.completedAmountLabel, '£10.00', 'completed value is before refunds');
  assert.equal(gbp.refundCount, 1, 'only accepted refunds are totalled');
  assert.equal(gbp.refundedAmountLabel, '£4.00');
  assert.equal(gbp.netAmountLabel, '£6.00');

  const refundRow = model.rows.find((row) => row.transactionId === 'refund-1');
  assert.equal(refundRow.typeLabel, 'Refund');
  assert.equal(refundRow.refundOfTransactionId, 'txn-1');
  assert.equal(model.rows.find((row) => row.transactionId === 'txn-1').typeLabel, 'Payment');
});

test('a net value below zero is shown with a minus sign', async () => {
  const transactions = [
    payment(1, { amount: '1.00', status: 'settled' }),
    payment(2, { id: 'refund-1', type: 'credit', amount: '3.00', status: 'settled', refundedTransactionId: 'txn-1' }),
  ];
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions }), now: NOW, logger: silentLogger });
  assert.equal(model.totals[0].netAmountLabel, '−£2.00');
});

test('payments list is newest first, capped at 50 rows, with an accurate note and plain status words', async () => {
  const transactions = Array.from({ length: 60 }, (_, index) => payment(index + 1, {
    status: index === 0 ? 'submitted_for_settlement' : 'settled',
  }));
  const calls = {};
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions, calls }), now: NOW, logger: silentLogger });
  assert.equal(model.rows.length, LIST_LIMIT);
  assert.equal(LIST_LIMIT, 50);
  assert.equal(calls.search.maxResults, SCAN_LIMIT);
  assert.equal(model.rows[0].transactionId, 'txn-1');
  assert.equal(model.rows[0].statusLabel, 'Submitted for settlement');
  assert.equal(model.rows[1].statusLabel, 'Settled');
  assert.equal(model.rows[0].methodLabel, 'Card');
  assert.equal(model.rows[0].orderId, 'order-1');
  assert.equal(model.rows[0].amountLabel, '£10.00');
  assert.equal(model.listNote, 'Showing the most recent 50 of 60 payments and refunds in this window.');
  assert.equal(model.totalsNote, null, 'the totals are complete when nothing was cut off');
});

test('the list note appears for 51 payments, and totals say so when the scan limit is reached', async () => {
  const fiftyOne = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ transactions: Array.from({ length: 51 }, (_, index) => payment(index + 1)) }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(fiftyOne.rows.length, 50);
  assert.match(fiftyOne.listNote, /Showing the most recent 50 of 51/);

  const busy = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ transactions: Array.from({ length: SCAN_LIMIT + 1 }, (_, index) => payment(index + 1)) }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(busy.truncated, true);
  assert.match(busy.listNote, /more than 200 payments and refunds/);
  assert.match(busy.totalsNote, /may be incomplete/);
});

test('settlement records use the real Braintree keys: account, currency, sale or refund, card type and amount', async () => {
  const model = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({
      transactions: [payment(1)],
      settlement: {
        success: true,
        settlementDate: '2026-12-01',
        records: [
          { merchantAccountId: 'gbp-sales', cardType: 'Visa', kind: 'capture', count: 1, amountSettled: '10.00' },
          { merchantAccountId: 'usd-sales', cardType: 'MasterCard', kind: 'refund', count: 2, amountSettled: '4.50' },
        ],
      },
    }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(model.settlement.state, 'ok');
  assert.deepEqual(model.settlement.records.map((record) => [
    record.accountLabel, record.currency, record.typeLabel, record.method, record.count, record.amount,
  ]), [
    ['UK Store', 'GBP', 'Sale', 'Visa', 1, '£10.00'],
    ['US Store', 'USD', 'Refund', 'MasterCard', 2, 'US$4.50'],
  ]);
});

test('reporting is not created when the catalog is unavailable, and a broken client gives a plain state', async () => {
  let created = 0;
  const getReporting = () => {
    created += 1;
    throw new Error('BRAINTREE_ENVIRONMENT is production');
  };
  const failed = await buildReportViewModel({ catalog: catalog({ status: 'failed' }), getReporting, now: NOW, logger: silentLogger });
  assert.equal(failed.catalogAvailable, false);
  assert.equal(created, 0);

  const broken = await buildReportViewModel({ catalog: catalog(), getReporting, now: NOW, logger: silentLogger });
  assert.equal(created, 1);
  assert.equal(broken.searchError.code, 'REPORTING_UNAVAILABLE');
  assert.equal(broken.settlement.state, 'unavailable');
});

test('the report searches only active merchant accounts over the selected window', async () => {
  const calls = {};
  await buildReportViewModel({ catalog: catalog(), reporting: reporting({ calls }), now: NOW, windowKey: '7d', logger: silentLogger });
  assert.deepEqual(calls.search.merchantAccountIds, ['usd-sales', 'gbp-sales']);
  assert.equal(calls.search.createdBefore.toISOString(), NOW.toISOString());
  assert.equal(calls.search.createdAfter.toISOString(), new Date(NOW.getTime() - 7 * 24 * 3600 * 1000).toISOString());

  const fallback = await buildReportViewModel({ catalog: catalog(), reporting: reporting(), now: NOW, windowKey: 'bogus', logger: silentLogger });
  assert.equal(fallback.windowKey, '24h');
  assert.equal(fallback.windowLabel, 'Last 24 hours');
});

test('an unavailable catalog never calls Braintree and says so plainly', async () => {
  const calls = {};
  const model = await buildReportViewModel({
    catalog: catalog({ status: 'failed' }),
    reporting: reporting({ calls }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(model.catalogAvailable, false);
  assert.equal(calls.search, undefined);
  assert.equal(calls.settlement, undefined);
  assert.deepEqual(model.rows, []);
});

test('a failed payments search shows a plain error and keeps the settlement panel', async () => {
  const model = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ searchError: new Error('network down'), settlement: { success: true, settlementDate: '2026-12-01', records: [{ merchantAccountId: 'gbp-sales', cardType: 'Visa', kind: 'capture', count: 2, amountSettled: '20.00' }] } }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(model.searchError.code, 'BRAINTREE_TRANSACTION_SEARCH_FAILED');
  assert.match(model.searchError.message, /^Braintree did not return payments/);
  assert.equal(model.settlement.state, 'ok');
  assert.equal(model.settlement.records[0].amount, '£20.00');
  assert.equal(model.settlement.records[0].currency, 'GBP');
});

test('a failed settlement summary is unavailable, not an error page', async () => {
  const model = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ transactions: [payment(1)], settlementError: new Error('boom') }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(model.settlement.state, 'unavailable');
  assert.match(model.settlement.message, /still current/);
  assert.equal(model.hasRows, true);
});

test('no active merchant accounts gives a plain empty state without searching', async () => {
  const calls = {};
  const model = await buildReportViewModel({
    catalog: catalog({ accounts: [{ merchantAccountId: 'usd-paused', label: 'Paused', currency: 'USD', status: 'inactive' }] }),
    reporting: reporting({ calls }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(model.searchError.code, 'NO_ACTIVE_MERCHANT_ACCOUNTS');
  assert.equal(calls.search, undefined);
});

test('sumAmounts adds decimal strings exactly and handles zero-decimal currencies', () => {
  assert.equal(sumAmounts(['0.1', '0.2'], 'GBP'), '£0.30');
  assert.equal(sumAmounts(['1.005'], 'GBP'), '£1.00');
  assert.equal(sumAmounts(['not-money'], 'GBP'), null);
  assert.equal(sumAmounts(['100'], 'JPY'), 'JP¥100');
});

test('the route renders the report for a browser and passes the window through', async () => {
  const calls = {};
  const router = createDemoReportsRouter({
    reporting: reporting({ transactions: [payment(1)], calls }),
    catalogService: catalog(),
    now: () => NOW,
    logger: silentLogger,
  });
  const layer = router.stack.find((candidate) => candidate.route?.path === '/' && candidate.route.methods.get);
  const rendered = await new Promise((resolve, reject) => {
    const response = {
      render(view, model) { resolve({ view, model }); },
    };
    Promise.resolve(layer.route.stack[0].handle({ query: { window: '7d' } }, response, reject)).catch(reject);
  });
  assert.equal(rendered.view, 'demo-reports');
  assert.equal(rendered.model.layout, false);
  assert.equal(rendered.model.windowKey, '7d');
  assert.equal(calls.search.maxResults, SCAN_LIMIT);
});

test('the reports page renders over HTTP through the console app with technical detail hidden by default', async (t) => {
  const app = express().use(createRoutingDemoApp({
    routers: {
      demoReports: createDemoReportsRouter({
        reporting: reporting({ transactions: [payment(1)] }),
        catalogService: catalog(),
        now: () => NOW,
        logger: silentLogger,
      }),
      demoLog: express.Router(),
      demoDisputes: express.Router(),
      demoPreflight: express.Router(),
      demoRoutes: express.Router(),
      demo: express.Router(),
      demoOperations: express.Router(),
      demoRecurringApi: express.Router(),
      demoApi: express.Router(),
    },
    catalogService: catalog(),
    store: { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 },
  }));
  const server = await new Promise((resolve) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(`${base}/demo/reports?window=24h`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1 id="page-title">Reports<\/h1>/);
  assert.match(html, /Read-only boundary/);
  assert.match(html, /data-audience="technical"[^>]*>[\s\S]*?txn-1/);
  assert.match(html, /<th scope="col" data-audience="technical">Order ID<\/th>/);
  assert.match(html, /<td data-audience="technical">order-1<\/td>/);
  assert.doesNotMatch(html, /person@example|4111/);
  assert.match(html, /Braintree groups this by settlement date and merchant account/);
  assert.doesNotMatch(html, /not split by merchant account/);
});

test('the reports page answers with its own unavailable state, not a 500, when Sandbox reporting cannot start', async (t) => {
  let created = 0;
  const getReporting = () => {
    created += 1;
    throw new Error('This demo only supports the Braintree Sandbox environment');
  };
  const scenarios = [
    { catalogService: catalog({ status: 'failed' }), expectCreated: 0, expectText: /Merchant accounts are unavailable/ },
    { catalogService: catalog(), expectCreated: 1, expectText: /not available from this demo server/ },
  ];
  for (const scenario of scenarios) {
    created = 0;
    const app = express().use(createRoutingDemoApp({
      routers: {
        demoReports: createDemoReportsRouter({
          getReporting,
          catalogService: scenario.catalogService,
          now: () => NOW,
          logger: silentLogger,
        }),
        demoLog: express.Router(),
        demoDisputes: express.Router(),
        demoPreflight: express.Router(),
        demoRoutes: express.Router(),
        demo: express.Router(),
        demoOperations: express.Router(),
        demoRecurringApi: express.Router(),
        demoApi: express.Router(),
      },
      catalogService: scenario.catalogService,
      store: { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 },
    }));
    const server = await new Promise((resolve) => {
      const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const page = await fetch(`http://127.0.0.1:${server.address().port}/demo/reports`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), scenario.expectText);
    assert.equal(created, scenario.expectCreated);
  }
});

test('the reports template and stylesheet keep copy plain and text at least 12px', () => {
  const view = fs.readFileSync(path.join(ROOT, 'views', 'demo-reports.hbs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'reports.css'), 'utf8');
  assert.doesNotMatch(view, /\bDEMO_[A-Z_]+|WEBHOOK_PUBLIC_URL|BRAINTREE_[A-Z_]+/);
  for (const match of css.matchAll(/font-size:\s*([0-9.]+)(px|rem)/g)) {
    const pixels = match[2] === 'px' ? Number(match[1]) : Number(match[1]) * 16;
    assert.ok(pixels >= 12, `font-size ${match[0]} is under 12px`);
  }
});

test('the hero figure counts payment attempts across currencies, and a refund reads as money out', async () => {
  const transactions = [
    payment(1, { amount: '10.00', status: 'settled' }),
    payment(2, { amount: '5.00', currency: 'USD', merchantAccountId: 'usd-sales', status: 'processor_declined' }),
    payment(3, { id: 'refund-1', type: 'credit', amount: '4.00', status: 'settled', refundedTransactionId: 'txn-1' }),
  ];
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions }), now: NOW, logger: silentLogger });
  assert.equal(model.paymentCount, 2, 'a failed attempt is counted, a refund is not');
  assert.equal(model.accountCount, 2);
  assert.equal(model.rows.find((row) => row.transactionId === 'refund-1').amountLabel, '−£4.00');
  assert.equal(model.rows.find((row) => row.transactionId === 'txn-1').amountLabel, '£10.00');
});

test('an uncaptured authorisation reads as awaiting capture, and the account breakdown appears only when it adds something', async () => {
  const transactions = [
    payment(1, { status: 'settled' }),
    payment(2, { id: 'txn-2', status: 'authorized' }),
    payment(3, { amount: '5.00', currency: 'USD', merchantAccountId: 'usd-sales', status: 'settled' }),
  ];
  const model = await buildReportViewModel({ catalog: catalog(), reporting: reporting({ transactions }), now: NOW, logger: silentLogger });
  assert.equal(model.rows.find((row) => row.transactionId === 'txn-2').statusLabel, 'Awaiting capture');
  const gbp = model.totals.find((total) => total.merchantAccountId === 'gbp-sales');
  assert.equal(gbp.breakdownLabel, '1 completed, 1 awaiting capture');
  const usd = model.totals.find((total) => total.merchantAccountId === 'usd-sales');
  assert.equal(usd.breakdownLabel, null, 'a fully completed account needs no breakdown line');
});

test('the settlement heading uses the same UTC day as the batch query', async () => {
  const calls = {};
  const model = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ calls }),
    now: new Date('2026-06-15T23:30:00.000Z'),
    logger: silentLogger,
  });
  assert.equal(calls.settlement.settlementDate, '2026-06-15');
  assert.equal(model.settlement.headingDate, '15 June 2026');
});

test('an empty window has no figure, no totals and no table, and a truncated figure is a floor', async () => {
  const empty = await buildReportViewModel({ catalog: catalog(), reporting: reporting(), now: NOW, logger: silentLogger });
  assert.equal(empty.windowEmpty, true);
  assert.equal(empty.hasTotals, false);
  assert.equal(empty.paymentCount, 0);

  const busy = await buildReportViewModel({
    catalog: catalog(),
    reporting: reporting({ transactions: Array.from({ length: SCAN_LIMIT + 1 }, (_, index) => payment(index + 1)) }),
    now: NOW,
    logger: silentLogger,
  });
  assert.equal(busy.truncated, true);
  assert.equal(busy.paymentCount, SCAN_LIMIT);
});

async function startReportsApp(t, { transactions = [] } = {}) {
  const app = express().use(createRoutingDemoApp({
    routers: {
      demoReports: createDemoReportsRouter({
        reporting: reporting({ transactions }),
        catalogService: catalog(),
        now: () => NOW,
        logger: silentLogger,
      }),
      demoLog: express.Router(),
      demoDisputes: express.Router(),
      demoPreflight: express.Router(),
      demoRoutes: express.Router(),
      demo: express.Router(),
      demoOperations: express.Router(),
      demoRecurringApi: express.Router(),
      demoApi: express.Router(),
    },
    catalogService: catalog(),
    store: { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 },
  }));
  const server = await new Promise((resolve) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('the reports head has no activity-log link, and its lead says storefront sales are included', async (t) => {
  const base = await startReportsApp(t);
  const page = await fetch(`${base}/demo/reports?window=24h`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, /Open the activity log/);
  assert.match(html, /Includes storefront sales\./);
});

test('the time window is a two-link switch in the page head, with the active window marked and no submit button', async (t) => {
  const base = await startReportsApp(t);
  const page = await fetch(`${base}/demo/reports?window=7d`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<nav class="window-switch" aria-label="Show payments from">/);
  assert.match(html, /<a href="\/demo\/reports\?window=24h">Last 24 hours<\/a>/);
  assert.match(html, /<a href="\/demo\/reports\?window=7d" aria-current="true">Last 7 days<\/a>/);
  assert.doesNotMatch(html, /Update report/);
  assert.doesNotMatch(html, /<select name="window">/);
});

test('an empty 24-hour window renders one empty state with the run link, and no table', async (t) => {
  const base = await startReportsApp(t);
  const page = await fetch(`${base}/demo/reports?window=24h`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<strong id="empty-title">No payments in the last 24 hours<\/strong>/);
  assert.match(html, /<a class="primary-link" href="\/demo\/payments">Run a payment<\/a>/);
  assert.doesNotMatch(html, /Show last 7 days/);
  assert.doesNotMatch(html, /reports-figure-value/);
  assert.doesNotMatch(html, /class="data-table reports-table"/);
  assert.match(html, /Settlement batches for 1 December 2026/);
});

test('the rendered figure is a floor when the scan is cut off, and refunds show a minus sign', async (t) => {
  const transactions = [
    payment(1, { id: 'refund-1', type: 'credit', amount: '4.00', status: 'settled', refundedTransactionId: 'txn-1' }),
    ...Array.from({ length: SCAN_LIMIT }, (_, index) => payment(index + 2)),
  ];
  const base = await startReportsApp(t, { transactions });
  const html = await (await fetch(`${base}/demo/reports?window=24h`)).text();
  assert.match(html, /At least <span class="reports-figure-value">199<\/span>/);
  assert.match(html, /−£4\.00/);
});
