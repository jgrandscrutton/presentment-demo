#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const express = require('express');

const { createRoutingDemoApp } = require('..');
const { createDemoApiRouter } = require('../routes/demo-api');
const { createDemoLogRouter } = require('../routes/demo-log');
const { createDemoPreflightRouter } = require('../routes/demo-preflight');
const { createDemoRoutesRouter } = require('../routes/demo-routes');
const { createDemoRouter } = require('../routes/demo');
const { createDemoReportsRouter } = require('../routes/demo-reports');
const { createDemoDisputesRouter } = require('../routes/demo-disputes');
const { createWebhookOperations } = require('../lib/braintree/webhooks');
const braintree = require('braintree');

const PASSCODE = 'smoke-test-presenter';

function account(id, currency, paymentTypes, options = {}) {
  const assigned = paymentTypes.length > 0;
  return {
    key: id,
    merchantAccountId: id,
    label: options.label || `${currency} ${id}`,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: ['card'],
    threeDSecurePolicy: options.threeDSecurePolicy || 'optional',
    paymentTypeSources: Object.fromEntries(paymentTypes.map((type) => [type, 'policy'])),
    routingReasons: Object.fromEntries(
      paymentTypes.map((type) => [type, `Browser smoke policy: ${currency} ${type}`])
    ),
    environment: 'sandbox',
    status: 'active',
    isDefault: options.isDefault === true,
    roleSource: assigned ? 'policy' : null,
    assignmentState: assigned ? 'assigned' : 'available_not_assigned',
    purpose: assigned
      ? 'Assigned by the browser smoke fixture.'
      : 'Available, not assigned.',
  };
}

function createFixtureCatalog() {
  const state = {
    status: 'ok',
    gatewayMerchantId: 'browser-smoke-gateway',
    discoveredAt: '2026-11-17T12:00:00.000Z',
    error: null,
    warnings: [],
    policyStatus: 'applied',
    accounts: [
      account('cad-default', 'CAD', ['one_time', 'recurring'], {
        label: 'Canada Store – CAD',
        isDefault: true,
      }),
      account('jpy-sales', 'JPY', ['one_time'], { label: 'Japan Store – Purchases' }),
      account('jpy-billing', 'JPY', ['recurring'], { label: 'Japan Store – Billing' }),
    ],
    planDiscovery: {
      status: 'ok',
      discoveredAt: '2026-11-17T12:00:00.000Z',
      error: null,
    },
    plans: [
      {
        id: 'smoke-jpy-monthly',
        name: 'Japan monthly plan',
        description: 'Deterministic browser fixture',
        currency: 'JPY',
        price: '1000',
        billingFrequency: 1,
      },
    ],
  };
  let refreshCount = 0;

  function copyState() {
    return structuredClone(state);
  }

  function applyAssignments(assignments) {
    for (const current of state.accounts) {
      const roles = assignments
        .filter((item) => item.merchantAccountId === current.merchantAccountId)
        .map((item) => item.paymentType);
      current.paymentTypes = roles;
      current.paymentTypeSources = Object.fromEntries(
        roles.map((role) => [role, 'policy'])
      );
      current.routingReasons = Object.fromEntries(
        roles.map((role) => [role, `Presenter mapping: ${current.currency} ${role}`])
      );
      current.roleSource = roles.length > 0 ? 'policy' : null;
      current.assignmentState = roles.length > 0 ? 'assigned' : 'available_not_assigned';
      current.purpose = roles.length > 0
        ? 'Assigned by the presenter mapping.'
        : 'Available, not assigned.';
    }
    state.discoveredAt = new Date().toISOString();
  }

  return {
    applyAssignments,
    get refreshCount() {
      return refreshCount;
    },
    getState: copyState,
    getPublicMerchantAccounts() {
      return copyState().accounts;
    },
    getMerchantAccounts() {
      return copyState().accounts;
    },
    async refresh() {
      refreshCount += 1;
      return copyState();
    },
  };
}

function createMemoryEventStore() {
  let events = [];
  function appendEvent(event) {
    const stored = {
      ...structuredClone(event),
      gatewayMerchantId: 'browser-smoke-gateway',
      id: `browser-event-${events.length + 1}`,
      timestamp: new Date().toISOString(),
    };
    events.push(stored);
    return structuredClone(stored);
  }
  return {
    append(event) {
      return appendEvent(event);
    },
    appendIfAbsent(event, isDuplicate) {
      if (events.some((existing) => isDuplicate(existing))) return null;
      return appendEvent(event);
    },
    list() {
      return structuredClone(events);
    },
    get(id) {
      const found = events.find((event) => event.id === id);
      return found ? structuredClone(found) : undefined;
    },
    clear() {
      const removed = events.length;
      events = [];
      return removed;
    },
  };
}

// Local-only dispute gateway. The SDK gateway uses made-up keys, so it can sign
// and parse sample notifications without any network call. Dispute search is a
// stub that finds nothing.
function createFixtureDisputeGateway() {
  const sdk = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'browser-smoke-gateway',
    publicKey: 'browser-smoke-public',
    privateKey: 'browser-smoke-private',
  });
  return {
    ...createWebhookOperations({ gateway: sdk }),
    async searchDisputes() {
      return [];
    },
  };
}

// Read-only reporting fixture: one settled payment per active account and one
// settlement line per account, in the same shape Braintree returns. It never
// touches Braintree.
function createFixtureReporting(catalog) {
  const accounts = catalog.getState().accounts.filter((account) => account.status === 'active');
  return {
    async searchTransactions({ merchantAccountIds, createdBefore, maxResults }) {
      const transactions = accounts
        .filter((account) => merchantAccountIds.includes(account.merchantAccountId))
        .map((account, index) => ({
          id: `fixture-${account.merchantAccountId}-${index + 1}`,
          status: 'settled',
          amount: '25.00',
          currency: account.currency,
          merchantAccountId: account.merchantAccountId,
          createdAt: new Date(createdBefore.getTime() - (index + 1) * 60_000).toISOString(),
          orderId: `fixture-order-${index + 1}`,
          paymentInstrumentType: 'credit_card',
        }));
      return { transactions: transactions.slice(0, maxResults), truncated: false };
    },
    async settlementBatchSummary({ settlementDate }) {
      return {
        success: true,
        settlementDate,
        records: accounts.map((account) => ({
          merchantAccountId: account.merchantAccountId,
          cardType: 'Visa',
          kind: 'capture',
          count: 1,
          amountSettled: '25.00',
        })),
      };
    },
  };
}

function createFixturePolicyWriter(catalog) {
  let baseline = null;
  return {
    async hasBaseline() {
      return baseline !== null;
    },
    async save({ assignments, refresh }) {
      if (!baseline) baseline = catalog.getState().accounts;
      catalog.applyAssignments(assignments);
      await refresh();
    },
    async restore({ refresh }) {
      if (!baseline) throw new Error('No browser fixture baseline');
      const assignments = [];
      for (const current of baseline) {
        for (const paymentType of current.paymentTypes) {
          assignments.push({
            currency: current.currency,
            paymentType,
            merchantAccountId: current.merchantAccountId,
          });
        }
      }
      catalog.applyAssignments(assignments);
      await refresh();
    },
  };
}

function fixtureApplication() {
  const catalog = createFixtureCatalog();
  const store = createMemoryEventStore();
  const policyWriter = createFixturePolicyWriter(catalog);
  const forbiddenMutationCalls = [];
  function denyMutationRouter(name) {
    const router = express.Router();
    router.use((req, res) => {
      forbiddenMutationCalls.push({ name, method: req.method, path: req.path });
      res.status(503).json({
        success: false,
        error: { code: 'BROWSER_FIXTURE_MUTATION_BLOCKED' },
      });
    });
    return router;
  }
  const getCatalogService = () => catalog;
  const routers = {
    demo: createDemoRouter({ getCatalogService }),
    demoApi: createDemoApiRouter({
      catalogService: catalog,
      gatewayClient: {},
      store,
      merchantId: 'browser-smoke-gateway',
      logger: { error() {} },
    }),
    demoLog: createDemoLogRouter({ catalogService: catalog, store }),
    demoDisputes: createDemoDisputesRouter({
      gatewayClient: createFixtureDisputeGateway(),
      catalogService: catalog,
      store,
      logger: { error() {} },
    }),
    demoReports: createDemoReportsRouter({
      catalogService: catalog,
      reporting: createFixtureReporting(catalog),
      logger: { error() {} },
    }),
    demoPreflight: createDemoPreflightRouter({
      catalogService: catalog,
      store,
      environment: {},
    }),
    demoRoutes: createDemoRoutesRouter({
      catalogService: catalog,
      policyWriter,
      presenterPasscode: PASSCODE,
      sessionSecret: crypto.randomBytes(32).toString('hex'),
    }),
    demoOperations: denyMutationRouter('transaction-operation'),
    demoRecurringApi: denyMutationRouter('recurring-operation'),
  };
  return {
    app: express().use(createRoutingDemoApp({ catalogService: catalog, routers, store })),
    catalog,
    forbiddenMutationCalls,
    store,
  };
}

async function listen(app) {
  const server = await new Promise((resolve, reject) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
    candidate.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('The browser smoke fixture could not bind a loopback port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    ),
  };
}

async function firstExecutable(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // Try the next well-known Chrome/Chromium location.
    }
  }
  throw new Error(
    'Chrome or Chromium was not found. Set CHROME_PATH to run the browser smoke.'
  );
}

async function waitForFile(filePath, child, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Chrome exited before DevTools started (code ${child.exitCode}).`);
    }
    try {
      return await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for the Chrome DevTools endpoint.');
}

async function startChrome() {
  const executable = await firstExecutable([
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]);
  const profileDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'routing-demo-smoke-')
  );
  const args = [
    '--headless=new',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--metrics-recording-only',
    '--no-default-browser-check',
    '--no-first-run',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDirectory}`,
    'about:blank',
  ];
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    args.unshift('--no-sandbox');
  }
  let child;
  try {
    child = spawn(executable, args, { stdio: 'ignore' });
    const startupError = new Promise((resolve, reject) => {
      child.once('error', reject);
    });
    const endpointFile = path.join(profileDirectory, 'DevToolsActivePort');
    const endpointContents = await Promise.race([
      waitForFile(endpointFile, child),
      startupError,
    ]);
    const endpoint = endpointContents.trim().split(/\r?\n/);
    if (!/^\d+$/.test(endpoint[0] || '') || !endpoint[1]) {
      throw new Error('Chrome returned an invalid DevTools endpoint.');
    }
    return {
      child,
      profileDirectory,
      webSocketUrl: `ws://127.0.0.1:${endpoint[0]}${endpoint[1]}`,
    };
  } catch (error) {
    if (child) await stopChild(child);
    await removeTemporaryProfile(profileDirectory);
    throw error;
  }
}

async function stopChild(child, timeoutMs = 5_000) {
  if (!child.pid || child.exitCode !== null) return;
  let onExit;
  const cleanupListeners = () => {
    child.off('exit', onExit);
    child.off('close', onExit);
  };
  const exited = new Promise((resolve) => {
    onExit = () => {
      cleanupListeners();
      resolve();
    };
    child.once('exit', onExit);
    child.once('close', onExit);
  });
  if (!child.kill('SIGTERM')) {
    cleanupListeners();
    return;
  }
  let timeoutId;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(true), timeoutMs);
    timeoutId.unref?.();
  });
  const timedOut = await Promise.race([exited.then(() => false), timeout]);
  clearTimeout(timeoutId);
  if (!timedOut || child.exitCode !== null) {
    cleanupListeners();
    return;
  }
  if (!child.kill('SIGKILL')) {
    cleanupListeners();
    return;
  }
  let killTimeoutId;
  const killTimeout = new Promise((resolve) => {
    killTimeoutId = setTimeout(resolve, timeoutMs);
    killTimeoutId.unref?.();
  });
  await Promise.race([exited, killTimeout]);
  clearTimeout(killTimeoutId);
  cleanupListeners();
}

async function removeTemporaryProfile(directory) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await fs.rm(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!['EBUSY', 'ENOTEMPTY', 'EPERM'].includes(error.code) || attempt === 4) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

class DevToolsClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => this.receive(event.data));
    socket.addEventListener('close', () => {
      for (const { reject, timeoutId } of this.pending.values()) {
        clearTimeout(timeoutId);
        reject(new Error('Chrome DevTools connection closed.'));
      }
      this.pending.clear();
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    let timeoutId;
    await new Promise((resolve, reject) => {
      timeoutId = setTimeout(() => {
        socket.close();
        reject(new Error('Timed out connecting to Chrome DevTools.'));
      }, 10_000);
      timeoutId.unref?.();
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    }).finally(() => clearTimeout(timeoutId));
    return new DevToolsClient(socket);
  }

  receive(raw) {
    const message = JSON.parse(String(raw));
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeoutId);
      if (message.error) {
        pending.reject(new Error(message.error.message));
      } else {
        pending.resolve(message.result || {});
      }
      return;
    }
    for (const listener of this.listeners.get(message.method) || []) {
      listener(message.params || {}, message.sessionId);
    }
  }

  on(method, listener) {
    const current = this.listeners.get(method) || [];
    current.push(listener);
    this.listeners.set(method, current);
  }

  send(method, params = {}, sessionId, timeoutMs = 10_000) {
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for Chrome DevTools method ${method}.`));
      }, timeoutMs);
      timeoutId.unref?.();
      this.pending.set(id, { resolve, reject, timeoutId });
      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timeoutId);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close() {
    this.socket.close();
  }
}

async function createPage(client) {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await client.send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await client.send('Page.enable', {}, sessionId);
  await client.send('Runtime.enable', {}, sessionId);
  await client.send('Network.enable', {}, sessionId);
  await client.send('Network.setBlockedURLs', {
    urls: ['https://js.braintreegateway.com/*'],
  }, sessionId);
  return sessionId;
}

async function setViewport(client, sessionId, width, height) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: width,
    screenHeight: height,
  }, sessionId);
  await evaluate(
    client,
    sessionId,
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
  );
}

async function evaluate(client, sessionId, expression) {
  const response = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  }, sessionId);
  if (response.exceptionDetails) {
    const message = response.exceptionDetails.exception?.description ||
      response.exceptionDetails.text ||
      'Browser evaluation failed.';
    throw new Error(message);
  }
  return response.result?.value;
}

async function waitFor(client, sessionId, expression, description, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(client, sessionId, expression)) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`
  );
}

async function navigate(client, sessionId, url) {
  await client.send('Page.navigate', { url }, sessionId);
  await waitFor(
    client,
    sessionId,
    'document.readyState === "complete"',
    `page load at ${url}`
  );
}

async function submit(client, sessionId, expression) {
  try {
    await evaluate(client, sessionId, expression);
  } catch (error) {
    if (!/context|navigat|target/i.test(error.message)) throw error;
  }
}

async function auditRoutingDemoLayout(client, sessionId, screenshotDirectory = '') {
  const viewports = [
    { width: 1440, height: 1000, workbenchColumns: 2, scenarioColumns: { min: 3 } },
    { width: 1024, height: 900, workbenchColumns: 2, scenarioColumns: { min: 3 } },
    { width: 768, height: 900, workbenchColumns: 1, scenarioColumns: { exact: 2 } },
    { width: 390, height: 844, workbenchColumns: 1, scenarioColumns: { exact: 1 } },
    { width: 320, height: 568, workbenchColumns: 1, scenarioColumns: { exact: 1 } },
  ];

  for (const viewport of viewports) {
    await setViewport(client, sessionId, viewport.width, viewport.height);
    const report = await evaluate(
      client,
      sessionId,
      `(() => {
        const visible = (element) => {
          if (!element || element.hidden) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const rectFor = (selector) => {
          const element = document.querySelector(selector);
          if (!visible(element)) return null;
          const rect = element.getBoundingClientRect();
          return { selector, width: rect.width, height: rect.height, top: rect.top, left: rect.left, bottom: rect.bottom };
        };
        const targetSelectors = [
          '.site-header .brand',
          '.console-nav a',
          '.primary-button',
          '.scenario-preset',
          '.advanced-options > summary',
          '#preview-route',
          '#run-payment',
          '[data-catalog-refresh]'
        ];
        const targets = targetSelectors.flatMap((selector) =>
          [...document.querySelectorAll(selector)]
            .filter(visible)
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return { selector, text: element.textContent.trim().replace(/\\s+/g, ' '), width: rect.width, height: rect.height };
            })
        );
        const tinyText = [...document.querySelectorAll('header *, main *, footer *')]
          .filter(visible)
          .filter((element) => !element.closest('[aria-hidden="true"]'))
          .filter((element) => [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''
          ))
          .map((element) => ({
            tag: element.tagName.toLowerCase(),
            className: typeof element.className === 'string' ? element.className : '',
            text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 80),
            fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
          }))
          .filter((item) => item.fontSize < 11.5);
        const scenarioLefts = [...document.querySelectorAll('.scenario-preset')]
          .filter(visible)
          .map((element) => Math.round(element.getBoundingClientRect().left));
        const checkout = rectFor('.checkout-panel');
        const inspector = rectFor('.inspector-panel');
        const workbenchColumns = checkout && inspector &&
          Math.abs(checkout.top - inspector.top) <= 2 && inspector.left > checkout.left
          ? 2
          : 1;
        return {
          viewport: { width: innerWidth, height: innerHeight },
          documentOverflow: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            document.body.scrollWidth - document.body.clientWidth
          ),
          workbenchColumns,
          scenarioColumns: new Set(scenarioLefts).size,
          targets,
          tinyText,
          overflowing: [...document.querySelectorAll('body *')]
            .filter(visible)
            .sort((left, right) => right.getBoundingClientRect().right - left.getBoundingClientRect().right)
            .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
            .slice(0, 8)
            .map((element) => {
              const className = typeof element.className === 'string' ? element.className.trim() : '';
              const classes = className ? '.' + className.split(/\s+/).join('.') : '';
              return element.tagName.toLowerCase() + classes + ' right=' + Math.round(element.getBoundingClientRect().right);
            }),
        };
      })()`
    );

    const label = `${viewport.width}x${viewport.height}`;
    assert.deepEqual(report.viewport, {
      width: viewport.width,
      height: viewport.height,
    }, `${label} must use the requested CSS viewport`);
    assert.ok(
      report.documentOverflow <= 1,
      `${label} must not horizontally overflow the document (${report.documentOverflow}px): ${report.overflowing.join(', ')}`
    );
    if (screenshotDirectory && (viewport.width === 1440 || viewport.width === 1024)) {
      await captureScreenshot(client, sessionId, screenshotDirectory, `payments-${viewport.width}.png`);
    }
    assert.equal(
      report.workbenchColumns,
      viewport.workbenchColumns,
      `${label} must use the intended checkout/inspector layout`
    );
    if (viewport.scenarioColumns.exact) {
      assert.equal(
        report.scenarioColumns,
        viewport.scenarioColumns.exact,
        `${label} must use ${viewport.scenarioColumns.exact} scenario column(s)`
      );
    } else {
      assert.ok(
        report.scenarioColumns >= viewport.scenarioColumns.min,
        `${label} must keep at least ${viewport.scenarioColumns.min} scenario columns`
      );
    }
    const undersized = report.targets.filter((target) =>
      target.width < 43.5 || target.height < 43.5
    );
    assert.deepEqual(
      undersized,
      [],
      `${label} has interactive targets smaller than 44px: ${JSON.stringify(undersized)}`
    );
    assert.deepEqual(
      report.tinyText,
      [],
      `${label} has visible text smaller than 12px: ${JSON.stringify(report.tinyText)}`
    );
  }

  await setViewport(client, sessionId, 1440, 1000);
  const contrastReport = await evaluate(
    client,
    sessionId,
    `(() => {
      const parseRgb = (value) => (value.match(/[0-9.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (value) => {
        const channels = parseRgb(value).map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
      };
      const ratio = (foreground, background) => {
        const lighter = Math.max(luminance(foreground), luminance(background));
        const darker = Math.min(luminance(foreground), luminance(background));
        return (lighter + 0.05) / (darker + 0.05);
      };
      return ['.primary-button', '.console-nav a[aria-current="page"]', '.sandbox-tag']
        .map((selector) => {
          const element = document.querySelector(selector);
          const style = getComputedStyle(element);
          // Transparent text sits on the nearest opaque ancestor background.
          let backdrop = element;
          let background = style.backgroundColor;
          while ((background === 'rgba(0, 0, 0, 0)' || background === 'transparent') && backdrop.parentElement) {
            backdrop = backdrop.parentElement;
            background = getComputedStyle(backdrop).backgroundColor;
          }
          return {
            selector,
            foreground: style.color,
            background,
            ratio: ratio(style.color, background),
          };
        });
    })()`
  );
  assert.deepEqual(
    contrastReport.filter((item) => item.ratio < 4.5),
    [],
    `key routing-demo text must meet WCAG AA contrast: ${JSON.stringify(contrastReport)}`
  );
  const skipLink = await evaluate(
    client,
    sessionId,
    `(() => {
      const link = document.querySelector('.skip-link');
      link.focus();
      const rect = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      return {
        focused: document.activeElement === link,
        visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.top >= 0 && rect.width > 0 && rect.height >= 43.5,
      };
    })()`
  );
  assert.deepEqual(skipLink, { focused: true, visible: true }, 'the skip link must become visible when focused');

  await client.send('Emulation.setEmulatedMedia', {
    media: '',
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  }, sessionId);
  const reducedMotion = await evaluate(
    client,
    sessionId,
    `(() => {
      const seconds = (value) => value.split(',').reduce((total, item) => {
        const token = item.trim();
        return total + (token.endsWith('ms') ? Number.parseFloat(token) / 1000 : Number.parseFloat(token));
      }, 0);
      const selectors = ['.scenario-preset', '.header-storefront', '.primary-button'];
      return {
        matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        moving: selectors.flatMap((selector) => [...document.querySelectorAll(selector)])
          .filter((element) => {
            const style = getComputedStyle(element);
            return seconds(style.transitionDuration) > 0 || seconds(style.animationDuration) > 0;
          })
          .map((element) => element.className),
      };
    })()`
  );
  assert.equal(reducedMotion.matches, true, 'Chrome must emulate reduced motion');
  assert.equal(reducedMotion.scrollBehavior, 'auto', 'reduced motion must disable smooth scrolling');
  assert.deepEqual(reducedMotion.moving, [], 'reduced motion must remove key UI transitions and animations');
  await client.send('Emulation.setEmulatedMedia', { media: '', features: [] }, sessionId);
  await setViewport(client, sessionId, 1440, 1000);
  process.stdout.write('✓ Routing UI passes responsive, target-size, skip-link, and reduced-motion checks\n');
}

async function auditRunnerFirstScreen(client, sessionId) {
  await setViewport(client, sessionId, 1280, 720);
  const report = await evaluate(
    client,
    sessionId,
    `(() => {
      const isHiddenByCss = (selector) => {
        const element = document.querySelector(selector);
        return Boolean(element) && getComputedStyle(element).display === 'none';
      };
      const runButton = document.querySelector('#run-payment');
      const rect = runButton ? runButton.getBoundingClientRect() : null;
      const bar = document.querySelector('.checkout-actionbar');
      const barRect = bar ? bar.getBoundingClientRect() : null;
      const precedesBar = (element) => Boolean(element && bar) &&
        Boolean(bar.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING);
      const previewRoute = document.querySelector('#preview-route');
      return {
        audience: document.documentElement.getAttribute('data-audience') || 'business',
        runInView: Boolean(rect) && rect.top >= 0 && rect.bottom <= innerHeight,
        advancedOptionsHidden: isHiddenByCss('.advanced-options'),
        cardProofHidden: isHiddenByCss('#card-proof'),
        threeDSecureProofHidden: isHiddenByCss('#three-d-secure-proof'),
        runnerSteps: document.querySelectorAll('.runner-steps').length,
        barHeight: barRect ? barRect.height : null,
        currencyAndAmountAboveBar: precedesBar(document.querySelector('#currency')) && precedesBar(document.querySelector('#amount')),
        previewRouteHidden: !previewRoute || previewRoute.hidden || getComputedStyle(previewRoute).display === 'none',
        paypalActionsHidden: document.querySelector('#paypal-actions')?.hidden === true,
      };
    })()`
  );
  assert.equal(report.audience, 'business', 'the runner opens in Business view');
  assert.equal(report.runInView, true, 'the Run the test payment button is on the 1280x720 first screen');
  assert.equal(report.advancedOptionsHidden, true, 'More options is hidden in Business view');
  assert.equal(report.cardProofHidden, true, 'the card proof panel is hidden in Business view');
  assert.equal(report.threeDSecureProofHidden, true, 'the 3D Secure proof panel is hidden in Business view');
  assert.equal(report.runnerSteps, 0, 'the runner has no four-step bar');
  assert.ok(report.barHeight !== null && report.barHeight <= 72, `the card-mode action bar is 72px or less at 1280x720 (got ${report.barHeight})`);
  assert.equal(report.currencyAndAmountAboveBar, true, 'the currency and amount come before the action bar');
  assert.equal(report.previewRouteHidden, true, 'Check again is hidden on a normal start');
  assert.equal(report.paypalActionsHidden, true, 'the PayPal action bar is hidden in card mode');
  await setViewport(client, sessionId, 1440, 1000);
  process.stdout.write('✓ The runner’s first 1280x720 screen holds the test payment button, with technical detail hidden in Business view\n');
}

async function auditActivityLayout(client, sessionId, screenshotDirectory, url) {
  await navigate(client, sessionId, url);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Activity"',
    'the Activity page for the layout audit'
  );
  const viewports = [
    { width: 1440, height: 1000, label: 'desktop' },
    { width: 1024, height: 900, label: 'laptop' },
    { width: 390, height: 844, label: 'phone' },
  ];

  for (const viewport of viewports) {
    await setViewport(client, sessionId, viewport.width, viewport.height);
    const report = await evaluate(
      client,
      sessionId,
      `(() => {
        const visible = (element) => {
          if (!element || element.hidden) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const targets = [...document.querySelectorAll('.site-header a, .site-header button, .error-page a')]
          .filter(visible)
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return { text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60), width: rect.width, height: rect.height };
          });
        const tinyText = [...document.querySelectorAll('header *, main *, footer *')]
          .filter(visible)
          .filter((element) => !element.closest('[aria-hidden="true"]'))
          .filter((element) => [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''
          ))
          .map((element) => ({
            text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
            fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
          }))
          .filter((item) => item.fontSize < 12);
        const overflowing = [...document.querySelectorAll('body *')]
          .filter((element) => !element.closest('.console-nav'))
          .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
          .slice(0, 6)
          .map((element) => element.tagName.toLowerCase() + '.' + String(element.className).split(' ').join('.'));
        const wide = [...document.querySelectorAll('body *')]
          .filter((element) => getComputedStyle(element).overflowX === 'visible' && element.scrollWidth > element.clientWidth + 1)
          .slice(0, 6)
          .map((element) => element.tagName.toLowerCase() + '.' + String(element.className).split(' ').join('.') + ' ' + element.scrollWidth + '>' + element.clientWidth);
        return {
          wide,
          documentOverflow: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            document.body.scrollWidth - document.body.clientWidth
          ),
          overflowing,
          targets,
          tinyText,
        };
      })()`
    );
    const label = `activity ${viewport.width}x${viewport.height}`;
    assert.ok(report.documentOverflow <= 1, `${label} must not overflow horizontally (${report.documentOverflow}px): ${report.overflowing.join(', ')} wide: ${report.wide.join(', ')}`);
    const undersized = report.targets.filter((target) => target.width < 43.5 || target.height < 43.5);
    assert.deepEqual(undersized, [], `${label} has targets smaller than 44px: ${JSON.stringify(undersized)}`);
    assert.deepEqual(report.tinyText, [], `${label} has text smaller than 12px: ${JSON.stringify(report.tinyText)}`);
    if (screenshotDirectory) await captureScreenshot(client, sessionId, screenshotDirectory, `activity-${viewport.label}-${viewport.width}.png`);
  }
  process.stdout.write('✓ Activity passes overflow, target-size and minimum-text checks at 1440, 1024 and 390px\n');
}

// Above-the-fold shots at the two projector-sized viewports. Each shot is the
// visible viewport only, so the 720px fold is what the room sees.
const DESIGN_SHOT_PAGES = [
  ['payments', '/demo/payments'],
  ['log', '/demo/log'],
  ['disputes', '/demo/disputes'],
  ['reports', '/demo/reports'],
  ['preflight', '/demo/preflight'],
  ['routes', '/demo/routes'],
];
const DESIGN_SHOT_VIEWPORTS = [[1280, 720], [1440, 900]];

async function captureDesignShots(client, sessionId, baseUrl, directory) {
  if (!directory) return;
  for (const [name, route] of DESIGN_SHOT_PAGES) {
    for (const [width, height] of DESIGN_SHOT_VIEWPORTS) {
      await setViewport(client, sessionId, width, height);
      await navigate(client, sessionId, `${baseUrl}${route}`);
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, `${name}-${width}x${height}.png`), Buffer.from(data, 'base64'));
    }
  }
  await setViewport(client, sessionId, 1440, 1000);
}

async function captureScreenshot(client, sessionId, directory, fileName) {
  if (!directory) return;
  const { data } = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  }, sessionId);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, fileName), Buffer.from(data, 'base64'));
}

async function runSmoke(
  { baseUrl, catalog, forbiddenMutationCalls, store },
  client,
  sessionId
) {
  const uncaught = [];
  client.on('Runtime.exceptionThrown', (event, eventSessionId) => {
    if (eventSessionId === sessionId) {
      uncaught.push(event.exceptionDetails?.exception?.description || 'Uncaught browser error');
    }
  });
  client.on('Page.javascriptDialogOpening', (event, eventSessionId) => {
    if (eventSessionId === sessionId) {
      client.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    }
  });

  await navigate(client, sessionId, `${baseUrl}/demo/preflight`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Readiness check"',
    'the preflight page'
  );
  assert.equal(catalog.refreshCount, 0, 'preflight GET must not refresh discovery');
  process.stdout.write('✓ Preflight renders without an automatic gateway refresh\n');

  await evaluate(client, sessionId, 'document.querySelector(".preflight-refresh").requestSubmit(); true');
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Details refreshed")',
    'the refresh result after the redirect'
  );
  assert.equal(catalog.refreshCount, 1, 'the readiness refresh must run exactly once');
  const afterRefresh = await evaluate(client, sessionId, 'location.pathname + location.search');
  assert.equal(afterRefresh, '/demo/preflight?refresh=ok', 'refresh must end on a GET redirect target');
  process.stdout.write('✓ Readiness refresh redirects to a GET result page\n');

  const screenshotDirectory = process.env.SMOKE_SCREENSHOT_DIR || '';
  await navigate(client, sessionId, `${baseUrl}/demo`);
  await waitFor(
    client,
    sessionId,
    'location.pathname === "/demo/log" && document.querySelector("h1")?.textContent.trim() === "Activity"',
    'the retired /demo address opening Activity'
  );
  const nav = await evaluate(
    client,
    sessionId,
    `(() => ({
      labels: [...document.querySelectorAll('.console-nav-list a')].map((link) => link.textContent.trim()),
      startHere: [...document.querySelectorAll('a')].some((link) => link.textContent.trim() === 'Start here'),
      brandHref: document.querySelector('.site-header a.brand')?.getAttribute('href') || null,
      storefront: (() => {
        const button = document.querySelector('.header-storefront');
        if (!button) return null;
        const style = getComputedStyle(button);
        return { border: style.borderTopStyle, borderColor: style.borderTopColor, color: style.color, background: style.backgroundColor };
      })(),
    }))()`
  );
  assert.deepEqual(nav.labels, ['Run a payment', 'Activity', 'Disputes', 'Reports'], 'the console nav runs Run a payment, Activity, Disputes, Reports');
  assert.equal(nav.startHere, false, 'the header has no Start here link');
  assert.equal(nav.brandHref, '/demo/log', 'the logo opens Activity');
  assert.ok(nav.storefront, 'the header carries the Storefront button');
  assert.equal(nav.storefront.border, 'solid', 'the Storefront button has a solid outline');
  assert.equal(nav.storefront.color, nav.storefront.borderColor, 'the Storefront button text uses the outline accent');
  assert.notEqual(nav.storefront.background, nav.storefront.borderColor, 'the Storefront button is outlined, not filled with the accent');
  process.stdout.write('✓ /demo opens Activity; the nav runs Run a payment, Activity, Disputes, Reports; Storefront is an outlined button\n');
  await auditActivityLayout(client, sessionId, screenshotDirectory, `${baseUrl}/demo/log`);
  await captureDesignShots(client, sessionId, baseUrl, screenshotDirectory);

  await navigate(client, sessionId, `${baseUrl}/demo?preset=jpy-subscription`);
  await waitFor(
    client,
    sessionId,
    'location.pathname === "/demo/payments" && document.querySelector(".scenario-preset.is-selected")?.dataset.scenarioId === "jpy-subscription"',
    'the deep-linked JPY subscription preset on the runner'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Billing")',
    'the deep-linked route preview'
  );
  process.stdout.write('✓ An old /demo?preset= link redirects to the runner and preselects its preset\n');

  await navigate(client, sessionId, `${baseUrl}/demo/payments?preset=not-a-real-preset`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".scenario-preset.is-selected"))',
    'a runner with an unknown preset ID'
  );
  const fallbackPreset = await evaluate(client, sessionId, 'document.querySelector(".scenario-preset.is-selected")?.dataset.scenarioId');
  assert.notEqual(fallbackPreset, 'not-a-real-preset', 'unknown preset IDs must be ignored');

  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("[data-audience-option=technical]"))',
    'the Business / Technical switch'
  );
  const audience = await evaluate(
    client,
    sessionId,
    `(() => {
      const technical = document.querySelector('#request-json').closest('[data-audience="technical"]');
      const before = { view: document.documentElement.getAttribute('data-audience'), hidden: getComputedStyle(technical).display === 'none' };
      document.querySelector('[data-audience-option=technical]').click();
      const after = { view: document.documentElement.getAttribute('data-audience'), shown: getComputedStyle(technical).display !== 'none' };
      document.querySelector('[data-audience-option=business]').click();
      return { before, after };
    })()`
  );
  assert.deepEqual(audience.before, { view: 'business', hidden: true }, 'business view hides technical detail by default');
  assert.deepEqual(audience.after, { view: 'technical', shown: true }, 'technical view reveals technical detail');
  process.stdout.write('✓ Business view hides technical detail and Technical view shows it\n');

  await navigate(client, sessionId, `${baseUrl}/demo/not-a-page`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.includes("could not find that page")',
    'the branded 404 page'
  );
  const backLinks = await evaluate(client, sessionId, '[...document.querySelectorAll("a")].filter((link) => link.textContent.includes("Back to Activity")).length');
  assert.equal(backLinks, 1, 'the 404 page has exactly one Back to Activity action');
  process.stdout.write('✓ Unknown console pages render the branded error page with one Back to Activity action\n');

  await navigate(client, sessionId, `${baseUrl}/demo/log`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Activity"',
    'Activity before the footer check'
  );
  const footerBackLinks = await evaluate(client, sessionId, '[...document.querySelectorAll("footer a")].filter((link) => link.textContent.includes("Back to Activity")).length');
  assert.equal(footerBackLinks, 0, 'normal console pages have no footer Back to Activity link');
  process.stdout.write('✓ Normal console pages have no footer Back to Activity link\n');

  await navigate(client, sessionId, `${baseUrl}/demo/disputes`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Disputes"',
    'the Disputes page before the presenter notes check'
  );
  const notesOpened = await evaluate(
    client,
    sessionId,
    `(() => {
      const summary = document.querySelector('.presenter-menu > summary');
      summary.click();
      const opener = document.querySelector('[aria-controls="presenter-notes"]');
      opener.click();
      const panel = document.getElementById('presenter-notes');
      const opened = {
        visible: Boolean(panel) && !panel.hidden,
        fixed: Boolean(panel) && getComputedStyle(panel).position === 'fixed',
        expanded: opener.getAttribute('aria-expanded'),
        menuClosed: !document.querySelector('.presenter-menu').open,
      };
      return opened;
    })()`
  );
  assert.deepEqual(notesOpened, { visible: true, fixed: true, expanded: 'true', menuClosed: true }, 'Presenter notes opens in place on Disputes');
  const notesClosed = await evaluate(
    client,
    sessionId,
    `(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const panel = document.getElementById('presenter-notes');
      const focused = document.activeElement;
      return {
        hidden: panel.hidden,
        expanded: document.querySelector('[aria-controls="presenter-notes"]').getAttribute('aria-expanded'),
        focusInMenu: Boolean(focused && focused.closest('.presenter-menu')),
      };
    })()`
  );
  assert.deepEqual(notesClosed, { hidden: true, expanded: 'false', focusInMenu: true }, 'Escape closes Presenter notes and returns focus to the Presenter menu');
  process.stdout.write('✓ Presenter notes opens in place on Disputes; Escape closes it and returns focus to the Presenter menu\n');

  await navigate(client, sessionId, `${baseUrl}/demo/payments`);

  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#currency option[value=\\"JPY\\"]"))',
    'the JPY currency option'
  );
  await auditRoutingDemoLayout(client, sessionId, process.env.SMOKE_SCREENSHOT_DIR || '');
  await auditRunnerFirstScreen(client, sessionId);
  await evaluate(
    client,
    sessionId,
    '(() => { const type = document.querySelector("#payment-type-one-time"); type.checked = true; type.dispatchEvent(new Event("change", { bubbles: true })); const currency = document.querySelector("#currency"); currency.value = "JPY"; currency.dispatchEvent(new Event("change", { bubbles: true })); return true; })()'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Purchases")',
    'the initial JPY one-time route'
  );
  await evaluate(
    client,
    sessionId,
    'document.querySelector("[data-scenario-id=\\"jpy-subscription\\"]").click()'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Billing")',
    'the initial JPY recurring route'
  );
  process.stdout.write('✓ One-time and recurring presets resolve to their server-selected accounts\n');

  await navigate(client, sessionId, `${baseUrl}/demo/routes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#presenter-passcode"))',
    'the presenter passcode form'
  );
  await submit(
    client,
    sessionId,
    `document.querySelector("#presenter-passcode").value = ${JSON.stringify(PASSCODE)}; document.querySelector(".route-login-form").requestSubmit(); true`
  );
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".route-policy-form"))',
    'the authenticated route editor'
  );
  await submit(
    client,
    sessionId,
    'document.querySelector("#route_JPY_one_time").value = "jpy-billing"; document.querySelector("#route_JPY_recurring").value = "jpy-sales"; document.querySelector(".route-policy-form").requestSubmit(); true'
  );
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Routing saved")',
    'the route-save confirmation'
  );
  assert.deepEqual(
    catalog.getState().accounts
      .filter((entry) => entry.currency === 'JPY')
      .map((entry) => [entry.merchantAccountId, entry.paymentTypes]),
    [
      ['jpy-sales', ['recurring']],
      ['jpy-billing', ['one_time']],
    ]
  );

  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#currency option[value=\\"JPY\\"]"))',
    'the remapped JPY currency option'
  );
  await evaluate(
    client,
    sessionId,
    '(() => { const type = document.querySelector("#payment-type-one-time"); type.checked = true; type.dispatchEvent(new Event("change", { bubbles: true })); const currency = document.querySelector("#currency"); currency.value = "JPY"; currency.dispatchEvent(new Event("change", { bubbles: true })); return true; })()'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Billing")',
    'the remapped next route preview'
  );
  process.stdout.write('✓ A presenter edit changes the next route preview\n');

  await navigate(client, sessionId, `${baseUrl}/demo/routes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".route-restore-section form"))',
    'the restore control'
  );
  await submit(
    client,
    sessionId,
    'document.querySelector("input[name=confirmRestore]").checked = true; document.querySelector(".route-restore-section form").requestSubmit(); true'
  );
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Starting routing restored")',
    'the baseline restore confirmation'
  );
  assert.deepEqual(
    catalog.getState().accounts
      .filter((entry) => entry.currency === 'JPY')
      .map((entry) => [entry.merchantAccountId, entry.paymentTypes]),
    [
      ['jpy-sales', ['one_time']],
      ['jpy-billing', ['recurring']],
    ]
  );
  process.stdout.write('✓ Restore returns the local policy to its captured baseline\n');

  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#currency option[value=\\"JPY\\"]"))',
    'the restored JPY currency option'
  );
  await evaluate(
    client,
    sessionId,
    '(() => { const type = document.querySelector("#payment-type-one-time"); type.checked = true; type.dispatchEvent(new Event("change", { bubbles: true })); const currency = document.querySelector("#currency"); currency.value = "JPY"; currency.dispatchEvent(new Event("change", { bubbles: true })); return true; })()'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Purchases")',
    'the restored one-time route preview'
  );
  await evaluate(
    client,
    sessionId,
    'document.querySelector("[data-scenario-id=\\"jpy-subscription\\"]").click()'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Billing")',
    'the restored recurring route preview'
  );

  assert.ok(store.list().length > 0, 'route previews should have produced local evidence');

  await setViewport(client, sessionId, 1440, 1000);
  await navigate(client, sessionId, `${baseUrl}/demo/reports`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Reports"',
    'the reports page'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelectorAll(".reports-table tbody tr").length > 0',
    'at least one report row'
  );
  const reportText = await evaluate(client, sessionId, 'document.querySelector("main").textContent');
  assert.doesNotMatch(reportText, /undefined|NaN|\[object/, 'the report shows no broken values');
  assert.match(reportText, /Settlement batches for/, 'the settlement panel is present');
  const totalsText = await evaluate(
    client,
    sessionId,
    'document.querySelector("#totals-title")?.closest("section")?.textContent || ""'
  );
  assert.match(totalsText, /\d+\.\d{2}/, 'the totals table shows a money figure');
  process.stdout.write('✓ Reports render read-only totals, rows and a settlement panel\n');
  await captureScreenshot(client, sessionId, process.env.SMOKE_SCREENSHOT_DIR || '', 'reports-1440.png');

  await navigate(client, sessionId, `${baseUrl}/demo/preflight#reset-demo`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#presenter-reset-button"))',
    'the Reset demo section on the readiness check'
  );
  assert.equal(
    await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-button").disabled'),
    true,
    'the reset stays disabled until the presenter confirms'
  );
  await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-confirm").click(); true');
  await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-button").click(); true');
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#presenter-reset-status")?.textContent.includes("Activity history cleared")',
    'the reset confirmation'
  );
  assert.equal(store.list().length, 0);
  process.stdout.write('✓ Readiness reset clears only the fixture’s local visible evidence\n');
  const resetStatusContrast = await evaluate(
    client,
    sessionId,
    `(() => {
      const parseRgb = (value) => (value.match(/[0-9.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (value) => {
        const channels = parseRgb(value).map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
      };
      const element = document.querySelector('#presenter-reset-status');
      const foreground = getComputedStyle(element).color;
      let backdrop = element;
      let background = getComputedStyle(backdrop).backgroundColor;
      while ((background === 'rgba(0, 0, 0, 0)' || background === 'transparent') && backdrop.parentElement) {
        backdrop = backdrop.parentElement;
        background = getComputedStyle(backdrop).backgroundColor;
      }
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      return { foreground, background, ratio: (lighter + 0.05) / (darker + 0.05) };
    })()`
  );
  assert.ok(
    resetStatusContrast.ratio >= 4.5,
    `the reset confirmation text must meet WCAG AA contrast: ${JSON.stringify(resetStatusContrast)}`
  );
  process.stdout.write('✓ Reset demo asks for confirmation, then clears the local activity history\n');
  await captureScreenshot(client, sessionId, process.env.SMOKE_SCREENSHOT_DIR || '', 'reset-demo-1440.png');

  await navigate(client, sessionId, `${baseUrl}/demo/log`);
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("No payments yet")',
    'the clean local event log'
  );
  assert.equal(
    await evaluate(client, sessionId, 'Boolean(document.querySelector("[data-local-reset], #reset-local-demo"))'),
    false,
    'the activity log has no reset control'
  );
  process.stdout.write('✓ Activity log is clear after the readiness reset and offers no reset control\n');

  await navigate(client, sessionId, `${baseUrl}/demo/disputes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#sample-webhook-form"))',
    'the disputes presenter tools'
  );
  assert.equal(
    await evaluate(
      client,
      sessionId,
      'document.querySelectorAll("#sample-webhook-kind option[value^=\\"subscription\\"]").length === 0 && document.querySelectorAll("#sample-webhook-kind option").length > 0'
    ),
    true,
    'the sample notification offers no subscription kinds'
  );
  await evaluate(
    client,
    sessionId,
    'document.querySelector(".dispute-sample").open = true; document.querySelector("#sample-webhook-kind").value = "dispute_opened"; document.querySelector("#sample-webhook-form").requestSubmit(); true'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#sample-webhook-status")?.textContent.includes("Recorded: Dispute opened")',
    'the recorded sample notification'
  );
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(\'.dispute-card[data-source="sample"]\'))',
    'the sample dispute card'
  );
  const sampleCard = await evaluate(
    client,
    sessionId,
    'document.querySelector(\'.dispute-card[data-source="sample"]\').textContent'
  );
  assert.match(sampleCard, /Sample \(signed locally by the Braintree SDK\)/, 'the sample is labelled everywhere it appears');
  assert.equal(
    await evaluate(
      client,
      sessionId,
      'document.querySelector(\'.dispute-card[data-source="sample"] [data-dispute-action]\') === null'
    ),
    true,
    'a sample dispute offers no action control'
  );
  assert.equal(
    await evaluate(client, sessionId, 'document.querySelector("#check-disputes-button").classList.contains("primary-button")'),
    true,
    'the dispute check is the primary action'
  );
  await evaluate(client, sessionId, 'document.querySelector("#check-disputes-button").click(); true');
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#check-disputes-status")?.textContent.includes("Nothing was changed in Braintree") || document.querySelector("#check-disputes-status")?.textContent.includes("no recent sales")',
    'the dispute check result'
  );
  process.stdout.write('✓ Disputes page records a labelled sample notification, keeps it read-only, and runs the check\n');
  await captureScreenshot(client, sessionId, process.env.SMOKE_SCREENSHOT_DIR || '', 'disputes-1440.png');

  assert.deepEqual(
    forbiddenMutationCalls,
    [],
    'the presenter browser smoke must never touch a transaction-operation or recurring-mutation endpoint'
  );
  assert.deepEqual(uncaught, [], `uncaught browser errors: ${uncaught.join('\n')}`);
}

async function main() {
  let fixtureServer;
  let chrome;
  let client;
  try {
    const fixture = fixtureApplication();
    fixtureServer = await listen(fixture.app);
    chrome = await startChrome();
    client = await DevToolsClient.connect(chrome.webSocketUrl);
    const sessionId = await createPage(client);
    await runSmoke({ ...fixture, baseUrl: fixtureServer.baseUrl }, client, sessionId);
    process.stdout.write('Browser smoke passed.\n');
  } finally {
    if (client) {
      try {
        await client.send('Browser.close');
      } catch {
        // Chrome may close the DevTools socket before acknowledging shutdown.
      }
      client.close();
    }
    if (chrome) {
      await stopChild(chrome.child);
      await removeTemporaryProfile(chrome.profileDirectory);
    }
    if (fixtureServer) await fixtureServer.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Browser smoke test failed: ${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}
