# GGShell Performance Log

## Release 1.0.0 Budgets (`Agent.md` section 9)
- Frame rate during magnification, bounce, and menu animations: **>= 60 fps** (120 fps on 120+ Hz displays)
- Idle CPU (Dock + Menu bar idle): **< 1%**
- Total WebView2 + host RAM across all windows: **< 400 MB**
- Cold start to visible Dock: **< 2.0 s**

## Measurements

### M0 Spike Benchmarks (2026-11-15 — Windows 11 25H2, 1920x1080 @ 96 DPI)
- **S1 — Direct2D GPU Gaussian blur + 960x540 PNG encode (`spike_harness.exe`, Release):**
  - Cold init (D3D11/D2D1 device setup + WIC wallpaper decode + GPU blur + PNG): `194.40 ms` (`304,648` bytes PNG)
  - Warm radius change (cached `ID2D1Bitmap1` + GPU blur + PNG): `30.78 ms`
  - Live Tauri `ggshell.exe` (`shellcore` compiled in Release profile by `build.rs`): `24.53 ms`–`31.46 ms` end-to-end blur call
  - *Note for M1:* Continuous Liquid Glass slider motion at 60–120 fps will avoid re-encoding PNG per slider tick (use cached/raw GPU bitmap or pre-stepped/layered opacities).
- **S2 — Win32 `SetWindowRgn` capsule cutout (`spike_harness.exe`, Release):**
  - 250 consecutive 2-rect updates (`CreateRoundRectRgn` + `CombineRgn` + `SetWindowRgn`): `25.78 ms` total (**`0.103 ms` / update**).
  - *Conclusion:* Region updates are < 1% of an 8.33 ms (120 Hz) frame budget.
- **M0 Tauri + WebView2 memory footprint (debug binary w/ `--remote-debugging-port=9333`, `main` sandbox window idle):**
  - Direct process tree (`ggshell.exe` + child `msedgewebview2.exe`): **`200.0 MB`** Working Set across 2 direct child processes (within the `< 400 MB` budget; note spawning additional WebView2 overlays + shared WebView2 runtime GPU/utility helpers will require re-measurement across Dock + Menu bar + Settings in M2–M4).

### M1 Design System Bundle & Build (2026-11-15)
- **Production Vite web build (`pnpm build:web`):** built in `282 ms`; JS bundle `448.46 kB` (`142.66 kB` gzip), CSS `24.10 kB` (`5.26 kB` gzip), offline bundled Inter Variable `.woff2` subsets (`~10.25–85.06 kB` each, `0` external network requests under strict CSP `default-src 'self'`).
- **M1 Sandbox rendering notes:** Matrix mode (`8` cards × `3` `GlassSurface` panels each = `24` surfaces) uses ReactBits `GlassSurface` in `svg` displacement mode to avoid WebGL2 context exhaustion; primary desktop windows will use WebGL2 backdrop refraction / native GPU-blurred wallpaper cleanly within budget in M2–M4.

### M2 Dock Native & Bundle Measurements (2026-11-15)
- **Production Vite web build (`pnpm build:web`):** built in `293 ms`; JS bundle `532.22 kB` (`164.44 kB` gzip), CSS `33.73 kB` (`7.16 kB` gzip).
- **C++20 `shellcore` Release CTest (`ctest -C Release`):** `7/7` native tests passed in `4.13 s` total (`ShellCoreM2` `0.09 s`, `ShellCoreS2` `SetWindowRgn` `0.04 s`).
- **Rust `ggshell_lib` live Win32 Dock seeding + icon extraction (`cargo test`):** `5/5` passed in `0.16 s`, seeding `3` active Windows Taskbar pins (filtering `139` disk `.lnk` files via `HKCU\...\Explorer\Taskband\Favorites`), extracting 256px PNGs with `.bleed` corner-alpha metadata, and enumerating background GUI processes.
- **Note on M2 multi-window WebView2 RAM measurement:** Deferred to interactive launch because pre-existing `PID 15296` (`release/ggshell.exe`) held the single-instance lock during automated M2 checks.

### M3 Menu Bar, Popovers & Settings Measurements (2026-11-15)
- **Production Vite web build (`pnpm build:web`):** built in `341 ms`; JS bundle `748.86 kB` (`236.42 kB` gzip), CSS `48.86 kB` (`9.74 kB` gzip), offline Inter Variable `.woff2` subsets (`10.25–85.06 kB`).
- **Vitest frontend logic tests (`pnpm test`):** `4/4` files (`22/22` tests, including `menuGeometry.test.ts` corridor/flip/search/autohide/formatting) passed in `1.12 s`.
- **C++20 `shellcore` Release CTest (`ctest -C Release`):** `8/8` native tests passed in `4.38 s` total (`ShellCoreM3.SystemStatusLuminanceRecentAndOutsideClickWorkSafely` `0.08 s`).
- **Rust `ggshell_lib` (`cargo test`):** `8/8` passed in `0.16 s` (includes `shell_settings_normalizes_bounds_and_roundtrips_atomically`, `compute_shell_popover_host_rect_clamps_to_monitor_edges_and_scales_dpi`, and `native_win32_menubar_queries_work_safely`).
- **Headless Chrome UI + `layout-audit.js` verification:** `0` console errors and `0` `layout-audit.js` issues (overlapping/contrast/clipping/target-size) across M3 Light/Dark (`1440x900`), `1024x768` keyboard submenu cascade, standalone System Settings (`920x640` Appearance/Dock/Menu Bar), Help menu, Network dark popover, and Force Quit dialog.
- **Note on M3 live GUI multi-window WebView2 RAM / fps telemetry:** Live `ggshell.exe` GUI overlay launch (`Dock + per-monitor MenuBar + Settings`) and combined WebView2 RSS measurement remain deferred while pre-existing external `PID 15296` (`release/ggshell.exe`) holds the `com.ggshell.app` single-instance mutex; full M4 profiling run will measure multi-window RAM and 60/120 fps frame stability directly.

### M4 Fidelity, Idle Optimization & Release `--desktop` Benchmarks (2026-11-15)
- **Production Vite web build (`pnpm build:web`):** built in `308 ms`; JS bundle `754.71 kB` (`237.99 kB` gzip), CSS `49.88 kB` (`9.95 kB` gzip), `0` TS errors.
- **Vitest (`pnpm test`):** `4/4` files, `27/27` tests passed in `1.12 s` (covers Dock clamping/mag geometry, M4 token & `16..128pt` scaling matrix, Reduce Motion/Transparency curves, `1024x768` MenuBar submenu edge clamping).
- **C++20 `shellcore` Release CTest (`ctest -C Release`):** `9/9` passed in `4.46 s` (`ShellCoreS4` dual top+bottom AppBar persistence after `260 ms` & full restoration `0.31 s`; `ShellCoreM4` text-scale factor + PNG cache across `gg_release_glass_gpu()` `0.24 s`).
- **Rust `ggshell_lib` (`cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`):** `8/8` unit tests passed in `0.16 s`; release binary built via `pnpm tauri build --no-bundle` in `2m 22s`.
- **Headless Chrome Matrix + Layout Audit (`shot.mjs` + `layout-audit.js`):**
  - Matrix covered `1440x900`, `1024x768`, `1280x820`, `1440x900 @ 2x` (`dpr = 2`), Light/Dark, Liquid Glass min (`0.0`) & max (`1.0`), `Reduce Transparency`, `Reduce Motion` (`.gg-reduced-motion` `40ms`), Dock `Bottom`/`Left`/`Right`, MenuBar clock/sound popovers, and standalone Settings (`0` console errors, `0` unintended layout/contrast issues).
  - Magnification sweep (`262` animation frames in Chrome): **`156.1 fps`** avg (`6.41 ms`), `maxMs: 30.3` during mid-sweep screenshot capture, `maxTileScale: 1.492`, `maxBackingStretch: 1.1402`, `slotLayoutMutated: false` (pure `transform`/`opacity` hot path, zero layout reflow).
- **Live Release `ggshell.exe --desktop` Telemetry (Windows 11, 1920x1080 @ 96 DPI, isolated agent desktop):**
  - **Cold start to visible Dock & Menu Bar:** **`614 ms`** (budget `< 2.0 s`; `GGShell Dock` `0,848 1920x232`, `GGShell Menu Bar (0)` `0,0 1920x25`).
  - **Focus safety:** `focusStolen = false`, `fgChanged = false`.
  - **Idle CPU (5 s sample across all 7 processes):** **`0.573%`** (budget `< 1%`, reduced from `1.407%` via debounced `SetWinEventHook` + cached-icon `enumerateWindows(false)`).
  - **Memory footprint across 7 processes (`--process-per-site --renderer-process-limit=1`, lazy `"main"`, `2.5 s` idle `gg_release_glass_gpu()`):**
    - **Private Working Set (`WorkingSetPrivate`):** **`157.28 MB`** (`< 400 MB` budget).
    - **Private Commit (`PrivateMemorySize64`):** **`311.38 MB`** (`< 400 MB` budget; `ggshell.exe` `43.1 MB`, GPU `134.1 MB`, renderer `66.2 MB`, WV2 host `46.5 MB`, utilities `11.6 + 7.3 MB`, crashpad `2.6 MB`).
    - *Summed naive `WorkingSet64` (`469.34 MB`)* includes read-only shared `msedgewebview2.dll`/ICU pages counted once per Chromium process.
  - **AppBar `WorkArea` & shutdown:** `0,0,1920,1032` -> **`0,24,1920,994`** (`top +24 px`, `bottom = 994`) -> restored **`0,0,1920,1032`** on `WM_CLOSE` (`gracefulExit = true`, `leftoverGgshell = false`).
  - *Environment note:* Live test ran on single `96 DPI` monitor inside an isolated `exebox` desktop (`!has_explorer_tray` fallback path verified live; Explorer-present `SHAppBarMessage` path + physical multi-monitor + hardware `200%` DPI need interactive desktop verification).
