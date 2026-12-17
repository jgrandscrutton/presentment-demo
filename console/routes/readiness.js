'use strict';

/**
 * Readiness page (/demo/preflight): renders the pre-demo checks and runs the
 * refresh action that re-reads merchant accounts. The view model and its wording
 * live in presentation/readiness.js.
 */

const express = require('express');

const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const eventStore = require('../lib/events/store');
const {
  REFRESH_OUTCOME,
  buildReadinessViewModel,
  refreshResultFor,
} = require('../presentation/readiness');

function createReadinessRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  environment = process.env,
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  const router = express.Router();

  function currentService() {
    return catalogService || getCatalogService();
  }

  router.get('/', (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.render('readiness', {
        layout: false,
        ...buildReadinessViewModel({
          service: currentService(),
          store,
          environment,
          refreshResult: refreshResultFor(req.query?.refresh),
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  // The refresh is a POST so a reload never repeats it. It redirects (303) to
  // GET, which renders the outcome named in the query string. The outcome is a
  // fixed code, so the URL never carries merchant data or error details.
  router.post('/refresh', async (req, res) => {
    const service = currentService();
    let outcome = REFRESH_OUTCOME.error;
    try {
      const state = await service.refresh();
      outcome = state?.status === 'ok' ? REFRESH_OUTCOME.succeeded : REFRESH_OUTCOME.failed;
    } catch {
      outcome = REFRESH_OUTCOME.error;
    }
    res.set('Cache-Control', 'no-store');
    return res.redirect(303, `/demo/preflight?refresh=${outcome}`);
  });

  return router;
}

module.exports = {
  createReadinessRouter,
};
