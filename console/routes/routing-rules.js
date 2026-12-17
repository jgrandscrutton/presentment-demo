'use strict';

/**
 * Routing rules page (/demo/routes): the router that serves the presenter's routing
 * policy editor. Its routes are listed in createRoutingRulesRouter. The sign-in and
 * session live in routing-rules-session.js, the page views in routing-rules-pages.js,
 * the save and restore actions in routing-rules-changes.js, and the page's copy and
 * view model in presentation/route-mapping.js.
 */

const path = require('node:path');
const express = require('express');

const { DATA_DIRECTORY } = require('../paths');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const { createPolicyWriter } = require('../lib/catalog/policy-writer');
const {
  COOKIE_SECRET_FILE,
  configuredPasscode,
  createSigningKeyProvider,
} = require('./presenter-session');
const { createPresenterSession } = require('./routing-rules-session');
const { createRoutingChanges } = require('./routing-rules-changes');
const { createRoutingRulesPages } = require('./routing-rules-pages');

function securityHeaders(req, res, next) {
  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    // same-origin keeps the Origin of this page's own form posts (no-referrer
    // makes browsers send Origin: null, which the cross-site guard cannot verify
    // without Fetch Metadata). Cross-origin requests still get no referrer.
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  next();
}

function createRoutingRulesRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  policyWriter = createPolicyWriter(),
  environment = process.env,
  presenterPasscode,
  sessionSecret,
  cookieSecretFile = path.join(DATA_DIRECTORY, COOKIE_SECRET_FILE),
  now = () => Date.now(),
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (
    !policyWriter ||
    typeof policyWriter.save !== 'function' ||
    typeof policyWriter.restore !== 'function' ||
    typeof policyWriter.hasBaseline !== 'function'
  ) {
    throw new TypeError('A compatible routing policy writer is required');
  }

  const passcode = configuredPasscode(
    presenterPasscode === undefined
      ? environment.DEMO_PRESENTER_PASSCODE
      : presenterPasscode
  );
  const signingKey = createSigningKeyProvider({
    passcode,
    sessionSecret: configuredPasscode(sessionSecret),
    cookieSecretFile,
    warn: (message) => console.warn(message),
  });
  const service = () => catalogService || getCatalogService();
  const pages = createRoutingRulesPages({ passcode, policyWriter, service });
  const session = createPresenterSession({
    passcode,
    signingKey,
    environment,
    now,
    pages,
  });
  const changes = createRoutingChanges({ policyWriter, service, pages });

  const router = express.Router();
  router.use(securityHeaders);
  router.use(session.attachPresenterState);

  router.get('/', pages.showPage);
  router.post('/login', pages.requireCsrf, session.signIn);
  router.post('/logout', pages.requireAuthentication, pages.requireCsrf, session.signOut);
  router.post('/save', pages.requireAuthentication, pages.requireCsrf, changes.save);
  router.post('/restore', pages.requireAuthentication, pages.requireCsrf, changes.restore);

  return router;
}

module.exports = {
  createRoutingRulesRouter,
};
