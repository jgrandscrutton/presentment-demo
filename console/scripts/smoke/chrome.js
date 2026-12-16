'use strict';

// Launches headless Chrome with an isolated profile for the browser smoke, and
// shuts it down again. Used by smoke-browser.js.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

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
    await closeBrowser({ chrome: { child, profileDirectory } });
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

// Closes the DevTools socket, stops Chrome and deletes its profile. A launch that
// fails passes only the parts it has, so both paths tear down the same way.
async function closeBrowser({ client, chrome = {} }) {
  if (client) {
    try {
      await client.send('Browser.close');
    } catch {
      // Chrome may close the DevTools socket before acknowledging shutdown.
    }
    client.close();
  }
  if (chrome.child) await stopChild(chrome.child);
  if (chrome.profileDirectory) await removeTemporaryProfile(chrome.profileDirectory);
}

module.exports = {
  closeBrowser,
  removeTemporaryProfile,
  startChrome,
  stopChild,
};
