(() => {
  'use strict';

  const checkbox = document.querySelector('#presenter-reset-confirm');
  const button = document.querySelector('#presenter-reset-button');
  const status = document.querySelector('#presenter-reset-status');
  if (!checkbox || !button || !status) return;

  const endpoint = button.dataset.resetEndpoint;
  const confirmation = button.dataset.resetConfirmation;
  const scope = button.dataset.resetScope;
  const CONFIRMATION_HEADER = 'X-Demo-Reset-Confirmation';
  let busy = false;

  function setStatus(message, state = '') {
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  function syncButton() {
    button.disabled = busy || !checkbox.checked;
  }

  async function readJson(response) {
    try {
      return { payload: await response.json(), readable: true };
    } catch {
      return { payload: null, readable: false };
    }
  }

  async function clearActivity() {
    if (busy) return;
    if (!checkbox.checked) {
      setStatus('Tick the box to confirm before clearing. Nothing has been cleared.', 'neutral');
      return;
    }

    busy = true;
    syncButton();
    setStatus('Clearing the activity history…', 'busy');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [CONFIRMATION_HEADER]: confirmation,
        },
        body: JSON.stringify({ scope }),
      });
      const { payload, readable } = await readJson(response);
      if (readable && response.ok && payload?.success === true) {
        const removed = Number.isInteger(payload.clearedLocalEvents)
          ? payload.clearedLocalEvents
          : 0;
        checkbox.checked = false;
        setStatus(
          `Activity history cleared (${removed} local record${removed === 1 ? '' : 's'} removed). Nothing in Braintree was changed.`,
          'success'
        );
        return;
      }
      const message = readable && typeof payload?.error?.message === 'string'
        ? payload.error.message
        : 'The server returned an unreadable response. Nothing in Braintree was changed.';
      setStatus(message, 'error');
    } catch {
      setStatus('The reset could not reach the demo. Nothing in Braintree was changed.', 'error');
    } finally {
      busy = false;
      syncButton();
    }
  }

  checkbox.addEventListener('change', syncButton);
  button.addEventListener('click', clearActivity);
  syncButton();
})();
