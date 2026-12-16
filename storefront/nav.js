'use strict';

// The storefront's header tabs and the side its narration drawer opens from.
// app.js sets res.locals from these for every request, and
// views/layouts/main.hbs loops over the tabs. Add a tab here, not in the layout.

const NAV_LINKS = Object.freeze([
  { id: 'devices', href: '/devices', label: 'Devices', pattern: /^\/devices(\/|$)/ },
  { id: 'plans', href: '/plans', label: 'Plans', pattern: /^\/plans(\/|$)/ },
]);

// The id of the tab that owns the path, or '' when no tab does.
function navCurrentFor(urlPath) {
  const tab = NAV_LINKS.find((link) => link.pattern.test(urlPath));
  return tab ? tab.id : '';
}

// Cart and device pages open the drawer from the left; the rest from the right.
function drawerSideFor(urlPath) {
  return /^\/(devices\/[^/]+|cart)\/?$/.test(urlPath) ? 'left' : 'right';
}

module.exports = {
  NAV_LINKS,
  drawerSideFor,
  navCurrentFor,
};
