'use strict';

// Turns the route assignments a merchant submits into a routing-policy document,
// after checking the discovered accounts and that every route is covered exactly
// once. Pure: no file access. Used by policy-writer.js.

const { buildMerchantAccountCatalog } = require('./build-catalog');
const { IMPLEMENTED_PAYMENT_METHODS } = require('../payment-methods');
const { PAYMENT_TYPES } = require('../payments/payment-types');
const { safePolicyFilename } = require('./policy');
const { PolicyUpdateError } = require('./policy-update-error');

const PAYMENT_TYPE_SET = new Set(PAYMENT_TYPES);

function requireAssignmentCurrency(value) {
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value.trim())) {
    throw new PolicyUpdateError('Every route assignment needs a valid currency.', {
      code: 'POLICY_ASSIGNMENT_INVALID',
    });
  }
  return value.trim().toUpperCase();
}

function discoveredAccountCopy(account) {
  return {
    merchantAccountId: account.merchantAccountId,
    currency: account.currency,
    status: account.status,
    isDefault: account.isDefault === true,
  };
}

function catalogInvalid(message) {
  return new PolicyUpdateError(message, { code: 'CATALOG_INVALID' });
}

function assertAccountShape(account) {
  if (
    !account ||
    typeof account !== 'object' ||
    typeof account.merchantAccountId !== 'string' ||
    account.merchantAccountId.trim() === '' ||
    typeof account.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(account.currency) ||
    !['active', 'suspended'].includes(account.status)
  ) {
    throw catalogInvalid('The current account catalog is not safe to edit.');
  }
  if (!['required', 'optional'].includes(account.threeDSecurePolicy)) {
    throw catalogInvalid('The current account catalog has an invalid 3D Secure policy.');
  }
}

// Each method must be implemented and listed once. An active account must be
// able to take cards; a suspended one must have no methods at all.
function assertAccountPaymentMethods(account) {
  if (!Array.isArray(account.paymentMethods)) {
    throw catalogInvalid('The current account catalog has invalid payment-method capabilities.');
  }
  const paymentMethods = new Set();
  for (const paymentMethod of account.paymentMethods) {
    if (
      !IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod) ||
      paymentMethods.has(paymentMethod)
    ) {
      throw catalogInvalid('The current account catalog has invalid payment-method capabilities.');
    }
    paymentMethods.add(paymentMethod);
  }
  if (
    (account.status === 'active' && !paymentMethods.has('card')) ||
    (account.status !== 'active' && paymentMethods.size > 0)
  ) {
    throw catalogInvalid('The current account catalog has unsafe payment-method capabilities.');
  }
}

function validateAccounts(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new PolicyUpdateError('A current discovered account catalog is required.', {
      code: 'CATALOG_UNAVAILABLE',
    });
  }

  const ids = new Set();
  for (const account of accounts) {
    assertAccountShape(account);
    assertAccountPaymentMethods(account);
    if (ids.has(account.merchantAccountId)) {
      throw catalogInvalid('The current account catalog contains duplicate IDs.');
    }
    ids.add(account.merchantAccountId);
  }
}

// Checks one submitted assignment and returns its account ID, or null for
// "no account" (the route is left unassigned).
function assignmentAccountId(assignment, currency, activeById) {
  const rawAccountId = assignment.merchantAccountId;
  const merchantAccountId = rawAccountId == null || rawAccountId === ''
    ? null
    : typeof rawAccountId === 'string'
      ? rawAccountId.trim()
      : null;
  if (rawAccountId != null && rawAccountId !== '' && !merchantAccountId) {
    throw new PolicyUpdateError('A route assignment contains an invalid account ID.', {
      code: 'POLICY_ASSIGNMENT_INVALID',
    });
  }
  if (merchantAccountId) {
    const account = activeById.get(merchantAccountId);
    if (!account || account.currency !== currency) {
      throw new PolicyUpdateError(
        'A route can only use an active account discovered for the same currency.',
        { code: 'POLICY_ACCOUNT_INVALID' }
      );
    }
  }
  return merchantAccountId;
}

function assertAssignmentList(assignments) {
  if (!Array.isArray(assignments)) {
    throw new PolicyUpdateError('Route assignments must be submitted as a list.', {
      code: 'POLICY_ASSIGNMENT_INVALID',
    });
  }
}

// The routes that must be assigned: every payment type in every currency that
// an active account uses.
function expectedRoutesFor(activeAccounts) {
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))].sort();
  return new Set(
    currencies.flatMap((currency) =>
      PAYMENT_TYPES.map((paymentType) => `${currency}:${paymentType}`)
    )
  );
}

// Returns the chosen account ID for each route, keyed by "CUR:paymentType".
function selectRoutes(assignments, activeById, expectedRoutes) {
  const selectedByRoute = new Map();

  for (const assignment of assignments) {
    if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment)) {
      throw new PolicyUpdateError('A route assignment is malformed.', {
        code: 'POLICY_ASSIGNMENT_INVALID',
      });
    }
    const currency = requireAssignmentCurrency(assignment.currency);
    const paymentType = assignment.paymentType;
    if (!PAYMENT_TYPE_SET.has(paymentType)) {
      throw new PolicyUpdateError('A route assignment contains an unsupported payment type.', {
        code: 'POLICY_ASSIGNMENT_INVALID',
      });
    }
    const route = `${currency}:${paymentType}`;
    if (!expectedRoutes.has(route) || selectedByRoute.has(route)) {
      throw new PolicyUpdateError('Route assignments must cover each discovered route once.', {
        code: 'POLICY_ASSIGNMENT_INVALID',
      });
    }
    selectedByRoute.set(route, assignmentAccountId(assignment, currency, activeById));
  }

  if (selectedByRoute.size !== expectedRoutes.size) {
    throw new PolicyUpdateError('Route assignments are incomplete.', {
      code: 'POLICY_ASSIGNMENT_INVALID',
    });
  }
  return selectedByRoute;
}

function policyAccountFor(account, selectedByRoute) {
  const paymentTypes = PAYMENT_TYPES.filter(
    (paymentType) =>
      selectedByRoute.get(`${account.currency}:${paymentType}`) ===
      account.merchantAccountId
  );
  return {
    // An account without a label is saved without one, so the plain
    // fallback name is used and no account ID is written as a label.
    ...(typeof account.label === 'string' && account.label.trim() !== ''
      ? { label: account.label.trim() }
      : {}),
    paymentTypes,
    paymentMethods:
      account.status === 'active' && Array.isArray(account.paymentMethods)
        ? [...account.paymentMethods]
        : [],
    threeDSecurePolicy: account.threeDSecurePolicy,
  };
}

function buildPolicyDocument(merchantId, accounts, selectedByRoute) {
  const policyAccounts = {};
  for (const account of accounts) {
    policyAccounts[account.merchantAccountId] = policyAccountFor(account, selectedByRoute);
  }
  return {
    merchantId: merchantId.trim(),
    accounts: policyAccounts,
  };
}

// Runs the same catalog build that the routing service runs before it applies
// a policy, so a document is only saved if it would be applied.
function assertPolicyWouldApply(policy, accounts) {
  const validation = buildMerchantAccountCatalog({
    merchantId: policy.merchantId,
    discoveredAccounts: accounts.map(discoveredAccountCopy),
    policy,
  });
  if (validation.policyStatus !== 'applied') {
    throw new PolicyUpdateError('The proposed routing policy was rejected.', {
      code: 'POLICY_VALIDATION_FAILED',
    });
  }
}

function buildRoutingPolicy({ merchantId, accounts, assignments } = {}) {
  safePolicyFilename(merchantId);
  validateAccounts(accounts);
  assertAssignmentList(assignments);

  const activeAccounts = accounts.filter((account) => account.status === 'active');
  const activeById = new Map(
    activeAccounts.map((account) => [account.merchantAccountId, account])
  );
  const selectedByRoute = selectRoutes(
    assignments,
    activeById,
    expectedRoutesFor(activeAccounts)
  );

  const policy = buildPolicyDocument(merchantId, accounts, selectedByRoute);
  assertPolicyWouldApply(policy, accounts);
  return policy;
}

module.exports = {
  buildRoutingPolicy,
};
