// Storefront header tools: the customer switcher (guest, first-time, returning) and the Merchant console menu.
// Each tool is a disclosure: a button with aria-expanded that shows or hides its menu. The console links open in the console tab.
// Elements marked [data-open-persona-menu] open the customer switcher from elsewhere on the page.
(function () {
  // Tab reuse: the console's "← Storefront" button finds this tab by name and returns to the last storefront page.
  // This runs before the early return below, because remote viewers have no tool groups.
  window.name = 'merchant-storefront';
  // The 404 page is not a place to return to, so it is never recorded.
  const onNotFound = Boolean(document.body && document.body.hasAttribute('data-not-found'));
  if (!onNotFound) {
    try {
      window.localStorage.setItem('merchantCo.storefrontPath', window.location.pathname + window.location.search);
    } catch (error) {
      // Blocked storage only means the console falls back to the home page.
    }
  }

  const groups = Array.from(document.querySelectorAll('[data-tool-group]'));
  if (!groups.length) return;

  const toggleOf = group => group.querySelector('[data-tool-toggle]');
  const menuOf = group => group.querySelector('[data-tool-menu]');

  function setOpen(group, open) {
    toggleOf(group).setAttribute('aria-expanded', String(open));
    menuOf(group).hidden = !open;
  }

  groups.forEach(group => {
    toggleOf(group).addEventListener('click', () => {
      const open = toggleOf(group).getAttribute('aria-expanded') !== 'true';
      groups.forEach(other => { if (other !== group) setOpen(other, false); });
      setOpen(group, open);
    });
  });

  // An opener is outside the tool groups, but its click opens a menu, so the outside-click rule must skip it.
  function isOpener(target) {
    return Boolean(target && typeof target.closest === 'function' && target.closest('[data-open-persona-menu]'));
  }

  // A click anywhere outside a tool closes it.
  document.addEventListener('click', event => {
    if (isOpener(event.target)) return;
    groups.forEach(group => {
      if (!group.contains(event.target)) setOpen(group, false);
    });
  });

  // Escape closes the open tool and returns focus to its button.
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = groups.find(group => toggleOf(group).getAttribute('aria-expanded') === 'true');
    if (!open) return;
    setOpen(open, false);
    toggleOf(open).focus();
  });

  // The customer switcher: choosing a customer applies it on the server, then reloads the page.
  const persona = document.querySelector('[data-persona-group]');
  if (!persona) return;
  const inputs = Array.from(persona.querySelectorAll('input[name="persona"]'));
  const status = persona.querySelector('[data-persona-status]');

  function showStatus(message, isError) {
    status.textContent = message;
    status.classList.toggle('is-error', Boolean(isError));
  }

  function setBusy(busy) {
    inputs.forEach(input => { input.disabled = busy; });
    toggleOf(persona).setAttribute('aria-busy', String(busy));
  }

  async function switchPersona(mode) {
    const current = persona.dataset.current || 'guest';
    if (mode === current) return;
    setBusy(true);
    showStatus('Switching customer…');
    try {
      const response = await fetch('/api/storefront/persona', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof result.error === 'string' ? result.error : result.error?.message;
        throw new Error(message || 'Could not switch customer. Please try again.');
      }
      showStatus('Switched. Reloading…');
      window.location.reload();
    } catch (error) {
      inputs.forEach(input => { input.checked = input.value === current; });
      showStatus(error.message, true);
      setBusy(false);
    }
  }

  inputs.forEach(input => {
    input.addEventListener('change', () => { if (input.checked) switchPersona(input.value); });
  });

  // On narrow screens the switcher sits inside the hamburger menu, so open that first.
  function openNavIfCollapsed() {
    const button = document.querySelector('.nav-hamburger');
    if (!button || button.getAttribute('aria-expanded') === 'true') return;
    const style = window.getComputedStyle ? window.getComputedStyle(button) : null;
    if (!style || style.display === 'none') return;
    button.setAttribute('aria-expanded', 'true');
    const links = document.querySelector('.nav-links');
    if (links) links.classList.add('is-open');
  }

  document.querySelectorAll('[data-open-persona-menu]').forEach(opener => {
    opener.addEventListener('click', event => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      openNavIfCollapsed();
      groups.forEach(other => { if (other !== persona) setOpen(other, false); });
      setOpen(persona, true);
      const focusTarget = inputs.find(input => input.checked) || inputs[0];
      if (focusTarget) focusTarget.focus();
    });
  });
})();
