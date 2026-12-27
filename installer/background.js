// Draws background.html at 1x and 2x into background.tiff, the picture dist.js puts in the disk image.
// Run: npm run installer
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const W = 660, H = 420;
app.dock?.hide();
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'arena-installer-')));
app.whenReady().then(async () => {
  const tmp = app.getPath('userData'), files = [];
  for (const scale of [1, 2]) {
    const win = new BrowserWindow({ show: false, frame: false, useContentSize: true, width: W, height: H,
      webPreferences: { offscreen: { deviceScaleFactor: scale } } });
    await win.loadFile(path.join(__dirname, 'background.html'));
    await new Promise((r) => setTimeout(r, 200));
    const img = await win.webContents.capturePage();
    const f = path.join(tmp, scale === 1 ? 'bg.png' : 'bg@2x.png');
    fs.writeFileSync(f, img.toPNG({ scaleFactor: scale }));
    execFileSync('sips', ['-s', 'dpiWidth', 72 * scale, '-s', 'dpiHeight', 72 * scale, f], { stdio: 'ignore' });
    files.push(f);
    win.destroy();
  }
  execFileSync('tiffutil', ['-cathidpicheck', ...files, '-out', path.join(__dirname, 'background.tiff')], { stdio: 'inherit' });
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
app.on('window-all-closed', () => {});
