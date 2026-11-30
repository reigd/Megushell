# ADR 004 — AppBar Work Area Reservation & Fullscreen Detection (S4)

- **Status:** Accepted (with SPI work-area fallback for shell / non-Explorer environments)
- **Date:** 2026-11-15
- **Files:** `native/src/appbar_and_fullscreen.cpp`, `src-tauri/src/commands.rs`

## Context
The top menu bar (and optionally docked edges) must reserve desktop work area so maximized Windows applications do not slide underneath the Menu bar, cleanly release that reservation on exit or crash recovery, and automatically detect both exclusive D3D and borderless fullscreen apps so bars hide cleanly on fullscreen displays.

## Decision
1. **Dual-path work-area reservation (`gg_appbar_set` / `gg_appbar_remove` / `gg_appbar_remove_all`):**
   - **When Explorer (`FindWindowW(L"Shell_TrayWnd", nullptr)`) is running:** Create an invisible layered AppBar host HWND (`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` + `WS_POPUP | WS_VISIBLE`) on a dedicated STA/message thread (`AppBarRuntime`) and register `ABM_NEW` -> `ABM_QUERYPOS` -> `ABM_SETPOS` via `SHAppBarMessage`. Windows automatically shrinks `rcWork` and emits `ABN_FULLSCREENAPP` notifications to the callback message (`WM_GG_APPBAR_CALLBACK`).
   - **Fallback when `Shell_TrayWnd` is absent (shell mode without `explorer.exe`, or isolated desktop):** Compute the adjusted work area from `GetMonitorInfoW().rcWork` and call `SystemParametersInfoW(SPI_SETWORKAREA, 0, &adjusted, 0)` followed by asynchronous `SendNotifyMessageW(HWND_BROADCAST, WM_SETTINGCHANGE, SPI_SETWORKAREA, 0)` (avoiding `SPIF_SENDCHANGE`, which blocks/times out with `ERROR_TIMEOUT` in headless/isolated sessions), restoring the saved `orig_work` rect on `gg_appbar_remove`.
2. **Fullscreen detection (`gg_query_fullscreen_state`):**
   - Query `SHQueryUserNotificationState(&quns)` for `QUNS_RUNNING_D3D_FULL_SCREEN` (exclusive Direct3D flag) and `QUNS_PRESENTATION_MODE`.
   - Treat `QUNS_BUSY` as fullscreen **only** when a real non-shell foreground window (`GetForegroundWindow()`) exists and intersects the queried monitor—avoiding false positives in isolated or empty sessions where `SHQueryUserNotificationState` reports `QUNS_BUSY` with `fg == nullptr`.
   - Also check whether the foreground window (or the topmost visible uncloaked non-toolwindow non-self window in Z-order overlapping `target_mon` via `scan_top_fullscreen_wnd`) is borderless (`!(style & WS_CAPTION)`) and covers `target_mon` bounds. This supports both multi-monitor borderless fullscreen apps and sessions where `GetForegroundWindow()` is null.

## Measured Evidence
- `ShellCoreS4.AppBarReservesAndRestoresWorkArea`: **Passed** (`0.30s` Debug & Release) — reserves top `28 px` (`work_top` advances by `>= 28 px`) and restores exact `orig_work_top` on cleanup.
- Release `spike_harness.exe`:
  - `[S4] Idle fullscreen: is_fs=0 is_d3d=0 quns=2 fg=0x0`
  - `[S4] Borderless dummy fullscreen probe: is_fs=1 is_d3d=0 quns=2 fg=0x0`
- Live Tauri `ggshell.exe`: `Reserve Top AppBar` shifted `primaryWorkArea` from `0,0 -> 1920,1032` to `0,28 -> 1920,1032`, and `Release Top AppBar` restored `0,0 -> 1920,1032`.

## Verification Gaps on Interactive Desktop
- Because `Shell_TrayWnd` does not exist inside the agent's isolated Windows desktop (`exebox`), the CTest/harness/live-Tauri tests exercised the `SPI_SETWORKAREA` path. The live Explorer `SHAppBarMessage(ABM_NEW / ABM_SETPOS)` + `ABN_FULLSCREENAPP` callback path must be spot-checked on the user's real Explorer desktop during M3/interactive check.
