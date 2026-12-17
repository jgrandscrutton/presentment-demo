'use strict';

// Builds the merchant account catalog the console routes against: each discovered
// account with its payment types, payment methods and 3D Secure policy, after the
// routing-policy overlay and automatic assignment. Output is validated before it
// is returned. The steps live beside this file: prepare-policy (the overlay check),
// policy-overlay (one entry), account-roles (roles and automatic assignment).
// Used by ./service.js and ./policy-build.js.

const { deepFreeze } = require('./copies');
const { DEFAULT_PAYMENT_METHODS } = require('../payment-methods');
const {
  assignAutomaticRoutes,
  compareAccounts,
  finalizeAccount,
} = require('./account-roles');
const { preparePolicy } = require('./prepare-policy');
const { validateMerchantAccounts } = require('./validate-catalog');
const { defaultThreeDSecurePolicy } = require('../three-d-secure');

// Accounts without a label get a plain name, such as "GBP account 2". The
// merchant account ID stays out of Business view.
function fallbackAccountLabel(discovered, discoveredAccounts) {
  const sameCurrency = discoveredAccounts.filter(
    (account) => account.currency === discovered.currency
  );
  if (sameCurrency.length < 2) return `${discovered.currency} account`;
  return `${discovered.currency} account ${sameCurrency.indexOf(discovered) + 1}`;
}

// The working record for one account: its policy roles (only for an active
// account) before automatic assignment.
function workingAccount(discovered, discoveredAccounts, prepared) {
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
}

function assertSingleActiveDefault(discoveredAccounts) {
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
  assertSingleActiveDefault(discoveredAccounts);

  const prepared = preparePolicy({
    merchantId: merchantId.trim(),
    discoveredAccounts,
    policy,
    inheritedWarnings,
  });
  const working = discoveredAccounts.map((discovered) =>
    workingAccount(discovered, discoveredAccounts, prepared)
  );
  assignAutomaticRoutes(working, prepared.entries);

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
