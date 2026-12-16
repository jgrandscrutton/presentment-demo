'use strict';

// 3D Secure evidence for recurring setup. Vault and subscription evidence are
// labelled with their scope so later transactions never inherit proof they do
// not have. Used by recurring/start, billing and the recurring authority.

const { verifyThreeDSecure } = require('./three-d-secure');

function vaultSetupThreeDSecureVerification(verification) {
  return Object.freeze({
    ...verification,
    evidenceScope: 'vault_setup',
    transactionAuthenticated: false,
    explanation: `${verification.explanation} This evidence applies only to the vault setup and is not proof that a later subscription transaction was authenticated.`,
  });
}

function unauthenticatedTransactionThreeDSecureVerification({
  policy,
  paymentMethod,
  evidenceScope,
  explanation,
}) {
  const verification = verifyThreeDSecure({
    source: null,
    policy,
    paymentMethod,
  });
  return Object.freeze({
    ...verification,
    evidenceScope,
    transactionAuthenticated: false,
    explanation: paymentMethod === 'card' ? explanation : verification.explanation,
  });
}

function subscriptionTransactionThreeDSecureVerification(options) {
  return unauthenticatedTransactionThreeDSecureVerification({
    ...options,
    evidenceScope: 'subscription_transaction',
    explanation:
      'The subscription was created from a vaulted token, so no transaction-level 3D Secure evidence is claimed.',
  });
}

function vaultedOneTimeThreeDSecureVerification(options) {
  return unauthenticatedTransactionThreeDSecureVerification({
    ...options,
    evidenceScope: 'vaulted_one_time_transaction',
    explanation:
      'This vaulted one-time transaction has no fresh 3D Secure authentication evidence.',
  });
}

function recurringThreeDSecureEvidence(root, account, paymentMethod) {
  const policy = root.threeDSecurePolicy || account.threeDSecurePolicy;
  const topLevelSource = {
    status: root.threeDSecureStatus ?? null,
    liabilityShiftPossible: root.liabilityShiftPossible ?? null,
    liabilityShifted: root.liabilityShifted ?? null,
  };

  if (root.recurringModel === 'braintree_subscription') {
    const threeDSecureVerification =
      subscriptionTransactionThreeDSecureVerification({ policy, paymentMethod });
    const vaultVerification = verifyThreeDSecure({
      source: root.vaultThreeDSecureVerification ?? null,
      policy,
      paymentMethod,
    });
    return {
      threeDSecureVerification,
      vaultThreeDSecureVerification:
        vaultSetupThreeDSecureVerification(vaultVerification),
    };
  }

  const setupSource = root.threeDSecureVerification || topLevelSource;
  const threeDSecureVerification = vaultSetupThreeDSecureVerification(
    verifyThreeDSecure({ source: setupSource, policy, paymentMethod })
  );
  const vaultVerification = verifyThreeDSecure({
    source: root.vaultThreeDSecureVerification || setupSource,
    policy,
    paymentMethod,
  });
  return {
    threeDSecureVerification,
    vaultThreeDSecureVerification:
      vaultSetupThreeDSecureVerification(vaultVerification),
  };
}

module.exports = {
  recurringThreeDSecureEvidence,
  subscriptionTransactionThreeDSecureVerification,
  vaultSetupThreeDSecureVerification,
  vaultedOneTimeThreeDSecureVerification,
};
