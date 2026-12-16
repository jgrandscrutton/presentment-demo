'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const os = require('node:os');

const {
  createRoutingDemoApp,
  describeConsoleAccess,
  getServerHost,
  isLocalRequest,
  publicConsole,
} = require('..');
const { createDemoRoutesRouter } = require('../routes/demo-routes');

function sentinelRouter(label) {
  const router = express.Router();
  router.get('/', (req, res) => res.type('text/plain').send(label));
  router.post('/echo', (req, res) => res.json({ received: req.body }));
  return router;
}

function routers() {
  return {
    demoLog: sentinelRouter('log'),
    demoDisputes: sentinelRouter('disputes'),
    demoPreflight: sentinelRouter('preflight'),
    demoRoutes: sentinelRouter('routes'),
    demo: sentinelRouter('demo'),
    demoOperations: sentinelRouter('operations'),
    demoRecurringApi: sentinelRouter('recurring'),
    demoApi: sentinelRouter('api'),
  };
}

const store = { append() {}, appendIfAbsent() {}, list: () => [] };

async function withHost(environment, run, routerOverrides = {}) {
  const host = express();
  host.use(createRoutingDemoApp({ routers: { ...routers(), ...routerOverrides }, store, environment }));
  host.get('/shop', (req, res) => res.type('text/plain').send('storefront'));
  host.get('/locals', (req, res) => res.json({ consoleAvailable: res.locals.consoleAvailable }));
  const server = await new Promise((resolve) => {
    const listening = host.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const { port } = server.address();
  // node:http lets each test control the Host header and proxy headers.
  const request = (path, { method = 'GET', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const outgoing = http.request(
        { host: '127.0.0.1', port, path, method, headers: { host: `localhost:${port}`, ...headers } },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => { text += chunk; });
          response.on('end', () => resolve({
            status: response.statusCode,
            type: response.headers['content-type'] || '',
            headers: response.headers,
            text,
          }));
        }
      );
      outgoing.on('error', reject);
      if (body !== undefined) outgoing.write(body);
      outgoing.end();
    });
  try {
    await run(request, port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('isLocalRequest accepts only loopback sockets with loopback Host headers and no proxy headers', () => {
  const request = (host, remoteAddress = '127.0.0.1', headers = {}) => ({
    headers: { host, ...headers },
    socket: { remoteAddress },
  });

  assert.equal(isLocalRequest(request('localhost:3000')), true);
  assert.equal(isLocalRequest(request('127.0.0.1:3000')), true);
  assert.equal(isLocalRequest(request('[::1]:3000', '::1')), true);
  assert.equal(isLocalRequest(request('localhost:3000', '::ffff:127.0.0.1')), true);

  assert.equal(isLocalRequest(request('demo.example.ngrok.app')), false, 'tunnel Host header');
  assert.equal(isLocalRequest(request('localhost:3000', '192.168.1.20')), false, 'LAN client');
  assert.equal(isLocalRequest(request('localhost:3000', '127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), false);
  assert.equal(isLocalRequest(request('localhost:3000', '127.0.0.1', { 'cf-connecting-ip': '203.0.113.9' })), false);
  assert.equal(isLocalRequest(request('localhost:3000', '127.0.0.1', { forwarded: 'for=203.0.113.9' })), false);
  assert.equal(isLocalRequest(request(undefined)), false, 'missing Host header');
});

test('console pages and APIs refuse tunnelled or rebinding requests but the storefront does not', async () => {
  await withHost({}, async (request) => {
    assert.equal((await request('/demo')).status, 200);

    const tunnelledPage = await request('/demo/log', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(tunnelledPage.status, 403);
    assert.match(tunnelledPage.text, /only runs on the presenting computer/);

    const tunnelledApi = await request('/api/demo/transactions', {
      headers: { host: 'demo.example.ngrok.app', 'x-forwarded-for': '203.0.113.9' },
    });
    assert.equal(tunnelledApi.status, 403);
    assert.equal(JSON.parse(tunnelledApi.text).error.code, 'CONSOLE_LOCAL_ONLY');

    const rebinding = await request('/health', { headers: { host: 'attacker.example' } });
    assert.equal(rebinding.status, 403);

    const storefront = await request('/shop', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(storefront.status, 200);
    assert.equal(storefront.text, 'storefront');
  });
});

test('ROUTING_DEMO_ALLOW_REMOTE=true lets network devices in by IP address or computer name only', async () => {
  const machine = os.hostname().trim().toLowerCase().replace(/\.$/, '');
  await withHost({ ROUTING_DEMO_ALLOW_REMOTE: 'true', HOST: 'demo.internal' }, async (request) => {
    const lan = await request('/demo', { headers: { host: '192.168.1.20:3000', 'x-forwarded-for': '203.0.113.9' } });
    assert.equal(lan.status, 200, 'an IP-literal Host is accepted');

    const byName = await request('/demo', { headers: { host: 'LOCALHOST:3000' } });
    assert.equal(byName.status, 200, 'localhost, case-insensitively');

    const configured = await request('/demo', { headers: { host: 'Demo.Internal:3000' } });
    assert.equal(configured.status, 200, 'the configured HOST name');

    const computer = await request('/demo', { headers: { host: `${machine}:3000` } });
    assert.equal(computer.status, 200, 'this computer\'s name');
    const local = await request('/demo', { headers: { host: `${machine}.local:3000` } });
    assert.equal(local.status, 200, 'this computer\'s .local name');

    const foreign = await request('/demo', { headers: { host: 'demo.example:3000' } });
    assert.equal(foreign.status, 403, 'a foreign DNS name is refused, which blocks DNS rebinding');

    const foreignApi = await request('/api/demo/transactions', { headers: { host: 'evil.test:3000' } });
    assert.equal(foreignApi.status, 403);
    assert.equal(JSON.parse(foreignApi.text).error.code, 'CONSOLE_LOCAL_ONLY');

    const storefront = await request('/shop', { headers: { host: 'demo.example:3000' } });
    assert.equal(storefront.status, 200, 'the storefront is not guarded');
  });
});

test('the consoleAvailable flag and the console guard agree on which Hosts are reachable', async () => {
  const consoleAvailable = async (environment, host) => {
    let value;
    await withHost(environment, async (request) => {
      value = JSON.parse((await request('/locals', { headers: { host } })).text).consoleAvailable;
    });
    return value;
  };
  const remote = { ROUTING_DEMO_ALLOW_REMOTE: 'true' };
  assert.equal(await consoleAvailable(remote, '192.168.1.20:3000'), true);
  assert.equal(await consoleAvailable(remote, 'demo.example:3000'), false);
  assert.equal(await consoleAvailable({}, '192.168.1.20:3000'), false, 'without the flag, only this computer');
});

test('a LAN HOST refusal names the fix instead of pointing at localhost', async () => {
  const environment = { HOST: '192.168.1.20' };
  await withHost(environment, async (request) => {
    const page = await request('/demo/log', { headers: { host: '192.168.1.20:3000', accept: 'text/html' } });
    assert.equal(page.status, 403);
    const text = page.text.replaceAll('&#x3D;', '=');
    assert.match(text, /<p class="error-message">The console only opens on the presenting computer\. Open it there\./);
    assert.match(text, /The console only opens on the presenting computer\./, 'the refusal page still says why');
    assert.doesNotMatch(text, /HOST|data-audience/, 'the page names no environment variable and has no Technical-only paragraph');
    assert.doesNotMatch(text, /http:\/\/localhost/, 'the refusal page names no localhost URL');

    const api = await request('/api/demo/transactions', { headers: { host: '192.168.1.20:3000' } });
    assert.equal(api.status, 403);
    assert.match(JSON.parse(api.text).error.message, /HOST=0\.0\.0\.0/);
  }, {});
});

test('every request, storefront included, learns whether the console is reachable', async () => {
  const consoleAvailable = async (environment, headers = {}) => {
    let value;
    await withHost(environment, async (request) => {
      value = JSON.parse((await request('/locals', { headers })).text).consoleAvailable;
    });
    return value;
  };
  assert.equal(await consoleAvailable({}), true);
  assert.equal(await consoleAvailable({}, { 'x-forwarded-for': '203.0.113.9' }), false);
  assert.equal(await consoleAvailable({}, { host: 'demo.example.ngrok.app' }), false);
  assert.equal(await consoleAvailable({ ROUTING_DEMO_ALLOW_REMOTE: 'true' }, { 'x-forwarded-for': '203.0.113.9' }), true);
});

test('a refused console page is a branded page with no console links, and the API keeps its JSON', async () => {
  await withHost({}, async (request) => {
    const page = await request('/demo/log', {
      headers: { accept: 'text/html', 'x-forwarded-for': '203.0.113.9' },
    });
    assert.equal(page.status, 403);
    assert.match(page.type, /text\/html/);
    assert.match(page.text, /runs on the presenting computer/);
    assert.match(page.text, /<p class="error-message">Open it there\. The storefront is still available here\.<\/p>/, 'the message does not repeat the heading');
    assert.match(page.text, /href="\/"/, 'the storefront link is kept');
    assert.doesNotMatch(page.text, /href="\/demo/, 'no console navigation that would refuse again');

    const api = await request('/api/demo/transactions', {
      headers: { accept: 'text/html', 'x-forwarded-for': '203.0.113.9' },
    });
    assert.equal(api.status, 403);
    assert.equal(JSON.parse(api.text).error.code, 'CONSOLE_LOCAL_ONLY');
  });
});

test('console writes from another website are refused, and same-origin or header-less clients still work', async () => {
  await withHost({}, async (request, port) => {
    const own = `http://localhost:${port}`;
    const body = JSON.stringify({ currency: 'GBP' });
    const post = (headers) => request('/api/demo/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

    assert.equal((await post({})).status, 200, 'node and test clients send no Origin');
    assert.equal((await post({ origin: own })).status, 200, 'same-origin browser use');
    assert.equal((await post({ 'sec-fetch-site': 'same-origin', origin: own })).status, 200);
    // Fetch Metadata says same-origin, so an opaque Origin is accepted.
    assert.equal((await post({ 'sec-fetch-site': 'same-origin', origin: 'null' })).status, 200);
    assert.equal((await post({ 'sec-fetch-site': 'same-site', origin: 'http://localhost:8080' })).status, 403, 'another local site');
    assert.equal((await post({ 'sec-fetch-site': 'cross-site', origin: own })).status, 403, 'browser says cross-site');
    assert.equal((await post({ referer: `${own}/demo/routes` })).status, 200, 'same-origin Referer without Origin');

    const crossSite = await post({ origin: 'https://evil.example' });
    assert.equal(crossSite.status, 403);
    assert.equal(JSON.parse(crossSite.text).error.code, 'CONSOLE_CROSS_SITE_REQUEST');
    assert.equal((await post({ origin: 'null' })).status, 403, 'opaque origins are refused');
    assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post({ referer: 'https://evil.example/page' })).status, 403);

    const htmlForm = await request('/demo/log/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example', accept: 'text/html' },
      body: 'currency=USD',
    });
    assert.equal(htmlForm.status, 403);
    assert.match(htmlForm.type, /text\/html/);
    assert.match(htmlForm.text, /another website/);
    assert.doesNotMatch(htmlForm.text, /href="\/demo/);

    const read = await request('/api/demo/echo', { headers: { origin: 'https://evil.example' } });
    assert.equal(read.status, 404, 'reads are not blocked by the write check (route is POST only)');
  });
});

test('route-editor forms post from a LAN address without Fetch Metadata: same-origin passes, Origin null is refused', async () => {
  const router = createDemoRoutesRouter({
    catalogService: {
      getState: () => ({ status: 'failed', accounts: [], error: null }),
      refresh: async () => ({ status: 'failed', accounts: [], error: null }),
    },
    policyWriter: {
      save: async () => ({}),
      restore: async () => ({}),
      hasBaseline: async () => false,
    },
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const lanHost = '192.168.1.20:3000';
  await withHost({ ROUTING_DEMO_ALLOW_REMOTE: 'true' }, async (request) => {
    // Plain HTTP over the LAN: browsers send no Sec-Fetch-Site here, so the
    // Origin check decides. The editor pages must send their real Origin.
    const page = await request('/demo/routes', { headers: { host: lanHost, accept: 'text/html' } });
    assert.equal(page.status, 200);
    assert.equal(page.headers['referrer-policy'], 'same-origin');
    const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
    const cookie = [].concat(page.headers['set-cookie'] || [])[0].split(';', 1)[0];

    const submit = (headers) => request('/demo/routes/login', {
      method: 'POST',
      headers: {
        host: lanHost,
        accept: 'text/html',
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
        ...headers,
      },
      body: new URLSearchParams({ _csrf: csrf, passcode: 'wrong' }).toString(),
    });

    const sameOrigin = await submit({ origin: `http://${lanHost}` });
    assert.equal(sameOrigin.status, 401, 'reaches the login handler');
    assert.match(sameOrigin.text, /not accepted/);

    const opaque = await submit({ origin: 'null' });
    assert.equal(opaque.status, 403, 'an opaque Origin without Fetch Metadata is still refused');
    assert.match(opaque.text, /another website/);

    const otherSite = await submit({ origin: 'http://192.168.1.99:3000' });
    assert.equal(otherSite.status, 403);
  }, { demoRoutes: router });
});

test('every console response carries clickjacking headers, refusals included', async () => {
  await withHost({}, async (request) => {
    const responses = [
      await request('/demo/log'),
      await request('/demo/routes'),
      await request('/api/demo/transactions'),
      await request('/health'),
      await request('/demo/log', { headers: { 'x-forwarded-for': '203.0.113.9' } }),
      await request('/api/demo/echo', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' }),
    ];
    for (const response of responses) {
      assert.equal(response.headers['x-frame-options'], 'DENY');
      assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
    }
  });
});

test('the start-up banner only promises links the guard will accept', () => {
  const lan = ['192.168.1.20'];
  const loopback = describeConsoleAccess({ host: '127.0.0.1', port: 3000, environment: {}, addresses: lan });
  assert.deepEqual(loopback.lines, [
    'Merchant console:       http://localhost:3000/demo/log',
    'Shopper storefront:    http://localhost:3000/',
  ]);
  assert.deepEqual(loopback.warnings, []);

  const wildcard = describeConsoleAccess({ host: '0.0.0.0', port: 3000, environment: {}, addresses: lan });
  assert.deepEqual(wildcard.lines.slice(0, 2), [
    'Shopper storefront, on this computer: http://localhost:3000/',
    'Shopper storefront, for other devices: http://192.168.1.20:3000/',
  ]);
  assert.match(wildcard.lines[2], /on this computer only: http:\/\/localhost:3000\/demo/);
  assert.equal(wildcard.lines.length, 3);
  assert.deepEqual(wildcard.warnings, []);

  const wildcardIpv6 = describeConsoleAccess({ host: '::', port: 3000, environment: {}, addresses: [] });
  assert.equal(wildcardIpv6.lines[0], 'Shopper storefront, on this computer: http://localhost:3000/');
  assert.match(wildcardIpv6.lines[1], /<this computer's network address>/);
  assert.deepEqual(wildcardIpv6.warnings, []);

  const lanOnly = describeConsoleAccess({ host: '192.168.1.20', port: 3000, environment: {}, addresses: lan });
  assert.equal(lanOnly.lines.some((line) => /\/demo/.test(line)), false, 'no hub link that would 403');
  assert.equal(lanOnly.warnings.length, 1);
  assert.match(lanOnly.warnings[0], /cannot be reached/);
  assert.match(lanOnly.warnings[0], /HOST=0\.0\.0\.0/);
  assert.doesNotMatch(lanOnly.warnings[0], /still only answers/);

  const hostname = describeConsoleAccess({ host: 'demo.internal', port: 3000, environment: {}, addresses: lan });
  assert.match(hostname.warnings[0], /cannot be reached/);
});

test('ROUTING_DEMO_ALLOW_REMOTE=true is announced prominently and changes what the banner says', () => {
  const environment = { ROUTING_DEMO_ALLOW_REMOTE: 'true' };
  const wildcard = describeConsoleAccess({ host: '0.0.0.0', port: 3000, environment, addresses: ['192.168.1.20'] });
  assert.match(wildcard.lines[2], /and the same address on your network/);
  assert.equal(wildcard.warnings.length, 1);
  assert.match(wildcard.warnings[0], /^ROUTING_DEMO_ALLOW_REMOTE=true: .*open it by IP address or by this computer/);

  const loopback = describeConsoleAccess({ host: '127.0.0.1', port: 3000, environment, addresses: [] });
  assert.equal(loopback.warnings.length, 1);
  assert.doesNotMatch(loopback.lines.join('\n'), /on this computer only/);

  const lan = describeConsoleAccess({ host: '192.168.1.20', port: 3000, environment, addresses: [] });
  assert.equal(lan.warnings.some((warning) => /cannot be reached/.test(warning)), false);
  assert.match(lan.lines[1], /http:\/\/192\.168\.1\.20:3000\/demo/);
});

// What Render's proxy sends: the public name, the visitor's address, HTTPS.
const RENDER_SITE = 'presentment-demo.onrender.com';
const viaRender = {
  host: RENDER_SITE,
  'x-forwarded-for': '203.0.113.9',
  'x-forwarded-proto': 'https',
};

test('ROUTING_DEMO_PUBLIC_CONSOLE: true and false win, and on Render the console is public by default', () => {
  assert.equal(publicConsole({}), false, 'off by default');
  assert.equal(publicConsole({ ROUTING_DEMO_PUBLIC_CONSOLE: ' TRUE ' }), true);
  assert.equal(publicConsole({ ROUTING_DEMO_PUBLIC_CONSOLE: 'false' }), false);
  assert.equal(publicConsole({ ROUTING_DEMO_PUBLIC_CONSOLE: 'yes' }), false, 'only the word true opens it');
  assert.equal(publicConsole({ RENDER: 'true' }), true);
  assert.equal(publicConsole({ RENDER: 'true', ROUTING_DEMO_PUBLIC_CONSOLE: 'false' }), false);
  assert.equal(publicConsole({ RENDER: 'true', ROUTING_DEMO_PUBLIC_CONSOLE: 'yes' }), true, 'an unknown value keeps the Render default');
});

test('a public console answers visitors through a proxy and still refuses writes from other websites', async () => {
  await withHost({ ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }, async (request) => {
    assert.equal((await request('/demo', { headers: viaRender })).text, 'demo');
    assert.equal((await request('/demo/log', { headers: viaRender })).text, 'log');
    assert.equal((await request('/demo', { headers: { host: 'any-name.example' } })).status, 200, 'any host name');

    const locals = await request('/locals', { headers: viaRender });
    assert.equal(JSON.parse(locals.text).consoleAvailable, true, 'the storefront offers the console menu');

    const post = (headers) => request('/api/demo/echo', {
      method: 'POST',
      headers: { ...viaRender, 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ currency: 'GBP' }),
    });
    const sameOrigin = await post({ origin: `https://${RENDER_SITE}`, 'sec-fetch-site': 'same-origin' });
    assert.equal(sameOrigin.status, 200, 'the HTTPS Origin matches the proxied Host');

    const crossSite = await post({ origin: 'https://evil.example' });
    assert.equal(crossSite.status, 403);
    assert.equal(JSON.parse(crossSite.text).error.code, 'CONSOLE_CROSS_SITE_REQUEST');
    assert.equal((await post({ 'sec-fetch-site': 'cross-site', origin: `https://${RENDER_SITE}` })).status, 403);
    assert.equal((await post({ referer: 'https://evil.example/page' })).status, 403);
  });
});

test('on Render the console is open to visitors unless ROUTING_DEMO_PUBLIC_CONSOLE=false', async () => {
  await withHost({ RENDER: 'true' }, async (request) => {
    assert.equal((await request('/demo/log', { headers: viaRender })).status, 200);
  });
  await withHost({ RENDER: 'true', ROUTING_DEMO_PUBLIC_CONSOLE: 'false' }, async (request) => {
    const page = await request('/demo/log', { headers: viaRender });
    assert.equal(page.status, 403);
    const api = await request('/api/demo/transactions', { headers: viaRender });
    assert.equal(JSON.parse(api.text).error.code, 'CONSOLE_LOCAL_ONLY');
    const locals = await request('/locals', { headers: viaRender });
    assert.equal(JSON.parse(locals.text).consoleAvailable, false);
  });
});

test('a public console still needs the presenter passcode to change the routing rules', async () => {
  const router = createDemoRoutesRouter({
    catalogService: {
      getState: () => ({ status: 'failed', accounts: [], error: null }),
      refresh: async () => ({ status: 'failed', accounts: [], error: null }),
    },
    policyWriter: {
      save: async () => { throw new Error('a signed-out visitor must not save'); },
      restore: async () => { throw new Error('a signed-out visitor must not restore'); },
      hasBaseline: async () => false,
    },
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
    environment: { ROUTING_DEMO_PUBLIC_CONSOLE: 'true' },
  });
  await withHost({ ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }, async (request) => {
    const page = await request('/demo/routes', { headers: { ...viaRender, accept: 'text/html' } });
    assert.equal(page.status, 200);
    assert.match(page.text, /class="route-login-form"/);
    const setCookie = [].concat(page.headers['set-cookie'] || [])[0];
    assert.match(setCookie, /; Secure/, 'the presenter cookie is Secure behind the HTTPS proxy');
    const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
    const cookie = setCookie.split(';', 1)[0];

    const form = (path, fields) => request(path, {
      method: 'POST',
      headers: {
        ...viaRender,
        accept: 'text/html',
        origin: `https://${RENDER_SITE}`,
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
      },
      body: new URLSearchParams({ _csrf: csrf, ...fields }).toString(),
    });
    assert.equal((await form('/demo/routes/save', { 'route-GBP-one-time': 'any' })).status, 401);
    assert.equal((await form('/demo/routes/restore', { confirmRestore: 'restore-starting-policy' })).status, 401);
    assert.equal((await form('/demo/routes/login', { passcode: 'wrong' })).status, 401);
  }, { demoRoutes: router });
});

test('the server listens on every interface on Render, and on loopback elsewhere, unless HOST is set', () => {
  assert.equal(getServerHost({}), '127.0.0.1');
  assert.equal(getServerHost({ HOST: '  ' }), '127.0.0.1');
  assert.equal(getServerHost({ RENDER: 'true' }), '0.0.0.0', 'Render only routes to a port bound on every interface');
  assert.equal(getServerHost({ RENDER: 'true', HOST: '127.0.0.1' }), '127.0.0.1', 'HOST still wins');
  assert.equal(getServerHost({ ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }), '127.0.0.1', 'a public console alone does not change the bind address');
});

test('the start-up banner names the public site and warns that the console is open to everyone', () => {
  const render = describeConsoleAccess({
    host: '0.0.0.0',
    port: 10000,
    environment: { RENDER: 'true', RENDER_EXTERNAL_URL: `https://${RENDER_SITE}/` },
    addresses: ['10.0.0.5'],
  });
  assert.deepEqual(render.lines, [
    `Shopper storefront: https://${RENDER_SITE}/`,
    `Merchant console, open to anyone who can reach this site: https://${RENDER_SITE}/demo`,
  ]);
  assert.equal(render.warnings.length, 1);
  assert.match(render.warnings[0], /open to anyone who can reach this site/);
  assert.match(render.warnings[0], /Braintree Sandbox only/);
  assert.match(render.warnings[0], /routing rules still needs the presenter passcode/);
  assert.match(render.warnings[0], /ROUTING_DEMO_PUBLIC_CONSOLE=false/);

  const loopback = describeConsoleAccess({ host: '127.0.0.1', port: 3000, environment: { ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }, addresses: [] });
  assert.equal(loopback.lines[0], 'Shopper storefront: http://localhost:3000/');
  assert.equal(loopback.lines[1], 'Merchant console, open to anyone who can reach this site: http://localhost:3000/demo');

  const named = describeConsoleAccess({ host: 'demo.internal', port: 3000, environment: { ROUTING_DEMO_PUBLIC_CONSOLE: 'true' }, addresses: [] });
  assert.equal(named.lines[0], 'Shopper storefront: http://demo.internal:3000/');
  assert.equal(named.warnings.some((warning) => /cannot be reached/.test(warning)), false, 'a public console can be reached by any name');
});

test('console bodies are parsed inside the console and parse errors stay JSON', async () => {
  await withHost({}, async (request) => {
    const parsed = await request('/api/demo/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currency: 'CAD' }),
    });
    assert.equal(parsed.status, 200);
    assert.deepEqual(JSON.parse(parsed.text), { received: { currency: 'CAD' } });

    const malformed = await request('/api/demo/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"currency":',
    });
    assert.equal(malformed.status, 400);
    assert.match(malformed.type, /application\/json/);
    assert.equal(JSON.parse(malformed.text).success, false);
  });
});
