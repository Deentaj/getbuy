const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const sourcePath = path.join(__dirname, '..', 'lib', 'errorReporting.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;
const compiledModule = { exports: {} };
new Function('exports', 'require', 'module', output)(
  compiledModule.exports,
  require,
  compiledModule,
);

const { createServerReportedError, formatErrorForUser } = compiledModule.exports;

test('does not expose correlation IDs in user-facing error messages', () => {
  const error = createServerReportedError('123e4567-e89b-42d3-a456-426614174000', 'Internal failure');
  const message = formatErrorForUser(error, 'Please try again.', 'test', 'Forgot password', async () => {});

  assert.equal(message, 'Please try again.');
});
