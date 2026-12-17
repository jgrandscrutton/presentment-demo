'use strict';

/**
 * Disputes page (/demo/disputes) and its JSON routes: dispute check, sample
 * webhook, status and the accept, evidence and finalize actions. Gateway work
 * goes through lib/disputes. createDisputesRouter lists the routes; each handler
 * is a named function below that takes the router's per-request dependencies.
 */

const express = require('express');

const { getGatewayClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { ApiProblem, sendProblem } = require('../lib/http');
const eventStore = require('../lib/events/store');
const { actionState, safeDisputeSummary } = require('../lib/disputes/summary');
const { requireDisputeContext } = require('../lib/disputes/authority');
const { disputeScenarioContext } = require('../lib/disputes/presets');
const {
  activityRows,
  getDisputeStatus,
  runDisputeAction,
  runDisputeCheck,
  runSampleWebhook,
} = require('../lib/disputes/service');
const { bodyObject } = require('../lib/values');

const DISPUTES_FALLBACK = {
  status: 502,
  code: 'BRAINTREE_REQUEST_FAILED',
  message: 'Braintree did not return a usable dispute result. Check the Sandbox Control Panel before retrying.',
  details: {},
};

function sendDisputesProblem(res, error) {
  return sendProblem(res, error, { redact: true, fallback: DISPUTES_FALLBACK });
}

// The empty state links to the chargeback preset, and the cards name each
// sale by its preset title. Both are read from the runner's list per request.
function renderDisputesPage(deps) {
  return (req, res) => {
    const presets = disputeScenarioContext(deps().catalog());
    const chargeback = presets.chargebackPreset;
    return res.render('disputes', {
      layout: false,
      title: 'Disputes',
      chargebackPreset: chargeback
        ? { ...chargeback, href: `/demo/payments?preset=${encodeURIComponent(chargeback.id)}` }
        : null,
      saleTitlesJson: JSON.stringify(presets.saleTitles),
    });
  };
}

// Read-only Disputes API check for recent verified sales. One check at a time:
// `lock` is the router's shared flag, so a second request is refused, not queued.
function runCheck(deps, lock) {
  return async (req, res) => {
    if (lock.running) {
      return sendDisputesProblem(
        res,
        new ApiProblem(
          409,
          'DISPUTE_CHECK_IN_PROGRESS',
          'A dispute check is already running. Wait for it to finish, then look again.',
          { retrySafe: true }
        )
      );
    }
    lock.running = true;
    try {
      const result = await runDisputeCheck({ ...deps() });
      return res.json(result);
    } catch (error) {
      return sendDisputesProblem(res, error);
    } finally {
      lock.running = false;
    }
  };
}

// Sample notification for presenters. Signed locally by the SDK; read-only.
function sendSampleWebhook(deps) {
  return async (req, res) => {
    try {
      const result = await runSampleWebhook({
        ...deps(),
        kind: bodyObject(req.body).kind,
      });
      return res.json(result);
    } catch (error) {
      return sendDisputesProblem(res, error);
    }
  };
}

function readDisputeStatus(deps) {
  return async (req, res) => {
    try {
      const body = await getDisputeStatus({ ...deps(), eventId: req.params.eventId });
      return res.json(body);
    } catch (error) {
      return sendDisputesProblem(res, error);
    }
  };
}

// Accept, evidence and finalize. `locks` holds the dispute IDs with an action in flight.
function runDisputeActionRoute(deps, locks) {
  return async (req, res) => {
    try {
      const payload = await runDisputeAction({
        ...deps(),
        locks,
        eventId: req.params.eventId,
        rawAction: req.params.action,
        body: bodyObject(req.body),
      });
      return res.json(payload);
    } catch (error) {
      return sendDisputesProblem(res, error);
    }
  };
}

function createDisputesRouter({
  gatewayClient,
  getClient = getGatewayClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  logger = console,
} = {}) {
  if (!gatewayClient && typeof getClient !== 'function') {
    throw new TypeError('A Braintree gateway client is required');
  }
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (
    !store ||
    typeof store.get !== 'function' ||
    typeof store.list !== 'function' ||
    typeof store.append !== 'function'
  ) {
    throw new TypeError('A readable and writable event store is required');
  }

  const router = express.Router();
  const actionsInProgress = new Set();
  const checkLock = { running: false };
  const deps = () => ({
    gateway: () => gatewayClient || getClient(),
    catalog: () => catalogService || getCatalogService(),
    store,
    logger,
  });

  router.get('/', renderDisputesPage(deps));
  router.post('/check', runCheck(deps, checkLock));
  router.post('/sample-webhook', sendSampleWebhook(deps));
  router.get('/:eventId/status', readDisputeStatus(deps));
  router.post('/:eventId/actions/:action', runDisputeActionRoute(deps, actionsInProgress));

  return router;
}

module.exports = {
  actionState,
  activityRows,
  createDisputesRouter,
  requireDisputeContext,
  safeDisputeSummary,
};
