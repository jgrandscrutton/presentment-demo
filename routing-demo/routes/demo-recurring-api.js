'use strict';

const crypto = require('node:crypto');
const express = require('express');

const { readMerchantId } = require('../env');
const { getGatewayClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { ApiProblem, sendProblem } = require('../lib/http');
const eventStore = require('../lib/events/store');
const { cancelSubscription, getSubscriptionStatus } = require('../lib/recurring/actions');
const { runVaultedSale } = require('../lib/recurring/billing');
const { runRecurringStart } = require('../lib/recurring/start');

// Non-ApiProblem failures on start and vaulted sales. The route uses this
// fallback so no raw gateway message reaches the browser.
const RECURRING_FALLBACK = {
  status: 502,
  code: 'BRAINTREE_REQUEST_FAILED',
  message: 'Braintree did not return a usable result. Check the Sandbox Control Panel before retrying.',
  details: { retrySafe: false },
};

function createDemoRecurringApiRouter({
  gatewayClient,
  getClient = getGatewayClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  merchantId = readMerchantId(),
  now = () => Date.now(),
  generateId = () => crypto.randomUUID(),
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
    now,
    generateId,
    logger,
  });

  router.post('/start', async (req, res) => {
    try {
      const payload = await runRecurringStart(deps(), req.body);
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: RECURRING_FALLBACK });
    }
  });

  router.post('/events/:eventId/next-cycle', async (req, res) => {
    try {
      const payload = await runVaultedSale({
        ...deps(),
        eventId: req.params.eventId,
        body: req.body,
        paymentType: 'recurring',
        transactionSource: 'recurring',
        billingCycle: 'subsequent',
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: RECURRING_FALLBACK });
    }
  });

  router.post('/events/:eventId/one-time', async (req, res) => {
    try {
      const payload = await runVaultedSale({
        ...deps(),
        eventId: req.params.eventId,
        body: req.body,
        paymentType: 'one_time',
        transactionSource: null,
        billingCycle: 'one_time_from_vault',
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: RECURRING_FALLBACK });
    }
  });

  router.get('/subscriptions/:eventId', async (req, res) => {
    try {
      const payload = await getSubscriptionStatus({
        ...deps(),
        eventId: req.params.eventId,
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true });
    }
  });

  router.post('/subscriptions/:eventId/cancel', async (req, res) => {
    try {
      const payload = await cancelSubscription({
        ...deps(),
        eventId: req.params.eventId,
        body: req.body,
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true, fallback: RECURRING_FALLBACK });
    }
  });

  return router;
}

const router = createDemoRecurringApiRouter();
router.ApiProblem = ApiProblem;
router.createDemoRecurringApiRouter = createDemoRecurringApiRouter;

module.exports = router;
module.exports.ApiProblem = ApiProblem;
module.exports.createDemoRecurringApiRouter = createDemoRecurringApiRouter;
