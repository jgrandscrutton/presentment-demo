'use strict';

/**
 * Braintree webhook routes. createWebhookRouter() builds the signed receiver
 * (POST /braintree) and, when includeActivity is set, the activity feed
 * (GET /activity). The console mounts the feed (app.js); webhook-server.js mounts
 * the receiver alone on its own port.
 */

const express = require('express');

const { readMerchantId } = require('../env');
const { sendWebhookProblem } = require('../lib/http');
const { getGatewayClient } = require('../lib/braintree/gateway');
const eventStore = require('../lib/events/store');
const { redact } = require('../lib/inspector/redact');
const {
  MAX_ACTIVITY_EVENTS,
  SUPPORTED_WEBHOOK_KINDS,
  activityEvent,
  appendWebhookEvent,
  disputeActivityRows,
  summarizeWebhookNotification,
} = require('../lib/webhooks/events');
const { nonEmptyString, safeString } = require('../lib/values');

const WEBHOOK_BODY_ERROR_TYPES = new Set([
  'charset.unsupported',
  'encoding.unsupported',
  'entity.parse.failed',
  'entity.too.large',
  'parameters.too.many',
  'request.aborted',
  'request.size.invalid',
]);
const WEBHOOK_FORM_FIELDS = new Set(['bt_signature', 'bt_payload']);

function isInvalidSignature(error) {
  const name = String(error?.name || error?.type || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  return name.includes('invalidsignature') || code.includes('invalid_signature');
}

function safeError(error) {
  return {
    name: safeString(error?.name, 120) || 'Error',
    code: safeString(error?.code, 120),
  };
}

// Braintree posts a form. Anything else is refused before the SDK sees it.
function requireFormMediaType(req, res, next) {
  if (!req.is('application/x-www-form-urlencoded')) {
    return sendWebhookProblem(
      res,
      415,
      'UNSUPPORTED_WEBHOOK_MEDIA_TYPE',
      'Braintree webhooks must use application/x-www-form-urlencoded.'
    );
  }
  return next();
}

// Preserve the signed values byte-for-byte. Even harmless-looking
// trimming would change what the SDK validates.
function signedField(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// The two signed fields, exactly as sent, or null when the form has any other
// field or either signed field is missing or blank.
function signedWebhookForm(body) {
  const form = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const fields = Object.keys(form);
  const hasUnexpectedField = fields.some((field) => !WEBHOOK_FORM_FIELDS.has(field));
  const btSignature = signedField(form.bt_signature);
  const btPayload = signedField(form.bt_payload);
  if (
    hasUnexpectedField ||
    fields.length !== WEBHOOK_FORM_FIELDS.size ||
    !btSignature ||
    !btPayload
  ) {
    return null;
  }
  return { btSignature, btPayload };
}

function rejectUnparsedWebhook(res, logger, error) {
  logger.warn?.('Rejected Braintree webhook.', safeError(error));
  const invalidSignature = isInvalidSignature(error);
  return sendWebhookProblem(
    res,
    invalidSignature ? 400 : 502,
    invalidSignature ? 'INVALID_WEBHOOK_SIGNATURE' : 'WEBHOOK_PARSE_FAILED',
    invalidSignature
      ? 'The Braintree webhook signature is invalid.'
      : 'The Braintree webhook could not be parsed.'
  );
}

function rejectUnsavedWebhook(res, logger, error) {
  logger.error?.('Could not persist Braintree webhook event.', safeError(error));
  return sendWebhookProblem(
    res,
    500,
    'WEBHOOK_PERSISTENCE_FAILED',
    'The Braintree webhook could not be saved and will be retried.'
  );
}

// The receiver's steps: check the signed form, let the SDK verify and parse it,
// ignore kinds the console does not show, refuse notifications missing their
// identity, then save the event.
function receiveWebhook({ gateway, store, logger, getGatewayMerchantId }) {
  return async (req, res) => {
    const form = signedWebhookForm(req.body);
    if (!form) {
      logger.warn?.('Rejected malformed Braintree webhook form.');
      return sendWebhookProblem(
        res,
        400,
        'INVALID_WEBHOOK_FORM',
        'The signed Braintree webhook fields are required.'
      );
    }

    let notification;
    try {
      notification = await gateway().parseWebhookNotification(form);
    } catch (error) {
      return rejectUnparsedWebhook(res, logger, error);
    }

    const summary = summarizeWebhookNotification(notification);
    if (!summary.kind || !SUPPORTED_WEBHOOK_KINDS.has(summary.kind)) {
      logger.info?.('Ignored unsupported Braintree webhook kind.', {
        kind: summary.kind || 'unknown',
      });
      return res.status(202).send('Ignored');
    }
    if (!summary.entityId || !summary.webhookTimestamp) {
      logger.warn?.('Rejected incomplete parsed Braintree webhook.', {
        kind: summary.kind,
      });
      return sendWebhookProblem(
        res,
        422,
        'INCOMPLETE_WEBHOOK_NOTIFICATION',
        'The parsed Braintree webhook is missing required event metadata.'
      );
    }

    try {
      appendWebhookEvent(
        store,
        summary,
        nonEmptyString(getGatewayMerchantId())
      );
    } catch (error) {
      return rejectUnsavedWebhook(res, logger, error);
    }

    return res.status(200).send('OK');
  };
}

// Body-parser errors occur before the route handler can validate the two
// signed fields. Keep that boundary JSON-only and never let Express render
// an error page containing request diagnostics for the public receiver.
function webhookBodyErrors(logger) {
  return (error, req, res, next) => {
    if (!WEBHOOK_BODY_ERROR_TYPES.has(error?.type)) return next(error);

    const tooLarge = error.type === 'entity.too.large';
    logger.warn?.('Rejected malformed Braintree webhook body.', safeError(error));
    return sendWebhookProblem(
      res,
      tooLarge ? 413 : 400,
      tooLarge ? 'WEBHOOK_BODY_TOO_LARGE' : 'INVALID_WEBHOOK_BODY',
      tooLarge
        ? 'The Braintree webhook body exceeds the allowed size.'
        : 'The Braintree webhook body could not be parsed.'
    );
  };
}

// The activity feed's body: the newest webhook rows merged with any additional
// activity, plus the dispute rows derived from the whole log.
function buildWebhookActivity({ store, getAdditionalActivity, getGatewayMerchantId }) {
  // One read of the log serves both the webhook rows and the dispute rows.
  // Dispute rows also come from Disputes API check results, which are not
  // "webhook" events, so they are derived from the whole log.
  const allEvents = store.list();
  const allWebhookEvents = allEvents.filter((event) => event.type === 'webhook');
  const routingEvents = allWebhookEvents
    .slice(-MAX_ACTIVITY_EVENTS)
    .reverse()
    .map(activityEvent);
  const additionalEvents = getAdditionalActivity().map((event) => redact(event));
  const events = [...routingEvents, ...additionalEvents]
    .sort((left, right) => (Date.parse(right.timestamp) || 0) - (Date.parse(left.timestamp) || 0))
    .slice(0, MAX_ACTIVITY_EVENTS);
  const disputes = disputeActivityRows(allEvents, nonEmptyString(getGatewayMerchantId()));
  return {
    success: true,
    events,
    count: allWebhookEvents.length + additionalEvents.length,
    disputes,
    disputeCount: disputes.length,
  };
}

function webhookActivityFeed({ store, logger, getAdditionalActivity, getGatewayMerchantId }) {
  return (req, res) => {
    try {
      return res.json(buildWebhookActivity({ store, getAdditionalActivity, getGatewayMerchantId }));
    } catch (error) {
      logger.error?.('Could not read Braintree webhook activity.', safeError(error));
      return res.status(500).json({
        success: false,
        events: [],
        count: 0,
        disputes: [],
        disputeCount: 0,
        code: 'WEBHOOK_ACTIVITY_UNAVAILABLE',
        error: {
          code: 'WEBHOOK_ACTIVITY_UNAVAILABLE',
          message: 'Webhook activity is temporarily unavailable.',
        },
      });
    }
  };
}

function createWebhookRouter({
  gatewayClient,
  store = eventStore,
  logger = console,
  includeActivity = true,
  getGatewayMerchantId = () => readMerchantId(),
  getAdditionalActivity = () => [],
} = {}) {
  if (
    !store ||
    typeof store.append !== 'function' ||
    typeof store.appendIfAbsent !== 'function' ||
    typeof store.list !== 'function'
  ) {
    throw new TypeError(
      'Webhook event store must provide append, appendIfAbsent, and list methods'
    );
  }
  if (typeof getGatewayMerchantId !== 'function') {
    throw new TypeError('getGatewayMerchantId must be a function');
  }

  const router = express.Router();
  const parseForm = express.urlencoded({ extended: false, limit: '1mb' });
  const gateway = () => gatewayClient || getGatewayClient();

  router.post(
    '/braintree',
    requireFormMediaType,
    parseForm,
    receiveWebhook({ gateway, store, logger, getGatewayMerchantId })
  );
  router.use(webhookBodyErrors(logger));

  if (includeActivity) {
    router.get(
      '/activity',
      webhookActivityFeed({ store, logger, getAdditionalActivity, getGatewayMerchantId })
    );
  }

  return router;
}

module.exports = { createWebhookRouter };
