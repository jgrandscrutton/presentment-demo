#!/usr/bin/env node
'use strict';

// Browser smoke for the console. It serves the fixture application on loopback,
// drives it in headless Chrome over the DevTools protocol, and walks the presenter
// flow with layout, contrast and motion audits. Run with `npm run demo:smoke`.
// Nothing here calls Braintree: the catalogue, store and reporting are fixtures,
// and the Braintree CDN is blocked in the browser.
//
// The helpers live in ./smoke/. The names below stay bound at the top level of this
// file, so local browser tools can load it and reuse the fixture and DevTools driver.

const assert = require('node:assert/strict');
const { createFixtureApplication, listen } = require('./smoke/fixtures');
// removeTemporaryProfile and stopChild are not used in this file; they are bound
// here for the tools described above.
const {
  closeBrowser,
  removeTemporaryProfile,
  startChrome,
  stopChild,
} = require('./smoke/chrome');
const {
  DevToolsClient,
  createPage,
  evaluate,
  navigate,
  setViewport,
  submit,
  waitFor,
} = require('./smoke/devtools');
const {
  auditActivityLayout,
  auditConsoleLayout,
  auditRunnerFirstScreen,
  captureDesignShots,
  captureScreenshot,
} = require('./smoke/audits');

const PASSCODE = 'smoke-test-presenter';

// The presenter passcode is set here because runSmoke types it.
function fixtureApplication() {
  return createFixtureApplication({
    presenterPasscode: PASSCODE,
  });
}

// Readiness refresh is a POST that redirects to a GET result. A plain GET of the
// page must never refresh discovery.
async function checkPreflightRefresh({ client, sessionId, baseUrl, catalog }) {
  await navigate(client, sessionId, `${baseUrl}/demo/preflight`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Readiness check"',
    'the preflight page'
  );
  assert.equal(catalog.refreshCount, 0, 'preflight GET must not refresh discovery');
  process.stdout.write('✓ Preflight renders without an automatic gateway refresh\n');

  await evaluate(client, sessionId, 'document.querySelector(".preflight-refresh").requestSubmit(); true');
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Details refreshed")',
    'the refresh result after the redirect'
  );
  assert.equal(catalog.refreshCount, 1, 'the readiness refresh must run exactly once');
  const afterRefresh = await evaluate(client, sessionId, 'location.pathname + location.search');
  assert.equal(afterRefresh, '/demo/preflight?refresh=ok', 'refresh must end on a GET redirect target');
  process.stdout.write('✓ Readiness refresh redirects to a GET result page\n');
}

// The retired /demo address opens Activity. The console nav, storefront button and
// Activity layout audit are checked on that page.
async function checkConsoleShell({ client, sessionId, baseUrl, screenshotDirectory }) {
  await navigate(client, sessionId, `${baseUrl}/demo`);
  await waitFor(
    client,
    sessionId,
    'location.pathname === "/demo/log" && document.querySelector("h1")?.textContent.trim() === "Activity"',
    'the retired /demo address opening Activity'
  );
  const nav = await evaluate(
    client,
    sessionId,
    `(() => ({
      labels: [...document.querySelectorAll('.console-nav-list a')].map((link) => link.textContent.trim()),
      startHere: [...document.querySelectorAll('a')].some((link) => link.textContent.trim() === 'Start here'),
      brandHref: document.querySelector('.site-header a.brand')?.getAttribute('href') || null,
      storefront: (() => {
        const button = document.querySelector('.header-storefront');
        if (!button) return null;
        const style = getComputedStyle(button);
        return { border: style.borderTopStyle, borderColor: style.borderTopColor, color: style.color, background: style.backgroundColor };
      })(),
    }))()`
  );
  assert.deepEqual(nav.labels, ['Run a payment', 'Activity', 'Disputes', 'Reports'], 'the console nav runs Run a payment, Activity, Disputes, Reports');
  assert.equal(nav.startHere, false, 'the header has no Start here link');
  assert.equal(nav.brandHref, '/demo/log', 'the logo opens Activity');
  assert.ok(nav.storefront, 'the header carries the Storefront button');
  assert.equal(nav.storefront.border, 'solid', 'the Storefront button has a solid outline');
  assert.equal(nav.storefront.color, nav.storefront.borderColor, 'the Storefront button text uses the outline accent');
  assert.notEqual(nav.storefront.background, nav.storefront.borderColor, 'the Storefront button is outlined, not filled with the accent');
  process.stdout.write('✓ /demo opens Activity; the nav runs Run a payment, Activity, Disputes, Reports; Storefront is an outlined button\n');
  await auditActivityLayout(client, sessionId, screenshotDirectory, `${baseUrl}/demo/log`);
  await captureDesignShots(client, sessionId, baseUrl, screenshotDirectory);
}

async function checkRunnerDeepLinks({ client, sessionId, baseUrl }) {
  await navigate(client, sessionId, `${baseUrl}/demo?preset=jpy-subscription`);
  await waitFor(
    client,
    sessionId,
    'location.pathname === "/demo/payments" && document.querySelector(".scenario-preset.is-selected")?.dataset.scenarioId === "jpy-subscription"',
    'the deep-linked JPY subscription preset on the runner'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#account-summary")?.textContent.includes("Japan Store – Billing")',
    'the deep-linked route preview'
  );
  process.stdout.write('✓ An old /demo?preset= link redirects to the runner and preselects its preset\n');

  await navigate(client, sessionId, `${baseUrl}/demo/payments?preset=not-a-real-preset`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".scenario-preset.is-selected"))',
    'a runner with an unknown preset ID'
  );
  const fallbackPreset = await evaluate(client, sessionId, 'document.querySelector(".scenario-preset.is-selected")?.dataset.scenarioId');
  assert.notEqual(fallbackPreset, 'not-a-real-preset', 'unknown preset IDs must be ignored');
}

async function checkNoTechnicalDetail({ client, sessionId, baseUrl }) {
  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#run-payment"))',
    'the payment runner'
  );
  const businessOnly = await evaluate(
    client,
    sessionId,
    `({
      switches: document.querySelectorAll('.audience-switch, [data-audience-option]').length,
      audienceAttributes: document.querySelectorAll('[data-audience]').length,
      header: document.querySelector('.header-tools')?.textContent || '',
    })`
  );
  assert.equal(businessOnly.switches, 0, 'the console has no Business / Technical switch');
  assert.equal(businessOnly.audienceAttributes, 0, 'no console element carries data-audience');
  assert.doesNotMatch(businessOnly.header, /Technical|Business/, 'the header offers no detail-level choice');
  process.stdout.write('✓ The console has no Business / Technical switch and no Technical-only detail\n');
}

async function checkErrorPagesAndFooter({ client, sessionId, baseUrl }) {
  await navigate(client, sessionId, `${baseUrl}/demo/not-a-page`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.includes("could not find that page")',
    'the branded 404 page'
  );
  const backLinks = await evaluate(client, sessionId, '[...document.querySelectorAll("a")].filter((link) => link.textContent.includes("Back to Activity")).length');
  assert.equal(backLinks, 1, 'the 404 page has exactly one Back to Activity action');
  process.stdout.write('✓ Unknown console pages render the branded error page with one Back to Activity action\n');

  await navigate(client, sessionId, `${baseUrl}/demo/log`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Activity"',
    'Activity before the footer check'
  );
  const footerBackLinks = await evaluate(client, sessionId, '[...document.querySelectorAll("footer a")].filter((link) => link.textContent.includes("Back to Activity")).length');
  assert.equal(footerBackLinks, 0, 'normal console pages have no footer Back to Activity link');
  process.stdout.write('✓ Normal console pages have no footer Back to Activity link\n');
}

async function checkPresenterNotes({ client, sessionId, baseUrl }) {
  await navigate(client, sessionId, `${baseUrl}/demo/disputes`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Disputes"',
    'the Disputes page before the presenter notes check'
  );
  const notesOpened = await evaluate(
    client,
    sessionId,
    `(() => {
      const summary = document.querySelector('.presenter-menu > summary');
      summary.click();
      const opener = document.querySelector('[aria-controls="presenter-notes"]');
      opener.click();
      const panel = document.getElementById('presenter-notes');
      const opened = {
        visible: Boolean(panel) && !panel.hidden,
        fixed: Boolean(panel) && getComputedStyle(panel).position === 'fixed',
        expanded: opener.getAttribute('aria-expanded'),
        menuClosed: !document.querySelector('.presenter-menu').open,
      };
      return opened;
    })()`
  );
  assert.deepEqual(notesOpened, { visible: true, fixed: true, expanded: 'true', menuClosed: true }, 'Presenter notes opens in place on Disputes');
  const notesClosed = await evaluate(
    client,
    sessionId,
    `(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const panel = document.getElementById('presenter-notes');
      const focused = document.activeElement;
      return {
        hidden: panel.hidden,
        expanded: document.querySelector('[aria-controls="presenter-notes"]').getAttribute('aria-expanded'),
        focusInMenu: Boolean(focused && focused.closest('.presenter-menu')),
      };
    })()`
  );
  assert.deepEqual(notesClosed, { hidden: true, expanded: 'false', focusInMenu: true }, 'Escape closes Presenter notes and returns focus to the Presenter menu');
  process.stdout.write('✓ Presenter notes opens in place on Disputes; Escape closes it and returns focus to the Presenter menu\n');
}

// Opens the runner and waits until its JPY currency option is listed.
async function openJpyRunner(client, sessionId, baseUrl, waitLabel) {
  await navigate(client, sessionId, `${baseUrl}/demo/payments`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#currency option[value=\\"JPY\\"]"))',
    waitLabel
  );
}

// Switches the runner to a one-time JPY payment, so the route preview follows JPY.
function selectJpyOneTime(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    '(() => { const type = document.querySelector("#payment-type-one-time"); type.checked = true; type.dispatchEvent(new Event("change", { bubbles: true })); const currency = document.querySelector("#currency"); currency.value = "JPY"; currency.dispatchEvent(new Event("change", { bubbles: true })); return true; })()'
  );
}

function selectJpySubscriptionPreset(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    'document.querySelector("[data-scenario-id=\\"jpy-subscription\\"]").click()'
  );
}

function waitForRoutePreview(client, sessionId, accountName, waitLabel) {
  return waitFor(
    client,
    sessionId,
    `document.querySelector("#account-summary")?.textContent.includes(${JSON.stringify(accountName)})`,
    waitLabel
  );
}

// The JPY routes as the local catalogue holds them, as [merchantAccountId, paymentTypes].
function jpyRouteAssignments(catalog) {
  return catalog.getState().accounts
    .filter((entry) => entry.currency === 'JPY')
    .map((entry) => [entry.merchantAccountId, entry.paymentTypes]);
}

async function checkRunnerLayoutAndPresets({ client, sessionId, baseUrl, screenshotDirectory }) {
  await openJpyRunner(client, sessionId, baseUrl, 'the JPY currency option');
  await auditConsoleLayout(client, sessionId, screenshotDirectory);
  await auditRunnerFirstScreen(client, sessionId);
  await selectJpyOneTime(client, sessionId);
  await waitForRoutePreview(client, sessionId, 'Japan Store – Purchases', 'the initial JPY one-time route');
  await selectJpySubscriptionPreset(client, sessionId);
  await waitForRoutePreview(client, sessionId, 'Japan Store – Billing', 'the initial JPY recurring route');
  process.stdout.write('✓ One-time and recurring presets resolve to their server-selected accounts\n');
}

// Signs in to the route editor, moves JPY's two routes to other accounts, and checks
// that the runner's next JPY preview follows the edit.
async function checkRoutePolicyEdit({ client, sessionId, baseUrl, catalog }) {
  await navigate(client, sessionId, `${baseUrl}/demo/routes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#presenter-passcode"))',
    'the presenter passcode form'
  );
  await submit(
    client,
    sessionId,
    `document.querySelector("#presenter-passcode").value = ${JSON.stringify(PASSCODE)}; document.querySelector(".route-login-form").requestSubmit(); true`
  );
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".route-policy-form"))',
    'the authenticated route editor'
  );
  await submit(
    client,
    sessionId,
    'document.querySelector("#route_JPY_one_time").value = "jpy-billing"; document.querySelector("#route_JPY_recurring").value = "jpy-sales"; document.querySelector(".route-policy-form").requestSubmit(); true'
  );
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Routing saved")',
    'the route-save confirmation'
  );
  assert.deepEqual(jpyRouteAssignments(catalog), [
    ['jpy-sales', ['recurring']],
    ['jpy-billing', ['one_time']],
  ]);

  await openJpyRunner(client, sessionId, baseUrl, 'the remapped JPY currency option');
  await selectJpyOneTime(client, sessionId);
  await waitForRoutePreview(client, sessionId, 'Japan Store – Billing', 'the remapped next route preview');
  process.stdout.write('✓ A presenter edit changes the next route preview\n');
}

// Restores the captured routing baseline, then checks that the JPY previews follow it.
async function checkRoutePolicyRestore({ client, sessionId, baseUrl, catalog, store }) {
  await navigate(client, sessionId, `${baseUrl}/demo/routes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(".route-restore-section form"))',
    'the restore control'
  );
  await submit(
    client,
    sessionId,
    'document.querySelector("input[name=confirmRestore]").checked = true; document.querySelector(".route-restore-section form").requestSubmit(); true'
  );
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("Starting routing restored")',
    'the baseline restore confirmation'
  );
  assert.deepEqual(jpyRouteAssignments(catalog), [
    ['jpy-sales', ['one_time']],
    ['jpy-billing', ['recurring']],
  ]);
  process.stdout.write('✓ Restore returns the local policy to its captured baseline\n');

  await openJpyRunner(client, sessionId, baseUrl, 'the restored JPY currency option');
  await selectJpyOneTime(client, sessionId);
  await waitForRoutePreview(client, sessionId, 'Japan Store – Purchases', 'the restored one-time route preview');
  await selectJpySubscriptionPreset(client, sessionId);
  await waitForRoutePreview(client, sessionId, 'Japan Store – Billing', 'the restored recurring route preview');

  assert.ok(store.list().length > 0, 'route previews should have produced local evidence');
}

async function checkReports({ client, sessionId, baseUrl, screenshotDirectory }) {
  await setViewport(client, sessionId, 1440, 1000);
  await navigate(client, sessionId, `${baseUrl}/demo/reports`);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Reports"',
    'the reports page'
  );
  await waitFor(
    client,
    sessionId,
    'document.querySelectorAll(".reports-table tbody tr").length > 0',
    'at least one report row'
  );
  const reportText = await evaluate(client, sessionId, 'document.querySelector("main").textContent');
  assert.doesNotMatch(reportText, /undefined|NaN|\[object/, 'the report shows no broken values');
  assert.match(reportText, /Settlement batches for/, 'the settlement panel is present');
  const totalsText = await evaluate(
    client,
    sessionId,
    'document.querySelector("#totals-title")?.closest("section")?.textContent || ""'
  );
  assert.match(totalsText, /\d+\.\d{2}/, 'the totals table shows a money figure');
  process.stdout.write('✓ Reports render read-only totals, rows and a settlement panel\n');
  await captureScreenshot(client, sessionId, screenshotDirectory, 'reports-1440.png');
}

// The reset confirmation text must keep WCAG AA contrast against its background.
async function assertResetStatusContrast(client, sessionId) {
  const resetStatusContrast = await evaluate(
    client,
    sessionId,
    `(() => {
      const parseRgb = (value) => (value.match(/[0-9.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (value) => {
        const channels = parseRgb(value).map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
      };
      const element = document.querySelector('#presenter-reset-status');
      const foreground = getComputedStyle(element).color;
      let backdrop = element;
      let background = getComputedStyle(backdrop).backgroundColor;
      while ((background === 'rgba(0, 0, 0, 0)' || background === 'transparent') && backdrop.parentElement) {
        backdrop = backdrop.parentElement;
        background = getComputedStyle(backdrop).backgroundColor;
      }
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      return { foreground, background, ratio: (lighter + 0.05) / (darker + 0.05) };
    })()`
  );
  assert.ok(
    resetStatusContrast.ratio >= 4.5,
    `the reset confirmation text must meet WCAG AA contrast: ${JSON.stringify(resetStatusContrast)}`
  );
}

async function checkResetDemoAndLog({ client, sessionId, baseUrl, store, screenshotDirectory }) {
  await navigate(client, sessionId, `${baseUrl}/demo/preflight#reset-demo`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#presenter-reset-button"))',
    'the Reset demo section on the readiness check'
  );
  assert.equal(
    await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-button").disabled'),
    true,
    'the reset stays disabled until the presenter confirms'
  );
  await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-confirm").click(); true');
  await evaluate(client, sessionId, 'document.querySelector("#presenter-reset-button").click(); true');
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#presenter-reset-status")?.textContent.includes("Activity history cleared")',
    'the reset confirmation'
  );
  assert.equal(store.list().length, 0);
  process.stdout.write('✓ Readiness reset clears only the fixture’s local visible evidence\n');
  await assertResetStatusContrast(client, sessionId);
  process.stdout.write('✓ Reset demo asks for confirmation, then clears the local activity history\n');
  await captureScreenshot(client, sessionId, screenshotDirectory, 'reset-demo-1440.png');

  await navigate(client, sessionId, `${baseUrl}/demo/log`);
  await waitFor(
    client,
    sessionId,
    'document.body.textContent.includes("No payments yet")',
    'the clean local event log'
  );
  assert.equal(
    await evaluate(client, sessionId, 'Boolean(document.querySelector("[data-local-reset], #reset-local-demo"))'),
    false,
    'the activity log has no reset control'
  );
  process.stdout.write('✓ Activity log is clear after the readiness reset and offers no reset control\n');
}

// Records a labelled sample notification on the Disputes page and waits for its card.
async function recordSampleDisputeNotification(client, sessionId) {
  await evaluate(client, sessionId, 'document.querySelector(".dispute-sample").open = true; document.querySelector("#sample-webhook-kind").value = "dispute_opened"; document.querySelector("#sample-webhook-form").requestSubmit(); true');
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#sample-webhook-status")?.textContent.includes("Recorded: Dispute opened")',
    'the recorded sample notification'
  );
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector(\'.dispute-card[data-source="sample"]\'))',
    'the sample dispute card'
  );
}

async function assertSampleDisputeIsReadOnly(client, sessionId) {
  const sampleCard = await evaluate(
    client,
    sessionId,
    'document.querySelector(\'.dispute-card[data-source="sample"]\').textContent'
  );
  assert.match(sampleCard, /Sample/, 'the sample is labelled as a sample');
  assert.doesNotMatch(sampleCard, /Braintree SDK|signed locally/, 'the SDK detail is not shown on the page');
  assert.equal(
    await evaluate(
      client,
      sessionId,
      'document.querySelector(\'.dispute-card[data-source="sample"] [data-dispute-action]\') === null'
    ),
    true,
    'a sample dispute offers no action control'
  );
}

async function checkDisputes({ client, sessionId, baseUrl, screenshotDirectory }) {
  await navigate(client, sessionId, `${baseUrl}/demo/disputes`);
  await waitFor(
    client,
    sessionId,
    'Boolean(document.querySelector("#sample-webhook-form"))',
    'the disputes presenter tools'
  );
  assert.equal(
    await evaluate(
      client,
      sessionId,
      'document.querySelectorAll("#sample-webhook-kind option[value^=\\"subscription\\"]").length === 0 && document.querySelectorAll("#sample-webhook-kind option").length > 0'
    ),
    true,
    'the sample notification offers no subscription kinds'
  );
  await recordSampleDisputeNotification(client, sessionId);
  await assertSampleDisputeIsReadOnly(client, sessionId);
  assert.equal(
    await evaluate(client, sessionId, 'document.querySelector("#check-disputes-button").classList.contains("primary-button")'),
    true,
    'the dispute check is the primary action'
  );
  await evaluate(client, sessionId, 'document.querySelector("#check-disputes-button").click(); true');
  await waitFor(
    client,
    sessionId,
    'document.querySelector("#check-disputes-status")?.textContent.includes("Nothing was changed in Braintree") || document.querySelector("#check-disputes-status")?.textContent.includes("no recent sales")',
    'the dispute check result'
  );
  process.stdout.write('✓ Disputes page records a labelled sample notification, keeps it read-only, and runs the check\n');
  await captureScreenshot(client, sessionId, screenshotDirectory, 'disputes-1440.png');
}

async function runSmoke(
  { baseUrl, catalog, forbiddenMutationCalls, store },
  client,
  sessionId
) {
  const uncaught = [];
  client.on('Runtime.exceptionThrown', (event, eventSessionId) => {
    if (eventSessionId === sessionId) {
      uncaught.push(event.exceptionDetails?.exception?.description || 'Uncaught browser error');
    }
  });
  client.on('Page.javascriptDialogOpening', (event, eventSessionId) => {
    if (eventSessionId === sessionId) {
      client.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    }
  });

  const screenshotDirectory = process.env.SMOKE_SCREENSHOT_DIR || '';
  const session = { client, sessionId, baseUrl, catalog, store, screenshotDirectory };
  await checkPreflightRefresh(session);
  await checkConsoleShell(session);
  await checkRunnerDeepLinks(session);
  await checkNoTechnicalDetail(session);
  await checkErrorPagesAndFooter(session);
  await checkPresenterNotes(session);
  await checkRunnerLayoutAndPresets(session);
  await checkRoutePolicyEdit(session);
  await checkRoutePolicyRestore(session);
  await checkReports(session);
  await checkResetDemoAndLog(session);
  await checkDisputes(session);

  assert.deepEqual(
    forbiddenMutationCalls,
    [],
    'the presenter browser smoke must never touch a transaction-operation or recurring-mutation endpoint'
  );
  assert.deepEqual(uncaught, [], `uncaught browser errors: ${uncaught.join('\n')}`);
}

async function main() {
  let fixtureServer;
  let chrome;
  let client;
  try {
    const fixture = fixtureApplication();
    fixtureServer = await listen(fixture.app);
    chrome = await startChrome();
    client = await DevToolsClient.connect(chrome.webSocketUrl);
    const sessionId = await createPage(client);
    await runSmoke({ ...fixture, baseUrl: fixtureServer.baseUrl }, client, sessionId);
    process.stdout.write('Browser smoke passed.\n');
  } finally {
    await closeBrowser({ client, chrome });
    if (fixtureServer) await fixtureServer.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Browser smoke test failed: ${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}
