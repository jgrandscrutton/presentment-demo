'use strict';

// Stubs for running the console's browser scripts in tests: a fake document, elements
// and storage, and loaders for common.js and a console page.

const { runPublicScripts } = require('./browser-scripts');

const ORIGIN = 'http://merchant.test';

function loadCommonScript(target) {
  return runPublicScripts(target, ['scripts/console/common.js']);
}

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    data,
  };
}

// A small DOM for the shared console script. It records listeners so the
// tests can fire them, and it answers only the selectors common.js asks for.
function elementStub(attributes = {}) {
  const listeners = {};
  const node = {
    attributes: { ...attributes },
    hidden: false,
    focused: 0,
    getAttribute(name) { return Object.hasOwn(node.attributes, name) ? node.attributes[name] : null; },
    setAttribute(name, value) { node.attributes[name] = String(value); },
    removeAttribute(name) { delete node.attributes[name]; },
    hasAttribute(name) { return Object.hasOwn(node.attributes, name); },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, event) { for (const fn of listeners[type] || []) fn(event); },
    focus() { node.focused += 1; },
    closest: () => null,
  };
  return node;
}

function loadConsolePage({ selectors = {}, byId = {}, local = {}, hash = '', pathname = '/demo/log' } = {}) {
  const documentListeners = {};
  const windowListeners = {};
  const doc = {
    documentElement: Object.assign(elementStub(), { classList: { add() {}, remove() {}, contains: () => false } }),
    addEventListener(type, fn) { (documentListeners[type] ||= []).push(fn); },
    fire(type, event) { for (const fn of documentListeners[type] || []) fn(event); },
    querySelector: (selector) => (selectors[selector] || [])[0] || null,
    querySelectorAll: (selector) => selectors[selector] || [],
    getElementById: (id) => byId[id] || null,
  };
  const location = { origin: ORIGIN, pathname, search: '', hash };
  const replaced = [];
  const target = {
    document: doc,
    location,
    URL,
    localStorage: memoryStorage(local),
    sessionStorage: memoryStorage(),
    history: {
      replaceState(_state, _title, url) { replaced.push(url); location.hash = ''; },
    },
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
  };
  const context = loadCommonScript(target);
  return {
    context,
    doc,
    location,
    replaced,
    fireWindow(type, event) { for (const fn of windowListeners[type] || []) fn(event); },
  };
}

module.exports = {
  loadCommonScript,
  memoryStorage,
  elementStub,
  loadConsolePage,
};
