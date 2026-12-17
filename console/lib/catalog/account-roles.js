'use strict';

// Gives each merchant account its payment roles and explains them. Routes the
// routing-policy file does not assign are given to one active account per currency
// automatically: the default account when it is unassigned, otherwise the first
// active one. Then each account gets its role source, assignment state and purpose
// text. Used by build-catalog.js.

const { PAYMENT_TYPES } = require('../payments/payment-types');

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

function autoReason(currency, activeAccounts, primary) {
  if (activeAccounts.length === 1) {
    return `Matched automatically: the only active ${currency} account`;
  }
  if (primary.isDefault) {
    return `Matched automatically: the default ${currency} account`;
  }
  return `Matched automatically: the first active ${currency} account`;
}

// Mutates the working accounts. Only accounts with no policy entry can receive an
// automatic route, and a payment type already claimed on the currency is skipped.
function assignAutomaticRoutes(workingAccounts, policyEntries) {
  const currencies = [...new Set(workingAccounts.map((account) => account.currency))].sort();
  for (const currency of currencies) {
    const activeAccounts = workingAccounts
      .filter((account) => account.currency === currency && account.status === 'active')
      .sort((left, right) =>
        compareStrings(left.merchantAccountId, right.merchantAccountId)
      );
    if (activeAccounts.length === 0) continue;

    const autoCandidates = activeAccounts.filter(
      (account) => !policyEntries.has(account.merchantAccountId)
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

module.exports = {
  assignAutomaticRoutes,
  compareAccounts,
  finalizeAccount,
};
