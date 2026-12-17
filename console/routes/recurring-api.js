'use strict';

/**
 * Recurring billing JSON API under /api/demo/recurring: start a plan, charge the
 * next cycle or a one-time amount against a vaulted card, and read or cancel a
 * subscription. Gateway work goes through lib/recurring. createRecurringApiRouter
 * lists the routes; each handler is a named function below.
 */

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
const { buildPaymentNarration, hasNonce } = require('../presentation/narration');

// Non-ApiProblem failures on start and vaulted sales. The route uses this
// fallback so no raw gateway message reaches the browser.
const RECURRING_FALLBACK = {
  status: 502,
  code: 'BRAINTREE_REQUEST_FAILED',
  message: 'Braintree did not return a usable result. Check the Sandbox Control Panel before retrying.',
  details: { retrySafe: false },
};

// Only the merchant-run first charge gets "How this payment ran". The
// subscription and vaulted-sale responses have a different shape and stay as they are.
const FIRST_CHARGE_SOURCE = 'recurring_first';

// What runVaultedSale is told for each vaulted-card charge.
const NEXT_CYCLE_SALE = Object.freeze({
  paymentType: 'recurring',
  transactionSource: 'recurring',
  billingCycle: 'subsequent',
});
const ONE_TIME_SALE = Object.freeze({
  paymentType: 'one_time',
  transactionSource: null,
  billingCycle: 'one_time_from_vault',
});

function sendRecurringProblem(res, error) {
  return sendProblem(res, error, { redact: true, fallback: RECURRING_FALLBACK });
}

function firstChargeProblem(error, nonceSent) {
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

function isFirstChargeRefusal(error) {
  return error instanceof ApiProblem &&
    error.details?.transactionSource === FIRST_CHARGE_SOURCE;
}

// The merchant-run first charge, which also gets its "How this payment ran" steps.
function startSubscription(deps) {
  return async (req, res) => {
    const nonceSent = hasNonce(req.body?.nonce);
    try {
      const payload = await runRecurringStart(deps(), req.body);
      if (payload?.transactionSource !== FIRST_CHARGE_SOURCE) return res.json(payload);
      return res.json({
        ...payload,
        narration: buildPaymentNarration({ body: payload, nonceSent }),
      });
    } catch (error) {
      const problem = isFirstChargeRefusal(error)
        ? firstChargeProblem(error, nonceSent)
        : error;
      return sendRecurringProblem(res, problem);
    }
  };
}

// A charge against the vaulted card. `sale` says which kind of charge it is.
function chargeVaultedCard(deps, sale) {
  return async (req, res) => {
    try {
      const payload = await runVaultedSale({
        ...deps(),
        eventId: req.params.eventId,
        body: req.body,
        ...sale,
      });
      return res.json(payload);
    } catch (error) {
      return sendRecurringProblem(res, error);
    }
  };
}

function readSubscription(deps) {
  return async (req, res) => {
    try {
      const payload = await getSubscriptionStatus({
        ...deps(),
        eventId: req.params.eventId,
      });
      return res.json(payload);
    } catch (error) {
      return sendProblem(res, error, { redact: true });
    }
  };
}

function cancelSubscriptionRoute(deps) {
  return async (req, res) => {
    try {
      const payload = await cancelSubscription({
        ...deps(),
        eventId: req.params.eventId,
        body: req.body,
      });
      return res.json(payload);
    } catch (error) {
      return sendRecurringProblem(res, error);
    }
  };
}

function createRecurringApiRouter({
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

  router.post('/start', startSubscription(deps));
  router.post('/events/:eventId/next-cycle', chargeVaultedCard(deps, NEXT_CYCLE_SALE));
  router.post('/events/:eventId/one-time', chargeVaultedCard(deps, ONE_TIME_SALE));
  router.get('/subscriptions/:eventId', readSubscription(deps));
  router.post('/subscriptions/:eventId/cancel', cancelSubscriptionRoute(deps));

  return router;
}

module.exports = {
  createRecurringApiRouter,
};
