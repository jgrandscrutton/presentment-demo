/*
 * Shared browser code for the Merchant & Co. demo (console and storefront
 * presenter bar). A classic script with no module syntax: it exposes one
 * global, window.MerchantDemo, and runs without a DOM too (tests load it with
 * node:vm). The audience choice lasts for the browser session (sessionStorage);
 * the presenter bar choice is remembered across visits (localStorage). Both
 * fall back to memory when the browser blocks storage.
 */
(function (root) {
  'use strict';

  var AUDIENCE_KEY = 'merchantCo.consoleView';
  var PRESENTER_BAR_KEY = 'merchantCo.presenterBar';
  var AUDIENCES = ['business', 'technical'];
  var DEFAULT_AUDIENCE = 'business';
  var HIDDEN_CLASS = 'presenter-bar-hidden';

  var memory = {};

  // The audience choice is per session, so a new session starts on Business.
  function storageNameFor(key) {
    return key === AUDIENCE_KEY ? 'sessionStorage' : 'localStorage';
  }

  function storageFor(target, key) {
    try {
      return (target && target[storageNameFor(key)]) || null;
    } catch (error) {
      return null;
    }
  }

  function readSetting(target, key) {
    var storage = storageFor(target, key);
    try {
      if (storage) return storage.getItem(key);
    } catch (error) {
      // Fall through to the in-memory copy when storage is blocked.
    }
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  }

  function writeSetting(target, key, value) {
    var storage = storageFor(target, key);
    memory[key] = value;
    try {
      if (storage) storage.setItem(key, value);
    } catch (error) {
      // Blocked storage only means the choice is not remembered across pages.
    }
  }

  function getAudience(target) {
    var stored = readSetting(target, AUDIENCE_KEY);
    return AUDIENCES.indexOf(stored) >= 0 ? stored : DEFAULT_AUDIENCE;
  }

  function applyAudience(doc, audience) {
    if (!doc || !doc.documentElement) return;
    doc.documentElement.setAttribute('data-audience', audience);
    var options = doc.querySelectorAll ? doc.querySelectorAll('[data-audience-option]') : [];
    for (var index = 0; index < options.length; index += 1) {
      var option = options[index];
      option.setAttribute(
        'aria-pressed',
        option.getAttribute('data-audience-option') === audience ? 'true' : 'false'
      );
    }
  }

  function setAudience(doc, audience, target) {
    if (AUDIENCES.indexOf(audience) < 0) {
      throw new RangeError('Unknown console view: ' + audience);
    }
    writeSetting(target || root, AUDIENCE_KEY, audience);
    applyAudience(doc, audience);
    return audience;
  }

  function isPresenterBarHidden(target) {
    return readSetting(target, PRESENTER_BAR_KEY) === 'hidden';
  }

  function applyPresenterBarState(doc, hidden) {
    if (!doc || !doc.documentElement) return;
    if (hidden) doc.documentElement.classList.add(HIDDEN_CLASS);
    else doc.documentElement.classList.remove(HIDDEN_CLASS);
  }

  function setPresenterBarHidden(doc, hidden, target) {
    writeSetting(target || root, PRESENTER_BAR_KEY, hidden ? 'hidden' : 'shown');
    applyPresenterBarState(doc, hidden);
    return hidden;
  }

  // Runs before first paint (see head.hbs and the presenter bar partial) so
  // a remembered choice never flashes the other view or the bar.
  function applyStoredState(doc, target) {
    applyAudience(doc, getAudience(target));
    applyPresenterBarState(doc, isPresenterBarHidden(target));
  }

  function bindAudienceSwitch(doc, target) {
    if (!doc || !doc.querySelectorAll) return;
    var options = doc.querySelectorAll('[data-audience-option]');
    for (var index = 0; index < options.length; index += 1) {
      options[index].addEventListener('click', function (event) {
        var choice = event.currentTarget.getAttribute('data-audience-option');
        setAudience(doc, choice, target);
      });
    }
    applyAudience(doc, getAudience(target));
  }

  // Header disclosures. The Presenter menu, and the primary Menu on narrow
  // screens, close on Escape (focus returns to the summary) and on any click
  // outside them. The primary Menu is open on wide screens, so it stays open
  // there and is only reset when the screen width changes.
  var WIDE_QUERY = '(min-width: 1116px)';
  function bindConsoleChrome(doc, target) {
    if (!doc || !doc.addEventListener) return;
    var menu = doc.querySelector ? doc.querySelector('.console-menu') : null;
    var query = target && target.matchMedia ? target.matchMedia(WIDE_QUERY) : null;
    var isWide = function () { return Boolean(query && query.matches); };
    var openMenus = function () {
      return doc.querySelectorAll ? doc.querySelectorAll('.presenter-menu[open], .console-menu[open]') : [];
    };
    var closes = function (node) {
      return node.classList.contains('presenter-menu') || !isWide();
    };
    doc.addEventListener('click', function (event) {
      var menus = openMenus();
      for (var index = 0; index < menus.length; index += 1) {
        if (closes(menus[index]) && !menus[index].contains(event.target)) menus[index].removeAttribute('open');
      }
    });
    doc.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' && event.key !== 'Esc') return;
      var menus = openMenus();
      for (var index = 0; index < menus.length; index += 1) {
        if (!closes(menus[index])) continue;
        var summary = menus[index].querySelector('summary');
        menus[index].removeAttribute('open');
        if (summary && summary.focus) summary.focus();
      }
    });
    if (!menu || !query) return;
    var sync = function () {
      if (query.matches) menu.setAttribute('open', '');
      else menu.removeAttribute('open');
    };
    sync();
    if (query.addEventListener) query.addEventListener('change', sync);
  }

  var api = {
    AUDIENCE_KEY: AUDIENCE_KEY,
    AUDIENCES: AUDIENCES.slice(),
    DEFAULT_AUDIENCE: DEFAULT_AUDIENCE,
    PRESENTER_BAR_KEY: PRESENTER_BAR_KEY,
    applyAudience: applyAudience,
    applyPresenterBarState: applyPresenterBarState,
    applyStoredState: applyStoredState,
    bindAudienceSwitch: bindAudienceSwitch,
    getAudience: getAudience,
    isPresenterBarHidden: isPresenterBarHidden,
    setAudience: setAudience,
    setPresenterBarHidden: setPresenterBarHidden,
  };
  root.MerchantDemo = api;

  var doc = root.document;
  if (doc && doc.documentElement) applyStoredState(doc, root);
  if (doc && doc.addEventListener) {
    doc.addEventListener('DOMContentLoaded', function () {
      bindAudienceSwitch(doc, root);
      bindConsoleChrome(doc, root);
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
