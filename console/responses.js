'use strict';

/**
 * How the console answers refusals and failures. Browser page navigations get
 * the branded error page; API clients and other non-browser callers keep the
 * bodies they already receive. Used by app.js and access.js.
 */

// Plain-English copy for branded console error pages (HTML only). The JSON
// API bodies and non-browser text bodies are unchanged.
// Each page gets one action: the link that matches its message. The header
// already offers the storefront and Activity, so the card does not repeat them.
const BACK_TO_ACTIVITY = Object.freeze({ label: 'Back to Activity', href: '/demo/log' });
const CONSOLE_ERROR_COPY = Object.freeze({
  404: Object.freeze({
    heading: 'We could not find that page.',
    message: 'The link may be out of date, or the page may have moved.',
    action: BACK_TO_ACTIVITY,
  }),
  // Raised when the console has no usable merchant accounts: missing Sandbox
  // credentials as well as a failed lookup, so the copy does not blame Braintree.
  503: Object.freeze({
    heading: 'Payments are paused.',
    message: 'The console does not have the merchant accounts it needs, so it cannot run payments yet. The storefront still works.',
    action: Object.freeze({ label: 'Open the readiness check', href: '/demo/preflight' }),
  }),
  500: Object.freeze({
    heading: 'The demo could not complete that request.',
    message: 'Something went wrong on the demo server. Try the step again.',
    action: BACK_TO_ACTIVITY,
  }),
  generic: Object.freeze({
    heading: 'That request could not be completed.',
    message: 'Try the step again.',
    action: BACK_TO_ACTIVITY,
  }),
});

const CATALOG_UNAVAILABLE_MESSAGE =
  'Payments are paused. The console does not have the merchant accounts yet. Check the readiness page, then try again.';

function isApiRequest(req) {
  return req.originalUrl === '/api' || req.originalUrl.startsWith('/api/');
}

function wantsConsolePage(req) {
  return !isApiRequest(req) && req.accepts(['json', 'html']) === 'html';
}

// If the template itself fails, the copy still reaches the reader as plain text.
function renderConsolePage(res, status, view, model) {
  res.status(status).render(view, { layout: false, ...model }, (error, html) => {
    if (error) {
      if (!res.headersSent) res.type('text/plain').send(`${model.heading} ${model.message}`);
      return;
    }
    if (!res.headersSent) res.send(html);
  });
}

function renderConsoleError(res, status, copy = CONSOLE_ERROR_COPY.generic) {
  renderConsolePage(res, status, 'error', {
    title: copy.heading,
    status,
    heading: copy.heading,
    message: copy.message,
    action: copy.action,
  });
}

module.exports = {
  CATALOG_UNAVAILABLE_MESSAGE,
  CONSOLE_ERROR_COPY,
  isApiRequest,
  renderConsoleError,
  renderConsolePage,
  wantsConsolePage,
};
