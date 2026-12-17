/*
 * The preset picker on the payment runner: the scenario buttons above the form,
 * the summary line under "Payment details", and the manual choice that a form
 * change falls back to. A classic script loaded after state.js by
 * console/views/payments.hbs; the click wiring is in payments/start.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    isPayPalSelected,
    setPaymentType,
    setCheckoutStatus,
  } = runner;
  const { paymentMethodPayPalId } = runner.constants;

  // The line under "Payment details" describes the selected preset in full, with
  // its one exception chip. With no preset (a manual choice) it shows the default.
  const DEFAULT_PRESET_SUMMARY = 'Routing picks the merchant account automatically.';

  function setPresetSummary(subtitle = '', chip = '') {
    if (elements.presetSummary) {
      elements.presetSummary.textContent = subtitle || DEFAULT_PRESET_SUMMARY;
    }
    if (elements.presetChip) {
      elements.presetChip.textContent = chip || '';
      elements.presetChip.hidden = !chip;
    }
  }

  // A decline, rejection or dispute preset is triggered by the card, so a PayPal choice switches to card.
  function presetUsesCardTrigger(preset) {
    return (preset.dataset.expectedOutcome || 'approved') !== 'approved' ||
      preset.dataset.disputeScenario === 'true';
  }

  function presetIdsWhere(predicate) {
    return new Set(
      elements.presets
        .filter(predicate)
        .map((preset) => preset.dataset.scenarioId)
    );
  }

  function disputePresetIds() {
    return presetIdsWhere((preset) => preset.dataset.disputeScenario === 'true');
  }

  function updatePresetAvailability(disabled = state.catalogUnavailable || state.paymentRunning) {
    for (const preset of elements.presets) {
      const switchesToCard = isPayPalSelected() && preset.dataset.paymentMethod !== paymentMethodPayPalId;
      const usesCardTrigger = presetUsesCardTrigger(preset);
      preset.disabled = disabled;
      if (switchesToCard) {
        const label = preset.textContent.replace(/\s+/g, ' ').trim();
        preset.setAttribute(
          'aria-label',
          usesCardTrigger
            ? `${label}. Selecting this payment switches the payment method to Card because it uses a test card trigger.`
            : `${label}. Selecting this payment switches the payment method to Card while its route is checked.`
        );
      } else {
        preset.removeAttribute('aria-label');
      }
    }
  }

  // A manual choice: the form no longer matches any preset.
  function selectManualScenario() {
    elements.scenarioId.value = 'manual';
    state.disputeScenarioSelected = false;
    setPresetSummary();
    runner.refreshPaymentMethodPresentation();
    for (const preset of elements.presets) {
      preset.classList.remove('is-selected');
      preset.setAttribute('aria-pressed', 'false');
    }
  }

  // Sets the whole form from one preset, then checks the route. Clicking a preset
  // runs the same path as a deep link (?preset=...), so both check the route.
  function choosePreset(preset) {
    if (preset.disabled) return;
    const wantsPayPal = preset.dataset.paymentMethod === paymentMethodPayPalId;
    const usesCardTrigger = presetUsesCardTrigger(preset);
    const switchesToCard = !wantsPayPal && isPayPalSelected();
    if (elements.paymentMethodPayPal) {
      elements.paymentMethodPayPal.checked = wantsPayPal;
    }
    if (elements.paymentMethodCard) {
      elements.paymentMethodCard.checked = !wantsPayPal;
    }
    for (const candidate of elements.presets) {
      candidate.classList.toggle('is-selected', candidate === preset);
      candidate.setAttribute('aria-pressed', candidate === preset ? 'true' : 'false');
    }

    elements.scenarioId.value = preset.dataset.scenarioId;
    elements.currency.value = preset.dataset.currency;
    setPaymentType(preset.dataset.paymentType);
    setPresetSummary(preset.dataset.subtitle, preset.dataset.chip);
    state.transactionMode = preset.dataset.transactionMode || 'submit_for_settlement';
    elements.expectedOutcome.value = preset.dataset.expectedOutcome || 'approved';
    state.disputeScenarioSelected = preset.dataset.disputeScenario === 'true';
    if (elements.recurringModel) {
      elements.recurringModel.value =
        preset.dataset.recurringModel || 'merchant_managed';
    }
    if (elements.planId && preset.dataset.planId) {
      elements.planId.value = preset.dataset.planId;
    }
    elements.amount.value = preset.dataset.amount;
    runner.updateCurrencyConfiguration();
    runner.updateRecurringConfiguration();
    if (state.paypalCurrentSetup) runner.renderPayPalMessages();
    runner.previewRoute();
    if (switchesToCard) {
      setCheckoutStatus(
        usesCardTrigger
          ? 'Card selected because this payment uses a test card trigger. Checking its route…'
          : 'Card selected while this payment is checked…'
      );
    }
  }

  Object.assign(runner, {
    disputePresetIds,
    updatePresetAvailability,
    selectManualScenario,
    choosePreset,
  });
})();
