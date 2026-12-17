/*
 * Status badges and tool status lines for the Disputes page: the glyph and label
 * badge on each card, and the message line under the page's tools. Used by
 * card.js, card-state.js and tools.js; loaded after format.js.
 */
(() => {
  'use strict';

  const { node, plainStatus } = window.DisputesPage.format;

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

  window.DisputesPage.status = {
    statusBadge,
    setStatusBadge,
    setPanelStatus,
  };
})();
