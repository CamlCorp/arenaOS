// Copies the website into the camel.com repo, where it's served as c-a-m-e-l.org/arena-os:
//   node website/to-camel.js <path to camel.com>
// Then commit and push camel.com. Run it again after changing the site; it replaces the last copy.
const fs = require('fs'), path = require('path');
const repo = process.argv[2], URL_ = '/arena-os/';
if (!repo || !fs.existsSync(path.join(repo, 'astro.config.mjs'))) { console.error('Usage: node website/to-camel.js <path to camel.com>'); process.exit(1); }
const out = path.join(repo, 'public/arena-os');

// Counts visits and downloads with camel.com's own Vercel Web Analytics (no cookies), only on the published copy.
// Custom events need a paid plan, so pressing a download button counts as a view of /arena-os/download, a page that
// doesn't exist. The panel is a frame, with a button of its own.
const ANALYTICS = `<script>
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  {
    const got = (e) => { if (e.target.closest?.('a[href$=".dmg"]')) va('pageview', { path: '${URL_}download' }); };
    const panel = document.getElementById('panel'), inside = () => panel.contentDocument?.addEventListener('click', got);
    document.addEventListener('click', got); panel.addEventListener('load', inside); inside();
  }
</script>
<script defer src="/_vercel/insights/script.js"></script>
`;

let page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const swap = (a, b) => { if (page.split(a).length !== 2) throw new Error('expected once in index.html: ' + a); page = page.replace(a, () => b); };
// it's also served without the last slash, so its files are looked up from here
swap('<meta charset="utf-8">', `<meta charset="utf-8">\n<base href="${URL_}">\n<link rel="canonical" href="https://www.c-a-m-e-l.org${URL_.slice(0, -1)}">`);
// the builds in app/dist aren't there
const local = page.match(/<script>\n  \/\/ on this Mac, the downloads are the latest build here[\s\S]*?<\/script>\n/);
if (!local) throw new Error('the local downloads script has changed'); swap(local[0], ANALYTICS);

const skip = new Set(['.DS_Store', 'readme', 'make-panel.js', 'preview.js', 'to-camel.js']);   // not part of the site
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(__dirname, out, { recursive: true, filter: (f) => !skip.has(path.basename(f)) });
fs.writeFileSync(path.join(out, 'index.html'), page);
console.log('Copied to ' + out);
