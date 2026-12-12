// Local HTTP server that replays real Next.js (App Router, React 19) streaming responses captured from
// "next build && next start", plus synthetic pages for the edge cases. No network needed.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fx = (dir, name) => readFileSync(fileURLToPath(new URL('./fixtures/' + dir + '/' + name + '.html', import.meta.url)), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const home = (origin) => '<!DOCTYPE html><html><body><header><nav><a href="/plain">Plain</a> <a href="/dyn">Dyn</a> <a href="/static">Static</a> <a href="/partial#reviews">Partial</a> <a href="https://elsewhere.example/x">External</a> <a href="/guide.pdf">PDF</a> <a href="mailto:a@b.c">Mail</a> <a href="/_next/static/x.js">Chunk</a> <a href="/deep">Deep</a></nav></header><main><h1>Home</h1><p>' + 'Welcome to the mock site home page with enough words to pass the main content check easily. '.repeat(5) + '</p></main></body></html>';
const deep = '<!DOCTYPE html><html><body><main><h1>Deep</h1><p>' + 'Deep page content words. '.repeat(20) + '</p><a href="/err">Err</a></main></body></html>';

/** Start the server on a random port. Returns { url, requests, close }. */
export async function startMock(port = 0) {
  const requests = []; const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    const origin = 'http://' + req.headers.host;
    const path = req.url.split('?')[0];
    const html = (body, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(body); };
    // stream a captured fixture in 3 chunks, like React does
    const stream = async (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'transfer-encoding': 'chunked' });
      const n = Math.ceil(body.length / 3);
      for (let i = 0; i < 3; i++) { res.write(body.slice(i * n, (i + 1) * n)); await sleep(15); }
      res.end();
    };
    const real = { '/static': 'static', '/plain': 'plain', '/dyn': 'dyn', '/err': 'err', '/missing': 'missing', '/redir': 'redir', '/partial': 'partial' };
    if (path === '/') return html(home(origin));
    if (path === '/deep') return html(deep);
    if (real[path]) return stream(fx('real', real[path]));
    if (path.startsWith('/syn/')) return stream(fx('synthetic', path.slice(5)));
    if (path === '/stuck') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.write(fx('real', 'stuck')); return; } // never ends
    if (path === '/hang') return; // never answers
    if (path === '/gone') return html('<html><body><main>Not here</main></body></html>', 404);
    if (path === '/boom') return html('<html><body>boom</body></html>', 500);
    if (path === '/json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"a":1}'); }
    if (path === '/redirect') { res.writeHead(302, { location: '/plain' }); return res.end(); }
    if (path === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nAllow: /\n'); }
    if (path === '/routes.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('/plain\n/dyn\n'); }
    if (path === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + origin + '/plain</loc></url><url><loc>' + origin + '/static</loc></url><url><loc>' + origin + '/dyn</loc></url></urlset>');
    }
    if (path === '/sitemap-prod.xml') { // production origin, to exercise --rebase
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end('<urlset><url><loc>https://www.example.com/plain</loc></url><url><loc>https://www.example.com/err?a=1&amp;b=2</loc></url></urlset>');
    }
    if (path === '/sitemap-index.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end('<sitemapindex><sitemap><loc>' + origin + '/sitemap-a.xml</loc></sitemap><sitemap><loc>' + origin + '/sitemap-b.xml</loc></sitemap></sitemapindex>');
    }
    if (path === '/sitemap-a.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end('<urlset><url><loc>' + origin + '/plain</loc></url></urlset>'); }
    if (path === '/sitemap-b.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end('<urlset><url><loc>' + origin + '/missing</loc></url></urlset>'); }
    res.writeHead(404, { 'content-type': 'text/html' }); res.end('<html><body><main>Not found</main></body></html>');
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  return { url, requests, close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); }) };
}

// Run standalone (used by the CI workflow to dogfood the action): node test/mock-server.mjs [port]
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const m = await startMock(Number(process.argv[2] || 0));
  console.log(m.url);
}
