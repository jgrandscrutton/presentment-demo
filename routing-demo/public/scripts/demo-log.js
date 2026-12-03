(() => {
  'use strict';

  // The shared wording, loaded by console/head before this script.
  const MerchantLabels = window.MerchantLabels;
  const entries = [...document.querySelectorAll(
    '.transaction-log-entry[data-operable="true"]'
  )];
  // Whole-amount money text for the maximum a presenter may enter.
  function formatMaximum(amount, currency) {
    const numeric = Number(amount);
    if (!currency || !Number.isFinite(numeric)) return `${amount} ${currency || ''}`.trim();
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(numeric);
    } catch {
      return `${amount} ${currency}`;
    }
  }

  function sentenceCase(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function plainLiveStatus(rawStatus) {
    const key = String(rawStatus || '').trim().toLowerCase();
    if (key === '') return 'Unknown';
    // Plain names for the live Braintree statuses come from the shared module. The raw
    // value is kept in a technical-only span, so Business view never shows snake_case.
    return MerchantLabels.statusLabel(key);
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
        maximumCopy.textContent = `Maximum now: ${formatMaximum(state.maximumAmount, payload.transaction?.currencyIsoCode)}`;
      }
    }

    controls.hidden = allowedCount === 0;
    if (noActions) noActions.hidden = allowedCount !== 0;
    // Braintree keeps the original settled status after a refund, so say so here.
    const refunded = Array.isArray(payload.transaction?.refundIds) &&
      payload.transaction.refundIds.length > 0;
    const liveStatus = `${plainLiveStatus(payload.transaction?.status)}${refunded ? ' and refunded' : ''}`;
    setStatus(
      entry,
      `Live status: ${liveStatus}. ${allowedCount} action${allowedCount === 1 ? '' : 's'} available.`,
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
      setStatus(entry, `${sentenceCase(action)} succeeded.${warning}`, warning ? 'error' : 'success');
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
    // A malformed fragment (for example #event-%E0) must not throw here.
    let id;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      return;
    }
    const target = document.getElementById(id);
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

  // The Gateway and Show filters are Technical view controls, hidden in Business
  // view. A hidden choice must not silently filter the rows a presenter is looking
  // at, so Business view leaves them out of the request (the defaults apply).
  // The disabled selects are re-enabled on pageshow: a back-forward cache restore
  // keeps the page's DOM, so without this the Technical view would show them disabled.
  function leaveOutHiddenFilters() {
    const form = document.querySelector('.log-filters');
    if (!form || typeof form.addEventListener !== 'function') return;
    const hiddenSelects = () => ['gateway', 'view']
      .map((name) => form.querySelector(`select[name="${name}"]`))
      .filter(Boolean);
    form.addEventListener('submit', () => {
      const technical = document.documentElement?.getAttribute('data-audience') === 'technical';
      if (technical) return;
      for (const select of hiddenSelects()) select.disabled = true;
    });
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', () => {
        for (const select of hiddenSelects()) select.disabled = false;
      });
    }
  }

  // Wire the filters first, so nothing that happens while opening a
  // linked row can leave them unwired.
  leaveOutHiddenFilters();
  openLinkedEntry();
})();
