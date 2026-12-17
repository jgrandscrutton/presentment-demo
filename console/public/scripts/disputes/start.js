/*
 * Start-up for the Disputes page (/demo/disputes). A classic script loaded last by
 * console/views/disputes.hbs, after the other disputes/ scripts. It does nothing
 * on a page without the dispute list: otherwise the tools are wired, then the inbox
 * is refreshed on load and every five seconds.
 */
(() => {
  'use strict';

  const page = window.DisputesPage;
  const { list, empty, pollingStatus } = page.elements;
  if (!list || !empty || !pollingStatus) return;

  page.tools.wire();
  const { refreshActivity } = page.inbox;
  refreshActivity();
  window.setInterval(refreshActivity, 5000);
})();
