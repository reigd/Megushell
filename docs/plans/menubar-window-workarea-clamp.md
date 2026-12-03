# Menu Bar Work Area & Window Clamping Plan

## Root Causes
1. **Shadow `Shell_TrayWnd` hijacks `SHAppBarMessage`**: `native/src/tray_icons.cpp` creates a topmost shadow `Shell_TrayWnd` before `MenuBarWindowApp` calls `set_menubar_appbar`. `shell32!SHAppBarMessage` calls `FindWindowW(L"Shell_TrayWnd", NULL)`, hits our shadow window instead of Explorer's `Shell_TrayWnd`, and fails to reserve `rcWork.top`.
2. **Maximized-window fullscreen feedback loop**: `classify_window_coverage` in `native/src/appbar_and_fullscreen.cpp` does not guard against `IsZoomed(hwnd)` when checking `covers_mon && (covers_above_work_top || client_covers_mon)`, so a maximized window briefly touching `y = 0` gets classified as `isFullscreen = true`, causing `menuBarAutohide: "fullscreen"` to release the top AppBar.
3. **Missing post-`ABM_SETPOS` verification & re-apply**: `apply_appbar_pos` sizes the AppBar HWND to `1x1`, does not verify `mi.rcWork` updated (with `SPI_SETWORKAREA` fallback), and does not re-apply on `TaskbarCreated` or `WM_DISPLAYCHANGE`.
4. **Already-open & floating windows overlapping `y < rcWork.top`**: Reserving `rcWork.top` alone does not push down already-open or user-dragged floating windows whose titlebar (`—`, `□`, `×`) sits behind the Menu Bar.

## Design
1. **`gg::ScopedYieldShadowTray` (`native/src/common.hpp`, `native/src/tray_icons.cpp`, `native/src/taskbar_guard.cpp`, `native/src/appbar_and_fullscreen.cpp`)**: Temporarily demote our shadow `Shell_TrayWnd` below topmost (`HWND_NOTOPMOST` -> `HWND_BOTTOM`) around all `SHAppBarMessage` calls, then restore `HWND_TOPMOST`.
2. **Hardened AppBar & Fullscreen Guard (`native/src/appbar_and_fullscreen.cpp`, `src/menubar/MenuBarWindowApp.tsx`)**:
   - Size the AppBar HWND to `abd.rc`, verify `mi.rcWork` after `ABM_SETPOS` (falling back to `SPI_SETWORKAREA` if needed), re-apply on `TaskbarCreated` / `WM_DISPLAYCHANGE`, and reset `lastAppBarSigRef` on IPC error.
   - Exclude non-frameless `IsZoomed(hwnd)` windows from `is_true_fs` in `classify_window_coverage`.
3. **Window Clamping (`native/src/appbar_and_fullscreen.cpp`, `native/src/window_tracker_and_icons.cpp`)**:
   - Track active `ABE_TOP` reservations per monitor and clamp normal/maximized captioned/resizable windows whose visible top sits in `[mon.top - 16, top_limit)` via `SWP_ASYNCWINDOWPOS` (never touching borderless fullscreen apps, overlays, or active mouse drags).
   - Run an immediate + `180 ms` post-apply sweep when reserving a top AppBar and on `MOVESIZEEND` / `SHOW` / `FOREGROUND` / `MINIMIZEEND` / non-dragged zoomed `LOCATIONCHANGE`.

## Verification
- CMake Release build & `ctest` (including new `ClampsMaximizedAndFloatingWindowsBelowTopMenuBarAndYieldsShadowTray`, `AppBarReservesAndRestoresWorkArea`, `MaximizedAndFullscreenDetectionAndOverlayExclusion`, `TrayIconMonitorInterceptsShellNotifyIconGetRectAndClicks`).
- `pnpm typecheck`, `pnpm test`, `pnpm build:web`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `pnpm tauri build --no-bundle`.
