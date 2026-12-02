/*
 * Storefront presenter bar: hide/show toggle and current-page marker.
 * The remembered state is applied earlier by common.js, so this script only
 * wires the controls. Classic script, no modules.
 */
(function () {
  'use strict';

  var demo = window.MerchantDemo;
  var bar = document.getElementById('presenter-bar');
  if (!demo || !bar) return;

  var toggle = bar.querySelector('.presenter-toggle');
  var reveal = document.querySelector('.presenter-reveal');

  function isHidden() {
    return document.documentElement.classList.contains('presenter-bar-hidden');
  }

  function sync() {
    var hidden = isHidden();
    if (toggle) {
      toggle.setAttribute('aria-expanded', hidden ? 'false' : 'true');
      toggle.textContent = hidden ? 'Show bar' : 'Hide bar';
    }
  }

  function setHidden(hidden) {
    demo.setPresenterBarHidden(document, hidden, window);
    sync();
    // Keep keyboard focus on a visible control after the bar disappears.
    if (hidden && reveal) reveal.focus();
    if (!hidden && toggle) toggle.focus();
  }

  if (toggle) {
    toggle.addEventListener('click', function () {
      setHidden(!isHidden());
    });
  }
  if (reveal) {
    reveal.addEventListener('click', function () {
      setHidden(false);
    });
  }

  // "What's happening" exists only on storefront pages (the layout passes the flag). It opens the shared drawer, and is inert on console pages.
  var narration = bar.querySelector('[data-narration-toggle]');
  if (narration && window.location.pathname.indexOf('/demo') !== 0) {
    narration.addEventListener('click', function () {
      if (window.MerchantNarration) window.MerchantNarration.toggle();
    });
  }

  // The storefront link is current on every shop page, not only on "/".
  var links = bar.querySelectorAll('a[href]');
  var inConsole = window.location.pathname.indexOf('/demo') === 0;
  for (var index = 0; index < links.length; index += 1) {
    var link = links[index];
    if (link.pathname === window.location.pathname) {
      link.setAttribute('aria-current', 'page');
    } else if (link.getAttribute('href') === '/' && !inConsole) {
      link.setAttribute('aria-current', 'true');
    }
  }

  sync();
})();
