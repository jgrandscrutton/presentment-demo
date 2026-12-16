'use strict';

// Test-only HTTP helpers: start an Express app on a random loopback port, stop it,
// and send raw requests when a test must choose the Host or forwarding headers.

const http = require('node:http');

function listen(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

function baseUrlOf(server) {
  return `http://127.0.0.1:${server.address().port}`;
}

// node:http sends the Host header exactly as given, which fetch() does not allow.
function rawRequest(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request(
      { host: '127.0.0.1', port, path, method, headers },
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
}

module.exports = { listen, closeServer, baseUrlOf, rawRequest };
