/*
 * The set-up lifecycle of the card and PayPal components on the payment runner.
 * Each route check queues one set-up after the previous teardown, so a stale
 * Hosted Fields, 3D Secure, Data Collector or PayPal instance is always closed
 * before a fresh one is created. A classic script loaded after state.js by
 * console/views/payments.hbs; the card and PayPal builders live in demo.js and
 * payments/paypal.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const { state, isPayPalSelected } = runner;

  async function teardownHostedFields() {
    const instance = state.hostedFieldsInstance;
    state.hostedFieldsInstance = null;

    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // The containers are rebuilt by the next Hosted Fields initialization.
      }
    }
  }

  async function teardownDataCollector() {
    const instance = state.dataCollectorInstance;
    state.dataCollectorInstance = null;
    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // A fresh route preview creates a new Data Collector.
      }
    }
  }

  // The deviceData string travels only with the payment or recurring request.
  function deviceDataForPayment() {
    const value = state.dataCollectorInstance?.deviceData;
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  }

  async function teardownPaymentMethods() {
    runner.setPaymentSetupAvailability(false);
    state.routedMerchantAccountId = null;
    await teardownDataCollector();
    await teardownHostedFields();
    await runner.teardownThreeDSecure();
    await runner.teardownPayPal();
  }

  async function preparePaymentMethod(routePayload, generation) {
    await teardownPaymentMethods();

    if (generation !== state.previewGeneration || !routePayload.route.matched) return;

    if (isPayPalSelected()) {
      await runner.preparePayPal(routePayload, generation);
    } else {
      await runner.prepareHostedFields(routePayload, generation);
    }
  }

  // Each set-up waits for the one before it, so teardown and preparation never overlap.
  function schedulePaymentMethodPreparation(routePayload, generation) {
    state.paymentSetupLifecycle = state.paymentSetupLifecycle
      .catch(() => undefined)
      .then(() => preparePaymentMethod(routePayload, generation));
    return state.paymentSetupLifecycle;
  }

  function schedulePaymentMethodTeardown() {
    state.paymentSetupLifecycle = state.paymentSetupLifecycle
      .catch(() => undefined)
      .then(() => teardownPaymentMethods());
    return state.paymentSetupLifecycle;
  }

  Object.assign(runner, {
    deviceDataForPayment,
    schedulePaymentMethodPreparation,
    schedulePaymentMethodTeardown,
  });
})();
