'use strict';

// Checks the routing-policy file against the discovered accounts before any route
// is assigned. Returns the usable overlay entries, the 3D Secure policies, the
// warnings to show, and a policyStatus: none, ignored, rejected or applied. A file
// that names the wrong gateway, has no accounts map, or claims one route twice is
// not applied. Used by build-catalog.js.

const { defaultThreeDSecurePolicy } = require('../three-d-secure');
const {
  normalizeOverlayEntry,
  normalizeThreeDSecureOverlay,
  plainWarning,
} = require('./policy-overlay');

// A result that applies no overlay entries. Only the 3D Secure policies and the
// warnings can survive, which the duplicate-route rejection relies on.
function preparation(policyStatus, warnings, threeDSecurePolicies = new Map()) {
  return {
    entries: new Map(),
    threeDSecurePolicies,
    warnings,
    policyStatus,
  };
}

function inheritedWarningsFrom(inheritedWarnings) {
  return inheritedWarnings.map((item) =>
    plainWarning(
      typeof item?.code === 'string' ? item.code : 'POLICY_WARNING',
      'The routing rules reported a warning.',
      typeof item?.message === 'string'
        ? item.message
        : 'The routing policy reported a warning.'
    )
  );
}

function hasAccountsMap(policy) {
  return Boolean(policy.accounts)
    && typeof policy.accounts === 'object'
    && !Array.isArray(policy.accounts);
}

// An inactive account keeps its overlay entry but loses its roles and payment methods.
function deactivateIfInactive(entry, discovered, merchantAccountId, warnings) {
  if (discovered.status !== 'active' && entry.paymentTypes.length > 0) {
    warnings.push(
      plainWarning(
        'POLICY_ACCOUNT_INACTIVE',
        'Routing roles for an inactive account were ignored.',
        `Routing roles for inactive account ${merchantAccountId} were ignored.`
      )
    );
    entry.paymentTypes = [];
  }
  if (discovered.status !== 'active') entry.paymentMethods = [];
}

// Normalizes one entry of the accounts map. A non-object entry is reported as
// invalid by normalizeOverlayEntry. An object entry may also carry 3D Secure
// settings, which are recorded even when the rest of the entry is rejected.
function normalizeAccountEntry({
  rawEntry,
  merchantAccountId,
  discovered,
  warnings,
  threeDSecurePolicies,
}) {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
    return normalizeOverlayEntry(
      rawEntry,
      merchantAccountId,
      warnings,
      defaultThreeDSecurePolicy(discovered.currency)
    );
  }

  const threeDSecurePolicy = normalizeThreeDSecureOverlay(
    rawEntry,
    merchantAccountId,
    discovered.currency,
    warnings
  );
  threeDSecurePolicies.set(merchantAccountId, threeDSecurePolicy);
  return normalizeOverlayEntry(rawEntry, merchantAccountId, warnings, threeDSecurePolicy);
}

// Returns the normalized entries keyed by merchant account ID. Accounts the
// gateway does not have are reported and skipped.
function collectOverlayEntries({ merchantId, byId, accounts, warnings, threeDSecurePolicies }) {
  const entries = new Map();

  for (const [merchantAccountId, rawEntry] of Object.entries(accounts)) {
    const discovered = byId.get(merchantAccountId);
    if (!discovered) {
      warnings.push(
        plainWarning(
          'POLICY_ACCOUNT_NOT_FOUND',
          'The routing rules name an account that this Braintree merchant does not have, so it was ignored.',
          `Routing policy account ${merchantAccountId} is not present in gateway ${merchantId} and was ignored.`
        )
      );
      continue;
    }

    const normalized = normalizeAccountEntry({
      rawEntry,
      merchantAccountId,
      discovered,
      warnings,
      threeDSecurePolicies,
    });
    if (!normalized) continue;

    deactivateIfInactive(normalized, discovered, merchantAccountId, warnings);
    entries.set(merchantAccountId, normalized);
  }

  return entries;
}

// Returns true when two active accounts claim the same currency and payment
// type route. The first claim wins for the route; the second rejects the set.
function claimsDuplicateRoute(entries, byId, warnings) {
  const claimedRoutes = new Map();

  for (const [merchantAccountId, entry] of entries) {
    const account = byId.get(merchantAccountId);
    if (account.status !== 'active') continue;

    for (const paymentType of entry.paymentTypes) {
      const route = `${account.currency}:${paymentType}`;
      const previous = claimedRoutes.get(route);
      if (previous && previous !== merchantAccountId) {
        warnings.push(
          plainWarning(
            'POLICY_DUPLICATE_ROUTE',
            'Two accounts are given the same route, so the whole set of routing rules was rejected.',
            `The routing policy assigns ${route} to both ${previous} and ${merchantAccountId}; the whole policy was rejected.`
          )
        );
        return true;
      }
      claimedRoutes.set(route, merchantAccountId);
    }
  }

  return false;
}

function preparePolicy({ merchantId, discoveredAccounts, policy, inheritedWarnings }) {
  const warnings = inheritedWarningsFrom(inheritedWarnings);

  if (!policy) return preparation('none', warnings);

  if (policy.merchantId !== merchantId) {
    warnings.push(
      plainWarning(
        'POLICY_MERCHANT_ID_MISMATCH',
        'The routing rules belong to a different Braintree merchant, so the whole set was ignored.',
        `The routing policy does not match connected gateway ${merchantId}; the whole policy was ignored.`
      )
    );
    return preparation('ignored', warnings);
  }

  if (!hasAccountsMap(policy)) {
    warnings.push(
      plainWarning(
        'POLICY_INVALID',
        'The routing rules have no valid list of accounts, so automatic assignment is used.',
        `The routing policy for gateway ${merchantId} has no valid accounts map; automatic assignment is active.`
      )
    );
    return preparation('rejected', warnings);
  }

  const byId = new Map(
    discoveredAccounts.map((account) => [account.merchantAccountId, account])
  );
  const threeDSecurePolicies = new Map();
  const entries = collectOverlayEntries({
    merchantId,
    byId,
    accounts: policy.accounts,
    warnings,
    threeDSecurePolicies,
  });

  if (claimsDuplicateRoute(entries, byId, warnings)) {
    return preparation('rejected', warnings, threeDSecurePolicies);
  }

  return { entries, threeDSecurePolicies, warnings, policyStatus: 'applied' };
}

module.exports = {
  preparePolicy,
};
