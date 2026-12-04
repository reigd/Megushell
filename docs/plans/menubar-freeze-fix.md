# Menu Bar Freeze & Unresponsiveness Fix Plan

## Root Causes

1. **False-positive `QUNS_BUSY` fullscreen detection forcing Menu Bar click-through (`WS_EX_TRANSPARENT`)** (`native/src/appbar_and_fullscreen.cpp`, `src/menubar/MenuBarWindowApp.tsx`, `src/menubar/menuGeometry.ts`): `QUNS_BUSY` triggered `isFullscreen = true` even when the foreground window was a normal desktop window, making the Menu Bar click-through outside fullscreen games; extracted `resolveMenuBarClickThroughRects` with retry reset on IPC error while preserving intentional `Ctrl+]` passthrough in real fullscreen games.
2. **Unbounded WinEvent IPC flood & concurrent telemetry thrashing** (`native/src/window_tracker_and_icons.cpp`, `src/menubar/MenuBarWindowApp.tsx`, `native/src/menubar_shell.cpp`, `src-tauri/src/menubar_commands.rs`): Unfiltered child/helper WinEvents flooded `ggshell://window-event`; `MenuBarWindowApp` lacked debounce and single-flight coalescing; `gg_query_system_status` reloaded/freed `wlanapi.dll` and `BluetoothAPIs.dll` on every call; `gg_enumerate_recent_items` resolved all `.lnk` files and checked UNC paths; `openTrigger` awaited uncapped refreshes without failure cleanup.
3. **Blocking Win32/COM/AppBar/Hook `#[tauri::command]`s on Main UI Thread & cross-thread `SetWindowPos` / `SendMessageW` deadlocks** (`src-tauri/src/menubar_commands.rs`, `src-tauri/src/commands.rs`, `native/src/window_overlay.cpp`, `native/src/appbar_and_fullscreen.cpp`): Sync commands on Tauri's Win32 UI thread deadlocked against worker threads (`dispatch_thread`, `appbar_thread`, `blur_worker`) or hung if Explorer stalled.
4. **Stack Use-After-Free & `WC_MAGNIFIER` thrashing in live luminance sampler** (`native/src/overlay_backdrop_blur.cpp`): `sample_live_strip_luminance` and `sample_composited_rgb_for_test` passed stack pointers across `SendMessageTimeoutW`, and `WM_GG_BLUR_SAMPLE_STRIP_LUM` recreated `WC_MAGNIFIER` whenever unrelated Dock/Popover windows changed.
5. **5-second monitor object reference churn** (`src/menubar/MenuBarWindowApp.tsx`): `setMonitor` replaced state with identical values every 5s, restarting intervals and effects.

## Verification Checklist

- TypeScript: `pnpm typecheck`, `pnpm test`, `pnpm build:web`
- Native C++20: CMake build + `ctest --output-on-failure`
- Rust: `cargo clippy --all-targets -- -D warnings`, `cargo test`
