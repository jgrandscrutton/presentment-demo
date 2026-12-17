/*
 * The card-or-PayPal chooser on the payment runner: which method is offered,
 * which fields and buttons show, and what the run button says. A classic script
 * loaded after state.js by console/views/payments.hbs; the change listeners are
 * wired in payments/start.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    isPayPalSelected,
    isRecurringIntent,
    setCheckoutStatus,
    syncPreviewButton,
  } = runner;
  const { paymentMethodCardId, paymentMethodPayPalId } = runner.constants;

  // Shows or hides the subscription plan option and its notice, from the card's subscription rule.
  function refreshSubscriptionOffer() {
    const subscriptionOption = Array.from(elements.recurringModel?.options || [])
      .find((option) => option.value === 'braintree_subscription');
    if (subscriptionOption) subscriptionOption.disabled = runner.cardSubscriptionUnavailable();
    if (elements.recurringAvailability) {
      elements.recurringAvailability.hidden = !runner.cardSubscriptionUnavailable();
      elements.recurringAvailability.textContent = runner.cardSubscriptionUnavailable()
        ? runner.cardSubscriptionMessage()
        : '';
    }
  }

  // The two method options and the chooser that switches between them.
  function refreshMethodChoices(paypalSelected) {
    if (elements.paymentMethodCardOption) {
      elements.paymentMethodCardOption.hidden = !state.availablePaymentMethods.has(paymentMethodCardId);
      elements.paymentMethodCardOption.classList.toggle('is-selected', !paypalSelected);
    }
    if (elements.paymentMethodPayPalOption) {
      elements.paymentMethodPayPalOption.hidden =
        !state.availablePaymentMethods.has(paymentMethodPayPalId);
      elements.paymentMethodPayPalOption.classList.toggle('is-selected', paypalSelected);
    }
    if (elements.paymentMethodChooser) {
      elements.paymentMethodChooser.disabled =
        state.catalogUnavailable || state.paymentRunning || !state.paymentMethodRouteReady;
    }
    if (elements.paymentMethodCard) {
      elements.paymentMethodCard.disabled =
        !state.paymentMethodRouteReady || !state.availablePaymentMethods.has(paymentMethodCardId);
    }
    if (elements.paymentMethodPayPal) {
      elements.paymentMethodPayPal.disabled =
        !state.paymentMethodRouteReady ||
        !state.availablePaymentMethods.has(paymentMethodPayPalId);
    }
  }

  // The card fields or PayPal buttons for the chosen method, and the run button.
  function refreshMethodFields(paypalSelected, cardReady, paymentActionAvailable) {
    elements.cardFields.hidden = paypalSelected;
    elements.cardFields.disabled = !cardReady;
    elements.cardFields.classList.toggle('is-disabled', !cardReady);
    if (elements.paypalFields) {
      elements.paypalFields.hidden = !paypalSelected;
    }
    if (elements.paypalActions) {
      elements.paypalActions.hidden = !paypalSelected;
      elements.paypalActions.classList.toggle(
        'is-disabled',
        paypalSelected && !paymentActionAvailable
      );
    }
    if (elements.paypalButton) {
      elements.paypalButton.setAttribute(
        'aria-disabled',
        String(!paymentActionAvailable)
      );
    }
    elements.cardHint.hidden =
      !cardReady || state.disputeScenarioSelected || runner.useThreeDSecureForCard();
    if (elements.disputeCardHint) {
      elements.disputeCardHint.hidden = !cardReady || !state.disputeScenarioSelected;
    }
    if (elements.recurringNoticeCopy) {
      elements.recurringNoticeCopy.textContent = paypalSelected
        ? "We'll save this PayPal approval securely with Braintree, then take the first payment now. Only approved payments can start recurring billing."
        : "We'll save this card securely with Braintree, then take the first payment now. Only approved payments can start recurring billing.";
    }
    elements.runButton.hidden = paypalSelected;
    elements.runButton.disabled = !paymentActionAvailable;
  }

  // Brings every control of the chooser into line with the state: which method is
  // selected, which is offered, and whether a payment can start now.
  function refreshPaymentMethodPresentation() {
    const paypalSelected = isPayPalSelected();
    // The form's method drives the CSS that shows "Simulate the result" in Business for PayPal.
    elements.form.dataset.paymentMethod = paypalSelected ? 'paypal' : 'card';
    runner.refreshExpectedOutcomeLabels();
    const subscriptionBlocked = runner.cardSubscriptionBlocked();
    const cardReady = state.paymentSetupReady && !paypalSelected && !subscriptionBlocked;
    const paymentActionAvailable =
      state.paymentSetupReady &&
      !state.paymentRunning &&
      !state.freshPreviewRequired &&
      !(isRecurringIntent() && state.recurringStartCompleted) &&
      runner.selectedPlanAvailable() && !subscriptionBlocked;

    refreshSubscriptionOffer();
    refreshMethodChoices(paypalSelected);
    refreshMethodFields(paypalSelected, cardReady, paymentActionAvailable);
    syncPreviewButton();
    runner.updateThreeDSecurePresentation();
    runner.updatePresetAvailability();
  }

  function setPaymentSetupAvailability(available) {
    state.paymentSetupReady = available;
    refreshPaymentMethodPresentation();
  }

  function selectCardForUnknownRoute() {
    if (!isPayPalSelected()) return;
    elements.paymentMethodCard.checked = true;
    elements.paymentMethodPayPal.checked = false;
    runner.updateRunButtonLabel();
    refreshPaymentMethodPresentation();
  }

  function handlePaymentMethodChange() {
    if (
      isPayPalSelected() &&
      !state.availablePaymentMethods.has(paymentMethodPayPalId)
    ) {
      selectCardForUnknownRoute();
      setCheckoutStatus(
        "PayPal isn't available for this account.",
        'blocked'
      );
      return;
    }

    runner.selectManualScenario();
    if (isPayPalSelected()) {
      // Dispute presets are card tests. PayPal keeps the chosen
      // outcome, and its amount follows that outcome like a card's does.
      state.disputeScenarioSelected = false;
    }
    runner.updateRecurringConfiguration();
    runner.updateRunButtonLabel();
    refreshPaymentMethodPresentation();
    runner.previewRoute();
  }

  Object.assign(runner, {
    refreshPaymentMethodPresentation,
    setPaymentSetupAvailability,
    selectCardForUnknownRoute,
    handlePaymentMethodChange,
  });
})();
