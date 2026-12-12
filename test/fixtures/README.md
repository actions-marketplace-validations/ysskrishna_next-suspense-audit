# Fixtures

* `real/*.html`: raw responses captured with `curl` from a real **Next.js 16.5.1 / React 19** App Router app (`next build && next start`, Turbopack). Each route sits under a `loading.tsx`:
  * `static`, `plain`: prerendered pages (content inline, healthy)
  * `dyn`: reads `cookies()`, so it streams: skeleton in `<main>`, content in `<div hidden id="S:1">` (content trapped)
  * `partial`: real content plus a small `<Suspense>` widget that streams (healthy)
  * `err`: server component throws, response contains `$RX("B:0","<digest>")`
  * `missing`: `notFound()` after streaming started (HTTP 200, `NEXT_HTTP_ERROR_FALLBACK;404`)
  * `redir`: `redirect()` after streaming started (`<meta http-equiv="refresh">`, `NEXT_REDIRECT`)
  * `stuck`: a page that awaits for two minutes; captured with `curl --max-time 3`, so it is the partial HTML a timeout leaves behind
* `next-build/app/*`: the `.next/server/app` output of the same app built with `cacheComponents: true` (Partial Prerendering). `dyn.html` is a PPR shell; its `.meta` file carries `postponed`. `_not-found.*` has status 404.
* `synthetic/*`: hand written HTML for cases that are awkward to produce (React 18 style stream, hidden `<table>` segment, `next dev` FOUC style, CSR bailout, inline error boundary, truncated stream, `identifierPrefix` ids, ...) plus the original eight fixtures from the 0.0 prototype.

Regenerate `real/` and `next-build/` with any Next 15/16 App Router app; the tests only rely on the behaviours listed above.
