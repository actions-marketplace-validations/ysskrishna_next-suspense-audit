// Pure HTML analysis: no I/O, no dependencies.
//
// What a crawler, link-preview bot or no-JS reader gets from a Next.js App Router page is the raw
// streamed HTML. React 19 streams Suspense like this:
//
//   <!--$?--><template id="B:0"></template> FALLBACK <!--/$-->     boundary still pending, fallback in place
//   <div hidden id="S:0"> REAL CONTENT </div>                       the resolved segment, parked out of sight
//   <script>$RC("B:0","S:0")<\/script>                               a script swaps them in the browser
//   <script>$RS("S:1","P:1")<\/script>                               same swap for a placeholder segment
//   <script>$RX("B:0","<digest>")<\/script>                          the boundary errored on the server
//   <!--$!--> ... <template data-dgst="...">                        boundary rendered as an error (client retry)
//   <!--$--> CONTENT <!--/$-->                                      boundary that finished before the first flush
//
// Without JavaScript only the fallback is visible. This module reads those markers and decides
// whether the page body is real content or just a loading shell.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    try { return String.fromCodePoint(cp); } catch { return ' '; }
  }
  return NAMED[e.toLowerCase()] ?? ' ';
});

/** Count words (letters/digits runs) in a piece of text. */
export const words = (text) => (decode(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;

const attr = (s, name) => {
  const m = new RegExp('(?:^|[\\s"\'/])' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(s);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const hasAttr = (s, name) => new RegExp('(?:^|[\\s"\'/])' + name + '(?=[\\s=/>]|$)', 'i').test(s);
const unescapeJs = (s) => s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\/])/g, '$1').replace(/\\n/g, '\n');

const TOKEN = /<!--([\s\S]*?)-->|<[!?][^>]*>|<(\/?)([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/g;

/** Classify a Next.js / React error digest. */
export function classifyDigest(digest) {
  const d = String(digest ?? '');
  let m;
  if ((m = /^NEXT_HTTP_ERROR_FALLBACK;(\d{3})/.exec(d))) return { kind: 'http', status: Number(m[1]) };
  if (d === 'NEXT_NOT_FOUND') return { kind: 'http', status: 404 };
  if (/^NEXT_REDIRECT/.test(d)) return { kind: 'redirect', target: (d.split(';')[2] || '') };
  if (/BAILOUT_TO_CLIENT_SIDE_RENDERING/.test(d)) return { kind: 'csr-bailout' };
  if (d === '') return { kind: 'client-render' }; // $RX("B:0",""): the boundary is rendered in the browser instead
  return { kind: 'error' };
}

/**
 * Parse the streamed HTML into the numbers the verdict needs.
 * Tolerates truncated documents (a stuck stream cut off by a timeout).
 */
export function scan(html) {
  const hasBody = /<body\b/i.test(html);
  let bodyStarted = !hasBody;
  const out = {
    hasMain: false, mainWords: 0, mainRawWords: 0, bodyWords: 0, fallbackWords: 0,
    hiddenWords: 0, hidden: [], boundaries: [], metaNextError: null, metaRedirect: null, hideFouc: false,
    rc: new Map(), rs: new Map(), rx: [], digests: [],
  };
  const hiddenStack = []; // {tag, depth, id, words}
  let mainDepth = 0;
  const bstack = []; // {state, id, digest}
  const scripts = [];

  const re = new RegExp(TOKEN.source, 'g');
  const closers = { script: /<\/script/gi, style: /<\/style/gi, template: /<\/template/gi };
  const findClose = (tag, from) => { const c = closers[tag]; c.lastIndex = from; const m2 = c.exec(html); return m2 ? m2.index : -1; };
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) { // comment
      const c = m[1].trim();
      const mm = /^\$([?!~]?)$/.exec(c);
      if (mm) {
        const b = { state: mm[1] === '?' ? 'pending' : mm[1] === '!' ? 'error' : 'done', id: null, digest: null, inMain: mainDepth > 0 && hiddenStack.length === 0 };
        bstack.push(b); out.boundaries.push(b);
      } else if (c === '/$') bstack.pop();
      continue;
    }
    if (m[3] === undefined && m[5] === undefined) continue; // <!DOCTYPE>, <?xml ?>
    if (m[3] !== undefined) { // tag
      const closing = m[2] === '/';
      const tag = m[3].toLowerCase();
      const attrs = m[4] || '';
      if (!closing) {
        if (tag === 'body') bodyStarted = true;
        if (tag === 'meta') {
          if (attr(attrs, 'name') === 'next-error') out.metaNextError = attr(attrs, 'content') || 'error';
          if (attr(attrs, 'id') === '__next-page-redirect' || (/refresh/i.test(attr(attrs, 'http-equiv') || '') && /url=/i.test(attr(attrs, 'content') || ''))) {
            out.metaRedirect = (/url=([^;]*)/i.exec(attr(attrs, 'content') || '') || [])[1] || '';
          }
        }
        if (tag === 'style' && hasAttr(attrs, 'data-next-hide-fouc')) out.hideFouc = true;
        if (tag === 'script' || tag === 'style') {
          const end = findClose(tag, re.lastIndex);
          const stop = end < 0 ? html.length : end;
          if (tag === 'script') scripts.push(html.slice(re.lastIndex, stop));
          const close = end < 0 ? -1 : html.indexOf('>', end);
          re.lastIndex = close < 0 ? html.length : close + 1;
          continue;
        }
        if (tag === 'template') {
          const id = attr(attrs, 'id');
          const top = bstack[bstack.length - 1];
          if (id && /(?:^|\D)B:\d+$/.test(id) && top && top.id == null) top.id = id;
          const dg = attr(attrs, 'data-dgst');
          if (dg != null) {
            if (top) top.digest = dg;
            out.digests.push({ digest: dg, msg: attr(attrs, 'data-msg') || '' });
          }
          const end = findClose('template', re.lastIndex);
          const close = end < 0 ? -1 : html.indexOf('>', end);
          re.lastIndex = close < 0 ? html.length : close + 1;
          continue;
        }
        const selfClosing = /\/\s*$/.test(attrs);
        if (hiddenStack.length) {
          const top = hiddenStack[hiddenStack.length - 1];
          if (tag === top.tag && !selfClosing) top.depth++;
        } else if (hasAttr(attrs, 'hidden') && /(?:^|\D)S:\d+$/.test(attr(attrs, 'id') || '')) {
          hiddenStack.push({ tag, depth: 1, id: attr(attrs, 'id'), words: 0 });
          out.hidden.push(hiddenStack[0]);
          continue;
        } else if (tag === 'main' && bodyStarted && !selfClosing) {
          out.hasMain = true; mainDepth++;
        }
      } else {
        if (hiddenStack.length) {
          const top = hiddenStack[hiddenStack.length - 1];
          if (tag === top.tag && --top.depth === 0) hiddenStack.pop();
        } else if (tag === 'main' && mainDepth > 0) mainDepth--;
      }
      continue;
    }
    // text
    if (!bodyStarted) continue;
    const w = words(m[5]);
    if (!w) continue;
    if (hiddenStack.length) { hiddenStack[0].words += w; out.hiddenWords += w; continue; }
    const inFallback = bstack.some((b) => b.state !== 'done');
    if (mainDepth > 0) { out.mainRawWords += w; if (inFallback) out.fallbackWords += w; else out.mainWords += w; }
    else if (inFallback) out.fallbackWords += w;
    if (!inFallback) out.bodyWords += w;
  }

  const js = scripts.join('\n');
  for (const x of js.matchAll(/\$RC\(\s*["']([^"']*B:\d+)["']\s*,\s*["']([^"']*S:\d+)["']/g)) out.rc.set(x[1], x[2]);
  for (const x of js.matchAll(/\$RS\(\s*["']([^"']*S:\d+)["']\s*,\s*["']([^"']*P:\d+)["']/g)) out.rs.set(x[1], x[2]);
  for (const x of js.matchAll(/\$RX\(\s*["']([^"']*B:\d+)["']\s*(?:,\s*"((?:[^"\\]|\\.)*)")?\s*(?:,\s*"((?:[^"\\]|\\.)*)")?/g)) {
    const e = { id: x[1], digest: x[2] != null ? unescapeJs(x[2]) : '', msg: x[3] != null ? unescapeJs(x[3]) : '' };
    out.rx.push(e); out.digests.push({ digest: e.digest, msg: e.msg });
  }
  return out;
}

export const CODES = {
  ERROR: 'error', HTTP_ERROR: 'error', TIMEOUT: 'error', SOFT_404: 'error', EMPTY_SHELL: 'error', TRAPPED: 'error', FALLBACK_ONLY: 'error',
  ERROR_BOUNDARY: 'warn', STREAMED_REDIRECT: 'warn', HIDE_FOUC: 'warn', NOT_HTML: 'warn', MOSTLY_HIDDEN: 'warn', NO_MAIN: 'warn', THIN: 'warn',
  PPR_SHELL: 'info',
};
const ORDER = Object.keys(CODES);
const RANK = { error: 0, warn: 1, info: 2 };

/**
 * Audit one HTML document.
 * @param {string} html raw HTML as a crawler receives it
 * @param {object} [o]
 * @param {number} [o.minMain=50]   words expected in the page body outside any loading fallback
 * @param {boolean} [o.failOnErrorBoundary=false] treat errored Suspense boundaries as failures
 * @param {number|null} [o.status]  HTTP status of the response, when known
 * @param {boolean} [o.timedOut]    the response did not finish before the timeout (html is partial)
 * @param {number} [o.timeoutMs]
 * @param {boolean} [o.ppr]         HTML is a Partial Prerendering static shell (fallbacks are expected)
 */
export function audit(html, o = {}) {
  const { minMain = 50, failOnErrorBoundary = false, status = null, timedOut = false, timeoutMs = null, ppr = false } = o;
  const s = scan(html);
  const F = [];
  const add = (code, message, severity = CODES[code]) => F.push({ code, severity, message });

  const content = s.hasMain ? s.mainWords : s.bodyWords;
  const pending = s.boundaries.filter((b) => b.state === 'pending');
  const unresolved = pending.filter((b) => !(b.id && s.rc.has(b.id)));
  const erroredIds = new Set(s.rx.map((e) => e.id));
  const markerErrors = s.boundaries.filter((b) => b.state === 'error');
  const digests = s.digests.map((d) => ({ ...d, ...classifyDigest(d.digest) }));
  const httpFb = digests.find((d) => d.kind === 'http');
  const redirect = digests.find((d) => d.kind === 'redirect');
  const realErrors = digests.filter((d) => d.kind === 'error' || d.kind === 'csr-bailout' || d.kind === 'client-render');
  const errorCount = Math.max(realErrors.length, 0);

  const notFoundMarker = s.metaNextError === 'not-found' ? 404 : httpFb ? httpFb.status : null;
  const httpOk = status == null || (status >= 200 && status < 300);
  const explained = (notFoundMarker != null) || redirect != null || s.metaRedirect != null;

  if (status != null && !httpOk) add('HTTP_ERROR', 'HTTP ' + status);
  if (timedOut) add('TIMEOUT', 'the response did not finish within ' + (timeoutMs ?? '?') + ' ms; a Suspense boundary that never resolves keeps the stream open (partial HTML analysed)');
  if (notFoundMarker != null && httpOk) {
    add('SOFT_404', 'HTTP ' + (status ?? '200 (static file)') + ' but Next.js rendered its ' + (notFoundMarker === 404 ? 'not-found' : notFoundMarker === 401 ? 'unauthorized' : notFoundMarker === 403 ? 'forbidden' : 'error') + ' boundary; headers were already sent when notFound() ran, so crawlers see a 200 (usually a loading.tsx or Suspense above the route)');
  }
  if (redirect || s.metaRedirect != null) {
    add('STREAMED_REDIRECT', 'redirect() ran after the response started, so it is a client-side <meta refresh>' + ((redirect?.target || s.metaRedirect) ? ' to ' + (redirect?.target || s.metaRedirect) : '') + ' with HTTP ' + (status ?? 200) + ' instead of a real 3xx');
  }

  const trapped = s.hiddenWords > 0 && s.hiddenWords >= content && content < minMain;
  const fallbackOnly = !trapped && !explained && content < minMain && (unresolved.length > 0 || erroredIds.size > 0 || markerErrors.length > 0 || (pending.length > 0 && s.hiddenWords === 0));

  if (trapped) {
    add('TRAPPED', s.hiddenWords + ' words wait in hidden streaming blocks (' + s.hidden.filter((h) => h.words).map((h) => h.id).join(', ') + ') while ' + (s.hasMain ? '<main>' : '<body>') + ' has ' + content + '; a loading.tsx or <Suspense> fallback is in its place until JavaScript swaps them');
  } else if (fallbackOnly) {
    const bits = [];
    if (unresolved.length) bits.push(unresolved.length + ' Suspense boundar' + (unresolved.length === 1 ? 'y is' : 'ies are') + ' still pending with no resolved content in the HTML');
    if (erroredIds.size || markerErrors.length) bits.push('boundary errored on the server');
    add('FALLBACK_ONLY', (bits.join('; ') || 'only a loading fallback was rendered') + '; ' + (s.hasMain ? '<main>' : '<body>') + ' has ' + content + ' words outside fallbacks' + (timedOut ? ' (stream cut off at the timeout)' : ''));
  }
  if (errorCount > 0 || (markerErrors.length > 0 && !explained)) {
    const crs = realErrors.filter((d) => d.kind !== 'error');
    const errs = realErrors.filter((d) => d.kind === 'error');
    const parts = [];
    if (errs.length || (markerErrors.length && !crs.length)) {
      const k = Math.max(errs.length, 1); const first = errs[0];
      parts.push(k + ' errored on the server' + (first ? ' (digest ' + (first.digest || 'n/a') + (first.msg ? ': ' + first.msg.slice(0, 120) : '') + ')' : ''));
    }
    if (crs.length) parts.push(crs.length + ' fell back to client rendering, so their content is not in the HTML');
    const n = errs.length + crs.length || Math.max(markerErrors.length, 1);
    add('ERROR_BOUNDARY', n + ' Suspense boundar' + (n === 1 ? 'y' : 'ies') + ': ' + parts.join('; '), failOnErrorBoundary ? 'error' : 'warn');
  }
  if (!trapped && !fallbackOnly && s.hasMain && s.hiddenWords >= 2 * Math.max(content, 1) && s.hiddenWords >= minMain) {
    add('MOSTLY_HIDDEN', s.hiddenWords + ' words sit in hidden streaming blocks vs ' + content + ' in <main> (check which part is the page\'s real content)');
  }
  if (!s.hasMain) {
    if (!trapped && !fallbackOnly && !explained && content < 10) add('EMPTY_SHELL', 'no <main> and only ' + content + ' words of text in <body>: the HTML is an empty application shell');
    else add('NO_MAIN', 'no <main> element in the HTML (body text outside fallbacks: ' + content + ' words)');
  } else if (content < minMain && !trapped && !fallbackOnly && !explained && !F.some((f) => f.code === 'MOSTLY_HIDDEN')) {
    add('THIN', '<main> has only ' + content + ' words (minimum ' + minMain + ')');
  }
  if (s.hideFouc) add('HIDE_FOUC', 'data-next-hide-fouc style hides <body> until JavaScript runs: this looks like a dev-server response; audit a production build (next build && next start)');

  if (ppr && F.some((f) => f.code === 'TRAPPED' || f.code === 'FALLBACK_ONLY')) {
    for (let i = F.length - 1; i >= 0; i--) if (F[i].code === 'TRAPPED' || F[i].code === 'FALLBACK_ONLY') F.splice(i, 1);
    add('PPR_SHELL', 'Partial Prerendering static shell: pending boundaries are expected here and filled per request; audit the served URL to see the final HTML');
  }

  F.sort((a, b) => RANK[a.severity] - RANK[b.severity] || ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
  const top = F[0];
  return {
    verdict: top ? top.code : 'OK',
    severity: top ? top.severity : 'ok',
    reason: top ? top.message : '',
    findings: F,
    mainWords: s.hasMain ? s.mainWords : null,
    hiddenWords: s.hiddenWords,
    hiddenBlocks: s.hidden.length,
    bodyWords: s.bodyWords,
    fallbackWords: s.fallbackWords,
    hasMain: s.hasMain,
    boundaries: { total: s.boundaries.length, pending: pending.length, unresolved: unresolved.length, errored: Math.max(s.rx.length, markerErrors.length), completed: s.boundaries.filter((b) => b.state === 'done').length },
  };
}
