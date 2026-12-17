'use strict';

/**
 * The console page registry: the one ordered list of the console's pages that the
 * console header and the storefront's Merchant console menu both render. To add a
 * page, add an entry here (docs/extending.md, "Add a console page"). Mounting the
 * page's router stays in app.js, because mount order matters there.
 *
 * A page's key is the `current` value its view passes to the header partial.
 */

const MAIN_GROUP = 'main';
const PRESENTER_GROUP = 'presenter';

const CONSOLE_PAGES = [
  { key: 'payments', path: '/demo/payments', label: 'Run a payment', group: MAIN_GROUP },
  { key: 'log', path: '/demo/log', label: 'Activity', group: MAIN_GROUP },
  { key: 'disputes', path: '/demo/disputes', label: 'Disputes', group: MAIN_GROUP },
  { key: 'reports', path: '/demo/reports', label: 'Reports', group: MAIN_GROUP },
  { key: 'preflight', path: '/demo/preflight', label: 'Readiness check', group: PRESENTER_GROUP },
  { key: 'routes', path: '/demo/routes', label: 'Routing rules', group: PRESENTER_GROUP },
];

function pagesIn(group) {
  return CONSOLE_PAGES.filter((page) => page.group === group);
}

// The object the views read as `consoleNav`:
//   main, presenter  the pages in the header's Menu and in its Presenter panel
//   groupOf          page key to group, so the header can mark the Presenter menu current
//   menuGroups       the storefront menu, group by group; only the presenter group has a heading
const CONSOLE_NAV = {
  main: pagesIn(MAIN_GROUP),
  presenter: pagesIn(PRESENTER_GROUP),
  groupOf: Object.fromEntries(CONSOLE_PAGES.map((page) => [page.key, page.group])),
  menuGroups: [
    { key: MAIN_GROUP, heading: '', pages: pagesIn(MAIN_GROUP) },
    { key: PRESENTER_GROUP, heading: 'Presenter', pages: pagesIn(PRESENTER_GROUP) },
  ],
};

module.exports = {
  CONSOLE_NAV,
  CONSOLE_PAGES,
};
