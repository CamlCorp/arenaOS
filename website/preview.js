// npm run preview: the website, private to this Mac, at http://localhost:5190/
// Same files as the real site, but its download links give the builds in app/dist/ (npm run dist) instead of GitHub's.
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), PORT = +process.env.PORT || 5190, HOST = process.env.HOST || 'localhost';   // HOST=<this Mac's address>: for a phone on the same Wi-Fi
const OPEN = /^\/(index\.html|(website|app\/dist)\/.*)$/;   // the front door, the site and the downloads; nothing else
const LIVE = /https:\/\/github\.com\/CamlCorp\/arenaOS\/releases\/download\/v[\d.]+\/arenaOS-[\d.]+\.dmg/g;
const local = () => `/app/dist/arenaOS-${JSON.parse(fs.readFileSync(path.join(ROOT, 'app/package.json'))).version}.dmg`;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', json: 'application/json', dmg: 'application/x-apple-diskimage' };

http.createServer((req, res) => {
  const end = (code, headers = {}, body = '') => { res.writeHead(code, { 'Cache-Control': 'no-store', ...headers }); res.end(body); };
  let p;
  try { p = path.posix.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { return end(400); }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!OPEN.test(p) || p.includes('/.')) return end(404, {}, 'Not found');
  fs.stat(file, (err, st) => {
    if (err) return end(404, {}, 'Not found');
    if (st.isDirectory()) return end(301, { Location: `${p}/` });
    const changed = { 'Last-Modified': st.mtime.toUTCString() };   // the open page looks at this, and reloads itself after an edit
    const type = TYPES[path.extname(p).slice(1)] || 'application/octet-stream';
    if (type.startsWith('text/html')) return end(200, { 'Content-Type': type, ...changed }, fs.readFileSync(file, 'utf8').replace(LIVE, local));
    const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');   // Safari asks for video in pieces
    const from = r ? +r[1] : 0, to = r && r[2] ? Math.min(+r[2], st.size - 1) : st.size - 1;
    if (r && from > to) return end(416, { 'Content-Range': `bytes */${st.size}` });
    res.writeHead(r ? 206 : 200, { 'Content-Type': type, 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...changed,
      ...(r ? { 'Content-Range': `bytes ${from}-${to}/${st.size}` } : {}) });
    if (req.method === 'HEAD' || !st.size) return res.end();
    fs.createReadStream(file, { start: from, end: to }).on('error', () => res.destroy()).pipe(res);
  });
}).listen(PORT, HOST, () => console.log(`Your private site: http://${HOST}:${PORT}/`));
