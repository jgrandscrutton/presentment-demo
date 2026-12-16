'use strict';

// Drives one Chrome page over the DevTools protocol: the socket client, page and
// viewport setup, and waits for page state. Used by smoke-browser.js and the
// layout audits in ./audits.js.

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

module.exports = {
  DevToolsClient,
  createPage,
  evaluate,
  navigate,
  setViewport,
  submit,
  waitFor,
};
