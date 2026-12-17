'use strict';

/**
 * Console JSON API under /api/demo: catalogue refresh, route preview, client token
 * and the one-time payment. The Run a payment page's scripts call these routes.
 * Gateway work goes through lib/payments; this file parses input and answers.
 * createApiRouter lists the routes; each handler is a named function below.
 */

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
const { buildPaymentNarration, hasNonce } = require('../presentation/narration');

// Adds the "How this payment ran" steps to a response body. Built from the
// same body the browser receives, so the steps can never disagree with it.
function withNarration(body, nonceSent) {
  return { ...body, narration: buildPaymentNarration({ body, nonceSent }) };
}

// The same, for a refusal: the narration is carried in the problem details,
// which sendProblem writes into the response body.
function problemWithNarration(error, nonceSent) {
  const body = {
    success: false,
    error: { code: error.code, message: error.message },
    ...error.details,
  };
  return new ApiProblem(error.status, error.code, error.message, {
    ...error.details,
    narration: buildPaymentNarration({ body, nonceSent }),
  });
}

// Refreshes the catalogue and reports its summary. A failed refresh, or one that
// leaves the catalogue unavailable, is answered with the unavailable problem.
function refreshCatalog({ catalog }) {
  return async (req, res) => {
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
  };
}

function previewRouteRequest({ catalog, store }) {
  return (req, res, next) => {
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
  };
}

function requestClientTokenRoute({ catalog, gateway, store, logger }) {
  return async (req, res, next) => {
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
  };
}

// The one-time payment. Its refusals carry the narration too, so the page can
// explain a refused payment in the same steps as a successful one.
function oneTimePaymentRoute({ catalog, gateway, store, logger, merchantId, now, generateId }) {
  return async (req, res, next) => {
    const service = catalog();
    const accounts = availableCatalog(service);
    if (!accounts) return sendProblem(res, catalogUnavailableProblem(service));
    const nonceSent = hasNonce(req.body?.paymentMethodNonce);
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
      return res.status(result.status).json(withNarration(result.body, nonceSent));
    } catch (error) {
      if (error instanceof ApiProblem) {
        return sendProblem(res, problemWithNarration(error, nonceSent));
      }
      return next(error);
    }
  };
}

// Any other failure under /api/demo answers with one safe message. Only the
// error name is written to the server log.
function apiErrorHandler({ logger }) {
  return (error, req, res, next) => {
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
  };
}

function createApiRouter({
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
  const services = { gateway, catalog, store, logger, merchantId, now, generateId };

  router.post('/catalog/refresh', refreshCatalog(services));
  router.post('/route-preview', previewRouteRequest(services));
  router.post('/client-token', requestClientTokenRoute(services));
  router.post('/payments/one-time', oneTimePaymentRoute(services));
  router.use(apiErrorHandler(services));

  return router;
}

module.exports = {
  createApiRouter,
};
