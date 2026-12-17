'use strict';

// Chooses the one merchant account that takes a payment intent (currency and
// payment type), and writes the trace that explains each account's outcome. The
// trace is plain English in `why` and raw text in `technicalWhy`. Used by
// ../intent.js, the scenario and recurring code, and presentation/payments.js.

const { DEFAULT_PAYMENT_METHODS } = require('../payment-methods');
const { PAYMENT_TYPES } = require('../payments/payment-types');

const ALLOWED_PAYMENT_TYPES = new Set(PAYMENT_TYPES);

function trimmedCurrency(currency) {
  return typeof currency === 'string' ? currency.trim().toUpperCase() : null;
}

function normalizePaymentType(paymentType) {
  if (typeof paymentType !== 'string') {
    return null;
  }

  return paymentType.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function describePaymentType(paymentType) {
  return paymentType === 'one_time' ? 'one-time' : paymentType;
}

function validateIntent(intent) {
  const source = intent && typeof intent === 'object' && !Array.isArray(intent)
    ? intent
    : {};
  const normalized = {
    currency: trimmedCurrency(source.currency),
    paymentType: normalizePaymentType(source.paymentType),
  };
  const errors = [];

  if (!normalized.currency || !/^[A-Z]{3}$/.test(normalized.currency)) {
    errors.push('currency must be a three-letter currency code');
  }

  if (!normalized.paymentType || !ALLOWED_PAYMENT_TYPES.has(normalized.paymentType)) {
    errors.push('paymentType must be "one_time" or "recurring"');
  }

  return { normalized, errors };
}

function copyAccount(account) {
  return {
    ...account,
    paymentTypes: Array.isArray(account.paymentTypes) ? [...account.paymentTypes] : [],
    paymentMethods: Array.isArray(account.paymentMethods)
      ? [...account.paymentMethods]
      : [...DEFAULT_PAYMENT_METHODS],
    ...(account.paymentTypeSources
      ? { paymentTypeSources: { ...account.paymentTypeSources } }
      : {}),
    ...(account.routingReasons
      ? { routingReasons: { ...account.routingReasons } }
      : {}),
  };
}

function traceAccountId(account, index) {
  if (account && typeof account.merchantAccountId === 'string' && account.merchantAccountId) {
    return account.merchantAccountId;
  }

  return `catalog-entry-${index + 1}`;
}

// The human name for an account. The policy label is preferred; a label that
// embeds the raw merchant-account ID is replaced by the currency, so the raw ID
// only appears in the structured technical fields.
function accountDisplayName(account) {
  const label = typeof account?.label === 'string' ? account.label.trim() : '';
  const rawId = typeof account?.merchantAccountId === 'string' ? account.merchantAccountId : '';
  if (label !== '' && !(rawId !== '' && label.includes(rawId))) return label;

  return `${account?.currency || 'Unknown currency'} account`;
}

function sentence(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

// Plain-English basis for a matched route: who set it, in the account's words.
function matchBasis(account, paymentType) {
  if (account.paymentTypeSources?.[paymentType] === 'policy') {
    return 'Your routing rules set this.';
  }
  const reason = account.routingReasons?.[paymentType];
  return typeof reason === 'string' && reason.trim() !== ''
    ? sentence(reason.trim())
    : 'Your routing rules set this.';
}

function invalidIntentTrace(accounts, reason) {
  return accounts.map((account, index) => {
    const id = traceAccountId(account, index);
    return {
      account: id,
      merchantAccountId: id,
      accountLabel: accountDisplayName(account),
      result: 'skipped',
      why: reason,
      technicalWhy: reason,
    };
  });
}

// Why an account cannot take this intent, as trace text, or null when it is
// eligible on its own terms. Checks run in order: status, currency, payment type.
function ineligibility(account, name, normalized, typeLabel) {
  if (account.status !== 'active') {
    const status = account.status || 'unknown';
    return {
      why: `Skipped ${name}: it is not active (status: ${status})`,
      technicalWhy: `account is not active (status: ${status})`,
    };
  }

  if (account.currency !== normalized.currency) {
    return {
      why: `Skipped ${name}: it takes ${account.currency || 'an unknown currency'}, not ${normalized.currency}`,
      technicalWhy: `currency ${account.currency || 'unknown'} ≠ ${normalized.currency}`,
    };
  }

  if (!Array.isArray(account.paymentTypes) || !account.paymentTypes.includes(normalized.paymentType)) {
    return paymentTypeIneligibility(account, name, typeLabel);
  }

  return null;
}

function paymentTypeIneligibility(account, name, typeLabel) {
  if (account.assignmentState === 'available_not_assigned') {
    return {
      why: `Skipped ${name}: it is available but not assigned to a payment type yet`,
      technicalWhy: 'available but not assigned',
    };
  }

  const configuredTypes = Array.isArray(account.paymentTypes)
    ? account.paymentTypes.map(describePaymentType).join(' and ') || null
    : null;
  if (!configuredTypes) {
    return {
      why: `Skipped ${name}: it has no payment types set up, so it cannot take ${typeLabel} payments`,
      technicalWhy: `assigned for no payment types, not ${typeLabel}`,
    };
  }

  return {
    why: `Skipped ${name}: it is set up for ${configuredTypes} payments, not ${typeLabel} payments`,
    technicalWhy: `assigned for ${configuredTypes}, not ${typeLabel}`,
  };
}

/**
 * Resolve a payment intent to a server-owned Braintree merchant account.
 *
 * Only currency and paymentType are read from intent. In particular, a caller
 * cannot influence routing by including merchantAccountId or another account
 * selector in the object.
 *
 * Each trace entry keeps `account` (the raw merchant-account ID) for
 * compatibility and adds `merchantAccountId`, `accountLabel` and `technicalWhy`.
 * `why` and `reason` are plain English. `technicalReason` keeps the raw text.
 *
 * @param {object} intent
 * @param {Array<object>} catalog Built from the current gateway discovery.
 * @returns {{matched: boolean, intent: object, account: object|null, reason: string, technicalReason: string, trace: Array<object>}}
 */
function resolveRoute(intent, catalog) {
  if (!Array.isArray(catalog)) {
    throw new TypeError('Routing catalog must be an array');
  }

  const { normalized, errors } = validateIntent(intent);
  if (errors.length > 0) {
    return invalidIntentResult(catalog, normalized, errors);
  }

  // The first eligible account wins. The trace is built in catalog order, so
  // the search state is shared across the entries while they are built.
  const search = {
    normalized,
    typeLabel: describePaymentType(normalized.paymentType),
    matchedAccount: null,
  };
  const trace = catalog.map((account, index) => traceEntry(account, index, search));

  if (!search.matchedAccount) {
    const reason = `No active merchant account is configured for ${normalized.currency} ${search.typeLabel} payments.`;
    return unmatchedResult(normalized, reason, trace);
  }
  return matchedResult(search.matchedAccount, normalized, trace);
}

function invalidIntentResult(catalog, normalized, errors) {
  const reason = `Invalid routing intent: ${errors.join('; ')}.`;
  return {
    matched: false,
    intent: normalized,
    account: null,
    reason,
    technicalReason: reason,
    trace: invalidIntentTrace(catalog, reason),
  };
}

function unmatchedResult(normalized, reason, trace) {
  return {
    matched: false,
    intent: normalized,
    account: null,
    reason,
    technicalReason: reason,
    trace,
  };
}

function matchedResult(matchedAccount, normalized, trace) {
  const typeLabel = describePaymentType(normalized.paymentType);
  const matchedName = accountDisplayName(matchedAccount);
  const technicalReason =
    matchedAccount.routingReasons?.[normalized.paymentType] ||
    `The merchant policy assigns ${normalized.currency} ${typeLabel} payments to ${matchedAccount.merchantAccountId}.`;

  return {
    matched: true,
    intent: normalized,
    account: copyAccount(matchedAccount),
    reason: `${matchedName} takes ${normalized.currency} ${typeLabel} payments. ${matchBasis(matchedAccount, normalized.paymentType)}`,
    technicalReason,
    trace,
  };
}

// One trace entry, in catalog order. The first account that passes every check
// is recorded on `search` as the match; later eligible accounts are skipped.
function traceEntry(account, index, search) {
  const { normalized, typeLabel } = search;
  const accountId = traceAccountId(account, index);
  const name = isCatalogObject(account)
    ? accountDisplayName(account)
    : `Catalog entry ${index + 1}`;

  if (!isCatalogObject(account)) {
    return skippedEntry(accountId, name, `Skipped ${name}: its catalog entry is invalid`, 'catalog entry is invalid');
  }

  const ineligible = ineligibility(account, name, normalized, typeLabel);
  if (ineligible) return skippedEntry(accountId, name, ineligible.why, ineligible.technicalWhy);

  if (search.matchedAccount) {
    const matchedName = accountDisplayName(search.matchedAccount);
    return skippedEntry(
      accountId,
      name,
      `Skipped ${name}: ${matchedName} already takes ${normalized.currency} ${typeLabel} payments`,
      `route already matched ${search.matchedAccount.merchantAccountId}`
    );
  }

  search.matchedAccount = account;
  return {
    account: accountId,
    merchantAccountId: accountId,
    accountLabel: name,
    result: 'matched',
    threeDSecurePolicy: account.threeDSecurePolicy,
    why: `Matched ${name}: it takes ${normalized.currency} ${typeLabel} payments. ${matchBasis(account, normalized.paymentType)}`,
    technicalWhy:
      account.routingReasons?.[normalized.paymentType] ||
      `Matched by merchant policy: ${normalized.currency} + ${typeLabel}`,
  };
}

function skippedEntry(accountId, name, why, technicalWhy) {
  return {
    account: accountId,
    merchantAccountId: accountId,
    accountLabel: name,
    result: 'skipped',
    why,
    technicalWhy,
  };
}

function isCatalogObject(account) {
  return Boolean(account) && typeof account === 'object' && !Array.isArray(account);
}

module.exports = {
  resolveRoute,
};
