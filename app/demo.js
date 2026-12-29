// A stand-in for api.js, for trying the first-run tour (npm run demo). Same functions, but "Are.na" is a small
// page served on this Mac: nothing is sent anywhere, nobody signs in, and it's all forgotten on quit.
const { shell, nativeImage } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = `/${crypto.randomBytes(12).toString('hex')}`;   // only pages we opened know the address
let base = null, signedIn = false, pending = null, back = null;   // back: brings the panel up again after Allow
const you = { name: 'You', slug: 'you' };
const SAMPLES = () => [['Arabic Type', 'closed', 48], ['Book Covers', 'public', 230], ['Perfume Labels', 'private', 31]]
  .map(([title, status, length], i) => ({ slug: String(i + 1), title, status, length, owner: 'You', blocks: [] }));
let channels = SAMPLES();
let nextId = 100;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const page = (title, body, script = '') => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(title)}</title><style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 15px/22px Arial, sans-serif; color: #1d1d1f; background: #fff; }
  .note { padding: 9px 36px; background: #f4f4f4; color: #6b6b6b; font-size: 13px; line-height: 18px; }
  .allow { min-height: 80vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; text-align: center; padding: 24px; }
  h1 { font-size: 24px; line-height: 30px; } .allow p { color: #6b6b6b; margin-top: 8px; }
  .btns { display: flex; gap: 10px; }
  button { width: 140px; height: 42px; border-radius: 3px; border: 1px solid #c8c8c8; background: #fff; font: 15px Arial, sans-serif; cursor: pointer; }
  button:hover { border-color: #1d1d1f; } button.go { background: #000; border-color: #000; color: #fff; font-weight: bold; } button.go:hover { background: #262626; }
  main { padding: 36px; } main h1 { font-size: 28px; line-height: 34px; } main > p { color: #6b6b6b; margin: 6px 0 28px; }
  .public { color: #17800f; } .private { color: #b60202; }
  .blocks { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 20px; }
  .block { aspect-ratio: 1; border: 1px solid #dedede; overflow: hidden; display: grid; place-items: center; }
  .block img { width: 100%; height: 100%; object-fit: contain; min-height: 0; }
  .block p { width: 100%; height: 100%; padding: 18px; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
</style><div class="note">Demo page on this Mac. Nothing was sent to Are.na.</div>${body}${script && `<script>${script}</script>`}</html>`;

const allowPage = () => page('Allow arenaOS', `<div class="allow" id="a"><div><h1>Let arenaOS use your account?</h1>
  <p>It can see your channels, add to them and make new ones.</p></div>
  <div class="btns"><button id="no">Cancel</button><button class="go" id="yes">Allow</button></div></div>`, `
  const say = (h, p) => { document.getElementById('a').innerHTML = '<div><h1>' + h + '</h1><p>' + p + '</p></div>'; };
  document.getElementById('no').onclick = () => fetch('cancel', { method: 'POST' }).then(() => say('Cancelled', 'Go back to arenaOS to try again.'));
  document.getElementById('yes').onclick = async () => {
    const r = await fetch('allow', { method: 'POST' });
    if (r.ok) say('You\\u2019re signed in', 'Go back to arenaOS.'); else say('This page is out of date', 'Press Sign in again in arenaOS.');
  };`);

function channelPage(ch) {
  const n = ch.blocks.length;
  return page(ch.title, `<main><h1 class="${ch.status}">${esc(ch.title)}</h1><p>${n} block${n === 1 ? '' : 's'}, added just now</p><div class="blocks">
    ${ch.blocks.map((b, i) => `<div class="block">${b.img ? `<img src="block/${ch.slug}/${i}" alt="">` : `<p>${esc(b.text)}</p>`}</div>`).join('')}</div></main>`);
}

function handle(req, res) {
  const send = (body, type = 'text/html; charset=utf-8', code = 200) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (!req.url.startsWith(`${ROOT}/`)) return send('Not found', 'text/plain', 404);
  const [what, id, i] = req.url.slice(ROOT.length + 1).split('/');
  if (what === 'signin') return send(allowPage());
  if (req.method === 'POST' && (what === 'allow' || what === 'cancel')) {
    if (!pending) return send('', 'text/plain', 409);
    const p = pending; pending = null;
    if (what === 'cancel') p.reject(new Error('Sign-in was cancelled')); else { signedIn = true; p.resolve(you); setTimeout(() => back?.(), 700); }
    return send('', 'text/plain');
  }
  const ch = channels.find((c) => c.slug === id);
  if (what === 'channel' && ch) return send(channelPage(ch).replace('<title>', `<base href="${ROOT}/"><title>`));
  const b = what === 'block' && ch?.blocks[+i];
  if (b?.img) return send(b.img.data, b.img.type);
  send('Not found', 'text/plain', 404);
}
const serve = () => base || (base = new Promise((resolve, reject) => {
  const s = http.createServer(handle).on('error', reject);
  s.listen(0, '127.0.0.1', () => { module.exports.pages = `http://127.0.0.1:${s.address().port}${ROOT}/`; resolve(module.exports.pages); });
}));

async function signInWithOAuth() {
  const url = await serve();
  pending?.reject(new Error('Sign-in started again'));
  const p = new Promise((resolve, reject) => { pending = { resolve, reject }; });
  if (!process.env.ARENA_DEMO_QUIET) shell.openExternal(`${url}signin`);   // tests press Allow themselves
  return p;
}

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
async function picture(it) {
  if (it.dataURL) {
    const [, type, b64] = it.dataURL.match(/^data:([^;]+);base64,(.*)$/);
    return { type, data: Buffer.from(b64, 'base64') };
  }
  if (!it.path) return null;
  const type = TYPES[path.extname(it.path).slice(1).toLowerCase()];
  if (type) return { type, data: fs.readFileSync(it.path) };
  try { return { type: 'image/png', data: (await nativeImage.createThumbnailFromPath(it.path, { width: 480, height: 480 })).toPNG() }; } catch { return null; }
}

const shown = ({ blocks, ...c }) => c;
async function saveBlocks(items, slugs) {
  const url = await serve();
  const blocks = await Promise.all(items.map(async (it) => ({ img: await picture(it), text: it.text || it.url || it.title || path.basename(it.path || '') })));
  const to = channels.filter((c) => slugs.includes(c.slug));
  for (const c of to) { c.blocks.unshift(...blocks); c.length += blocks.length; }
  channels = [...to, ...channels.filter((c) => !to.includes(c))];
  const open = to[0] ? `${url}channel/${to[0].slug}` : null;
  return { count: blocks.length * to.length, blocks: blocks.length, open: open ? { url: open } : null };
}

module.exports = {
  pages: null,   // where the demo's pages are, once they're up
  status: async () => ({ signedIn, user: signedIn ? you : null, oauth: true }),
  signInWithOAuth, signInWithToken: signInWithOAuth,
  cancelSignIn: () => { pending?.reject(new Error('Sign-in was cancelled')); pending = null; },
  signOut: () => { signedIn = false; },
  isSignedIn: () => signedIn,
  listChannels: async () => channels.map(shown),
  searchChannels: async (q) => channels.filter((c) => c.title.toLowerCase().includes(q.toLowerCase())).map(shown),
  createChannel: async (title, status = 'private') => {
    const c = { slug: String(nextId++), title, status, length: 0, owner: 'You', blocks: [] };
    channels.unshift(c);
    return shown(c);
  },
  restart: () => {
    pending?.reject(new Error('Sign-in was cancelled')); pending = null;
    signedIn = false; nextId = 100;
    channels = SAMPLES();
  },
  saveBlocks, setReturnHandler: (cb) => { back = cb; },
};
