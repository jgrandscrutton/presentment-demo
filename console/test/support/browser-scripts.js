'use strict';

// Test-only browser harness for the classic scripts under public/. Each page's scripts run
// in one vm context, in the order console/head and the page templates load them, so the
// shared console scripts define their globals before the page script uses them.
// It also builds the fetch() responses those scripts read.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC_DIRECTORY = path.join(__dirname, '..', '..', 'public');

// Loaded by every console page before its own script.
const CONSOLE_SHARED_SCRIPTS = ['scripts/console/common.js', 'scripts/console/labels.js'];

function readPublicScript(file) {
  return fs.readFileSync(path.join(PUBLIC_DIRECTORY, file), 'utf8');
}

// Runs the public scripts in order inside a new context built from the globals, and returns that context.
function runPublicScripts(globals, files) {
  const context = vm.createContext(globals);
  for (const file of files) {
    vm.runInContext(readPublicScript(file), context, { filename: path.basename(file) });
  }
  return context;
}

// The response a fetch() stub returns. With readable: false, json() throws the way an
// unparseable body does.
function jsonResponse(status, payload, { readable = true } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (!readable) throw new SyntaxError('unreadable response');
      return structuredClone(payload);
    },
  };
}

module.exports = { CONSOLE_SHARED_SCRIPTS, readPublicScript, runPublicScripts, jsonResponse };
