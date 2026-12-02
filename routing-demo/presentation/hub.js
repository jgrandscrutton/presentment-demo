'use strict';

const {
  ALSO_AVAILABLE,
  STORY_CLOSE,
  STORY_STEPS,
  STORY_STOPS,
} = require('./story');

const RUNNER_PATH = '/demo/payments';

const WAITING_FOR_DISCOVERY = 'Waiting for merchant account discovery.';

/**
 * The first preset, in the order the step prefers, that exists in the
 * discovered scenario list. Returns null when none matches.
 */
function findPreset(preferences = [], scenarios = []) {
  for (const matches of preferences) {
    const scenario = scenarios.find((candidate) => matches(candidate));
    if (scenario) return scenario;
  }
  return null;
}

/**
 * Turns one destination into a link, or null when it should not be offered.
 * A null result means: an optional link with no preset, or a step that has no
 * fallback and no preset (the step shows its unavailable note instead).
 */
function resolveAction(action, scenarios) {
  if (action.kind === 'storefront') {
    return {
      href: action.href,
      label: action.label,
      note: action.note || '',
      leavesConsole: true,
      presetTitle: null,
    };
  }

  if (action.href) {
    return {
      href: action.href,
      label: action.label,
      note: '',
      leavesConsole: false,
      presetTitle: null,
    };
  }

  const preset = findPreset(action.prefer, scenarios);
  if (!preset) {
    if (action.fallbackHref) {
      return {
        href: action.fallbackHref,
        label: action.fallbackLabel || action.label,
        note: '',
        leavesConsole: false,
        presetTitle: null,
      };
    }
    if (action.optional || action.fallback === 'none') return null;
    return {
      href: RUNNER_PATH,
      label: action.label,
      note: 'Opens Run a payment. Pick any preset to start.',
      leavesConsole: false,
      presetTitle: null,
    };
  }

  return {
    href: `${RUNNER_PATH}?preset=${encodeURIComponent(preset.id)}`,
    label: action.label,
    note: `Opens with the "${preset.title}" preset.`,
    leavesConsole: false,
    presetTitle: preset.title,
  };
}

/**
 * Resolves a destination and, when it has none, the note that says why.
 * `catalogAvailable` decides whether the note blames the catalogue or the
 * Sandbox: while discovery is pending, no route can be claimed missing.
 */
function resolveDestination(action, scenarios, catalogAvailable) {
  const link = resolveAction(action, scenarios);
  let unavailable = '';
  if (!link) {
    unavailable = catalogAvailable
      ? action.unavailable || ''
      : WAITING_FOR_DISCOVERY;
  }
  return { link, unavailable };
}

// A step's cross-account wording only appears when a discovered preset
// really charges a saved card on a different account.
function buildSteps(scenarios, { catalogAvailable }) {
  return STORY_STEPS.map((step, index) => {
    const crossAccount = step.crossAccount && scenarios.some(step.crossAccount.when)
      ? step.crossAccount
      : null;
    const { link, unavailable } = resolveDestination(step.destination, scenarios, catalogAvailable);
    return {
      number: index + 1,
      id: step.id,
      title: step.title,
      value: crossAccount ? crossAccount.value : step.value,
      endsOn: step.endsOn,
      products: [...step.products],
      link,
      secondaryLink: step.secondary ? resolveAction(step.secondary, scenarios) : null,
      unavailable,
    };
  });
}

function buildStops(scenarios, { catalogAvailable }) {
  return STORY_STOPS.map((stop, index) => {
    const { link, unavailable } = resolveDestination(stop.destination, scenarios, catalogAvailable);
    return {
      number: index + 1,
      id: stop.id,
      title: stop.title,
      outcome: stop.outcome,
      link,
      secondaryLink: stop.secondary ? resolveAction(stop.secondary, scenarios) : null,
      unavailable,
    };
  });
}

function buildCoverage(steps) {
  const shown = [...new Set(steps.flatMap((step) => step.products))];
  return {
    shown,
    alsoAvailable: ALSO_AVAILABLE.map((entry) => ({ ...entry })),
  };
}

/**
 * View model for GET /demo. `scenarios` is the runner's scenario list (empty
 * when discovery is unavailable), so console stops and steps only deep-link to
 * presets that the discovered catalog actually offers.
 */
function buildHubViewModel({
  scenarios = [],
  catalogAvailable = false,
  discoveryError = null,
  accountCount = 0,
  currencyCount = 0,
} = {}) {
  const available = Boolean(catalogAvailable);
  const liveScenarios = available ? scenarios : [];
  const stops = buildStops(liveScenarios, { catalogAvailable: available });
  const steps = buildSteps(liveScenarios, { catalogAvailable: available });
  return {
    title: 'Start here',
    valueProposition:
      'Every payment routed to the right merchant account, with proof.',
    catalogAvailable: available,
    discoveryError: available
      ? null
      : discoveryError || 'Merchant account discovery has not completed.',
    accountCount,
    currencyCount,
    stops,
    steps,
    close: {
      title: STORY_CLOSE.title,
      value: STORY_CLOSE.value,
      link: { ...STORY_CLOSE.link },
    },
    coverage: buildCoverage(steps),
    runnerPath: RUNNER_PATH,
  };
}

module.exports = {
  RUNNER_PATH,
  buildHubViewModel,
  findPreset,
};
