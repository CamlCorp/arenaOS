# mac.are.na

A menu bar app for Mac that captures anything on screen straight into your Are.na channels, plus its marketing site.

**Site:** https://camlcorp.github.io/mac.are.na/

<a href="https://camlcorp.github.io/mac.are.na/site/drop/"><picture><source media="(prefers-color-scheme: dark)" srcset="site/drop/readme/dark.png"><img src="site/drop/readme/light.png" alt="The mac.are.na site: files, a screenshot and a recording around a box that says Drag anything in"></picture></a>

## Download

[Apple Silicon](https://github.com/CamlCorp/mac.are.na/releases/latest/download/mac.are.na-arm64.dmg) · [Intel](https://github.com/CamlCorp/mac.are.na/releases/latest/download/mac.are.na-x64.dmg) · [all releases](https://github.com/CamlCorp/mac.are.na/releases)

Easiest is to paste this into Terminal. It downloads the app, puts it in Applications and opens it:

```sh
curl -fsSL https://raw.githubusercontent.com/CamlCorp/mac.are.na/main/install.sh | sh
```

If you download it in a browser instead, open the disk image and drag mac.are.na into Applications. It isn't notarized yet, so macOS blocks it the first time: try to open it, then go to System Settings › Privacy & Security and click **Open Anyway**.

## Shortcuts

Hold ⇧⌘ and press a letter: A captures a region, R records the screen as a GIF, E captures a window.

## Run it

```sh
npm install
npm start          # the Electron app
npm run demo       # its first run, with a stand-in for Are.na (nothing is sent)
npm run finder     # build the Finder extension
npm run dist       # build the downloads into dist/
```

## Layout

- `main.js`, `api.js`, `*-preload.js`, `panel.html` and the other `*.html`: the Electron app
- `finder/`: Finder Sync extension and quick action
- `site/`: the website. `site/drop/` is the home page (the root `index.html` sends people there); the earlier one is `site/index.html`; `site/app/` holds the app screens the site plays
- `design/`: lab page and scripts that record the site's demo videos
