// One en-GB price format for every amount a shopper sees: £1,199 for whole pounds, £7.60 when pence matter.
// public/scripts/storefront.js carries a copy of this rule for live price updates; keep the two in step.
function formatMoney(value) {
  const pence = Math.round(Number(value) * 100);
  if (!Number.isFinite(pence)) return '';
  const pounds = Math.floor(pence / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = pence % 100;
  return `£${pounds}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

module.exports = { formatMoney };
