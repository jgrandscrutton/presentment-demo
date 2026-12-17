/*
 * The dispute actions on the Disputes page: refreshing one card's live status,
 * and accept, add text evidence and finalise. Each action asks for confirmation
 * or checks its input, sends one request, then holds the outcome on the card and
 * announces it once in the page's live region. Used by card.js (the controls),
 * cards-sync.js and inbox.js (the refreshes); loaded after card-state.js.
 */
(() => {
  'use strict';

  const { requestJson, elements } = window.DisputesPage;
  const { actionsInProgress, liveStatusCache } = window.DisputesPage.state;
  const { actionStatus } = elements;
  const {
    setCardStatus,
    stateOf,
    holdResult,
    showLiveStatus,
    syncControls,
    syncEvidence,
    setCardBusy,
    applyActionState,
  } = window.DisputesPage.cardState;

  const LIVE_STATUS_TTL_MS = 30000;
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

  // The page-level live region receives action outcomes only, never background
  // ticks. The card's own status line is not live, so a poll cannot be announced.
  // Clear before writing, so the same message is announced again.
  function announceAction(card, message) {
    if (!actionStatus) return;
    const title = card.querySelector('[data-dispute-title]')?.textContent;
    actionStatus.textContent = '';
    actionStatus.textContent = title ? `${title}: ${message}` : message;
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

  // The body the action sends, or null when the presenter cancels the confirmation
  // or leaves the evidence draft empty. Either way nothing is sent.
  function requestBodyFor(card, action) {
    if (action === 'accept') {
      if (!window.confirm('Accept this dispute? This concedes the disputed amount and cannot be undone.')) return null;
      return { confirm: true };
    }
    if (action === 'finalize') {
      if (!window.confirm('Finalise this dispute? Braintree will send the added evidence to the bank.')) return null;
      return { confirm: true };
    }
    const evidence = card.querySelector('[data-evidence-input]')?.value?.trim() || '';
    if (!evidence) {
      holdResult(card, 'Enter text evidence before submitting.', 'error');
      card.querySelector('[data-evidence-input]')?.focus();
      return null;
    }
    return { evidence };
  }

  // The held result clears only once the action really starts. The card is busy
  // and its controls are disabled until the outcome is known.
  function startAction(card, eventId, action) {
    stateOf(card).notice = null;
    actionsInProgress.add(eventId);
    liveStatusCache.delete(eventId);
    setCardBusy(card, true);
    setCardStatus(card, `${ACTION_PROGRESS[action] || 'Sending the action'}…`);
  }

  // The outcome of a refused action. A refusal Braintree says is not safe to retry
  // locks the card; any other is held on the card and the status is refreshed.
  function recordFailure(card, action, payload) {
    const message = payload.error?.message || `Braintree did not complete the ${ACTION_NAMES[action] || action}.`;
    if (payload.retrySafe === false) return { lock: { message, state: 'error' }, refreshAfter: false };
    // Held, so the forced status refresh below cannot replace the reason.
    holdResult(card, message, 'error');
    announceAction(card, message);
    return { lock: null, refreshAfter: true };
  }

  // The outcome of a completed action. A failed local audit locks the card, so the
  // presenter cannot retry an action Braintree may already have taken.
  function recordSuccess(card, eventId, action, payload) {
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
    const done = ACTION_DONE[action] || 'Done.';
    liveStatusCache.set(eventId, { checkedAt: Date.now(), payload });
    if (warning) return { lock: { message: `${done}${warning}`, state: 'error' }, refreshAfter: false };
    holdResult(card, done, 'success');
    announceAction(card, done);
    applyActionState(card, payload);
    return { lock: null, refreshAfter: false };
  }

  // Sends one action and says how the card should end: a lock, a refresh, or neither.
  // The action is no longer in progress by the time the caller acts on the result.
  async function sendAction(card, eventId, action, body) {
    try {
      const { response, payload } = await requestJson(
        `/demo/disputes/${encodeURIComponent(eventId)}/actions/${encodeURIComponent(action)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      return response.ok && payload.success === true
        ? recordSuccess(card, eventId, action, payload)
        : recordFailure(card, action, payload);
    } catch {
      // The outcome is unknown, so the card locks and no control is re-enabled.
      return {
        lock: {
          message: 'The connection ended before the action was confirmed. Do not retry; inspect the Sandbox Control Panel first.',
          state: 'error',
        },
        refreshAfter: false,
      };
    } finally {
      actionsInProgress.delete(eventId);
    }
  }

  async function performAction(card, action) {
    const eventId = card.dataset.eventId;
    if (!eventId || actionsInProgress.has(eventId) || stateOf(card).locked) return;
    const body = requestBodyFor(card, action);
    if (!body) return;

    startAction(card, eventId, action);
    // lock: the outcome is unknown or the local audit failed, so no control may
    // be re-enabled and the presenter must not retry from this page.
    const { lock, refreshAfter } = await sendAction(card, eventId, action, body);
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

  window.DisputesPage.actions = {
    refreshCardStatus,
    performAction,
  };
})();
