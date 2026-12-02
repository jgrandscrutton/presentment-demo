(() => {
  'use strict';

  const entries = [...document.querySelectorAll(
    '.transaction-log-entry[data-operable="true"]'
  )];
  const resetPanel = document.querySelector('[data-local-reset]');
  const resetButton = document.querySelector('[data-local-reset-button]');
  const resetStatus = document.querySelector('#local-reset-status');
  const RESET_CONFIRMATION_HEADER = 'X-Demo-Reset-Confirmation';
  const RESET_SCOPE = 'local_event_store';
  const RESET_NOTICE_KEY = 'merchantDemo.localResetNotice';
  // Plain names for the live Braintree statuses. The raw value is kept in a
  // technical-only span, so Business view never shows snake_case.
  const LIVE_STATUS_LABELS = Object.freeze({
    authorized: 'Authorised',
    authorization_expired: 'Authorisation expired',
    submitted_for_settlement: 'Submitted for settlement',
    submitted_for_partial_settlement: 'Submitted for partial settlement',
    settling: 'Settling',
    settled: 'Settled',
    settlement_pending: 'Settlement pending',
    settlement_declined: 'Settlement declined',
    partially_settled: 'Partly settled',
    voided: 'Voided',
    refunded: 'Refunded',
    partially_refunded: 'Partly refunded',
    processor_declined: 'Declined by the bank',
    gateway_rejected: 'Rejected by Braintree',
    failed: 'Failed',
  });

  function plainLiveStatus(rawStatus) {
    const key = String(rawStatus || '').trim().toLowerCase();
    if (key === '') return 'Unknown';
    if (LIVE_STATUS_LABELS[key]) return LIVE_STATUS_LABELS[key];
    const words = key.replace(/[_\s-]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  function setTechnicalDetail(entry, text) {
    const status = entry.querySelector('[data-live-status]');
    const doc = entry.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!status || !doc || typeof doc.createElement !== 'function') return;
    const detail = doc.createElement('span');
    detail.setAttribute('data-audience', 'technical');
    detail.textContent = ` (${text})`;
    status.append(detail);
  }

  async function requestJson(url, options) {
    const response = await fetch(url, options);
    let payload;
    let readable = true;
    try {
      payload = await response.json();
    } catch {
      readable = false;
      payload = {
        success: false,
        error: { message: 'The server returned an unreadable response.' },
      };
    }
    return { response, payload, readable };
  }

  function setStatus(entry, message, state = '') {
    const status = entry.querySelector('[data-live-status]');
    if (!status) return;
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  function setBusy(entry, busy) {
    for (const button of entry.querySelectorAll('[data-operation]')) {
      button.disabled = busy;
    }
  }

  function renderActions(entry, payload) {
    const controls = entry.querySelector('[data-action-controls]');
    const noActions = entry.querySelector('[data-no-actions]');
    if (!controls) return;

    let allowedCount = 0;
    for (const action of ['capture', 'void', 'settle', 'refund']) {
      const state = payload.actions?.[action];
      const group = entry.querySelector(`[data-action-group="${action}"]`);
      if (!group) continue;
      const allowed = state?.allowed === true;
      group.hidden = !allowed;
      if (!allowed) continue;
      allowedCount += 1;

      const input = entry.querySelector(`[data-action-amount="${action}"]`);
      const maximumCopy = entry.querySelector(`[data-maximum-copy="${action}"]`);
      if (input && state.maximumAmount) {
        input.placeholder = `Up to ${state.maximumAmount}`;
        input.dataset.maximumAmount = state.maximumAmount;
      }
      if (maximumCopy && state.maximumAmount) {
        maximumCopy.textContent = `Maximum now: ${state.maximumAmount} ${payload.transaction?.currencyIsoCode || ''}`;
      }
    }

    controls.hidden = allowedCount === 0;
    if (noActions) noActions.hidden = allowedCount !== 0;
    setStatus(
      entry,
      `Live status: ${plainLiveStatus(payload.transaction?.status)} · ${allowedCount} action${allowedCount === 1 ? '' : 's'} available`,
      allowedCount > 0 ? 'success' : ''
    );
    if (payload.transaction?.status) {
      setTechnicalDetail(entry, `status ${payload.transaction.status}`);
    }
  }

  async function refreshEntry(entry) {
    const eventId = entry.dataset.eventId;
    if (!eventId) return;
    setBusy(entry, true);
    setStatus(entry, 'Checking live Braintree status…');
    try {
      const { response, payload, readable } = await requestJson(
        `/api/demo/transactions/${encodeURIComponent(eventId)}/status`
      );
      if (!readable || !response.ok || payload.success !== true) {
        throw new Error(
          payload.error?.message || 'Live transaction status could not be loaded.'
        );
      }
      renderActions(entry, payload);
      entry.dataset.liveStatusLoaded = 'true';
    } catch (error) {
      const controls = entry.querySelector('[data-action-controls]');
      if (controls) controls.hidden = true;
      setStatus(entry, error.message, 'error');
    } finally {
      setBusy(entry, false);
    }
  }

  async function performAction(entry, button) {
    const eventId = entry.dataset.eventId;
    const action = button.dataset.operation;
    if (!eventId || !action) return;

    const amountSource = button.dataset.amountSource;
    const input = amountSource
      ? entry.querySelector(`[data-action-amount="${amountSource}"]`)
      : null;
    const amount = input?.value?.trim() || '';
    if (amountSource && !amount) {
      setStatus(entry, `Enter a ${action} amount first.`, 'error');
      input?.focus();
      return;
    }

    setBusy(entry, true);
    setStatus(entry, `Requesting ${action}…`);
    try {
      const { response, payload, readable } = await requestJson(
        `/api/demo/transactions/${encodeURIComponent(eventId)}/actions/${encodeURIComponent(action)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(amount ? { amount } : {}),
        }
      );
      if (!readable) {
        const controls = entry.querySelector('[data-action-controls]');
        if (controls) controls.hidden = true;
        setStatus(
          entry,
          'The action response was unreadable, so its outcome is unknown. Do not retry; inspect the Sandbox Control Panel first.',
          'error'
        );
        return;
      }
      if (!response.ok || payload.success !== true) {
        const message = payload.error?.message || `Braintree did not complete ${action}.`;
        if (payload.retrySafe === false || /do not retry/i.test(message)) {
          const controls = entry.querySelector('[data-action-controls]');
          if (controls) controls.hidden = true;
          setStatus(entry, message, 'error');
          // Keep every action disabled: the gateway outcome may be ambiguous,
          // so a presenter must inspect the Control Panel before continuing.
          return;
        }
        setStatus(entry, message, 'error');
        setBusy(entry, false);
        return;
      }

      const warning = payload.audit?.persisted === false
        ? ` ${payload.audit.warning || 'The local audit could not be saved; do not retry.'}`
        : '';
      setStatus(entry, `${action} succeeded.${warning}`, warning ? 'error' : 'success');
      if (warning) return;
      window.location.reload();
    } catch (error) {
      const controls = entry.querySelector('[data-action-controls]');
      if (controls) controls.hidden = true;
      setStatus(
        entry,
        'The connection ended before the action result was confirmed. Do not retry; inspect the Sandbox Control Panel first.',
        'error'
      );
    }
  }

  function setResetStatus(message, state = '') {
    if (!resetStatus) return;
    resetStatus.textContent = message;
    if (state) resetStatus.dataset.state = state;
    else delete resetStatus.dataset.state;
  }

  try {
    const resetNotice = window.sessionStorage?.getItem(RESET_NOTICE_KEY);
    if (resetNotice) {
      window.sessionStorage.removeItem(RESET_NOTICE_KEY);
      setResetStatus(resetNotice, 'success');
    }
  } catch {
    // Storage can be disabled; the pre-reload live message remains available.
  }

  async function resetLocalDemo() {
    if (!resetButton || !resetPanel) return;
    const confirmation = resetButton.dataset.resetConfirmation;
    const endpoint = resetButton.dataset.resetEndpoint;
    if (!confirmation || !endpoint) {
      setResetStatus('Local reset is unavailable. Nothing changed.', 'error');
      return;
    }

    const confirmed = typeof window.confirm === 'function' && window.confirm(
      'Reset only this demo’s local audit history? This clears the visible event trail. It does not delete or change any Braintree transactions, subscriptions, customers, payment methods, or disputes.'
    );
    if (!confirmed) {
      setResetStatus('Reset cancelled. Nothing changed.', 'neutral');
      return;
    }

    resetButton.disabled = true;
    resetPanel.setAttribute('aria-busy', 'true');
    setResetStatus('Clearing local demo history…', 'busy');
    try {
      const { response, payload, readable } = await requestJson(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [RESET_CONFIRMATION_HEADER]: confirmation,
        },
        body: JSON.stringify({ scope: RESET_SCOPE }),
      });
      if (!readable || !response.ok || payload.success !== true) {
        const resetError = new Error(
          readable && payload.error?.message
            ? payload.error.message
            : 'Local demo history could not be cleared. Nothing in Braintree was changed.'
        );
        resetError.safeResetMessage = true;
        throw resetError;
      }

      const cleared = Number.isInteger(payload.clearedLocalEvents)
        ? payload.clearedLocalEvents
        : 0;
      const successMessage =
        `${cleared} local ${cleared === 1 ? 'event' : 'events'} cleared. Braintree objects are unchanged.`;
      setResetStatus(`${successMessage} Reloading…`, 'success');
      try {
        window.sessionStorage?.setItem(RESET_NOTICE_KEY, successMessage);
      } catch {
        // The current aria-live message still names the completed boundary.
      }
      resetPanel.removeAttribute('aria-busy');
      if (typeof window.setTimeout === 'function') {
        window.setTimeout(() => window.location.reload(), 800);
      } else {
        window.location.reload();
      }
    } catch (error) {
      resetPanel.removeAttribute('aria-busy');
      resetButton.disabled = false;
      setResetStatus(
        error?.safeResetMessage
          ? error.message
          : 'Local demo history could not be cleared. Nothing in Braintree was changed.',
        'error'
      );
    }
  }

  resetButton?.addEventListener('click', resetLocalDemo);

  for (const entry of entries) {
    for (const button of entry.querySelectorAll('[data-operation]')) {
      button.disabled = true;
      button.addEventListener('click', () => performAction(entry, button));
    }
    entry.addEventListener('toggle', () => {
      if (entry.open && entry.dataset.liveStatusLoaded !== 'true') {
        refreshEntry(entry);
      }
    });
    if (entry.open) refreshEntry(entry);
  }

  // A "next step" link from the runner (/demo/log#event-<id>) opens and shows
  // that payment's row. The row keeps its own actions.
  function openLinkedEntry() {
    const hash = typeof window.location?.hash === 'string' ? window.location.hash : '';
    if (!hash.startsWith('#event-') || typeof document.getElementById !== 'function') return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!target) {
      showLinkedEventHidden(hash);
      return;
    }
    if (target.tagName !== 'DETAILS') return;
    target.open = true;
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start' });
    }
  }

  // A linked row can be hidden by the default payments view (route decisions).
  // Reload once with view=all, keeping the other filters and the hash. Once
  // view is already 'all' this never navigates again, so it cannot loop.
  function showLinkedEventHidden(hash) {
    const location = window.location;
    if (!location || typeof location.assign !== 'function') return;
    const params = new URLSearchParams(typeof location.search === 'string' ? location.search : '');
    if (params.get('view') === 'all') return;
    params.set('view', 'all');
    const query = params.toString();
    location.assign(`${location.pathname || '/demo/log'}?${query}${hash}`);
  }

  // Without a linked event, open the newest payment so the presenter lands on
  // a full proof trail. Rows are rendered newest-first, so the first match wins.
  // Opening fires the row's toggle listener, which loads live status only when
  // the row is operable.
  function openNewestPayment() {
    const hash = typeof window.location?.hash === 'string' ? window.location.hash : '';
    if (hash.startsWith('#event-') || typeof document.querySelector !== 'function') return;
    const newest = document.querySelector('.transaction-log-entry[data-payment-row="true"]');
    if (newest && newest.tagName === 'DETAILS') newest.open = true;
  }

  openLinkedEntry();
  openNewestPayment();
})();
