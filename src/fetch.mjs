// HTTP fetching with a hard wall-clock timeout that still returns the partial body.
// A Suspense boundary that never resolves keeps the response stream open; we want to analyse
// what arrived instead of throwing it away.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;
export const DEFAULT_UA = 'next-suspense-audit/' + VERSION + ' (+https://github.com/ysskrishna/next-suspense-audit)';

/**
 * @returns {Promise<{ok:boolean,status?:number,finalUrl?:string,contentType?:string,html?:string,timedOut?:boolean,error?:string,bytes?:number,truncated?:boolean}>}
 */
export async function fetchPage(url, { timeout = 15000, headers = {}, userAgent = DEFAULT_UA, maxBytes = 20 * 1024 * 1024, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout);
  try {
    const hdr = { 'user-agent': userAgent, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' };
    for (const [k, v] of Object.entries(headers)) hdr[k.toLowerCase()] = v;
    let res;
    try {
      res = await fetchImpl(url, { headers: hdr, signal: ctrl.signal, redirect: 'follow' });
    } catch (e) {
      if (timedOut) return { ok: false, timedOut: true, error: 'no response within ' + timeout + ' ms' };
      return { ok: false, error: (e && e.cause && (e.cause.code || e.cause.message)) ? e.message + ' (' + (e.cause.code || e.cause.message) + ')' : String((e && e.message) || e) };
    }
    const chunks = []; let bytes = 0; let truncated = false;
    const reader = res.body ? res.body.getReader() : null;
    try {
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); bytes += value.length;
        if (bytes > maxBytes) { truncated = true; ctrl.abort(); break; }
      }
    } catch (e) {
      if (!timedOut && !truncated) return { ok: false, status: res.status, error: 'connection broke while reading the body: ' + String((e && e.message) || e) };
    }
    const buf = new Uint8Array(bytes); let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    const html = new TextDecoder('utf-8').decode(buf);
    return { ok: true, status: res.status, finalUrl: res.url || url, redirected: !!res.redirected, contentType: res.headers.get('content-type') || '', html, timedOut, bytes, truncated };
  } finally { clearTimeout(timer); }
}

/** Wait until any HTTP response (even a 404) arrives from url, or give up after seconds. */
export async function waitForServer(url, seconds, { log = () => {}, fetchImpl = globalThis.fetch } = {}) {
  const deadline = Date.now() + seconds * 1000;
  let last = '';
  for (;;) {
    const r = await fetchPage(url, { timeout: 2000, fetchImpl });
    if (r.ok) return true;
    last = r.error || '';
    if (Date.now() >= deadline) { log('server did not answer within ' + seconds + 's (' + last + ')'); return false; }
    await new Promise((res) => setTimeout(res, 500));
  }
}
