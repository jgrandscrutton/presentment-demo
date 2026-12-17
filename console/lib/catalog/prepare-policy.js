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

function preparePolicy({ merchantId, discoveredAccounts, policy, inheritedWarnings }) {
  const warnings = inheritedWarnings.map((item) =>
    plainWarning(
      typeof item?.code === 'string' ? item.code : 'POLICY_WARNING',
      'The routing rules reported a warning.',
      typeof item?.message === 'string'
        ? item.message
        : 'The routing policy reported a warning.'
    )
  );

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

  if (!policy.accounts || typeof policy.accounts !== 'object' || Array.isArray(policy.accounts)) {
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
  const entries = new Map();
  const threeDSecurePolicies = new Map();

  for (const [merchantAccountId, rawEntry] of Object.entries(policy.accounts)) {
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

    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      const normalized = normalizeOverlayEntry(
        rawEntry,
        merchantAccountId,
        discovered.currency,
        warnings,
        defaultThreeDSecurePolicy(discovered.currency)
      );
      if (normalized) entries.set(merchantAccountId, normalized);
      continue;
    }

    const threeDSecurePolicy = normalizeThreeDSecureOverlay(
      rawEntry,
      merchantAccountId,
      discovered.currency,
      warnings
    );
    threeDSecurePolicies.set(merchantAccountId, threeDSecurePolicy);
    const normalized = normalizeOverlayEntry(
      rawEntry,
      merchantAccountId,
      discovered.currency,
      warnings,
      threeDSecurePolicy
    );
    if (!normalized) continue;

    if (discovered.status !== 'active' && normalized.paymentTypes.length > 0) {
      warnings.push(
        plainWarning(
          'POLICY_ACCOUNT_INACTIVE',
          'Routing roles for an inactive account were ignored.',
          `Routing roles for inactive account ${merchantAccountId} were ignored.`
        )
      );
      normalized.paymentTypes = [];
    }
    if (discovered.status !== 'active') normalized.paymentMethods = [];
    entries.set(merchantAccountId, normalized);
  }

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
        return preparation('rejected', warnings, threeDSecurePolicies);
      }
      claimedRoutes.set(route, merchantAccountId);
    }
  }

  return { entries, threeDSecurePolicies, warnings, policyStatus: 'applied' };
}

module.exports = {
  preparePolicy,
};
