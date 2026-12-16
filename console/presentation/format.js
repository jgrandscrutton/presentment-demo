'use strict';

/**
 * Date wording shared by the console's server-rendered pages (Activity, Readiness
 * and Routing rules). Times are shown in London time, the presenter's clock.
 */

const LONDON_TIMESTAMP = Object.freeze({
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/London',
});

// `invalidText` is what a page shows when the value is not a date. Each page words
// that case for its own reader, for example "Not yet checked" on Routing rules.
function displayTimestamp(value, invalidText) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return invalidText;
  return new Intl.DateTimeFormat('en-GB', LONDON_TIMESTAMP).format(date);
}

module.exports = {
  displayTimestamp,
};
