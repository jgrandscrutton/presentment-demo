'use strict';

// Checks the catalog that comes back after a policy save or restore. The refresh
// must be ok, the discovered accounts must be the ones the save was made against,
// and every route must resolve to the account the saved policy names. Used by
// policy-writer.js; a failed check makes the writer roll the file back.

const { PAYMENT_TYPES } = require('../payments/payment-types');
const { PolicyUpdateError } = require('./policy-update-error');

function assertRefreshResult(state, { allowMissingPolicy = false } = {}) {
  if (!state || state.status !== 'ok') {
    throw new PolicyUpdateError('Catalog refresh failed after the policy change.', {
      code: 'CATALOG_REFRESH_FAILED',
    });
  }
  if (!allowMissingPolicy && state.policyStatus !== 'applied') {
    throw new PolicyUpdateError('The refreshed catalog rejected the policy change.', {
      code: 'POLICY_VALIDATION_FAILED',
    });
  }
  return state;
}

function discoveryFingerprint(accounts) {
  if (!Array.isArray(accounts)) return null;
  return accounts
    .map((account) => ({
      merchantAccountId: account?.merchantAccountId,
      currency: account?.currency,
      status: account?.status,
      isDefault: account?.isDefault === true,
    }))
    .sort((left, right) =>
      String(left.merchantAccountId).localeCompare(String(right.merchantAccountId))
    );
}

function catalogChangedProblem() {
  return new PolicyUpdateError(
    'Merchant accounts changed while the route policy was being saved. Reload the editor before trying again.',
    { code: 'CATALOG_CHANGED_DURING_UPDATE' }
  );
}

function assertRefreshedPolicy(state, { merchantId, accounts, policy }) {
  if (
    state.gatewayMerchantId !== merchantId ||
    JSON.stringify(discoveryFingerprint(state.accounts)) !==
      JSON.stringify(discoveryFingerprint(accounts))
  ) {
    throw catalogChangedProblem();
  }

  const refreshedAccounts = state.accounts;
  const activeCurrencies = [...new Set(
    accounts
      .filter((account) => account.status === 'active')
      .map((account) => account.currency)
  )].sort();
  for (const currency of activeCurrencies) {
    for (const paymentType of PAYMENT_TYPES) {
      const expected = Object.entries(policy.accounts).find(
        ([merchantAccountId, entry]) =>
          accounts.some(
            (account) =>
              account.merchantAccountId === merchantAccountId &&
              account.currency === currency &&
              account.status === 'active'
          ) &&
          entry.paymentTypes.includes(paymentType)
      )?.[0] || null;
      const actualMatches = refreshedAccounts.filter(
        (account) =>
          account.status === 'active' &&
          account.currency === currency &&
          Array.isArray(account.paymentTypes) &&
          account.paymentTypes.includes(paymentType)
      );
      const actual = actualMatches.length === 1
        ? actualMatches[0].merchantAccountId
        : null;
      if (actualMatches.length > 1 || actual !== expected) {
        throw catalogChangedProblem();
      }
    }
  }
  return state;
}

module.exports = {
  assertRefreshResult,
  assertRefreshedPolicy,
};
