# Menu Bar Live Adaptive Luminance Plan

## Root Cause
1. `gg_sample_monitor_top_luminance` in `native/src/appearance_and_glass.cpp` only reads the static Windows wallpaper image (`IDesktopWallpaper::GetWallpaper()`). When `showMenuBarBackground` is `false` (transparent Menu Bar), dark windows (IDE, browser, terminal) or live wallpapers under the Menu Bar on top of a bright wallpaper keep `topLuminance >= 0.55`, leaving icons and text black on a black/dark background (and vice versa).
2. `MenuBarWindowApp.tsx` only sampled `sampleMonitorTopLuminance` inside `refreshSystemTelemetry()` on a 5 s timer without reacting to foreground/layout/window events.
3. `lastWallpaperSigRef` included `Math.round(topLuminance * 100)`, which would trigger redundant GPU wallpaper blurs on luminance updates.
4. `menubar-*` HWNDs were only registered in `overlay_store()` once `setWindowClickThroughRects` ran, leaving a startup window where early sampling might not exclude `menubar-*`.

## Design
1. **Early Overlay Exclusion (`native/src/window_overlay.cpp`)**: Track `non_activating_hwnds` inside `OverlayStore` in `gg_make_window_non_activating` and include them in `gg::collect_overlay_hwnds`.
2. **Live Screen-Strip Zone Luminance (`native/src/common.hpp`, `native/src/overlay_backdrop_blur.cpp`)**:
   - Add `WM_GG_BLUR_SAMPLE_STRIP_LUM` on the `BackdropBlurRuntime` worker thread using a per-monitor `MagRoiCapturer` with `MW_FILTERMODE_EXCLUDE` over `build_exclude_list(rt)` (no shared DXGI `poll_monitor_dirty_rects` calls).
   - Compute overall, left-zone, and right-zone luminance (`0.2126*R + 0.7152*G + 0.0722*B`) via `gg::compute_bgra_strip_zone_luminance`, with static wallpaper fallback when `WC_MAGNIFIER` is unavailable.
3. **FFI, IPC, & Adaptive Zone Tones (`shellcore.h`, `appearance_and_glass.cpp`, `ffi.rs`, `menubar_commands.rs`, `lib.rs`, `bridge.ts`, `types.ts`, `mockNative.ts`)**:
   - Expose `gg_sample_monitor_top_luminance_zones` / `sample_monitor_top_luminance_zones`.
   - Add hysteresis (`dark-ink` holds above `0.46`, `light-ink` holds below `0.56`) and split left/right ink when zone luminance diverges by `>= 0.14` (`resolveMenuBarZoneTones`).
   - Poll at `500 ms` + debounced `80 ms` on window events while transparent and visible, and remove `topLuminance` from `lastWallpaperSigRef`.

## Verification
- CMake Release build & `ctest` (including new `compute_bgra_strip_zone_luminance` & `gg_sample_monitor_top_luminance_zones` tests)
- `pnpm typecheck`, `pnpm test`, `pnpm build:web`
- `cargo clippy --all-targets -- -D warnings`, `cargo test`, `pnpm tauri build --no-bundle`
- Headless Chrome sandbox verification on light and dark backgrounds
