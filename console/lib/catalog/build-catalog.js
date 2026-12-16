'use strict';

// Builds the merchant account catalog the console routes against: each discovered
// account with its payment types, payment methods and 3D Secure policy, after the
// routing-policy overlay and automatic assignment. Output is validated before it
// is returned. Used by ./service.js and ./policy-writer.js.

const { deepFreeze } = require('./copies');
const { PAYMENT_TYPES } = require('../payments/payment-types');
const { warning } = require('./policy');
const {
  DEFAULT_PAYMENT_METHODS,
  IMPLEMENTED_PAYMENT_METHODS,
  KNOWN_PAYMENT_METHODS,
  normalizePaymentMethod,
  sortPaymentMethods,
} = require('../payment-methods');
const {
  ALLOWED_PAYMENT_TYPES,
  validateMerchantAccounts,
} = require('./validate-catalog');
const {
  THREE_D_SECURE_REQUIRED,
  defaultThreeDSecurePolicy,
  normalizeThreeDSecurePolicy,
} = require('../three-d-secure');

// The page shows the plain message; the raw text (with account and gateway
// IDs) is kept in the API response only.
function plainWarning(code, message, technicalDetail = message) {
  return Object.freeze({ ...warning(code, message), technicalDetail });
}

function compareStrings(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function compareAccounts(left, right) {
  return (
    compareStrings(left.currency, right.currency) ||
    compareStrings(left.merchantAccountId, right.merchantAccountId)
  );
}

function normalizeThreeDSecureOverlay(entry, merchantAccountId, currency, warnings) {
  if (entry.threeDSecurePolicy === undefined) {
    return defaultThreeDSecurePolicy(currency);
  }

  const policy = normalizeThreeDSecurePolicy(entry.threeDSecurePolicy);
  if (policy) return policy;

  warnings.push(
    plainWarning(
      'POLICY_3DS_POLICY_INVALID',
      'One account has an invalid bank check setting, so the bank check is required for it.',
      `The Card 3D Secure policy for ${merchantAccountId} is invalid; required authentication is active.`
    )
  );
  return THREE_D_SECURE_REQUIRED;
}

function normalizeOverlayEntry(
  entry,
  merchantAccountId,
  currency,
  warnings,
  threeDSecurePolicy
) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    warnings.push(
      plainWarning(
        'POLICY_ENTRY_INVALID',
        'A routing rule entry is invalid, and it was ignored.',
        `The routing policy entry for ${merchantAccountId} is invalid and was ignored.`
      )
    );
    return null;
  }

  const normalized = {
    label:
      typeof entry.label === 'string' && entry.label.trim() !== ''
        ? entry.label.trim()
        : null,
    paymentTypes: [],
    paymentMethods: [...DEFAULT_PAYMENT_METHODS],
    threeDSecurePolicy,
  };

  if (!Array.isArray(entry.paymentTypes)) {
    warnings.push(
      plainWarning(
        'POLICY_PAYMENT_TYPES_INVALID',
        'The payment types for one account are invalid, and they were ignored.',
        `The routing policy payment types for ${merchantAccountId} are invalid and were ignored.`
      )
    );
    return null;
  }

  for (const paymentType of entry.paymentTypes) {
    if (!ALLOWED_PAYMENT_TYPES.has(paymentType)) {
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_TYPE_UNSUPPORTED',
          'A routing rule uses a payment type this demo does not support, and it was ignored.',
          `The routing policy for ${merchantAccountId} contains unsupported payment type ${String(paymentType)} and was ignored.`
        )
      );
      return null;
    }
    if (!normalized.paymentTypes.includes(paymentType)) {
      normalized.paymentTypes.push(paymentType);
    }
  }

  if (entry.paymentMethods === undefined) return normalized;
  if (!Array.isArray(entry.paymentMethods)) {
    warnings.push(
      plainWarning(
        'POLICY_PAYMENT_METHODS_INVALID',
        'The payment methods for one account are invalid, so it is available for cards only.',
        `The payment methods for ${merchantAccountId} are invalid; card-only availability is active.`
      )
    );
    return normalized;
  }

  for (const rawMethod of entry.paymentMethods) {
    const paymentMethod = normalizePaymentMethod(rawMethod);
    if (!paymentMethod) {
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_METHOD_UNSUPPORTED',
          'A routing rule uses a payment method this demo does not support, and it was ignored.',
          `The routing policy for ${merchantAccountId} contains unsupported payment method ${String(rawMethod)} and it was ignored.`
        )
      );
      continue;
    }
    if (!IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod)) {
      const knownMethod = KNOWN_PAYMENT_METHODS.has(paymentMethod)
        ? paymentMethod
        : String(rawMethod);
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_METHOD_NOT_IMPLEMENTED',
          'A payment method in the routing rules is not built into this demo, so it was ignored for that account.',
          `Payment method ${knownMethod} is not implemented by this demo and was ignored for ${merchantAccountId}.`
        )
      );
      continue;
    }
    normalized.paymentMethods.push(paymentMethod);
  }
  normalized.paymentMethods = sortPaymentMethods(normalized.paymentMethods);

  return normalized;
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

  if (!policy) {
    return {
      entries: new Map(),
      threeDSecurePolicies: new Map(),
      warnings,
      policyStatus: 'none',
    };
  }

  if (policy.merchantId !== merchantId) {
    warnings.push(
      plainWarning(
        'POLICY_MERCHANT_ID_MISMATCH',
        'The routing rules belong to a different Braintree merchant, so the whole set was ignored.',
        `The routing policy does not match connected gateway ${merchantId}; the whole policy was ignored.`
      )
    );
    return {
      entries: new Map(),
      threeDSecurePolicies: new Map(),
      warnings,
      policyStatus: 'ignored',
    };
  }

  if (!policy.accounts || typeof policy.accounts !== 'object' || Array.isArray(policy.accounts)) {
    warnings.push(
      plainWarning(
        'POLICY_INVALID',
        'The routing rules have no valid list of accounts, so automatic assignment is used.',
        `The routing policy for gateway ${merchantId} has no valid accounts map; automatic assignment is active.`
      )
    );
    return {
      entries: new Map(),
      threeDSecurePolicies: new Map(),
      warnings,
      policyStatus: 'rejected',
    };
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
        return {
          entries: new Map(),
          threeDSecurePolicies,
          warnings,
          policyStatus: 'rejected',
        };
      }
      claimedRoutes.set(route, merchantAccountId);
    }
  }

  return { entries, threeDSecurePolicies, warnings, policyStatus: 'applied' };
}

function autoReason(currency, activeAccounts, primary) {
  if (activeAccounts.length === 1) {
    return `Matched automatically: the only active ${currency} account`;
  }
  if (primary.isDefault) {
    return `Matched automatically: the default ${currency} account`;
  }
  return `Matched automatically: the first active ${currency} account`;
}

function finalizeAccount(account) {
  const sourceValues = [...new Set(Object.values(account.paymentTypeSources))];
  const roleSource = sourceValues.length === 0
    ? null
    : sourceValues.length === 1
      ? sourceValues[0]
      : 'mixed';
  const assignmentState = account.status !== 'active'
    ? 'inactive'
    : account.paymentTypes.length > 0
      ? 'assigned'
      : 'available_not_assigned';

  let purpose;
  if (assignmentState === 'inactive') {
    purpose = `Not used for routing: Braintree reports this account as ${account.status}.`;
  } else if (assignmentState === 'available_not_assigned') {
    purpose = 'Available, not assigned. Set a route for it in Routing rules.';
  } else if (roleSource === 'policy') {
    purpose = 'Payment roles set by your routing rules.';
  } else if (roleSource === 'auto') {
    purpose = 'Payment roles set automatically from the accounts Braintree reports.';
  } else {
    purpose = 'Payment roles set by your routing rules and automatically.';
  }

  return {
    ...account,
    roleSource,
    assignmentState,
    purpose,
  };
}

// Accounts without a label get a plain name, such as "GBP account 2". The
// merchant account ID stays out of Business view.
function fallbackAccountLabel(discovered, discoveredAccounts) {
  const sameCurrency = discoveredAccounts.filter(
    (account) => account.currency === discovered.currency
  );
  if (sameCurrency.length < 2) return `${discovered.currency} account`;
  return `${discovered.currency} account ${sameCurrency.indexOf(discovered) + 1}`;
}

function buildMerchantAccountCatalog({
  merchantId,
  discoveredAccounts,
  policy = null,
  warnings: inheritedWarnings = [],
} = {}) {
  if (typeof merchantId !== 'string' || merchantId.trim() === '') {
    throw new TypeError('A gateway merchant ID is required to build the catalog');
  }
  if (!Array.isArray(discoveredAccounts) || discoveredAccounts.length === 0) {
    throw new TypeError('At least one discovered merchant account is required');
  }

  const defaults = discoveredAccounts.filter((account) => account.isDefault === true);
  if (defaults.length !== 1) {
    throw new TypeError(
      `Merchant account discovery must return exactly one default account; received ${defaults.length}`
    );
  }
  if (defaults[0].status !== 'active') {
    throw new TypeError(
      `Merchant account discovery default account ${defaults[0].merchantAccountId} must be active`
    );
  }

  const prepared = preparePolicy({
    merchantId: merchantId.trim(),
    discoveredAccounts,
    policy,
    inheritedWarnings,
  });

  const working = discoveredAccounts.map((discovered) => {
    const overlay = prepared.entries.get(discovered.merchantAccountId);
    const paymentTypes = [];
    const paymentTypeSources = {};
    const routingReasons = {};

    if (discovered.status === 'active' && overlay) {
      for (const paymentType of overlay.paymentTypes) {
        paymentTypes.push(paymentType);
        paymentTypeSources[paymentType] = 'policy';
        routingReasons[paymentType] = 'Matched by merchant policy';
      }
    }

    return {
      key: discovered.merchantAccountId,
      label: overlay?.label || fallbackAccountLabel(discovered, discoveredAccounts),
      merchantAccountId: discovered.merchantAccountId,
      currency: discovered.currency,
      paymentTypes,
      paymentMethods:
        discovered.status === 'active'
          ? [...(overlay?.paymentMethods || DEFAULT_PAYMENT_METHODS)]
          : [],
      threeDSecurePolicy:
        prepared.threeDSecurePolicies.get(discovered.merchantAccountId) ||
        overlay?.threeDSecurePolicy ||
        defaultThreeDSecurePolicy(discovered.currency),
      paymentTypeSources,
      routingReasons,
      environment: 'sandbox',
      status: discovered.status,
      isDefault: discovered.isDefault,
    };
  });

  const currencies = [...new Set(working.map((account) => account.currency))].sort();
  for (const currency of currencies) {
    const activeAccounts = working
      .filter((account) => account.currency === currency && account.status === 'active')
      .sort((left, right) =>
        compareStrings(left.merchantAccountId, right.merchantAccountId)
      );
    if (activeAccounts.length === 0) continue;

    const autoCandidates = activeAccounts.filter(
      (account) => !prepared.entries.has(account.merchantAccountId)
    );
    if (autoCandidates.length === 0) continue;

    const primary =
      autoCandidates.find((account) => account.isDefault) || autoCandidates[0];
    const reason = autoReason(currency, activeAccounts, primary);

    for (const paymentType of PAYMENT_TYPES) {
      const alreadyClaimed = activeAccounts.some((account) =>
        account.paymentTypes.includes(paymentType)
      );
      if (alreadyClaimed) continue;

      primary.paymentTypes.push(paymentType);
      primary.paymentTypeSources[paymentType] = 'auto';
      primary.routingReasons[paymentType] = reason;
    }
  }

  const accounts = working.map(finalizeAccount).sort(compareAccounts);
  validateMerchantAccounts(accounts);

  return deepFreeze({
    accounts,
    warnings: prepared.warnings,
    policyStatus: prepared.policyStatus,
  });
}

module.exports = {
  buildMerchantAccountCatalog,
};
