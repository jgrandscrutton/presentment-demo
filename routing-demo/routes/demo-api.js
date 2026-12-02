'use strict';

const crypto = require('node:crypto');
const express = require('express');

const { readMerchantId } = require('../env');
const { getGatewayClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { availableCatalog, catalogUnavailableProblem } = require('../lib/catalog-access');
const { ApiProblem, sendProblem } = require('../lib/http');
const eventStore = require('../lib/events/store');
const { runOneTimePayment } = require('../lib/payments/one-time-payment');
const { previewRoute, requestClientToken } = require('../lib/payments/route-requests');

function createDemoApiRouter({
  gatewayClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  merchantId = readMerchantId(),
  now = () => Date.now(),
  generateId = () => crypto.randomUUID(),
  logger = console,
} = {}) {
  const router = express.Router();
  const gateway = () => gatewayClient || getGatewayClient();
  const catalog = () => catalogService || getCatalogService();

  router.post('/catalog/refresh', async (req, res) => {
    const service = catalog();
    let state;
    try {
      state = await service.refresh();
    } catch {
      return sendProblem(res, catalogUnavailableProblem(service));
    }
    if (state.status !== 'ok') return sendProblem(res, catalogUnavailableProblem(service));

    return res.json({
      success: true,
      catalog: {
        status: state.status,
        gatewayMerchantId: state.gatewayMerchantId,
        discoveredAt: state.discoveredAt,
        accountCount: state.accounts.length,
        warnings: state.warnings,
      },
    });
  });

  router.post('/route-preview', (req, res, next) => {
    const service = catalog();
    const accounts = availableCatalog(service);
    if (!accounts) return sendProblem(res, catalogUnavailableProblem(service));
    try {
      const result = previewRoute({ store, accounts, body: req.body });
      return res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ApiProblem) return sendProblem(res, error);
      return next(error);
    }
  });

  router.post('/client-token', async (req, res, next) => {
    const service = catalog();
    const accounts = availableCatalog(service);
    if (!accounts) return sendProblem(res, catalogUnavailableProblem(service));
    try {
      const result = await requestClientToken({
        gateway,
        store,
        logger,
        accounts,
        body: req.body,
      });
      return res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ApiProblem) return sendProblem(res, error);
      return next(error);
    }
  });

  router.post('/payments/one-time', async (req, res, next) => {
    const service = catalog();
    const accounts = availableCatalog(service);
    if (!accounts) return sendProblem(res, catalogUnavailableProblem(service));
    try {
      const result = await runOneTimePayment({
        gateway,
        store,
        logger,
        merchantId,
        now,
        generateId,
        accounts,
      }, req.body);
      return res.status(result.status).json(result.body);
    } catch (error) {
      if (error instanceof ApiProblem) return sendProblem(res, error);
      return next(error);
    }
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    logger.error('Payments API error:', error?.name ?? 'Error');
    return sendProblem(
      res,
      new ApiProblem(
        500,
        'DEMO_API_ERROR',
        'The sandbox request could not be completed. Check the server configuration and try again.'
      )
    );
  });

  return router;
}

const router = createDemoApiRouter();
router.createDemoApiRouter = createDemoApiRouter;

module.exports = router;
