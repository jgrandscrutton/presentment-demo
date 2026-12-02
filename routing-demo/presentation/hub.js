'use strict';

const { ALSO_AVAILABLE, STORY_BEATS } = require('./story');

const RUNNER_PATH = '/demo/payments';

const DOORS = Object.freeze([
  Object.freeze({
    id: 'storefront',
    href: '/',
    linkLabel: 'Open the storefront',
    leavesConsole: true,
  }),
  Object.freeze({
    id: 'console',
    href: RUNNER_PATH,
    linkLabel: 'Run a payment',
    leavesConsole: false,
  }),
]);

/**
 * The first preset, in the order the beat prefers, that exists in the
 * discovered scenario list. Returns null when none matches.
 */
function findPreset(preferences = [], scenarios = []) {
  for (const matches of preferences) {
    const scenario = scenarios.find((candidate) => matches(candidate));
    if (scenario) return scenario;
  }
  return null;
}

function resolveBeatLink(beat, scenarios) {
  const destination = beat.destination;
  if (destination.kind === 'storefront' || destination.href) {
    return {
      href: destination.href,
      label: destination.label,
      note: destination.note || '',
      leavesConsole: destination.kind === 'storefront',
      presetTitle: null,
    };
  }

  const preset = findPreset(destination.prefer, scenarios);
  return {
    href: preset
      ? `${RUNNER_PATH}?preset=${encodeURIComponent(preset.id)}`
      : RUNNER_PATH,
    label: destination.label,
    note: preset
      ? `Opens with the "${preset.title}" preset.`
      : 'Opens Run a payment. Pick any preset to start.',
    leavesConsole: false,
    presetTitle: preset ? preset.title : null,
  };
}

// A beat's cross-account wording only appears when a discovered preset
// really charges a saved card on a different account.
function buildBeats(scenarios) {
  return STORY_BEATS.map((beat, index) => {
    const crossAccount = beat.crossAccount && scenarios.some(beat.crossAccount.when)
      ? beat.crossAccount
      : null;
    return {
      number: index + 1,
      id: beat.id,
      title: beat.title,
      value: crossAccount ? crossAccount.value : beat.value,
      products: [...beat.products],
      link: resolveBeatLink(beat, scenarios),
    };
  });
}

function buildCoverage(beats) {
  const shown = [...new Set(beats.flatMap((beat) => beat.products))];
  return {
    shown,
    alsoAvailable: ALSO_AVAILABLE.map((entry) => ({ ...entry })),
  };
}

/**
 * View model for GET /demo. `scenarios` is the runner's scenario list (empty
 * when discovery is unavailable), so console beats only deep-link to presets
 * that the discovered catalog actually offers.
 */
function buildHubViewModel({
  scenarios = [],
  catalogAvailable = false,
  discoveryError = null,
  accountCount = 0,
  currencyCount = 0,
} = {}) {
  const beats = buildBeats(catalogAvailable ? scenarios : []);
  return {
    title: 'Start here',
    valueProposition:
      'Every payment routed to the right merchant account, with proof.',
    catalogAvailable: Boolean(catalogAvailable),
    discoveryError: catalogAvailable
      ? null
      : discoveryError || 'Merchant account discovery has not completed.',
    accountCount,
    currencyCount,
    doors: DOORS.map((door) => ({ ...door })),
    beats,
    coverage: buildCoverage(beats),
    runnerPath: RUNNER_PATH,
  };
}

module.exports = {
  DOORS,
  RUNNER_PATH,
  buildHubViewModel,
  findPreset,
};
