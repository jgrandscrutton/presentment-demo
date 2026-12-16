// Input checks shared by the storefront checkout pages and the payment API.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(value) {
  return typeof value === 'string' && EMAIL_PATTERN.test(value);
}

module.exports = { isValidEmail };
