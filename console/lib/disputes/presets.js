'use strict';

// Reads the dispute-related parts of the demo presets (the chargeback preset id,
// the home currency and sale titles) for the Disputes page. Used by
// disputes/service.js and routes/disputes.js.

const { buildDemoScenarios } = require('../demo/scenarios');

// The runner's own preset list, read at request time. The chargeback preset id,
// the home currency and the sale titles all come from the same builder the
// runner uses, so nothing is hard-coded and a changed Sandbox set-up is picked
// up on the next request. Any failure reads as "no presets": the page still
// renders, with no run link.
function disputeScenarioContext(catalogService) {
  let scenarios;
  try {
    const state = catalogService.getState();
    if (state?.status !== 'ok') return emptyContext();
    scenarios = [
      ...buildDemoScenarios(catalogService.getPublicMerchantAccounts(), { plans: state.plans }),
    ];
  } catch {
    return emptyContext();
  }

  const chargeback = scenarios.find((scenario) => scenario.disputeScenario === true) || null;
  const purchase = scenarios.find((scenario) => scenario.role === 'purchase') || null;
  return {
    chargebackPreset: chargeback ? { id: chargeback.id, title: chargeback.title } : null,
    homeCurrency: purchase?.currency || null,
    saleTitles: Object.fromEntries(scenarios.map((scenario) => [scenario.id, scenario.title])),
  };
}

function emptyContext() {
  return { chargebackPreset: null, homeCurrency: null, saleTitles: {} };
}

module.exports = {
  disputeScenarioContext,
};
