// Are.na Desktop — menu bar capture prototype.
// The ✱✱ menu bar item (or ⌘⇧6 from anywhere) drops down a "Connect" panel modeled on the
// Are.na web clipper. Blocks are saved to your Are.na channels (sign-in required).

const {
  app, BrowserWindow, globalShortcut, Tray, Menu, ipcMain, screen,
  shell, dialog, nativeImage, clipboard, ClipboardItem, nativeTheme, systemPreferences,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, execFileSync } = require('child_process');
const net = require('net');
// npm run demo: the first-run tour, with a stand-in for Are.na (demo.js) and its own data folder
const DEMO = process.argv.includes('--demo');
const arena = require(DEMO ? './demo' : './api');
const logo = require('./logo');
const stats = require('./stats');
const captures = require('./captures');
const updates = require('./updates');

// The tools work from anywhere, in the order the panel shows them, carrying on from macOS's own ⌘⇧3, 4 and 5.
// While the app runs these keys are taken from every other app (⌘⇧6 is also macOS's Touch Bar screenshot, on Macs with one).
const GLOBAL_KEYS = { region: 'Command+Shift+6', record: 'Command+Shift+7', window: 'Command+Shift+8', pick: 'Command+Shift+9' };
const SIZE = { width: 350, height: 526 };
let win = null;
let tray = null;
let suppressBlur = false;
let picking = false;       // the Choose Files window is up: the panel waits behind it
let menuOpen = false;  // the ⋯ menu is up: clicks on it aren't "away"
let awayWatch = null;
let detached = false;   // dragged away from the menu bar → stays open like a detached NSPopover
let lastHidden = 0;
let NOTCHED = false;    // the whole panel lives in the notch instead of under a menu bar icon (default)
let GLASS = false;      // native translucent look (menu bar only; the notch stays black)
const EAR = 12;         // room either side of the panel for the notch's curved "ears"

// ---------- files ----------

function uniqueFile(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext).slice(0, 80) || 'block';
  let candidate = `${base}${ext}`;
  for (let n = 2; fs.existsSync(path.join(dir, candidate)); n++) candidate = `${base}-${n}${ext}`;
  return candidate;
}

// ---------- menu bar icon (the Are.na mark as a template image, rasterized at 2x) ----------

function logoIcon() {
  // 24×16pt slot, mark 20pt wide, drawn @2x
  const img = nativeImage.createFromBuffer(logo.templatePNG(48, 32, 40), { scaleFactor: 2 });
  img.setTemplateImage(true);
  return img;
}

// An update is ready: the same mark with a green dot on its corner. macOS tints template images to suit the menu bar
// but can't keep a colour in one, so this one is drawn for light or dark and redrawn when that changes.
const UPDATE_GREEN = [0x4f, 0xc1, 0x48];
function updateIcon() {
  const mark = nativeTheme.shouldUseDarkColors ? [255, 255, 255] : [0, 0, 0];
  return nativeImage.createFromBuffer(logo.dottedPNG(48, 32, 40, mark, UPDATE_GREEN), { scaleFactor: 2 });
}
const drawTray = () => tray?.setImage(updates.ready() ? updateIcon() : logoIcon());

// ---------- front browser tab (what the web clipper would see) ----------

const SAFARI = ['Safari', 'Safari Technology Preview'];
const CHROMIUM = ['Google Chrome', 'Google Chrome Canary', 'Arc', 'Brave Browser', 'Microsoft Edge', 'Chromium', 'Vivaldi', 'Opera'];

function frontAppName() {
  try {
    const asn = execFileSync('lsappinfo', ['front']).toString().trim();
    const out = execFileSync('lsappinfo', ['info', '-only', 'name', asn]).toString();
    return (out.match(/="(.+)"/) || [])[1] || null;
  } catch { return null; }
}

// What's selected in Finder (the local-folder equivalent of the browser's current tab).
// The first call asks for permission to control Finder.
function finderSelection() {
  const script = `tell application "Finder"
    set out to ""
    repeat with f in (get selection)
      set out to out & POSIX path of (f as alias) & linefeed
    end repeat
    return out
  end tell`;
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 2500 }, (err, out) =>
      resolve(err ? [] : out.split('\n').map((l) => l.trim()).filter(Boolean)));
  });
}

function frontTab(appName) {
  let script;
  if (SAFARI.includes(appName)) {
    script = `tell application "${appName}" to return (URL of current tab of front window) & linefeed & (name of current tab of front window)`;
  } else if (CHROMIUM.includes(appName)) {
    script = `tell application "${appName}" to return (URL of active tab of front window) & linefeed & (title of active tab of front window)`;
  } else return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 2500 }, (err, out) => {
      if (err) return resolve(null);
      const [url, ...title] = out.trim().split('\n');
      resolve(/^https?:/.test(url) ? { url, title: title.join(' ').trim(), app: appName } : null);
    });
  });
}

// ---------- window ----------

// Agentation (agentation/mount.jsx): a feedback toolbar for annotating the UI for a coding agent.
// Off unless the app is started with ARENA_AGENTATION=1 (build it first: npm run agentation).
function withAgentation(w, appName) {
  if (!process.env.ARENA_AGENTATION) return;
  w.webContents.on('did-finish-load', () => {
    w.webContents.executeJavaScript(`(() => {
      const s = document.createElement('script');
      s.src = 'vendor/agentation.js';
      s.dataset.app = ${JSON.stringify(appName)};
      document.body.appendChild(s);
    })()`).catch(() => {});
  });
}

function loadPanel() {
  const g = notchDisplay();
  win.loadFile('panel.html', { query: { intro: pref('intro'),
    ...(NOTCHED ? { notch: '1', nw: String(g.notchW), nh: String(g.notchH) } : GLASS ? { look: 'glass' } : {}) } });
}
function createWindow() {
  win = new BrowserWindow({
    ...SIZE,
    ...(NOTCHED ? { width: SIZE.width + EAR * 2 } : {}),
    minWidth: 320,
    minHeight: 380,
    show: false,
    frame: false,
    resizable: false,   // fixed size: only the app resizes it (snapping, Done screen)
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    type: 'panel',
    ...(NOTCHED
      ? { transparent: true, hasShadow: false, roundedCorners: false, movable: false, enableLargerThanScreen: true }
      : GLASS
        ? { hasShadow: true, roundedCorners: true, transparent: true, backgroundColor: '#00000000', vibrancy: 'popover', visualEffectState: 'active' }
        : { hasShadow: true, roundedCorners: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#000000' : '#ffffff' }),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (NOTCHED) win.setAlwaysOnTop(true, 'status');
  withAgentation(win, 'arenaOS panel');
  // First run: 'tour' (the tools one by one), 'small' if they used a tool but added nothing yet (just the
  // tools), then 'done' for good. Anyone already signed in when this arrived knows the app.
  if (DEMO) setPref('intro', 'tour');
  else if (!pref('intro')) setPref('intro', arena.isSignedIn() ? 'done' : 'tour');
  loadPanel();
  // opened by hand: show the panel, or it'd look like nothing happened. Not when it starts by itself at login,
  // or was started to add files (that opens the panel with them)
  if (!app.getLoginItemSettings().wasOpenedAtLogin && !launchAdds().length) win.webContents.once('did-finish-load', () => setTimeout(() => { show(); holdOpen(3000); }, 300));
  win.on('blur', hideIfAway);
  // Belt and braces: a panel window doesn't always get 'blur' (e.g. shown without ever
  // becoming key), so while it's open, check that it still has focus.
  win.on('show', () => {
    clearInterval(awayWatch);
    awayWatch = setInterval(() => { if (win.isDestroyed() || !win.isVisible()) return clearInterval(awayWatch); if (!win.isFocused()) hideIfAway(); }, 300);
  });
  win.on('moved', () => { if (NOTCHED) return; detached = true; win.webContents.send('detached', true); });
  if (!NOTCHED && !GLASS) nativeTheme.on('updated', () => win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#000000' : '#ffffff'));
}

// Opening the app opens the panel. macOS is still handing focus around then (its "downloaded from the
// internet" question, a Dock icon arriving), so losing it doesn't count as clicking away until that's settled
// and the panel has had it.
let holding = null;
function holdOpen(ms) {
  clearTimeout(holding?.timer);
  const mine = holding = {};
  const end = () => { if (holding === mine) holding = null; };
  mine.timer = setTimeout(() => {
    if (win.isDestroyed()) return;
    if (!win.isVisible() || win.isFocused()) end(); else win.once('focus', end);
  }, ms);
}

// Clicked somewhere else → hide (even if the panel was dragged off the menu bar).
function hideIfAway() {
  if (win.isDestroyed()) return;
  if (holding || suppressBlur || picking || menuOpen || !win.isVisible() || win.webContents.isDevToolsOpened()) return;
  if (BrowserWindow.getFocusedWindow() === win) return;
  hide(true);
}

function positionUnderTray() {
  if (NOTCHED) {   // hang from the top edge, centred on the notch
    const { d } = notchDisplay();
    const [w] = win.getSize();
    return win.setPosition(Math.round(d.bounds.x + (d.bounds.width - w) / 2), d.bounds.y);
  }
  const b = tray.getBounds();
  const anchor = b.width ? { x: b.x + b.width / 2, y: b.y + b.height } : screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(anchor);
  const [w] = win.getSize();
  const x = Math.round(Math.min(Math.max(anchor.x - w / 2, workArea.x + 8), workArea.x + workArea.width - w - 8));
  win.setPosition(x, workArea.y + 6);
}

function fadeIn() {
  let o = 0;
  win.setOpacity(0);
  const t = setInterval(() => {
    o = Math.min(1, o + 0.25);
    if (!win.isDestroyed()) win.setOpacity(o);
    if (o >= 1) clearInterval(t);
  }, 16);
}

function show(payload = {}) {
  stats.opened();
  const wasVisible = win.isVisible();
  if (!wasVisible) {
    detached = false;
    win.setSize(SIZE.width + (NOTCHED ? EAR * 2 : 0), win.getSize()[1]);
    positionUnderTray();
  }
  clearTimeout(collapsing); collapsing = null;
  tray?.setHighlightMode?.('always');
  if (hotWin && !hotWin.isDestroyed()) hotWin.hide();
  app.focus({ steal: true });
  win.show();
  win.focus();
  if (!wasVisible && !NOTCHED) fadeIn();
  win.webContents.send('opened', { ...payload, fresh: !wasVisible });
}

let collapsing = null;
function hide(away) {   // away: you've already clicked on something else, so leave the focus there
  if (!win || !win.isVisible() || collapsing) return;
  const done = () => {
    collapsing = null;
    win.hide();
    uncompact();
    lastHidden = Date.now();
    win.webContents.send('closed');
    showHotspot();
    if (away !== true) giveBack();
  };
  if (!NOTCHED) return done();
  win.webContents.send('collapse');   // shrink back into the notch, then hide
  collapsing = setTimeout(done, 280);
}

// Hand the keyboard back to the app you were in. Closing our window isn't enough: we'd stay the active
// app, with nothing open. Hiding does it; then unhide (quietly), so later cards can show.
function giveBack() {
  if (!app.isActive()) return;
  let done = false;
  const unhide = () => { if (!done) { done = true; app.show(); } };
  app.once('did-resign-active', unhide); setTimeout(() => { app.off('did-resign-active', unhide); unhide(); }, 500);
  app.hide();
}

// Esc, anywhere: everything of ours goes and you're back in what you were doing.
let left = false;   // Esc ended the recording or its picker, so the panel it came from stays shut
function escRecording(end) { left = true; end(); leave(); }
function leave() {
  // slide the cards away, or if we have the keyboard, drop them: a closing card would take it from the panel
  for (const p of [...peeks]) if (app.isActive()) p.win.destroy(); else clearPeek(p);
  if (win.isVisible()) return hide();
  win.webContents.send('closed');
  showHotspot();
  giveBack();
}
ipcMain.on('leave', leave);

// ---------- notch hotspot ----------
// An invisible target over the camera notch: hover swells it and shows ✱✱, click opens the panel.

let hotWin = null;
function showHotspot() {
  if (!NOTCHED) return;
  const { d, notched, notchW, notchH } = notchDisplay();
  const w = notchW + 40, h = notchH + 30;
  if (!hotWin || hotWin.isDestroyed()) {
    hotWin = new BrowserWindow({
      width: w, height: h, show: false, frame: false, transparent: true, hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, alwaysOnTop: true, type: 'panel', acceptFirstMouse: true,
      enableLargerThanScreen: true, roundedCorners: false,
      webPreferences: { preload: path.join(__dirname, 'notch-preload.js') },
    });
    hotWin.setAlwaysOnTop(true, 'status');
    hotWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    hotWin.setIgnoreMouseEvents(true, { forward: true });
    hotWin.loadFile('hotspot.html', { query: { nw: String(notchW), nh: String(notchH), notched: notched ? '1' : '0' } });
  }
  hotWin.setBounds({ x: Math.round(d.bounds.x + (d.bounds.width - w) / 2), y: d.bounds.y, width: w, height: h });
  hotWin.showInactive();
}
ipcMain.on('hot:hover', (_e, on) => {
  if (!hotWin || hotWin.isDestroyed()) return;
  if (on) hotWin.setIgnoreMouseEvents(false); else hotWin.setIgnoreMouseEvents(true, { forward: true });
});
ipcMain.on('hot:open', () => {
  if (hotWin && !hotWin.isDestroyed()) hotWin.setIgnoreMouseEvents(true, { forward: true });
  if (Date.now() - lastHidden < 300) return;
  open();
});

async function open(payload = {}) {
  // Read the front app *before* we take focus, like the web clipper reading the current tab.
  const front = frontAppName();
  show(payload);
  if (payload.paths || payload.text) return;
  const tab = front && front !== app.getName() ? await frontTab(front) : null;
  win.webContents.send('source', tab);
}

// ⌘⇧6: go straight into a region capture (like ⌘⇧4), then show the shot as a corner preview
// (default) or, with After Capture › Open Panel, drop the panel down with it in the Images view.
// Pressing ⌘⇧6 while the panel is open captures another region and adds it to the grid.
let capturing = false;
async function captureThenOpen(mode = 'region', via = 'menu') {   // mode: 'region' (⌘⇧6) or 'window'
  if (capturing) return;
  capturing = true;
  const wasVisible = win.isVisible();
  // In Finder with files selected, ⌘⇧6 works like the web clipper on a page: the panel opens
  // with those files, ready to connect. With nothing selected it captures as usual.
  if (!wasVisible && frontAppName() === 'Finder') {
    const paths = await finderSelection();
    if (paths.length) { capturing = false; return show({ paths, via: 'finder' }); }
  }
  if (!(await screenReady())) { capturing = false; return; }
  // Default: the shot pops up as a small preview card in the bottom-right corner (like CleanShot)
  // instead of opening the full panel. With the panel already open, ⌘⇧6 still adds to it.
  if (!wasVisible && afterCapture() === 'preview') {
    const shot = await grab(mode, via);
    capturing = false;
    if (shot) showPeek(shot); else giveBack();   // Esc during capture
    return;
  }
  const front = wasVisible ? null : frontAppName();
  suppressBlur = true;
  if (wasVisible) win.hide();
  const shot = await grab(mode, via);
  suppressBlur = false;
  capturing = false;
  if (!shot) return leave();   // Esc
  show({ keep: wasVisible, shot, via });
  if (!wasVisible) {
    const tab = front && front !== app.getName() ? await frontTab(front) : null;
    win.webContents.send('source', tab);
  }
}

async function grab(mode, via) {
  stats.captureStarted(mode, via);
  // mode: 'window' (click a window, like ⌘⇧4 then Space) or 'region' (drag a selection)
  const file = path.join(os.tmpdir(), `arena-shot-${Date.now()}.png`);
  const args = mode === 'window' ? ['-i', '-w', '-o', '-x', file] : ['-i', '-s', '-x', file];
  grabbing = true; syncEsc();   // Esc cancels the capture
  await new Promise((resolve) => execFile('/usr/sbin/screencapture', args, () => resolve()));
  grabbing = false; syncEsc();
  if (!fs.existsSync(file)) return null;
  const dataURL = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
  if (captures.keep(CAPTURES(), file, shotName()) === file) fs.rmSync(file, { force: true });   // couldn't be kept
  stats.captureFinished(mode);
  return dataURL;
}

// ---------- screen recording permission ----------
// macOS shows a screenshot or recording only the wallpaper until arenaOS is allowed under Screen Recording. So a
// screenshot or recording tried without it brings up the panel to ask, instead. Turn On opens that list in System Settings,
// with a small card beside it (access.html) holding the app's icon to drag in; the card goes once it's allowed.

const ACCESS = { width: 400, height: 120, pad: 14, gap: 8, side: 230 };   // side: System Settings' sidebar, so the card is centred on the list
const SCREEN_LIST = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const jxa = (script) => ['-l', 'JavaScript', '-e', script];

// A running app keeps the answer it had when it started, so a new process is asked (it counts as arenaOS, as
// screencapture does). If that can't be told, captures go ahead.
function canSee() {
  if (process.env.ARENA_NO_SCREEN) return Promise.resolve(fs.existsSync(process.env.ARENA_NO_SCREEN));   // debug: not allowed until this file exists
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return Promise.resolve(true);
  return new Promise((resolve) => execFile('/usr/bin/osascript', jxa("ObjC.import('CoreGraphics'); ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); $.CGPreflightScreenCaptureAccess()"),
    { timeout: 3000 }, (err, out) => resolve(!!err || !/^(false|0)\s*$/.test(out))));
}
// before a capture: true if it can go ahead; if not, the panel asks
async function screenReady() {
  if (await canSee()) return true;
  if (!win.isVisible()) { show({ keep: true }); holdOpen(1000); }
  win.webContents.send('screen:ask');
  return false;
}
ipcMain.on('screen:on', () => { holding = null; hide(true); openAccess(); });

// Prints where the System Settings window is, each time that changes; "null" when it isn't on screen. away: another
// app is in front of it (macOS's own password question doesn't count: it isn't a regular app). asking: one of macOS's
// own questions is up.
const SETTINGS_WINDOW = `ObjC.import('CoreGraphics'); ObjC.import('AppKit'); ObjC.bindFunction('getppid', ['int', []]);
const out = $.NSFileHandle.fileHandleWithStandardOutput;
let last = '';
while ($.getppid() !== 1) {
 try {   // System Settings can quit halfway through a look
  const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.systempreferences');
  const pid = a.count ? a.firstObject.processIdentifier || 0 : 0;
  const all = pid ? ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))) : [];
  const asking = all.some((w) => w.kCGWindowOwnerName === 'UserNotificationCenter' && w.kCGWindowBounds.Height > 100);
  const w = all.filter((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Height > 250)
    .map((w) => w.kCGWindowBounds)[0];
  const f = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  const away = !f.isNil() && f.activationPolicy == 0 && ![pid, ${process.pid}].includes(f.processIdentifier);
  const s = JSON.stringify(w ? { x: w.X, y: w.Y, width: w.Width, height: w.Height, away, asking } : null);
  if (s !== last) { out.writeData($(s + '\\n').dataUsingEncoding(4)); last = s; }
 } catch (e) {}
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1));
}`;
let access = null;   // { win, watch, poll, gone }
function openAccess() {
  shell.openExternal(SCREEN_LIST);
  if (access) return;
  const w = new BrowserWindow({
    width: ACCESS.width, height: ACCESS.height, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, type: 'panel',
    focusable: false, acceptFirstMouse: true, roundedCorners: false,   // never takes the keyboard from System Settings
    webPreferences: { preload: path.join(__dirname, 'access-preload.js') },
  });
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  const a = access = { win: w, gone: null };
  w.loadFile('access.html');
  w.on('closed', () => { if (access === a) closeAccess(); });
  a.watch = execFile('/usr/bin/osascript', jxa(SETTINGS_WINDOW), () => { if (access === a) accessOver(); });   // it stopped: don't leave the card behind
  let buf = '';
  a.watch.stdout.on('data', (d) => {
    const lines = (buf += d).split('\n'); buf = lines.pop();
    if (lines.length && access === a) try { placeAccess(JSON.parse(lines.at(-1))); } catch {}
  });
  a.giveUp = setTimeout(() => { if (access === a && !a.seen) accessOver(); }, 15000);   // System Settings never came
  const poll = async () => {
    if (access !== a) return;
    if (!(await canSee())) { if (access === a) a.poll = setTimeout(poll, 1000); return; }
    if (access !== a) return;
    a.allowed = true;
    await askEarly(a);
    if (access !== a) return;
    a.done = true;
    w.webContents.send('access:step', 'done');
    a.poll = setTimeout(accessOver, 2500);   // long enough to read the shortcut
  };
  a.poll = setTimeout(poll, 1000);
}
// macOS has a second question for apps that capture without its own window picker, put after their first capture. A
// one-pixel capture, thrown away, brings it up now instead of over the first real one. That capture doesn't wait for
// the answer, so the card says what to do until the question has gone. It may not come: macOS remembers the answer.
async function askEarly(a) {
  if (!process.env.ARENA_NO_SCREEN) {
    const file = path.join(os.tmpdir(), `arena-first-${Date.now()}.png`);
    await new Promise((resolve) => execFile('/usr/sbin/screencapture', ['-x', '-R0,0,1,1', file], { timeout: 5000 }, () => resolve()));
    fs.rmSync(file, { force: true });
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 20 && !a.asking && access === a; i++) await wait(100);
  if (!a.asking || access !== a) return;
  a.win.webContents.send('access:step', 'last');
  while (a.asking && access === a) await wait(100);
}
// Just under the System Settings window, or over its bottom edge when there's no room below.
function placeAccess(b) {
  const a = access;
  clearTimeout(a.gone);
  if (b) a.asking = b.asking;
  if (!b) {   // closed or minimised; it can also blink out for a moment while it opens
    if (a.seen) { a.win.hide(); if (!a.done) a.gone = setTimeout(() => { if (access === a) accessOver(); }, 1500); }
    return;
  }
  if (b.away && !b.asking && a.seen) return a.win.hide();   // still open, behind something else: the card comes back with it
  a.seen = true;
  const { workArea: r } = screen.getDisplayMatching(b), { width, height, pad, gap, side } = ACCESS;
  const under = b.y + b.height + gap - pad, fits = under + height - pad <= r.y + r.height;
  const x = Math.round(Math.min(Math.max(b.x + side + (b.width - side - width) / 2, r.x), r.x + r.width - width));
  const y = Math.round(fits ? under : Math.min(b.y + b.height, r.y + r.height) - height);
  a.win.setPosition(x, y);
  if (!a.win.isVisible()) a.win.showInactive();
}
function closeAccess() {
  const a = access;
  if (!a) return;
  access = null;
  clearTimeout(a.poll); clearTimeout(a.gone); clearTimeout(a.giveUp);
  a.watch.kill();
  if (!a.win.isDestroyed()) a.win.destroy();
}
// back to the panel, ready to capture; without the permission the next try asks again
function accessOver() {
  closeAccess();
  show({ keep: true }); holdOpen(2000);   // keep: with whatever was already in it
}
ipcMain.on('access:drag', (e) => {
  if (!access || access.allowed) return;
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  e.sender.startDrag({ file: bundle, icon: nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 64 }) });
});
app.on('will-quit', closeAccess);

function toggle() {
  if (win.isVisible() && win.isFocused()) return hide();
  if (Date.now() - lastHidden < 300) return; // the click that blurred us shouldn't reopen us
  open();
}

// ---------- tray ----------

function createTray() {
  tray = new Tray(logoIcon());
  tray.setIgnoreDoubleClickEvents(true);
  tray.on('click', () => (recording ? stopRecording() : toggle()));
  tray.on('right-click', () => tray.popUpContextMenu(appMenu()));
  tray.on('drag-enter', () => { if (!win.isVisible()) open(); });
  tray.on('drop-files', (_e, files) => show({ paths: files, via: 'drag' }));
  tray.on('drop-text', (_e, text) => show({ text, via: 'drag' }));
}

function panelAct(act, via) {
  if (!win.isVisible()) show({ keep: true });
  win.webContents.send('act', act, via);
}

// npm run demo only: back to the very first open, signed out
function restartDemo() {
  arena.restart(); forgetChannels(); setPref('intro', 'tour');
  win.hide(); detached = false; resetPanelSize();
  win.webContents.once('did-finish-load', () => setTimeout(() => show(), 200));
  loadPanel();
}
const restartItem = () => (DEMO ? [{ label: 'Restart Demo', click: restartDemo }, { type: 'separator' }] : []);

// ---------- updates (updates.js) ----------
// Ready: a green dot on the menu bar icon and on ⋯, the news in the panel's empty box, and the menu's first item.
// Later puts the box away for that version; the dots stay until it's restarted.
let putOff = null;   // npm run update-test: Later is only for this run
const updateState = () => { const u = updates.ready(); return u && { ...u, later: (updates.PRETEND ? putOff : pref('updateLater')) === u.version }; };
function updateReady() {
  drawTray();
  if (win && !win.isDestroyed()) win.webContents.send('update', updateState());
}
function restartToUpdate() {
  if (recording || capturing) return;   // not in the middle of one
  updates.restart();
}
ipcMain.handle('update:state', updateState);
ipcMain.on('update:restart', restartToUpdate);
ipcMain.on('update:later', () => { const u = updates.ready(); if (!u) return; if (updates.PRETEND) putOff = u.version; else setPref('updateLater', u.version); });
function updateItem() {
  const u = updates.ready();
  if (!u) return [];
  const icon = nativeImage.createFromBuffer(logo.dotPNG(24, 6, UPDATE_GREEN), { scaleFactor: 2 });
  return [{ label: `Restart to Update (${u.version})`, icon, click: restartToUpdate }, { type: 'separator' }];
}

const inDock = () => pref('dock') === true;   // off unless switched on
function showInDock() {
  if (process.platform !== 'darwin' || !inDock()) return;
  app.dock.show().then(() => (inDock() ? app.dock.setIcon(path.join(__dirname, 'assets', 'icon.png')) : app.dock.hide())).catch(() => {});
}
function setInDock(on) {
  setPref('dock', on);
  if (on) return showInDock();
  app.dock.hide();
  setTimeout(() => { if (!inDock()) app.dock.hide(); }, 1200);   // one within a second of being shown is ignored
}

const sharing = () => pref('stats') !== false;   // stats.js: counts only, on unless switched off

function appMenu() {
  const signedIn = arena.isSignedIn();
  return Menu.buildFromTemplate([
    ...updateItem(),
    ...restartItem(),
    ...(win.isVisible() ? [] : [{ label: 'Open Panel', click: () => open() }, { type: 'separator' }]),
    // the panel's five Desktop tools; the last three open the panel and run there.
    // Their keys are registered once, for everywhere, below; here they're only shown.
    { label: 'Capture Region…', accelerator: GLOBAL_KEYS.region, registerAccelerator: false, click: () => captureThenOpen('region') },
    { label: 'Record Screen…', accelerator: GLOBAL_KEYS.record, registerAccelerator: false, click: () => recordThenOpen() },
    { label: 'Capture Window…', accelerator: GLOBAL_KEYS.window, registerAccelerator: false, click: () => captureThenOpen('window') },
    { label: 'Choose Files…', accelerator: GLOBAL_KEYS.pick, registerAccelerator: false, click: () => panelAct('pick') },
    { label: 'Paste Text', accelerator: 'Command+V', registerAccelerator: false, click: () => panelAct('paste') },
    { type: 'separator' },
    {
      label: 'After Capture',
      submenu: [
        { label: 'Show Preview in Corner', type: 'radio', checked: afterCapture() === 'preview', click: () => setPref('afterCapture', 'preview') },
        { label: 'Open Panel', type: 'radio', checked: afterCapture() === 'panel', click: () => setPref('afterCapture', 'panel') },
      ],
    },
    { label: 'Show Captures', click: showCaptures },
    { type: 'separator' },
    ...(DEMO ? [] : [{ label: 'Replay Intro', click: () => { show(); win.webContents.send('act', 'tour'); } }]),
    { label: 'Open Are.na in Browser', click: () => shell.openExternal('https://www.are.na/') },
    { type: 'separator' },
    {
      label: 'Open at Login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }),
    },
    { label: 'Show in Dock', type: 'checkbox', checked: inDock(), click: (m) => setInDock(m.checked) },
    { label: 'Share Anonymous Usage', type: 'checkbox', checked: sharing(), click: (m) => setPref('stats', m.checked) },
    { type: 'separator' },
    { label: 'Quit arenaOS', accelerator: 'Command+Q', click: () => app.quit() },
    { type: 'separator' },
    signedIn
      ? { label: 'Sign Out', click: () => { arena.signOut(); forgetChannels(); resetPanelSize(); win.webContents.send('auth-changed'); } }
      : { label: 'Sign In…', click: () => { win.webContents.send('auth-changed', { signin: true }); show({ keep: true }); } },
  ]);
}

// ---------- ipc ----------

// auth — everything goes to the Are.na API, so you have to be signed in
ipcMain.handle('auth:status', () => arena.status());
async function signIn(how) {
  stats.signInStarted();
  try { const user = await how(); forgetChannels(); stats.signedIn(); return user; } catch (e) { stats.signInFailed(e); throw e; }
}
ipcMain.handle('auth:token', (_e, t) => signIn(() => arena.signInWithToken(t)));
// The panel hides like any other click-away while the browser is up; the success (or error)
// page's button brings it back via setReturnHandler below.
ipcMain.on('auth:cancel', () => arena.cancelSignIn());
ipcMain.handle('auth:oauth', () => signIn(() => arena.signInWithOAuth({ pageStyle: signinPage() })));
const bringBack = () => { app.focus({ steal: true }); show({ keep: true }); };
arena.setReturnHandler(bringBack);
// arenaos://open (the sign-in page's button, when the sign-in server has already gone) opens the panel
app.on('open-url', (e, url) => { e.preventDefault(); if (/^arenaos:/i.test(url)) app.isReady() ? bringBack() : app.once('ready', () => setTimeout(bringBack, 300)); });
ipcMain.handle('auth:signout', () => { arena.signOut(); forgetChannels(); resetPanelSize(); });
const ours = (url) => /^https:\/\/(www\.)?are\.na\//.test(url) || !!(arena.pages && url.startsWith(arena.pages));   // Are.na, or the demo's pages
ipcMain.on('open-url', (_e, url) => { if (ours(url)) shell.openExternal(url); });
ipcMain.handle('clipboard:text', async () => String((await clipboard.readText()) || '').trim());


// Channel list cache. Fetching it from Are.na is ~14 requests and a few seconds, so the panel and
// the corner card get the last known list instantly (it's kept on disk across launches), and a
// fresh one is fetched behind it and pushed to every open window ('channels:updated').
// Concurrent asks share one fetch.
const CHANNELS_FILE = () => path.join(app.getPath('userData'), 'channels-cache.json');
const STALE_MS = 20 * 1000;
let chans = null;      // { mode, at, list }
let chanFetch = null;
const chanMode = () => (arena.isSignedIn() ? 'remote' : null);
function cachedChannels() {
  if (!chans) { try { chans = JSON.parse(fs.readFileSync(CHANNELS_FILE(), 'utf8')); } catch { chans = { mode: null }; } }
  return chans.mode === chanMode() ? chans : null;
}
function storeChannels(list) {
  chans = { mode: chanMode(), at: Date.now(), list };
  try { fs.writeFileSync(CHANNELS_FILE(), JSON.stringify(chans)); } catch {}
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('channels:updated', list);
}
function forgetChannels() {
  chans = { mode: null }; chanFetch = null;
  try { fs.unlinkSync(CHANNELS_FILE()); } catch {}
}
function fetchChannels() {
  if (chanFetch) return chanFetch;
  const mode = chanMode();
  const p = chanFetch = (async () => {
    try {
      const list = await (mode ? arena.listChannels() : []);
      if (chanMode() === mode) storeChannels(list);
      return list;
    } finally { if (chanFetch === p) chanFetch = null; }
  })();
  return chanFetch;
}
function refreshChannelsSoon() { fetchChannels().catch(() => {}); }

ipcMain.handle('channels:list', () => {
  const c = cachedChannels();
  if (!c) return fetchChannels();
  if (Date.now() - c.at > STALE_MS) refreshChannelsSoon();
  return c.list;
});
const signedInOrThrow = () => { if (!arena.isSignedIn()) throw new Error('Sign in to Are.na first'); };
ipcMain.handle('channels:search', (_e, q) => (arena.isSignedIn() ? arena.searchChannels(q) : []));
const fresh = new Set();   // channels made here that nothing has gone into yet
ipcMain.handle('channels:create', async (_e, { title, status }) => {
  signedInOrThrow();
  const ch = await arena.createChannel(title, status);
  fresh.add(ch.slug);
  const c = cachedChannels();
  if (c) storeChannels([ch, ...c.list.filter((x) => x.slug !== ch.slug)]);
  return ch;
});
ipcMain.handle('blocks:save', async (e, { items, channels }) => {
  // the channels you just used move to the top of "recent" right away; the real order follows
  const c = cachedChannels();
  if (c) storeChannels([...channels.map((sl) => c.list.find((x) => x.slug === sl)).filter(Boolean),
    ...c.list.filter((x) => !channels.includes(x.slug))]);
  const card = !!peekFor(e);   // from the corner preview; it may be gone by the time this is done
  let res;
  try { signedInOrThrow(); res = await arena.saveBlocks(items, channels); } catch (err) { stats.connectFailed(err); throw err; }
  stats.connected(card ? items.map((it) => ({ ...it, via: 'preview' })) : items, channels.filter((sl) => fresh.delete(sl)).length > 0);
  refreshChannelsSoon();
  return res;
});

// Choose Files: the Mac's own window. (A web page's file field won't open from a shortcut or a menu, and
// the panel, losing focus to it, closed and took it along.)
ipcMain.handle('pick', async () => {
  if (picking) return [];
  picking = true;
  win.setAlwaysOnTop(false);   // under the file window, not over it
  try {
    app.focus({ steal: true });
    return (await dialog.showOpenDialog({ buttonLabel: 'Add', properties: ['openFile', 'multiSelections'] })).filePaths;
  } finally {
    win.setAlwaysOnTop(true, NOTCHED ? 'status' : 'floating');
    show({ keep: true });
    picking = false;
  }
});

ipcMain.handle('screenshot', async (_e, mode) => {
  if (!(await screenReady())) return null;
  suppressBlur = true;
  win.hide();
  const dataURL = await grab(mode, 'button');
  if (dataURL) show({ keep: true }); else leave();   // Esc
  suppressBlur = false;
  return dataURL;
});

// Where macOS saves screenshots (Screenshot app › Options › Save to; Desktop by default).
function captureFolder() {
  try {
    const loc = execFileSync('defaults', ['read', 'com.apple.screencapture', 'location'], { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim().replace(/^~/, os.homedir());
    if (loc && fs.existsSync(loc)) return loc;
  } catch {}
  return app.getPath('desktop');
}

// Record Screen: choose an area, window or the whole screen on our own overlay (region.html), then
// screencapture records exactly that rectangle (-v -R; no toolbar, no system picker, no click
// circles). A thin outline marks the area, and the picker's bar stays put with Stop in place of Record (recbar.html);
// clicking the menu bar icon also stops. Stopping sends SIGINT, which makes screencapture finish
// the file. Then it's turned into a GIF (toGif).
let recording = null;   // { proc, frame, bar, discard }
let picker = null;      // the overlay window while choosing what to record
// While recording, screencapture dims everything outside the area with a full-screen window at
// level 1498 (measured); screen-saver is 1000, so +600 keeps the outline and Stop bar above it.
const ABOVE_RECORDER = 600;

function regionWindow(bounds, file, extra = {}) {
  const w = new BrowserWindow({
    ...bounds, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false,
    enableLargerThanScreen: true, acceptFirstMouse: true, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'region-preload.js') }, ...extra,
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (file) w.loadFile(file);
  return w;
}

// Bounds of the normal windows on screen, front to back, in global points. Only positions are read
// (no titles or contents), which needs no permission.
const WINDOW_LIST = `ObjC.import('CoreGraphics');
JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0)))
  .filter((w) => w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0)
  .map((w) => ({ pid: w.kCGWindowOwnerPID, x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height })))`;
function openWindows() {
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', WINDOW_LIST], { timeout: 3000 }, (err, out) => {
    try { resolve(err ? [] : JSON.parse(out).filter((w) => w.pid !== process.pid)); } catch { resolve([]); }
  }));
}
ipcMain.handle('region:windows', async (e) => {
  const o = BrowserWindow.fromWebContents(e.sender).getBounds();
  return (await openWindows()).map((w) => ({ x: w.x - o.x, y: w.y - o.y, width: w.width, height: w.height }));
});

// Resolves with the chosen rectangle in global screen points, or null if cancelled. It comes with the
// picker bar's own bounds (bar), and close(): the picker stays up until the recording bar is over it.
function pickRegion() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const ov = picker = regionWindow(display.bounds, null);
  ov.on('closed', () => { if (picker === ov) picker = null; syncEsc(); });
  ov.loadFile('region.html', { query: { fmt: RECORD_FMT } });
  return new Promise((resolve) => {
    let done = false;
    const finish = (rect) => {
      if (done) return; done = true;
      ipcMain.removeListener('region:done', onDone); ipcMain.removeListener('region:cancel', onCancel);
      const close = () => { if (!ov.isDestroyed()) ov.destroy(); };
      if (!rect) { close(); return resolve(null); }
      const global = (b) => ({ x: b.x + display.bounds.x, y: b.y + display.bounds.y, width: b.width, height: b.height });
      resolve({ ...global(rect), bar: global(rect.bar), close });
    };
    const onDone = (e, rect) => { if (e.sender === ov.webContents) finish(rect); };
    const onCancel = (e) => { if (e.sender === ov.webContents) finish(null); };
    ipcMain.on('region:done', onDone); ipcMain.on('region:cancel', onCancel);
    ov.on('closed', () => finish(null));
    ov.once('ready-to-show', () => { app.focus({ steal: true }); ov.show(); ov.focus(); syncEsc(); });
  });
}

function stopRecording() {
  if (!recording) return;
  recording.stopping = true; syncEsc();
  // off the screen right away; screencapture can take a moment to finish the file
  for (const w of [...recording.frame, recording.bar]) if (!w.isDestroyed()) w.hide();
  if (recording.proc.exitCode === null) recording.proc.kill('SIGINT');
}
// Asking to record again stops the recording, or returns to the picker that's already open: a second
// picker would be left on screen after Stop. True if there was one of either.
function alreadyRecording() {
  if (recording) stopRecording(); else if (picker) picker.focus(); else return false;
  return true;
}
ipcMain.on('region:stop', stopRecording);
ipcMain.on('region:esc', () => escRecording(() => picker?.close()));
ipcMain.on('region:discard', () => { if (recording) { recording.discard = true; stopRecording(); } });   // the bar's ×

// Where every capture is kept, by day (captures.js). A recording is made in RECORDINGS and moved there once it's finished.
const CAPTURES = () => path.join(app.getPath('appData'), DEMO ? 'arenaOS Demo' : 'arenaOS');
const RECORDINGS = path.join(os.tmpdir(), 'arena-recordings');
function showCaptures() {   // in Finder, a folder for each day; empty until the first capture
  fs.mkdirSync(CAPTURES(), { recursive: true, mode: 0o700 });
  shell.openPath(CAPTURES());
}

// Pick what to record and record it until Stop. Resolves with the finished .mov, or null if cancelled or discarded.
async function recordRegion(via) {
  stats.captureStarted('recording', via);
  left = false;
  fs.mkdirSync(RECORDINGS, { recursive: true });
  const file = path.join(RECORDINGS, `Screen Recording ${new Date().toISOString().slice(0, 19).replace(/:/g, '.')}.mov`);
  const r = await pickRegion();
  if (!r) return null;

  // outline just outside the area (never in the video)
  // the outline: one click-through window just around the area, 4px corners like the rest. Its
  // middle is empty, and content protection keeps the window itself out of the recording.
  const frame = [regionWindow({ x: r.x - 3, y: r.y - 3, width: r.width + 6, height: r.height + 6 }, null,
    { focusable: false, roundedCorners: false, backgroundColor: '#00000000' })];
  frame[0].setIgnoreMouseEvents(true);
  frame[0].setAlwaysOnTop(true, 'screen-saver', ABOVE_RECORDER);
  frame[0].setContentProtection(true);
  frame[0].loadURL('data:text/html,' + encodeURIComponent('<html style="background:transparent"><body style="margin:0;height:100vh;'
    + 'box-sizing:border-box;border:1px solid rgba(0,0,0,.45);border-radius:5px;background:transparent">'
    + '<div style="height:100%;box-sizing:border-box;border:1px solid #fff;border-radius:4px"></div></body></html>'));
  frame[0].once('ready-to-show', () => frame[0].showInactive());
  // the picker's bar carries on in the same spot, its Record button now Stop
  const bar = regionWindow(r.bar, null, { focusable: false, roundedCorners: false });   // the bar draws its own 4px corners
  bar.loadFile('recbar.html', { query: { fmt: RECORD_FMT } });
  bar.webContents.once('did-finish-load', () => bar.webContents.executeJavaScript(
    `document.getElementById('mark').innerHTML = ${JSON.stringify(logo.svg(11))}`).catch(() => {}));
  // fully opaque and above everything else on screen, the outline included
  bar.setOpacity(1);
  bar.setContentProtection(true);
  bar.setAlwaysOnTop(true, 'screen-saver', ABOVE_RECORDER);
  await new Promise((resolve) => {
    bar.once('ready-to-show', () => { bar.showInactive(); bar.moveTop(); setTimeout(resolve, 50); });   // on screen before the picker goes
    setTimeout(resolve, 1500);   // never leave the picker stuck over the screen
  });

  const proc = execFile('/usr/sbin/screencapture', ['-v', '-x', '-R', `${r.x},${r.y},${r.width},${r.height}`, file], () => {});
  recording = { proc, frame, bar }; syncEsc();   // Esc stops it too
  r.close();
  tray.setTitle(' ■');   // the menu bar icon now stops the recording
  await new Promise((resolve) => proc.on('exit', resolve));
  for (const w of [...frame, bar]) if (!w.isDestroyed()) w.destroy();
  const { discard } = recording;
  recording = null; syncEsc();
  tray.setTitle('');
  if (discard) { fs.rmSync(file, { force: true }); return null; }
  if (left) { shell.trashItem(file).catch(() => {}); return null; }   // Esc drops it, but it's easy to hit by mistake: the Trash still has it
  try { if (fs.statSync(file).size > 0) { stats.captureFinished('recording'); return captures.keep(CAPTURES(), file, recordingName('.mov')); } } catch {}   // Stop (SIGINT) means the file is already finished
  return null;
}

// Record from the panel: the result lands in its Desktop view (GIF by default; the video if that fails).
ipcMain.handle('record', async (_e, via) => {
  if (alreadyRecording() || !(await screenReady())) return null;
  suppressBlur = true;
  win.hide();
  const mov = await recordRegion(via);
  suppressBlur = false;
  if (left) return null;   // Esc: out, not back to the panel
  show({ keep: true });
  if (!mov) return null;
  win.webContents.send('record-saving', true);
  const out = (await toGif(mov, path.dirname(mov))) || mov;   // the GIF goes next to its video
  win.webContents.send('record-saving', false);
  return out;
});

// Record from the menu / ⌘⇧7: like ⌘⇧6, the result goes to the corner card when After Capture is
// "Show Preview in Corner" and the panel is closed; otherwise it opens in the panel.
async function recordThenOpen(via = 'menu') {
  if (alreadyRecording()) return;
  if (win.isVisible() || afterCapture() !== 'preview') return panelAct('record', via);
  if (!(await screenReady())) return;
  const mov = await recordRegion(via);
  if (!mov) return;
  const gif = await toGif(mov, path.dirname(mov));
  if (gif) showPeek({ path: gif }); else show({ paths: [mov], via });
}

// Recordings become GIFs (so they play inline on Are.na as Image blocks), using ffmpeg if it's
// installed (Homebrew). 12 fps, at most 960px wide, one palette made for the clip. Returns null,
// so the .mov is used, when there's no ffmpeg, conversion fails, or the GIF passes 50 MB.
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => fs.existsSync(p));
const RECORD_FMT = FFMPEG ? 'GIF' : 'Video';   // shown in the record bars
const GIF_MAX = 50 * 1024 * 1024;
function toGif(video, dir) {
  if (!FFMPEG) return null;
  const gif = path.join(dir, `${path.basename(video, path.extname(video))}.gif`);
  const vf = 'fps=12,scale=\'min(960,iw)\':-2:flags=lanczos,split[a][b];'
    + '[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle';
  return new Promise((resolve) => execFile(FFMPEG, ['-y', '-loglevel', 'error', '-i', video, '-vf', vf, '-loop', '0', gif],
    { timeout: 5 * 60 * 1000 }, (err) => {
      let ok = !err;
      try { ok = ok && fs.statSync(gif).size > 0 && fs.statSync(gif).size <= GIF_MAX; } catch { ok = false; }
      if (!ok) { try { fs.rmSync(gif, { force: true }); } catch {} }
      resolve(ok ? gif : null);
    }));
}

ipcMain.handle('clipboard:peek', async () => {
  for (const item of await clipboard.read()) {
    if (!item.types.includes('image/png')) continue;
    const png = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
    if (png.length) return { dataURL: `data:image/png;base64,${png.toString('base64')}` };
  }
  const text = String((await clipboard.readText()) || '').trim();
  return text ? { text } : null;
});

// What the panel can draw itself is shown as it is: its own shape, sharp, and GIFs and WebPs play (up to 20 MB).
const DRAWN = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', avif: 'avif', svg: 'svg+xml', bmp: 'bmp' };
ipcMain.handle('file:preview', async (_e, p) => {
  const type = DRAWN[path.extname(p).slice(1).toLowerCase()];
  try {
    if (type && fs.statSync(p).size <= 20 * 1024 * 1024) return `data:image/${type};base64,${(await fs.promises.readFile(p)).toString('base64')}`;
  } catch { return null; }
  // The rest (HEIC, PDF, video, docs) as Quick Look shows it. qlmanage, because Electron's own
  // createThumbnailFromPath squeezes everything into a square.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-ql-'));
  try {
    await new Promise((resolve) => execFile('/usr/bin/qlmanage', ['-t', '-s', '800', '-o', dir, p], { timeout: 8000 }, resolve));
    const [png] = fs.readdirSync(dir);
    if (png) return `data:image/png;base64,${fs.readFileSync(path.join(dir, png)).toString('base64')}`;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const img = nativeImage.createFromPath(p);
  return img.isEmpty() ? null : img.resize({ width: 800 }).toDataURL();
});

ipcMain.handle('front-tab', async () => {
  const front = frontAppName();
  return front && front !== app.getName() ? frontTab(front) : null;
});

// ⋯ in the panel: the app menu (Tab still switches Web / Desktop)
ipcMain.on('menu', (_e, { x, y }) => {
  const menu = appMenu();
  menuOpen = true;
  menu.popup({ window: win, x, y, callback: () => { menuOpen = false; } });
});
ipcMain.on('hide', () => hide());
// The panel asks to grow/shrink by < 1 channel row so the list ends on a whole row (see snapToRows).
// Header drag, done by hand instead of -webkit-app-region: drag (which ignores CSS cursors, so no grab hand).
// While the mouse is down, follow the cursor; the renderer says when it's let go.
let dragging = null;
ipcMain.on('drag', (_e, phase) => {
  if (!win || NOTCHED) return;
  if (phase === 'start') {
    clearInterval(dragging?.timer);
    const c = screen.getCursorScreenPoint(), [wx, wy] = win.getPosition();
    const d = { dx: c.x - wx, dy: c.y - wy, moved: false };
    d.timer = setInterval(() => {
      if (win.isDestroyed()) return clearInterval(d.timer);
      const p = screen.getCursorScreenPoint(), [x, y] = win.getPosition();
      const nx = p.x - d.dx, ny = p.y - d.dy;
      if (nx !== x || ny !== y) { win.setPosition(nx, ny); d.moved = true; }
    }, 8);
    dragging = d;
  } else if (dragging) {
    clearInterval(dragging.timer);
    if (dragging.moved) { detached = true; win.webContents.send('detached', true); }
    dragging = null;
  }
});
// Fit what's in the panel. The height itself, not a difference: asked twice, it still ends up right.
ipcMain.on('resize-to', (_e, to) => {
  if (!win || !Number.isFinite(to) || to < 60 || to > 2000) return;
  compactFrom = null;   // no longer the small Done screen
  win.setMinimumSize(320, 380);
  win.setSize(win.getSize()[0], Math.max(380, Math.round(to)));
});
// Signed out: back to the panel's default size (it may have grown to fit media)
function resetPanelSize() {
  if (!win) return;
  clearInterval(gliding); gliding = null;
  compactFrom = null;
  win.setMinimumSize(320, 380);
  win.setSize(SIZE.width + (NOTCHED ? EAR * 2 : 0), SIZE.height);
  if (win.isVisible() && !detached) positionUnderTray();
}
// Done screen: shrink the panel to fit it, and put the old height back once it closes.
// Grow or shrink the open panel smoothly (its top stays put); while it's hidden, just set the height.
let gliding = null;
ipcMain.on('glide', (_e, to) => {
  if (!win || !Number.isFinite(to) || to < 60 || to > 2000) return;
  clearInterval(gliding); gliding = null;
  const [w, from] = win.getSize(), start = Date.now(), MS = 340;
  compactFrom = null;
  win.setMinimumSize(320, Math.min(380, Math.round(to)));
  if (!win.isVisible() || from === to || systemPreferences.getAnimationSettings().prefersReducedMotion) return win.setSize(w, Math.round(to));
  gliding = setInterval(() => {
    const t = win.isVisible() ? Math.min(1, (Date.now() - start) / MS) : 1;
    win.setSize(w, Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t === 1) { clearInterval(gliding); gliding = null; }
  }, 12);
});
ipcMain.on('intro', (_e, step) => { if (['tour', 'small', 'done'].includes(step)) setPref('intro', step); });
ipcMain.on('tour', (_e, how, step) => stats.tourEnded(how, step));
let compactFrom = null;
function uncompact() {
  if (compactFrom === null) return;
  win.setMinimumSize(320, 380);
  win.setSize(win.getSize()[0], compactFrom);
  compactFrom = null;
}
ipcMain.on('compact', (_e, h) => {
  if (!win || !win.isVisible() || !Number.isFinite(h) || h < 60 || h > 2000) return;
  if (compactFrom === null) compactFrom = win.getSize()[1];
  win.setMinimumSize(320, Math.round(h));
  win.setSize(win.getSize()[0], Math.round(h));
});

// ---------- prefs ----------

const PREFS = () => path.join(app.getPath('userData'), 'prefs.json');
let prefs = null;
function pref(k) {
  if (!prefs) { try { prefs = JSON.parse(fs.readFileSync(PREFS(), 'utf8')); } catch { prefs = {}; } }
  return prefs[k];
}
function setPref(k, v) {
  pref(k); prefs[k] = v;
  try { fs.writeFileSync(PREFS(), JSON.stringify(prefs, null, 2)); } catch {}
}
// ---------- Finder › Add to Are.na ----------
// The "Add to Are.na" Quick Action (right-click in Finder) writes the chosen paths, one per line,
// to this socket; the panel opens with them, as if they'd been dropped on the menu bar icon.
const ADD_SOCK = () => path.join(app.getPath('userData'), 'add.sock');
function addPaths(lines) {
  const paths = lines.map((l) => l.trim()).filter((p) => p && path.isAbsolute(p) && fs.existsSync(p));
  console.log(`Add to Are.na: ${paths.length} item${paths.length === 1 ? '' : 's'}`);
  if (paths.length) show({ paths, via: 'finder' });
}
function listenForAdds() {
  try { fs.unlinkSync(ADD_SOCK()); } catch {}
  net.createServer((c) => {
    let buf = '';
    c.setEncoding('utf8');
    c.on('error', () => {});
    c.on('data', (d) => {
      buf += d;
      if (buf.includes('\n\n')) { c.end(); addPaths(buf.split('\n')); buf = ''; }   // blank line = end of list
    });
  }).on('error', (e) => console.error('Add to Are.na listener:', e.message)).listen(ADD_SOCK());
}
// launched by the Quick Action while the app wasn't running: electron . --add <paths…>
// Finder's top-level "Add to Are.na" (the Finder Sync extension in finder/) posts this with the
// selected paths, one per line, as the notification's object.
function listenForFinder() {
  systemPreferences.subscribeNotification?.('na.are.desktop.add', (_e, _info, object) => {
    if (typeof object === 'string') addPaths(object.split('\n'));
  });
}
const launchAdds = () => { const i = process.argv.indexOf('--add'); return i < 0 ? [] : process.argv.slice(i + 1); };

const doneStyle = () => pref('doneStyle') || 'panel';   // 'notch' | 'panel'
const afterCapture = () => pref('afterCapture') || 'preview';
const signinPage = () => (pref('signinPage') === 'detailed' ? 'detailed' : 'quiet');   // the browser page after OAuth (auth-page.js)   // 'preview' | 'panel'

// ---------- corner preview ----------
// After ⌘⇧6 the shot slides in at the bottom right of the screen it was taken on, like CleanShot's
// Quick Access Overlay: Copy / Save / drag it out, or connect it to a channel right there. Each shot
// is its own small window; newer ones sit at the bottom and push older ones up.

const PEEK = { width: 296, pad: 14, margin: 6, gap: 10, max: 4 };
const SHOTS = path.join(os.tmpdir(), 'arena-shots');
const peeks = [];   // oldest first: { win, file, name, h, display }
const peekFor = (e) => peeks.find((p) => !p.win.isDestroyed() && p.win.webContents === e.sender);

function recordingName(ext, d = new Date()) {
  return shotName(d).replace(/^Screenshot/, 'Screen Recording').replace(/\.png$/, ext);
}
function shotName(d = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0');
  return `Screenshot ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} at ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}.png`;
}

// Esc leaves whatever is up: it ends a recording (into the Trash), closes the recording picker, or clears
// the cards. The Stop bar and the cards never take focus, so meanwhile the key is borrowed from
// whatever app you're in; not while capturing (Esc cancels that) or in one of our own windows, which
// have their own Esc.
let grabbing = false, escOn = false;
function escAct() {
  if (grabbing) return null;
  if (recording) return recording.stopping ? null : () => escRecording(stopRecording);
  if (BrowserWindow.getFocusedWindow()) return null;
  if (picker) return () => escRecording(() => picker.close());
  return peeks.some((p) => !p.leaving && p.win.isVisible()) ? leave : null;
}
function syncEsc() {
  const want = !!escAct();
  if (want === escOn) return;
  if (want) escOn = globalShortcut.register('Escape', () => { escAct()?.(); syncEsc(); });
  else { globalShortcut.unregister('Escape'); escOn = false; }
}
function clearPeek(p) {
  if (!p.leaving) { p.leaving = true; p.win.webContents.send('peek:dismiss'); }
}
app.on('browser-window-focus', syncEsc);
app.on('browser-window-blur', () => setImmediate(syncEsc));   // once focus has settled

function showPeek(shot) {
  if (arena.isSignedIn()) win.webContents.send('act', 'reveal');   // signed out, the tour is still to come
  // shot: a screenshot's data URL, or { path } for a file (a recording's GIF, shown animated)
  fs.mkdirSync(SHOTS, { recursive: true });
  const isFile = typeof shot === 'object';
  const name = uniqueFile(SHOTS, isFile ? recordingName(path.extname(shot.path)) : shotName());
  const file = path.join(SHOTS, name);
  if (isFile) fs.copyFileSync(shot.path, file);
  else fs.writeFileSync(file, Buffer.from(shot.split(',')[1], 'base64'));
  const dataURL = isFile ? require('url').pathToFileURL(file).href : shot;
  const { width: w, height: h } = nativeImage.createFromPath(file).getSize();

  const pw = new BrowserWindow({
    width: PEEK.width + PEEK.pad * 2, height: 200, show: false, frame: false, transparent: true, hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, type: 'panel', acceptFirstMouse: true, roundedCorners: false,
    webPreferences: { preload: path.join(__dirname, 'peek-preload.js') },
  });
  pw.setAlwaysOnTop(true, 'floating');
  pw.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  const peek = { win: pw, file, name, h: 0, display: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) };
  peeks.push(peek);
  pw.on('closed', () => {
    peeks.splice(peeks.indexOf(peek), 1);
    layoutPeeks(); syncEsc();
  });
  withAgentation(pw, 'arenaOS corner card');
  pw.loadFile('peek.html');
  pw.webContents.once('did-finish-load', () => pw.webContents.send('peek:init', { dataURL, file, name, w, h }));

  // too many on screen: the oldest slides away
  const live = peeks.filter((p) => !p.leaving);
  if (live.length > PEEK.max) { live[0].leaving = true; live[0].win.webContents.send('peek:dismiss'); }
}

function layoutPeeks() {
  // stack per display, newest at the bottom
  const bottoms = new Map();
  for (const p of [...peeks].reverse()) {
    if (p.win.isDestroyed() || !p.h) continue;
    const wa = p.display.workArea;
    const W = PEEK.width + PEEK.pad * 2;
    const bottom = bottoms.get(p.display.id) ?? wa.y + wa.height - PEEK.margin + PEEK.pad;
    const y = bottom - p.h;
    const bounds = { x: wa.x + wa.width - PEEK.margin + PEEK.pad - W, y, width: W, height: p.h };
    const first = !p.win.isVisible();
    p.win.setBounds(bounds, !first);
    if (first) p.win.showInactive();   // never steal focus from what you were doing
    bottoms.set(p.display.id, y + PEEK.pad * 2 - PEEK.gap);
  }
  syncEsc();
}

ipcMain.on('peek:size', (e, h) => {
  const p = peekFor(e);
  if (!p || !Number.isFinite(h) || h < 40 || h > 1200 || p.h === h) return;
  p.h = h;
  layoutPeeks();
});
ipcMain.on('peek:focus', (e) => {
  const p = peekFor(e);
  if (!p || p.win.isFocused()) return;
  app.focus({ steal: true });
  p.win.focus();
});
ipcMain.on('peek:drag', (e) => {
  const p = peekFor(e);
  if (!p) return;
  const icon = nativeImage.createFromPath(p.file);
  e.sender.startDrag({ file: p.file, icon: icon.resize({ width: 96 }) });
});
ipcMain.handle('peek:copy', async (e) => {
  const p = peekFor(e);
  if (!p || !fs.existsSync(p.file)) return false;
  // a screenshot goes on as an image; a recording as its file, so it pastes still moving
  const [type, data] = p.file.endsWith('.png') ? ['image/png', fs.readFileSync(p.file)]
    : ['electron application/osclipboard;format="public.file-url"', require('url').pathToFileURL(p.file).href];
  await clipboard.write([new ClipboardItem({ [type]: new Blob([data], { type }) })]);
  return true;
});
ipcMain.handle('peek:save', (e) => {
  const p = peekFor(e);
  if (!p) return null;
  const dir = captureFolder();   // wherever macOS screenshots go (Desktop by default)
  const dest = path.join(dir, uniqueFile(dir, p.name));
  fs.copyFileSync(p.file, dest);
  return path.basename(dir);
});
ipcMain.on('peek:expand', (e) => {
  const p = peekFor(e);
  if (!p) return;
  if (!/\.png$/i.test(p.file)) { const paths = [p.file]; p.win.destroy(); return show({ keep: win.isVisible(), paths, via: 'preview' }); }
  const shot = `data:image/png;base64,${fs.readFileSync(p.file).toString('base64')}`;
  p.win.destroy();
  show({ keep: win.isVisible(), shot, via: 'preview' });
});
ipcMain.on('peek:open', (_e, where) => {
  if (where?.url && ours(where.url)) shell.openExternal(where.url);
});
ipcMain.on('peek:closed', (e) => { const p = peekFor(e); if (p) p.win.destroy(); });
app.on('will-quit', () => { try { fs.rmSync(SHOTS, { recursive: true, force: true }); } catch {} });

// ---------- notch ----------
// After connecting, a black shape grows out of the camera notch, says where the block went,
// and tucks back in. On a Mac without a notch it grows out of the top edge of the screen.

const NOTCH = { width: 420, body: 66, ms: 5000 };
let notchWin = null, notchOpen = null;

function notchDisplay() {
  const all = screen.getAllDisplays();
  const bar = (d) => d.workArea.y - d.bounds.y;   // menu bar height; ~37pt on notched MacBooks
  const d = all.find((x) => x.internal && bar(x) >= 32) || screen.getPrimaryDisplay();
  const notched = d.internal && bar(d) >= 32;
  // the camera housing is ~185pt wide; start a little inside it so the shape seems to come out of it
  return { d, notched, notchH: notched ? bar(d) : 0, notchW: notched ? 176 : 120 };
}

function ensureNotch() {
  if (notchWin && !notchWin.isDestroyed()) return notchWin;
  notchWin = new BrowserWindow({
    width: NOTCH.width, height: 120, show: false, frame: false, transparent: true, hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, type: 'panel', acceptFirstMouse: true,
    enableLargerThanScreen: true, roundedCorners: false,
    webPreferences: { preload: path.join(__dirname, 'notch-preload.js') },
  });
  notchWin.setAlwaysOnTop(true, 'screen-saver');
  notchWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  notchWin.loadFile('notch.html');
  return notchWin;
}

async function showNotch(info) {
  const nw = ensureNotch();
  if (nw.webContents.isLoading()) await new Promise((r) => nw.webContents.once('did-finish-load', r));
  const { d, notched, notchH, notchW } = notchDisplay();
  const h = notchH + NOTCH.body;
  nw.setBounds({ x: Math.round(d.bounds.x + (d.bounds.width - NOTCH.width) / 2), y: d.bounds.y, width: NOTCH.width, height: h });
  notchOpen = info.open || null;
  nw.showInactive();
  nw.webContents.send('notch:show', {
    notched, notchH, notchW, ms: NOTCH.ms,
    line1: info.line1 || 'Connected', line2: info.line2 || '', thumb: info.thumb || null, canOpen: !!notchOpen,
  });
}
ipcMain.on('notch:open', () => {
  if (!notchOpen) return;
  if (notchOpen.url && /^https:\/\/(www\.)?are\.na\//.test(notchOpen.url)) shell.openExternal(notchOpen.url);
});
ipcMain.on('notch:closed', () => { if (notchWin && !notchWin.isDestroyed()) notchWin.hide(); });

// The panel reports a finished connect; returns which confirmation it should show itself.
ipcMain.handle('done', (_e, info) => {
  if (doneStyle() !== 'notch') return 'panel';
  if (!info?.left) hide();   // closed already, and maybe open again with something new
  setTimeout(() => showNotch(info || {}), NOTCHED ? 260 : 0);
  return 'notch';
});

// ---------- lifecycle ----------

// The app is called arenaOS; its data (sign-in, prefs, channel cache, the Add to Are.na socket)
// stays in ~/Library/Application Support/Are.na, where it has always been.
app.setPath('userData', path.join(app.getPath('appData'), DEMO ? 'Are.na Demo' : 'Are.na'));
app.setName('arenaOS');
// One copy at a time (npm start and the installed app share the data above, and both would answer every
// shortcut): a second one hands over what it was launched with, and quits.
if (!app.requestSingleInstanceLock({ add: launchAdds() })) {
  console.log('arenaOS is already running; opening that one. Quit it first to start this copy.');
  process.exit(0);
}
app.on('second-instance', (_e, _argv, _cwd, data) => app.whenReady().then(() => (data?.add?.length ? addPaths(data.add) : open())));
// The built app starts without a Dock icon (LSUIElement, dist.js); npm start needs telling.
if (process.platform === 'darwin' && !inDock()) app.setActivationPolicy('accessory');
app.whenReady().then(() => {
  // Our own app menu: Electron's default one has Reload (⌘R) and Close Window (⌘W), which would
  // take keys from the panel. Edit keeps copy/paste working.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu', submenu: [{ role: 'about' }, { type: 'separator' }, ...restartItem(), { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' },
  ]));
  // Only in the menu bar, unless Show in Dock is on (inDock). There, clicking the icon opens the panel and
  // right-clicking offers the main actions. 'activate' is also the app being opened again, from
  // Applications or Spotlight: the way in when the menu bar is too full to show the icon.
  if (process.platform === 'darwin') {
    app.dock.setMenu(Menu.buildFromTemplate([
      { label: 'Capture Region', click: () => captureThenOpen() },
      { label: 'Open Panel', click: () => open() },
    ]));
    app.on('activate', () => { if (!win.isVisible()) { open(); holdOpen(1000); } });
    app.on('did-resign-active', () => { if (win && !win.isDestroyed()) hideIfAway(); });
  }
  // floating 'panel' windows can take the app out of the Dock, so ask for the icon once every window
  // exists, and again whenever a new card window appears
  showInDock();
  app.on('browser-window-created', () => setTimeout(showInDock, 50));
  NOTCHED = (pref('surface') || 'menubar') === 'notch';
  GLASS = !NOTCHED && pref('look') === 'glass';
  if (NOTCHED) nativeTheme.themeSource = 'dark';   // the notch is black
  stats.start({ allowed: sharing, version: require('./package.json').version });
  stats.opened();
  createWindow();
  listenForAdds();
  listenForFinder();
  arena.status().then(() => refreshChannelsSoon()).catch(() => {});   // warm the channel list
  if (launchAdds().length) win.webContents.once('did-finish-load', () => setTimeout(() => addPaths(launchAdds()), 300));
  if (NOTCHED) showHotspot(); else createTray();
  nativeTheme.on('updated', () => { if (updates.ready()) drawTray(); });
  updates.start(updateReady);
  const globalActs = { region: () => captureThenOpen('region', 'shortcut'), window: () => captureThenOpen('window', 'shortcut'), record: () => recordThenOpen('shortcut'), pick: () => panelAct('pick') };
  for (const [act, key] of Object.entries(GLOBAL_KEYS)) {
    if (!globalShortcut.register(key, globalActs[act])) console.error(`Could not register ${key} — another app owns it.`);
  }
  console.log(`Are.na ready in the ${NOTCHED ? 'notch' : 'menu bar'}. ⌘⇧6 to connect.`);
  if (process.env.ARENA_OPEN) setTimeout(() => open(), 1500);   // debug: open the panel on launch
  if (process.env.ARENA_NOTCH) setTimeout(() => showNotch({ line1: 'Connected to Inbox', line2: 'Are.na', open: { url: 'https://www.are.na/' } }), 1200);
  if (process.env.ARENA_PEEK) {
    // Debug: show the corner preview for a PNG or GIF, e.g. ARENA_PEEK=/path/shot.png npm start
    // (ARENA_PEEK_SNAP=/tmp/p.png also writes a picture of the card once it has settled)
    setTimeout(() => {
      const f = process.env.ARENA_PEEK;   // a .gif opens like a recording
      showPeek(/\.gif$/i.test(f) ? { path: f } : `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`);
      if (process.env.ARENA_PEEK_SNAP) setTimeout(async () => {
        if (process.env.ARENA_EVAL) { await peeks.at(-1).win.webContents.executeJavaScript(process.env.ARENA_EVAL); await new Promise((r) => setTimeout(r, 500)); }
        fs.writeFileSync(process.env.ARENA_PEEK_SNAP, (await peeks.at(-1).win.webContents.capturePage()).toPNG());
        console.log('peek snapshot written', JSON.stringify(peeks.at(-1).win.getBounds()));
      }, 1200);
    }, 1000);
  }
  if (process.env.ARENA_SNAP) {
    // Debug: open the panel and write a PNG of it, e.g. ARENA_SNAP=/tmp/x.png npm start
    win.webContents.once('did-finish-load', () => {
      show();
      win.webContents.send('source', { url: 'https://desktop.are.na/', title: 'Are.na' });
      setTimeout(async () => {
        if (process.env.ARENA_EVAL) await win.webContents.executeJavaScript(process.env.ARENA_EVAL);
        await new Promise((r) => setTimeout(r, 300));
        fs.writeFileSync(process.env.ARENA_SNAP, (await win.webContents.capturePage()).toPNG());
        console.log('snapshot written');
      }, 800);
    });
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', (e) => e.preventDefault());
