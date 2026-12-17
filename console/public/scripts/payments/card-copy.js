/*
 * Copy buttons for the Sandbox card numbers on the payment runner. Hosted Fields
 * iframes cannot be filled by a script, so the presenter copies the number and
 * pastes it into the card field. A classic script loaded before the other runner scripts by
 * console/views/payments.hbs; it has no other dependency.
 */
(() => {
  'use strict';

  const copyButtonLabel = 'Copy card number';
  const copiedLabel = 'Copied';
  const copyStatus = document.querySelector('#copy-status');

  function selectElementText(element) {
    if (!element || typeof document.createRange !== 'function') return;
    if (typeof window.getSelection !== 'function') return;
    try {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } catch {
      // The status message explains the manual fallback.
    }
  }

  function setCopyStatus(message) {
    if (copyStatus) copyStatus.textContent = message;
  }

  function flashCopied(button) {
    button.textContent = copiedLabel;
    if (typeof window.setTimeout === 'function') {
      window.setTimeout(() => {
        button.textContent = copyButtonLabel;
      }, 2000);
    }
  }

  async function copyCardNumber(button, source) {
    const value = String(source?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!value) return;

    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(value);
        flashCopied(button);
        setCopyStatus(`Copied ${value}. Paste it into Card number.`);
        return;
      } catch {
        // Fall through to the selection fallback below.
      }
    }

    selectElementText(source);
    setCopyStatus(`Copying is not available in this browser. The number ${value} is selected: press Ctrl+C or Cmd+C.`);
  }

  function bindCopyButton(button, readSource) {
    if (!button) return;
    button.addEventListener('click', () => {
      copyCardNumber(button, readSource());
    });
  }

  const standardCardNumber = document.querySelector('#standard-card-number');
  const disputeCardNumber = document.querySelector('#dispute-card-number');
  const threeDSecureCardNumber = document.querySelector('#three-d-secure-card-number');
  bindCopyButton(document.querySelector('#copy-standard-card'), () => standardCardNumber);
  bindCopyButton(document.querySelector('#copy-dispute-card'), () => disputeCardNumber);
  bindCopyButton(document.querySelector('#copy-three-d-secure-card'), () => threeDSecureCardNumber);
})();
