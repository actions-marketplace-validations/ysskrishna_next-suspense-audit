// Runs the composite action's bash step exactly as the runner does (inputs arrive as NSA_* env vars),
// against the local mock server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { startMock } from './mock-server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const yml = readFileSync(join(ROOT, 'action.yml'), 'utf8');
const STEP = yml.split('      run: |\n')[1].split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n');
const defaults = {};
// Defaults come from action.yml itself so the test can never drift from it.
for (const m of yml.matchAll(/^  ([a-z-]+):\n(?:    .*\n)*?    default: '([^']*)'/gm)) defaults['NSA_' + m[1].toUpperCase().replace(/-/g, '_')] = m[2];
const ENVMAP = { URLS: 'urls', ROUTES: 'routes', SITEMAP: 'sitemap', REBASE: 'rebase', CRAWL: 'crawl', DEPTH: 'depth', MAX_PAGES: 'max-pages', DIR: 'dir', MIN_MAIN: 'min-main', TIMEOUT: 'timeout', HEADERS: 'headers', UA: 'user-agent', FAIL_EB: 'fail-on-error-boundary', FAIL_WARN: 'fail-on-warn', WARN_ONLY: 'warn-only', WAIT: 'wait-seconds' };

const step = (inputs, { cwd = ROOT } = {}) => {
  const env = { PATH: process.env.PATH, NSA_BIN: join(ROOT, 'bin/next-suspense-audit.mjs') };
  for (const [k, name] of Object.entries(ENVMAP)) {
    const d = yml.match(new RegExp('^  ' + name + ':\\n(?:    .*\\n)*?    default: \'([^\']*)\'', 'm'));
    env['NSA_' + k] = d ? d[1] : '';
  }
  Object.assign(env, inputs);
  return new Promise((resolve) => execFile('bash', ['-c', STEP], { env, cwd, timeout: 60000 }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
};

let mock; let U;
before(async () => { mock = await startMock(); U = mock.url; });
after(async () => { await mock.close(); });

test('every input in action.yml is wired to an NSA_* env var and an argument', () => {
  const inputs = [...yml.matchAll(/^  ([a-z-]+):\n    description:/gm)].map((m) => m[1]);
  assert.deepEqual(inputs.sort(), Object.values(ENVMAP).sort());
  for (const name of inputs) assert.ok(yml.includes('inputs.' + name + ' }}'), name);
});
test('every scalar in the inputs block is YAML-safe (quoted when it contains ": " or " #")', () => {
  for (const l of yml.split('\n')) {
    const m = /^\s+(?:description|default): (.*)$/.exec(l); if (!m) continue;
    if (/^['"]/.test(m[1])) continue;
    assert.ok(!/: | #/.test(m[1]), 'unquoted scalar would break YAML: ' + l);
  }
});
test('inputs are passed through env, never interpolated into the script', () => {
  assert.ok(!/\$\{\{/.test(STEP), 'no \${{ }} expressions inside the run script');
});
test('healthy URLs pass (exit 0)', async () => {
  const r = await step({ NSA_URLS: U + '/plain ' + U + '/static', NSA_WAIT: '5' }); assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /2 pages: 2 ok/);
});
test('newline-separated URLs; trapped page fails (exit 1)', async () => {
  const r = await step({ NSA_URLS: U + '/plain\n' + U + '/dyn\n' }); assert.equal(r.code, 1); assert.match(r.stdout, /TRAPPED/);
});
test('waits for a server that starts late', async () => {
  const probe = http.createServer(); await new Promise((res) => probe.listen(0, '127.0.0.1', res)); const port = probe.address().port; await new Promise((res) => probe.close(res));
  const pending = step({ NSA_URLS: 'http://127.0.0.1:' + port + '/dyn', NSA_WAIT: '10' });
  await new Promise((res) => setTimeout(res, 1500));
  const late = await startMock(port);
  try { const r = await pending; assert.equal(r.code, 1, r.stdout + r.stderr); assert.match(r.stdout, /TRAPPED/); } finally { await late.close(); }
});
test('a server that never answers fails after wait-seconds (exit 2)', async () => {
  const r = await step({ NSA_URLS: 'http://127.0.0.1:1/', NSA_WAIT: '1' }); assert.equal(r.code, 2); assert.match(r.stderr, /did not answer within 1s/);
});
test('warn-only never fails', async () => {
  const r = await step({ NSA_URLS: U + '/dyn', NSA_WARN_ONLY: 'true' }); assert.equal(r.code, 0); assert.match(r.stdout, /TRAPPED/);
});
test('dir input (prerendered HTML) works with and without urls', async () => {
  const dir = join(ROOT, 'test/fixtures/next-build/app');
  assert.equal((await step({ NSA_DIR: dir })).code, 0);
  assert.equal((await step({ NSA_DIR: dir, NSA_URLS: U + '/plain' })).code, 0);
  assert.equal((await step({ NSA_DIR: join(ROOT, 'test/fixtures/synthetic'), NSA_URLS: '' })).code, 1);
});
test('routes + sitemap + rebase + crawl inputs', async () => {
  const a = await step({ NSA_URLS: U + '/', NSA_ROUTES: '/plain,/err' }); assert.equal(a.code, 1); assert.match(a.stdout, /FALLBACK_ONLY\s+\S+\/err/);
  const b = await step({ NSA_URLS: U + '/', NSA_SITEMAP: U + '/sitemap-prod.xml', NSA_REBASE: 'true' }); assert.equal(b.code, 1); assert.match(b.stdout, /\/err\?a=1&b=2/); assert.ok(!/example\.com/.test(b.stdout));
  const c = await step({ NSA_URLS: U + '/', NSA_CRAWL: 'true', NSA_DEPTH: '1' }); assert.equal(c.code, 1); assert.match(c.stdout, /\/deep/);
});
test('headers input (one per line), user-agent and timeout are applied', async () => {
  mock.requests.length = 0;
  const r = await step({ NSA_URLS: U + '/plain', NSA_HEADERS: 'X-One: 1\nCookie: a=b\n', NSA_UA: 'Googlebot/2.1', NSA_TIMEOUT: '5s' });
  assert.equal(r.code, 0, r.stderr);
  const q = mock.requests.filter((x) => x.url === '/plain').pop(); // the first request is the --wait probe
  assert.equal(q.headers['x-one'], '1'); assert.equal(q.headers.cookie, 'a=b'); assert.equal(q.headers['user-agent'], 'Googlebot/2.1');
});
test('fail-on-error-boundary and fail-on-warn inputs', async () => {
  const p = U + '/syn/error-inline';
  assert.equal((await step({ NSA_URLS: p })).code, 0);
  assert.equal((await step({ NSA_URLS: p, NSA_FAIL_EB: 'true' })).code, 1);
  assert.equal((await step({ NSA_URLS: p, NSA_FAIL_WARN: 'true' })).code, 1);
});
test('shell metacharacters in inputs are data, not code', async () => {
  const flag = join(mkdtempSync(join(tmpdir(), 'nsa-inj-')), 'pwned');
  const r = await step({ NSA_URLS: U + '/plain $(touch ' + flag + ')', NSA_ROUTES: '/plain; touch ' + flag, NSA_HEADERS: 'X: $(touch ' + flag + ')', NSA_UA: '"; touch ' + flag + '; "' });
  assert.ok(!existsSync(flag), 'command substitution must not run'); rmSync(flag, { force: true });
  assert.notEqual(r.code, 0, 'garbage URL is rejected');
});
test('glob characters in inputs are not expanded by the shell (set -f)', async () => {
  const r = await step({ NSA_DIR: '*' }, { cwd: join(ROOT, 'test/fixtures/synthetic') }); assert.equal(r.code, 2); assert.match(r.stderr, /no such file or folder: \*/);
});
