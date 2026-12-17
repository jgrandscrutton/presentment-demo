'use strict';

// The console has one Business view: no audience switch, attribute, script or
// stylesheet anywhere, and no Technical-only values on the runner.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadCommonScript, memoryStorage } = require('./support/console-page-stubs');

const ROOT = path.join(__dirname, '..');

function fakeDocument() {
  const attributes = {};
  const classes = new Set();
  const options = [];
  return {
    attributes,
    classes,
    options,
    documentElement: {
      setAttribute(name, value) { attributes[name] = value; },
      getAttribute(name) { return attributes[name] ?? null; },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
      },
    },
    querySelectorAll: () => options,
    addEventListener() {},
  };
}

test('the console is Business only: common.js keeps no audience choice and writes no audience attribute', () => {
  const storage = memoryStorage({ 'merchantCo.consoleView': 'technical' });
  const doc = fakeDocument();
  const context = loadCommonScript({ sessionStorage: storage, localStorage: memoryStorage(), document: doc });
  const demo = context.MerchantDemo;

  assert.equal(demo.setAudience, undefined, 'no setAudience');
  assert.equal(demo.getAudience, undefined, 'no getAudience');
  assert.equal(doc.attributes['data-audience'], undefined, 'no data-audience is written, even from an old stored value');
});

test('common.js keeps no presenter bar state: no class is set, no bar key is read, and no bar function is exposed', () => {
  const session = memoryStorage({ 'merchantCo.presenterBar': 'hidden' });
  const local = memoryStorage({ 'merchantCo.presenterBar': 'hidden' });
  const doc = fakeDocument();
  const context = loadCommonScript({ sessionStorage: session, localStorage: local, document: doc });
  assert.equal(doc.classes.has('presenter-bar-hidden'), false, 'no class is applied, even from an old stored choice');
  for (const name of ['PRESENTER_BAR_KEY', 'applyPresenterBarState', 'applyStoredState', 'isPresenterBarHidden', 'setPresenterBarHidden']) {
    assert.equal(context.MerchantDemo[name], undefined, `${name} is not exposed`);
  }
  assert.equal(session.data['merchantCo.presenterBar'], 'hidden', 'the old key is never read or written');
  const source = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'console', 'common.js'), 'utf8');
  assert.doesNotMatch(source, /presenter-bar|presenterBar|PRESENTER_BAR|HIDDEN_CLASS|applyStoredState|sessionStorage|readSetting|writeSetting/, 'the source keeps no bar code');
  const headless = loadCommonScript({});
  assert.equal(typeof headless.MerchantDemo.safeStorefrontPath, 'function', 'the console API still loads without a DOM');
  assert.equal(headless.MerchantDemo.STOREFRONT_PATH_KEY, 'merchantCo.storefrontPath');
});

test('the console header has no Business / Technical switch, and the head partial links no audience.css', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.doesNotMatch(header, /audience-switch|audience-option|data-audience|Detail level|Technical/);

  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.doesNotMatch(head, /audience\.css/);
});

// The Business view is the only console view. These checks keep the switch,
// the attribute and the stylesheet from coming back.
function filesUnder(dir, extension) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full, extension);
    return entry.name.endsWith(extension) ? [full] : [];
  });
}

test('no console view carries the audience switch, data-audience or audience.css', () => {
  const views = ['payments.hbs', 'activity.hbs', 'reports.hbs', 'disputes.hbs', 'readiness.hbs', 'routing-rules.hbs', 'forbidden.hbs', 'error.hbs']
    .map((name) => path.join(ROOT, 'views', name));
  const files = [...views, ...filesUnder(path.join(ROOT, 'views', 'partials', 'console'), '.hbs')];
  assert.ok(files.length >= 10, 'the console views were found');
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const pattern of [/data-audience/, /audience-switch/, /audience-option/, /audience\.css/]) {
      assert.doesNotMatch(source, pattern, `${path.relative(ROOT, file)}: ${pattern}`);
    }
  }
});

test('no console script mentions the audience choice or the Technical view', () => {
  const files = filesUnder(path.join(ROOT, 'public', 'scripts'), '.js');
  assert.ok(files.some((file) => file.endsWith(path.join('console', 'common.js'))), 'common.js was found');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /data-audience|setAudience|AUDIENCE|audience|Technical view/, path.relative(ROOT, file));
  }
});

test('no console stylesheet mentions data-audience or audience', () => {
  const files = filesUnder(path.join(ROOT, 'public', 'css', 'console'), '.css');
  assert.ok(files.length > 0, 'the console stylesheets were found');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /data-audience|audience/, path.relative(ROOT, file));
  }
});

test('the runner preview has no Technical-only request inspector', () => {
  const runner = fs.readFileSync(path.join(ROOT, 'views', 'payments.hbs'), 'utf8');
  assert.doesNotMatch(runner, /data-audience|inspector-details|request-json|Request the browser sent/);
});

test('the recurring proof row names the payment type, not a Braintree field', () => {
  const view = fs.readFileSync(path.join(ROOT, 'views', 'payments.hbs'), 'utf8');
  assert.doesNotMatch(view, /Sent to Braintree as/);
  assert.match(view, /<div><dt>Charge type<\/dt><dd id="transaction-source-proof">—<\/dd><\/div>/);
  assert.doesNotMatch(view, /data-audience|Technical value|transaction-source-code/, 'the raw code value is not shown in the Business view');
});
