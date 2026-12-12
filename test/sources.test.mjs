import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSitemap, parseRoutes, resolveRoutes, extractLinks, rebase, listHtmlFiles, isPprShell, loadSitemap } from '../src/sources.mjs';
import { parseDuration, parseHeaders } from '../src/cli.mjs';

const fixture = (p) => fileURLToPath(new URL('./fixtures/' + p, import.meta.url));

test('parseSitemap: urlset with CDATA and entities', () => {
  const { urls, indexes } = parseSitemap('<urlset><url><loc>https://a.test/x?a=1&amp;b=2</loc><lastmod>2026-01-01</lastmod></url><url><loc><![CDATA[https://a.test/y]]></loc></url></urlset>');
  assert.deepEqual(urls, ['https://a.test/x?a=1&b=2', 'https://a.test/y']); assert.deepEqual(indexes, []);
});
test('parseSitemap: sitemap index', () => {
  const { urls, indexes } = parseSitemap('<sitemapindex><sitemap><loc>https://a.test/s1.xml</loc></sitemap><sitemap><loc>https://a.test/s2.xml</loc></sitemap></sitemapindex>');
  assert.deepEqual(indexes, ['https://a.test/s1.xml', 'https://a.test/s2.xml']); assert.deepEqual(urls, []);
});
test('loadSitemap: follows indexes, guards against loops, reads files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nsa-sm-'));
  const idx = join(dir, 'index.xml'); const a = join(dir, 'a.xml');
  writeFileSync(idx, '<sitemapindex><sitemap><loc>' + a + '</loc></sitemap><sitemap><loc>' + idx + '</loc></sitemap></sitemapindex>');
  writeFileSync(a, '<urlset><url><loc>https://a.test/1</loc></url><url><loc>https://a.test/2</loc></url></urlset>');
  assert.deepEqual(await loadSitemap(idx, async () => { throw new Error('no network'); }), ['https://a.test/1', 'https://a.test/2']);
  await assert.rejects(() => loadSitemap(join(dir, 'missing.xml'), async () => {}), /sitemap .*missing\.xml/);
});
test('parseRoutes: comma list, file with comments, JSON array', () => {
  assert.deepEqual(parseRoutes('/a, /b ,/c'), ['/a', '/b', '/c']);
  const dir = mkdtempSync(join(tmpdir(), 'nsa-r-'));
  const f = join(dir, 'routes.txt'); writeFileSync(f, '# marketing\n/\n/pricing  # plans\n\n/blog\n');
  assert.deepEqual(parseRoutes(f), ['/', '/pricing', '/blog']);
  const j = join(dir, 'routes.json'); writeFileSync(j, JSON.stringify(['/x', 'y', 'https://other.test/z']));
  assert.deepEqual(parseRoutes(j), ['/x', 'y', 'https://other.test/z']);
});
test('resolveRoutes: against the base origin; absolute URLs untouched; relative needs a base', () => {
  assert.deepEqual(resolveRoutes(['/a', 'b', 'https://x.test/c?d=1'], 'http://localhost:3000/some/page'), ['http://localhost:3000/a', 'http://localhost:3000/b', 'https://x.test/c?d=1']);
  assert.throws(() => resolveRoutes(['/a'], undefined), /needs a base URL/);
});
test('extractLinks: same-origin only, no fragments, mail/tel/js/assets/_next skipped', () => {
  const html = '<a href="/a">a</a><a href="/a#frag">a2</a><a href=\'/b?x=1\'>b</a><a href="https://other.test/x">ext</a><a href="mailto:x@y.z">m</a><a href="javascript:void(0)">j</a><a href="/f.pdf">pdf</a><a href="/_next/static/x">n</a><a href="c/d">rel</a><a class="x" href="#top">top</a>';
  assert.deepEqual(extractLinks(html, 'http://h.test/sub/page').sort(), ['http://h.test/a', 'http://h.test/b?x=1', 'http://h.test/sub/c/d']);
});
test('rebase: keeps path and query, swaps origin', () => {
  assert.equal(rebase('https://www.example.com/a/b?x=1#h', 'http://localhost:3000/ignored'), 'http://localhost:3000/a/b?x=1#h');
});
test('listHtmlFiles: skips _not-found / error pages by default (including by .meta status), includes them on request', () => {
  const dir = fixture('next-build/app');
  assert.deepEqual(listHtmlFiles(dir).map((f) => f.label), ['dyn.html', 'index.html', 'plain.html', 'static.html']);
  assert.ok(listHtmlFiles(dir, { includeErrorPages: true }).some((f) => f.label === '_not-found.html'));
});
test('isPprShell: true only when .meta has a postponed state', () => {
  assert.equal(isPprShell(fixture('next-build/app/dyn.html')), true);
  assert.equal(isPprShell(fixture('next-build/app/plain.html')), false);
  assert.equal(isPprShell(fixture('real/dyn.html')), false);
});
test('parseDuration', () => {
  assert.equal(parseDuration('15000'), 15000); assert.equal(parseDuration('15s'), 15000); assert.equal(parseDuration('250ms'), 250); assert.equal(parseDuration('1.5s'), 1500);
  assert.throws(() => parseDuration('soon'), /--timeout expects/); assert.throws(() => parseDuration('0'), /greater than 0/);
});
test('parseHeaders', () => {
  assert.deepEqual(parseHeaders(['Cookie: a=b; c=d', 'X-Token:abc']), { Cookie: 'a=b; c=d', 'X-Token': 'abc' });
  assert.throws(() => parseHeaders(['nocolon']), /--header expects/);
});
