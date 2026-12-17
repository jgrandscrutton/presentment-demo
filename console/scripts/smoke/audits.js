'use strict';

// Layout, contrast and motion audits for the console pages, and the screenshots they
// take. Each audit fails with an assertion that names the viewport that broke.
// Used by smoke-browser.js.

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const { evaluate, navigate, setViewport, waitFor } = require('./devtools');

const CONSOLE_LAYOUT_VIEWPORTS = [
  { width: 1440, height: 1000, workbenchColumns: 2, scenarioColumns: { min: 3 } },
  { width: 1024, height: 900, workbenchColumns: 2, scenarioColumns: { min: 3 } },
  { width: 768, height: 900, workbenchColumns: 1, scenarioColumns: { exact: 2 } },
  { width: 390, height: 844, workbenchColumns: 1, scenarioColumns: { exact: 1 } },
  { width: 320, height: 568, workbenchColumns: 1, scenarioColumns: { exact: 1 } },
];

const ACTIVITY_LAYOUT_VIEWPORTS = [
  { width: 1440, height: 1000, label: 'desktop' },
  { width: 1024, height: 900, label: 'laptop' },
  { width: 390, height: 844, label: 'phone' },
];

// Measures the console page at one viewport. The probe runs in the page and returns
// plain data, so every assertion below is made in Node.
const CONSOLE_LAYOUT_PROBE = `(() => {
        const visible = (element) => {
          if (!element || element.hidden) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const rectFor = (selector) => {
          const element = document.querySelector(selector);
          if (!visible(element)) return null;
          const rect = element.getBoundingClientRect();
          return { selector, width: rect.width, height: rect.height, top: rect.top, left: rect.left, bottom: rect.bottom };
        };
        const targetSelectors = [
          '.site-header .brand',
          '.console-nav a',
          '.primary-button',
          '.scenario-preset',
          '.advanced-options > summary',
          '#preview-route',
          '#run-payment',
          '[data-catalog-refresh]'
        ];
        const targets = targetSelectors.flatMap((selector) =>
          [...document.querySelectorAll(selector)]
            .filter(visible)
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return { selector, text: element.textContent.trim().replace(/\\s+/g, ' '), width: rect.width, height: rect.height };
            })
        );
        const tinyText = [...document.querySelectorAll('header *, main *, footer *')]
          .filter(visible)
          .filter((element) => !element.closest('[aria-hidden="true"]'))
          .filter((element) => [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''
          ))
          .map((element) => ({
            tag: element.tagName.toLowerCase(),
            className: typeof element.className === 'string' ? element.className : '',
            text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 80),
            fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
          }))
          .filter((item) => item.fontSize < 11.5);
        const scenarioLefts = [...document.querySelectorAll('.scenario-preset')]
          .filter(visible)
          .map((element) => Math.round(element.getBoundingClientRect().left));
        const checkout = rectFor('.checkout-panel');
        const inspector = rectFor('.inspector-panel');
        const workbenchColumns = checkout && inspector &&
          Math.abs(checkout.top - inspector.top) <= 2 && inspector.left > checkout.left
          ? 2
          : 1;
        return {
          viewport: { width: innerWidth, height: innerHeight },
          documentOverflow: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            document.body.scrollWidth - document.body.clientWidth
          ),
          workbenchColumns,
          scenarioColumns: new Set(scenarioLefts).size,
          targets,
          tinyText,
          overflowing: [...document.querySelectorAll('body *')]
            .filter(visible)
            .sort((left, right) => right.getBoundingClientRect().right - left.getBoundingClientRect().right)
            .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
            .slice(0, 8)
            .map((element) => {
              const className = typeof element.className === 'string' ? element.className.trim() : '';
              const classes = className ? '.' + className.split(/\s+/).join('.') : '';
              return element.tagName.toLowerCase() + classes + ' right=' + Math.round(element.getBoundingClientRect().right);
            }),
        };
      })()`;

// Measures the activity page at one viewport: overflow, target sizes and minimum text.
const ACTIVITY_LAYOUT_PROBE = `(() => {
        const visible = (element) => {
          if (!element || element.hidden) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const targets = [...document.querySelectorAll('.site-header a, .site-header button, .error-page a')]
          .filter(visible)
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return { text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60), width: rect.width, height: rect.height };
          });
        const tinyText = [...document.querySelectorAll('header *, main *, footer *')]
          .filter(visible)
          .filter((element) => !element.closest('[aria-hidden="true"]'))
          .filter((element) => [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''
          ))
          .map((element) => ({
            text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
            fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
          }))
          .filter((item) => item.fontSize < 12);
        const overflowing = [...document.querySelectorAll('body *')]
          .filter((element) => !element.closest('.console-nav'))
          .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
          .slice(0, 6)
          .map((element) => element.tagName.toLowerCase() + '.' + String(element.className).split(' ').join('.'));
        const wide = [...document.querySelectorAll('body *')]
          .filter((element) => getComputedStyle(element).overflowX === 'visible' && element.scrollWidth > element.clientWidth + 1)
          .slice(0, 6)
          .map((element) => element.tagName.toLowerCase() + '.' + String(element.className).split(' ').join('.') + ' ' + element.scrollWidth + '>' + element.clientWidth);
        return {
          wide,
          documentOverflow: Math.max(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
            document.body.scrollWidth - document.body.clientWidth
          ),
          overflowing,
          targets,
          tinyText,
        };
      })()`;

// Returns the page's text colour and its nearest opaque background for each key element.
const CONTRAST_PROBE = `(() => {
      const parseRgb = (value) => (value.match(/[0-9.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (value) => {
        const channels = parseRgb(value).map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
      };
      const ratio = (foreground, background) => {
        const lighter = Math.max(luminance(foreground), luminance(background));
        const darker = Math.min(luminance(foreground), luminance(background));
        return (lighter + 0.05) / (darker + 0.05);
      };
      return ['.primary-button', '.console-nav a[aria-current="page"]', '.sandbox-tag']
        .map((selector) => {
          const element = document.querySelector(selector);
          const style = getComputedStyle(element);
          // Transparent text sits on the nearest opaque ancestor background.
          let backdrop = element;
          let background = style.backgroundColor;
          while ((background === 'rgba(0, 0, 0, 0)' || background === 'transparent') && backdrop.parentElement) {
            backdrop = backdrop.parentElement;
            background = getComputedStyle(backdrop).backgroundColor;
          }
          return {
            selector,
            foreground: style.color,
            background,
            ratio: ratio(style.color, background),
          };
        });
    })()`;

const SKIP_LINK_PROBE = `(() => {
      const link = document.querySelector('.skip-link');
      link.focus();
      const rect = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      return {
        focused: document.activeElement === link,
        visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.top >= 0 && rect.width > 0 && rect.height >= 43.5,
      };
    })()`;

const REDUCED_MOTION_PROBE = `(() => {
      const seconds = (value) => value.split(',').reduce((total, item) => {
        const token = item.trim();
        return total + (token.endsWith('ms') ? Number.parseFloat(token) / 1000 : Number.parseFloat(token));
      }, 0);
      const selectors = ['.scenario-preset', '.header-storefront', '.primary-button'];
      return {
        matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        moving: selectors.flatMap((selector) => [...document.querySelectorAll(selector)])
          .filter((element) => {
            const style = getComputedStyle(element);
            return seconds(style.transitionDuration) > 0 || seconds(style.animationDuration) > 0;
          })
          .map((element) => element.className),
      };
    })()`;

// Sets the viewport and returns the probe's report for it.
async function measureViewport(client, sessionId, viewport, probe) {
  await setViewport(client, sessionId, viewport.width, viewport.height);
  return evaluate(client, sessionId, probe);
}

function assertPageFits(label, viewport, report) {
  assert.deepEqual(report.viewport, {
    width: viewport.width,
    height: viewport.height,
  }, `${label} must use the requested CSS viewport`);
  assert.ok(
    report.documentOverflow <= 1,
    `${label} must not horizontally overflow the document (${report.documentOverflow}px): ${report.overflowing.join(', ')}`
  );
}

function assertTargetsAndText(label, report) {
  const undersized = report.targets.filter((target) =>
    target.width < 43.5 || target.height < 43.5
  );
  assert.deepEqual(
    undersized,
    [],
    `${label} has interactive targets smaller than 44px: ${JSON.stringify(undersized)}`
  );
  assert.deepEqual(
    report.tinyText,
    [],
    `${label} has visible text smaller than 12px: ${JSON.stringify(report.tinyText)}`
  );
}

function assertConsoleColumns(label, viewport, report) {
  assert.equal(
    report.workbenchColumns,
    viewport.workbenchColumns,
    `${label} must use the intended checkout/inspector layout`
  );
  if (viewport.scenarioColumns.exact) {
    assert.equal(
      report.scenarioColumns,
      viewport.scenarioColumns.exact,
      `${label} must use ${viewport.scenarioColumns.exact} scenario column(s)`
    );
  } else {
    assert.ok(
      report.scenarioColumns >= viewport.scenarioColumns.min,
      `${label} must keep at least ${viewport.scenarioColumns.min} scenario columns`
    );
  }
}

async function auditConsoleLayout(client, sessionId, screenshotDirectory = '') {
  for (const viewport of CONSOLE_LAYOUT_VIEWPORTS) {
    const report = await measureViewport(client, sessionId, viewport, CONSOLE_LAYOUT_PROBE);
    const label = `${viewport.width}x${viewport.height}`;
    assertPageFits(label, viewport, report);
    if (screenshotDirectory && (viewport.width === 1440 || viewport.width === 1024)) {
      await captureScreenshot(client, sessionId, screenshotDirectory, `payments-${viewport.width}.png`);
    }
    assertConsoleColumns(label, viewport, report);
    assertTargetsAndText(label, report);
  }

  await setViewport(client, sessionId, 1440, 1000);
  await assertKeyTextContrast(client, sessionId);
  await assertSkipLinkFocus(client, sessionId);
  await assertReducedMotion(client, sessionId);
  await setViewport(client, sessionId, 1440, 1000);
  process.stdout.write('✓ Routing UI passes responsive, target-size, skip-link, and reduced-motion checks\n');
}

async function assertKeyTextContrast(client, sessionId) {
  const contrastReport = await evaluate(client, sessionId, CONTRAST_PROBE);
  assert.deepEqual(
    contrastReport.filter((item) => item.ratio < 4.5),
    [],
    `key routing-demo text must meet WCAG AA contrast: ${JSON.stringify(contrastReport)}`
  );
}

async function assertSkipLinkFocus(client, sessionId) {
  const skipLink = await evaluate(client, sessionId, SKIP_LINK_PROBE);
  assert.deepEqual(skipLink, { focused: true, visible: true }, 'the skip link must become visible when focused');
}

async function assertReducedMotion(client, sessionId) {
  await client.send('Emulation.setEmulatedMedia', {
    media: '',
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  }, sessionId);
  const reducedMotion = await evaluate(client, sessionId, REDUCED_MOTION_PROBE);
  assert.equal(reducedMotion.matches, true, 'Chrome must emulate reduced motion');
  assert.equal(reducedMotion.scrollBehavior, 'auto', 'reduced motion must disable smooth scrolling');
  assert.deepEqual(reducedMotion.moving, [], 'reduced motion must remove key UI transitions and animations');
  await client.send('Emulation.setEmulatedMedia', { media: '', features: [] }, sessionId);
}

async function auditRunnerFirstScreen(client, sessionId) {
  await setViewport(client, sessionId, 1280, 720);
  const report = await evaluate(
    client,
    sessionId,
    `(() => {
      const runButton = document.querySelector('#run-payment');
      const rect = runButton ? runButton.getBoundingClientRect() : null;
      const bar = document.querySelector('.checkout-actionbar');
      const barRect = bar ? bar.getBoundingClientRect() : null;
      const precedesBar = (element) => Boolean(element && bar) &&
        Boolean(bar.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING);
      const previewRoute = document.querySelector('#preview-route');
      return {
        runInView: Boolean(rect) && rect.top >= 0 && rect.bottom <= innerHeight,
        technicalMarkupCount: document.querySelectorAll(
          '[data-audience], .audience-switch, #request-json, #result-json, #decision-trace, #card-proof, #three-d-secure-proof, #transaction-mode, #three-d-secure-enabled, #three-d-secure-exemption-control'
        ).length,
        runnerSteps: document.querySelectorAll('.runner-steps').length,
        barHeight: barRect ? barRect.height : null,
        currencyAndAmountAboveBar: precedesBar(document.querySelector('#currency')) && precedesBar(document.querySelector('#amount')),
        previewRouteHidden: !previewRoute || previewRoute.hidden || getComputedStyle(previewRoute).display === 'none',
        paypalActionsHidden: document.querySelector('#paypal-actions')?.hidden === true,
      };
    })()`
  );
  assert.equal(report.runInView, true, 'the Run the test payment button is on the 1280x720 first screen');
  assert.equal(report.technicalMarkupCount, 0, 'the runner carries no Technical-only markup');
  assert.equal(report.runnerSteps, 0, 'the runner has no four-step bar');
  assert.ok(report.barHeight !== null && report.barHeight <= 72, `the card-mode action bar is 72px or less at 1280x720 (got ${report.barHeight})`);
  assert.equal(report.currencyAndAmountAboveBar, true, 'the currency and amount come before the action bar');
  assert.equal(report.previewRouteHidden, true, 'Check again is hidden on a normal start');
  assert.equal(report.paypalActionsHidden, true, 'the PayPal action bar is hidden in card mode');
  await setViewport(client, sessionId, 1440, 1000);
  process.stdout.write('✓ The runner’s first 1280x720 screen holds the test payment button, with no Technical-only markup\n');
}

async function auditActivityLayout(client, sessionId, screenshotDirectory, url) {
  await navigate(client, sessionId, url);
  await waitFor(
    client,
    sessionId,
    'document.querySelector("h1")?.textContent.trim() === "Activity"',
    'the Activity page for the layout audit'
  );

  for (const viewport of ACTIVITY_LAYOUT_VIEWPORTS) {
    const report = await measureViewport(client, sessionId, viewport, ACTIVITY_LAYOUT_PROBE);
    const label = `activity ${viewport.width}x${viewport.height}`;
    assert.ok(report.documentOverflow <= 1, `${label} must not overflow horizontally (${report.documentOverflow}px): ${report.overflowing.join(', ')} wide: ${report.wide.join(', ')}`);
    const undersized = report.targets.filter((target) => target.width < 43.5 || target.height < 43.5);
    assert.deepEqual(undersized, [], `${label} has targets smaller than 44px: ${JSON.stringify(undersized)}`);
    assert.deepEqual(report.tinyText, [], `${label} has text smaller than 12px: ${JSON.stringify(report.tinyText)}`);
    if (screenshotDirectory) await captureScreenshot(client, sessionId, screenshotDirectory, `activity-${viewport.label}-${viewport.width}.png`);
  }
  process.stdout.write('✓ Activity passes overflow, target-size and minimum-text checks at 1440, 1024 and 390px\n');
}

// Above-the-fold shots at the two projector-sized viewports. Each shot is the
// visible viewport only, so the 720px fold is what the room sees.
const DESIGN_SHOT_PAGES = [
  ['payments', '/demo/payments'],
  ['log', '/demo/log'],
  ['disputes', '/demo/disputes'],
  ['reports', '/demo/reports'],
  ['preflight', '/demo/preflight'],
  ['routes', '/demo/routes'],
];
const DESIGN_SHOT_VIEWPORTS = [[1280, 720], [1440, 900]];

async function captureDesignShots(client, sessionId, baseUrl, directory) {
  if (!directory) return;
  for (const [name, route] of DESIGN_SHOT_PAGES) {
    for (const [width, height] of DESIGN_SHOT_VIEWPORTS) {
      await setViewport(client, sessionId, width, height);
      await navigate(client, sessionId, `${baseUrl}${route}`);
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, `${name}-${width}x${height}.png`), Buffer.from(data, 'base64'));
    }
  }
  await setViewport(client, sessionId, 1440, 1000);
}

async function captureScreenshot(client, sessionId, directory, fileName) {
  if (!directory) return;
  const { data } = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  }, sessionId);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, fileName), Buffer.from(data, 'base64'));
}

module.exports = {
  auditActivityLayout,
  auditConsoleLayout,
  auditRunnerFirstScreen,
  captureDesignShots,
  captureScreenshot,
};
