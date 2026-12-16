'use strict';

// Who may use the merchant console. By default only the presenting computer
// (see isLocalRequest in ../access.js). Two settings open it further:
//
// - ROUTING_DEMO_ALLOW_REMOTE=true: devices on the presenter's network, by IP
//   address or by this computer's name.
// - ROUTING_DEMO_PUBLIC_CONSOLE=true: anyone who can reach the site, by any
//   name, including through a hosting provider's proxy. Payments, refunds,
//   captures, disputes and Reset demo are then open to every visitor (Sandbox
//   only). Editing the routing rules still needs the presenter passcode, and
//   writes from other websites are still refused.
//
// On Render (which sets RENDER=true in every service) the console is public
// unless ROUTING_DEMO_PUBLIC_CONSOLE=false, because a hosted demo has no
// presenting computer to fall back on.

function flag(value) {
  return String(value ?? '').trim().toLowerCase();
}

function runningOnRender(environment = process.env) {
  return flag(environment.RENDER) === 'true';
}

function remoteConsoleAllowed(environment = process.env) {
  return flag(environment.ROUTING_DEMO_ALLOW_REMOTE) === 'true';
}

function publicConsole(environment = process.env) {
  const setting = flag(environment.ROUTING_DEMO_PUBLIC_CONSOLE);
  if (setting === 'true') return true;
  if (setting === 'false') return false;
  return runningOnRender(environment);
}

// True when console requests may legitimately arrive through a proxy, so a
// forwarded HTTPS scheme can be trusted for cookie flags.
function consoleServedBeyondThisComputer(environment = process.env) {
  return remoteConsoleAllowed(environment) || publicConsole(environment);
}

module.exports = {
  consoleServedBeyondThisComputer,
  publicConsole,
  remoteConsoleAllowed,
  runningOnRender,
};
