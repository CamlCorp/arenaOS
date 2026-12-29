// Anonymous usage counts, sent to Aptabase: opening the app (once a day), the tour, signing in, capturing and connecting,
// and where any of those stop short. Never what was connected, where to, or by whom. The list is at the end of this file,
// and in the README (Privacy). Off: ⋯ menu › Share Anonymous Usage.
const os = require('os'), path = require('path');
const { execFile } = require('child_process');

const KEY = 'A-US-1165595074';   // says which app it is; public, not a secret
const DEMO = process.argv.includes('--demo');
const HOST = process.env.ARENA_STATS || (DEMO ? null : 'https://us.aptabase.com');   // debug: ARENA_STATS=http://127.0.0.1:1234 sends them there instead
const DEV = !__dirname.startsWith(process.resourcesPath + path.sep);                  // npm start: Aptabase keeps these apart, under Debug

let allowed = () => false, version = '', session = null, last = 0, day = null;
const macOS = new Promise((ok) => execFile('/usr/bin/sw_vers', ['-productVersion'], (e, out) => ok(e ? os.release() : out.trim())));

// one id per stretch of use, made up here and forgotten: it says nothing about who
function sessionId() {
  const now = Date.now();
  if (!session || now - last > 60 * 60 * 1000) session = Math.floor(now / 1000) + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  last = now;
  return session;
}

async function send(eventName, props) {
  if (!HOST || !allowed()) return;
  const event = { timestamp: new Date().toISOString(), sessionId: sessionId(), eventName, props };
  try {
    event.systemProps = { isDebug: DEV, osName: 'macOS', osVersion: await macOS, appVersion: version, sdkVersion: 'arenaos@1' };
    const res = await fetch(`${HOST}/api/v0/event`, { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'App-Key': KEY, 'Content-Type': 'application/json', 'User-Agent': `arenaOS/${version}` }, body: JSON.stringify(event) });
    if (DEV) console.log(`stats: ${eventName} ${res.status}`);
  } catch { /* offline: it just isn't counted */ }
}

// Only words from these lists are ever sent, so nothing typed, named or saved can slip into one.
const TYPES = ['screenshot', 'recording', 'image', 'file', 'link', 'text'];
const VIAS = ['shortcut', 'menu', 'button', 'drag', 'paste', 'picker', 'preview', 'finder', 'page'];   // preview: the corner card; page: the browser's open tab
const TOOLS = ['region', 'window', 'recording'];
const ENDS = ['finished', 'skipped', 'used'];                 // used: they went ahead and used a tool or added something
const STEPS = ['region', 'record', 'window', 'pick', 'paste'];
const one = (list, v) => (list.includes(v) ? v : 'other');
const all = (list, vs) => { const s = new Set(vs.map((v) => one(list, v))); return s.size === 1 ? [...s][0] : 'mixed'; };

function typeOf(it) {
  if (it.path && /^Screen Recording/.test(path.basename(it.path))) return 'recording';
  if (it.dataURL ? it.via !== 'paste' : it.via === 'preview') return 'screenshot';   // the corner card hands its shot over as a file
  return it.kind;
}
// the kind of failure, never its message
function signInReason(e) {
  const m = String(e?.message);
  return /cancelled/i.test(m) ? 'cancelled' : /timed out/i.test(m) ? 'timed out' : /fetch failed/i.test(m) ? 'offline' : 'error';
}
function connectReason(e) {
  const m = String(e?.message);
  if (e?.status === 401 || /^Sign in to Are\.na/.test(m)) return 'signed out';
  if (e?.status === 429) return 'rate limited';
  if (e?.status) return e.status >= 500 ? 'Are.na error' : 'refused';
  if (/^Upload failed/.test(m)) return 'upload failed';
  if (e?.name === 'TimeoutError') return 'timed out';
  if (/fetch failed/i.test(m)) return 'offline';
  return e?.code === 'ENOENT' ? 'file missing' : 'error';
}

module.exports = {
  start: (o) => { ({ allowed, version } = o); },
  // it stays in the menu bar for weeks, so each day it's used counts, not only the launch
  opened: () => { const d = new Date().toDateString(); if (d !== day && allowed()) { day = d; send('opened'); } },
  tourEnded: (how, step) => send('tour_ended', { how: one(ENDS, how), step: one(STEPS, step) }),
  signInStarted: () => send('sign_in_started'),
  signedIn: () => send('signed_in'),
  signInFailed: (e) => send('sign_in_failed', { reason: signInReason(e) }),
  captureStarted: (tool, via) => send('capture_started', { tool: one(TOOLS, tool), via: one(VIAS, via) }),
  captureFinished: (tool) => send('capture_finished', { tool: one(TOOLS, tool) }),
  connected: (items, newChannel) => send('connected', { type: all(TYPES, items.map(typeOf)), via: all(VIAS, items.map((it) => it.via)),
    count: items.length, new_channel: newChannel ? 'yes' : 'no' }),
  connectFailed: (e) => send('connect_failed', { reason: connectReason(e) }),
};
