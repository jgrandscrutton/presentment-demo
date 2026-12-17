'use strict';

/**
 * Activity page (/demo/log): renders the event log and serves its reset action,
 * which clears the local history only. The view model and the row wording live
 * in presentation/activity.js and presentation/activity-rows.js.
 */

const express = require('express');

const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const eventStore = require('../lib/events/store');
const { ApiProblem, sendProblem } = require('../lib/http');
const { buildActivityViewModel } = require('../presentation/activity');

const RESET_CONFIRMATION_HEADER = 'X-Demo-Reset-Confirmation';
const RESET_CONFIRMATION_VALUE = 'clear-local-demo-events';
const RESET_SCOPE = 'local_event_store';

// The reset is local-only and must be asked for explicitly: a JSON request that
// names the scope and carries the confirmation header, against a store that can clear.
function resetProblemFor(req, store) {
  if (!req.is('application/json')) {
    return new ApiProblem(
      415,
      'RESET_JSON_REQUIRED',
      'Clearing the activity history accepts only an explicit JSON request.'
    );
  }
  if (
    req.get(RESET_CONFIRMATION_HEADER) !== RESET_CONFIRMATION_VALUE ||
    req.body?.scope !== RESET_SCOPE
  ) {
    return new ApiProblem(
      400,
      'RESET_CONFIRMATION_REQUIRED',
      'Confirm the local-only clear from the Activity page before continuing.'
    );
  }
  if (typeof store?.clear !== 'function') {
    return new ApiProblem(
      503,
      'RESET_UNAVAILABLE',
      'The activity history cannot be cleared right now. Nothing in Braintree was changed.'
    );
  }
  return null;
}

function clearedCount(removed) {
  return Number.isInteger(removed) && removed >= 0 ? removed : 0;
}

function createActivityRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  const router = express.Router();

  router.get('/', (req, res, next) => {
    try {
      return res.render('activity', {
        layout: false,
        ...buildActivityViewModel({
          service: catalogService || getCatalogService(),
          store,
          query: req.query || {},
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/reset', (req, res) => {
    const problem = resetProblemFor(req, store);
    if (problem) return sendProblem(res, problem);

    try {
      const removed = store.clear();
      return res.status(200).json({
        success: true,
        clearedLocalEvents: clearedCount(removed),
        braintreeObjectsChanged: false,
      });
    } catch {
      return sendProblem(res, new ApiProblem(
        500,
        'RESET_FAILED',
        'Local demo history could not be cleared. Nothing in Braintree was changed.'
      ));
    }
  });

  return router;
}

module.exports = {
  RESET_CONFIRMATION_HEADER,
  RESET_CONFIRMATION_VALUE,
  RESET_SCOPE,
  createActivityRouter,
};
