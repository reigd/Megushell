# Plan: macOS-Style Dock Auto-Hide Over Maximized & Fullscreen Windows

## Goal
Make the GGShell Dock automatically hide whenever any visible window on its monitor is maximized (`IsZoomed` / filling work area) or true fullscreen, reveal smoothly on top when the pointer touches the Dock screen edge, stay open only while the pointer touches the screen edge or Dock capsule (or while dragging / using a Dock context menu), and hide again once the pointer moves away.

## Changes
1. **Native C++ (`shellcore.h`, `appbar_and_fullscreen.cpp`, `window_tracker_and_icons.cpp`)**:
   - Add `gg_query_fullscreen_state_ex` separating `is_fullscreen` (true borderless/F11/D3D fullscreen for Menu Bar + Dock) from `is_maximized` (zoomed or work-area-filling windows for Dock only).
   - Harden eligibility & exclusions (desktop `SHELLDLL_DefView` early stop for `Win+D`, cloaked windows, transparent click-through overlays, system host processes, monitor ownership check).
   - Add `EVENT_SYSTEM_MOVESIZEEND` and throttled top-level `EVENT_OBJECT_LOCATIONCHANGE` (`120 ms`) emitted as `"layout"` window events.
   - Add `--maximized-ms` to `crash_dummy.cpp` and GoogleTest coverage in `shellcore_tests.cpp`.
2. **Rust (`ffi.rs`, `commands.rs`, `lib.rs`)**:
   - Bind `gg_query_fullscreen_state_ex`, expose `isMaximized` in `FullscreenStateDto`, emit `"ggshell://shell-popover-closed"` from `close_popover_window`, and map event kind `12` to `"layout"`.
3. **Frontend (`types.ts`, `mockNative.ts`, `motion.tokens.ts`, `dockAutoHide.ts`, `useDockController.ts`, `DockBar.tsx`, `DockWindowApp.tsx`, `MenuBarWindowApp.tsx`)**:
   - Add pure hit-testing, edge detection, transform stripping, viewport clamping, and hidden-state resolution in `src/dock/dockAutoHide.ts` with Vitest unit tests.
   - Release Dock AppBar ID 2 (`shouldReserveAppBar = false`) so maximized windows fill cleanly down to `monitor.bottom`.
   - Use exact Dock capsule keep-open bounds + `45 ms` cursor polling (re-asserting topmost on reveal) and sync native companion backdrop blur during slide-in.
4. **Verification**:
   - CMake Release build & `ctest`
   - `pnpm typecheck` & `pnpm test`
   - `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
   - `pnpm tauri build --no-bundle`
   - Dev sandbox browser verification and `docs/status.md` update.
