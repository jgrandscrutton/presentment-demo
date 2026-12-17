'use strict';

/**
 * Reports page (/demo/reports): renders the payments and settlement summary for
 * a chosen window. The view model and its wording live in presentation/reports.js.
 */

const express = require('express');

const { getReportingClient } = require('../lib/braintree/gateway');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { DEFAULT_WINDOW, buildReportViewModel } = require('../presentation/reports');

function createReportsRouter({
  reporting,
  getReporting = getReportingClient,
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!reporting && typeof getReporting !== 'function') {
    throw new TypeError('A reporting client is required');
  }
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }

  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const model = await buildReportViewModel({
        catalog: catalogService || getCatalogService(),
        reporting,
        getReporting,
        now: now(),
        windowKey: typeof req.query?.window === 'string' ? req.query.window : DEFAULT_WINDOW,
        logger,
      });
      return res.render('reports', { layout: false, ...model });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  createReportsRouter,
};
