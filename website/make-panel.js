// Copies the app's real screens into website/app/ so the website shows the actual interface:
//   panel.html  (the menu bar panel, there called index.html) + demo-arena.js  stands in for preload.js
//   region.html (pick the area to record) + demo-region.js stands in for region-preload.js
//   recbar.html (the Stop bar)            + demo-region.js, and the ✱✱ mark main.js fills in
// Run again after changing any of them:  npm run site
const fs = require('fs');
const path = require('path');
const logo = require('../app/logo.js');

function copy(file, find, inject, more = (s) => s, to = file) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', file), 'utf8');
  const out = more(src.replace(find, (m) => m + '\n' + inject))
    .replace('</style>', '</style>\n<script src="../theme.js"></script>');   // the site's light / dark
  if (!out.includes(inject)) throw new Error(`${file} changed shape: ${find} not found`);
  fs.writeFileSync(path.join(__dirname, 'app', to), out);
  console.log(`website/app/${to} updated from ${file}`);
}

// the stand-in has to exist before each screen's own script runs
copy('panel.html', '<title>Connect</title>', '<script src="demo-arena.js"></script>',
  (s) => s.replace('<html>', '<html class="site-demo">'), 'index.html');   // the website frame is a fixed panel
copy('region.html', '<title>Record area</title>', '<script src="demo-region.js?v=3"></script>');
copy('recbar.html', '<title>Recording</title>', '<script src="demo-region.js?v=3"></script>',
  (s) => s.replace('<span id="mark"></span>', `<span id="mark">${logo.svg(11)}</span>`));

// Browsers hold on to these screens, so a page would keep showing the old one after a change. Each is asked for
// with a stamp of what's in it (index.html?v=1a2b3c4d): when it changes, so does its address.
const crypto = require('crypto');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
const stamps = {};
for (const f of ['index', 'region', 'recbar']) {
  const html = read(`app/${f}.html`).replace(/src="(demo-\w+\.js)(\?v=\w+)?"/, (_, js) => `src="${js}?v=${hash(read(`app/${js}`))}"`);
  fs.writeFileSync(path.join(__dirname, 'app', `${f}.html`), html);
  stamps[f] = hash(html);
}
for (const page of ['index.html']) {
  const was = read(page);
  const now = was.split('\n').map((l) => (l.includes('const watched') ? l   // the live reload looks at the files themselves
    : l.replace(/(["'])((?:\.\.\/)?app\/(index|region|recbar)\.html)(?:\?v=\w+)?\1/g, (_, q, url, f) => `${q}${url}?v=${stamps[f]}${q}`))).join('\n');
  if (now !== was) { fs.writeFileSync(path.join(__dirname, page), now); console.log(`website/${page} asks for the new screens`); }
}
