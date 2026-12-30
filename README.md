# arenaOS

A menu bar app for Mac that captures anything on screen straight into your Are.na channels, plus its marketing site.

**Site:** https://c-a-m-e-l.org/arena-os

<a href="https://c-a-m-e-l.org/arena-os"><picture><source media="(prefers-color-scheme: dark)" srcset="website/readme/dark.png"><img src="website/readme/light.png" alt="The arenaOS site, as a Mac desktop: files, a screenshot and a recording around a box that says Drag into Are.na, with Finder and arenaOS in the Dock"></picture></a>

## Download

[Apple Silicon](https://github.com/CamlCorp/arenaOS/releases/latest/download/arenaOS-arm64.dmg) · [Intel](https://github.com/CamlCorp/arenaOS/releases/latest/download/arenaOS-x64.dmg) · [all releases](https://github.com/CamlCorp/arenaOS/releases)

Easiest is to paste this into Terminal. It downloads the app, puts it in Applications and opens it:

```sh
curl -fsSL https://raw.githubusercontent.com/CamlCorp/arenaOS/main/install.sh | sh
```

If you download it in a browser instead, open the disk image and drag arenaOS into Applications. It's signed and notarized by Apple, so it opens like any other app.

## Shortcuts

Hold ⌘⇧ and press a number, from any app: 6 captures a region, 7 records the screen as a GIF, 8 captures a window, 9 chooses files. Esc gets you out of anything.

## Privacy

The app counts how it's used, anonymously, through [Aptabase](https://aptabase.com):

- it was opened, once a day
- the tour was finished, skipped or left for a tool, and at which step
- a sign-in started, worked or failed, and the kind of failure (cancelled, timed out, offline…)
- a capture started or finished, with which tool, and whether from a shortcut, the menu or a button
- something was connected: its type (screenshot, recording, file…), how it was added (shortcut, drag, paste…), how many, and whether the channel was new
- connecting failed, and the kind of failure

Each count carries the app and macOS versions and a random session number. Never what you connected, your channels or your Are.na account. To switch it off, open the ⋯ menu and untick **Share Anonymous Usage**.

Every screenshot and recording you take is also kept on your Mac, in a folder for each day, in `~/Library/Application Support/arenaOS`. They stay there until you delete them, even if you delete the app.

## Run it

```sh
cd app
npm install
npm start          # the Electron app
npm run demo       # its first run, with a stand-in for Are.na (nothing is sent)
npm run finder     # build the Finder extension
npm run dist       # build the downloads into app/dist/
```

## Layout

- `app/`: the Electron app. `main.js`, `api.js`, `*-preload.js`, `panel.html` and the other `*.html`; run every `npm` command here
  - `finder/`: Finder Sync extension and quick action
  - `installer/`: the window the download opens
- `website/`: the website. `website/index.html` is the page (live at https://c-a-m-e-l.org/arena-os); `website/app/` holds the app screens it plays, copied in by `npm run site`
  - `website/to-camel.js` copies it into the camel.com repo, which serves it at c-a-m-e-l.org/arena-os
- `index.html` sends people to the website; `install.sh` stays at the top because the install command points at it

Earlier pages, design studies and the scripts that recorded the demo videos are kept outside this folder, in `../arenaOS-archive/`, under the paths they had before (`site/` is now `website/`).
