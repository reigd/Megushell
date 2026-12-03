# Windows System Tray Icons in Menu Bar (`Shell_NotifyIcon` Mirroring)

## Overview
Mirrors live Windows system tray icons (`Shell_NotifyIcon`) into the GGShell top Menu Bar directly to the left of the input-source badge (`RU` / leftmost movable status item), with real icon rendering, tooltips, click/context-menu forwarding, `Shell_NotifyIconGetRect` support, narrow-bar `»` overflow folding, and a `Settings -> Menu Bar` toggle (`showTrayIcons`, default `true`).

## Native Architecture (`native/src/tray_icons.cpp`)
- Registers a hidden, non-activating, click-through shadow `Shell_TrayWnd` (`WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT`, `WS_POPUP`, `0x0`, not `WS_VISIBLE`) plus a hidden `TrayNotifyWnd` child on a dedicated Win32 message-loop thread (`TrayMonitorState`).
- Broadcasts `RegisterWindowMessageW(L"TaskbarCreated")` via `SendNotifyMessageW(HWND_BROADCAST, ...)` so running tray applications re-register their icons immediately.
- Parses the Windows 11 `WM_COPYDATA` wire payload (`dwData == 1`, signature `0x34753423`, `dwMessage`, 32-bit-packed `NOTIFYICONDATAW` fields + trailing `szExePath` fallback) synchronously on the tray thread, converts `HICON` to PNG via WIC (`IWICImagingFactory::CreateBitmapFromHICON` + scaler + PNG encoder, with `SHGetFileInfoW` fallback), and forwards the packet to Explorer's real `Shell_TrayWnd` (`gg::find_explorer_shell_tray_hwnd()`).
- Handles `dwData == 3` (`Shell_NotifyIconGetRect`) using the icon's reported Menu Bar screen rect (`last_screen_rect`), falling back to Explorer otherwise; forwards `dwData == 0` (`SHAppBarMessage`) and all other `WM_COPYDATA` directly to Explorer.
- Protects all existing `Shell_TrayWnd` lookups in `taskbar_guard.cpp`, `appbar_and_fullscreen.cpp`, and `menubar_shell.cpp` via `gg::find_explorer_shell_tray_hwnd()` so GGShell never hides or queries its own shadow window.
- Forwards left, double-left, right, and middle clicks via `AllowSetForegroundWindow` + `SetForegroundWindow` + `PostMessageW` (supporting both `NOTIFYICON_VERSION_4` and legacy v0/v3 `wParam`/`lParam` conventions).

## Verification Plan
- Native GoogleTest (`ShellCoreM5.TrayIconMonitorInterceptsShellNotifyIconGetRectAndClicks`)
- Frontend Vitest (`src/menubar/MenuBarStrip.test.tsx`)
- Rust `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- `pnpm typecheck`, `pnpm test`, `pnpm build:web`
- Headless Chrome visual QA of Menu Bar sandbox + `layout-audit.js`
- Release binary build (`pnpm tauri build --no-bundle`)
