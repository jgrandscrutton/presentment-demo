/*
 * Display helpers for the Disputes page: element construction, dates, amounts,
 * plain wording and counts. No page state. Used by the other disputes/ scripts;
 * loaded second, after core.js.
 */
(() => {
  'use strict';

  const { MerchantLabels } = window.DisputesPage;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function readableDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || 'Unknown time';
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Europe/London',
    }).format(date);
  }

  function readableAmount(amount, currency) {
    if (amount == null || !currency) return 'Not reported';
    const numeric = Number(amount);
    if (!Number.isFinite(numeric)) return `${amount} ${currency}`;
    try {
      return new Intl.NumberFormat('en-GB', {
        style: 'currency',
        currency,
      }).format(numeric);
    } catch {
      return `${amount} ${currency}`;
    }
  }

  function plainText(value) {
    const text = String(value ?? '').replace(/[_\s-]+/g, ' ').trim().toLowerCase();
    if (text === '') return '';
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function plainStatus(value) {
    return MerchantLabels.statusLabel(String(value ?? '')) || 'Unknown';
  }

  function countLabel(count, noun) {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
  }

  window.DisputesPage.format = {
    node,
    readableDate,
    readableAmount,
    plainText,
    plainStatus,
    countLabel,
  };
})();
