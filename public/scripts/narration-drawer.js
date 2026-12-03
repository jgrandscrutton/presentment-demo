/*
 * "What's happening" panel for the storefront checkout. Presenter only: it is
 * closed by default and opened from the presenter bar. Classic script, no
 * modules. It exposes window.MerchantNarration.
 *
 * Steps come only from the storefront scripts, which report real events. This
 * file never invents a step. A step may carry an endpoint and a request and
 * response; those are shown in Technical view only, and are redacted here too.
 * The stage tracker at the top shows where the shopper is in the journey.
 *
 * The journey lasts across page loads. A payment page starts a fresh log and
 * stage only when no journey is stored, or when the stored one finished
 * (its stage is confirmation). Other pages show the stored journey read-only.
 * Clear resets it by hand. Everything is kept in sessionStorage, so the journey
 * survives the redirects within the same tab.
 */
(function (root) {
  'use strict';

  var OPEN_KEY = 'merchantCo.narrationOpen';
  var LOG_KEY = 'merchantCo.narrationLog';
  var STAGE_KEY = 'merchantCo.narrationStage';
  // The same key as the console's Business/Technical choice (common.js), so one choice follows the presenter.
  var DETAIL_KEY = 'merchantCo.consoleView';
  var DETAILS = ['business', 'technical'];
  var DEFAULT_DETAIL = 'business';
  var KINDS = ['done', 'success', 'error', 'info'];
  // The tracker contract. Keys are fixed; labels are what the presenter reads.
  var STAGES = [
    { key: 'product', label: 'Product' },
    { key: 'basket', label: 'Basket' },
    { key: 'checkout', label: 'Checkout' },
    { key: 'payment-details', label: 'Payment details' },
    { key: 'authentication', label: '3D Secure' },
    { key: 'authorisation', label: 'Authorisation' },
    { key: 'confirmation', label: 'Confirmation' },
  ];
  var MAX_STEPS = 30;
  var MAX_TEXT = 300;
  var MAX_LABEL = 120;
  var MAX_JSON = 4000;

  var doc = root.document;
  var memory = { log: null, open: null, detail: null, stage: null };
  // Which steps have their Technical details expanded. Kept in memory for the page, keyed by step time.
  var expandedSteps = [];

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

  // ---- Redaction ----------------------------------------------------------
  // Callers redact what they send. step() runs the same rules again, so a raw value cannot reach the panel by accident.
  // Rules are applied to values under a known key, and to any matching text.

  var NOT_EMAIL_CHARS = '\\s@\'"<>,;:()\\[\\]{}';
  var EMAIL = new RegExp('([^' + NOT_EMAIL_CHARS + '])[^' + NOT_EMAIL_CHARS + ']*@([A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,})', 'g');
  var NONCE_IN_TEXT = /\btoken[a-z]*_[A-Za-z0-9_-]{8,}/g;
  var CARD_IN_TEXT = /\b(?:\d[ -]?){12,18}\d\b/g;
  var CLIENT_TOKEN_IN_TEXT = /^eyJ[A-Za-z0-9+/=_-]{100,}$/;

  function groupDigits(number) {
    return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  // "tokencc_…4f2a": the token family and the last four characters only.
  function maskNonce(value) {
    var sample = String(value);
    if (sample.charAt(0) === '[') return sample;
    var family = sample.match(/^(token[a-z]*)_/);
    return (family ? family[1] : 'nonce') + '_…' + sample.slice(-4);
  }

  function clientTokenLabel(value) {
    var sample = String(value);
    if (sample.charAt(0) === '[') return sample;
    return '[client token, ' + groupDigits(sample.length) + ' characters]';
  }

  // "t***@example.com": the first letter and the domain.
  function maskEmail(value) {
    return String(value).replace(EMAIL, '$1***@$2');
  }

  // Only the BIN (first six) and the last four digits are kept.
  function maskCardNumber(value) {
    var digits = String(value).replace(/\D/g, '');
    if (digits.length < 13) return String(value);
    return digits.slice(0, 6) + '******' + digits.slice(-4);
  }

  function fixedLabel(label) {
    return function () { return label; };
  }

  var KEY_RULES = [
    { test: /^(nonce|paymentMethodNonce|payment_method_nonce|paymentNonce)$/i, mask: maskNonce },
    { test: /^(clientToken|client_token)$/i, mask: clientTokenLabel },
    { test: /^(deviceData|device_data)$/i, mask: fixedLabel('[device data collected]') },
    { test: /^(email|payerEmail|payer_email|customerEmail)$/i, mask: maskEmail },
    { test: /^(cvv|cvc|cvv2|securityCode|security_code)$/i, mask: fixedLabel('[not shown]') },
    { test: /^(number|cardNumber|card_number)$/i, mask: maskCardNumber },
  ];

  function keyRule(key) {
    for (var index = 0; index < KEY_RULES.length; index += 1) {
      if (KEY_RULES[index].test.test(key)) return KEY_RULES[index];
    }
    return null;
  }

  function redactText(value) {
    var sample = String(value == null ? '' : value);
    if (CLIENT_TOKEN_IN_TEXT.test(sample)) return clientTokenLabel(sample);
    return sample
      .replace(NONCE_IN_TEXT, maskNonce)
      .replace(EMAIL, '$1***@$2')
      .replace(CARD_IN_TEXT, function (run) {
        var digits = run.replace(/\D/g, '');
        return digits.length >= 13 && digits.length <= 19 ? maskCardNumber(digits) : run;
      });
  }

  function redactValue(value, depth) {
    var level = depth || 0;
    if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value === 'string') return redactText(value);
    if (level > 8) return '[nested]';
    if (Array.isArray(value)) {
      return value.map(function (item) { return redactValue(item, level + 1); });
    }
    if (typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (key) {
        var rule = keyRule(key);
        var item = value[key];
        out[key] = rule && (typeof item === 'string' || typeof item === 'number')
          ? rule.mask(item)
          : redactValue(item, level + 1);
      });
      return out;
    }
    return undefined;
  }

  // ---- Stored log and stage -----------------------------------------------

  function readLog() {
    var raw = read(LOG_KEY, 'log');
    var parsed;
    try { parsed = raw ? JSON.parse(raw) : []; } catch (error) { parsed = []; }
    return Array.isArray(parsed) ? parsed.slice(-MAX_STEPS) : [];
  }

  function writeLog(steps) {
    write(LOG_KEY, 'log', JSON.stringify(steps.slice(-MAX_STEPS)));
  }

  function stageIndex(key) {
    for (var index = 0; index < STAGES.length; index += 1) {
      if (STAGES[index].key === key) return index;
    }
    return -1;
  }

  function readStage() {
    var raw = read(STAGE_KEY, 'stage');
    var parsed;
    try { parsed = raw ? JSON.parse(raw) : null; } catch (error) { parsed = null; }
    if (!parsed || typeof parsed !== 'object') return { current: null, skipped: [] };
    var skipped = Array.isArray(parsed.skipped)
      ? parsed.skipped.filter(function (key) { return stageIndex(key) >= 0; })
      : [];
    return { current: stageIndex(parsed.current) >= 0 ? parsed.current : null, skipped: skipped };
  }

  function writeStage(stage) {
    write(STAGE_KEY, 'stage', JSON.stringify(stage));
  }

  // Moves the tracker without redrawing. Skipped stages are kept unless a new list is given.
  function moveStage(key, options) {
    if (stageIndex(key) < 0) return null;
    var given = options && Array.isArray(options.skipped) ? options.skipped : null;
    var source = given || readStage().skipped;
    var skipped = source.filter(function (item) { return stageIndex(item) >= 0 && item !== key; });
    var stage = { current: key, skipped: skipped };
    writeStage(stage);
    return stage;
  }

  // A payment page starts a fresh journey when none is stored (no steps and no stage), or when the stored one
  // finished (its stage is confirmation). Otherwise the device, basket and checkout pages carry it on.
  function startsFreshJourney() {
    var stage = readStage();
    if (stage.current === 'confirmation') return true;
    return readLog().length === 0 && stage.current === null;
  }

  function resetJourney() {
    writeLog([]);
    writeStage({ current: null, skipped: [] });
  }

  function jsonText(value) {
    var output;
    try { output = JSON.stringify(value, null, 2); } catch (error) { output = undefined; }
    if (output === undefined) output = String(value);
    return output.length > MAX_JSON ? output.slice(0, MAX_JSON) + '\n…' : output;
  }

  function $(id) { return doc && doc.getElementById ? doc.getElementById(id) : null; }

  function toggles() {
    return doc && doc.querySelectorAll ? doc.querySelectorAll('[data-narration-toggle]') : [];
  }

  function detail() {
    var stored = read(DETAIL_KEY, 'detail');
    return DETAILS.indexOf(stored) >= 0 ? stored : DEFAULT_DETAIL;
  }

  function isOpen() {
    return read(OPEN_KEY, 'open') === 'open';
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

  // ---- Drawing ------------------------------------------------------------

  function renderStages(stage) {
    var list = $('narration-stage-list');
    if (!list) return;
    var currentIndex = stage.current ? stageIndex(stage.current) : -1;
    list.replaceChildren();
    STAGES.forEach(function (item, index) {
      var skipped = index !== currentIndex && stage.skipped.indexOf(item.key) >= 0;
      var state = index === currentIndex ? 'current' : skipped ? 'skipped' : currentIndex > index ? 'done' : 'pending';
      var node = element('li', 'narration-stage is-' + state);
      if (index === currentIndex) node.setAttribute('aria-current', 'step');
      node.appendChild(element('span', 'narration-stage-name', item.label));
      if (skipped) node.appendChild(element('span', 'narration-stage-note', 'skipped'));
      list.appendChild(node);
    });
  }

  function copyText(value, button) {
    var clipboard = root.navigator && root.navigator.clipboard;
    var reset = function () { button.textContent = 'Copy'; };
    if (!clipboard || !clipboard.writeText) {
      button.textContent = 'Copy unavailable';
      if (root.setTimeout) root.setTimeout(reset, 1500);
      return;
    }
    clipboard.writeText(value).then(function () {
      button.textContent = 'Copied';
      if (root.setTimeout) root.setTimeout(reset, 1500);
    }, function () {
      button.textContent = 'Copy failed';
      if (root.setTimeout) root.setTimeout(reset, 1500);
    });
  }

  function jsonPanel(label, value) {
    var panel = element('div', 'narration-json');
    var head = element('div', 'narration-json-head');
    head.appendChild(element('span', 'narration-json-label', label));
    var body = jsonText(value);
    var copy = element('button', 'narration-copy', 'Copy');
    copy.setAttribute('type', 'button');
    copy.setAttribute('aria-label', 'Copy the ' + label.toLowerCase() + ' JSON');
    copy.addEventListener('click', function () { copyText(body, copy); });
    head.appendChild(copy);
    panel.appendChild(head);
    panel.appendChild(element('pre', 'narration-pre', body));
    return panel;
  }

  // Technical view only: the endpoint, then the redacted request and response.
  function rawBlock(step) {
    var block = element('details', 'narration-raw');
    block.appendChild(element('summary', null, 'Endpoint, request and response'));
    if (step.endpoint) block.appendChild(element('p', 'narration-endpoint', step.endpoint));
    if (step.request !== undefined) block.appendChild(jsonPanel('Request', step.request));
    if (step.response !== undefined) block.appendChild(jsonPanel('Response', step.response));
    return block;
  }

  // The 3D Secure comparison: what the scenario expected next to what Braintree returned.
  function comparison(step) {
    var box = element('div', 'narration-compare');
    var pairs = element('dl', 'narration-pairs');
    if (step.expected) {
      pairs.appendChild(element('dt', null, 'Expected'));
      pairs.appendChild(element('dd', null, step.expected));
    }
    if (step.returned) {
      pairs.appendChild(element('dt', null, 'Braintree returned'));
      pairs.appendChild(element('dd', null, step.returned));
    }
    box.appendChild(pairs);
    if (step.expected && step.returned && step.expected !== step.returned) {
      box.appendChild(element('p', 'narration-differ', 'They differ. The store follows what Braintree returned.'));
    }
    return box;
  }

  function renderStep(step, index, count) {
    // A Technical-only step has no Business wording, so Business view leaves it out altogether.
    if (step.technicalOnly && detail() !== 'technical') return null;
    // The newest "info" step is the current one (blue). Once a later step exists it reads as done.
    var current = step.kind === 'info' && index === count - 1;
    var kind = step.kind === 'info' && !current ? 'done' : step.kind;
    var item = element('li', 'narration-step is-' + kind + (current ? ' is-current' : ''));
    var marker = element('span', 'narration-marker', String(index + 1));
    marker.setAttribute('aria-hidden', 'true');
    var body = element('div', 'narration-body');
    body.appendChild(element('p', 'narration-title', step.title));
    body.appendChild(element('p', 'narration-business', step.business));
    if (step.technical) body.appendChild(element('p', 'narration-technical', step.technical));
    if (step.expected || step.returned) body.appendChild(comparison(step));
    if (step.endpoint || step.request !== undefined || step.response !== undefined) {
      var raw = rawBlock(step);
      raw.open = expandedSteps.indexOf(step.at) >= 0;
      raw.addEventListener('toggle', function () {
        var position = expandedSteps.indexOf(step.at);
        if (raw.open && position < 0) expandedSteps.push(step.at);
        if (!raw.open && position >= 0) expandedSteps.splice(position, 1);
      });
      body.appendChild(raw);
    }
    var time = element('time', 'narration-time', formatTime(step.at));
    if (step.at) time.setAttribute('datetime', step.at);
    item.appendChild(marker);
    item.appendChild(body);
    item.appendChild(time);
    return item;
  }

  // Keeps the newest step in view while the panel is open. The stage tracker is sticky at the top, so the step
  // is placed below it. Reduced motion gets an instant move.
  function revealLatest() {
    var drawer = $('narration-drawer');
    var list = $('narration-steps');
    var items = list ? list.children : [];
    var latest = items.length ? items[items.length - 1] : null;
    if (!drawer || drawer.hidden || !latest) return;
    var tracker = drawer.querySelector ? drawer.querySelector('.narration-stages') : null;
    var top = Math.max(0, (latest.offsetTop || 0) - (tracker ? tracker.offsetHeight : 0) - 8);
    var reduce = Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (drawer.scrollTo) drawer.scrollTo({ top: top, behavior: reduce ? 'auto' : 'smooth' });
    else drawer.scrollTop = top;
  }

  function render() {
    var drawer = $('narration-drawer');
    var list = $('narration-steps');
    if (!drawer || !list) return;
    renderStages(readStage());
    var steps = readLog();
    var writable = drawer.getAttribute('data-writable') === 'true';
    list.replaceChildren();
    steps.forEach(function (step, index) {
      var item = renderStep(step, index, steps.length);
      if (item) list.appendChild(item);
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

  // ---- Panel state --------------------------------------------------------

  function setDetail(value) {
    var choice = DETAILS.indexOf(value) >= 0 ? value : DEFAULT_DETAIL;
    write(DETAIL_KEY, 'detail', choice);
    var drawer = $('narration-drawer');
    if (drawer) drawer.setAttribute('data-detail', choice);
    var buttons = doc && doc.querySelectorAll ? doc.querySelectorAll('[data-narration-detail]') : [];
    for (var index = 0; index < buttons.length; index += 1) {
      buttons[index].setAttribute('aria-pressed', buttons[index].getAttribute('data-narration-detail') === choice ? 'true' : 'false');
    }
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

  // ---- The API ------------------------------------------------------------

  // The one entry point for a real event. Optional: stage (moves the tracker), endpoint, request, response,
  // and expected and returned (plain words such as 'Pass' or 'Fail', shown side by side).
  function step(input) {
    if (!input || typeof input !== 'object') return null;
    var entry = {
      title: text(redactText(input.title), 80),
      business: text(redactText(input.business)),
      technical: text(redactText(input.technical)),
      kind: KINDS.indexOf(input.kind) >= 0 ? input.kind : 'done',
      at: new Date().toISOString(),
    };
    if (input.endpoint) entry.endpoint = text(redactText(input.endpoint), MAX_LABEL);
    if (input.request !== undefined) entry.request = redactValue(input.request);
    if (input.response !== undefined) entry.response = redactValue(input.response);
    // A Technical-only step is kept in the log, and Business view hides it (see renderStep).
    if (input.technicalOnly === true) entry.technicalOnly = true;
    if (input.expected) entry.expected = text(redactText(input.expected), MAX_LABEL);
    // P2 sends the Braintree result as `actual`; `returned` is the same field.
    var returned = input.returned !== undefined ? input.returned : input.actual;
    if (returned) entry.returned = text(redactText(returned), MAX_LABEL);
    writeLog(readLog().concat([entry]));
    if (stageIndex(input.stage) >= 0) moveStage(input.stage);
    render();
    revealLatest();
    return entry;
  }

  // Moves the tracker to a stage. Pass skipped stage keys to mark them as skipped (for example, Express checkout).
  function setStage(key, options) {
    var stage = moveStage(key, options);
    render();
    return stage;
  }

  function clear() {
    resetJourney();
    render();
  }

  function init() {
    var drawer = $('narration-drawer');
    if (!drawer) return;
    // Storefront payment pages (the ones with a payment container) may start a fresh journey. The attribute is set here, before render.
    var writable = Boolean(doc.querySelector && doc.querySelector('[data-storefront-payment]'));
    drawer.setAttribute('data-writable', writable ? 'true' : 'false');
    if (writable && startsFreshJourney()) resetJourney();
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
        render();
      });
    }
    doc.addEventListener('keydown', function (event) {
      if ((event.key === 'Escape' || event.key === 'Esc') && isOpen()) close(true);
    });
  }

  root.MerchantNarration = {
    step: step,
    setStage: setStage,
    redact: function (value) { return redactValue(value, 0); },
    clear: clear,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen,
    setDetail: setDetail,
    readLog: readLog,
    readStage: readStage,
    init: init,
  };

  if (doc && doc.readyState !== 'loading') init();
  else if (doc && doc.addEventListener) doc.addEventListener('DOMContentLoaded', init);
})(typeof window !== 'undefined' ? window : globalThis);
