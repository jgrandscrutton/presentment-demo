/*
 * The payment form's controls on the payment runner: the currency and amount
 * limits, the recurring model and Braintree plan choices, the run button's label
 * and the cards-cannot-subscribe rule. A classic script loaded after state.js by
 * console/views/payments.hbs. Called from the presets, the route check and the
 * change listeners wired in payments/start.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    labels,
    isRecurringIntent,
    isSubscriptionModel,
    isPayPalSelected,
    selectedPaymentMethod,
    outcomeLabelFor,
    setCheckoutStatus,
  } = runner;
  const { paymentMethodCardId, paymentMethodPayPalId } = runner.constants;

  function refreshExpectedOutcomeLabels() {
    for (const option of elements.expectedOutcome?.options || []) {
      if (labels.expectedOutcome[option.value]) {
        option.textContent = outcomeLabelFor(option.value);
      }
    }
  }

  function selectedPlanAvailable() {
    return !isSubscriptionModel() || Boolean(elements.planId?.value);
  }

  function cardSubscriptionUnavailable() {
    return isRecurringIntent() && !isPayPalSelected() && state.threeDSecurePolicy === 'required';
  }

  function cardSubscriptionBlocked() {
    return isSubscriptionModel() && cardSubscriptionUnavailable();
  }

  function cardSubscriptionMessage() {
    const alternative = state.availablePaymentMethods.has(paymentMethodPayPalId)
      ? 'Choose "You run the billing schedule", or pay with PayPal.'
      : 'Choose "You run the billing schedule" instead.';
    return `Braintree Subscriptions can't take cards on this account, because every card payment needs a bank check. ${alternative}`;
  }

  function selectedCurrencyOption() {
    return Array.from(elements.currency.options || []).find(
      (option) => option.value === elements.currency.value
    );
  }

  function planOptions() {
    return Array.from(elements.planId?.options || []).filter(
      (option) => typeof option.dataset?.currency === 'string'
    );
  }

  function plansForSelectedCurrency() {
    return planOptions().filter(
      (option) => option.dataset.currency === elements.currency.value
    );
  }

  function selectedPlanOption() {
    return plansForSelectedCurrency().find(
      (option) => option.value === elements.planId?.value
    ) || null;
  }

  function hasPlansForSelectedCurrency() {
    return plansForSelectedCurrency().length > 0;
  }

  function setIntentControlsDisabled(disabled) {
    for (const option of elements.paymentTypeOptions) {
      option.disabled = disabled;
    }
    elements.currency.disabled = disabled;
    elements.expectedOutcome.disabled = disabled || isRecurringIntent();
    if (elements.recurringModel) elements.recurringModel.disabled = disabled;
    if (elements.planId) {
      elements.planId.disabled =
        disabled || !isSubscriptionModel() || !hasPlansForSelectedCurrency();
    }
    elements.amount.disabled = disabled;
    elements.previewButton.disabled = disabled;
    if (elements.paymentMethodChooser) {
      elements.paymentMethodChooser.disabled = disabled || !state.paymentMethodRouteReady;
    }
    runner.updatePresetAvailability(disabled);
  }

  function updatePlanAvailability() {
    if (!elements.planId) return;

    const matching = plansForSelectedCurrency();
    const placeholder = Array.from(elements.planId.options || []).find(
      (option) => !option.dataset?.currency
    );
    const matchingValues = new Set(matching.map((option) => option.value));
    for (const option of planOptions()) {
      const visible = matchingValues.has(option.value);
      option.hidden = !visible;
      option.disabled = !visible;
    }

    if (!matchingValues.has(elements.planId.value)) {
      elements.planId.value = matching[0]?.value || '';
    }
    if (placeholder) {
      placeholder.textContent = matching.length > 0
        ? 'Select a plan'
        : 'No plan available';
    }

    if (elements.planAvailability) {
      elements.planAvailability.textContent = matching.length > 0
        ? `${matching.length} ${matching.length === 1 ? 'plan' : 'plans'} available for ${elements.currency.value}`
        : 'No plan available';
      elements.planAvailability.dataset.state = matching.length > 0
        ? 'available'
        : 'unavailable';
    }

    elements.planId.disabled =
      state.catalogUnavailable ||
      state.paymentRunning ||
      !isSubscriptionModel() ||
      matching.length === 0;
  }

  // A Braintree plan sets the amount, so the amount is read-only on a subscription.
  function syncSubscriptionPlanPrice() {
    if (!isSubscriptionModel()) return;

    const option = selectedPlanOption();
    const price = typeof option?.dataset?.price === 'string'
      ? option.dataset.price.trim()
      : '';
    elements.amount.readOnly = true;
    if (price) {
      elements.amount.value = price;
      elements.amount.removeAttribute('min');
      elements.amount.removeAttribute('max');
      if (elements.demoRate) {
        elements.demoRate.textContent =
          `${elements.currency.value} price set by the Braintree plan`;
      }
    }
  }

  function updateRecurringConfiguration({ announce = false } = {}) {
    const recurring = isRecurringIntent();
    const subscription = isSubscriptionModel();

    if (recurring) {
      state.transactionMode = 'submit_for_settlement';
      elements.expectedOutcome.value = 'approved';
      elements.amount.readOnly = false;
      elements.expectedOutcome.disabled = true;
    } else {
      elements.expectedOutcome.disabled = state.catalogUnavailable || state.paymentRunning;
    }

    if (elements.recurringOptions) elements.recurringOptions.hidden = !recurring;
    if (elements.recurringNotice) elements.recurringNotice.hidden = !recurring;
    if (elements.planField) elements.planField.hidden = !subscription;
    if (elements.merchantManagedCopy) {
      elements.merchantManagedCopy.hidden = subscription;
    }
    if (elements.braintreeSubscriptionCopy) {
      elements.braintreeSubscriptionCopy.hidden = !subscription;
    }

    updatePlanAvailability();
    updateExpectedOutcomeConfiguration({ resetAmount: false });
    syncSubscriptionPlanPrice();
    updateRunButtonLabel();
    runner.refreshPaymentMethodPresentation();

    if (announce && recurring && subscription && !hasPlansForSelectedCurrency()) {
      setCheckoutStatus(
        `No plan for ${elements.currency.value}. You can still run the billing schedule yourself.`,
        'preview'
      );
    }
  }

  function updateCurrencyConfiguration({ resetAmount = false } = {}) {
    const option = selectedCurrencyOption();
    if (!option) {
      elements.currencyPrefix.textContent = elements.currency.value || '—';
      return;
    }

    elements.currencyPrefix.textContent = option.dataset.symbol || option.value;
    if (elements.fxGuidance) {
      elements.fxGuidance.hidden = option.value === elements.fxGuidance.dataset.baseCurrency;
    }
    elements.amount.step = option.dataset.step || '0.01';
    elements.amount.setAttribute(
      'inputmode',
      elements.amount.step === '1' ? 'numeric' : 'decimal'
    );
    updateExpectedOutcomeConfiguration({ resetAmount });
  }

  function updateExpectedOutcomeConfiguration({ resetAmount = true } = {}) {
    const option = selectedCurrencyOption();
    // Saved-method (recurring) charges are approved only; the server refuses other outcomes.
    const expectedOutcome = isRecurringIntent() ? 'approved' : elements.expectedOutcome.value;
    if (isRecurringIntent()) {
      elements.expectedOutcome.value = 'approved';
    }
    const approved = expectedOutcome === 'approved';
    const sandboxAmount = expectedOutcome === 'processor_declined'
      ? option?.dataset.processorDeclinedAmount
      : expectedOutcome === 'gateway_rejected'
        ? option?.dataset.gatewayRejectedAmount
        : null;

    elements.amount.readOnly = !approved;
    if (approved) {
      elements.amount.min = option?.dataset.minimum || '0.01';
      elements.amount.max = option?.dataset.maximum || '1999.99';
      if (resetAmount && option?.dataset.demoAmount) {
        elements.amount.value = option.dataset.demoAmount;
      }
      if (elements.demoRate) {
        elements.demoRate.textContent = option?.dataset.demoRate || 'Demo rate unavailable';
      }
    } else {
      elements.amount.min = sandboxAmount || '0';
      elements.amount.max = sandboxAmount || '0';
      if (sandboxAmount) elements.amount.value = sandboxAmount;
      if (elements.demoRate) {
        elements.demoRate.textContent = `${outcomeLabelFor(expectedOutcome)}; fixed Sandbox test amount, not a converted price`;
      }
    }

    updateRunButtonLabel();
    // The amount can change in code (outcome or demo amount), with no input event.
    if (state.paypalCurrentSetup) runner.renderPayPalMessages();
  }

  function updateRunButtonLabel() {
    if (!elements.runButtonLabel) return;
    const expectedOutcome = elements.expectedOutcome.value;
    const methodLabel = labels.paymentMethod[selectedPaymentMethod()] || 'payment method';
    const authenticatingCard =
      selectedPaymentMethod() === paymentMethodCardId && runner.useThreeDSecureForCard();

    if (isRecurringIntent() && isSubscriptionModel()) {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card, save it and start subscription'
        : `Save ${methodLabel.toLowerCase()} and start subscription`;
    } else if (isRecurringIntent()) {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card, save it and take first payment'
        : `Save ${methodLabel.toLowerCase()} and take first payment`;
    } else if (expectedOutcome === 'processor_declined') {
      elements.runButtonLabel.textContent = isPayPalSelected()
        ? 'Run the PayPal decline test'
        : 'Run the bank decline test';
    } else if (expectedOutcome === 'gateway_rejected') {
      elements.runButtonLabel.textContent = 'Run the Braintree rejection test';
    } else if (state.transactionMode === 'authorize_only') {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card and authorise'
        : 'Authorise payment (capture later)';
    } else {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card and pay'
        : 'Run the test payment';
    }
  }

  Object.assign(runner, {
    refreshExpectedOutcomeLabels,
    selectedPlanAvailable,
    cardSubscriptionUnavailable,
    cardSubscriptionBlocked,
    cardSubscriptionMessage,
    setIntentControlsDisabled,
    hasPlansForSelectedCurrency,
    updatePlanAvailability,
    syncSubscriptionPlanPrice,
    updateRecurringConfiguration,
    updateCurrencyConfiguration,
    updateExpectedOutcomeConfiguration,
    updateRunButtonLabel,
  });
})();
