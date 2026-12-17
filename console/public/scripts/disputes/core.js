/*
 * Shared setup for the Disputes page (/demo/disputes). The first of the disputes/
 * scripts, loaded by console/views/disputes.hbs before the rest. It creates
 * window.DisputesPage, the one namespace every disputes/ script adds to, and holds
 * what they share: the page's elements, the console's JSON call and status writer,
 * the sale titles the server rendered, and the in-flight and live-status state.
 */
(() => {
  'use strict';

  // The shared wording and the console's JSON call and status writer, all loaded
  // by console/head before these scripts.
  const MerchantLabels = window.MerchantLabels;
  const { requestJson, setStatusText } = window.MerchantDemo;
  const list = document.getElementById('dispute-list');

  // Sale preset titles, rendered by the server with the list (never hard-coded).
  // Read once, when the page loads.
  function readSaleTitles(element) {
    try {
      return JSON.parse(element?.dataset.saleTitles || '{}') || {};
    } catch {
      return {};
    }
  }

  window.DisputesPage = {
    MerchantLabels,
    requestJson,
    setStatusText,
    elements: {
      list,
      empty: document.getElementById('empty-disputes'),
      pollingStatus: document.getElementById('polling-status'),
      checkedTime: document.getElementById('polling-checked'),
      actionStatus: document.getElementById('dispute-action-status'),
    },
    saleTitles: readSaleTitles(list),
    state: {
      // Dispute event ids with an action in flight. Polls leave those cards alone.
      actionsInProgress: new Set(),
      // Last live status per dispute event id, reused until it is stale.
      liveStatusCache: new Map(),
    },
  };
})();
