// Programmatic API: import { run, audit } from 'next-suspense-audit'
import { readFileSync } from 'node:fs';
import { audit, CODES } from './analyze.mjs';
import { fetchPage, waitForServer, DEFAULT_UA, VERSION } from './fetch.mjs';
import { resolveRoutes, loadSitemap, extractLinks, rebase, listHtmlFiles, isPprShell } from './sources.mjs';

export { audit, words, scan, classifyDigest, CODES } from './analyze.mjs';
export { parseSitemap, parseRoutes, resolveRoutes, extractLinks } from './sources.mjs';
export { VERSION };

const norm = (u) => { try { const x = new URL(u); x.hash = ''; return x.toString(); } catch { return u; } };

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) || 1 }, async () => {
    for (;;) { const k = i++; if (k >= items.length) return; out[k] = await fn(items[k], k); }
  }));
  return out;
}

const errorRow = (page, code, message, extra = {}) => ({ page, verdict: code, severity: 'error', reason: message, findings: [{ code, severity: 'error', message }], mainWords: null, hiddenWords: null, ...extra });

/** Audit one live URL. Returns the row plus (non-enumerable) html for the crawler. */
export async function auditUrl(url, o = {}) {
  const r = await fetchPage(url, { timeout: o.timeout, headers: o.headers, userAgent: o.userAgent, fetchImpl: o.fetchImpl });
  if (!r.ok) {
    return r.timedOut ? errorRow(url, 'TIMEOUT', r.error) : errorRow(url, 'ERROR', r.error, r.status ? { status: r.status } : {});
  }
  const row = { page: url, status: r.status };
  if (r.finalUrl && norm(r.finalUrl) !== norm(url)) row.finalUrl = r.finalUrl;
  if (r.contentType && !/html|xml/i.test(r.contentType)) {
    const msg = 'content-type is ' + r.contentType.split(';')[0] + ', not HTML (skipped)';
    return Object.defineProperty({ ...row, verdict: 'NOT_HTML', severity: 'warn', reason: msg, findings: [{ code: 'NOT_HTML', severity: 'warn', message: msg }], mainWords: null, hiddenWords: null }, 'html', { value: '', enumerable: false });
  }
  const res = audit(r.html, { minMain: o.minMain, failOnErrorBoundary: o.failOnErrorBoundary, status: r.status, timedOut: r.timedOut, timeoutMs: o.timeout });
  return Object.defineProperty({ ...row, ...res }, 'html', { value: r.html, enumerable: false });
}

/** Audit one local HTML file. */
export function auditFile(file, label, o = {}) {
  let html;
  try { html = readFileSync(file, 'utf8'); } catch (e) { return errorRow(label, 'ERROR', e.message); }
  const ppr = isPprShell(file);
  const res = audit(html, { minMain: o.minMain, failOnErrorBoundary: o.failOnErrorBoundary, ppr });
  return { page: label, ...res };
}

/**
 * Run a full audit.
 * @param {object} o  urls, routes, sitemaps, dirs, crawl, depth, maxPages, minMain, timeout, headers, userAgent, concurrency,
 *                    rebase, exclude (RegExp[]), includeErrorPages, failOnErrorBoundary, failOnWarn, wait (seconds), fetchImpl, log
 * @returns {Promise<{rows:object[], summary:object, failed:boolean}>}
 */
export async function run(o = {}) {
  const opt = { minMain: 50, timeout: 15000, headers: {}, userAgent: DEFAULT_UA, concurrency: 4, depth: 2, maxPages: 100, exclude: [], log: () => {}, ...o };
  const log = opt.log;
  const base = opt.urls?.[0];
  if (opt.wait && base) {
    const up = await waitForServer(base, opt.wait, { log, fetchImpl: opt.fetchImpl });
    if (!up) { const e = new Error('server at ' + base + ' did not answer within ' + opt.wait + 's'); e.usage = true; throw e; }
  }
  const excluded = (u) => opt.exclude.some((re) => re.test(u));
  const fetcher = (u) => fetchPage(u, { timeout: opt.timeout, headers: opt.headers, userAgent: opt.userAgent, fetchImpl: opt.fetchImpl });

  let targets = [...(opt.urls || [])];
  if (opt.routes?.length) targets.push(...resolveRoutes(opt.routes, base));
  for (const sm of opt.sitemaps || []) {
    let urls = await loadSitemap(sm, fetcher);
    if (opt.rebase) { if (!base) throw Object.assign(new Error('--rebase needs --url <base>'), { usage: true }); urls = urls.map((u) => rebase(u, base)); }
    targets.push(...urls);
  }
  const seen = new Set(); targets = targets.map(norm).filter((u) => !seen.has(u) && seen.add(u) && !excluded(u));
  let capped = false;
  if (targets.length > opt.maxPages && !opt.crawl) { capped = true; targets = targets.slice(0, opt.maxPages); }

  const rows = [];
  const files = [];
  for (const d of opt.dirs || []) files.push(...listHtmlFiles(d, { includeErrorPages: opt.includeErrorPages }));

  if (opt.crawl) {
    let level = targets; const visited = new Set(targets);
    for (let depth = 0; level.length && rows.length < opt.maxPages; depth++) {
      const room = opt.maxPages - rows.length;
      if (level.length > room) capped = true;
      level = level.slice(0, room);
      const got = await pool(level, opt.concurrency, (u) => auditUrl(u, opt));
      rows.push(...got);
      const next = [];
      if (depth < opt.depth) for (const row of got) {
        if (!row.html) continue;
        for (const l of extractLinks(row.html, row.finalUrl || row.page)) {
          const n = norm(l);
          if (!visited.has(n) && !excluded(n)) { visited.add(n); next.push(n); }
        }
      }
      level = next;
    }
    capped = capped || level.length > 0;
  } else {
    rows.push(...await pool(targets, opt.concurrency, (u) => auditUrl(u, opt)));
  }
  rows.push(...files.map((f) => auditFile(f.file, f.label, opt)));

  const count = (f) => rows.filter(f).length;
  const summary = {
    pages: rows.length,
    ok: count((r) => r.severity === 'ok' || r.severity === 'info'),
    warnings: count((r) => r.severity === 'warn'),
    errors: count((r) => r.severity === 'error'),
    capped,
  };
  const failed = rows.some((r) => r.severity === 'error' || (opt.failOnWarn && r.severity === 'warn'));
  return { rows, summary, failed };
}
