(() => {
  'use strict';

  const list = document.getElementById('dispute-list');
  const empty = document.getElementById('empty-disputes');
  const pollingStatus = document.getElementById('polling-status');
  const checkedTime = document.getElementById('polling-checked');
  const actionStatus = document.getElementById('dispute-action-status');
  if (!list || !empty || !pollingStatus) return;

  let refreshInProgress = false;
  const actionsInProgress = new Set();
  const liveStatusCache = new Map();
  const LIVE_STATUS_TTL_MS = 30000;
  // Sale preset titles, rendered by the server with the list (never hard-coded).
  let saleTitles = {};
  try {
    saleTitles = JSON.parse(list.dataset.saleTitles || '{}') || {};
  } catch {
    saleTitles = {};
  }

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

  // Technical-only rows. rawKey marks the value cell so a later poll can update it in place.
  function detail(label, value, rawKey = null) {
    const wrapper = node('div');
    const valueCell = node('dd', '', value || '—');
    if (rawKey) valueCell.dataset[rawKey] = '';
    wrapper.append(node('dt', '', label), valueCell);
    return wrapper;
  }

  const SOURCE_LABELS = Object.freeze({
    disputes_api: 'Found with the Disputes API',
    signed_webhook: 'Signed webhook',
    sample: 'Sample (signed locally by the Braintree SDK)',
  });

  // Plain names for Braintree statuses. Raw values stay in the Technical view.
  const STATUS_LABELS = Object.freeze({
    open: 'Open',
    disputed: 'Disputed',
    under_review: 'Under review',
    won: 'Won',
    lost: 'Lost',
    accepted: 'Accepted',
  });
  // Glyph plus label carries the meaning; colour only reinforces it. Red is for
  // a lost case only: an accepted dispute is closed by choice, not by failure.
  const STATUS_TONES = Object.freeze({
    open: { className: 'status--warning', glyph: '!' },
    disputed: { className: 'status--warning', glyph: '!' },
    under_review: { className: 'status--warning', glyph: '!' },
    won: { className: 'status--passed', glyph: '✓' },
    lost: { className: 'status--failed', glyph: '✕' },
    accepted: { className: '', glyph: '–' },
  });
  const DEFAULT_TONE = Object.freeze({ className: '', glyph: '?' });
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

  // A status badge is a glyph and a label. setStatusBadge updates it in place.
  function statusBadge(status) {
    const badge = node('span', 'status');
    const icon = node('span', 'status-icon');
    icon.setAttribute('aria-hidden', 'true');
    badge.append(icon, node('span'));
    badge.dataset.disputeStatus = '';
    setStatusBadge(badge, status);
    return badge;
  }

  function setStatusBadge(badge, status) {
    const key = String(status ?? '').trim().toLowerCase();
    const tone = STATUS_TONES[key] || DEFAULT_TONE;
    badge.className = tone.className ? `status ${tone.className}` : 'status';
    badge.dataset.status = status || 'unknown';
    badge.children[0].textContent = tone.glyph;
    badge.children[1].textContent = plainStatus(status);
  }

  // Tool status uses the shared .status pattern: an aria-hidden glyph plus the
  // text, so a screen reader hears the message and never the glyph.
  const TOOL_STATUS_TONES = Object.freeze({
    success: { className: 'status--passed', glyph: '✓' },
    error: { className: 'status--failed', glyph: '✕' },
  });

  function setPanelStatus(element, message, state = '') {
    if (!element) return;
    element.replaceChildren();
    const tone = TOOL_STATUS_TONES[state];
    if (!message) {
      element.className = 'dispute-tool-status';
      delete element.dataset.state;
      return;
    }
    element.className = tone ? `dispute-tool-status status ${tone.className}` : 'dispute-tool-status status';
    if (tone) {
      const icon = node('span', 'status-icon', tone.glyph);
      icon.setAttribute('aria-hidden', 'true');
      element.append(icon);
    }
    element.append(node('span', '', message));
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

  // Per-card state: whether an action is running or locked, which actions
  // Braintree last allowed, and the held result: the last action outcome, or a
  // refused input, shown until the next action starts. Controls are derived from
  // this, never set ad hoc.
  const cardState = new WeakMap();

  function stateOf(card) {
    let state = cardState.get(card);
    if (!state) {
      state = { busy: false, locked: false, notice: null, allowed: {} };
      cardState.set(card, state);
    }
    return state;
  }

  // The page-level live region receives action outcomes only, never background
  // ticks. The card's own status line is not live, so a poll cannot be announced.
  // Clear before writing, so the same message is announced again.
  function announceAction(card, message) {
    if (!actionStatus) return;
    const title = card.querySelector('[data-dispute-title]')?.textContent;
    actionStatus.textContent = '';
    actionStatus.textContent = title ? `${title}: ${message}` : message;
  }

  // Holds a result on the card. Polls and forced refreshes never overwrite it.
  function holdResult(card, message, state) {
    stateOf(card).notice = { message, state };
    setCardStatus(card, message, state);
  }

  // Background writes to the card status line. They yield to a held result.
  function showLiveStatus(card, message, state = '') {
    if (stateOf(card).notice) return;
    setCardStatus(card, message, state);
  }

  // A locked card (outcome unknown, or the local audit failed) stays locked until
  // the page is reloaded. Its message is kept so no poll can overwrite it.
  function lockCard(card, message, state) {
    const cardStateValue = stateOf(card);
    cardStateValue.busy = true;
    cardStateValue.locked = true;
    holdResult(card, message, state);
    syncControls(card);
  }

  // Focus falls to the body when a focused control is disabled. It also counts as
  // lost when it sits on a control in this card that is now disabled.
  function focusWasLost(card) {
    const active = document.activeElement;
    if (!active || active === document.body) return true;
    return card.contains(active) && active.disabled === true;
  }

  // A control that was focused when it was disabled gets focus back once it
  // re-enables, unless the presenter has moved on to something else.
  function returnFocusTo(control, hadFocus) {
    if (!hadFocus) return;
    const active = document.activeElement;
    if (!active || active === document.body || active === control) control.focus();
  }

  // Braintree's allowance, narrowed by what this card has done. Finalising needs
  // evidence first, and this page only knows about evidence it added itself.
  function actionAllowed(state, action) {
    if (state.allowed[action] !== true) return false;
    if (action === 'evidence') return !state.finalised;
    if (action === 'finalize') return state.evidenceAdded === true && !state.finalised;
    return true;
  }

  // Background refreshes never disable a control the presenter is using. If a
  // control has to become unavailable while it is focused, it stays enabled and
  // the server still refuses the action. Only an action in progress disables it.
  function syncControls(card) {
    const state = stateOf(card);
    for (const control of card.querySelectorAll('[data-dispute-action]')) {
      const enabled = !state.busy && actionAllowed(state, control.dataset.disputeAction);
      if (!enabled && !state.busy && control === document.activeElement) continue;
      control.disabled = !enabled;
    }
  }

  // The evidence form is shown only where Braintree allows evidence and the card
  // is not finalised. Hiding keeps any draft; focus moves off a hidden control.
  function syncEvidence(card) {
    const evidence = card.querySelector('[data-dispute-evidence]');
    if (!evidence) return;
    const state = stateOf(card);
    const visible = state.allowed.evidence === true && !state.finalised;
    if (!visible && evidence.contains(document.activeElement)) {
      card.querySelector('[data-action-status]')?.focus();
    }
    evidence.hidden = !visible;
  }

  function setCardBusy(card, busy) {
    stateOf(card).busy = busy;
    syncControls(card);
  }

  function applyActionState(card, payload) {
    const actions = payload.actions || {};
    const status = payload.dispute?.status || actions.status || 'unknown';
    const badge = card.querySelector('[data-dispute-status]');
    if (badge) setStatusBadge(badge, status);
    const rawStatus = card.querySelector('[data-raw-status]');
    if (rawStatus) rawStatus.textContent = status;

    const allowed = {};
    for (const action of ['accept', 'evidence', 'finalize']) {
      allowed[action] = actions[action]?.allowed === true;
    }
    const state = stateOf(card);
    state.allowed = allowed;
    // Evidence this app added in an earlier page session still counts after a reload.
    if (actions.evidenceSubmitted === true) state.evidenceAdded = true;
    syncControls(card);
    syncEvidence(card);

    const available = Object.values(allowed).some(Boolean);
    let message = `Read-only: this dispute is ${plainStatus(status).toLowerCase()}.`;
    if (available) {
      message = state.evidenceAdded || state.finalised
        ? 'Actions are available for this open dispute.'
        : 'Actions are available. Finalise unlocks after you add text evidence.';
    }
    showLiveStatus(card, message, available ? 'success' : '');
  }

  async function refreshCardStatus(card, { force = false } = {}) {
    const eventId = card.dataset.eventId;
    if (!eventId || card.dataset.linked !== 'true' || actionsInProgress.has(eventId)) return;
    // A locked card keeps its do-not-retry message; a poll must not re-enable or relabel it.
    if (stateOf(card).locked) return;
    const cached = liveStatusCache.get(eventId);
    if (!force && cached && Date.now() - cached.checkedAt < LIVE_STATUS_TTL_MS) {
      applyActionState(card, cached.payload);
      return;
    }
    // Text only: a background check must not disable or move any control.
    showLiveStatus(card, 'Checking live Braintree dispute status…');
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
      showLiveStatus(card, error.message, 'error');
    }
  }

  async function performAction(card, action) {
    const eventId = card.dataset.eventId;
    if (!eventId || actionsInProgress.has(eventId) || stateOf(card).locked) return;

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
        holdResult(card, 'Enter text evidence before submitting.', 'error');
        card.querySelector('[data-evidence-input]')?.focus();
        return;
      }
      body = { evidence };
    }

    // The held result clears only once the action really starts. A cancelled
    // confirmation or an empty draft leaves it in place.
    stateOf(card).notice = null;
    actionsInProgress.add(eventId);
    liveStatusCache.delete(eventId);
    setCardBusy(card, true);
    setCardStatus(card, `${ACTION_PROGRESS[action] || 'Sending the action'}…`);
    // lock: the outcome is unknown or the local audit failed, so no control may
    // be re-enabled and the presenter must not retry from this page.
    let lock = null;
    let refreshAfter = false;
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
        if (payload.retrySafe === false) lock = { message, state: 'error' };
        else {
          // Held, so the forced status refresh below cannot replace the reason.
          holdResult(card, message, 'error');
          announceAction(card, message);
          refreshAfter = true;
        }
      } else {
        const state = stateOf(card);
        if (action === 'evidence') {
          // The form closes and clears once the text is in. Finalise unlocks.
          const input = card.querySelector('[data-evidence-input]');
          if (input) input.value = '';
          const evidence = card.querySelector('[data-dispute-evidence]');
          if (evidence) evidence.open = false;
          state.evidenceAdded = true;
        }
        if (action === 'finalize') state.finalised = true;
        syncEvidence(card);
        const warning = payload.audit?.persisted === false
          ? ` ${payload.audit.warning || 'The local audit could not be saved; do not retry.'}`
          : '';
        const message = `${ACTION_DONE[action] || 'Done.'}${warning}`;
        liveStatusCache.set(eventId, { checkedAt: Date.now(), payload });
        if (warning) lock = { message, state: 'error' };
        else {
          holdResult(card, ACTION_DONE[action] || 'Done.', 'success');
          announceAction(card, ACTION_DONE[action] || 'Done.');
          applyActionState(card, payload);
        }
      }
    } catch {
      lock = {
        message: 'The connection ended before the action was confirmed. Do not retry; inspect the Sandbox Control Panel first.',
        state: 'error',
      };
    } finally {
      actionsInProgress.delete(eventId);
    }
    if (lock) {
      lockCard(card, lock.message, lock.state);
      announceAction(card, lock.message);
    }
    if (refreshAfter) await refreshCardStatus(card, { force: true });
    if (!lock) setCardBusy(card, false);
    // The focused control was disabled while the action ran, so focus is lost.
    // Move it to the card's status line, which is focusable.
    if (focusWasLost(card)) card.querySelector('[data-action-status]')?.focus();
  }

  // A short reference tells two sales with the same preset and minute apart.
  // The full transaction ID stays in the Technical view.
  function shortSaleReference(transactionId) {
    const text = String(transactionId ?? '').trim();
    return text.length >= 4 ? text.slice(-4).toUpperCase() : null;
  }

  function buildCard(dispute) {
    const card = node('article', 'dispute-card');
    const isSample = dispute.sample === true;
    card.dataset.eventId = dispute.eventId;
    card.dataset.source = dispute.source || 'signed_webhook';
    // Sample disputes are never sent to the live status or action endpoints.
    card.dataset.linked = String(dispute.linked === true && !isSample);
    // Only a linked dispute can be actioned. The server refuses the rest, so their
    // cards get no action controls at all.
    const canAct = card.dataset.linked === 'true';

    // Stable per-dispute id, used to tie each control's accessible description to its card title.
    const cardKey = String(dispute.eventId).replace(/[^A-Za-z0-9_-]/g, '');
    const titleId = `dispute-title-${cardKey}`;
    const describedBy = (element) => element.setAttribute('aria-describedby', titleId);

    const summary = node('div', 'dispute-summary');
    const info = node('div');
    const reason = dispute.disputeReason || dispute.webhookKind;
    // Name the sale by its preset (for example "GBP chargeback dispute"), so two
    // cases at the same minute can still be told apart.
    const saleTitle = dispute.saleScenarioId && Object.hasOwn(saleTitles, dispute.saleScenarioId)
      ? saleTitles[dispute.saleScenarioId]
      : 'Sale made in this demo';
    let saleLine = dispute.linked ? saleTitle : 'Not linked to a sale';
    if (isSample) saleLine = 'Sample, not a real sale';
    const title = node('h3', '', reason ? plainText(reason) : 'Dispute');
    title.id = titleId;
    title.dataset.disputeTitle = '';
    const titleRow = node('div', 'dispute-title-row');
    titleRow.append(title);
    // One small tag marks a sample; the sentence in the card status says the rest.
    if (isSample) titleRow.append(node('span', 'dispute-sample-tag', 'Sample'));
    const saleRef = dispute.linked && !isSample ? shortSaleReference(dispute.transactionId) : null;
    const metaText = [readableDate(dispute.receivedAt), saleLine, saleRef ? `Sale ref ${saleRef}` : null]
      .filter(Boolean)
      .join(' · ');
    const meta = node('p', 'dispute-meta', metaText);
    meta.dataset.disputeMeta = '';
    info.append(titleRow, meta);
    const figures = node('div', 'dispute-figures');
    figures.append(
      node('p', 'numeric dispute-amount', readableAmount(dispute.amount, dispute.currency)),
      statusBadge(dispute.disputeStatus)
    );
    summary.append(info, figures);

    // A card without canAct gets no action controls at all: only the status sentence.
    const actions = node('div', 'dispute-actions');
    const status = node(
      'p',
      'action-status',
      isSample
        ? 'Sample only. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned.'
        : canAct
          ? 'Checking live Braintree dispute status…'
          : 'Not linked to a sale made in this demo, so it is read-only.'
    );
    status.dataset.actionStatus = '';
    // Not live: outcomes are announced by #dispute-action-status. Focusable so focus
    // has somewhere to land when the action control it was on is disabled.
    status.setAttribute('tabindex', '-1');
    // Only a linked real sale can be opened in Activity, and only once its id is known.
    const saleEventId = dispute.linked && !isSample ? dispute.saleEventId : null;
    // Reading and tab order: Accept dispute, Add text evidence, then Finalise evidence.
    const buttons = node('div', 'action-buttons');
    if (canAct) {
      const accept = node('button', 'secondary-button', 'Accept dispute');
      accept.type = 'button';
      accept.dataset.disputeAction = 'accept';
      accept.dataset.focusKey = 'accept';
      describedBy(accept);
      accept.addEventListener('click', () => performAction(card, 'accept'));
      buttons.append(accept);

      const evidence = node('details', 'dispute-evidence');
      // Shown by syncEvidence only where Braintree allows evidence.
      evidence.dataset.disputeEvidence = '';
      evidence.hidden = true;
      const evidenceToggle = node('summary', '', 'Add text evidence');
      evidenceToggle.dataset.focusKey = 'evidence-toggle';
      const evidenceId = `evidence-${cardKey}`;
      const evidenceForm = node('div', 'evidence-form');
      const evidenceLabel = node('label', '', 'Evidence text');
      evidenceLabel.htmlFor = evidenceId;
      const textarea = node('textarea');
      textarea.id = evidenceId;
      textarea.maxLength = 4000;
      textarea.placeholder = 'Describe the evidence in a sentence or two';
      textarea.dataset.evidenceInput = '';
      textarea.dataset.disputeAction = 'evidence';
      textarea.dataset.focusKey = 'evidence-text';
      describedBy(textarea);
      const note = node('p', 'dispute-technical-note', 'Sandbox examples: compelling_evidence or losing_evidence');
      note.setAttribute('data-audience', 'technical');
      const submitEvidence = node('button', 'secondary-button', 'Submit evidence');
      submitEvidence.type = 'button';
      submitEvidence.dataset.disputeAction = 'evidence';
      submitEvidence.dataset.focusKey = 'submit-evidence';
      describedBy(submitEvidence);
      submitEvidence.addEventListener('click', () => performAction(card, 'evidence'));
      evidenceForm.append(evidenceLabel, textarea, note, submitEvidence);
      evidence.append(evidenceToggle, evidenceForm);
      buttons.append(evidence);

      const finalize = node('button', 'secondary-button', 'Finalise evidence');
      finalize.type = 'button';
      finalize.dataset.disputeAction = 'finalize';
      finalize.dataset.focusKey = 'finalize';
      describedBy(finalize);
      finalize.addEventListener('click', () => performAction(card, 'finalize'));
      buttons.append(finalize);
    }

    if (buttons.children.length > 0) actions.append(buttons);
    actions.append(status);

    if (saleEventId) {
      const saleLink = node('a', 'tertiary-link', 'Open this payment in Activity');
      saleLink.dataset.disputeSaleLink = '';
      saleLink.href = `/demo/log#event-${encodeURIComponent(saleEventId)}`;
      actions.append(saleLink);
    }

    const technical = node('dl', 'dispute-technical');
    technical.setAttribute('data-audience', 'technical');
    technical.append(
      detail('Source', sourceLabel(dispute)),
      detail('Transaction ID', dispute.transactionId || 'Not linked'),
      detail('Merchant account ID', dispute.merchantAccountId || 'Not linked'),
      detail('Notification type', dispute.webhookKind || 'Dispute event'),
      detail('Dispute ID', dispute.disputeId || 'Not reported'),
      detail('Reason code', dispute.disputeReason || 'Not reported'),
      detail('Braintree status', dispute.disputeStatus || 'unknown', 'rawStatus')
    );

    card.append(summary, actions, technical);
    syncControls(card);
    syncEvidence(card);
    return card;
  }

  // Cards are kept between polls. A card is rebuilt only when its dispute has
  // changed. The rebuilt card then inherits the control state, the evidence
  // draft, any open evidence panel and keyboard focus, so a poll never disables
  // or drops what the presenter is using.
  const cardsByEventId = new Map();
  let lastPollingText = null;

  function countLabel(count, noun) {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
  }

  function setPollingStatus(message) {
    if (message === lastPollingText) return;
    lastPollingText = message;
    pollingStatus.textContent = message;
  }

  function disputeKey(dispute) {
    return JSON.stringify(dispute);
  }

  function carryOverDraft(previousCard, nextCard) {
    const previous = stateOf(previousCard);
    cardState.set(nextCard, {
      busy: previous.busy,
      locked: previous.locked,
      notice: previous.notice,
      allowed: { ...previous.allowed },
      evidenceAdded: previous.evidenceAdded === true,
      finalised: previous.finalised === true,
    });
    syncControls(nextCard);
    syncEvidence(nextCard);
    if (previous.notice) setCardStatus(nextCard, previous.notice.message, previous.notice.state);

    const draftEvidence = previousCard.querySelector('[data-evidence-input]');
    const nextInput = nextCard.querySelector('[data-evidence-input]');
    if (draftEvidence && nextInput && draftEvidence.value) {
      nextInput.value = draftEvidence.value;
    }
    const previousEvidence = previousCard.querySelector('[data-dispute-evidence]');
    const nextEvidence = nextCard.querySelector('[data-dispute-evidence]');
    if (previousEvidence?.open && nextEvidence) nextEvidence.open = true;
  }

  // Focus is captured before a rebuilt card replaces the old one and restored
  // after the new card is in the document (a detached element cannot take focus).
  function captureFocus(card) {
    const focused = document.activeElement;
    if (!focused || !card.contains(focused) || !focused.dataset?.focusKey) return null;
    return {
      key: focused.dataset.focusKey,
      selectionStart: focused.selectionStart,
      selectionEnd: focused.selectionEnd,
    };
  }

  function restoreFocus(card, saved) {
    if (!saved) return;
    const target = card.querySelector(`[data-focus-key="${saved.key}"]`);
    if (!target) return;
    // The control the presenter is on stays enabled, as it did on the old card,
    // unless an action is running.
    if (target.disabled && !stateOf(card).busy) target.disabled = false;
    if (typeof target.focus === 'function') target.focus();
    if (typeof saved.selectionStart === 'number' && typeof target.setSelectionRange === 'function') {
      target.setSelectionRange(saved.selectionStart, saved.selectionEnd);
    }
  }

  // Keeps every card that is still in the inbox where it is, so focus inside
  // it survives. Only stale cards are removed and only misplaced cards move.
  function reconcileList(ordered) {
    const keep = new Set(ordered);
    for (const child of [...list.children]) {
      if (!keep.has(child)) child.remove();
    }
    ordered.forEach((card, index) => {
      if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
    });
  }

  function syncDisputeCards(disputes) {
    const ordered = [];
    const seen = new Set();
    let focusToRestore = null;
    for (const dispute of disputes) {
      seen.add(dispute.eventId);
      const key = disputeKey(dispute);
      const previous = cardsByEventId.get(dispute.eventId);
      if (previous && previous.key === key) {
        ordered.push(previous.card);
        continue;
      }
      const card = buildCard(dispute);
      if (previous) {
        const saved = captureFocus(previous.card);
        if (saved) focusToRestore = { card, saved };
        carryOverDraft(previous.card, card);
      }
      cardsByEventId.set(dispute.eventId, { key, card });
      ordered.push(card);
    }
    for (const eventId of [...cardsByEventId.keys()]) {
      if (!seen.has(eventId)) cardsByEventId.delete(eventId);
    }
    reconcileList(ordered);
    if (focusToRestore) restoreFocus(focusToRestore.card, focusToRestore.saved);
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
        setPollingStatus('Braintree update received. The list refreshes shortly.');
        return;
      }

      empty.hidden = payload.disputes.length !== 0;
      const visibleEventIds = new Set(payload.disputes.map((dispute) => dispute.eventId));
      for (const eventId of liveStatusCache.keys()) {
        if (!visibleEventIds.has(eventId)) liveStatusCache.delete(eventId);
      }
      syncDisputeCards(payload.disputes);
      // Samples are counted apart, so a sample never reads as a real case.
      const samples = payload.disputes.filter((dispute) => dispute.sample === true).length;
      const cases = payload.disputes.length - samples;
      const parts = [countLabel(cases, 'dispute')];
      if (samples > 0) parts.push(countLabel(samples, 'sample'));
      setPollingStatus(parts.join(' · '));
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
    // New cases and status changes on known cases are reported separately.
    const found = payload.found === 0
      ? 'No disputes found.'
      : `Found ${countLabel(payload.found, 'dispute')}: ${payload.newDisputes ?? 0} new, ${payload.statusUpdates ?? 0} with a status update.`;
    const failed = payload.failedSearches > 0
      ? ` ${payload.failedSearches} check${payload.failedSearches === 1 ? '' : 's'} could not be completed.`
      : '';
    return `Checked ${sales}. ${found}${failed} Nothing was changed in Braintree.`;
  }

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

  refreshActivity();
  window.setInterval(refreshActivity, 5000);
})();
