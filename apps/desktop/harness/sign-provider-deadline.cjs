// node apps/desktop/harness/sign-provider-deadline.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../electron/services/sign-provider.ts'), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function makeProvider() {
  const context = {
    exports: {}, require: () => ({}), console, URL, URLSearchParams,
    // Production deadlines are accelerated; renderer and network are isolated mocks.
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 2000 ? 50 : ms), clearTimeout,
  };
  vm.runInNewContext(code, context);
  return context.exports.signProvider;
}

(async () => {
  const provider = makeProvider();
  let requests = 0;
  const win = { webContents: { executeJavaScript: (script) => vm.runInNewContext(script, {
    window: { byted_acrawler: { frontierSign() {} } }, AbortController,
    setTimeout: () => 1, clearTimeout() {},
    fetch: (url) => {
      requests++;
      provider.markerHit = `${url}&X-Bogus=test-signature`;
      // The response NEVER completes, but the signature is already available.
      return new Promise(() => {});
    },
  }) } };
  const signed = await provider.fetchIm(win, '1234567890123');
  assert.equal(requests, 1);
  assert.equal(new URL(signed).searchParams.get('X-Bogus'), 'test-signature');
  assert.equal(provider.marker, null);
  console.log('PASS: captured signature resolves despite a hung HTTP response');

  const stalled = makeProvider();
  let closed = false;
  stalled.ensureWindow = async () => ({ webContents: { executeJavaScript: () => new Promise(() => {}) } });
  stalled.touchIdle = () => {};
  stalled.closeWindow = () => { closed = true; };
  await assert.rejects(stalled.provider({ uniqueId: 'test', roomId: '1234567890123' }), /서명 요청 시간 초과/);
  assert.equal(closed, true);
  assert.equal(stalled.marker, null);
  console.log('PASS: hung renderer rejects and closes the failed window for fallback');

  const failed = makeProvider();
  await assert.rejects(failed.fetchIm({ webContents: { executeJavaScript: async () => { throw Error('destroyed'); } } }, '123'), /destroyed/);
  assert.equal(failed.marker, null);
  console.log('PASS: destroyed renderer preserves rejection and cleans marker');

  const unsigned = makeProvider();
  await assert.rejects(unsigned.fetchIm({ webContents: { executeJavaScript: async () => 'ERR:서명 SDK 가 올라오지 않았습니다' } }, '123'), /서명 SDK/);
  console.log('PASS: missing SDK still rejects for fallback');
})().catch((err) => { console.error(err); process.exitCode = 1; });
