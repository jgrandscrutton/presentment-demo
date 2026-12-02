(() => {
  'use strict';

  const list = document.getElementById('dispute-list');
  const empty = document.getElementById('empty-disputes');
  const pollingStatus = document.getElementById('polling-status');
  const checkedTime = document.getElementById('polling-checked');
  if (!list || !empty || !pollingStatus) return;

  let refreshInProgress = false;
  const actionsInProgress = new Set();
  const liveStatusCache = new Map();
  const LIVE_STATUS_TTL_MS = 30000;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function readableDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || 'Unknown time';
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/London',
    }).format(date);
  }

  function readableAmount(amount, currency) {
    if (amount == null || !currency) return 'Not reported';
    const numeric = Number(amount);
    if (!Number.isFinite(numeric)) return `${amount} ${currency}`;
    try {
      return new Intl.NumberFormat('en-GB', {
        style: 'currency',
        currency,
      }).format(numeric);
    } catch {
      return `${amount} ${currency}`;
    }
  }

  async function requestJson(url, options) {
    const response = await fetch(url, options);
    let payload;
    try {
      payload = await response.json();
    } catch {
      payload = {
        success: false,
        error: { message: 'The server returned an unreadable response.' },
      };
    }
    return { response, payload };
  }

  function detail(label, value) {
    const wrapper = node('div');
    wrapper.append(node('dt', '', label), node('dd', '', value || '—'));
    return wrapper;
  }

  // Raw identifiers are shown only in the Technical view.
  // rawKey marks the value cell so a later poll can update it in place.
  function technicalDetail(label, value, rawKey = null) {
    const wrapper = detail(label, value);
    wrapper.setAttribute('data-audience', 'technical');
    if (rawKey) wrapper.children[1].dataset[rawKey] = '';
    return wrapper;
  }

  const SOURCE_LABELS = Object.freeze({
    disputes_api: 'Found with the Disputes API',
    signed_webhook: 'Signed webhook',
    sample: 'Sample (signed locally by the Braintree SDK)',
  });

  // Plain names for Braintree statuses and reasons. The raw values stay in
  // technical-only rows on each card.
  const STATUS_LABELS = Object.freeze({
    open: 'Open',
    disputed: 'Disputed',
    under_review: 'Under review',
    won: 'Won',
    lost: 'Lost',
    accepted: 'Accepted',
  });
  const ACTION_NAMES = Object.freeze({
    accept: 'accept',
    evidence: 'evidence',
    finalize: 'finalise',
  });
  const ACTION_PROGRESS = Object.freeze({
    accept: 'Accepting the dispute',
    evidence: 'Adding the text evidence',
    finalize: 'Finalising the evidence',
  });
  const ACTION_DONE = Object.freeze({
    accept: 'Dispute accepted.',
    evidence: 'Evidence added. Finalise it to send it to the bank.',
    finalize: 'Evidence finalised and sent to the bank.',
  });

  function plainText(value) {
    const text = String(value ?? '').replace(/[_\s-]+/g, ' ').trim().toLowerCase();
    if (text === '') return '';
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function plainStatus(value) {
    const key = String(value ?? '').trim().toLowerCase();
    return STATUS_LABELS[key] || plainText(key) || 'Unknown';
  }

  function sourceLabel(dispute) {
    return SOURCE_LABELS[dispute.source] || SOURCE_LABELS.signed_webhook;
  }

  function setPanelStatus(element, message, state = '') {
    if (!element) return;
    element.textContent = message;
    if (state) element.dataset.state = state;
    else delete element.dataset.state;
  }

  function setCardStatus(card, message, state = '') {
    const status = card.querySelector('[data-action-status]');
    if (!status) return;
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }

  function setCardBusy(card, busy) {
    for (const control of card.querySelectorAll('button, textarea')) {
      control.disabled = busy;
    }
  }

  function applyActionState(card, payload) {
    const actions = payload.actions || {};
    const status = payload.dispute?.status || actions.status || 'unknown';
    const statusBadge = card.querySelector('[data-dispute-status]');
    if (statusBadge) {
      statusBadge.textContent = plainStatus(status);
      statusBadge.dataset.status = status;
    }
    const rawStatus = card.querySelector('[data-raw-status]');
    if (rawStatus) rawStatus.textContent = status;

    for (const action of ['accept', 'evidence', 'finalize']) {
      const allowed = actions[action]?.allowed === true;
      const controls = card.querySelectorAll(`[data-dispute-action="${action}"]`);
      for (const control of controls) control.disabled = !allowed;
    }

    const available = ['accept', 'evidence', 'finalize'].some(
      (action) => actions[action]?.allowed === true
    );
    setCardStatus(
      card,
      available
        ? `Live status: ${plainStatus(status)}. Actions are available for this open dispute.`
        : `Live status: ${plainStatus(status)}. This dispute is read-only.`,
      available ? 'success' : ''
    );
  }

  async function refreshCardStatus(card, { force = false } = {}) {
    const eventId = card.dataset.eventId;
    if (!eventId || card.dataset.linked !== 'true' || actionsInProgress.has(eventId)) return;
    const cached = liveStatusCache.get(eventId);
    if (!force && cached && Date.now() - cached.checkedAt < LIVE_STATUS_TTL_MS) {
      applyActionState(card, cached.payload);
      return;
    }
    setCardBusy(card, true);
    setCardStatus(card, 'Checking live Braintree dispute status…');
    try {
      const { response, payload } = await requestJson(
        `/demo/disputes/${encodeURIComponent(eventId)}/status`
      );
      if (!response.ok || payload.success !== true) {
        throw new Error(payload.error?.message || 'Live dispute status could not be loaded.');
      }
      liveStatusCache.set(eventId, { checkedAt: Date.now(), payload });
      applyActionState(card, payload);
    } catch (error) {
      setCardStatus(card, error.message, 'error');
    }
  }

  async function performAction(card, action) {
    const eventId = card.dataset.eventId;
    if (!eventId || actionsInProgress.has(eventId)) return;

    let body;
    if (action === 'accept') {
      if (!window.confirm('Accept this dispute? This concedes the disputed amount and cannot be undone.')) return;
      body = { confirm: true };
    } else if (action === 'finalize') {
      if (!window.confirm('Finalise this dispute? Braintree will send the added evidence to the bank.')) return;
      body = { confirm: true };
    } else {
      const evidence = card.querySelector('[data-evidence-input]')?.value?.trim() || '';
      if (!evidence) {
        setCardStatus(card, 'Enter text evidence before submitting.', 'error');
        card.querySelector('[data-evidence-input]')?.focus();
        return;
      }
      body = { evidence };
    }

    actionsInProgress.add(eventId);
    liveStatusCache.delete(eventId);
    setCardBusy(card, true);
    setCardStatus(card, `${ACTION_PROGRESS[action] || 'Sending the action'}…`);
    try {
      const { response, payload } = await requestJson(
        `/demo/disputes/${encodeURIComponent(eventId)}/actions/${encodeURIComponent(action)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      if (!response.ok || payload.success !== true) {
        const message = payload.error?.message || `Braintree did not complete the ${ACTION_NAMES[action] || action}.`;
        setCardStatus(card, message, 'error');
        if (payload.retrySafe === false) return;
        await refreshCardStatus(card, { force: true });
        return;
      }

      if (action === 'evidence') {
        const input = card.querySelector('[data-evidence-input]');
        if (input) input.value = '';
      }
      const warning = payload.audit?.persisted === false
        ? ` ${payload.audit.warning || 'The local audit could not be saved; do not retry.'}`
        : '';
      setCardStatus(card, `${ACTION_DONE[action] || 'Done.'}${warning}`, warning ? 'error' : 'success');
      liveStatusCache.set(eventId, { checkedAt: Date.now(), payload });
      if (!warning) applyActionState(card, payload);
    } catch {
      setCardStatus(
        card,
        'The connection ended before the action was confirmed. Do not retry; inspect the Sandbox Control Panel first.',
        'error'
      );
    } finally {
      actionsInProgress.delete(eventId);
    }
  }

  function buildCard(dispute) {
    const card = node('article', 'dispute-card');
    const isSample = dispute.sample === true;
    card.dataset.eventId = dispute.eventId;
    card.dataset.source = dispute.source || 'signed_webhook';
    // Sample disputes are never sent to the live status or action endpoints.
    card.dataset.linked = String(dispute.linked === true && !isSample);

    const header = node('div', 'dispute-card-header');
    const title = node('div');
    const amountText = readableAmount(dispute.amount, dispute.currency);
    title.append(
      node('p', 'dispute-kicker', readableDate(dispute.receivedAt)),
      node('h3', '', amountText === 'Not reported' ? 'Dispute' : `Dispute for ${amountText}`),
      node('p', 'dispute-meta', plainText(dispute.disputeReason || dispute.webhookKind) || 'Reason not reported'),
      node('p', 'dispute-source', sourceLabel(dispute))
    );
    const badge = node('span', 'dispute-status', plainStatus(dispute.disputeStatus));
    badge.dataset.disputeStatus = '';
    badge.dataset.status = dispute.disputeStatus || 'unknown';
    header.append(title, badge);

    const details = node('dl', 'dispute-details');
    details.append(
      detail('Amount', readableAmount(dispute.amount, dispute.currency)),
      detail('Sale', dispute.linked ? 'Linked to a sale made in this demo' : 'Not linked'),
      detail('Source', sourceLabel(dispute)),
      technicalDetail('Transaction ID', dispute.transactionId || 'Not linked'),
      technicalDetail('Merchant account ID', dispute.merchantAccountId || 'Not linked'),
      technicalDetail('Notification type', dispute.webhookKind || 'Dispute event'),
      technicalDetail('Dispute ID', dispute.disputeId || 'Not reported'),
      technicalDetail('Reason code', dispute.disputeReason || 'Not reported'),
      technicalDetail('Braintree status', dispute.disputeStatus || 'unknown', 'rawStatus')
    );
    card.append(header, details);

    const actions = node('div', 'dispute-actions');
    const status = node(
      'p',
      'action-status',
      isSample
        ? 'Sample dispute. It was signed locally for the demonstration and does not exist in Braintree, so it cannot be checked or actioned.'
        : dispute.linked
          ? 'Checking live Braintree dispute status…'
          : 'This dispute is not linked to a verified sale made in this demo, so it is read-only.'
    );
    status.dataset.actionStatus = '';
    actions.append(status);

    const buttons = node('div', 'action-buttons');
    const accept = node('button', 'danger', 'Accept dispute');
    accept.type = 'button';
    accept.disabled = true;
    accept.dataset.disputeAction = 'accept';
    accept.addEventListener('click', () => performAction(card, 'accept'));
    const finalize = node('button', 'secondary', 'Finalise evidence');
    finalize.type = 'button';
    finalize.disabled = true;
    finalize.dataset.disputeAction = 'finalize';
    finalize.addEventListener('click', () => performAction(card, 'finalize'));
    buttons.append(accept, finalize);

    const evidenceForm = node('div', 'evidence-form');
    const evidenceId = `evidence-${String(dispute.eventId).replace(/[^A-Za-z0-9_-]/g, '')}`;
    const evidenceLabel = node('label', '', 'Text evidence');
    evidenceLabel.htmlFor = evidenceId;
    const textarea = node('textarea');
    textarea.id = evidenceId;
    textarea.maxLength = 4000;
    textarea.placeholder = 'Sandbox examples: compelling_evidence or losing_evidence';
    textarea.disabled = true;
    textarea.dataset.evidenceInput = '';
    textarea.dataset.disputeAction = 'evidence';
    const submitEvidence = node('button', '', 'Add text evidence');
    submitEvidence.type = 'button';
    submitEvidence.disabled = true;
    submitEvidence.dataset.disputeAction = 'evidence';
    submitEvidence.addEventListener('click', () => performAction(card, 'evidence'));
    evidenceForm.append(evidenceLabel, textarea, submitEvidence);
    actions.append(buttons, evidenceForm);
    card.append(actions);

    return card;
  }

  // Cards are kept between polls. A card is rebuilt only when its dispute has
  // changed, and then its evidence draft and keyboard focus are carried over, so
  // a poll never wipes what the presenter is typing or moves their focus.
  const cardsByEventId = new Map();
  let lastPollingText = null;

  function setPollingStatus(message) {
    if (message === lastPollingText) return;
    lastPollingText = message;
    pollingStatus.textContent = message;
  }

  function disputeKey(dispute) {
    return JSON.stringify(dispute);
  }

  function carryOverDraftAndFocus(previousCard, nextCard) {
    const draftEvidence = previousCard.querySelector('[data-evidence-input]');
    const nextInput = nextCard.querySelector('[data-evidence-input]');
    if (draftEvidence && nextInput && draftEvidence.value) {
      nextInput.value = draftEvidence.value;
    }
    const focused = document.activeElement;
    if (!focused || !previousCard.contains(focused) || !focused.dataset?.disputeAction) return;
    const replacement = Array.from(
      nextCard.querySelectorAll(`[data-dispute-action="${focused.dataset.disputeAction}"]`)
    ).find((candidate) => candidate.tagName === focused.tagName);
    if (replacement && typeof replacement.focus === 'function') replacement.focus();
  }

  function syncDisputeCards(disputes) {
    const ordered = [];
    const seen = new Set();
    for (const dispute of disputes) {
      seen.add(dispute.eventId);
      const key = disputeKey(dispute);
      const previous = cardsByEventId.get(dispute.eventId);
      if (previous && previous.key === key) {
        ordered.push(previous.card);
        continue;
      }
      const card = buildCard(dispute);
      if (previous) carryOverDraftAndFocus(previous.card, card);
      cardsByEventId.set(dispute.eventId, { key, card });
      ordered.push(card);
    }
    for (const eventId of [...cardsByEventId.keys()]) {
      if (!seen.has(eventId)) cardsByEventId.delete(eventId);
    }
    const current = [...list.children];
    const unchanged = current.length === ordered.length &&
      current.every((card, index) => card === ordered[index]);
    if (!unchanged) list.replaceChildren(...ordered);
    for (const card of ordered) refreshCardStatus(card);
  }

  async function refreshActivity() {
    if (refreshInProgress) return;
    refreshInProgress = true;
    try {
      const { response, payload } = await requestJson('/api/demo/webhooks/activity');
      if (!response.ok || payload.success !== true || !Array.isArray(payload.disputes)) {
        throw new Error(payload.error?.message || 'Dispute activity could not be loaded.');
      }

      if (actionsInProgress.size > 0) {
        setPollingStatus('A webhook check completed; updates wait until the dispute action finishes.');
        return;
      }

      empty.hidden = payload.disputes.length !== 0;
      const visibleEventIds = new Set(payload.disputes.map((dispute) => dispute.eventId));
      for (const eventId of liveStatusCache.keys()) {
        if (!visibleEventIds.has(eventId)) liveStatusCache.delete(eventId);
      }
      syncDisputeCards(payload.disputes);
      setPollingStatus(payload.disputes.length === 0
        ? 'No disputes yet. Check for disputes now, or wait for a signed Braintree notification.'
        : `${payload.disputes.length} dispute${payload.disputes.length === 1 ? '' : 's'} in the inbox.`);
      if (checkedTime) {
        checkedTime.textContent = `Last checked ${new Date().toLocaleTimeString('en-GB')}`;
      }
    } catch (error) {
      setPollingStatus(error.message);
    } finally {
      refreshInProgress = false;
    }
  }

  function checkSummary(payload) {
    if (payload.checkedTransactions === 0) {
      return 'There are no recent sales from this demo to check yet. Make a payment first.';
    }
    const sales = `${payload.checkedTransactions} recent sale${payload.checkedTransactions === 1 ? '' : 's'}`;
    const found = `Found ${payload.found} dispute${payload.found === 1 ? '' : 's'}, ${payload.recorded} new.`;
    const failed = payload.failedSearches > 0
      ? ` ${payload.failedSearches} check${payload.failedSearches === 1 ? '' : 's'} could not be completed.`
      : '';
    return `Checked ${sales}. ${found}${failed} Nothing was changed in Braintree.`;
  }

  const checkButton = document.getElementById('check-disputes-button');
  const checkStatus = document.getElementById('check-disputes-status');
  checkButton?.addEventListener('click', async () => {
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
    }
  });

  const sampleForm = document.getElementById('sample-webhook-form');
  const sampleKind = document.getElementById('sample-webhook-kind');
  const sampleStatus = document.getElementById('sample-webhook-status');
  sampleForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = sampleForm.querySelector('button[type="submit"]');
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
          ? `Recorded: ${label}. It is labelled Sample (signed locally by the Braintree SDK) and cannot be actioned.`
          : 'The sample was signed but not recorded. Try again.',
        payload.recorded ? 'success' : 'error'
      );
      await refreshActivity();
    } catch (error) {
      setPanelStatus(sampleStatus, error.message, 'error');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  refreshActivity();
  window.setInterval(refreshActivity, 5000);
})();
