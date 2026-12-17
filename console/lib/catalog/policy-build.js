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

function validateAccounts(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new PolicyUpdateError('A current discovered account catalog is required.', {
      code: 'CATALOG_UNAVAILABLE',
    });
  }

  const ids = new Set();
  for (const account of accounts) {
    if (
      !account ||
      typeof account !== 'object' ||
      typeof account.merchantAccountId !== 'string' ||
      account.merchantAccountId.trim() === '' ||
      typeof account.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(account.currency) ||
      !['active', 'suspended'].includes(account.status)
    ) {
      throw new PolicyUpdateError('The current account catalog is not safe to edit.', {
        code: 'CATALOG_INVALID',
      });
    }
    if (!['required', 'optional'].includes(account.threeDSecurePolicy)) {
      throw new PolicyUpdateError(
        'The current account catalog has an invalid 3D Secure policy.',
        { code: 'CATALOG_INVALID' }
      );
    }
    if (!Array.isArray(account.paymentMethods)) {
      throw new PolicyUpdateError(
        'The current account catalog has invalid payment-method capabilities.',
        { code: 'CATALOG_INVALID' }
      );
    }
    const paymentMethods = new Set();
    for (const paymentMethod of account.paymentMethods) {
      if (
        !IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod) ||
        paymentMethods.has(paymentMethod)
      ) {
        throw new PolicyUpdateError(
          'The current account catalog has invalid payment-method capabilities.',
          { code: 'CATALOG_INVALID' }
        );
      }
      paymentMethods.add(paymentMethod);
    }
    if (
      (account.status === 'active' && !paymentMethods.has('card')) ||
      (account.status !== 'active' && paymentMethods.size > 0)
    ) {
      throw new PolicyUpdateError(
        'The current account catalog has unsafe payment-method capabilities.',
        { code: 'CATALOG_INVALID' }
      );
    }
    if (ids.has(account.merchantAccountId)) {
      throw new PolicyUpdateError('The current account catalog contains duplicate IDs.', {
        code: 'CATALOG_INVALID',
      });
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

function buildRoutingPolicy({ merchantId, accounts, assignments } = {}) {
  safePolicyFilename(merchantId);
  validateAccounts(accounts);
  if (!Array.isArray(assignments)) {
    throw new PolicyUpdateError('Route assignments must be submitted as a list.', {
      code: 'POLICY_ASSIGNMENT_INVALID',
    });
  }

  const activeAccounts = accounts.filter((account) => account.status === 'active');
  const activeById = new Map(
    activeAccounts.map((account) => [account.merchantAccountId, account])
  );
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))].sort();
  const expectedRoutes = new Set(
    currencies.flatMap((currency) =>
      PAYMENT_TYPES.map((paymentType) => `${currency}:${paymentType}`)
    )
  );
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

  const policyAccounts = {};
  for (const account of accounts) {
    const paymentTypes = PAYMENT_TYPES.filter(
      (paymentType) =>
        selectedByRoute.get(`${account.currency}:${paymentType}`) ===
        account.merchantAccountId
    );
    // An account without a label is saved without one, so the plain
    // fallback name is used and no account ID is written as a label.
    policyAccounts[account.merchantAccountId] = {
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

  const policy = {
    merchantId: merchantId.trim(),
    accounts: policyAccounts,
  };
  const validation = buildMerchantAccountCatalog({
    merchantId: merchantId.trim(),
    discoveredAccounts: accounts.map(discoveredAccountCopy),
    policy,
  });
  if (validation.policyStatus !== 'applied') {
    throw new PolicyUpdateError('The proposed routing policy was rejected.', {
      code: 'POLICY_VALIDATION_FAILED',
    });
  }
  return policy;
}

module.exports = {
  buildRoutingPolicy,
};
