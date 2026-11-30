# ADR 006 — Window Tracking, UWP Host Resolution & 256 px Icon Extraction (S6)

- **Status:** Accepted
- **Date:** 2026-11-15
- **Files:** `native/src/window_tracker_and_icons.cpp`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`

## Context
To behave like macOS's Dock and Menu bar application switcher, GGShell needs an event-driven list of open desktop & UWP windows grouped cleanly by application, foreground/minimize/attention-flash signals, reliable window activation/close, and crisp >=256 px application icons with zero polling lag.

## Decision
1. **Taskbar-eligible enumeration & UWP unwrapping (`gg_enumerate_windows`):**
   - `EnumWindows` filters to visible, non-cloaked (`DWMWA_CLOAKED == 0`) top-level windows without `WS_EX_TOOLWINDOW`, excluding owned windows (`GW_OWNER == nullptr`) unless `WS_EX_APPWINDOW` is set, and excluding GGShell's own process ID.
   - Windows UWP apps hosted inside `ApplicationFrameHost.exe` are unwrapped via child window enumeration (`find_real_uwp_child_proc`) to locate the hosted `ApplicationFrameInputSinkWindow` / child process PID and resolve its `QueryFullProcessImageNameW` + `GetApplicationUserModelId` alongside `SHGetPropertyStoreForWindow(PKEY_AppUserModel_ID)` (`is_uwp = 1`).
2. **Event-driven updates (`gg_start_window_tracker` / `gg_stop_window_tracker`):**
   - A dedicated tracker thread registers `SetWinEventHook` (`WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS`) for `EVENT_SYSTEM_FOREGROUND`, `EVENT_SYSTEM_MINIMIZESTART`..`END`, `EVENT_OBJECT_CREATE`..`HIDE`, `EVENT_OBJECT_NAMECHANGE`, and `EVENT_OBJECT_CLOAKED`..`UNCLOAKED`.
   - It also registers a hidden message window with `RegisterShellHookWindow` listening to `"SHELLHOOK"` (`HSHELL_FLASH` / attention bounce, `HSHELL_WINDOWACTIVATED`, `HSHELL_WINDOWCREATED`, `HSHELL_WINDOWDESTROYED`) and forwards normalized events to Tauri (`ggshell://window-event`).
3. **256 px icon pipeline (`gg_extract_icon_png`) & window activation (`gg_activate_window`):**
   - Cache icons by FNV-1a hash of `(aumid | exe_path | size_px)` inside `%APPDATA%\GGShell\icons\<hash>.png` using atomic temp-file write + `rename`.
   - Resolve via `SHCreateItemFromParsingName` (`shell:AppsFolder\<AUMID>` first for UWP/Store apps, falling back to `.exe` path) -> `IShellItemImageFactory::GetImage(..., SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK)`, falling back to `SIIGBF_RESIZETOFIT | SIIGBF_BIGGERSIZEOK`, and encoding `HBITMAP` via WIC PNG encoder (`GUID_ContainerFormatPng`).
   - Window activation restores minimized windows (`ShowWindowAsync(..., SW_RESTORE)`), clears foreground lock friction (`AllowSetForegroundWindow(ASFW_ANY)` + temporary `AttachThreadInput` when needed), and calls `SetForegroundWindow` (with `SwitchToThisWindow` fallback).

## Measured Evidence
- `ShellCoreS6.EnumeratesWindowsAndExtracts256pxIconPng`: **Passed** (`1.59s` Debug & Release) — spawns an external Win32 window (`crash_dummy.exe --window-ms 1500`), verifies `gg_enumerate_windows` discovers `"GGShell Test Window"`, closes it via `gg_close_window`, and verifies `gg_extract_icon_png("", "C:\\Windows\\explorer.exe", 256, ...)` produces a valid PNG (`89 50 4E 47`) on disk without sharing violations.

## Verification Gaps & M2 Additions
- Real UWP (`ApplicationFrameHost.exe`) windows (e.g., Settings, Calculator, Microsoft Store), `HSHELL_FLASH` taskbar flash events, and `gg_activate_window` across third-party apps were not present inside the clean isolated `exebox` session and will be exercised during M2 Dock wiring on the interactive Windows 11 desktop.
