'use strict';

/**
 * Merchant console (multi-account routing demo) as a self-contained module.
 * This file is the entry point the host and its tests require; the code lives in:
 *   app.js        the Express sub-app, health check and error pages
 *   pages.js      the page registry: the pages the header and the storefront menu list
 *   access.js     who may use the console, and the guards that enforce it
 *   responses.js  branded error pages and API error bodies
 *   host.js       where the console listens and the start-up banner
 *   startup.js    legacy-state migration and merchant-account discovery
 *
 * Host contract (see console/README.md):
 *   - mount `createConsoleApp()` with `app.use()` before the host's body
 *     parsers, session middleware and `/api` router, so console requests are
 *     parsed, answered and error-handled entirely inside the console;
 *   - load the environment before requiring this module;
 *   - call `startConsole()` once at start-up (it never throws) and bind to
 *     `getServerHost()` (loopback unless HOST is set; every interface on Render).
 *
 * The console's presenter controls have no user accounts, so by default console
 * pages and APIs answer only requests made on this computer (see
 * requireLocalConsole). ROUTING_DEMO_PUBLIC_CONSOLE, on by default on Render,
 * opens them to anyone who can reach the site (see config/console-access.js).
 */

const { publicConsole } = require('./config/console-access');
const { buildHealthStatus, createConsoleApp } = require('./app');
const { CONSOLE_NAV } = require('./pages');
const { isLocalRequest, requireLocalConsole } = require('./access');
const { convertGbpAmount, getDemoRate } = require('./lib/money/demo-fx');
const { describeConsoleAccess, getServerHost, isLoopbackHost } = require('./host');
const {
  configureRuntimeCatalog,
  migrateLegacyState,
  startConsole,
} = require('./startup');

module.exports = {
  CONSOLE_NAV,
  buildHealthStatus,
  configureRuntimeCatalog,
  convertGbpAmount,
  createConsoleApp,
  describeConsoleAccess,
  getDemoRate,
  getServerHost,
  isLoopbackHost,
  isLocalRequest,
  migrateLegacyState,
  publicConsole,
  requireLocalConsole,
  startConsole,
};
