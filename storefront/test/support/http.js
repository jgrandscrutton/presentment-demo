'use strict';

// Test-only HTTP helpers: listen on a random loopback port, drive the app with a
// cookie-keeping browser, and send raw requests when a test must choose the Host header.

const http = require('node:http');

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

// One cookie jar per browser, so basket and checkout state carry across requests.
function createBrowser(base) {
  let cookie;
  return async function request(path, body, { form } = {}) {
    const headers = { ...(cookie ? { Cookie: cookie } : {}) };
    let payload;
    if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const response = await fetch(base + path, {
      method: payload === undefined ? 'GET' : 'POST', redirect: 'manual', headers, body: payload,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const text = await response.text();
    return { status: response.status, location: response.headers.get('location'), text, json: () => JSON.parse(text) };
  };
}

function rawRequest(port, path, { method = 'GET', headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const outgoing = http.request({
      host: '127.0.0.1', port, path, method,
      headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }), ...headers },
    }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, text }));
    });
    outgoing.on('error', reject);
    if (payload !== undefined) outgoing.write(payload);
    outgoing.end();
  });
}

module.exports = { listen, close, createBrowser, rawRequest };
