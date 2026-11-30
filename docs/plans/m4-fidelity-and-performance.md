# M4 Plan — Fidelity and Performance Pass

## Scope and Constraint
- Target: verify and harden all M2/M3 P0 features (`D-01`..`D-16`, `M-01`..`M-08`, `S-P0`, `A-01`..`A-10`) against `Agent.md` sections 3, 5, 6, 8, 9.
- Current state of `reference/`: empty (`reference/README.md` only). No `/reference` comparison will be fabricated; tokens calibrated from specification remain marked `BASELINE` pending user reference media in `docs/fidelity.md`.

## Planned Changes
1. **Idle CPU & GPU/IPC Caching (`< 1%` idle CPU bar):**
   - `src/shared/ui/GlassSurface.tsx`: run `requestAnimationFrame` on demand (`wake()` on resize/prop/intersection/visibility change) instead of infinite 60/120fps polling on static surfaces.
   - `native/src/appearance_and_glass.cpp`: cache encoded PNG bytes inside `GlassGpuCache` keyed by wallpaper path, fit mode, background color, target size, and rounded blur sigma.
   - `src/dock/DockWindowApp.tsx`: debounce reactive blur updates when Glass slider/theme changes and avoid redundant 5s PNG captures/state churn.
   - `src/menubar/MenuBarWindowApp.tsx`: align minute clock timer to exact minute rollover unless `showClockSeconds` is enabled; avoid polling `enumerateWindows` every 3s (already driven by `SetWinEventHook`); split lightweight `getFullscreenState` (`1.5s`) from slow telemetry (`10s`).
2. **Transform/Opacity-Only Hot Path (`Agent.md` §8, `>= 60/120 fps`):**
   - `src/dock/DockBar.tsx` + `src/dock/dock.css`: eliminate per-frame DOM `width`/`height` mutations and `getBoundingClientRect()` layout reads during Dock magnification. Drive slot spread, separator spread, backing expansion, and hover-pill offset strictly via cached rest geometry and GPU `translate3d` / `scale` transforms.
3. **Multi-Monitor, 100–200% DPI & Zero Dead Click Zones:**
   - `src-tauri/src/commands.rs`, `src-tauri/src/menubar_commands.rs`, `src/popover/PopoverWindowApp.tsx`, `src/dock/DockContextMenu.tsx`:
     - Supply `_hostRect` for Dock context menus so menus stay icon-anchored and flip `Options >` leftward near screen right edge in native mode.
     - Push exact DOM panel + submenu rects for Dock context menus to `gg_set_window_click_through_rects` instead of a 4096x4096 catch-all box, and wire outside-click dismissal cleanly.
     - Prioritize `monitorIndex` (with coordinate fallback) in `open_shell_popover` and compute native `SetWindowRgn` rects reliably across 100–200% mixed-DPI monitors.
   - `src/dock/DockWindowApp.tsx`: pass dynamic `monitor?.index ?? 0` into `useDockController`.
   - `src-tauri/src/lib.rs`: align initial MenuBar height (`25.0` logical px) cleanly with `MENUBAR_METRICS.height` (`24pt`).
4. **Reduce Motion & Windows Text Scaling (`Agent.md` §8–9):**
   - Add CSS `.gg-reduced-motion` overrides (`src/styles/tokens.css`, `src/dock/dock.css`, `src/menubar/menubar.css`) synced with effective `reduceMotion` so Dock and Menu Bar auto-hide cross-fade without slide travel and hover pills appear cleanly.
   - Expose non-breaking native `gg_get_text_scale_factor` (`HKCU\Software\Microsoft\Accessibility\TextScaleFactor`) to `Appearance` CSS `--gg-text-scale` so Settings/menu typography respects Windows Text Size without breaking 24pt bar layout.
5. **Verification & Documentation:**
   - Extend Vitest (`dockLayout.test.ts`, `menuGeometry.test.ts`, `designTokens.test.ts`) and GoogleTest (`shellcore_tests.cpp`).
   - Run full headless Chrome matrix (`Light`/`Dark`, slider `0.0`/`1.0`, `Reduce Transparency`, `Reduce Motion`, Dock `bottom`/`left`/`right`, `100%` & `200%` DPR) with `layout-audit.js` + rAF FPS sampling (`>= 60 fps`), inspect screenshots.
   - Run live multi-window `ggshell.exe --desktop` benchmark measuring total WebView2 + host RAM (`< 400 MB`), idle CPU (`< 1%`), cold start (`< 2.0 s`), and clean AppBar restoration.
   - Update `docs/perf.md`, `docs/fidelity.md`, `docs/reference-requests.md`, and `docs/status.md`.
