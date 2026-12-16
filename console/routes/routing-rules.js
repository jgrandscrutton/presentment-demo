'use strict';

/**
 * Routing rules page (/demo/routes): the router that serves the presenter's routing
 * policy editor and its actions. Sign-in lives in presenter-session.js, and the
 * page's copy and view model in presentation/route-mapping.js.
 */

const path = require('node:path');
const express = require('express');

const { DATA_DIRECTORY } = require('../paths');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const {
  PolicyUpdateError,
  createPolicyWriter,
} = require('../lib/catalog/policy-writer');
const { PAYMENT_TYPES } = require('../lib/payments/payment-types');
const {
  buildRouteMappingViewModel,
  NOTICE_COPY,
  problemView,
  safeCatalogState,
} = require('../presentation/route-mapping');
const {
  COOKIE_SECRET_FILE,
  COOKIE_VERSION,
  LOGIN_ATTEMPT_LIMIT,
  LOGIN_LOCK_MS,
  PRE_LOGIN_MAX_AGE_MS,
  SIGNED_IN_MAX_AGE_MS,
  configuredPasscode,
  constantTimeEqual,
  createSigningKeyProvider,
  cookieAttributes,
  cookieValue,
  newCsrfToken,
  openPresenterState,
  sealPresenterState,
  validCsrf,
} = require('./presenter-session');
const { consoleServedBeyondThisComputer } = require('../config/console-access');

const RESTORE_CONFIRMATION = 'restore-starting-policy';

class RouteMappingProblem extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'RouteMappingProblem';
    this.status = status;
    this.code = code;
  }
}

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

function assignmentsFromRequest(state, body = {}) {
  if (state?.status !== 'ok' || !Array.isArray(state.accounts)) {
    throw new RouteMappingProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'The current Sandbox catalog is unavailable. Refresh discovery before saving.'
    );
  }
  const activeAccounts = state.accounts.filter((account) => account.status === 'active');
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))]
    .filter((currency) => /^[A-Z]{3}$/.test(currency || ''))
    .sort();
  if (currencies.length === 0) {
    throw new RouteMappingProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'No active Sandbox accounts are available for routing rules.'
    );
  }

  const assignments = [];
  const selected = new Map();
  for (const currency of currencies) {
    for (const paymentType of PAYMENT_TYPES) {
      const rawValue = body[`route_${currency}_${paymentType}`];
      if (Array.isArray(rawValue)) {
        throw new RouteMappingProblem(
          400,
          'POLICY_ASSIGNMENT_INVALID',
          'Each route must have one selection.'
        );
      }
      const merchantAccountId =
        typeof rawValue === 'string' && rawValue.trim() !== ''
          ? rawValue.trim()
          : null;
      assignments.push({ currency, paymentType, merchantAccountId });
      selected.set(`${currency}:${paymentType}`, merchantAccountId);
    }
  }
  return { assignments, selected };
}

function publicProblem(error) {
  if (error instanceof RouteMappingProblem) return error;
  if (error instanceof PolicyUpdateError) {
    const status = error.code === 'CATALOG_REFRESH_FAILED'
      ? 503
      : error.code === 'POLICY_ROLLBACK_FAILED'
        ? 500
        : error.code === 'CATALOG_CHANGED_DURING_UPDATE'
        ? 409
        : error.code === 'POLICY_ACCOUNT_INVALID'
          ? 409
          : error.code === 'POLICY_BASELINE_NOT_FOUND'
            ? 409
            : 400;
    return new RouteMappingProblem(status, error.code, error.message);
  }
  return new RouteMappingProblem(
    500,
    'ROUTE_MAPPING_FAILED',
    'The routing could not be changed safely. The previous routing remains in place.'
  );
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
  // Router-level throttle state, so clearing cookies cannot reset it.
  const throttle = { failedAttempts: 0, lockedUntil: 0 };
  const router = express.Router();

  router.use(securityHeaders);

  // Secure follows the connection. A request that reaches the console through
  // an HTTPS proxy arrives over plain HTTP on the socket, so X-Forwarded-Proto
  // counts too, but only when the console is opened beyond this computer
  // (otherwise the local-only guard refuses forwarded requests before they get here).
  function cookieSecure(req) {
    if (req.secure === true) return true;
    const forwarded = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return consoleServedBeyondThisComputer(environment) && forwarded === 'https';
  }

  function writeCookie(req, res, { auth, iat, csrf }, maxAgeMs) {
    const at = now();
    const value = sealPresenterState(signingKey(), {
      v: COOKIE_VERSION,
      auth,
      iat,
      exp: at + maxAgeMs,
      csrf,
    });
    res.setHeader('Set-Cookie', cookieAttributes(value, {
      maxAgeSeconds: Math.round(maxAgeMs / 1000),
      secure: cookieSecure(req),
    }));
  }

  // Every request gets a verified presenter state. Signed-in requests renew
  // the cookie, but the sign-in time still caps the session at 8 hours;
  // everything else receives a pre-login cookie that carries only the CSRF
  // token, so the login form is protected too.
  router.use((req, res, next) => {
    const current = passcode
      ? openPresenterState(signingKey(), cookieValue(req.headers.cookie), now())
      : null;
    if (current?.auth === true) {
      req.presenter = { authenticated: true, csrf: current.csrf };
      writeCookie(req, res, { auth: true, iat: current.iat, csrf: current.csrf }, SIGNED_IN_MAX_AGE_MS);
    } else {
      const csrf = current?.csrf ?? newCsrfToken();
      req.presenter = { authenticated: false, csrf };
      writeCookie(req, res, { auth: false, iat: now(), csrf }, PRE_LOGIN_MAX_AGE_MS);
    }
    return next();
  });

  function service() {
    return catalogService || getCatalogService();
  }

  // Signed-out pages show the read-only routing map from the cached catalog
  // state. Reading it never refreshes the catalog or calls Braintree.
  function loginModel(req, additions = {}) {
    return {
      ...buildRouteMappingViewModel(safeCatalogState(service())),
      layout: false,
      title: 'Routing rules',
      loginMode: true,
      passcodeConfigured: Boolean(passcode),
      csrfToken: req.presenter.csrf,
      ...additions,
    };
  }

  async function editorModel(req, additions = {}) {
    const state = safeCatalogState(service());
    let baselineAvailable = false;
    if (typeof state?.gatewayMerchantId === 'string') {
      try {
        baselineAvailable = await policyWriter.hasBaseline({
          merchantId: state.gatewayMerchantId,
        });
      } catch {
        baselineAvailable = false;
      }
    }
    return {
      layout: false,
      loginMode: false,
      csrfToken: req.presenter.csrf,
      notice: NOTICE_COPY[req.query?.notice] || null,
      ...buildRouteMappingViewModel(state, {
        baselineAvailable,
        submittedAssignments: additions.submittedAssignments,
      }),
      ...additions,
    };
  }

  function requireAuthentication(req, res, next) {
    if (req.presenter?.authenticated === true) return next();
    return res.status(401).render('routing-rules', loginModel(req, {
      authenticationRequired: true,
    }));
  }

  function requireCsrf(req, res, next) {
    if (validCsrf(req.presenter?.csrf, req.body?._csrf)) return next();
    return res.status(403).render('routing-rules', {
      ...(req.presenter?.authenticated === true
        ? {
            layout: false,
            loginMode: false,
            title: 'Routing rules',
            catalogAvailable: false,
            hasRoutes: false,
          }
        : loginModel(req)),
      problem: problemView('FORM_EXPIRED'),
    });
  }

  router.get('/', async (req, res, next) => {
    try {
      if (req.presenter?.authenticated !== true) {
        return res.status(200).render('routing-rules', loginModel(req));
      }
      return res.render('routing-rules', await editorModel(req));
    } catch (error) {
      return next(error);
    }
  });

  router.post('/login', requireCsrf, async (req, res, next) => {
    try {
      if (!passcode) {
        return res.status(503).render('routing-rules', loginModel(req, {
          problem: problemView('PASSCODE_NOT_CONFIGURED'),
        }));
      }
      if (throttle.lockedUntil > now()) {
        return res.status(429).render('routing-rules', loginModel(req, {
          problem: problemView('LOGIN_TEMPORARILY_LOCKED'),
        }));
      }

      const submitted = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (!constantTimeEqual(passcode, submitted)) {
        throttle.failedAttempts += 1;
        if (throttle.failedAttempts >= LOGIN_ATTEMPT_LIMIT) {
          throttle.lockedUntil = now() + LOGIN_LOCK_MS;
          throttle.failedAttempts = 0;
        }
        return res.status(401).render('routing-rules', loginModel(req, {
          problem: problemView('LOGIN_FAILED'),
        }));
      }

      throttle.failedAttempts = 0;
      throttle.lockedUntil = 0;
      const csrf = newCsrfToken();
      writeCookie(req, res, { auth: true, iat: now(), csrf }, SIGNED_IN_MAX_AGE_MS);
      req.presenter = { authenticated: true, csrf };
      return res.redirect(303, '/demo/routes');
    } catch (error) {
      return next(error);
    }
  });

  router.post('/logout', requireAuthentication, requireCsrf, (req, res) => {
    res.setHeader('Set-Cookie', cookieAttributes('', {
      maxAgeSeconds: 0,
      secure: cookieSecure(req),
    }));
    return res.redirect(303, '/demo/routes');
  });

  router.post('/save', requireAuthentication, requireCsrf, async (req, res, next) => {
    const currentService = service();
    const state = safeCatalogState(currentService);
    let submittedAssignments = null;
    try {
      const submitted = assignmentsFromRequest(state, req.body);
      submittedAssignments = submitted.selected;
      await policyWriter.save({
        merchantId: state.gatewayMerchantId,
        accounts: state.accounts,
        assignments: submitted.assignments,
        refresh: () => currentService.refresh(),
      });
      return res.redirect(303, '/demo/routes?notice=saved');
    } catch (error) {
      const problem = publicProblem(error);
      try {
        return res.status(problem.status).render(
          'routing-rules',
          await editorModel(req, {
            submittedAssignments,
            problem: problemView(problem.code),
          })
        );
      } catch (renderError) {
        return next(renderError);
      }
    }
  });

  router.post('/restore', requireAuthentication, requireCsrf, async (req, res, next) => {
    const currentService = service();
    const state = safeCatalogState(currentService);
    try {
      if (req.body?.confirmRestore !== RESTORE_CONFIRMATION) {
        throw new RouteMappingProblem(
          400,
          'RESTORE_CONFIRMATION_REQUIRED',
          'Confirm that you want to restore starting routing.'
        );
      }
      if (state?.status !== 'ok' || typeof state.gatewayMerchantId !== 'string') {
        throw new RouteMappingProblem(
          503,
          'CATALOG_UNAVAILABLE',
          'The current Sandbox catalog is unavailable. Refresh discovery before restoring.'
        );
      }
      await policyWriter.restore({
        merchantId: state.gatewayMerchantId,
        refresh: () => currentService.refresh(),
      });
      return res.redirect(303, '/demo/routes?notice=restored');
    } catch (error) {
      const problem = publicProblem(error);
      try {
        return res.status(problem.status).render(
          'routing-rules',
          await editorModel(req, {
            problem: problemView(problem.code),
          })
        );
      } catch (renderError) {
        return next(renderError);
      }
    }
  });

  return router;
}

module.exports = {
  RESTORE_CONFIRMATION,
  assignmentsFromRequest,
  buildRouteMappingViewModel,
  createRoutingRulesRouter,
};
