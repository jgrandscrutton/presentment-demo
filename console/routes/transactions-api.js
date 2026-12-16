'use strict';

const express = require('express');

const { readMerchantId } = require('../env');
const { getGatewayClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { ApiProblem, sendProblem } = require('../lib/http');
const eventStore = require('../lib/events/store');
const { bodyObject } = require('../lib/values');
const { requireRootContext } = require('../lib/transactions/authority');
const {
  buildActionState,
  getTransactionStatus,
  runTransactionAction,
} = require('../lib/transactions/lifecycle');

const OPERATIONS_FALLBACK = {
  status: 502,
  code: 'BRAINTREE_REQUEST_FAILED',
  message: 'Braintree did not return a usable result. Check the Sandbox Control Panel before retrying.',
  details: {},
};

function createTransactionsApiRouter({
  gatewayClient,
  getClient = getGatewayClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  merchantId = readMerchantId(),
  logger = console,
} = {}) {
  if (!gatewayClient && typeof getClient !== 'function') {
    throw new TypeError('A gateway client is required');
  }
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (!store || typeof store.get !== 'function' || typeof store.append !== 'function') {
    throw new TypeError('A readable and writable event store is required');
  }

  const router = express.Router();
  const deps = () => ({
    gateway: () => gatewayClient || getClient(),
    catalog: () => catalogService || getCatalogService(),
    store,
    merchantId,
    logger,
  });

  router.get('/:eventId/status', async (req, res) => {
    try {
      const body = await getTransactionStatus({
        ...deps(),
        eventId: req.params.eventId,
      });
      return res.json(body);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: OPERATIONS_FALLBACK });
    }
  });

  router.post('/:eventId/actions/:action', async (req, res) => {
    try {
      const payload = await runTransactionAction({
        ...deps(),
        eventId: req.params.eventId,
        rawAction: req.params.action,
        body: bodyObject(req.body),
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: OPERATIONS_FALLBACK });
    }
  });

  return router;
}

const router = createTransactionsApiRouter();
router.ApiProblem = ApiProblem;
router.buildActionState = buildActionState;
router.createTransactionsApiRouter = createTransactionsApiRouter;
router.requireRootContext = requireRootContext;

module.exports = router;
module.exports.ApiProblem = ApiProblem;
module.exports.buildActionState = buildActionState;
module.exports.createTransactionsApiRouter = createTransactionsApiRouter;
module.exports.requireRootContext = requireRootContext;
