import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { startMock } from './mock-server.mjs';

const BIN = fileURLToPath(new URL('../bin/next-suspense-audit.mjs', import.meta.url));
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const fx = (p) => fileURLToPath(new URL('./fixtures/' + p, import.meta.url));
const cli = (args, { env = {} } = {}) => new Promise((resolve) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '', ...env }, timeout: 60000 }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
});
const json = async (args, opts) => { const r = await cli([...args, '--json'], opts); return { ...r, data: JSON.parse(r.stdout) }; };
const verdicts = (data) => Object.fromEntries(data.pages.map((p) => [p.page.replace(/^https?:\/\/[^/]+/, '') || '/', p.verdict]));

let mock; let U;
before(async () => { mock = await startMock(); U = mock.url; });
after(async () => { await mock.close(); });

test('--version and -v print the package version', async () => {
  assert.equal((await cli(['--version'])).stdout.trim(), PKG.version);
  assert.equal((await cli(['-v'])).stdout.trim(), PKG.version);
});
test('--help documents every flag and exit code', async () => {
  const r = await cli(['--help']); assert.equal(r.code, 0);
  for (const flag of ['--url', '--routes', '--sitemap', '--json', '--fail-on-error-boundary', '--timeout', '--version', '--help', '--header', '--user-agent', '--crawl', '--rebase', '--min-main', '--warn-only', '--wait']) assert.ok(r.stdout.includes(flag), flag);
  assert.match(r.stdout, /Exit codes\s+0 pass\s+1 audit found failures\s+2/);
});

test('usage errors exit 2 with a message', async () => {
  for (const args of [[], ['--bogus'], ['--timeout=soon', U + '/plain'], ['--header=nocolon', U + '/plain'], ['--min-main=abc', U + '/plain'], ['--routes=/a'], ['--rebase', '--sitemap=' + U + '/sitemap.xml'], ['--exclude=(', U + '/plain'], ['--url=notaurl'], ['./does-not-exist'], ['--concurrency=0', U + '/plain']]) {
    const r = await cli(args); assert.equal(r.code, 2, JSON.stringify(args) + ' -> ' + r.code + ' ' + r.stderr);
    assert.match(r.stderr, /next-suspense-audit:/);
  }
});

test('healthy page: exit 0', async () => {
  const r = await cli([U + '/plain']); assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /^OK\s+http:\/\/127\.0\.0\.1:\d+\/plain\s+main=\d+ hidden=0/m);
  assert.match(r.stdout, /1 page: 1 ok, 0 warnings, 0 failing/);
});
test('real Next.js dynamic route behind loading.tsx: TRAPPED, exit 1', async () => {
  const r = await cli(['--url', U + '/dyn']); assert.equal(r.code, 1);
  assert.match(r.stdout, /^TRAPPED\s/m);
});
test('--warn-only reports but exits 0', async () => {
  const r = await cli(['--warn-only', U + '/dyn']); assert.equal(r.code, 0); assert.match(r.stdout, /TRAPPED/);
});
test('--json shape and findings', async () => {
  const { code, data } = await json([U + '/dyn', U + '/plain', U + '/err']);
  assert.equal(code, 1); assert.equal(data.tool, 'next-suspense-audit'); assert.equal(data.version, PKG.version); assert.equal(data.failed, true);
  assert.deepEqual(data.summary, { pages: 3, ok: 1, warnings: 0, errors: 2, capped: false });
  assert.deepEqual(verdicts(data), { '/dyn': 'TRAPPED', '/plain': 'OK', '/err': 'FALLBACK_ONLY' });
  const err = data.pages.find((p) => p.page.endsWith('/err'));
  assert.deepEqual(err.findings.map((f) => f.code), ['FALLBACK_ONLY', 'ERROR_BOUNDARY']);
  assert.equal(err.status, 200);
});
test('--json stdout is pure JSON (diagnostics go to stderr)', async () => {
  const r = await cli(['--json', '--wait=3', U + '/plain']); assert.doesNotThrow(() => JSON.parse(r.stdout));
});

test('soft 404 and streamed redirect from real Next output', async () => {
  const { code, data } = await json([U + '/missing', U + '/redir']);
  assert.equal(code, 1); assert.deepEqual(verdicts(data), { '/missing': 'SOFT_404', '/redir': 'STREAMED_REDIRECT' });
});
test('Suspense widget below real content passes', async () => {
  assert.equal((await cli([U + '/partial'])).code, 0);
});

test('--url + --routes (comma list, and a file with comments); base page is audited too', async () => {
  const a = await json(['--url', U + '/plain', '--routes', '/dyn,/static']);
  assert.deepEqual(verdicts(a.data), { '/plain': 'OK', '/dyn': 'TRAPPED', '/static': 'OK' });
  const dir = mkdtempSync(join(tmpdir(), 'nsa-cli-')); const f = join(dir, 'routes.txt'); writeFileSync(f, '# our routes\n/static\n/err # broken\n');
  const b = await json(['--url', U + '/', '--routes', f]);
  assert.deepEqual(verdicts(b.data), { '/': 'OK', '/static': 'OK', '/err': 'FALLBACK_ONLY' }); assert.equal(b.code, 1);
});
test('--routes with a JSON array', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nsa-cli-')); const f = join(dir, 'routes.json'); writeFileSync(f, JSON.stringify(['/plain', '/static']));
  const r = await json(['--url', U, '--routes', f]); assert.equal(r.code, 0); assert.equal(r.data.summary.pages, 3);
});

test('--sitemap (urlset), exits 1 because /dyn is trapped', async () => {
  const r = await json(['--sitemap', U + '/sitemap.xml']);
  assert.equal(r.code, 1); assert.deepEqual(verdicts(r.data), { '/plain': 'OK', '/static': 'OK', '/dyn': 'TRAPPED' });
});
test('--sitemap index is followed', async () => {
  const r = await json(['--sitemap', U + '/sitemap-index.xml']);
  assert.deepEqual(verdicts(r.data), { '/plain': 'OK', '/missing': 'SOFT_404' });
});
test('--sitemap + --rebase audits a production sitemap on another origin', async () => {
  const r = await json(['--url', U + '/', '--sitemap', U + '/sitemap-prod.xml', '--rebase']);
  const seen = r.data.pages.map((p) => p.page);
  assert.ok(seen.includes(U + '/plain')); assert.ok(seen.includes(U + '/err?a=1&b=2'), seen.join());
  assert.ok(!seen.some((p) => p.includes('example.com')));
});
test('unreadable sitemap exits 2', async () => {
  const r = await cli(['--sitemap', U + '/nope.xml']); assert.equal(r.code, 2); assert.match(r.stderr, /sitemap .*HTTP 404/);
});

test('--crawl follows same-origin links only, skips assets and fragments, honours --depth', async () => {
  const one = await json(['--url', U + '/', '--crawl', '--depth', '1']);
  assert.deepEqual(Object.keys(verdicts(one.data)).sort(), ['/', '/deep', '/dyn', '/partial', '/plain', '/static']);
  const two = await json(['--url', U + '/', '--crawl', '--depth', '2']);
  assert.ok(Object.keys(verdicts(two.data)).includes('/err'));
  assert.ok(!two.data.pages.some((p) => /elsewhere|\.pdf|mailto|_next/.test(p.page)));
});
test('--max-pages caps the run and says so', async () => {
  const r = await json(['--url', U + '/', '--crawl', '--max-pages', '2']);
  assert.equal(r.data.summary.pages, 2); assert.equal(r.data.summary.capped, true);
  const t = await cli(['--sitemap', U + '/sitemap.xml', '--max-pages', '1']); assert.match(t.stdout, /stopped at --max-pages/);
});
test('--exclude skips matching URLs', async () => {
  const r = await json(['--sitemap', U + '/sitemap.xml', '--exclude', '/dyn$']); assert.deepEqual(Object.keys(verdicts(r.data)).sort(), ['/plain', '/static']); assert.equal(r.code, 0);
});

test('--timeout: a server that never answers is reported as TIMEOUT quickly', async () => {
  const t0 = Date.now(); const r = await json(['--timeout', '400', U + '/hang']);
  assert.equal(r.code, 1); assert.equal(r.data.pages[0].verdict, 'TIMEOUT'); assert.ok(Date.now() - t0 < 5000);
});
test('--timeout: a stream that stays open is analysed as partial HTML (TIMEOUT + FALLBACK_ONLY)', async () => {
  const r = await json(['--timeout=1s', U + '/stuck']);
  assert.equal(r.code, 1); const p = r.data.pages[0]; assert.equal(p.verdict, 'TIMEOUT');
  assert.ok(p.findings.some((f) => f.code === 'FALLBACK_ONLY')); assert.match(p.reason, /1000 ms/);
});
test('HTTP errors, non-HTML and unreachable servers', async () => {
  const r = await json([U + '/gone', U + '/boom', U + '/json', 'http://127.0.0.1:1/']);
  assert.deepEqual(verdicts(r.data), { '/gone': 'HTTP_ERROR', '/boom': 'HTTP_ERROR', '/json': 'NOT_HTML', '/': 'ERROR' });
  assert.equal(r.code, 1);
  assert.equal((await cli([U + '/json'])).code, 0, 'NOT_HTML is only a warning');
  assert.equal((await cli(['--fail-on-warn', U + '/json'])).code, 1);
});
test('redirects are followed and the final URL is reported', async () => {
  const r = await json([U + '/redirect']); assert.equal(r.code, 0); assert.equal(r.data.pages[0].finalUrl, U + '/plain');
});
test('--header and --user-agent are sent; default UA identifies the tool', async () => {
  mock.requests.length = 0;
  await cli(['--header', 'X-Test: abc', '--header=Cookie: a=b', '--user-agent', 'Googlebot/2.1', U + '/plain']);
  const q = mock.requests.find((x) => x.url === '/plain');
  assert.equal(q.headers['x-test'], 'abc'); assert.equal(q.headers.cookie, 'a=b'); assert.equal(q.headers['user-agent'], 'Googlebot/2.1');
  mock.requests.length = 0; await cli([U + '/plain']);
  assert.match(mock.requests.find((x) => x.url === '/plain').headers['user-agent'], /^next-suspense-audit\/\d+\.\d+\.\d+ /);
});
test('--min-main changes the threshold', async () => {
  assert.equal((await cli(['--min-main=200', U + '/plain'])).code, 0, 'THIN is a warning');
  assert.equal((await cli(['--min-main=200', '--fail-on-warn', U + '/plain'])).code, 1);
});
test('--fail-on-error-boundary only matters for errored boundaries that are not already failures', async () => {
  const p = U + '/syn/error-inline';
  assert.equal((await cli([p])).code, 0);
  const r = await cli(['--fail-on-error-boundary', p]); assert.equal(r.code, 1); assert.match(r.stdout, /ERROR_BOUNDARY/);
});
test('synthetic edge cases over HTTP', async () => {
  const r = await json([U + '/syn/react18-streaming', U + '/syn/csr-shell', U + '/syn/dev-fouc', U + '/syn/notfound-meta', U + '/syn/hidden-table']);
  assert.deepEqual(verdicts(r.data), { '/syn/react18-streaming': 'TRAPPED', '/syn/csr-shell': 'EMPTY_SHELL', '/syn/dev-fouc': 'HIDE_FOUC', '/syn/notfound-meta': 'SOFT_404', '/syn/hidden-table': 'TRAPPED' });
});

test('local build folder: PPR shells are info, error pages skipped, exit 0', async () => {
  const r = await json([fx('next-build/app')]);
  assert.equal(r.code, 0); const v = verdicts(r.data);
  assert.equal(v['/dyn.html'] ?? v['dyn.html'], 'PPR_SHELL'); assert.ok(!Object.keys(v).some((k) => k.includes('_not-found')));
  assert.equal(r.data.summary.warnings, 1, 'index.html is a thin page');
});
test('local build folder: a prerendered page with trapped content fails (--dir, nested folders, single file)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nsa-build-'));
  const bad = readFileSync(fx('synthetic/react18-streaming.html')); const good = readFileSync(fx('synthetic/ok.html'));
  const { mkdirSync } = await import('node:fs'); mkdirSync(join(dir, 'blog'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), good); writeFileSync(join(dir, 'blog', 'post.html'), bad);
  const r = await json(['--dir', dir]); assert.equal(r.code, 1);
  assert.deepEqual(Object.fromEntries(r.data.pages.map((p) => [p.page, p.verdict])), { 'blog/post.html': 'TRAPPED', 'index.html': 'OK' });
  assert.equal((await cli([join(dir, 'index.html')])).code, 0);
  assert.equal((await cli([join(dir, 'blog', 'post.html')])).code, 1);
});
test('--include-error-pages audits _not-found.html (which then reports its soft-404 markers)', async () => {
  const r = await json(['--include-error-pages', fx('next-build/app')]); assert.ok(r.data.pages.some((p) => p.page.includes('_not-found')));
});
test('folder and URL targets can be mixed', async () => {
  const r = await json([U + '/plain', fx('next-build/app')]); assert.equal(r.code, 0); assert.ok(r.data.summary.pages >= 5);
});

test('--wait waits for a server that starts late; gives up with exit 2', async () => {
  const probe = http.createServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r)); const port = probe.address().port; await new Promise((r) => probe.close(r));
  const pending = cli(['--wait=10', 'http://127.0.0.1:' + port + '/plain']);
  await new Promise((r) => setTimeout(r, 1200));
  const late = await startMock(port);
  try { const r = await pending; assert.equal(r.code, 0, r.stdout + r.stderr); } finally { await late.close(); }
  const dead = await cli(['--wait=1', 'http://127.0.0.1:' + port + '/plain']); assert.equal(dead.code, 2); assert.match(dead.stderr, /did not answer within 1s/);
});

test('GitHub Actions: annotations and step summary', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nsa-gh-')); const summary = join(dir, 'summary.md');
  const r = await cli([U + '/dyn', U + '/plain'], { env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary } });
  assert.equal(r.code, 1); assert.match(r.stdout, /^::error title=next-suspense-audit TRAPPED::http:\/\/127\.0\.0\.1:\d+\/dyn: /m);
  const md = readFileSync(summary, 'utf8'); assert.match(md, /### next-suspense-audit/); assert.match(md, /\| TRAPPED \|/); assert.match(md, /\| OK \|/);
  const j = await cli(['--json', U + '/dyn'], { env: { GITHUB_ACTIONS: 'true' } }); assert.doesNotThrow(() => JSON.parse(j.stdout), 'no annotations mixed into --json');
});
