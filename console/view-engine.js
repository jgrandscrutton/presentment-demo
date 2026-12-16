'use strict';

/**
 * Handlebars configuration shared by the merchant console and its tests, so
 * every render resolves the same layouts, partials and helpers.
 */

const path = require('node:path');
const exphbs = require('express-handlebars');
const { ALSO_AVAILABLE } = require('./presentation/story');

const VIEWS_DIRECTORY = path.join(__dirname, 'views');
const CONSOLE_BRAND = 'Merchant & Co.';

function consoleTitle(title) {
  return String(title || '').trim();
}

// The presenter notes sit in every console page's footer, including the error
// pages, which get no res.locals. The partial reads them through this helper.
function alsoAvailableEntries() {
  return ALSO_AVAILABLE.map((entry) => ({ ...entry }));
}

/**
 * Returns the express-handlebars instance for the console. Express uses
 * `instance.engine`; tests call `instance.render(file, model)`.
 */
function createViewEngine() {
  return exphbs.create({
    extname: '.hbs',
    defaultLayout: false,
    layoutsDir: path.join(VIEWS_DIRECTORY, 'layouts'),
    partialsDir: path.join(VIEWS_DIRECTORY, 'partials'),
    helpers: {
      eq: (a, b) => a === b,
      gt: (a, b) => a > b,
      consoleTitle,
      alsoAvailableEntries,
    },
  });
}

module.exports = {
  CONSOLE_BRAND,
  VIEWS_DIRECTORY,
  alsoAvailableEntries,
  consoleTitle,
  createViewEngine,
};
