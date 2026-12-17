'use strict';

/**
 * Routing rules page copy and view model: the notices and problem messages the
 * presenter sees, the account and policy wording, and the route-mapping view that
 * the page renders. Pure functions of the catalogue, the policy and the request.
 */

const { PAYMENT_TYPES } = require('../lib/payments/payment-types');
const { PAYMENT_TYPE_LONG_LABELS } = require('../public/scripts/console/labels');
const { displayTimestamp } = require('./format');

const NOTICE_COPY = Object.freeze({
  saved: {
    kind: 'success',
    title: 'Routing saved',
    message: 'The new routing is in place for this demo.',
  },
  restored: {
    kind: 'success',
    title: 'Starting routing restored',
    message: 'The starting set-up is back in place.',
  },
});
const PROBLEM_COPY = Object.freeze({
  PASSCODE_NOT_CONFIGURED: {
    headline: 'Editing is switched off',
    message: 'No presenter passcode is set for this demo, so the routing rules cannot be changed.',
  },
  LOGIN_FAILED: {
    headline: 'Passcode not accepted',
    message: 'That presenter passcode was not accepted.',
  },
  LOGIN_TEMPORARILY_LOCKED: {
    headline: 'Too many attempts',
    message: 'Wait one minute, then reload and try again.',
  },
  FORM_EXPIRED: {
    headline: 'This form has expired',
    message: 'Reload the page and try again.',
  },
  POLICY_ASSIGNMENT_INVALID: {
    headline: 'Check your route choices',
    message: 'Each route needs exactly one choice.',
  },
  CATALOG_UNAVAILABLE: {
    headline: 'Merchant accounts are not available',
    message: 'Merchant account details are not available right now. Check the readiness page, then try again.',
  },
  CATALOG_REFRESH_FAILED: {
    headline: 'Merchant accounts could not be refreshed',
    message: 'Nothing was changed. Check the readiness page, then try again.',
  },
  CATALOG_CHANGED_DURING_UPDATE: {
    headline: 'Merchant accounts changed while you were editing',
    message: 'Reload the page and check the routes before saving again.',
  },
  POLICY_ACCOUNT_INVALID: {
    headline: 'One of the chosen accounts is no longer eligible',
    message: 'Reload the page and choose again.',
  },
  POLICY_BASELINE_NOT_FOUND: {
    headline: 'The starting routing could not be found',
    message: 'Nothing was restored.',
  },
  POLICY_ROLLBACK_FAILED: {
    headline: 'The routing could not be put back',
    message: 'Check the readiness page before presenting.',
  },
  RESTORE_CONFIRMATION_REQUIRED: {
    headline: 'Confirm the restore first',
    message: 'Tick the box to confirm the restore.',
  },
  ROUTE_MAPPING_FAILED: {
    headline: 'The routing change did not go through',
    message: 'The routing could not be changed safely. The previous routing remains in place.',
  },
});
const DEFAULT_PROBLEM_COPY = Object.freeze({
  headline: 'The routing change did not go through',
  message: 'The previous routing remains in place.',
});

// Business copy is fixed here. The raw error text (which may name internal
// terms) is never sent to the page.
function problemView(code) {
  const copy = PROBLEM_COPY[code] || DEFAULT_PROBLEM_COPY;
  return {
    headline: copy.headline,
    message: copy.message,
  };
}

function safeCatalogState(service) {
  try {
    const state = service.getState();
    return state && typeof state === 'object' && !Array.isArray(state)
      ? state
      : null;
  } catch {
    return null;
  }
}

function paymentMethodLabel(account) {
  const paymentMethods = Array.isArray(account.paymentMethods)
    ? account.paymentMethods.filter((paymentMethod) =>
        ['card', 'paypal'].includes(paymentMethod)
      )
    : [];
  return paymentMethods.length > 0
    ? paymentMethods
        .map((paymentMethod) => (paymentMethod === 'paypal' ? 'PayPal' : 'Card'))
        .join(' · ')
    : 'None';
}

function policyStatusLabel(status) {
  if (status === 'applied') return 'Your routing rules are in use';
  if (typeof status !== 'string' || ['not_loaded', 'none'].includes(status)) return 'Automatic routing only';
  return 'Routing rules need review';
}

function selectedAccountId(accounts, currency, paymentType) {
  return accounts.find(
    (account) =>
      account.status === 'active' &&
      account.currency === currency &&
      Array.isArray(account.paymentTypes) &&
      account.paymentTypes.includes(paymentType)
  )?.merchantAccountId || null;
}

// One route (a currency and a payment type): the account the catalogue has now,
// the account the form shows (a submitted choice wins), and the eligible options.
function routeView(paymentType, { currency, eligible, accounts, labelById, submittedAssignments }) {
  const routeKey = `${currency}:${paymentType}`;
  const current = selectedAccountId(accounts, currency, paymentType);
  const selected = submittedAssignments?.has(routeKey)
    ? submittedAssignments.get(routeKey)
    : current;
  return {
    paymentType,
    paymentTypeLabel: PAYMENT_TYPE_LONG_LABELS[paymentType],
    fieldName: `route_${currency}_${paymentType}`,
    currentAccountLabel: current ? labelById.get(current) || current : null,
    isUnassigned: !selected,
    options: eligible.map((account) => ({
      merchantAccountId: account.merchantAccountId,
      label: account.label,
      isDefault: account.isDefault === true,
      selected: selected === account.merchantAccountId,
    })),
  };
}

function routeGroupFor(currency, { activeAccounts, ...context }) {
  const eligible = activeAccounts
    .filter((account) => account.currency === currency)
    .sort((left, right) =>
      left.merchantAccountId.localeCompare(right.merchantAccountId)
    );
  return {
    currency,
    routes: PAYMENT_TYPES.map((paymentType) => routeView(paymentType, {
      currency,
      eligible,
      ...context,
    })),
  };
}

// One group per active currency, in currency order.
function routeGroupsFor({ accounts, activeAccounts, labelById, submittedAssignments }) {
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))]
    .filter((currency) => /^[A-Z]{3}$/.test(currency || ''))
    .sort();
  return currencies.map((currency) => routeGroupFor(currency, {
    activeAccounts,
    accounts,
    labelById,
    submittedAssignments,
  }));
}

function accountRowView(account) {
  return {
    merchantAccountId: account.merchantAccountId,
    label: account.label,
    currency: account.currency,
    status: account.status === 'active' ? 'Active' : 'Not active',
    isDefault: account.isDefault === true,
    paymentMethodLabel: paymentMethodLabel(account),
    threeDSecureLabel:
      account.threeDSecurePolicy === 'required' ? 'Required' : 'Optional',
    roleLabel:
      Array.isArray(account.paymentTypes) && account.paymentTypes.length > 0
        ? account.paymentTypes.map((type) => PAYMENT_TYPE_LONG_LABELS[type]).join(' · ')
        : 'Available · not assigned',
  };
}

function buildRouteMappingViewModel(
  state,
  { baselineAvailable = false, submittedAssignments = null } = {}
) {
  const catalogAvailable = state?.status === 'ok' && Array.isArray(state.accounts);
  const accounts = catalogAvailable ? state.accounts : [];
  const activeAccounts = accounts.filter((account) => account?.status === 'active');
  const labelById = new Map(accounts.map((account) => [account.merchantAccountId, account.label]));
  const routeGroups = routeGroupsFor({
    accounts,
    activeAccounts,
    labelById,
    submittedAssignments,
  });

  return {
    title: 'Routing rules',
    catalogAvailable,
    catalogStatusLabel: catalogAvailable
      ? 'Merchant accounts ready'
      : 'Merchant accounts unavailable',
    lastChecked:
      typeof state?.discoveredAt === 'string'
        ? `Checked ${displayTimestamp(state.discoveredAt, 'Not yet checked')}`
        : 'Not yet checked',
    policyStatusLabel: policyStatusLabel(state?.policyStatus),
    routeGroups,
    hasRoutes: routeGroups.length > 0,
    accounts: accounts.map(accountRowView),
    baselineAvailable,
  };
}

module.exports = {
  NOTICE_COPY,
  buildRouteMappingViewModel,
  problemView,
  safeCatalogState,
};
