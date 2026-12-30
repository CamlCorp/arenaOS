// Every screenshot and recording is kept, in a folder for its day:
//   ~/Library/Application Support/arenaOS/2026-12-29/Screenshot 2026-12-29 at 16.05.12.png
// Only this Mac account can open them. Nothing here is sent anywhere, and nothing is cleared by itself.
const fs = require('fs'), path = require('path');

const p2 = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;   // the day here, not in UTC

// Moves a finished capture into its day's folder, never over another one. Returns where it is now: if it can't be
// moved (a full disk, say) that's where it was, so the capture itself still goes ahead.
function keep(root, file, name, d = new Date()) {
  try {
    const dir = path.join(root, day(d));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const ext = path.extname(name), base = path.basename(name, ext);
    let to = path.join(dir, name);
    for (let n = 2; fs.existsSync(to); n++) to = path.join(dir, `${base}-${n}${ext}`);
    try { fs.renameSync(file, to); } catch (e) {
      if (e.code !== 'EXDEV') throw e;   // on another disk: copy it over instead
      fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL); fs.unlinkSync(file);
    }
    fs.chmodSync(to, 0o600);
    return to;
  } catch (e) { console.error('Keeping a capture:', e.message); return file; }
}

module.exports = { keep };
