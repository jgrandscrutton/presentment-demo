/*
 * The bank-check (3D Secure) step on the payment runner, as the presenter sees
 * it: the policy badge, the test-card choices and the hosted number placeholder,
 * plus the Authentication Insight line. The card submit in demo.js runs the
 * check itself. A classic script loaded after state.js by console/views/payments.hbs.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    isPayPalSelected,
    setThreeDSecureStatus,
  } = runner;
  const MerchantLabels = window.MerchantLabels;

  const threeDSecureScenarios = Object.freeze({
    frictionless: Object.freeze({
      cardNumber: '4000 0000 0000 2701',
      label: 'No challenge',
    }),
    challenge: Object.freeze({
      cardNumber: '4000 0000 0000 2503',
      label: 'Bank challenge',
    }),
    failed: Object.freeze({
      cardNumber: '4000 0000 0000 2925',
      label: 'Failed bank check',
    }),
  });
  const standardSandboxCardNumber = '4111 1111 1111 1111';
  const disputeSandboxCardNumber = '4023 8984 9398 8028';
  const regulationLabels = MerchantLabels.REGULATION_LABELS;
  const regulationNotReported = MerchantLabels.REGULATION_NOT_REPORTED;

  function normalizeThreeDSecurePolicy(value) {
    return value === 'required' || value === 'optional' ? value : null;
  }

  function selectedThreeDSecureScenario() {
    const selected = elements.threeDSecureScenarioOptions.find(
      (option) => option.checked
    );
    return selected?.value && threeDSecureScenarios[selected.value]
      ? selected.value
      : 'frictionless';
  }

  // Dispute presets run without a bank check of their own.
  function readyBankCheckMessage() {
    if (state.disputeScenarioSelected) {
      return 'No bank check on this test.';
    }
    if (state.threeDSecurePolicy === 'required') {
      return 'Ready. The bank check must pass before the payment is sent.';
    }
    return state.optionalBankCheckOff
      ? 'Bank check off for this payment.'
      : 'Ready. The bank check runs when you pay.';
  }

  function useThreeDSecureForCard() {
    if (
      isPayPalSelected() ||
      !state.threeDSecurePolicy ||
      state.disputeScenarioSelected
    ) {
      return false;
    }
    return state.threeDSecurePolicy === 'required' || !state.optionalBankCheckOff;
  }

  // The card number the hosted number field shows as its placeholder.
  function cardNumberPlaceholder(scenario = threeDSecureScenarios[selectedThreeDSecureScenario()]) {
    if (state.disputeScenarioSelected) return disputeSandboxCardNumber;
    return useThreeDSecureForCard() ? scenario.cardNumber : standardSandboxCardNumber;
  }

  function refreshThreeDSecureScenarioHint() {
    const scenario = threeDSecureScenarios[selectedThreeDSecureScenario()];
    if (elements.threeDSecureCardNumber) {
      elements.threeDSecureCardNumber.textContent = scenario.cardNumber;
    }
    if (typeof state.hostedFieldsInstance?.setAttribute === 'function') {
      const placeholder = cardNumberPlaceholder(scenario);
      try {
        state.hostedFieldsInstance.setAttribute(
          {
            field: 'number',
            attribute: 'placeholder',
            value: placeholder,
          },
          () => undefined
        );
      } catch {
        // The visible Sandbox guidance remains available if the iframe cannot update.
      }
    }
  }

  function updateThreeDSecurePresentation() {
    if (!elements.threeDSecurePanel) return;
    const visible = Boolean(
      state.paymentMethodRouteReady &&
      !isPayPalSelected() &&
      state.threeDSecurePolicy &&
      !state.disputeScenarioSelected
    );
    elements.threeDSecurePanel.hidden = !visible;
    if (!visible) return;

    const required = state.threeDSecurePolicy === 'required';
    if (elements.threeDSecurePolicyBadge) {
      elements.threeDSecurePolicyBadge.textContent = required
        ? 'Required on this account'
        : 'Optional on this account';
      elements.threeDSecurePolicyBadge.className =
        `three-d-secure-policy-badge ${required ? 'is-required' : 'is-optional'}`;
    }
    // A required check says what it means; an optional one says nothing more than the badge.
    if (elements.threeDSecurePolicyCopy) {
      elements.threeDSecurePolicyCopy.textContent = required
        ? 'This account requires the bank check, so the payment only goes ahead if the bank confirms the customer.'
        : '';
      elements.threeDSecurePolicyCopy.hidden = !required;
    }
    if (required) state.optionalBankCheckOff = false;
    if (elements.threeDSecureScenarios) {
      elements.threeDSecureScenarios.disabled =
        state.paymentRunning || !useThreeDSecureForCard() || !state.threeDSecureInstance;
    }
    if (elements.threeDSecureCardCopy) {
      elements.threeDSecureCardCopy.hidden = !useThreeDSecureForCard();
    }
    refreshThreeDSecureScenarioHint();
  }

  // The presenter picked a bank-check test card: the proof resets and the status names the pick.
  function chooseThreeDSecureScenario() {
    runner.resetTransactionProof();
    refreshThreeDSecureScenarioHint();
    setThreeDSecureStatus(
      `${threeDSecureScenarios[selectedThreeDSecureScenario()].label} selected. Ready for the bank check.`,
      'ready'
    );
  }

  function bankCheckFinishedPrefix() {
    return state.bankCheckLiabilityShifted ? 'Bank check passed.' : 'Bank check finished.';
  }

  // Authentication Insight is requested for the account the payment is routed to.
  function authenticationInsightOptions() {
    return state.routedMerchantAccountId
      ? { authenticationInsight: { merchantAccountId: state.routedMerchantAccountId } }
      : undefined;
  }

  // Shown before the bank check: what Braintree's Authentication Insight reports
  // for this card. It never says the result decides the bank check.
  function showRegulationEnvironment(paymentMethod) {
    if (!elements.regulationCopy) return;
    const environment = paymentMethod?.authenticationInsight?.regulationEnvironment;
    const key = typeof environment === 'string' ? environment.trim().toLowerCase() : '';
    elements.regulationCopy.textContent = Object.hasOwn(regulationLabels, key)
      ? regulationLabels[key]
      : regulationNotReported;
    elements.regulationCopy.hidden = !authenticationInsightOptions();
  }

  async function teardownThreeDSecure() {
    const instance = state.threeDSecureInstance;
    state.threeDSecureInstance = null;

    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // A fresh route preview creates a new 3D Secure component.
      }
    }
  }

  function createThreeDSecureClientError(message) {
    const error = new Error(message);
    error.threeDSecureFailure = true;
    return error;
  }

  Object.assign(runner, {
    normalizeThreeDSecurePolicy,
    selectedThreeDSecureScenario,
    readyBankCheckMessage,
    useThreeDSecureForCard,
    cardNumberPlaceholder,
    updateThreeDSecurePresentation,
    chooseThreeDSecureScenario,
    bankCheckFinishedPrefix,
    authenticationInsightOptions,
    showRegulationEnvironment,
    teardownThreeDSecure,
    createThreeDSecureClientError,
  });
})();
