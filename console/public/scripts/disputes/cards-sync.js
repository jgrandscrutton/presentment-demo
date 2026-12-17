/*
 * Keeps the Disputes page's cards in step with the inbox between polls. A card is
 * rebuilt only when its dispute has changed, and the rebuilt card inherits the
 * control state, the evidence draft, any open evidence panel and keyboard focus.
 * Used by inbox.js; loaded after card.js.
 */
(() => {
  'use strict';

  const { list } = window.DisputesPage.elements;
  const { stateOf, setStateOf, setCardStatus, syncControls, syncEvidence } = window.DisputesPage.cardState;
  const { buildCard } = window.DisputesPage.card;
  const { refreshCardStatus } = window.DisputesPage.actions;

  // Cards are kept between polls. A card is rebuilt only when its dispute has
  // changed. The rebuilt card then inherits the control state, the evidence
  // draft, any open evidence panel and keyboard focus, so a poll never disables
  // or drops what the presenter is using.
  const cardsByEventId = new Map();

  function disputeKey(dispute) {
    return JSON.stringify(dispute);
  }

  function carryOverDraft(previousCard, nextCard) {
    const previous = stateOf(previousCard);
    setStateOf(nextCard, {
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

  window.DisputesPage.cardsSync = {
    syncDisputeCards,
  };
})();
