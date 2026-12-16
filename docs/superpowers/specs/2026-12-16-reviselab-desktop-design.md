# ReviseLab Desktop: interactive black-hole homescreen for Windows 11

## Intent

The user wants their Windows 11 laptop desktop to feel like the homescreen of their own site,
ReviseLab (https://reviselab.floot.app/): a golden-ringed black hole in the centre of dark
space, with stars orbiting it. On the laptop, each star is one of their apps or files, and
clicking a star opens it with a dramatic animation. It must look cinematic and sharp at 4K,
and it must never stutter or slow down their games (it is a gaming laptop: Steam, Elden Ring,
Razer Cortex, etc.).

## What the ReviseLab homescreen looks like (reference)

Captured from the live site, 2026-12-16:

- Background: near-black with a faint green tint (around `#0b0e0c`), sparse tiny dust stars,
  a soft vignette.
- Centre: a black hole drawn as a dark core with a tilted thin gold accretion ring
  (gold `~#d4a056`, bright edge `~#f3d79c`), a soft glow, and a cloud of small particles.
- 14 bright white stars (one per subject) orbit it, each with a 4-point cross flare
  (long thin horizontal and vertical spikes); a few have a faint blue/violet tint.
- Faint thin orbit arcs at a larger radius.
- Intro: everything starts packed in a tight cluster at the centre, then spreads out to the
  orbits over about 2 seconds.
- Interaction: drag to spin, click a star to open it. Top-left "YOUR LEARNING SPACE /
  Where to today?" heading with counts; "Jump to anything" search top-right.

Screenshots: see `docs/reference/reviselab-home-*.png`; the user's desktop: `docs/reference/user-desktop.png`.

## Goals

1. Recreate that look as a live, animated desktop, at a cinematic angle (camera low and
   slightly tilted so the gold ring reads as a near edge-on disc with its light arching over
   the top of the core, like a film shot), rendered sharp at the screen's native resolution
   up to 4K.
2. Every item on the user's Windows desktop is a main star (25 today, see list below).
   Every other installed app is a smaller star further out.
3. Clicking a star opens that app/file/folder, with a striking animation.
4. Smooth: holds the monitor's refresh rate on the user's laptop; never takes GPU time from a
   game or full-screen app.
5. Stays correct by itself: adding/removing a desktop item or installing an app updates the
   stars without a restart.

6. It is there the moment the user unlocks the laptop. It starts with Windows; on every
   unlock (and wake from sleep) it plays a short arrival animation and is fully interactive
   straight away. Windows' own static wallpaper is set to a still frame of the same scene,
   so the few seconds before the app starts after a fresh boot look the same and nothing
   flashes.

## The user's laptop

ASUS Zenbook 14 UM3406GA: AMD Ryzen AI 300-series chip with integrated Radeon graphics only
(no separate gaming GPU). So:

- Games and the scene share one GPU, which makes the idle and pause rules below essential.
- The screen is not 4K. "4K sharp" means: rendered at the panel's native resolution and
  scaling (read at start-up), never upscaled or blurry. The 4K screenshot tests still apply
  so it stays sharp if an external 4K monitor is ever used.
- Frame budget is the panel's refresh rate (read at start-up). Effects must be sized for an
  integrated GPU: lensing and bloom at reduced internal resolution from the start.
- Battery matters on a thin laptop: battery saver cap on by default when unplugged.

## How the builder works on the laptop

The user is connecting the laptop to the build session through Remote Control (Claude
desktop app). The builder installs, runs and tests on the laptop directly, including
start-up, unlock, launching apps and pausing for games. The user does not set anything up
by hand except hiding the Windows desktop icons, which the app can also do from the tray.

## Non-goals (v1)

- More than one monitor (primary monitor only).
- macOS or Linux.
- A settings window; options live in a tray menu.
- Replacing the taskbar or Start menu.

## Anti-goals (failure even if it "works")

- Any visible frame drops in normal use, or any FPS loss in games.
- Breaking normal desktop use: right-click on the desktop, dragging files onto the desktop,
  Win+D, and the taskbar must all still work.
- A click opening the wrong thing, or a click on empty space opening anything.
- Blurry stars/icons/labels at 4K.

## The user's desktop today (priority stars)

From the user's screenshot. Desktop is OneDrive-synced (green ticks), so the real path is
whatever Windows reports as the Desktop known folder.

Recycle Bin, Steam, Razer Virtual Ring Light, LuaTools, steamapps (folder; shows a OneDrive
sync error), Zenless Zone Zero, Streamer Companion, ERModsM..., Brave, Razer Axon,
Marvel's Spider-M..., MasteryDesk, Discord, ELDEN RING, Crab Game, steam, Sekiro Shadows D...,
Fall Guys, Lies of P, ELDEN VINS, Razer Cortex, Zen, Cheat Engine, God of War,
ReviseLab-... (file).

Blank-page icons are most likely Steam `.url` shortcuts whose icon is not cached; we must
still show a proper icon for them where Windows can provide one.

## Approaches considered

- **A. Standalone Electron app placed behind the desktop icons (chosen by the user).**
  One install; renders with WebGL; reads Desktop and Start-menu items with their real icons;
  launches anything. Cost: about 150 MB on disk.
- B. Lively Wallpaper showing a web page, plus a separate helper that launches apps. Smaller,
  but two programs must both run; clicks silently do nothing if the helper is not running.
- C. Same as A on Tauri / WebView2. About 10 MB, but much harder to build and test from the
  Linux build machine, so slower to get right.

The user picked A.

## How it works (decided)

### Platform and delivery

- Electron (current stable), three.js for rendering, custom GLSL shaders, post-processing
  bloom. No other runtime for the user to install.
- Built on Linux into a Windows x64 build (portable zip; an installer is optional).
- Starts at login (on by default, toggle in tray).

### Living behind the desktop icons

- The window is attached to the desktop's wallpaper layer (the `WorkerW` / `Progman` trick
  used by Lively Wallpaper), so it sits under any desktop icons and under all normal windows.
  Must handle both the classic layout and the Windows 11 24H2 layout (where the `WorkerW`
  sits inside `Progman`). Fallback if attaching fails: a borderless full-screen window kept at
  the bottom of the window stack.
- Because a window behind the icons does not receive mouse input, a global low-level mouse
  hook observes (never swallows) mouse move/down/up/wheel. Events are forwarded to the scene
  only when the cursor is over the bare desktop (the window under the cursor is the desktop's
  icon view or our own window). Everything else is ignored.
- The user hides the normal Windows desktop icons (right-click desktop, View, Show desktop
  icons), since the stars replace them. The tray menu offers to toggle this.

### Which items, and how they are prioritised

- Ring 1 and 2 (main stars, large, bright, labelled): everything in the user's Desktop folder
  plus the Public Desktop, plus Recycle Bin. About 14 per ring.
- Outer ring(s) (small, dim stars; label on hover): every other app from the Start menu,
  including Microsoft Store apps (`Get-StartApps`), minus duplicates of desktop items and
  noise (uninstallers, help, readme, documentation links).
- Watch the Desktop folders and refresh the Start-menu list periodically; new stars fly in,
  removed ones fade out.

### Icons

- Real Windows icons at 256 px (via the shell image factory, run from a small helper), cached
  on disk, refreshed when an item changes. Fallback to a type icon if Windows has none.

### Opening things

- `.lnk`, `.url`, files and folders: opened through the Windows shell, same as double-clicking.
- Store apps: through `shell:AppsFolder\<AppID>`.
- Recycle Bin: `shell:RecycleBinFolder`.
- The open command fires early in the animation (about 300 ms after the click) so the app is
  not delayed by the effect.

### The scene

- Camera: elevation about 15 to 20 degrees above the disc, slight roll, very slow drift so it
  feels like a film shot; drag rotates the star system; scroll zooms a little.
- Black hole: dark core, gold accretion disc with Doppler brightening on one side, a thin
  bright photon ring, and gravitational lensing done as a screen-space distortion so the far
  side of the disc arches over the top and stars bend near the edge.
- Stars: 4-point cross flares like the site, soft halo, some tinted blue/violet. Hover: the
  star brightens, its flare grows, the app icon and name appear beside it.
- Star layout (builder's call, matches the settled reference): only the gold disc is seen at the
  low angle. The stars sit on their own near face-on shells (tilted about 10 to 15 degrees, not
  in the disc plane), so they spread over a round area around the core like the site, never
  pass in front of the core, and their labels and click targets don't pile up. Click detection
  uses the star's final on-screen position after lensing.
- Dust, faint orbit arcs, distant star field with slight parallax, soft bloom, film grain.
- Intro on start-up: the site's collapse-then-spread animation.
- Click: the star is pulled along a curving path into the disc, the photon ring flashes, a
  ripple passes through the starfield, then the scene settles.
- Top-left heading in the site's style: "YOUR DESKTOP / Where to today?" with counts
  (toggle in tray).
- Search: a global hotkey opens a small "Jump to anything" bar; typing filters and flies the
  camera to the matching star; Enter opens it.

### Performance

- Render at native resolution; bloom and lensing at reduced internal resolution; dynamic
  resolution scaling if frame time rises.
- Pause rendering completely (0 GPU) when: a full-screen app or game is running, any window
  is maximised on the primary monitor, the desktop is fully covered, or the screen is locked.
  Resume instantly when uncovered.
- Frame cap at the monitor's refresh rate; optional 30 fps cap on battery (tray toggle).
- Builder's call: full speed only while the desktop is focused or the cursor is over the
  desktop. While any other app is in front (including a windowed game that isn't maximised),
  the scene drops to a slow idle (about 15 fps, lensing and bloom off), so a game running in
  a window never competes with it.
- Builder's call: the global mouse hook is installed only while the cursor is over the
  desktop, and removed otherwise, so it adds no input lag to games.
- If the hardware can't hold both: stars, icons and labels always stay at native sharpness;
  only the effects (bloom, lensing, dust) drop resolution.

### Clicks when Windows icons are showing, and right-click (builder's call)

- Star clicks work only while Windows' own desktop icons are hidden. With them showing, the
  scene still animates but stars don't open anything, so a click can never open two things.
- Right-click on a star does nothing in v1. (A star menu with Open file location, Rename,
  Delete and Properties needs a native hook that can block the desktop's own menu, which can
  stall input if it misbehaves; deferred to a later version.) Right-click on empty space shows
  the normal Windows desktop menu.

### Tray menu

Pause/resume, Refresh items, Show heading, Hide Windows desktop icons, Start with Windows,
Battery saver, Quit.

## Testing

- Visuals, layout, animation and frame time: tested in Chromium on the Linux build machine
  with a fake item list (screenshots at 4K, frame-time logging).
- Item discovery, icons, launching, wallpaper layer, mouse forwarding, pause-when-covered:
  can only be tested on Windows. Code for these is unit-tested with mocks where possible;
  real testing happens on the user's laptop (download, or via Remote Control).

## Left to the builder

- Exact shader maths, colours within the reference palette, timings, star sizes.
- Choice of native-access libraries (FFI and global mouse hook) as long as they ship
  prebuilt Windows binaries (no compiler needed on the user's machine).
- File layout and module boundaries.
