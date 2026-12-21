# Next Suspense Audit

[![CI](https://github.com/ysskrishna/next-suspense-audit/actions/workflows/ci.yml/badge.svg)](https://github.com/ysskrishna/next-suspense-audit/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/ysskrishna/next-suspense-audit?style=flat-square)](https://github.com/ysskrishna/next-suspense-audit/releases)
[![GitHub Marketplace](https://img.shields.io/badge/Marketplace-Next%20Suspense%20Audit-blue?logo=github)](https://github.com/marketplace/actions/next-suspense-audit)
[![npm version](https://img.shields.io/npm/v/next-suspense-audit.svg?style=flat-square)](https://www.npmjs.com/package/next-suspense-audit)
[![npm downloads](https://img.shields.io/npm/dm/next-suspense-audit.svg?style=flat-square)](https://www.npmjs.com/package/next-suspense-audit)
[![Context7](https://img.shields.io/badge/Context7-docs-18181B)](https://context7.com/ysskrishna/next-suspense-audit)
[![Ask DeepWiki](https://img.shields.io/badge/DeepWiki-ask-18181B)](https://deepwiki.com/ysskrishna/next-suspense-audit)
[![License: MIT](https://img.shields.io/github/license/ysskrishna/next-suspense-audit.svg?style=flat-square)](LICENSE)
[![Author site](https://img.shields.io/badge/author-ysskrishna.space-informational)](https://ysskrishna.space)

**Fail CI when a Next.js page ships only its loading skeleton in the HTML.**

A Next.js App Router page can look perfect in the browser while the HTML it serves says almost nothing. When a route has a `loading.tsx` (or a `<Suspense>` above its content) and renders at request time, React streams the **fallback** into `<main>` first and parks the real page in a hidden `<div hidden id="S:1">`; a small script swaps them in the browser. Crawlers, link-preview bots, AI agents, reader modes and no-JS clients read the raw HTML and get the skeleton.

`next-suspense-audit` reads that raw streamed HTML, understands React's Suspense markers, and tells you which pages are only a loading shell.

## Features

- **Reads the raw streamed HTML** with a token scanner that follows React's Suspense markers (pending, resolved, errored and nested boundaries), never executing JavaScript
- **Clear verdicts**: `TRAPPED`, `FALLBACK_ONLY`, `SOFT_404`, `STREAMED_REDIRECT`, `ERROR_BOUNDARY`, `EMPTY_SHELL` and more, each with a reason and a severity that sets the exit code
- **Live URLs or build output**: audit `next start` by URL, route list, sitemap (with `--rebase` to localhost) or same-origin crawl, or audit prerendered `.next/server/app` and `out/` folders without a server
- **Made for CI**: exit codes `0`/`1`/`2`, `--wait` for a booting server, per-request timeouts that still analyse partial streams, GitHub annotations and a job summary
- **GitHub Action** (`ysskrishna/next-suspense-audit@v1`) and a programmatic API (`run()`, `audit()`)
- **Zero dependencies**, Node 18.3 or later, tested against HTML captured from real Next.js 16 builds

## Installation

```bash
npx next-suspense-audit --help        # no install
npm i -D next-suspense-audit          # or add to the project
```

Requires Node.js 18.3 or later.

## Usage

### Quick start

```bash
npx next-suspense-audit --url http://localhost:3000 --routes /,/blog,/pricing
npx next-suspense-audit --sitemap https://example.com/sitemap.xml --rebase --url http://localhost:3000
npx next-suspense-audit .next/server/app          # prerendered HTML after next build
```

Real output (Next.js 16.5.1, React 19, one page per failure mode; see [`test/fixtures/real`](test/fixtures/real)):

```
OK                http://localhost:3000/  main=86 hidden=0
OK                http://localhost:3000/static  main=75 hidden=0
TRAPPED           http://localhost:3000/dyn  main=0 hidden=75  75 words wait in hidden streaming blocks (S:1) while <main> has 0; a loading.tsx or <Suspense> fallback is in its place until JavaScript swaps them
OK                http://localhost:3000/partial  main=75 hidden=12
FALLBACK_ONLY     http://localhost:3000/err  main=0 hidden=0  1 Suspense boundary is still pending with no resolved content in the HTML; boundary errored on the server; <main> has 0 words outside fallbacks
                  + ERROR_BOUNDARY: 1 Suspense boundary rendered an error on the server (digest 2259498013)
SOFT_404          http://localhost:3000/missing  main=0 hidden=0  HTTP 200 but Next.js rendered its not-found boundary; headers were already sent when notFound() ran, so crawlers see a 200 (usually a loading.tsx or Suspense above the route)
STREAMED_REDIRECT http://localhost:3000/redir  main=0 hidden=0  redirect() ran after the response started, so it is a client-side <meta refresh> to /plain with HTTP 200 instead of a real 3xx

7 pages: 3 ok, 1 warning, 3 failing
```

### CLI

```
next-suspense-audit [options] [target...]
```

| Option | Description |
|---|---|
| `--url <url>` | page to audit (repeatable). A bare `http(s)://` argument works too. The first URL is the base for `--routes` and is audited itself |
| `--routes <file|a,b,c>` | routes on the base URL: a file (one per line, `#` comments, or a JSON array) or a comma list |
| `--sitemap <url|file>` | audit every `<loc>`; sitemap indexes are followed (repeatable) |
| `--rebase` | swap the origin of sitemap URLs for the `--url` origin, to audit a production sitemap on `localhost` |
| `--crawl`, `--depth <n>` | follow same-origin links from the `--url` pages (default depth 2; assets, `mailto:`, `/_next/` and fragments are skipped) |
| `--max-pages <n>` | cap on URLs (default 100); the summary says when it stopped early |
| `--exclude <regex>` | skip matching URLs (repeatable) |
| `--dir <path>` | prerendered HTML folder: `.next/server/app`, `out/`, or a single `.html` file (a bare path works too) |
| `--include-error-pages` | also audit `_not-found`, `_global-error`, `404`, `500` (skipped by default) |
| `--timeout <ms|Ns>` | per-request wall clock, default `15000`; a stream still open at the deadline is analysed as partial HTML |
| `--header "Name: value"` | extra request header, e.g. a `Cookie` to reach authenticated routes or a protection-bypass token (repeatable) |
| `--user-agent <string>` | User-Agent to send (default `next-suspense-audit/<version>`); try a crawler UA to see what that bot is served |
| `--concurrency <n>` | parallel requests, default 4 |
| `--wait <seconds>` | wait for the first URL to answer before starting (server booting in CI) |
| `--min-main <words>` | words expected in `<main>` outside fallbacks, default 50 |
| `--fail-on-error-boundary` | errored Suspense boundaries fail the run |
| `--fail-on-warn` | every warning fails the run |
| `--warn-only` | report only; always exit 0 (usage errors still exit 2) |
| `--json` | JSON on stdout (diagnostics stay on stderr) |
| `-v, --version`, `-h, --help` | |

**Exit codes:** `0` pass · `1` the audit found failures (including unreachable pages and timeouts) · `2` bad usage, unreadable sitemap, nothing to audit, or `--wait` gave up.

Inside GitHub Actions (`GITHUB_ACTIONS=true`) it also prints `::error` / `::warning` annotations and appends a table to the job summary.

`--json` output:

```json
{ "tool": "next-suspense-audit", "version": "1.0.2", "failed": true,
  "summary": { "pages": 3, "ok": 1, "warnings": 0, "errors": 2, "capped": false },
  "pages": [ { "page": "http://localhost:3000/dyn", "status": 200, "verdict": "TRAPPED", "severity": "error",
               "reason": "…", "findings": [ { "code": "TRAPPED", "severity": "error", "message": "…" } ],
               "mainWords": 0, "hiddenWords": 75, "bodyWords": 4, "fallbackWords": 1,
               "boundaries": { "total": 3, "pending": 1, "unresolved": 0, "errored": 0, "completed": 2 } } ] }
```

### GitHub Action

Also listed on the [GitHub Marketplace](https://github.com/marketplace/actions/next-suspense-audit).

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22, cache: npm }
- run: npm ci && npm run build
- run: npx next start -p 3000 &
- uses: ysskrishna/next-suspense-audit@v1
  with:
    urls: http://localhost:3000/
    routes: /,/blog,/pricing          # or a file: .nsa-routes.txt
    dir: .next/server/app             # also audit prerendered HTML
    fail-on-error-boundary: true
```

Full workflow: [`examples/next-suspense-audit.yml`](examples/next-suspense-audit.yml). The action is a composite step that runs the CLI with the runner's Node.

| Input | Default | |
|---|---|---|
| `urls` | | URLs, space or newline separated; the first is the base for `routes` |
| `routes` | | file path or comma list |
| `sitemap`, `rebase` | `''`, `false` | sitemap URL/file; `true` swaps its origin for the first URL's |
| `crawl`, `depth`, `max-pages` | `false`, `2`, `100` | crawl same-origin links |
| `dir` | | prerendered HTML folder(s), space separated |
| `min-main` | `50` | words expected in `<main>` |
| `timeout` | `15000` | ms, or `15s` |
| `headers`, `user-agent` | | one `Name: value` per line; UA string |
| `fail-on-error-boundary`, `fail-on-warn`, `warn-only` | `false` | |
| `wait-seconds` | `60` | wait for the first URL to answer; `0` disables |

Inputs reach the script as environment variables, never interpolated into shell code, and glob characters are not expanded (both covered by [`test/action.test.mjs`](test/action.test.mjs)).

### Programmatic API

```js
import { run, audit } from 'next-suspense-audit';

const { rows, summary, failed } = await run({
  urls: ['http://localhost:3000'], routes: ['/', '/blog'], timeout: 10000, failOnErrorBoundary: true,
});

const result = audit(htmlString, { minMain: 50, status: 200 }); // pure function, no I/O
// result.verdict, result.severity, result.findings, result.mainWords, result.hiddenWords, result.boundaries
```

### Which mode should I use?

* **Live URLs against `next start`** (recommended). This is the only way to see what dynamic routes (cookies, headers, `searchParams`, `connection()`, uncached fetches) really stream. Build + start the app in CI and point the audit at it.
* **Prerendered folder** (`.next/server/app`, `out/`). Fast, needs no server, and catches the "whole site was prerendered with a hidden div" case (a root-level Suspense or `loading.tsx` that every page inherits). Dynamic routes have no HTML in the build, so they cannot be audited this way. With `cacheComponents` / Partial Prerendering the static shell legitimately contains pending boundaries; those files are reported as `PPR_SHELL` (info).
* **Do not audit `next dev`.** The dev server is not production output (`HIDE_FOUC` warns if it spots that).

## What it detects

It parses the HTML token by token (no regex-over-the-whole-page guessing) and follows the markers React 19 emits while streaming:

| Marker in the HTML | Meaning |
|---|---|
| `<!--$?--><template id="B:0">` … `<!--/$-->` | Suspense boundary still **pending**; the fallback sits between the comments |
| `<div hidden id="S:0">` (also `<table>`, `<tbody>`, `<svg>` … parents) | the **resolved segment**, parked out of sight |
| `$RC("B:0","S:0")` / `$RS("S:1","P:1")` | the script that swaps fallback and content in a browser |
| `$RX("B:0","digest")`, `<!--$!-->`, `<template data-dgst>` | the boundary **errored** on the server |
| `NEXT_HTTP_ERROR_FALLBACK;404`, `<meta name="next-error">` | `notFound()` ran after the response started |
| `NEXT_REDIRECT`, `<meta id="__next-page-redirect">` | `redirect()` ran after the response started |
| `<!--$-->` … `<!--/$-->` | boundary that finished before the first flush (healthy, inline content) |
| `data-next-hide-fouc` | `next dev` output that hides `<body>` until JS runs |

Words are counted in `<main>` (or `<body>` if the page has none) **excluding** text inside pending/errored fallbacks, `<script>`, `<style>`, `<template>` and hidden streaming segments. A long text-only skeleton does not pass as content.

### Verdicts

Severity decides the exit code: **error** fails the run, **warn** only with `--fail-on-warn`, **info** never.

| Verdict | Sev. | Meaning |
|---|---|---|
| `TRAPPED` | error | `<main>` is under `--min-main` words and the hidden streaming segments hold at least as many: the content is there, but only after JavaScript moves it |
| `FALLBACK_ONLY` | error | a boundary is pending or errored and no content arrived: `<main>` is just the skeleton (also what a stuck, never-resolving Suspense looks like) |
| `SOFT_404` | error | HTTP 200 but Next rendered its not-found / unauthorized / forbidden boundary (known `loading.tsx`-above-the-route behaviour) |
| `EMPTY_SHELL` | error | no `<main>` and almost no text: a client-only app shell |
| `TIMEOUT` | error | the response did not finish within `--timeout`. A stream that stays open is analysed as partial HTML, so you also get `FALLBACK_ONLY` for it |
| `HTTP_ERROR` / `ERROR` | error | non-2xx status / connection failure |
| `ERROR_BOUNDARY` | warn (error with `--fail-on-error-boundary`) | a Suspense boundary errored on the server (digest shown) or fell back to client rendering (`$RX` with an empty digest, or a CSR bailout): its content is not in the HTML. Healthy sites have a few of the second kind for non-essential widgets (nextjs.org does), so enable `--fail-on-error-boundary` only if you want zero |
| `STREAMED_REDIRECT` | warn | `redirect()` became a `<meta refresh>` on a 200 |
| `MOSTLY_HIDDEN` | warn | `<main>` has content but hidden segments hold 2x more: check which part is the real page |
| `THIN` / `NO_MAIN` | warn | short `<main>` / no `<main>` element |
| `HIDE_FOUC` | warn | looks like `next dev` output: audit a production build |
| `NOT_HTML` | warn | response is not HTML (skipped) |
| `PPR_SHELL` | info | Partial Prerendering static shell (`.meta` has `postponed`): pending boundaries are expected there |
| `OK` | | real content is in the HTML |

A page that streams a *non-essential* widget behind its own `<Suspense>` while the main content is already in the shell is **OK** (see `/partial` above): only the fallback text is discounted, not the page.

## Fixing what it finds

* **`TRAPPED` / `FALLBACK_ONLY`** on a page that matters for search or sharing: keep `loading.tsx` / `<Suspense>` off the part of the page that *is* the content. Fetch the primary data before the boundary (or make the route static/ISR) and wrap only slow secondary parts in `<Suspense>`. A root-level `loading.tsx` or a Suspense above `{children}` wraps every route.
* **`SOFT_404` / `STREAMED_REDIRECT`**: once streaming starts the status code is already sent, so `notFound()` and `redirect()` below a boundary cannot change it. Resolve them before the fallback is flushed (for example in `middleware` / `proxy`, a parent layout, or by moving the boundary below the check).
* **`ERROR_BOUNDARY`**: check the server logs for the digest.

(See [vercel/next.js#59521](https://github.com/vercel/next.js/issues/59521) and [#66244](https://github.com/vercel/next.js/issues/66244) for the upstream discussion.)

## Limits

* It reads **raw HTML only** and never executes JavaScript, by design: that is the point. It cannot tell you how a particular crawler treats a hidden block; it reports where the words are.
* It does not check `<head>` / metadata streaming, structured data, or rankings. It makes no ranking claims.
* Word counts are language-agnostic runs of letters/digits; very short pages need a lower `--min-main`.
* Pages Router pages are analysed with the same word counts (they carry no Suspense markers, so you get `OK`/`THIN`/`NO_MAIN`/`EMPTY_SHELL`) ; the tool is aimed at the App Router and Pages Router is untested.
* Crawling does not read `robots.txt`: point it at your own site.
* Markers follow React 19.x as shipped with Next.js 15/16. Fixtures were captured from Next.js 16.5.1; an older React 18 style stream is covered by a synthetic fixture. If a future React changes the markers, please open an issue with the HTML.

## Related tools (checked 13 Dec 2026)

None of these is the same thing; use them if they fit better:

* [`crawler-snapshot`](https://github.com/reidifydesign/crawler-snapshot) (npm): general "what do crawlers see" checker for any JavaScript site. It drives your installed Chrome, compares the raw response with the rendered DOM, and *includes* a hidden-streamed-content check among many others. Heavier (needs Chrome), not Next-specific, and I found no GitHub Action or build-folder mode in its README. `next-suspense-audit` is the small, zero-dependency, Next-specific CI gate.
* [`@prerenderbuddy/cli`](https://github.com/kopachlager/prerenderbuddy-cli): crawler HTML diagnostics with a generic "loading-only / app shell" heuristic; its README does not mention React streaming markers.
* General SEO / audit actions and MCP servers (for example LintPage, nextjs-seo-audit-mcp): metadata, a11y and performance checks; I found no Suspense-specific check in their docs.
* Hand-rolled `curl | grep 'hidden id="S:'` recipes and Playwright "JS disabled" tests work for one URL; this tool adds the markers, thresholds, sitemap/crawl, build-folder mode and exit codes.

## Development

```bash
npm ci
npm test                          # 95 unit and integration tests, no network needed
npm run test:pack                 # npm pack, install the tarball in a clean dir, run the installed bin
bash scripts/validate-release.sh  # package.json, package-lock.json and CHANGELOG.md agree
```

`test/mock-server.mjs` replays HTML captured from a real `next build && next start` (Next.js 16.5.1) in chunks, plus synthetic edge cases, so the CLI is tested end to end over real HTTP. See [`test/fixtures/README.md`](test/fixtures/README.md) for how the fixtures were produced, and [AGENTS.md](AGENTS.md) for conventions and the release steps.

## Project links

- npm: [next-suspense-audit](https://www.npmjs.com/package/next-suspense-audit)
- Repository: [ysskrishna/next-suspense-audit](https://github.com/ysskrishna/next-suspense-audit)
- GitHub Action: `ysskrishna/next-suspense-audit@v1`
- Issues: [github.com/ysskrishna/next-suspense-audit/issues](https://github.com/ysskrishna/next-suspense-audit/issues)

## Built and maintained by

Next Suspense Audit is built and maintained by:

| | Name | GitHub | Role |
|---|------|--------|------|
| <img src="https://github.com/ysskrishna.png?size=120" width="60" height="60" alt="Y. Siva Sai Krishna"> | **Y. Siva Sai Krishna** | [@ysskrishna](https://github.com/ysskrishna) | Creator |

## Changelog

See [CHANGELOG](CHANGELOG.md) for release history.

## Support

If you find this project helpful:

- ⭐ Star the repository
- 🐛 [Report issues](https://github.com/ysskrishna/next-suspense-audit/issues)
- 🔀 Submit pull requests
- 💝 [Sponsor on GitHub](https://github.com/sponsors/ysskrishna)

## License

MIT © [Y. Siva Sai Krishna](https://github.com/ysskrishna) - see [LICENSE](LICENSE) for details.

---

<p align="left">
  <a href="https://github.com/ysskrishna">Author's GitHub</a> •
  <a href="https://linkedin.com/in/ysskrishna">Author's LinkedIn</a> •
  <a href="https://ysskrishna.space">Author's site</a> •
  <a href="https://www.npmjs.com/package/next-suspense-audit">npm package</a> •
  <a href="https://github.com/ysskrishna/next-suspense-audit">repository</a> •
  <a href="https://github.com/ysskrishna/next-suspense-audit/issues">Report Issues</a>
</p>
