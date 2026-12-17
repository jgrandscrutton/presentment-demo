/*
 * The state of each dispute card on the Disputes page, and the controls and
 * evidence form derived from it. Used by actions.js, card.js and cards-sync.js;
 * loaded after status.js.
 */
(() => {
  'use strict';

  const { setStatusText } = window.DisputesPage;
  const { plainStatus } = window.DisputesPage.format;
  const { setStatusBadge } = window.DisputesPage.status;

  function setCardStatus(card, message, state = '') {
    const status = card.querySelector('[data-action-status]');
    if (!status) return;
    setStatusText(status, message, state);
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

  function setStateOf(card, state) {
    cardState.set(card, state);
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

  window.DisputesPage.cardState = {
    setCardStatus,
    stateOf,
    setStateOf,
    holdResult,
    showLiveStatus,
    syncControls,
    syncEvidence,
    setCardBusy,
    applyActionState,
  };
})();
