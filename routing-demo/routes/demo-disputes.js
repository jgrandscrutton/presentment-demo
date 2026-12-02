'use strict';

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

function createDemoDisputesRouter({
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
  let checkInProgress = false;
  const deps = () => ({
    gateway: () => gatewayClient || getClient(),
    catalog: () => catalogService || getCatalogService(),
    store,
    logger,
  });

  // The empty state links to the chargeback preset, and the cards name each
  // sale by its preset title. Both are read from the runner's list per request.
  router.get('/', (req, res) => {
    const presets = disputeScenarioContext(deps().catalog());
    const chargeback = presets.chargebackPreset;
    return res.render('demo-disputes', {
      layout: false,
      title: 'Disputes',
      chargebackPreset: chargeback
        ? { ...chargeback, href: `/demo/payments?preset=${encodeURIComponent(chargeback.id)}` }
        : null,
      saleTitlesJson: JSON.stringify(presets.saleTitles),
    });
  });

  // Read-only Disputes API check for recent verified sales. One check at a time.
  router.post('/check', async (req, res) => {
    if (checkInProgress) {
      return sendProblem(
        res,
        new ApiProblem(
          409,
          'DISPUTE_CHECK_IN_PROGRESS',
          'A dispute check is already running. Wait for it to finish, then look again.',
          { retrySafe: true }
        ),
        { redact: true, fallback: DISPUTES_FALLBACK }
      );
    }
    checkInProgress = true;
    try {
      const result = await runDisputeCheck({ ...deps() });
      return res.json(result);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: DISPUTES_FALLBACK });
    } finally {
      checkInProgress = false;
    }
  });

  // Sample notification for presenters. Signed locally by the SDK; read-only.
  router.post('/sample-webhook', async (req, res) => {
    try {
      const result = await runSampleWebhook({
        ...deps(),
        kind: bodyObject(req.body).kind,
      });
      return res.json(result);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: DISPUTES_FALLBACK });
    }
  });

  router.get('/:eventId/status', async (req, res) => {
    try {
      const body = await getDisputeStatus({ ...deps(), eventId: req.params.eventId });
      return res.json(body);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: DISPUTES_FALLBACK });
    }
  });

  router.post('/:eventId/actions/:action', async (req, res) => {
    try {
      const payload = await runDisputeAction({
        ...deps(),
        locks: actionsInProgress,
        eventId: req.params.eventId,
        rawAction: req.params.action,
        body: bodyObject(req.body),
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: DISPUTES_FALLBACK });
    }
  });

  return router;
}

const router = createDemoDisputesRouter();
router.ApiProblem = ApiProblem;
router.actionState = actionState;
router.activityRows = activityRows;
router.createDemoDisputesRouter = createDemoDisputesRouter;
router.requireDisputeContext = requireDisputeContext;
router.safeDisputeSummary = safeDisputeSummary;

module.exports = router;
module.exports.ApiProblem = ApiProblem;
module.exports.actionState = actionState;
module.exports.activityRows = activityRows;
module.exports.createDemoDisputesRouter = createDemoDisputesRouter;
module.exports.requireDisputeContext = requireDisputeContext;
module.exports.safeDisputeSummary = safeDisputeSummary;
