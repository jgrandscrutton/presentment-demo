/*
 * Shared browser code for the Merchant & Co. demo (console and storefront
 * presenter bar). A classic script with no module syntax: it exposes one
 * global, window.MerchantDemo, and runs without a DOM too (tests load it with
 * node:vm). The audience choice and the presenter bar choice both last for the
 * browser session (sessionStorage). Both fall back to memory when the browser
 * blocks storage. It also wires the presenter notes panel, the console's tab
 * name and the console's way back to the storefront tab.
 */
(function (root) {
  'use strict';

  var AUDIENCE_KEY = 'merchantCo.consoleView';
  var PRESENTER_BAR_KEY = 'merchantCo.presenterBar';
  var STOREFRONT_PATH_KEY = 'merchantCo.storefrontPath';
  var AUDIENCES = ['business', 'technical'];
  var DEFAULT_AUDIENCE = 'business';
  var HIDDEN_CLASS = 'presenter-bar-hidden';
  var CONSOLE_WINDOW_NAME = 'merchant-console';
  var NOTES_ID = 'presenter-notes';

  var memory = {};

  // Both choices last for this browser session only, so a new session starts on
  // Business with the presenter bar shown, even if an older store says otherwise.
  function storageFor(target) {
    try {
      return (target && target.sessionStorage) || null;
    } catch (error) {
      return null;
    }
  }

  function readSetting(target, key) {
    var storage = storageFor(target);
    try {
      if (storage) return storage.getItem(key);
    } catch (error) {
      // Fall through to the in-memory copy when storage is blocked.
    }
    return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
  }

  function writeSetting(target, key, value) {
    var storage = storageFor(target);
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

  // Presenter notes: one fixed panel on every console page. The Presenter
  // menu button opens it in place, the close button and Escape close it, and
  // focus goes back to the button. The #presenter-notes hash opens it on load
  // and on hashchange; closing clears the hash, so the next open works.
  function bindPresenterNotes(doc, target) {
    if (!doc || !doc.getElementById) return;
    var panel = doc.getElementById(NOTES_ID);
    if (!panel) return;
    var openers = doc.querySelectorAll ? doc.querySelectorAll('[aria-controls="' + NOTES_ID + '"]') : [];
    var closeButton = doc.getElementById(NOTES_ID + '-close');
    var returnFocusTo = null;

    var hashIsNotes = function () {
      return Boolean(target && target.location && target.location.hash === '#' + NOTES_ID);
    };
    var setExpanded = function (expanded) {
      for (var index = 0; index < openers.length; index += 1) {
        openers[index].setAttribute('aria-expanded', expanded ? 'true' : 'false');
      }
    };
    // The opener sits in the Presenter disclosure, which closes when the item is
    // chosen, so focus returns to that disclosure's summary, which stays visible.
    var focusTargetFor = function (opener) {
      var menu = opener && opener.closest ? opener.closest('details') : null;
      var summary = menu && menu.querySelector ? menu.querySelector('summary') : null;
      return summary || opener || null;
    };
    var openNotes = function (opener) {
      returnFocusTo = focusTargetFor(opener);
      panel.hidden = false;
      setExpanded(true);
      if (panel.focus) panel.focus();
    };
    var closeNotes = function () {
      panel.hidden = true;
      setExpanded(false);
      if (hashIsNotes() && target.history && target.history.replaceState) {
        target.history.replaceState(null, '', target.location.pathname + target.location.search);
      }
      var opener = returnFocusTo;
      returnFocusTo = null;
      if (opener && opener.focus) opener.focus();
    };
    var syncWithHash = function () {
      if (hashIsNotes() && panel.hidden) openNotes(null);
    };

    for (var index = 0; index < openers.length; index += 1) {
      openers[index].addEventListener('click', function (event) {
        var button = event.currentTarget;
        var menu = button.closest ? button.closest('details') : null;
        if (menu) menu.removeAttribute('open');
        openNotes(button);
      });
    }
    if (closeButton) closeButton.addEventListener('click', closeNotes);
    doc.addEventListener('keydown', function (event) {
      if ((event.key === 'Escape' || event.key === 'Esc') && !panel.hidden) closeNotes();
    });
    if (target && target.addEventListener) target.addEventListener('hashchange', syncWithHash);
    syncWithHash();
  }

  // The console names its window only when it has the storefront return link.
  // common.js also loads on storefront pages, which name their own window.
  function nameConsoleWindow(doc, target) {
    if (!target || !doc || !doc.querySelector) return;
    if (!doc.querySelector('[data-storefront-return]')) return;
    target.name = CONSOLE_WINDOW_NAME;
  }

  // A stored storefront path is used only when it names a page on this site,
  // outside the console, the API and the health check. Anything else is '/'.
  var NOT_STOREFRONT_PATH = /^\/(?:demo|api|health)(?:\/|$)/i;
  var CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
  function safeStorefrontPath(value, target) {
    if (typeof value !== 'string' || value.charAt(0) !== '/') return '/';
    if (value.charAt(1) === '/') return '/';
    // URL parsing drops tabs and newlines, so '/' + tab + '/evil' would become '//evil'.
    if (CONTROL_OR_BACKSLASH.test(value)) return '/';
    var origin = target && target.location && target.location.origin ? target.location.origin : 'http://localhost';
    var UrlConstructor = target && target.URL;
    if (!UrlConstructor) return '/';
    var url;
    try {
      url = new UrlConstructor(value, origin);
    } catch (error) {
      return '/';
    }
    if (url.origin !== origin) return '/';
    if (NOT_STOREFRONT_PATH.test(url.pathname)) return '/';
    return url.pathname + url.search;
  }

  function storedStorefrontPath(target) {
    try {
      var storage = target && target.localStorage;
      return storage ? storage.getItem(STOREFRONT_PATH_KEY) : null;
    } catch (error) {
      return null;
    }
  }

  function refreshStorefrontLinks(doc, target) {
    if (!doc || !doc.querySelectorAll) return;
    var links = doc.querySelectorAll('[data-storefront-return]');
    var href = safeStorefrontPath(storedStorefrontPath(target), target);
    for (var index = 0; index < links.length; index += 1) {
      links[index].setAttribute('href', href);
    }
  }

  // The console's "Storefront" link reopens the last storefront page. The href
  // is refreshed on load, on click (before the browser follows it) and when
  // another tab records a new page.
  function bindStorefrontReturn(doc, target) {
    if (!doc || !doc.querySelectorAll) return;
    refreshStorefrontLinks(doc, target);
    if (doc.addEventListener) {
      doc.addEventListener('click', function (event) {
        var clicked = event.target;
        if (clicked && clicked.closest && clicked.closest('[data-storefront-return]')) {
          refreshStorefrontLinks(doc, target);
        }
      });
    }
    if (target && target.addEventListener) {
      target.addEventListener('storage', function (event) {
        if (!event || event.key === null || event.key === STOREFRONT_PATH_KEY) {
          refreshStorefrontLinks(doc, target);
        }
      });
    }
  }

  var api = {
    AUDIENCE_KEY: AUDIENCE_KEY,
    AUDIENCES: AUDIENCES.slice(),
    CONSOLE_WINDOW_NAME: CONSOLE_WINDOW_NAME,
    DEFAULT_AUDIENCE: DEFAULT_AUDIENCE,
    PRESENTER_BAR_KEY: PRESENTER_BAR_KEY,
    STOREFRONT_PATH_KEY: STOREFRONT_PATH_KEY,
    applyAudience: applyAudience,
    applyPresenterBarState: applyPresenterBarState,
    applyStoredState: applyStoredState,
    bindAudienceSwitch: bindAudienceSwitch,
    getAudience: getAudience,
    isPresenterBarHidden: isPresenterBarHidden,
    safeStorefrontPath: function (value) { return safeStorefrontPath(value, root); },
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
      nameConsoleWindow(doc, root);
      bindStorefrontReturn(doc, root);
      bindPresenterNotes(doc, root);
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
