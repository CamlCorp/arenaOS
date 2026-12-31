// Keeps the app up to date. Every few hours it reads a small file from the latest GitHub release (updates-arm64.json or
// updates-x64.json, made by dist.js: the version, what changed, where the zip is). When that's newer than this copy,
// macOS's own updater (Squirrel, inside Electron) downloads it in the background, checks it's signed by us, and swaps
// it in on the next restart. Nothing shows until it's ready to restart into.
// npm run update-test pretends one is ready (the top of changes.json); its Restart just starts the app again.
const { app, autoUpdater, net } = require('electron');

const PRETEND = process.argv.includes('--update');
const FEED = process.env.ARENA_UPDATE_FEED   // for trying a real one before it's published
  || `https://github.com/CamlCorp/arenaOS/releases/latest/download/updates-${process.arch}.json`;
const EVERY = 6 * 60 * 60 * 1000;

let ready = null;     // { version, changes } once it only needs a restart
let coming = null;    // the one being downloaded

const newer = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

async function check() {
  if (coming) return;
  try {
    const res = await net.fetch(FEED, { cache: 'no-store' });
    if (!res.ok) return;   // a release without one
    const { currentRelease: version, changes } = await res.json();
    if (!newer(version, ready?.version || app.getVersion())) return;
    coming = { version, changes: Array.isArray(changes) ? changes : [] };
    autoUpdater.setFeedURL({ url: FEED, serverType: 'json' });
    autoUpdater.checkForUpdates();
  } catch (e) { coming = null; console.error('Update check:', e.message); }   // offline, most likely: the next one will do
}

function start(onReady) {
  if (PRETEND) {
    const changes = require('./changes.json');
    ready = { version: changes[0].version, changes };
    return onReady();
  }
  if (!app.isPackaged) return;   // npm start: there's no app to replace
  autoUpdater.on('update-downloaded', () => { if (coming) { ready = coming; coming = null; onReady(); } });
  autoUpdater.on('update-not-available', () => { coming = null; });
  autoUpdater.on('error', (e) => { coming = null; console.error('Update:', e.message); });   // e.g. run from the disk image
  setTimeout(check, 10 * 1000);
  setInterval(check, EVERY);
}

function restart() {
  if (!ready) return;
  if (!PRETEND) return autoUpdater.quitAndInstall();
  app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--update') });
  app.quit();
}

module.exports = { PRETEND, start, restart, ready: () => ready };
