# ReviseLab Desktop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows 11 Electron app that draws the ReviseLab black-hole scene behind the desktop icons, with every desktop item and installed app as a clickable star that opens it.

**Architecture:** Two independent tracks joined by one contract (Task 0). Track A is the scene: a plain web page (three.js) that is fully testable in Chromium on Linux and runs in a browser with a mock bridge. Track B is the Windows shell: the Electron main process (wallpaper layer, mouse forwarding, item discovery, icons, launching, pause/idle, tray, auto-start), unit-tested here with mocks and verified on the laptop. Track A never imports from `src/main/`, Track B never imports from `src/scene/`; both import `src/shared/`.

**Tech Stack:** Electron 45, three.js 0.187 (+ its `examples/jsm` post-processing), koffi 3.5 (Win32 FFI), uiohook-napi 1.5 (global mouse events), vitest 5, Playwright (pre-installed) for screenshots, electron-builder 26 (Windows zip).

**Spec:** `docs/superpowers/specs/2026-12-16-reviselab-desktop-design.md`

## Global Constraints

- Windows 11 x64, primary monitor only. Target laptop: ASUS Zenbook 14 UM3406GA (integrated AMD Radeon only).
- Plain JavaScript, ES modules in `src/scene` and `src/shared`; CommonJS in `src/main` (Electron main/preload). No TypeScript, no bundler: the scene loads three.js from `node_modules` via an import map.
- Palette from the spec: background `#0b0e0c`, gold `#d4a056`, gold highlight `#f3d79c`, stars white with some blue/violet tint.
- Stars, icons and labels always render at native device resolution; only bloom, lensing and dust may render at reduced internal resolution.
- Launch fires 300 ms after the click; the animation continues after.
- Modes: `full` (desktop focused or hovered), `idle` (another app in front: about 15 fps, lensing and bloom off), `paused` (full-screen app, maximised window, desktop covered, or locked: no frames at all).
- Star clicks only when Windows' own desktop icons are hidden.
- Right-click on a star does nothing in v1 (the spec's star menu is deferred: blocking a click needs a native hook, see Task B2). Right-click on empty desktop shows the normal Windows menu.
- Native modules must ship prebuilt `win32-x64` binaries; the packaged app must not need a compiler.
- Smoothness is only claimed from measurements on the laptop; software-rendered WebGL here is for correctness and screenshots.

## Review Focus

1. **Many or few desktop items** (0, 1, 26, 60): stars never overlap, labels never collide; main items beyond 28 spill into a third ring. Test in Task A1.
2. **A target that is gone or broken** (deleted shortcut, the OneDrive `steamapps` folder that shows a sync error): `launch` resolves `{ok:false}`, the star flickers red, nothing crashes. Tests in Task A3 and B2.
3. **Long or unusual names** (`Sekiro™ Shadows Die Twice`, `Marvel's Spider-Man Remastered`): labels truncate with an ellipsis at 22 characters, full name on hover. Test in Task A3.
4. **Display scaling and resolution change** (125 % / 150 %, plugging in a monitor): physical-pixel mouse positions convert to CSS pixels by the window's scale factor, and the renderer resizes. Tests in Task A2 and B2.
5. **Explorer restarting** (it recreates the wallpaper layer): the app detects its parent window is gone within 2 s and re-attaches. Test in Task B2.

---

## File Structure

```
package.json                     scripts, deps, electron-builder config
vitest.config.js
src/shared/contract.js           Item shape, validateItem(), event/mode names
src/scene/index.html             import map, canvas, label layer, heading
src/scene/boot.js                picks bridge (Electron or mock), starts Scene
src/scene/mock-bridge.js         browser bridge: real mouse, mock items, logs launches
src/scene/mock-items.js          the user's 26 desktop items + 60 sample apps
src/scene/scene.js               renderer, camera rig, render loop, modes, resize
src/scene/blackhole.js           core, accretion disc, photon ring
src/scene/effects.js             bloom + lensing passes, dust, background stars
src/scene/stars.js               star sprites (cross flares), hover state
src/scene/labels.js              DOM labels + icons positioned over stars
src/scene/layout.js              pure: items -> star positions
src/scene/picking.js             pure: screen point -> star id
src/scene/animate.js             pure timelines: intro, arrive, launch
src/scene/quality.js             pure: dynamic resolution controller
src/scene/search.js              pure filter + search panel UI
src/main/main.js                 app lifecycle, wiring
src/main/preload.js              exposes window.desktop (the bridge)
src/main/win32.js                koffi bindings (loaded only on win32)
src/main/wallpaper.js            attach window behind icons, re-attach, fallback
src/main/pointer.js              global mouse -> bridge events (desktop only)
src/main/visibility.js           pure decideMode() + poller
src/main/items/classify.js       pure: filter noise, dedupe, priority
src/main/items/discover.js       read Desktop, Public Desktop, Start apps
src/main/items/icons.js          256 px icon extraction + cache
src/main/items/icon-helper.ps1   shell image factory via Add-Type
src/main/launch.js               item -> shell action
src/main/tray.js                 tray menu
src/main/startup.js              start with Windows, static wallpaper frame
src/search/search.html           small search window (keyboard can reach it)
tests/**                         vitest files mirroring src/
```

---

### Task 0: Scaffold and contract (lead, before both tracks)

**Files:**
- Create: `package.json`, `vitest.config.js`, `src/shared/contract.js`, `src/scene/mock-items.js`
- Test: `tests/shared/contract.test.js`

**Interfaces:**
- Produces:
  - `Item = { id: string, label: string, kind: 'shortcut'|'url'|'file'|'folder'|'storeApp'|'recycleBin', source: 'desktop'|'publicDesktop'|'startMenu'|'system', priority: 'main'|'outer', launchTarget: string, iconUrl: string|null }`
  - `validateItem(x: unknown) -> {ok: true} | {ok: false, error: string}`
  - `MODES = ['full','idle','paused']`
  - Bridge (`window.desktop`), identical in Electron and in `mock-bridge.js`:
    - `onItems(cb: (items: Item[]) => void)`
    - `onPointer(cb: (e: {type:'move'|'down'|'up'|'wheel', x:number, y:number, button:0|1|2, deltaY:number}) => void)`: x/y in CSS pixels relative to the window
    - `onMode(cb: (mode: 'full'|'idle'|'paused') => void)`
    - `onArrive(cb: () => void)`: unlock and wake
    - `onIconsHidden(cb: (hidden: boolean) => void)`
    - `onFocusItem(cb: (id: string) => void)`: from search
    - `launch(id: string) -> Promise<{ok: boolean, error?: string}>`
    - `sceneReady()`: scene tells main its intro has settled (used for the static wallpaper frame)
  - `mockItems: Item[]`: 26 `main` items with the exact labels from the spec's list (plus Recycle Bin as `recycleBin`), 60 `outer` items with plausible app names; `iconUrl: null`.

- [ ] **Step 1:** `npm init`; dev deps `vitest@5 electron@45 electron-builder@26`; deps `three@0.187 koffi@3.5 @koromix/koffi-win32-x64@3.5 uiohook-napi@1.5`. Scripts: `test` = `vitest run`, `scene` = `npx http-server -p 5173 -c-1 .` (serves the repo root so the import map can reach `node_modules/three`), `start` = `electron src/main/main.js`.
- [ ] **Step 2: Write the failing test** `tests/shared/contract.test.js`: `validateItem(mockItems[0]).ok === true`; missing `launchTarget` gives `ok:false` with error containing `launchTarget`; `kind:'exe'` gives `ok:false`; every entry of `mockItems` validates; `mockItems.filter(i => i.priority==='main').length === 26`.
- [ ] **Step 3:** Run `npm test`; expect FAIL (module not found).
- [ ] **Step 4:** Implement `contract.js` and `mock-items.js`.
- [ ] **Step 5:** Run `npm test`; expect PASS.
- [ ] **Step 6: Commit** `Scaffold project and bridge contract`.

---

## Track A: Scene (one agent)

### Task A1: Layout and picking

**Files:** Create `src/scene/layout.js`, `src/scene/picking.js`; Test `tests/scene/layout.test.js`, `tests/scene/picking.test.js`

**Interfaces:**
- Consumes: `Item`.
- Produces:
  - `layoutStars(items: Item[], opts?: {seed?: number}) -> Array<{id, ring: number, radius: number, angle: number, height: number, size: number}>`: ring 1 and 2 hold `main` items, max 14 per ring, ring 3 takes overflow `main` items, rings 4+ hold `outer` items (max 40 per ring). Radii in world units: ring 1 = 3.2, ring 2 = 4.6, ring 3 = 5.9, outer rings start at 7.5 and step 1.1. Shell tilt 12°. `size` 1.0 for main, 0.45 for outer. Deterministic for the same items and seed; an item keeps its slot when another item is added.
  - `pickStar(point: {x,y}, projected: Array<{id, x, y, r}>, maxDist = 28) -> string|null`: nearest projected star within `max(r, maxDist)` CSS px; ties go to the larger `r`.

- [ ] **Step 1: Write failing tests:** for 0, 1, 26 and 60 `main` items, no two stars in the same ring are closer than 0.9 world units; 26 main fill rings 1-2 (14 + 12); 60 main use ring 3+; outer items never land in rings 1-3; adding one item leaves every existing item's `ring` and `angle` unchanged; `pickStar` returns null 40 px away from everything, returns the nearer of two stars, prefers the larger star on a tie.
- [ ] **Step 2:** Run `npx vitest run tests/scene`; expect FAIL.
- [ ] **Step 3:** Implement. Stable slots: sort items by `id` hash, then assign angle by slot index within the ring.
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5: Commit** `Scene layout and picking`.

### Task A2: The scene (black hole, effects, camera, modes, quality)

**Files:** Create `src/scene/index.html`, `boot.js`, `mock-bridge.js`, `scene.js`, `blackhole.js`, `effects.js`, `quality.js`; Test `tests/scene/quality.test.js`, `tests/scene/coords.test.js`, `tests/scene/screenshots.spec.mjs` (Playwright script, not vitest)

**Interfaces:**
- Consumes: bridge (Task 0), `layoutStars` (A1).
- Produces:
  - `class Scene { constructor(canvas: HTMLCanvasElement, labelLayer: HTMLElement); setItems(items: Item[]); setMode(m: 'full'|'idle'|'paused'); resize(); pointer(e); project() -> Array<{id,x,y,r}>; on(event: 'launch'|'ready', cb) }`
  - `createQualityController({targetMs: number}) -> { sample(frameMs: number) -> {effectsScale: number} }`: effects scale in [0.35, 1.0], starts at 0.6; drops 0.1 after 30 consecutive frames over `targetMs * 1.15`; rises 0.05 after 240 consecutive frames under `targetMs * 0.8`.
  - `toCss(physical: {x,y}, scaleFactor: number) -> {x,y}` in `scene.js` (exported).

- [ ] **Step 1: Write failing tests:** quality controller: starts 0.6; 30 slow frames gives 0.5; never below 0.35 or above 1.0; one fast frame in a slow run resets the count. `toCss({x:300,y:150}, 1.5)` gives `{x:200,y:100}`.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement `quality.js` and `toCss`. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Implement the scene to the spec's "The scene" section:
  - Camera 17° above the disc, roll -4°, drift ±1.5° over 40 s. Disc in the XZ plane; stars on their own shells (from layout).
  - Black hole: black core sphere; accretion disc as a ring mesh with a shader (gold gradient, noise streaks rotating, Doppler brightening on the left side); thin photon ring.
  - Lensing: full-screen pass bending UVs around the core's screen position (strength by 1/r²), drawing a mirrored, arched copy of the disc above the core.
  - Bloom (three's `UnrealBloomPass`), dust (~3 000 points), background stars (~2 500 points, slight parallax), film grain, vignette.
  - Render loop from `requestAnimationFrame`, stopped entirely in `paused`; in `idle` it is capped at 15 fps with lensing and bloom off.
  - `pixelRatio = devicePixelRatio`; effects render targets use `effectsScale`.
- [ ] **Step 6: Screenshot check:** `node tests/scene/screenshots.spec.mjs` serves the page, opens it at 1920×1200 DPR 1 and 3840×2160 DPR 1 with the mock bridge, waits 4 s, saves `docs/screenshots/scene-1920.png` and `scene-3840.png`, and fails if the console has any error or the centre pixel is not dark. Look at both images; compare with `docs/reference/reviselab-home-settled.png`.
- [ ] **Step 7: Commit** `Scene: black hole, effects, camera and modes`.

### Task A3: Stars, labels, interaction and animations

**Files:** Create `src/scene/stars.js`, `labels.js`, `animate.js`; Modify `scene.js`; Test `tests/scene/animate.test.js`, `tests/scene/labels.test.js`

**Interfaces:**
- Consumes: `Scene`, `pickStar`, bridge.
- Produces:
  - `truncateLabel(s: string, max = 22) -> string`
  - `introAt(t: number) -> {spread: number, flare: number}`: t in seconds; spread 0 at t=0, eases to 1 at t=2.2.
  - `arriveAt(t) -> {spread, glow}`: shorter, 1.2 s; spread starts at 0.85.
  - `launchAt(t) -> {phase: 'pull'|'flash'|'settle'|'done', pull: number, flash: number}`: pull 0-0.55 s, flash 0.55-0.8 s, settle 0.8-1.4 s; `fireAt = 0.3` exported as `LAUNCH_FIRE_AT`.

- [ ] **Step 1: Write failing tests:** `truncateLabel('Sekiro™ Shadows Die Twice')` is 22 characters, ends with `…`; short names unchanged; `introAt(0).spread === 0`, `introAt(2.2).spread === 1`, monotonic; `launchAt(0.6).phase === 'flash'`, `launchAt(2).phase === 'done'`; `LAUNCH_FIRE_AT === 0.3`.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement the pure functions. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Implement stars and interaction:
  - Stars as instanced sprites with a 4-spike cross flare shader; ~20 % tinted blue/violet; outer stars smaller and dimmer.
  - DOM labels (crisp text): main stars always show a small label; outer stars only on hover. Hover: star brightens, flare grows 1.6×, 48 px icon (or a type glyph if `iconUrl` is null) and full name appear.
  - Drag with left button spins the shells (inertia, friction 0.92/frame); wheel zooms ±12 %.
  - Click (down/up within 6 px and 350 ms) on a star while icons are hidden: start `launchAt`, call `bridge.launch(id)` at `LAUNCH_FIRE_AT`. On `{ok:false}` the star flashes red twice and returns to its place. Clicks when icons are shown, or on empty space, do nothing. Right-click does nothing.
  - Intro on first items; `onArrive` plays `arriveAt`; `sceneReady()` called once the intro finishes.
  - `onFocusItem(id)`: rotate shells so the star comes to the front-right, pulse it.
- [ ] **Step 6:** Mock bridge: `launch` resolves `{ok:false, error:'missing'}` for the `steamapps` item and `{ok:true}` otherwise. Re-run the screenshot script, adding a hover screenshot over the `ELDEN RING` star and a frame 0.6 s after clicking it. Look at all four.
- [ ] **Step 7: Commit** `Scene: stars, labels, interaction and animations`.

### Task A4: Search and heading

**Files:** Create `src/scene/search.js`, `src/search/search.html`; Modify `index.html`; Test `tests/scene/search.test.js`

**Interfaces:**
- Produces: `filterItems(items: Item[], query: string, limit = 8) -> Item[]`: case-insensitive; prefix matches of any word first, then substring, then subsequence; `main` before `outer` within each group; empty query gives `[]`.
- `src/search/search.html`: standalone page with the ReviseLab "Jump to anything" style. Uses `window.searchBridge = { items() -> Promise<Item[]>, focus(id), launch(id), close() }` (provided by Track B's preload). Arrow keys move the selection, Enter launches, Esc closes.

- [ ] **Step 1: Write failing tests:** `filterItems(mockItems,'eld')` starts with `ELDEN RING` then `ELDEN VINS`; `'sp'` includes `Marvel's Spider-M…`'s item; `'zzz'` gives `[]`; `''` gives `[]`; never more than `limit`.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Heading top-left, the site's style: small caps "YOUR DESKTOP", "Where to today?", then "`<n>` on your desktop · `<m>` apps". Hidden when `?heading=0` or when main sends `onHeading(false)`: add `onHeading(cb)` to the mock bridge only (Track B adds it to preload in B3).
- [ ] **Step 6: Commit** `Search and heading`.

---

## Track B: Windows shell (one agent)

All Win32 calls go through `src/main/win32.js`, which is only `require`d on `process.platform === 'win32'`. Every other module receives its Win32 functions as a parameter, so tests pass fakes.

### Task B1: Items: discover, classify, icons

**Files:** Create `src/main/items/classify.js`, `discover.js`, `icons.js`, `icon-helper.ps1`; Test `tests/main/classify.test.js`, `tests/main/discover.test.js`

**Interfaces:**
- Consumes: `Item`, `validateItem`.
- Produces:
  - `classify(raw: Array<{path?: string, appId?: string, name: string, source}>) -> Item[]`: drops names matching `/uninstall|readme|help|documentation|website|release notes|license/i`; dedupes Start-menu apps whose name or target matches a desktop item (case-insensitive, `.lnk`/`.url` stripped); `priority = 'main'` for desktop, public desktop and system; `'outer'` otherwise; `id` = first 12 hex chars of sha1(`launchTarget`); kind from extension (`.lnk` shortcut, `.url` url, directory folder, other file) or `storeApp` for `appId`.
  - `discover({readdir, stat, runPowerShell, paths: {desktop, publicDesktop}}) -> Promise<Item[]>`: desktop and public desktop entries (skip `desktop.ini`, hidden files), plus Recycle Bin (`launchTarget: 'shell:RecycleBinFolder'`), plus `Get-StartApps | ConvertTo-Json` (store apps get `launchTarget: 'shell:AppsFolder\\' + AppID`). Real paths come from `app.getPath('desktop')` (handles OneDrive) and `%PUBLIC%\Desktop`.
  - `watchItems(onChange, {debounceMs = 800})`: `fs.watch` both desktop folders; refresh Start apps every 10 min.
  - `getIcons(items, {cacheDir, runPowerShell}) -> Promise<Map<id, fileUrl>>`: runs `icon-helper.ps1` once per batch with a JSON list of paths, writes `<cacheDir>/<id>.png` (256 px via `IShellItemImageFactory::GetImage`, `SIIGBF_BIGGERSIZEOK`); skips cached files newer than the target; returns `file://` URLs.

- [ ] **Step 1: Write failing tests:** `classify` drops `Uninstall Steam`; keeps `Steam`; Start-menu `Discord.lnk` with a desktop `Discord.lnk` gives one item with `source:'desktop'`; `ELDEN RING.url` is `kind:'url'`; ids are 12 hex chars and stable; every output passes `validateItem`. `discover` with fake fs (3 desktop files incl. `desktop.ini`, 1 public, a PowerShell stub returning two store apps and one non-JSON line of noise) returns 2 desktop + 1 public + Recycle Bin + 2 store apps; a PowerShell failure still returns the desktop items.
- [ ] **Step 2:** Run `npx vitest run tests/main`; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** `icon-helper.ps1`: `Add-Type` C# with `IShellItemImageFactory` (`SHCreateItemFromParsingName`), save PNG with alpha. Not testable here; Task C2 runs it on the laptop.
- [ ] **Step 6: Commit** `Item discovery, classification and icons`.

### Task B2: Launching, visibility, wallpaper layer, pointer

**Files:** Create `src/main/launch.js`, `visibility.js`, `win32.js`, `wallpaper.js`, `pointer.js`; Test `tests/main/launch.test.js`, `tests/main/visibility.test.js`, `tests/main/pointer.test.js`, `tests/main/wallpaper.test.js`

**Interfaces:**
- Produces:
  - `launchItem(item, {shell, spawn, exists}) -> Promise<{ok, error?}>`: `shell:` targets via `spawn('explorer.exe', [target], {detached:true})`; files, folders, `.lnk`, `.url` via `shell.openPath` (non-empty string = error); target that doesn't exist resolves `{ok:false, error:'missing'}` without calling either.
  - `decideMode(s: {locked, fullscreenApp, maximisedOnPrimary, desktopCovered, foregroundIsDesktop, cursorOverDesktop}) -> 'full'|'idle'|'paused'`: paused if any of the first four; full if `foregroundIsDesktop || cursorOverDesktop`; else idle.
  - `startVisibilityPoller({win32, powerMonitor, onMode, intervalMs = 400})`: reads `SHQueryUserNotificationState` (busy/D3D full screen/presentation = fullscreenApp), foreground window rect vs monitor, `IsZoomed` on visible top-level windows of the primary monitor; emits only on change.
  - `attachToDesktop(hwnd, win32) -> {ok: boolean, parent: bigint|null, layout: 'classic'|'24H2'|'fallback'}`: `SendMessageTimeout(Progman, 0x052C, 0xD, 0x1)`; 24H2: a `WorkerW` that is a child of `Progman`; classic: the top-level `WorkerW` after the one holding `SHELLDLL_DefView`; `SetParent` and size to the primary monitor; on failure, `fallback` (keep window bottom-most with `SetWindowPos(HWND_BOTTOM)` on every focus change).
  - `watchAttachment(hwnd, win32, reattach, intervalMs = 2000)`: if `IsWindow(parent)` is false (Explorer restarted), call `reattach`.
  - `createPointerForwarder({uiohook, win32, getBounds, scaleFactor, send, pollMs = 33})`: polls the cursor; when the window under it is `SysListView32`/`SHELLDLL_DefView`/`WorkerW`/`Progman` or our own window, starts uiohook (if stopped) and forwards events via `send` with `toCss` coordinates; stops uiohook 2 s after the cursor leaves the desktop. Also reports `cursorOverDesktop` for `decideMode`.
  - `iconsHidden(win32) -> boolean`: `SHELLDLL_DefView`'s list view not visible, or registry `HideIcons = 1`.

- [ ] **Step 1: Write failing tests:**
  - launch: missing target gives `{ok:false,error:'missing'}` and no calls; `shell:RecycleBinFolder` spawns explorer; `openPath` returning `'Failed'` gives `{ok:false,error:'Failed'}`.
  - decideMode: the truth table: locked → paused; fullscreen → paused; maximised → paused; foreground desktop → full; cursor over desktop with another app in front → full; otherwise idle.
  - pointer: with fake win32 reporting `SysListView32` under the cursor, a mouse move at physical (300,150) with scale 1.5 is sent as `{type:'move',x:200,y:100}`; with `Chrome_WidgetWin_1` (another app) nothing is sent; uiohook `stop` called 2 s after leaving (fake timers).
  - wallpaper: fake win32 with a 24H2 layout gives `layout:'24H2'`; with no WorkerW gives `fallback`; `watchAttachment` calls `reattach` once when `IsWindow` turns false.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement the pure parts and the modules against the injected `win32`. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** `win32.js`: koffi bindings for `FindWindowW, FindWindowExW, SendMessageTimeoutW, EnumWindows, SetParent, SetWindowPos, IsWindow, IsWindowVisible, IsZoomed, GetForegroundWindow, GetWindowRect, WindowFromPoint, GetAncestor, GetClassNameW, MonitorFromWindow, GetMonitorInfoW, SystemParametersInfoW` (user32) and `SHQueryUserNotificationState` (shell32). Not testable here; C2 verifies.
- [ ] **Step 6: Commit** `Launching, visibility, wallpaper layer and pointer forwarding`.

### Task B3: Main process, preload, tray, start-up, packaging

**Files:** Create `src/main/main.js`, `preload.js`, `tray.js`, `startup.js`; Modify `package.json`; Test `tests/main/startup.test.js`

**Interfaces:**
- Consumes: everything in B1-B2; bridge contract; `src/scene/index.html`; `src/search/search.html`.
- Produces: preload exposes `window.desktop` exactly as in Task 0 plus `onHeading(cb)`; a second preload surface `window.searchBridge` for the search window.

- [ ] **Step 1: Write failing test** `startup.test.js`: `wallpaperFramePath(userData)` is `<userData>/frame.png`; `shouldRefreshFrame({lastSaved, now})` is true after 24 h or when items changed.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** `main.js`: single-instance lock; `BrowserWindow` frameless, `skipTaskbar`, `focusable:false`, background `#0b0e0c`, `backgroundThrottling:false`; load `src/scene/index.html`; `attachToDesktop`; send items (with icons) and mode changes; `watchItems` → re-send items; poll `iconsHidden` every 2 s → `onIconsHidden`; `powerMonitor` `unlock-screen` and `resume` → `arrive`; `lock-screen` → `paused`; `globalShortcut` `Ctrl+Alt+Space` opens the search window; on `sceneReady` (and per `shouldRefreshFrame`) `capturePage()` → `frame.png` → `SystemParametersInfoW(SPI_SETDESKWALLPAPER)`.
- [ ] **Step 6:** Tray: Pause/Resume, Refresh items, Show heading, Hide Windows desktop icons (toggles `HideIcons` and refreshes `SHELLDLL_DefView`), Start with Windows (`app.setLoginItemSettings`, default on), Battery saver (30 fps cap when `powerMonitor.isOnBatteryPower()`, default on), Quit.
- [ ] **Step 7: Packaging:** electron-builder `win.target: zip`, `arch: x64`, `npmRebuild: false`, `win.signAndEditExecutable: false`, `asarUnpack` for both native modules; `npm run dist:win` = `npm install --os=win32 --cpu=x64 --no-save @koromix/koffi-win32-x64 && electron-builder --win zip --x64`. Run it. Expected: `dist/*.zip` exists; `unzip -l` lists `koffi.node` under `win32_x64` and `prebuilds/win32-x64/uiohook-napi.node`. If electron-builder needs wine anyway, fall back to unzipping the official `electron-v45.*-win32-x64.zip` and copying the app into `resources/app` with a script `scripts/pack-win.sh`.
- [ ] **Step 8: Commit** `Main process, tray, start-up and Windows packaging`.

---

## Integration (lead)

### Task C1: Preview for the user (after A3)

- [ ] Read the artifacts `guide` (pages topic), then publish `src/scene` with the mock bridge as a private artifact (three.js inlined or bundled into one page). Send the user the link with one question about the look.
- [ ] Commit any fixes from their feedback.

### Task C2: On the laptop (after B3, needs Remote Control)

- [ ] `request_computer_folder` for the folder the user shares.
- [ ] Install: git and Node via `winget` if missing, clone the repo, `npm ci`, `npm start`; then `npm run dist:win` there and unzip into `%LOCALAPPDATA%\ReviseLabDesktop`.
- [ ] Verify, each with output captured: `icon-helper.ps1` writes 256 px PNGs for the 26 desktop items; attachment layout reported; the scene is behind the icons; a star click opens `Discord` and `ELDEN RING`; `steamapps` shows the error flicker; Win+D, right-click desktop and drag-a-file-to-desktop still work; mode goes `paused` with a maximised window and `idle` with a windowed app; Explorer restart re-attaches; lock/unlock plays the arrival; frame times logged for 60 s in `full` (report median and 99th percentile against the panel's refresh rate).
- [ ] Turn on Start with Windows, hide desktop icons, reboot test (user signs back in), confirm it is there on unlock.
- [ ] Commit fixes; push.
