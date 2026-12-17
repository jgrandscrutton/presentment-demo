/*
 * The merchant-account catalog on the payment runner: the "reload accounts"
 * buttons and the unavailable state that greys the form out when Braintree
 * cannot be reached. A classic script loaded after state.js by
 * console/views/payments.hbs; the reload buttons are wired in payments/start.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    setFreshPreviewRequired,
    setInspectorState,
    setCheckoutStatus,
    postJson,
  } = runner;

  function isCatalogUnavailable(payload) {
    return payload?.error?.code === 'CATALOG_UNAVAILABLE';
  }

  function renderCatalogUnavailable(payload) {
    const message =
      payload?.error?.message ||
      "Braintree isn't reachable. Try again before paying.";

    state.previewGeneration += 1;
    state.catalogUnavailable = true;
    setFreshPreviewRequired(false);
    if (document.body?.dataset) {
      document.body.dataset.catalogAvailable = 'false';
    }
    for (const staleElement of elements.staleCatalogContent) {
      staleElement.hidden = true;
    }
    state.paymentMethodRouteReady = false;
    state.threeDSecurePolicy = null;
    state.availablePaymentMethods = new Set([runner.constants.paymentMethodCardId]);
    runner.setPaymentSetupAvailability(false);
    runner.setIntentControlsDisabled(true);
    elements.intentSummary.textContent = '—';
    elements.accountSummary.textContent = 'No accounts loaded';
    elements.routeReason.textContent = message;
    runner.resetTransactionProof();
    elements.noRouteNotice.hidden = true;
    if (elements.recurringNotice) elements.recurringNotice.hidden = true;
    if (elements.recurringOptions) elements.recurringOptions.hidden = true;
    setInspectorState('Unavailable', 'blocked');
    setCheckoutStatus(message, 'blocked');
  }

  function setRefreshStatus(message) {
    for (const [index, status] of elements.refreshStatuses.entries()) {
      if (index === 0) {
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
      } else {
        status.removeAttribute('role');
        status.removeAttribute('aria-live');
      }
      status.textContent = message;
    }
  }

  async function refreshCatalog() {
    for (const button of elements.refreshButtons) {
      button.disabled = true;
    }
    setRefreshStatus('Reloading merchant accounts from Braintree…');

    try {
      const response = await postJson('/api/demo/catalog/refresh', {});
      const refreshed =
        response.ok &&
        response.data?.success !== false &&
        response.data?.status !== 'failed' &&
        response.data?.catalog?.status !== 'failed';

      if (!refreshed) {
        const message =
          response.data?.error?.message ||
          'Braintree did not return the merchant accounts. Check the Sandbox connection and try again.';
        renderCatalogUnavailable({
          ...response.data,
          error: {
            ...response.data?.error,
            code: 'CATALOG_UNAVAILABLE',
            message,
          },
        });
        await runner.schedulePaymentMethodTeardown();
        setRefreshStatus(message);
        return;
      }

      setRefreshStatus('Accounts reloaded. Refreshing the page…');
      window.location.reload();
    } catch {
      const message = 'The reload could not finish. Try again.';
      renderCatalogUnavailable({
        error: { code: 'CATALOG_UNAVAILABLE', message },
      });
      await runner.schedulePaymentMethodTeardown();
      setRefreshStatus(message);
    } finally {
      for (const button of elements.refreshButtons) {
        button.disabled = false;
      }
    }
  }

  Object.assign(runner, {
    isCatalogUnavailable,
    renderCatalogUnavailable,
    refreshCatalog,
  });
})();
