/*
 * The two tools above the inbox on the Disputes page: "Check for disputes now"
 * and "Send a sample notification". Each disables its own button while it runs,
 * reports in its panel and refreshes the inbox. Used by disputes/start.js, which
 * calls wire() once the page is ready; loaded after inbox.js.
 */
(() => {
  'use strict';

  const { requestJson } = window.DisputesPage;
  const { countLabel } = window.DisputesPage.format;
  const { setPanelStatus } = window.DisputesPage.status;
  const { refreshActivity } = window.DisputesPage.inbox;

  // A control that was focused when it was disabled gets focus back once it
  // re-enables, unless the presenter has moved on to something else.
  function returnFocusTo(control, hadFocus) {
    if (!hadFocus) return;
    const active = document.activeElement;
    if (!active || active === document.body || active === control) control.focus();
  }

  function checkSummary(payload) {
    if (payload.checkedTransactions === 0) {
      return 'There are no recent sales from this demo to check yet. Make a payment first.';
    }
    const sales = `${payload.checkedTransactions} recent sale${payload.checkedTransactions === 1 ? '' : 's'}`;
    // New cases and status changes on known cases are reported separately.
    const found = payload.found === 0
      ? 'No disputes found.'
      : `Found ${countLabel(payload.found, 'dispute')}: ${payload.newDisputes ?? 0} new, ${payload.statusUpdates ?? 0} with a status update.`;
    const failed = payload.failedSearches > 0
      ? ` ${payload.failedSearches} check${payload.failedSearches === 1 ? '' : 's'} could not be completed.`
      : '';
    return `Checked ${sales}. ${found}${failed} Nothing was changed in Braintree.`;
  }

  function wireCheckButton() {
    const checkButton = document.getElementById('check-disputes-button');
    const checkStatus = document.getElementById('check-disputes-status');
    checkButton?.addEventListener('click', async () => {
      const hadFocus = document.activeElement === checkButton;
      checkButton.disabled = true;
      setPanelStatus(checkStatus, 'Asking Braintree about your recent sales…');
      try {
        const { response, payload } = await requestJson(checkButton.dataset.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (!response.ok || payload.success !== true) {
          throw new Error(payload.error?.message || 'The dispute check could not be completed. Nothing changed in Braintree.');
        }
        setPanelStatus(checkStatus, checkSummary(payload), 'success');
        await refreshActivity();
      } catch (error) {
        setPanelStatus(checkStatus, error.message, 'error');
      } finally {
        checkButton.disabled = false;
        returnFocusTo(checkButton, hadFocus);
      }
    });
  }

  function wireSampleForm() {
    const sampleForm = document.getElementById('sample-webhook-form');
    const sampleKind = document.getElementById('sample-webhook-kind');
    const sampleStatus = document.getElementById('sample-webhook-status');
    sampleForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = sampleForm.querySelector('button[type="submit"]');
      const hadFocus = Boolean(submit) && document.activeElement === submit;
      if (submit) submit.disabled = true;
      const label = sampleKind?.selectedOptions?.[0]?.textContent || 'Sample notification';
      setPanelStatus(sampleStatus, 'Signing a sample notification…');
      try {
        const { response, payload } = await requestJson(sampleForm.dataset.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: sampleKind?.value }),
        });
        if (!response.ok || payload.success !== true) {
          throw new Error(payload.error?.message || 'The sample notification could not be recorded.');
        }
        setPanelStatus(
          sampleStatus,
          payload.recorded
            ? `Recorded: ${label}. It is marked as a sample.`
            : 'The sample was not recorded. Try again.',
          payload.recorded ? 'success' : 'error'
        );
        await refreshActivity();
      } catch (error) {
        setPanelStatus(sampleStatus, error.message, 'error');
      } finally {
        if (submit) {
          submit.disabled = false;
          returnFocusTo(submit, hadFocus);
        }
      }
    });
  }

  window.DisputesPage.tools = {
    wire() {
      wireCheckButton();
      wireSampleForm();
    },
  };
})();
