'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const { DATA_DIRECTORY } = require('../paths');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const {
  PolicyUpdateError,
  createPolicyWriter,
} = require('../lib/catalog/policy-writer');
const { PAYMENT_TYPES } = require('../lib/payments/payment-types');
const PAYMENT_TYPE_LABELS = Object.freeze({
  one_time: 'One-time payments',
  recurring: 'Recurring billing',
});
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_LOCK_MS = 60_000;
const COOKIE_NAME = 'merchant-demo.presenter';
const COOKIE_PATH = '/demo/routes';
const COOKIE_LABEL = 'merchant-demo-route-editor-session-v1';
const COOKIE_VERSION = 1;
const COOKIE_SECRET_FILE = 'presenter-cookie.secret';
const SIGNED_IN_MAX_AGE_MS = 8 * 60 * 60_000;
const PRE_LOGIN_MAX_AGE_MS = 30 * 60_000;
const MAX_COOKIE_LENGTH = 2048;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const RESTORE_CONFIRMATION = 'restore-starting-policy';
const NOTICE_COPY = Object.freeze({
  saved: {
    kind: 'success',
    title: 'Routing saved',
    message: 'The new routing is in place for this demo.',
  },
  restored: {
    kind: 'success',
    title: 'Starting routing restored',
    message: 'The starting set-up is back in place.',
  },
});
const PROBLEM_COPY = Object.freeze({
  PASSCODE_NOT_CONFIGURED: {
    headline: 'Routing rules are switched off',
    message: 'Routing rules are not switched on for this demo host yet.',
  },
  LOGIN_FAILED: {
    headline: 'Passcode not accepted',
    message: 'That presenter passcode was not accepted.',
  },
  LOGIN_TEMPORARILY_LOCKED: {
    headline: 'Too many attempts',
    message: 'Wait one minute, then reload and try again.',
  },
  FORM_EXPIRED: {
    headline: 'This form has expired',
    message: 'Reload the page and try again.',
  },
  POLICY_ASSIGNMENT_INVALID: {
    headline: 'Check your route choices',
    message: 'Each route needs exactly one choice.',
  },
  CATALOG_UNAVAILABLE: {
    headline: 'Merchant accounts are not available',
    message: 'Merchant account details are not available right now. Check the readiness page, then try again.',
  },
  CATALOG_REFRESH_FAILED: {
    headline: 'Merchant accounts could not be refreshed',
    message: 'Nothing was changed. Check the readiness page, then try again.',
  },
  CATALOG_CHANGED_DURING_UPDATE: {
    headline: 'Merchant accounts changed while you were editing',
    message: 'Reload the page and check the routes before saving again.',
  },
  POLICY_ACCOUNT_INVALID: {
    headline: 'One of the chosen accounts is no longer eligible',
    message: 'Reload the page and choose again.',
  },
  POLICY_BASELINE_NOT_FOUND: {
    headline: 'The starting routing could not be found',
    message: 'Nothing was restored.',
  },
  POLICY_ROLLBACK_FAILED: {
    headline: 'The routing could not be put back',
    message: 'Check the readiness page before presenting.',
  },
  RESTORE_CONFIRMATION_REQUIRED: {
    headline: 'Confirm the restore first',
    message: 'Tick the box to confirm the restore.',
  },
  ROUTE_MAPPING_FAILED: {
    headline: 'The routing change did not go through',
    message: 'The routing could not be changed safely. The previous routing remains in place.',
  },
});
const DEFAULT_PROBLEM_COPY = Object.freeze({
  headline: 'The routing change did not go through',
  message: 'The previous routing remains in place.',
});

class RouteMappingProblem extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'RouteMappingProblem';
    this.status = status;
    this.code = code;
  }
}

function configuredPasscode(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function constantTimeEqual(left, right) {
  const leftDigest = crypto.createHash('sha256').update(String(left)).digest();
  const rightDigest = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(leftDigest, rightDigest);
}

function newCsrfToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function validCsrf(expected, submitted) {
  return (
    typeof expected === 'string' &&
    typeof submitted === 'string' &&
    constantTimeEqual(expected, submitted)
  );
}

// Business copy is fixed here. The raw error text (which may name internal
// terms) only ever reaches the technical-view detail.
function problemView(code, technicalDetail = null) {
  const copy = PROBLEM_COPY[code] || DEFAULT_PROBLEM_COPY;
  return {
    code,
    headline: copy.headline,
    message: copy.message,
    technicalDetail,
  };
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

// Signing key: HMAC-SHA256 keyed with the passcode and a random per-install
// secret (see loadOrCreateCookieSecret), over a fixed label. The passcode alone
// is never the key, so a pre-login cookie cannot be checked against passcode
// guesses offline. Changing the passcode invalidates every session. The optional
// sessionSecret override is for tests.
function deriveSigningKey(passcode, override) {
  const keyMaterial = override ? `${passcode ?? ''}\n${override}` : (passcode ?? '');
  return crypto.createHmac('sha256', keyMaterial).update(COOKIE_LABEL).digest();
}

// A random per-install secret kept in the console's data folder: created with
// mode 0600 on first use, the same on every restart, and never sent to a browser.
function loadOrCreateCookieSecret(file) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const stored = fs.readFileSync(file, 'utf8').trim();
      if (!/^[A-Za-z0-9_-]{43,}$/.test(stored)) {
        throw new Error('The presenter cookie secret file is malformed.');
      }
      return Buffer.from(stored, 'base64url');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const secret = crypto.randomBytes(32);
    try {
      fs.writeFileSync(file, `${secret.toString('base64url')}\n`, { mode: 0o600, flag: 'wx' });
      return secret;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('The presenter cookie secret could not be created.');
}

// Built on first use, so requiring this module never touches the disk. Without a
// passcode nobody can sign in, so a per-process random secret is enough. If the
// file cannot be read or written, the console keeps working with a per-process
// secret (sessions then end on restart) and says so once.
function createSigningKeyProvider({ passcode, sessionSecret, cookieSecretFile, warn }) {
  let key = null;
  return function signingKey() {
    if (key) return key;
    if (sessionSecret) {
      key = deriveSigningKey(passcode, sessionSecret);
    } else if (!passcode) {
      key = deriveSigningKey(passcode, crypto.randomBytes(32).toString('base64url'));
    } else {
      try {
        key = deriveSigningKey(passcode, loadOrCreateCookieSecret(cookieSecretFile).toString('base64url'));
      } catch (error) {
        warn(`Presenter sessions will not survive a restart: ${error.message}`);
        key = deriveSigningKey(passcode, crypto.randomBytes(32).toString('base64url'));
      }
    }
    return key;
  };
}

function signPayload(signingKey, encoded) {
  return crypto.createHmac('sha256', signingKey).update(encoded).digest();
}

function sealPresenterState(signingKey, payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${signPayload(signingKey, encoded).toString('base64url')}`;
}

// Returns the verified payload, or null for anything missing, malformed,
// forged, expired or of the wrong version. It never throws.
function openPresenterState(signingKey, raw, at) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_COOKIE_LENGTH) {
    return null;
  }
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!BASE64URL_PATTERN.test(encoded) || !BASE64URL_PATTERN.test(signature)) return null;

  const expected = signPayload(signingKey, encoded);
  const received = Buffer.from(signature, 'base64url');
  // Reject non-canonical encodings so each signature has exactly one spelling.
  if (received.toString('base64url') !== signature) return null;
  if (expected.length !== received.length) return null;
  if (!crypto.timingSafeEqual(expected, received)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.v !== COOKIE_VERSION || typeof payload.auth !== 'boolean') return null;
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
  if (payload.exp <= at) return null;
  // Signed-in sessions renew on use, so the sign-in time bounds them absolutely.
  if (payload.auth === true && at - payload.iat > SIGNED_IN_MAX_AGE_MS) return null;
  if (
    typeof payload.csrf !== 'string' ||
    payload.csrf.length < 32 ||
    !BASE64URL_PATTERN.test(payload.csrf)
  ) {
    return null;
  }
  return {
    v: COOKIE_VERSION,
    auth: payload.auth,
    iat: payload.iat,
    exp: payload.exp,
    csrf: payload.csrf,
  };
}

function cookieValue(header) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index !== -1 && part.slice(0, index).trim() === COOKIE_NAME) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

function remoteAccessAllowed(environment = process.env) {
  return String(environment.ROUTING_DEMO_ALLOW_REMOTE || '').trim().toLowerCase() === 'true';
}

function cookieAttributes(value, { maxAgeSeconds, secure }) {
  const attributes = [
    `${COOKIE_NAME}=${value}`,
    `Max-Age=${maxAgeSeconds}`,
    `Path=${COOKIE_PATH}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

function safeCatalogState(service) {
  try {
    const state = service.getState();
    return state && typeof state === 'object' && !Array.isArray(state)
      ? state
      : null;
  } catch {
    return null;
  }
}

function paymentMethodLabel(account) {
  const paymentMethods = Array.isArray(account.paymentMethods)
    ? account.paymentMethods.filter((paymentMethod) =>
        ['card', 'paypal'].includes(paymentMethod)
      )
    : [];
  return paymentMethods.length > 0
    ? paymentMethods
        .map((paymentMethod) => (paymentMethod === 'paypal' ? 'PayPal' : 'Card'))
        .join(' · ')
    : 'None';
}

function displayTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not yet checked';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/London',
  }).format(date);
}

function policyStatusLabel(status) {
  if (status === 'applied') return 'Your routing rules are in use';
  if (typeof status !== 'string' || ['not_loaded', 'none'].includes(status)) return 'Automatic routing only';
  return 'Routing rules need review';
}

function selectedAccountId(accounts, currency, paymentType) {
  return accounts.find(
    (account) =>
      account.status === 'active' &&
      account.currency === currency &&
      Array.isArray(account.paymentTypes) &&
      account.paymentTypes.includes(paymentType)
  )?.merchantAccountId || null;
}

function buildRouteMappingViewModel(
  state,
  { baselineAvailable = false, submittedAssignments = null } = {}
) {
  const catalogAvailable = state?.status === 'ok' && Array.isArray(state.accounts);
  const accounts = catalogAvailable ? state.accounts : [];
  const activeAccounts = accounts.filter((account) => account?.status === 'active');
  const labelById = new Map(accounts.map((account) => [account.merchantAccountId, account.label]));
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))]
    .filter((currency) => /^[A-Z]{3}$/.test(currency || ''))
    .sort();
  const routeGroups = currencies.map((currency) => {
    const eligible = activeAccounts
      .filter((account) => account.currency === currency)
      .sort((left, right) =>
        left.merchantAccountId.localeCompare(right.merchantAccountId)
      );
    return {
      currency,
      routes: PAYMENT_TYPES.map((paymentType) => {
        const routeKey = `${currency}:${paymentType}`;
        const current = selectedAccountId(accounts, currency, paymentType);
        const selected = submittedAssignments?.has(routeKey)
          ? submittedAssignments.get(routeKey)
          : current;
        return {
          paymentType,
          paymentTypeLabel: PAYMENT_TYPE_LABELS[paymentType],
          fieldName: `route_${currency}_${paymentType}`,
          currentAccountId: current,
          currentAccountLabel: current ? labelById.get(current) || current : null,
          isUnassigned: !selected,
          options: eligible.map((account) => ({
            merchantAccountId: account.merchantAccountId,
            label: account.label,
            isDefault: account.isDefault === true,
            selected: selected === account.merchantAccountId,
          })),
        };
      }),
    };
  });

  return {
    title: 'Presenter routing rules',
    catalogAvailable,
    catalogStatusLabel: catalogAvailable
      ? 'Merchant accounts ready'
      : 'Merchant accounts unavailable',
    gatewayMerchantId:
      typeof state?.gatewayMerchantId === 'string'
        ? state.gatewayMerchantId
        : 'Not configured',
    lastChecked:
      typeof state?.discoveredAt === 'string'
        ? `Checked ${displayTimestamp(state.discoveredAt)}`
        : 'Not yet checked',
    policyStatus: typeof state?.policyStatus === 'string' ? state.policyStatus : 'not_loaded',
    policyStatusLabel: policyStatusLabel(state?.policyStatus),
    routeGroups,
    hasRoutes: routeGroups.length > 0,
    accounts: accounts.map((account) => ({
      merchantAccountId: account.merchantAccountId,
      label: account.label,
      currency: account.currency,
      status: account.status === 'active' ? 'Active' : 'Not active',
      isDefault: account.isDefault === true,
      paymentMethodLabel: paymentMethodLabel(account),
      threeDSecureLabel:
        account.threeDSecurePolicy === 'required' ? 'Required' : 'Optional',
      roleLabel:
        Array.isArray(account.paymentTypes) && account.paymentTypes.length > 0
          ? account.paymentTypes.map((type) => PAYMENT_TYPE_LABELS[type]).join(' · ')
          : 'Available · not assigned',
    })),
    baselineAvailable,
  };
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

function createDemoRoutesRouter({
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
  // counts too, but only with ROUTING_DEMO_ALLOW_REMOTE on (otherwise the
  // local-only guard refuses forwarded requests before they get here).
  function cookieSecure(req) {
    if (req.secure === true) return true;
    const forwarded = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return remoteAccessAllowed(environment) && forwarded === 'https';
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

  function loginModel(req, additions = {}) {
    return {
      layout: false,
      title: 'Presenter routing rules',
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
    return res.status(401).render('demo-routes', loginModel(req, {
      authenticationRequired: true,
    }));
  }

  function requireCsrf(req, res, next) {
    if (validCsrf(req.presenter?.csrf, req.body?._csrf)) return next();
    return res.status(403).render('demo-routes', {
      ...(req.presenter?.authenticated === true
        ? {
            layout: false,
            loginMode: false,
            title: 'Presenter routing rules',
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
        return res.status(passcode ? 200 : 503).render(
          'demo-routes',
          loginModel(req)
        );
      }
      return res.render('demo-routes', await editorModel(req));
    } catch (error) {
      return next(error);
    }
  });

  router.post('/login', requireCsrf, async (req, res, next) => {
    try {
      if (!passcode) {
        return res.status(503).render('demo-routes', loginModel(req, {
          problem: problemView(
            'PASSCODE_NOT_CONFIGURED',
            'Set DEMO_PRESENTER_PASSCODE in the local environment, then restart the demo. No default passcode exists.'
          ),
        }));
      }
      if (throttle.lockedUntil > now()) {
        return res.status(429).render('demo-routes', loginModel(req, {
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
        return res.status(401).render('demo-routes', loginModel(req, {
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
          'demo-routes',
          await editorModel(req, {
            submittedAssignments,
            problem: problemView(problem.code, problem.message),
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
          'demo-routes',
          await editorModel(req, {
            problem: problemView(problem.code, problem.message),
          })
        );
      } catch (renderError) {
        return next(renderError);
      }
    }
  });

  return router;
}

const router = createDemoRoutesRouter();
router.assignmentsFromRequest = assignmentsFromRequest;
router.buildRouteMappingViewModel = buildRouteMappingViewModel;
router.createDemoRoutesRouter = createDemoRoutesRouter;

module.exports = router;
module.exports.RESTORE_CONFIRMATION = RESTORE_CONFIRMATION;
module.exports.RouteMappingProblem = RouteMappingProblem;
module.exports.assignmentsFromRequest = assignmentsFromRequest;
module.exports.buildRouteMappingViewModel = buildRouteMappingViewModel;
module.exports.createDemoRoutesRouter = createDemoRoutesRouter;
