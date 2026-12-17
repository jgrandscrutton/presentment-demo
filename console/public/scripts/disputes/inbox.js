/*
 * The Disputes page inbox: one poll of the dispute activity, the counts and
 * "last checked" line, and the cards it hands to cards-sync.js. Used by
 * tools.js (after a check or a sample) and by disputes/start.js (on load and every
 * five seconds); loaded after cards-sync.js.
 */
(() => {
  'use strict';

  const { requestJson, elements } = window.DisputesPage;
  const { empty, pollingStatus, checkedTime } = elements;
  const { liveStatusCache, actionsInProgress } = window.DisputesPage.state;
  const { countLabel } = window.DisputesPage.format;
  const { syncDisputeCards } = window.DisputesPage.cardsSync;

  let refreshInProgress = false;
  let lastPollingText = null;

  function setPollingStatus(message) {
    if (message === lastPollingText) return;
    lastPollingText = message;
    pollingStatus.textContent = message;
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

  window.DisputesPage.inbox = {
    refreshActivity,
  };
})();
