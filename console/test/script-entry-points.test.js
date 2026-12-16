'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const GUARDED_MODULES = [
  path.join(ROOT, 'webhook-server.js'),
  path.join(ROOT, 'scripts', 'verify-lifecycle.js'),
  path.join(ROOT, 'scripts', 'verify-recurring.js'),
  path.join(ROOT, 'scripts', 'verify-routing.js'),
];

// Each module is required in a fresh child process that must never read a .env
// file: only running it as a script may. The child runs in an empty temporary
// directory with an environment that points dotenv at a file which does not
// exist, so even if a guard regressed the developer's real .env (and its
// credentials) would not be read. Every loader is stubbed rather than called
// through, and the child reports whether any loader ran and whether require()
// added any environment variable, whatever loader was used.
for (const modulePath of GUARDED_MODULES) {
  test(`requiring ${path.relative(ROOT, modulePath)} does not load the developer's .env`, () => {
    const emptyDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-point-test-'));
    try {
      const dotenvPath = JSON.stringify(require.resolve('dotenv'));
      const script = `
        const dotenv = require(${dotenvPath});
        const counts = { dotenvConfig: 0, loadEnvFile: 0 };
        dotenv.config = () => { counts.dotenvConfig += 1; return { parsed: {} }; };
        process.loadEnvFile = () => { counts.loadEnvFile += 1; };
        const before = Object.keys(process.env).sort();
        require(${JSON.stringify(modulePath)});
        const after = Object.keys(process.env).sort();
        const added = after.filter((name) => !before.includes(name));
        process.stdout.write(JSON.stringify({ counts, added }));
      `;
      const output = execFileSync(process.execPath, ['-e', script], {
        cwd: emptyDirectory,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          DOTENV_CONFIG_PATH: path.join(emptyDirectory, 'missing.env'),
        },
      });
      const report = JSON.parse(output);
      assert.deepEqual(report.counts, { dotenvConfig: 0, loadEnvFile: 0 });
      assert.deepEqual(report.added, [], 'requiring the module must not add environment variables');
    } finally {
      fs.rmSync(emptyDirectory, { recursive: true, force: true });
    }
  });
}
