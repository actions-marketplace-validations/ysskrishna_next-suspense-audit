import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, scan, words, classifyDigest } from '../src/analyze.mjs';

const real = (n) => readFileSync(new URL('./fixtures/real/' + n + '.html', import.meta.url), 'utf8');
const syn = (n) => readFileSync(new URL('./fixtures/synthetic/' + n + '.html', import.meta.url), 'utf8');
const codes = (r) => r.findings.map((f) => f.code);

test('words(): counts letter/digit runs, decodes entities, ignores punctuation', () => {
  assert.equal(words('Hello, world!'), 2);
  assert.equal(words("don't stop – 42 times"), 4);
  assert.equal(words('Tom &amp; Jerry&nbsp;rule &#39;ok&#39;'), 4);
  assert.equal(words('   '), 0);
  assert.equal(words('日本語 テキスト'), 2);
});

test('classifyDigest()', () => {
  assert.deepEqual(classifyDigest('NEXT_HTTP_ERROR_FALLBACK;404'), { kind: 'http', status: 404 });
  assert.deepEqual(classifyDigest('NEXT_HTTP_ERROR_FALLBACK;403'), { kind: 'http', status: 403 });
  assert.deepEqual(classifyDigest('NEXT_NOT_FOUND'), { kind: 'http', status: 404 });
  assert.equal(classifyDigest('NEXT_REDIRECT;replace;/plain;307;').kind, 'redirect');
  assert.equal(classifyDigest('NEXT_REDIRECT;replace;/plain;307;').target, '/plain');
  assert.equal(classifyDigest('BAILOUT_TO_CLIENT_SIDE_RENDERING').kind, 'csr-bailout');
  assert.equal(classifyDigest('2259498013').kind, 'error');
  assert.equal(classifyDigest('').kind, 'client-render');
});

// ---- real Next.js 16.5.1 / React 19 output captured from next build && next start --------------------
test('real: prerendered static page behind a loading.tsx is OK', () => {
  const r = audit(real('static'), { status: 200 });
  assert.equal(r.verdict, 'OK'); assert.equal(r.severity, 'ok');
  assert.ok(r.mainWords >= 50); assert.equal(r.hiddenWords, 0);
});
test('real: plain page is OK', () => assert.equal(audit(real('plain'), { status: 200 }).verdict, 'OK'));
test('real: dynamic page with loading.tsx is TRAPPED (content in hidden S: blocks, fallback in <main>)', () => {
  const r = audit(real('dyn'), { status: 200 });
  assert.equal(r.verdict, 'TRAPPED'); assert.equal(r.severity, 'error');
  assert.equal(r.mainWords, 0); assert.ok(r.hiddenWords >= 50);
  assert.match(r.reason, /hidden streaming blocks/);
});
test('real: Suspense widget below real content is OK (streams after the shell, main already has the content)', () => {
  const r = audit(real('partial'), { status: 200 });
  assert.equal(r.verdict, 'OK');
  assert.ok(r.mainWords >= 50); assert.ok(r.fallbackWords > 0, 'the "Loading reviews" fallback must not count as content');
});
test('real: server error in a boundary ($RX) leaves only the fallback: FALLBACK_ONLY + ERROR_BOUNDARY', () => {
  const r = audit(real('err'), { status: 200 });
  assert.equal(r.verdict, 'FALLBACK_ONLY');
  assert.deepEqual(codes(r), ['FALLBACK_ONLY', 'ERROR_BOUNDARY']);
  assert.equal(r.findings[1].severity, 'warn');
  assert.match(r.findings[1].message, /errored on the server \(digest 2259498013\)/);
  assert.equal(r.boundaries.errored, 1);
});
test('real: --fail-on-error-boundary promotes ERROR_BOUNDARY to an error', () => {
  const r = audit(real('err'), { status: 200, failOnErrorBoundary: true });
  assert.equal(r.findings.find((f) => f.code === 'ERROR_BOUNDARY').severity, 'error');
});
test('real: notFound() after the stream started is a SOFT_404 (HTTP 200, NEXT_HTTP_ERROR_FALLBACK;404 in $RX)', () => {
  const r = audit(real('missing'), { status: 200 });
  assert.equal(r.verdict, 'SOFT_404'); assert.equal(r.severity, 'error');
  assert.ok(!codes(r).includes('FALLBACK_ONLY'), 'explained by the 404, not reported twice');
});
test('real: the same page with a real 404 status is an HTTP_ERROR, not a SOFT_404', () => {
  const r = audit(real('missing'), { status: 404 });
  assert.equal(r.verdict, 'HTTP_ERROR'); assert.ok(!codes(r).includes('SOFT_404'));
});
test('real: redirect() after the stream started is a STREAMED_REDIRECT warning (meta refresh, HTTP 200)', () => {
  const r = audit(real('redir'), { status: 200 });
  assert.equal(r.verdict, 'STREAMED_REDIRECT'); assert.equal(r.severity, 'warn');
  assert.match(r.reason, /\/plain/);
});
test('real: a stream cut off by the timeout is TIMEOUT + FALLBACK_ONLY on the partial HTML', () => {
  const r = audit(real('stuck'), { status: 200, timedOut: true, timeoutMs: 3000 });
  assert.equal(r.verdict, 'TIMEOUT'); assert.equal(r.severity, 'error');
  assert.ok(codes(r).includes('FALLBACK_ONLY'));
  assert.match(r.reason, /3000 ms/);
});
test('real: a stuck page that somehow finished with no resolved content is FALLBACK_ONLY', () => {
  const r = audit(real('stuck'), { status: 200 });
  assert.equal(r.verdict, 'FALLBACK_ONLY'); assert.equal(r.boundaries.unresolved, 1);
});

// ---- synthetic / older React output ------------------------------------------------------------------
test('react 18 style streaming: fallback in <main>, content in <div hidden id="S:0"> with $RC', () => {
  assert.equal(audit(syn('react18-streaming')).verdict, 'TRAPPED');
});
test('legacy fixtures keep their verdicts', () => {
  assert.equal(audit(syn('trapped')).verdict, 'TRAPPED');
  assert.equal(audit(syn('attrorder')).verdict, 'TRAPPED'); // id before/after hidden
  assert.equal(audit(syn('ok')).verdict, 'OK');
  assert.equal(audit(syn('thin')).verdict, 'THIN');
  assert.equal(audit(syn('nomain')).verdict, 'EMPTY_SHELL');
  assert.equal(audit(syn('mostly')).verdict, 'MOSTLY_HIDDEN');
});
test('script payloads (RSC flight data) are not counted as words', () => {
  const r = audit(syn('ok')); assert.equal(r.mainWords, r.bodyWords);
});
test('nested divs inside a hidden block are counted', () => assert.ok(audit(syn('trapped')).hiddenWords > 30));
test('hidden <table id="S:2"> segments (React uses table/tbody/svg parents) are recognised', () => {
  const r = audit(syn('hidden-table')); assert.equal(r.verdict, 'TRAPPED'); assert.equal(r.hiddenBlocks, 1);
});
test('a long text-only fallback inside a pending boundary does not count as content', () => {
  const r = audit(syn('big-fallback'));
  assert.equal(r.verdict, 'FALLBACK_ONLY'); assert.equal(r.mainWords, 0); assert.ok(r.fallbackWords > 50);
});
test('empty application shell (client-only app) is EMPTY_SHELL', () => {
  const r = audit(syn('csr-shell')); assert.equal(r.verdict, 'EMPTY_SHELL'); assert.equal(r.severity, 'error');
});
test('next dev output (data-next-hide-fouc) warns that it is not a production build', () => {
  const r = audit(syn('dev-fouc')); assert.ok(codes(r).includes('HIDE_FOUC')); assert.equal(r.findings.find((f) => f.code === 'HIDE_FOUC').severity, 'warn');
});
test('client-side-rendering bailout boundary is reported as ERROR_BOUNDARY', () => {
  const r = audit(syn('bailout'));
  assert.ok(codes(r).includes('ERROR_BOUNDARY')); assert.match(r.findings.find((f) => f.code === 'ERROR_BOUNDARY').message, /fell back to client rendering/);
  assert.equal(r.verdict, 'FALLBACK_ONLY');
});
test('inline error boundary (<!--$!--> with data-dgst) after real content is only a warning', () => {
  const r = audit(syn('error-inline'));
  assert.equal(r.verdict, 'ERROR_BOUNDARY'); assert.equal(r.severity, 'warn');
  assert.match(r.reason, /digest 1234567: Boom: database offline/);
  assert.equal(audit(syn('error-inline'), { failOnErrorBoundary: true }).severity, 'error');
});
test('<meta name="next-error" content="not-found"> on a 200 is SOFT_404; in a static file too', () => {
  assert.equal(audit(syn('notfound-meta'), { status: 200 }).verdict, 'SOFT_404');
  assert.equal(audit(syn('notfound-meta')).verdict, 'SOFT_404');
});
test('truncated HTML (stream cut mid-tag) does not throw and reports the pending boundary', () => {
  const r = audit(syn('unterminated'));
  assert.equal(r.verdict, 'TRAPPED'); // the S:0 block was already opened, so words are counted
  const s = scan('<html><body><!--$?--><template id="B:0"></template><main>Loading</main><!--/$--><div hidden id="S:0"><main><p>par');
  assert.equal(s.hiddenWords, 1);
});
test('nested boundaries: a pending boundary inside a resolved one only hides its own fallback', () => {
  const r = audit(syn('nested-boundaries'));
  assert.equal(r.verdict, 'OK'); assert.ok(r.fallbackWords >= 2); assert.equal(r.boundaries.pending, 1);
});
test('identifierPrefix ids (app-S:0 / app-B:0) are recognised', () => {
  assert.equal(audit(syn('prefixed-ids')).verdict, 'TRAPPED');
});
test('minMain is respected', () => {
  assert.equal(audit(syn('thin'), { minMain: 3 }).verdict, 'OK');
  assert.equal(audit(syn('ok'), { minMain: 500 }).verdict, 'THIN');
});
test('PPR static shell: pending boundaries are expected, reported as info (not a failure)', () => {
  const html = readFileSync(new URL('./fixtures/next-build/app/dyn.html', import.meta.url), 'utf8');
  const plain = audit(html); assert.equal(plain.severity, 'error');
  const ppr = audit(html, { ppr: true }); assert.equal(ppr.verdict, 'PPR_SHELL'); assert.equal(ppr.severity, 'info');
});
test('non-2xx status is HTTP_ERROR', () => {
  const r = audit(syn('ok'), { status: 503 }); assert.equal(r.verdict, 'HTTP_ERROR'); assert.match(r.reason, /503/);
});
test('script bodies containing "<" and fake tags do not confuse the scanner', () => {
  const html = '<html><body><main><p>' + 'word '.repeat(60) + '</p></main><script>if (a<b) { document.write("<main hidden id=\\"S:9\\">x y z</main>") }<\/script></body></html>';
  const r = audit(html); assert.equal(r.verdict, 'OK'); assert.equal(r.hiddenBlocks, 0);
});
test('uppercase tags, single-quoted attributes and extra whitespace', () => {
  const html = "<HTML><BODY><MAIN>Loading</MAIN><DIV  HIDDEN  ID='S:0' ><P>" + 'real '.repeat(70) + '</P></DIV></BODY></HTML>';
  assert.equal(audit(html).verdict, 'TRAPPED');
});
test('empty input does not throw', () => {
  assert.equal(audit('').verdict, 'EMPTY_SHELL');
});

test('prerendered page whose $RC script was stripped (strict CSP build) is still TRAPPED', () => {
  const html = syn('react18-streaming').replace(/<script>\$RC\("B:0","S:0"\)<\/script>/, '');
  assert.ok(!html.includes('$RC("B:0"'));
  assert.equal(audit(html).verdict, 'TRAPPED');
});
test('large documents stay fast (1 MB+ with 400 script tags)', () => {
  const chunk = '<p>' + 'lorem ipsum dolor sit amet '.repeat(40) + '</p><script>self.__next_f.push([1,"' + 'x'.repeat(2000) + '"])<\/script>';
  const html = '<html><body><main>' + chunk.repeat(400) + '</main></body></html>';
  const t0 = Date.now(); const r = audit(html); const ms = Date.now() - t0;
  assert.equal(r.verdict, 'OK'); assert.ok(html.length > 1e6); assert.ok(ms < 3000, ms + ' ms');
});
test('non-ASCII text whose lower-casing changes its length does not shift scanner offsets', () => {
  const html = '<html><body><main>' + 'İİİİ '.repeat(30) + '<script>var a="<\/SCRIPT>";<\/script>' + 'word '.repeat(60) + '</main></body></html>';
  assert.equal(audit(html).verdict, 'OK');
});

test('$RX with an empty digest (as on nextjs.org itself) is a client-render fallback, worded as such, and does not fail healthy pages', () => {
  const html = '<html><body><main><p>' + 'word '.repeat(80) + '</p></main><!--$?--><template id="B:0"></template><!--/$--><!--$?--><template id="B:1"></template><!--/$--><script>$RX("B:0","");$RX("B:1","")<\/script></body></html>';
  const r = audit(html, { status: 200 });
  assert.equal(r.verdict, 'ERROR_BOUNDARY'); assert.equal(r.severity, 'warn');
  assert.match(r.reason, /2 Suspense boundaries: 2 fell back to client rendering/);
  assert.equal(audit(html, { failOnErrorBoundary: true }).severity, 'error');
});
