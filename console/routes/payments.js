'use strict';

/**
 * Run a payment page (/demo and /demo/payments): renders the presenter's payment
 * runner, and sends the old entry points to it. The view model and its option
 * lists live in presentation/payments.js.
 */

const express = require('express');

const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const {
  buildPaymentsViewModel,
  presetHref,
} = require('../presentation/payments');

const LOG_PATH = '/demo/log';

function createPaymentsRouter({ getCatalogService = getRuntimeCatalogService } = {}) {
  if (typeof getCatalogService !== 'function') {
    throw new TypeError('getCatalogService must be a function');
  }

  const router = express.Router();

  // The console opens on Activity. Old runner links with ?preset= still reach
  // the runner, and the retired Start here hub at /demo lands on Activity.
  router.get('/', (req, res) => {
    if (typeof req.query?.preset === 'string') {
      return res.redirect(302, presetHref(req.query.preset));
    }
    return res.redirect(302, LOG_PATH);
  });

  router.get('/payments', (req, res) => {
    const presetId = typeof req.query?.preset === 'string' ? req.query.preset : null;
    res.render('payments', {
      layout: false,
      ...buildPaymentsViewModel(getCatalogService(), { presetId }),
    });
  });

  return router;
}

module.exports = {
  buildPaymentsViewModel,
  createPaymentsRouter,
};
