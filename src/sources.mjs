// Where the pages to audit come from: explicit URLs, route lists, sitemaps, link crawl, build folders.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const entity = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

/** Parse a --routes value: a file (one path/URL per line, # comments, or a JSON array) or a comma separated list. */
export function parseRoutes(value) {
  let text = value;
  if (existsSync(value) && statSync(value).isFile()) text = readFileSync(value, 'utf8');
  text = text.trim();
  if (text.startsWith('[')) {
    const arr = JSON.parse(text);
    if (!Array.isArray(arr)) throw new Error('routes JSON must be an array of strings');
    return arr.map(String).map((s) => s.trim()).filter(Boolean);
  }
  return text.split(/[\n,]/).map((l) => l.replace(/\s+#.*$/, '').trim()).filter((l) => l && !l.startsWith('#'));
}

/** Resolve routes ("/a", "a", or full URLs) against a base URL. */
export function resolveRoutes(routes, base) {
  return routes.map((r) => {
    if (/^https?:\/\//i.test(r)) return r;
    if (!base) throw new Error('route "' + r + '" needs a base URL: pass --url http://localhost:3000');
    return new URL(r, new URL(base).origin + '/').toString();
  });
}

/** Extract <loc> URLs from a sitemap or sitemap index (text). */
export function parseSitemap(xml) {
  const urls = []; const indexes = [];
  for (const blk of xml.matchAll(/<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi)) {
    const m = /<loc>\s*([\s\S]*?)\s*<\/loc>/i.exec(blk[1]); if (m) indexes.push(entity(m[1].replace(/<!\[CDATA\[|\]\]>/g, '')));
  }
  const rest = xml.replace(/<sitemap\b[\s\S]*?<\/sitemap>/gi, '');
  for (const m of rest.matchAll(/<url\b[^>]*>[\s\S]*?<loc>\s*([\s\S]*?)\s*<\/loc>/gi)) urls.push(entity(m[1].replace(/<!\[CDATA\[|\]\]>/g, '')));
  return { urls, indexes };
}

/** Load a sitemap (URL or file), following sitemap indexes up to maxDepth levels. */
export async function loadSitemap(ref, fetcher, { maxDepth = 3, max = 5000, seen = new Set() } = {}) {
  if (seen.has(ref) || maxDepth < 0) return [];
  seen.add(ref);
  let xml;
  if (/^https?:\/\//i.test(ref)) {
    const r = await fetcher(ref);
    if (!r.ok) throw new Error('sitemap ' + ref + ': ' + (r.error || 'fetch failed'));
    if (r.status < 200 || r.status >= 300) throw new Error('sitemap ' + ref + ': HTTP ' + r.status);
    xml = r.html;
  } else {
    try { xml = readFileSync(ref, 'utf8'); } catch (e) { throw new Error('sitemap ' + ref + ': ' + e.message); }
  }
  const { urls, indexes } = parseSitemap(xml);
  const out = [...urls];
  for (const idx of indexes) { if (out.length >= max) break; out.push(...await loadSitemap(idx, fetcher, { maxDepth: maxDepth - 1, max, seen })); }
  return out.slice(0, max);
}

const SKIP_EXT = /\.(?:pdf|png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|json|xml|txt|zip|gz|mp4|webm|mp3|woff2?|ttf|map|rss|atom)$/i;

/** Same-origin links of an HTML page, without fragments, for the crawler. */
export function extractLinks(html, pageUrl) {
  const out = new Set();
  const origin = new URL(pageUrl).origin;
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = entity((m[1] ?? m[2] ?? '').trim());
    if (!raw || /^(?:#|mailto:|tel:|javascript:|data:)/i.test(raw)) continue;
    let u; try { u = new URL(raw, pageUrl); } catch { continue; }
    if (u.origin !== origin || !/^https?:$/.test(u.protocol)) continue;
    if (u.pathname.startsWith('/_next/') || SKIP_EXT.test(u.pathname)) continue;
    u.hash = '';
    out.add(u.toString());
  }
  return [...out];
}

/** Rewrite the origin of url onto base (so a production sitemap can be audited on localhost). */
export function rebase(url, base) {
  const u = new URL(url); const b = new URL(base);
  u.protocol = b.protocol; u.host = b.host;
  return u.toString();
}

const ERROR_PAGES = new Set(['_not-found', '_global-error', '_error', '404', '500', '_offline']);
const SKIP_DIRS = new Set(['node_modules', '.git']);

/** All .html files below dir (or the file itself), minus Next's own error pages. */
export function listHtmlFiles(target, { includeErrorPages = false } = {}) {
  const st = statSync(target);
  if (!st.isDirectory()) return [{ file: target, label: target }];
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name); const s = statSync(p);
      if (s.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(p); continue; }
      if (!name.endsWith('.html')) continue;
      const rel = relative(target, p).split(sep).join('/');
      if (!includeErrorPages) {
        const parts = rel.replace(/\.html$/, '').split('/');
        if (parts.some((x) => ERROR_PAGES.has(x))) continue;
        const meta = readMeta(p);
        if (meta && typeof meta.status === 'number' && (meta.status < 200 || meta.status >= 300)) continue;
      }
      files.push({ file: p, label: rel });
    }
  };
  walk(target);
  return files;
}

/** Next writes <page>.meta next to <page>.html in .next/server/app; "postponed" marks a PPR shell. */
export function readMeta(htmlFile) {
  const metaFile = htmlFile.replace(/\.html$/, '.meta');
  if (!existsSync(metaFile)) return null;
  try { return JSON.parse(readFileSync(metaFile, 'utf8')); } catch { return null; }
}
export const isPprShell = (htmlFile) => { const m = readMeta(htmlFile); return !!(m && typeof m.postponed === 'string' && m.postponed.length > 0); };
