/*
 * "What's happening" drawer for the storefront checkout. Presenter only: it is
 * closed by default and opened from the presenter bar. Classic script, no
 * modules. It exposes window.MerchantNarration.
 *
 * Steps come only from storefront-payment.js, which reports real events. This
 * file never invents a step. A payment page starts a fresh log on load; other
 * pages show the last log read-only. Everything is kept in sessionStorage, so
 * the log survives the redirect to order confirmation within the same tab.
 */
(function (root) {
  'use strict';

  var OPEN_KEY = 'merchantCo.narrationOpen';
  var LOG_KEY = 'merchantCo.narrationLog';
  // The same key as the console's Business/Technical choice (common.js), so one choice follows the presenter.
  var DETAIL_KEY = 'merchantCo.consoleView';
  var DETAILS = ['business', 'technical'];
  var DEFAULT_DETAIL = 'business';
  var KINDS = ['done', 'success', 'error', 'info'];
  var MAX_STEPS = 30;
  var MAX_TEXT = 300;

  var doc = root.document;
  var memory = { log: null, open: null, detail: null };

  function storage() {
    try { return root.sessionStorage || null; } catch (error) { return null; }
  }

  // Blocked storage only means the log is not kept across pages; the in-memory copy still works on this page.
  function read(key, memoryKey) {
    var store = storage();
    try { if (store) return store.getItem(key); } catch (error) { /* fall back to memory */ }
    return memory[memoryKey];
  }

  function write(key, memoryKey, value) {
    var store = storage();
    memory[memoryKey] = value;
    try { if (store) store.setItem(key, value); } catch (error) { /* not remembered */ }
  }

  function text(value, limit) {
    return String(value == null ? '' : value).slice(0, limit || MAX_TEXT);
  }

  function readLog() {
    var raw = read(LOG_KEY, 'log');
    var parsed;
    try { parsed = raw ? JSON.parse(raw) : []; } catch (error) { parsed = []; }
    return Array.isArray(parsed) ? parsed.slice(-MAX_STEPS) : [];
  }

  function writeLog(steps) {
    write(LOG_KEY, 'log', JSON.stringify(steps.slice(-MAX_STEPS)));
  }

  function detail() {
    var stored = read(DETAIL_KEY, 'detail');
    return DETAILS.indexOf(stored) >= 0 ? stored : DEFAULT_DETAIL;
  }

  function isOpen() {
    return read(OPEN_KEY, 'open') === 'open';
  }

  function $(id) { return doc && doc.getElementById ? doc.getElementById(id) : null; }

  function toggles() {
    return doc && doc.querySelectorAll ? doc.querySelectorAll('[data-narration-toggle]') : [];
  }

  function formatTime(at) {
    var date = new Date(at);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function element(tag, className, content) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  function render() {
    var drawer = $('narration-drawer');
    var list = $('narration-steps');
    if (!drawer || !list) return;
    var steps = readLog();
    var writable = drawer.getAttribute('data-writable') === 'true';
    list.replaceChildren();
    steps.forEach(function (step, index) {
      // The newest "info" step is the current one (blue). Once a later step exists it reads as done.
      var current = step.kind === 'info' && index === steps.length - 1;
      var kind = step.kind === 'info' && !current ? 'done' : step.kind;
      var item = element('li', 'narration-step is-' + kind + (current ? ' is-current' : ''));
      var marker = element('span', 'narration-marker', String(index + 1));
      marker.setAttribute('aria-hidden', 'true');
      var body = element('div', 'narration-body');
      body.appendChild(element('p', 'narration-title', step.title));
      body.appendChild(element('p', 'narration-business', step.business));
      if (step.technical) body.appendChild(element('p', 'narration-technical', step.technical));
      var time = element('time', 'narration-time', formatTime(step.at));
      if (step.at) time.setAttribute('datetime', step.at);
      item.appendChild(marker);
      item.appendChild(body);
      item.appendChild(time);
      list.appendChild(item);
    });
    var empty = $('narration-empty');
    if (empty) {
      empty.hidden = steps.length > 0;
      empty.textContent = writable
        ? 'Steps appear here as the payment runs.'
        : 'No payment steps yet. Open a device, the basket or a plan to start one.';
    }
    var clear = $('narration-clear');
    if (clear) clear.hidden = !writable || steps.length === 0;
  }

  // Keeps the newest step in view while the panel is open. Reduced motion gets an instant move.
  function revealLatest() {
    var drawer = $('narration-drawer');
    var list = $('narration-steps');
    var items = list ? list.children : [];
    var latest = items.length ? items[items.length - 1] : null;
    if (!drawer || drawer.hidden || !latest) return;
    var top = Math.max(0, (latest.offsetTop || 0) - 8);
    var reduce = Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (drawer.scrollTo) drawer.scrollTo({ top: top, behavior: reduce ? 'auto' : 'smooth' });
    else drawer.scrollTop = top;
  }

  function setDetail(value) {
    var choice = DETAILS.indexOf(value) >= 0 ? value : DEFAULT_DETAIL;
    write(DETAIL_KEY, 'detail', choice);
    var drawer = $('narration-drawer');
    if (drawer) drawer.setAttribute('data-detail', choice);
    var buttons = doc && doc.querySelectorAll ? doc.querySelectorAll('[data-narration-detail]') : [];
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].setAttribute('aria-pressed', buttons[index].getAttribute('data-narration-detail') === choice ? 'true' : 'false');
    }
    // The same choice switches the page's Business and Technical lines (common.js), so the shop and the drawer change together.
    var shared = root.MerchantDemo;
    if (shared && typeof shared.setAudience === 'function') shared.setAudience(doc, choice, root);
    return choice;
  }

  function applyOpen(open) {
    var drawer = $('narration-drawer');
    if (drawer) drawer.hidden = !open;
    var list = toggles();
    for (var index = 0; index < list.length; index += 1) list[index].setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function open() {
    write(OPEN_KEY, 'open', 'open');
    applyOpen(true);
    var heading = $('narration-heading');
    if (heading && heading.focus) heading.focus();
    return true;
  }

  // Escape and the close button return focus to the toggle; a programmatic close leaves focus where it is.
  function close(returnFocus) {
    write(OPEN_KEY, 'open', 'closed');
    applyOpen(false);
    var list = toggles();
    if (returnFocus && list.length && list[0].focus) list[0].focus();
    return false;
  }

  function toggle() {
    return isOpen() ? close(true) : open();
  }

  // The one entry point. Storefront code calls it for each real event:
  // step({ title, business, technical, kind }).
  function step(input) {
    if (!input || typeof input !== 'object') return null;
    var kind = KINDS.indexOf(input.kind) >= 0 ? input.kind : 'done';
    var entry = {
      title: text(input.title, 80),
      business: text(input.business),
      technical: text(input.technical),
      kind: kind,
      at: new Date().toISOString(),
    };
    writeLog(readLog().concat([entry]));
    render();
    revealLatest();
    return entry;
  }

  function clear() {
    writeLog([]);
    render();
  }

  function init() {
    var drawer = $('narration-drawer');
    if (!drawer) return;
    // Storefront payment pages (the ones with a payment container) start a fresh log. The attribute is set here, before render.
    var writable = Boolean(doc.querySelector && doc.querySelector('[data-storefront-payment]'));
    drawer.setAttribute('data-writable', writable ? 'true' : 'false');
    if (writable) writeLog([]);
    setDetail(detail());
    applyOpen(isOpen());
    render();

    var closeButton = doc.querySelector('[data-narration-close]');
    // A mouse click on Close leaves focus where the browser puts it. Returning focus to the toggle would draw its focus ring for a mouse user.
    // The keyboard (Enter or Space, detail 0) and Escape still return focus to the toggle.
    if (closeButton) closeButton.addEventListener('click', function (event) { close(!(event && event.detail > 0)); });
    var clearButton = $('narration-clear');
    if (clearButton) clearButton.addEventListener('click', clear);
    var buttons = doc.querySelectorAll('[data-narration-detail]');
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].addEventListener('click', function (event) {
        setDetail(event.currentTarget.getAttribute('data-narration-detail'));
      });
    }
    doc.addEventListener('keydown', function (event) {
      if ((event.key === 'Escape' || event.key === 'Esc') && isOpen()) close(true);
    });
  }

  root.MerchantNarration = {
    step: step,
    clear: clear,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    setDetail: setDetail,
    readLog: readLog,
    init: init,
  };

  if (doc && doc.readyState !== 'loading') init();
  else if (doc && doc.addEventListener) doc.addEventListener('DOMContentLoaded', init);
})(typeof window !== 'undefined' ? window : globalThis);
