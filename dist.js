// Builds the downloads: dist/mac.are.na-arm64.dmg and dist/mac.are.na-x64.dmg. Run: npm run dist [arm64|x64]
// Starts from a clean Electron (cached after the first time), drops what the app never uses, adds only the
// files it runs, and signs it ad hoc. It isn't notarized (that needs an Apple Developer ID); see install.sh.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const run = promisify(execFile);

const NAME = 'mac.are.na';
const { version, main } = require('./package.json');
const OUT = path.join(__dirname, 'dist');
const FILES = [main, 'api.js', 'auth-page.js', 'logo.js',
  'preload.js', 'notch-preload.js', 'peek-preload.js', 'region-preload.js',
  'index.html', 'hotspot.html', 'notch.html', 'peek.html', 'recbar.html', 'region.html',
  'assets/icon.png', 'assets/signin-demo.mp4'];
const PLIST = {
  CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleExecutable: NAME, CFBundleIdentifier: 'na.are.mac',
  CFBundleShortVersionString: version, CFBundleVersion: version, CFBundleIconFile: 'icon.icns',
  NSAppleEventsUsageDescription: 'Used to get the page open in your browser and the files selected in Finder.',
  CFBundleURLTypes: [{ CFBundleURLName: NAME, CFBundleURLSchemes: ['mac-are-na'] }],
};
// asked for by stock Electron; this app uses none of them
const UNUSED = ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'ElectronAsarIntegrity'];

async function build(arch) {
  const { downloadArtifact } = await import('@electron/get');
  const zip = await downloadArtifact({ version: require('electron/package.json').version, artifactName: 'electron',
    platform: 'darwin', arch, checksums: require('electron/checksums.json') });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-are-na-'));
  try {
    const x = path.join(tmp, 'x'), image = path.join(tmp, 'image'), app = path.join(image, `${NAME}.app`), C = path.join(app, 'Contents');
    await run('ditto', ['-xk', zip, x]);
    fs.mkdirSync(image);
    fs.renameSync(path.join(x, 'Electron.app'), app);
    fs.renameSync(path.join(C, 'MacOS', 'Electron'), path.join(C, 'MacOS', NAME));

    // unused: every language but English (the app's text is its own), and the software Vulkan renderer (Macs use Metal)
    const fw = path.join(C, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A');
    for (const dir of [path.join(C, 'Resources'), path.join(fw, 'Resources')])
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.lproj') && f !== 'en.lproj') fs.rmSync(path.join(dir, f), { recursive: true });
    for (const f of ['Libraries/libvk_swiftshader.dylib', 'Libraries/vk_swiftshader_icd.json']) fs.rmSync(path.join(fw, f), { force: true });
    for (const f of ['default_app.asar', 'electron.icns']) fs.rmSync(path.join(C, 'Resources', f), { force: true });

    const dest = path.join(C, 'Resources', 'app');
    for (const f of FILES) fs.cpSync(path.join(__dirname, f), path.join(dest, f));
    fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify({ name: NAME, version, main }));
    fs.copyFileSync(path.join(__dirname, 'assets', 'icon.icns'), path.join(C, 'Resources', 'icon.icns'));

    const plist = path.join(C, 'Info.plist');
    const info = JSON.parse((await run('plutil', ['-convert', 'json', '-o', '-', plist])).stdout);
    for (const k of UNUSED) delete info[k];
    fs.writeFileSync(plist, JSON.stringify({ ...info, ...PLIST }));
    await run('plutil', ['-convert', 'xml1', plist]);

    await run('xattr', ['-cr', app]);
    await run('codesign', ['--force', '--deep', '--sign', '-', app]);
    await run('codesign', ['--verify', '--deep', '--strict', app]);
    fs.symlinkSync('/Applications', path.join(image, 'Applications'));
    // the window it opens: background, size and icon places (installer/)
    fs.mkdirSync(path.join(image, '.background'));
    fs.copyFileSync(path.join(__dirname, 'installer', 'background.tiff'), path.join(image, '.background', 'background.tiff'));
    fs.copyFileSync(path.join(__dirname, 'installer', 'DS_Store'), path.join(image, '.DS_Store'));
    fs.mkdirSync(OUT, { recursive: true });
    const dmg = path.join(OUT, `${NAME}-${arch}.dmg`);
    await run('hdiutil', ['create', '-ov', '-srcfolder', image, '-volname', NAME, '-fs', 'HFS+', '-format', 'ULMO', dmg]);
    console.log(`${path.relative(__dirname, dmg)}  ${(fs.statSync(dmg).size / 1e6).toFixed(0)} MB`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const arches = process.argv.slice(2);
Promise.all((arches.length ? arches : ['arm64', 'x64']).map(build)).catch((e) => { console.error(e); process.exit(1); });
