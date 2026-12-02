'use strict';

const express = require('express');

const { getReportingClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { formatCurrencyAmount, getCurrencyDecimalPlaces } = require('../lib/currency');
const { PAYMENT_METHOD_LABELS, paymentMethodFromInstrumentType } = require('../lib/payment-methods');

const WINDOWS = Object.freeze({
  '24h': Object.freeze({ label: 'Last 24 hours', hours: 24 }),
  '7d': Object.freeze({ label: 'Last 7 days', hours: 24 * 7 }),
});
const DEFAULT_WINDOW = '24h';
const LIST_LIMIT = 50;
// Totals and the list are computed from at most this many transactions per window.
const SCAN_LIMIT = 200;

// Braintree transaction statuses only.
const STATUS_LABELS = Object.freeze({
  authorized: 'Awaiting capture',
  submitted_for_settlement: 'Submitted for settlement',
  settling: 'Settling',
  settlement_pending: 'Settlement pending',
  settled: 'Settled',
  partially_settled: 'Partly settled',
  voided: 'Voided',
  authorization_expired: 'Authorisation expired',
  processor_declined: 'Declined by the bank',
  gateway_rejected: 'Rejected by Braintree',
  settlement_declined: 'Settlement declined',
  failed: 'Failed',
  unrecognized: 'Not recognised',
});
// A sale counts as completed once it is captured (submitted for settlement or
// later). An uncaptured 'authorized' sale is not completed. The same statuses
// mean a refund (credit) has been accepted for settlement.
const CAPTURED_STATUSES = new Set([
  'submitted_for_settlement',
  'settling',
  'settlement_pending',
  'settled',
  'partially_settled',
]);

function humanise(value) {
  if (typeof value !== 'string' || value.trim() === '') return 'Unknown';
  const text = value.trim().replace(/[_-]+/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function textOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function statusLabel(status) {
  return STATUS_LABELS[status] || humanise(status);
}

// Each status pairs a glyph with its label, so colour is never the only signal.
const NEUTRAL_STATUSES = new Set(['authorized', 'voided', 'authorization_expired']);
const STATUS_ICONS = Object.freeze({ passed: '✓', neutral: '–', failed: '✕' });

function statusTone(status) {
  if (CAPTURED_STATUSES.has(status)) return 'passed';
  if (NEUTRAL_STATUSES.has(status)) return 'neutral';
  return 'failed';
}

// Refunds read as money out (−£5.00). Negative totals already carry the sign.
function signedAmount(label, negative) {
  return negative && !label.startsWith('−') ? `−${label}` : label;
}

// Braintree reports a refund as a 'credit' transaction on the same merchant account.
function isRefund(transaction) {
  return transaction.type === 'credit';
}

function methodLabel(instrumentType) {
  const canonical = paymentMethodFromInstrumentType(instrumentType);
  return (canonical && PAYMENT_METHOD_LABELS[canonical]) || humanise(instrumentType);
}

function londonTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/London',
  }).format(date);
}

// Decimal amount strings to an exact integer count of minor units (or null).
function toMinorUnits(amounts, currency) {
  const decimals = getCurrencyDecimalPlaces(currency);
  const scale = 10n ** BigInt(decimals);
  let total = 0n;
  for (const amount of amounts) {
    const match = /^(\d+)(?:\.(\d+))?$/.exec(String(amount).trim());
    if (!match) return null;
    const fraction = (match[2] || '').padEnd(decimals, '0').slice(0, decimals);
    total += BigInt(match[1]) * scale + BigInt(fraction || '0');
  }
  return total;
}

function formatMinorUnits(total, currency) {
  const decimals = getCurrencyDecimalPlaces(currency);
  const scale = 10n ** BigInt(decimals);
  const negative = total < 0n;
  const absolute = negative ? -total : total;
  const whole = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(decimals, '0');
  const decimalString = decimals === 0 ? whole.toString() : `${whole}.${fraction}`;
  let formatted;
  try {
    formatted = formatCurrencyAmount(decimalString, currency);
  } catch {
    formatted = `${decimalString} ${currency}`;
  }
  return negative ? `−${formatted}` : formatted;
}

// Adds decimal amount strings exactly, in minor units, then formats the result.
function sumAmounts(amounts, currency) {
  const total = toMinorUnits(amounts, currency);
  return total === null ? null : formatMinorUnits(total, currency);
}

function windowFor(key, now) {
  const window = WINDOWS[key] || WINDOWS[DEFAULT_WINDOW];
  const end = new Date(now);
  const start = new Date(end.getTime() - window.hours * 60 * 60 * 1000);
  return { key: WINDOWS[key] ? key : DEFAULT_WINDOW, label: window.label, start, end };
}

function activeAccountsFrom(state) {
  if (!state || state.status !== 'ok' || !Array.isArray(state.accounts)) return [];
  return state.accounts.filter((account) => account.status === 'active');
}

// Per merchant account and currency: payments (sales) and refunds are counted
// separately, so a refund never reads as a payment.
function buildTotals(transactions) {
  const groups = new Map();
  for (const transaction of transactions) {
    const key = `${transaction.merchantAccountId}|${transaction.currency}`;
    if (!groups.has(key)) {
      groups.set(key, {
        merchantAccountId: transaction.merchantAccountId,
        currency: transaction.currency,
        count: 0,
        completedCount: 0,
        authorisedCount: 0,
        completedAmounts: [],
        refundCount: 0,
        refundAmounts: [],
      });
    }
    const group = groups.get(key);
    if (isRefund(transaction)) {
      if (CAPTURED_STATUSES.has(transaction.status)) {
        group.refundCount += 1;
        group.refundAmounts.push(transaction.amount);
      }
      continue;
    }
    group.count += 1;
    if (CAPTURED_STATUSES.has(transaction.status)) {
      group.completedCount += 1;
      group.completedAmounts.push(transaction.amount);
    } else if (transaction.status === 'authorized') {
      group.authorisedCount += 1;
    }
  }
  return [...groups.values()].sort((left, right) =>
    `${left.merchantAccountId}${left.currency}`.localeCompare(`${right.merchantAccountId}${right.currency}`)
  );
}

// The breakdown line under an account only appears when it adds something to the
// attempt count: payments that did not complete, or refunds.
function breakdownLabelFor(group) {
  const parts = [];
  if (group.completedCount !== group.count) parts.push(`${group.completedCount} completed`);
  if (group.refundCount) parts.push(`${group.refundCount} ${group.refundCount === 1 ? 'refund' : 'refunds'}`);
  if (group.authorisedCount) parts.push(`${group.authorisedCount} awaiting capture`);
  return parts.length > 0 ? parts.join(', ') : null;
}

function totalsRow(group, accountLabels) {
  const currency = group.currency || null;
  const gross = currency ? toMinorUnits(group.completedAmounts, currency) : null;
  const refunded = currency ? toMinorUnits(group.refundAmounts, currency) : null;
  return {
    accountLabel: accountLabels.get(group.merchantAccountId) || 'Account',
    merchantAccountId: group.merchantAccountId,
    currency: currency || '—',
    count: group.count,
    breakdownLabel: breakdownLabelFor(group),
    completedCount: group.completedCount,
    completedAmountLabel: gross === null ? '—' : formatMinorUnits(gross, currency),
    refundCount: group.refundCount,
    refundedAmountLabel: refunded === null ? '—' : formatMinorUnits(refunded, currency),
    netAmountLabel: gross === null || refunded === null
      ? '—'
      : formatMinorUnits(gross - refunded, currency),
    authorisedCount: group.authorisedCount,
  };
}

function humanDate(value, timeZone = 'Europe/London') {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone,
  }).format(value);
}

// Settlement kinds as Braintree names them (capture for sales, refund for refunds).
function settlementTypeLabel(kind) {
  const value = typeof kind === 'string' ? kind.trim().toLowerCase() : '';
  if (value === 'capture' || value === 'sale') return 'Sale';
  if (value === 'refund' || value === 'credit') return 'Refund';
  return humanise(kind);
}

function plainSettlementRecord(record, accountsById) {
  const merchantAccountId = textOrNull(record.merchantAccountId);
  const account = merchantAccountId ? accountsById.get(merchantAccountId) : null;
  const currency = account?.currency || null;
  const amount = textOrNull(record.amountSettled);
  return {
    merchantAccountId,
    accountLabel: account?.label || (merchantAccountId ? 'Account' : '—'),
    currency: currency || '—',
    typeLabel: settlementTypeLabel(record.kind),
    method: textOrNull(record.cardType) || 'Unknown',
    count: record.count ?? '—',
    amount: amount === null
      ? '—'
      : (currency && sumAmounts([amount], currency)) || amount,
  };
}

function listNoteFor({ shown, found, scanTruncated }) {
  if (scanTruncated) {
    return `Braintree has more than ${SCAN_LIMIT} payments and refunds in this window. Only the first ${SCAN_LIMIT} were read, and this list shows the newest ${shown} of those.`;
  }
  if (found > shown) {
    return `Showing the most recent ${shown} of ${found} payments and refunds in this window.`;
  }
  return null;
}

function resolveReportingClient({ reporting, getReporting, logger }) {
  if (reporting) return reporting;
  try {
    return typeof getReporting === 'function' ? getReporting() : null;
  } catch (error) {
    logger.error?.('Reporting client unavailable:', error?.name ?? 'Error');
    return null;
  }
}

async function buildReportViewModel({
  catalog,
  reporting,
  getReporting,
  now = new Date(),
  windowKey = DEFAULT_WINDOW,
  logger = console,
} = {}) {
  const state = catalog.getState();
  const window = windowFor(windowKey, now);
  const base = {
    title: 'Payments across accounts',
    windowKey: window.key,
    windowLabel: window.label,
    windowOptions: Object.entries(WINDOWS).map(([value, option]) => ({
      value,
      label: option.label,
      selected: value === window.key,
    })),
    windowStartLabel: londonTime(window.start),
    windowEndLabel: londonTime(window.end),
    listLimit: LIST_LIMIT,
    scanLimit: SCAN_LIMIT,
    catalogAvailable: state.status === 'ok',
    accounts: [],
    rows: [],
    totals: [],
    hasRows: false,
    hasTotals: false,
    windowEmpty: false,
    paymentCount: 0,
    accountCount: 0,
    truncated: false,
    listNote: null,
    totalsNote: null,
    searchError: null,
    settlement: { state: 'not_run', records: [], rawJson: '[]', dateLabel: null },
  };

  // Check the catalog first: when merchant accounts are unavailable, nothing
  // here may create a Braintree client or call Braintree.
  if (state.status !== 'ok') {
    return base;
  }
  const accounts = activeAccountsFrom(state);
  const accountLabels = new Map(accounts.map((account) => [account.merchantAccountId, account.label]));
  base.accounts = accounts.map((account) => ({
    merchantAccountId: account.merchantAccountId,
    label: account.label,
    currency: account.currency,
  }));
  const allAccountsById = new Map((Array.isArray(state.accounts) ? state.accounts : [])
    .map((account) => [account.merchantAccountId, account]));

  const client = resolveReportingClient({ reporting, getReporting, logger });
  const reportingUnavailable = {
    message: 'Braintree reporting is not available from this demo server. Open the readiness check to see why.',
    code: 'REPORTING_UNAVAILABLE',
  };

  if (accounts.length === 0) {
    base.searchError = {
      message: 'There are no active merchant accounts to report on yet.',
      code: 'NO_ACTIVE_MERCHANT_ACCOUNTS',
    };
  } else if (!client) {
    base.searchError = reportingUnavailable;
  } else {
    try {
      const { transactions, truncated } = await client.searchTransactions({
        merchantAccountIds: accounts.map((account) => account.merchantAccountId),
        createdAfter: window.start,
        createdBefore: window.end,
        maxResults: SCAN_LIMIT,
      });
      const ordered = [...transactions].sort((left, right) =>
        (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)
      );
      base.rows = ordered.slice(0, LIST_LIMIT).map((transaction) => ({
        timeLabel: londonTime(transaction.createdAt),
        isRefund: isRefund(transaction),
        typeLabel: isRefund(transaction) ? 'Refund' : 'Payment',
        accountLabel: accountLabels.get(transaction.merchantAccountId) || 'Account',
        merchantAccountId: transaction.merchantAccountId,
        currency: transaction.currency || '—',
        amountLabel: transaction.amount && transaction.currency
          ? signedAmount(
            sumAmounts([transaction.amount], transaction.currency) || `${transaction.amount} ${transaction.currency}`,
            isRefund(transaction)
          )
          : '—',
        statusLabel: statusLabel(transaction.status),
        statusTone: statusTone(transaction.status),
        statusIcon: STATUS_ICONS[statusTone(transaction.status)],
        methodLabel: methodLabel(transaction.paymentInstrumentType),
        orderId: transaction.orderId || '—',
        transactionId: transaction.id,
        refundOfTransactionId: transaction.refundedTransactionId || null,
      }));
      base.hasRows = base.rows.length > 0;
      base.truncated = truncated;
      base.listNote = listNoteFor({
        shown: base.rows.length,
        found: transactions.length,
        scanTruncated: truncated,
      });
      base.totals = buildTotals(transactions)
        .map((group) => totalsRow(group, accountLabels))
        .sort((left, right) => left.accountLabel.localeCompare(right.accountLabel) || left.currency.localeCompare(right.currency));
      base.hasTotals = base.totals.length > 0;
      base.windowEmpty = !base.hasTotals;
      // One figure for the window: payment attempts (every non-refund transaction,
      // whether or not it completed), counted across every currency. Money is never
      // added across currencies. When the scan is truncated the count is a floor.
      base.paymentCount = base.totals.reduce((sum, total) => sum + total.count, 0);
      base.accountCount = new Set(base.totals.map((total) => total.merchantAccountId)).size;
      if (truncated) {
        base.totalsNote = `Totals cover only the first ${SCAN_LIMIT} payments and refunds read in this window, so they may be incomplete.`;
      }
    } catch (error) {
      logger.error?.('Payments report search error:', error?.name ?? 'Error');
      base.searchError = {
        message: 'Braintree did not return payments for this window. Wait a moment and refresh the page.',
        code: 'BRAINTREE_TRANSACTION_SEARCH_FAILED',
      };
    }
  }

  const settlementDate = now.toISOString().slice(0, 10);
  base.settlement.dateLabel = `${settlementDate} (UTC)`;
  // The heading uses the same UTC day as the query, so it always matches the batches.
  base.settlement.headingDate = humanDate(new Date(`${settlementDate}T00:00:00Z`), 'UTC');
  try {
    if (!client) throw new Error('Reporting client unavailable');
    const summary = await client.settlementBatchSummary({ settlementDate });
    if (summary.success) {
      const records = summary.records.map((record) => plainSettlementRecord(record, allAccountsById));
      base.settlement = {
        state: records.length > 0 ? 'ok' : 'empty',
        records,
        rawJson: JSON.stringify(summary.records, null, 2),
        dateLabel: base.settlement.dateLabel,
        headingDate: base.settlement.headingDate,
      };
    } else {
      base.settlement = {
        state: 'unavailable',
        records: [],
        rawJson: '[]',
        dateLabel: base.settlement.dateLabel,
        headingDate: base.settlement.headingDate,
        message: 'Braintree did not return a settlement summary for today yet.',
      };
    }
  } catch (error) {
    logger.error?.('Settlement summary error:', error?.name ?? 'Error');
    base.settlement = {
      state: 'unavailable',
      records: [],
      rawJson: '[]',
      dateLabel: base.settlement.dateLabel,
      headingDate: base.settlement.headingDate,
      message: 'The settlement summary is unavailable right now. The payments above are still current.',
    };
  }
  return base;
}

function createDemoReportsRouter({
  reporting,
  getReporting = getReportingClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!reporting && typeof getReporting !== 'function') {
    throw new TypeError('A reporting client is required');
  }
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }

  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const model = await buildReportViewModel({
        catalog: catalogService || getCatalogService(),
        reporting,
        getReporting,
        now: now(),
        windowKey: typeof req.query?.window === 'string' ? req.query.window : DEFAULT_WINDOW,
        logger,
      });
      return res.render('demo-reports', { layout: false, ...model });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

const router = createDemoReportsRouter();
router.buildReportViewModel = buildReportViewModel;
router.createDemoReportsRouter = createDemoReportsRouter;
router.sumAmounts = sumAmounts;

module.exports = router;
module.exports.WINDOWS = WINDOWS;
module.exports.LIST_LIMIT = LIST_LIMIT;
module.exports.SCAN_LIMIT = SCAN_LIMIT;
module.exports.buildReportViewModel = buildReportViewModel;
module.exports.createDemoReportsRouter = createDemoReportsRouter;
module.exports.sumAmounts = sumAmounts;
