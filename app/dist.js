// Builds the downloads: dist/arenaOS-<version>.dmg (Apple Silicon) and dist/arenaOS-<version>-x64.dmg (Intel). Run: npm run dist [arm64|x64]
// Starts from a clean Electron (cached after the first time), drops what the app never uses, adds only the
// files it runs, signs it with the Developer ID certificate in this Mac's keychain and has Apple notarize it, so it
// opens without a warning. The notarization login is kept in the keychain too, saved once with:
//   xcrun notarytool store-credentials arenaos --team-id <team> --apple-id <email>
// On a Mac without the certificate it signs ad hoc: fine for trying out, but macOS blocks that copy once downloaded.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const run = promisify(execFile);

const NAME = 'arenaOS';
const { version, main } = require('./package.json');
const changes = require('./changes.json');   // what each version changed, newest first: the panel's What's new
const OUT = path.join(__dirname, 'dist');
const FILES = [main, 'api.js', 'auth-page.js', 'logo.js', 'stats.js', 'captures.js', 'updates.js',
  'preload.js', 'notch-preload.js', 'peek-preload.js', 'region-preload.js', 'access-preload.js',
  'panel.html', 'hotspot.html', 'notch.html', 'peek.html', 'recbar.html', 'region.html', 'access.html',
  'assets/icon.png', 'assets/signin-demo.mp4'];
const PLIST = {
  CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleExecutable: NAME, CFBundleIdentifier: 'na.are.mac',
  CFBundleShortVersionString: version, CFBundleVersion: version, CFBundleIconFile: 'icon.icns',
  LSUIElement: true,   // no Dock icon, not even while it opens; Show in Dock adds one (main.js)
  NSAppleEventsUsageDescription: 'Used to get the page open in your browser and the files selected in Finder.',
  CFBundleURLTypes: [{ CFBundleURLName: NAME, CFBundleURLSchemes: ['arenaos'] }],
};
// asked for by stock Electron; this app uses none of them
const UNUSED = ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'ElectronAsarIntegrity'];

const PROFILE = 'arenaos';
const ENTITLEMENTS = path.join(__dirname, 'entitlements.plist');   // what the hardened runtime must allow: JavaScript's JIT, and asking Finder and browsers

async function certificate() {
  const { stdout } = await run('security', ['find-identity', '-v', '-p', 'codesigning']);
  return stdout.match(/([0-9A-F]{40}) "Developer ID Application:/)?.[1];
}

// signs everything inside the app before what holds it, as Apple asks (--deep would miss some of it)
async function sign(app, id) {
  if (!id) return run('codesign', ['--force', '--deep', '--sign', '-', app]);
  const code = (f, extra = []) => run('codesign', ['--force', '--options', 'runtime', '--timestamp', '--sign', id, ...extra, f]);
  const dir = path.join(app, 'Contents', 'Frameworks');
  const all = fs.readdirSync(dir).map((f) => path.join(dir, f));
  for (const fw of all.filter((f) => f.endsWith('.framework'))) {
    const { stdout } = await run('find', [path.join(fw, 'Versions', 'A'), '-type', 'f', '(', '-name', '*.dylib', '-o', '-perm', '+111', ')']);
    const own = path.join(fw, 'Versions', 'A', path.basename(fw, '.framework'));   // signed with the framework itself
    for (const f of stdout.split('\n')) if (f && f !== own && (await run('file', ['-b', f])).stdout.includes('Mach-O')) await code(f);
    await code(fw);
  }
  for (const helper of all.filter((f) => f.endsWith('.app'))) await code(helper, ['--entitlements', ENTITLEMENTS]);
  await code(app, ['--entitlements', ENTITLEMENTS]);
}

// sends the disk image to Apple, waits for its answer, and attaches it so the app opens offline too
async function notarize(dmg, id) {
  await run('codesign', ['--force', '--timestamp', '--sign', id, dmg]);
  console.log(`${path.basename(dmg)}: waiting for Apple…`);
  const login = ['--keychain-profile', PROFILE];
  const sent = await run('xcrun', ['notarytool', 'submit', dmg, ...login, '--wait', '--output-format', 'json']);
  const { id: job, status } = JSON.parse(sent.stdout);
  if (status !== 'Accepted') {
    const log = await run('xcrun', ['notarytool', 'log', job, ...login]).catch((e) => e);
    throw new Error(`Apple didn't accept ${path.basename(dmg)} (${status}):\n${log.stdout || log.message}`);
  }
  await run('xcrun', ['stapler', 'staple', dmg]);
}

// What copies already out there update themselves from (updates.js): the app as a zip, and a small file that says
// which version it is. Both go in the GitHub release with the disk images.
async function feed(app, arch) {
  const zip = `${NAME}-${version}-${arch}.zip`;
  fs.rmSync(path.join(OUT, zip), { force: true });
  await run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, path.join(OUT, zip)]);
  const updateTo = { version, name: version, notes: changes[0].text, pub_date: new Date().toISOString(),
    url: `https://github.com/CamlCorp/arenaOS/releases/download/v${version}/${zip}` };
  fs.writeFileSync(path.join(OUT, `updates-${arch}.json`), JSON.stringify({ currentRelease: version, releases: [{ version, updateTo }], changes }, null, 2));
}

async function build(arch, id) {
  const { downloadArtifact } = await import('@electron/get');
  const zip = await downloadArtifact({ version: require('electron/package.json').version, artifactName: 'electron',
    platform: 'darwin', arch, checksums: require('electron/checksums.json') });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arenaos-'));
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
    await sign(app, id);
    await run('codesign', ['--verify', '--deep', '--strict', app]);
    fs.symlinkSync('/Applications', path.join(image, 'Applications'));
    // the window it opens: background, size and icon places (installer/)
    fs.mkdirSync(path.join(image, '.background'));
    fs.copyFileSync(path.join(__dirname, 'installer', 'background.tiff'), path.join(image, '.background', 'background.tiff'));
    fs.copyFileSync(path.join(__dirname, 'installer', 'DS_Store'), path.join(image, '.DS_Store'));
    fs.mkdirSync(OUT, { recursive: true });
    const dmg = path.join(OUT, `${NAME}-${version}${arch === 'arm64' ? '' : `-${arch}`}.dmg`);
    await run('hdiutil', ['create', '-ov', '-srcfolder', image, '-volname', NAME, '-fs', 'HFS+', '-format', 'ULMO', dmg]);
    if (id) { await notarize(dmg, id); await run('xcrun', ['stapler', 'staple', app]); }
    await feed(app, arch);
    console.log(`${path.relative(__dirname, dmg)}  ${(fs.statSync(dmg).size / 1e6).toFixed(0)} MB`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

if (changes[0].version !== version) { console.error(`changes.json starts at ${changes[0].version}, but this is ${version}: say what changed first.`); process.exit(1); }
const arches = process.argv.slice(2);
certificate().then((id) => {
  if (!id) console.warn('No Developer ID certificate here: signing ad hoc. Not for publishing.');
  return Promise.all((arches.length ? arches : ['arm64', 'x64']).map((arch) => build(arch, id)));
}).catch((e) => { console.error(e); process.exit(1); });
