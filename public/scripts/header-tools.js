// Storefront header tools: the customer switcher (guest, first-time, returning) and the Merchant console menu.
// Each tool is a disclosure: a button with aria-expanded that shows or hides its menu. The console links open in a new tab.
(function () {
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

  // A click anywhere outside a tool closes it.
  document.addEventListener('click', event => {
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
})();
