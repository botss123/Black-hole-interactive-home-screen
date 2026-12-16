# Setting up ReviseLab Desktop on the laptop

This file is written for a **Claude Code session running on the laptop itself** (the Claude
desktop app, Claude Code, opened in the user's `Black Hole` folder). The app was built and
unit-tested on Linux; nothing Windows-specific has run on Windows yet. Your job: install it,
verify each Windows behaviour, fix what breaks, and leave it running and starting with
Windows. Ask the user before anything that changes their system beyond this folder and the
app's own settings (installing git/Node counts: ask once for both).

Laptop: ASUS Zenbook 14 UM3406GA, Windows 11, integrated AMD Radeon graphics. The user's
Desktop is synced by OneDrive. Keep the project folder out of OneDrive.

Read first: `docs/superpowers/specs/2026-12-16-reviselab-desktop-design.md` (what it must do)
and `docs/superpowers/plans/2026-12-16-reviselab-desktop.md` (how it is built; Task C2 is
this checklist in short).

## 1. Get the code

1. Check for `git` and `node` (Node 22 or newer). If missing, with the user's OK:
   `winget install --id Git.Git -e` and `winget install --id OpenJS.NodeJS.LTS -e`, then open
   a new terminal.
2. Clone into the current folder:
   `git clone https://github.com/botss123/Black-hole-interactive-home-screen.git app`
3. `cd app`, then `npm ci` (on Windows this pulls koffi's Windows binary automatically),
   then `npm test` (expect every test to pass).

## 2. First run (development mode)

`npm start` runs it straight from the source. Watch the log at
`%APPDATA%\ReviseLab Desktop\logs\main.log`. It records a Win32 self-test at start-up and
every mode change. For more detail, set `REVISELAB_TRACE_WIN32=1` before `npm start`.

Ask the user to hide the normal desktop icons (right-click desktop, View, untick "Show
desktop icons"), or use the tray icon's "Hide Windows desktop icons".

## 3. Check each behaviour

Record what you see for each; fix and re-test anything that fails. Areas the builder flagged
as most likely to need fixing are marked (!).

- [ ] Icons (!): `src/main/items/icon-helper.ps1` writes 256 px PNGs for all 25 desktop
      items, including the Steam `.url` games. Check transparency looks right.
- [ ] Behind the icons (!): the log says which layout attached (`classic`, `24H2` or
      `fallback`). The scene sits under desktop icons and every window. If attaching to the
      24H2 WorkerW fails, try `REVISELAB_24H2_PARENT=progman`.
- [ ] Mouse (!): hovering a star shows its name and icon; drag spins; wheel zooms. Check at
      the laptop's display scaling (Settings, Display, Scale) that the hovered star is the one
      under the cursor, and that the wheel direction feels right.
- [ ] Launching: clicking Discord and ELDEN RING opens them; `steamapps` (OneDrive sync
      error) flickers red and nothing crashes.
- [ ] Normal desktop still works: right-click on empty desktop, Win+D, dragging a file onto
      the desktop, the taskbar.
- [ ] Pausing (!): mode goes `paused` with a maximised window or a full-screen game, `idle`
      with a normal window in front, `full` on the bare desktop. Game Bar, Razer and AMD
      overlays must not make it pause on the bare desktop.
- [ ] Explorer restart: in Task Manager restart "Windows Explorer"; the scene re-attaches
      within a few seconds.
- [ ] Lock and unlock (Win+L): the arrival animation plays and stars are clickable straight
      away.
- [ ] Wallpaper frame (!): after the intro settles, Windows' own wallpaper is set to a still
      of the scene. Check the live scene is still visible right after that happens.
- [ ] Smoothness: log frame times for 60 s on the bare desktop and report the median and 99th
      percentile against the panel's refresh rate. Then run a game for a minute and confirm
      the app is `paused` and the game's frame rate is unaffected.
- [ ] Search: Ctrl+Alt+Space opens "Jump to anything"; typing "eld" finds ELDEN RING; Enter
      opens it.

## 4. Install for everyday use

1. `npm run dist:win` builds `dist\ReviseLab Desktop-<version>-win.zip`.
2. Unzip to `%LOCALAPPDATA%\ReviseLabDesktop` and run `ReviseLab Desktop.exe` from there
   (close the `npm start` copy first).
3. In the tray menu make sure "Start with Windows" is ticked.
4. Ask the user to restart the laptop and sign in: the scene must be there on unlock.

## 5. Save fixes

Commit fixes with clear messages and push to `main` of
`botss123/Black-hole-interactive-home-screen`. Never commit `dist/`, `node_modules/` or
anything from `%APPDATA%`.
