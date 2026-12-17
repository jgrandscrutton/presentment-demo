/*
 * Entry point for the Disputes page on /demo/disputes. The file name is kept because
 * it is the URL the page loads. The page's behaviour is in public/scripts/disputes/,
 * loaded in order by console/views/disputes.hbs before this file. This file starts
 * it, only when the page has its list: the tools are wired, then the inbox is
 * refreshed on load and every five seconds.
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
