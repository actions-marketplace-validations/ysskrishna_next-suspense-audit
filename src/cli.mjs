import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { run } from './index.mjs';
import { parseRoutes } from './sources.mjs';
import { DEFAULT_UA, VERSION } from './fetch.mjs';
import { formatText, formatJson, annotations, writeStepSummary } from './report.mjs';

export const help = () => `next-suspense-audit ${VERSION}
Fail CI when a Next.js page ships only its loading fallback in the HTML.

Usage
  next-suspense-audit [options] [target...]

Targets (any mix)
  <http(s) url>             audit this page (same as --url)
  <dir | file.html>         audit prerendered HTML: .next/server/app, out/, or one file

Sources
  --url <url>               page to audit; repeatable. The first one is also the base for --routes
  --routes <file|a,b,c>     routes to audit on the base URL: a file (one path per line, # comments,
                            or a JSON array) or a comma separated list
  --sitemap <url|file>      audit every <loc> in a sitemap (indexes are followed); repeatable
  --rebase                  replace the origin of sitemap URLs with the --url origin
                            (audit a production sitemap against http://localhost:3000)
  --crawl                   follow same-origin links from the --url pages
  --depth <n>               crawl depth (default 2)
  --max-pages <n>           cap on URLs audited (default 100)
  --exclude <regex>         skip URLs matching the regex; repeatable
  --dir <path>              prerendered HTML folder; repeatable
  --include-error-pages     do not skip _not-found, _global-error, 404 and 500 pages in folders

Requests
  --timeout <ms|Ns>         per-request wall clock (default 15000). A response still streaming at the
                            deadline is analysed as-is and reported as TIMEOUT
  --header "Name: value"    extra request header (cookies, bypass tokens); repeatable
  --user-agent <string>     User-Agent to send (default ${DEFAULT_UA.split(' ')[0]})
  --concurrency <n>         parallel requests (default 4)
  --wait <seconds>          wait for the first URL to answer before starting (server booting in CI)

Checks
  --min-main <words>        words expected in <main> outside loading fallbacks (default 50)
  --fail-on-error-boundary  an errored Suspense boundary ($RX / <!--$!-->) fails the run
  --fail-on-warn            warnings (THIN, NO_MAIN, MOSTLY_HIDDEN, ...) fail the run
  --warn-only               report everything, always exit 0 (usage errors still exit 2)

Output
  --json                    machine readable result on stdout
  -v, --version             print the version
  -h, --help                this text

Exit codes   0 pass   1 audit found failures   2 bad usage or nothing to audit`;

const OPTIONS = {
  url: { type: 'string', multiple: true }, routes: { type: 'string', multiple: true }, sitemap: { type: 'string', multiple: true },
  dir: { type: 'string', multiple: true }, rebase: { type: 'boolean' }, crawl: { type: 'boolean' }, depth: { type: 'string' },
  'max-pages': { type: 'string' }, exclude: { type: 'string', multiple: true }, 'include-error-pages': { type: 'boolean' },
  timeout: { type: 'string' }, header: { type: 'string', multiple: true }, 'user-agent': { type: 'string' },
  concurrency: { type: 'string' }, wait: { type: 'string' }, 'min-main': { type: 'string' },
  'fail-on-error-boundary': { type: 'boolean' }, 'fail-on-warn': { type: 'boolean' }, 'warn-only': { type: 'boolean' },
  json: { type: 'boolean' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
};

class UsageError extends Error {}

const int = (name, v, min = 0) => {
  if (!/^\d+$/.test(String(v)) || Number(v) < min) throw new UsageError('--' + name + ' expects a whole number >= ' + min + ', got "' + v + '"');
  return Number(v);
};
export function parseDuration(v) {
  const m = /^(\d+(?:\.\d+)?)(ms|s)?$/.exec(String(v).trim());
  if (!m) throw new UsageError('--timeout expects milliseconds or a value like 15s, got "' + v + '"');
  const n = Number(m[1]) * (m[2] === 's' ? 1000 : 1);
  if (n <= 0) throw new UsageError('--timeout must be greater than 0');
  return Math.round(n);
}
export function parseHeaders(list = []) {
  const h = {};
  for (const line of list) {
    const i = line.indexOf(':');
    if (i < 1) throw new UsageError('--header expects "Name: value", got "' + line + '"');
    h[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return h;
}

export async function main(argv, { stdout = (s) => process.stdout.write(s + '\n'), stderr = (s) => process.stderr.write(s + '\n'), env = process.env } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) { stderr('next-suspense-audit: ' + e.message + '\nTry --help.'); return 2; }
  const { values: v, positionals } = parsed;
  if (v.help) { stdout(help()); return 0; }
  if (v.version) { stdout(VERSION); return 0; }

  try {
    const urls = [...(v.url || [])]; const dirs = [...(v.dir || [])];
    for (const p of positionals) (/^https?:\/\//i.test(p) ? urls : dirs).push(p);
    const routes = []; for (const r of v.routes || []) routes.push(...parseRoutes(r));
    const sitemaps = v.sitemap || [];
    for (const u of [...urls, ...sitemaps.filter((s) => /^https?:/i.test(s))]) { try { new URL(u); } catch { throw new UsageError('not a valid URL: ' + u); } }
    for (const d of dirs) {
      if (!existsSync(d)) throw new UsageError('no such file or folder: ' + d + (/^[\w.-]+:\d+(\/|$)/.test(d) || /^localhost\b/.test(d) ? ' (did you mean http://' + d + ' ?)' : ''));
    }
    if (!urls.length && !dirs.length && !sitemaps.length) {
      if (routes.length) throw new UsageError('--routes needs a base URL: add --url http://localhost:3000');
      stdout(help()); stderr('\nnext-suspense-audit: nothing to audit. Pass a URL, --sitemap or a folder.'); return 2;
    }
    if (routes.length && !urls.length && routes.some((r) => !/^https?:\/\//i.test(r))) throw new UsageError('--routes with relative paths needs a base URL: add --url http://localhost:3000');
    if (v.rebase && !urls.length) throw new UsageError('--rebase needs --url <base>');
    if (v.crawl && !urls.length && !routes.length && !sitemaps.length) throw new UsageError('--crawl needs --url <start page>');
    const exclude = (v.exclude || []).map((x) => { try { return new RegExp(x); } catch { throw new UsageError('--exclude is not a valid regular expression: ' + x); } });
    const json = !!v.json;
    const log = (s) => stderr('next-suspense-audit: ' + s);

    const result = await run({
      urls, routes, sitemaps, dirs, crawl: !!v.crawl, rebase: !!v.rebase, exclude, includeErrorPages: !!v['include-error-pages'],
      depth: v.depth != null ? int('depth', v.depth) : 2, maxPages: v['max-pages'] != null ? int('max-pages', v['max-pages'], 1) : 100,
      minMain: v['min-main'] != null ? int('min-main', v['min-main']) : 50,
      timeout: v.timeout != null ? parseDuration(v.timeout) : 15000, headers: parseHeaders(v.header),
      userAgent: v['user-agent'] || DEFAULT_UA, concurrency: v.concurrency != null ? int('concurrency', v.concurrency, 1) : 4,
      wait: v.wait != null ? int('wait', v.wait) : 0,
      failOnErrorBoundary: !!v['fail-on-error-boundary'], failOnWarn: !!v['fail-on-warn'], log,
    });
    if (!result.rows.length) throw new UsageError('nothing to audit: the sitemap, routes or folder produced no pages');

    if (json) stdout(formatJson(result.rows, result.summary, result.failed));
    else stdout(formatText(result.rows, result.summary));
    if (env.GITHUB_ACTIONS === 'true') {
      if (!json) for (const a of annotations(result.rows)) stdout(a);
      writeStepSummary(result.rows, result.summary, env.GITHUB_STEP_SUMMARY);
    }
    return result.failed && !v['warn-only'] ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError || e.usage || /^(sitemap |route )/.test(e.message)) { stderr('next-suspense-audit: ' + e.message); return 2; }
    throw e;
  }
}
