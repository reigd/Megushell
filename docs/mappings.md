# Menu & Shortcut Mappings (1.0.0)

Verified M3 P0 mappings implemented across `src/menubar/menuGeometry.ts`, `src/menubar/menuExecutor.ts`, `src-tauri/src/menubar_commands.rs`, and `native/src/menubar_shell.cpp`.

## 1. Apple (Shell) Menu → Windows 11
| Item | Display Shortcut | Alt Alternate | Native / Internal Action | Edge-Case / Safety Notes |
|------|------------------|---------------|--------------------------|--------------------------|
| `About This PC` | — | `System Information...` | `gg_open_system_action("about-pc")` (`ms-settings:about` via `ShellExecuteW`) | Uses Settings URI rather than blocking dialog |
| `GGShell Settings...` | — | — | `open_settings_window("appearance")` (sandbox switches inline pane) | Opens non-stealing / single-window GGShell Settings |
| `System Settings...` | — | — | `gg_open_system_action("system-settings")` (`ms-settings:`) | Opens Windows Settings |
| `Recent Items >` | — | — | `gg_enumerate_recent_items` → up to 8 entries (`open-path`) | Disabled `"No Recent Items"` item when empty |
| `Force Quit...` | `⌥⌘⎋` | — | `open_force_quit_window` (non-activating? no, auxiliary macOS-framed tool window) | Termination always requires explicit selection/click |
| `Sleep` | — | — | `gg_open_system_action("sleep")` (`SetSuspendState(FALSE, FALSE, FALSE)`) | Triggered ONLY on explicit user click |
| `Restart...` | — | `Restart` | `open_power_dialog_window("restart")` → 60s countdown → `Restart` | Confirmation window prevents accidental reboot |
| `Shut Down...` | — | `Shut Down` | `open_power_dialog_window("shutdown")` → 60s countdown → `Shut Down` | Confirmation window prevents accidental shutdown |
| `Lock Screen` | `⌃⌘Q` | — | `gg_open_system_action("lock")` (`LockWorkStation()`) | Immediate workstation lock on explicit click |
| `Log Out <user>...` | `⇧⌘Q` | — | `open_power_dialog_window("logoff")` → 60s countdown → `Log Out` | Explicit confirmation dialog |
| `Quit GGShell` | — | — | `quit_ggshell` (`app.exit(0)` after releasing hooks, AppBars, taskbar) | Clean exit with exit code `0` |

## 2. Dynamic Frontmost Application Menu (`<App>`)
Frontmost display name resolves via `resolveFrontmostAppDisplayName` (`explorer.exe` → `Finder`, `code.exe` → `Visual Studio Code`, `windowsterminal.exe`/`wt.exe`/`powershell.exe`/`pwsh.exe` → `Terminal`, `chrome.exe` → `Google Chrome`, `msedge.exe` → `Microsoft Edge`, `firefox.exe` → `Firefox`, `notepad.exe` → `TextEdit`, `spotify.exe` → `Music`, otherwise capitalized `.exe` stem).

| Item | Display Shortcut | Windows Action / Keystroke | Disabled Condition |
|------|------------------|----------------------------|--------------------|
| `About <App>` | — | `system-action: about-pc` | Never disabled |
| `Settings...` | `⌘,` | `Ctrl + ,` (`vkCode = 0xBC`) when non-Finder target exists; otherwise GGShell Settings | — |
| `Hide <App>` | `⌘H` | `hide_app_windows(pid)` (`SW_MINIMIZE`) | `targetPid === 0` |
| `Hide Others` | `⌥⌘H` | Minimizes other tracked GUI app PIDs except `targetPid` | `allWindows.length <= 1` |
| `Show All` | — | `gg_window_command(0, 3)` (restores minimized tracked windows) | `!allWindows.some(w => w.isMinimized)` |
| `Quit <App>` (`Alt`: `Force Quit <App>...`) | `⌘Q` (`⌥⌘Q`) | Graceful `WM_CLOSE` (`force = false`) or process terminate (`force = true`) | `targetPid === 0 || appName === "Finder"` |

## 3. Standard App Menus (`File`, `Edit`, `View`, `Window`, `Help`)
Sent to non-Finder tracked `targetHwnd` via `gg_send_shortcut_to_hwnd` (restores focus to `targetHwnd` after menu dismiss, releases modifier state, and dispatches `SendInput` atomically) or `gg_window_command`.

| Menu | Item | Mac Label Shortcut | Windows Dispatch (`vkCode`) / Action |
|------|------|--------------------|--------------------------------------|
| **File** | `New Window` | `⌘N` | `Ctrl + N` (`0x4E`) |
| **File** | `New Tab` | `⌘T` | `Ctrl + T` (`0x54`) |
| **File** | `Open...` | `⌘O` | `Ctrl + O` (`0x4F`) |
| **File** | `Close Window` | `⌘W` | `Ctrl + W` (`0x57`) |
| **File** | `Save` | `⌘S` | `Ctrl + S` (`0x53`) |
| **File** | `Save As...` | `⇧⌘S` | `Ctrl + Shift + S` (`0x53`) |
| **File** | `Print...` | `⌘P` | `Ctrl + P` (`0x50`) |
| **Edit** | `Undo` | `⌘Z` | `Ctrl + Z` (`0x5A`) |
| **Edit** | `Redo` | `⇧⌘Z` | `Ctrl + Y` (`0x59`) |
| **Edit** | `Cut` | `⌘X` | `Ctrl + X` (`0x58`) |
| **Edit** | `Copy` | `⌘C` | `Ctrl + C` (`0x43`) |
| **Edit** | `Paste` | `⌘V` | `Ctrl + V` (`0x56`) |
| **Edit** | `Select All` | `⌘A` | `Ctrl + A` (`0x41`) |
| **Edit** | `Find...` | `⌘F` | `Ctrl + F` (`0x46`) |
| **Edit** | `Find and Replace...` | `⌥⌘F` | `Ctrl + H` (`0x48`) |
| **View** | `Reload` | `⌘R` | `F5` (`0x74`) |
| **View** | `Zoom In` | `⌘+` | `Ctrl + =/+` (`0xBB`) |
| **View** | `Zoom Out` | `⌘-` | `Ctrl + -` (`0xBD`) |
| **View** | `Actual Size` | `⌘0` | `Ctrl + 0` (`0x30`) |
| **View** | `Appearance >` (`Auto`/`Light`/`Dark`/`Settings...`) | — | Updates `settings.json` `themePreference` live or opens Settings |
| **View** | `Enter Full Screen` | `⌃⌘F` | `F11` (`0x7A`) |
| **Window** | `Minimize` | `⌘M` | `gg_window_command(hwnd, 0)` (`SW_MINIMIZE`) |
| **Window** | `Zoom` | — | `gg_window_command(hwnd, 1)` (toggle `SW_MAXIMIZE` / `SW_RESTORE`) |
| **Window** | `Bring All to Front` | — | `gg_window_command(hwnd, 2)` (raises same-PID visible windows) |
| **Window** | Active window rows (up to 10) | — | `activateWindow(hwnd)` (checkmark on frontmost; `Min` badge if minimized) |
| **Help** | `Search` input | — | Live filter across `File`/`Edit`/`View`/`Window`/`Help` with breadcrumb paths |
| **Help** | `Menu Bar & Shortcuts Settings...` | — | Opens Settings (`menubar` pane) |
| **Help** | `<App> Help` | `F1` | `F1` (`0x70`) |

## 4. Right Status Items & Popovers (P0)
- **Clock / Calendar**: formats via `formatMenuBarClock` (`showDayOfWeek`, `showClockDate`, `clockUse24h`, `showClockSeconds`), month calendar grid popover with Today / Prev / Next navigation, footer `Clock & Menu Bar Settings...` (`ms-settings:dateandtime`).
- **Wi-Fi / Ethernet (Network)**: `gg_query_system_status` inspects active adapters via `GetAdaptersAddresses` + `WlanQueryInterface` (auto-switches glyph between Wi-Fi and Ethernet or offline), shows active adapter name/IPv4/signal + `Network Settings...` (`ms-settings:network`).
- **Battery**: `GetSystemPowerStatus` reports `hasBattery`, `onAcPower`, `isCharging`, `batteryPercent`, `batterySecondsRemaining`; popover offers `Show Percentage` toggle synced to `settings.json` + `Battery & Power Settings...` (`ms-settings:powersleep`). Hidden when `hasBattery === 0` (except preview mode).
- **Sound (optional, default on)**: Core Audio `IMMDeviceEnumerator` + `IAudioEndpointVolume` (`gg_set_master_volume`), mute toggle + real master volume slider + output device list + `Sound Settings...` (`ms-settings:sound`).

## 5. Known Win32 Edge-Case Limits
- Shortcut menu items require `targetHwnd !== 0 && appName !== "Finder"`; items are marked disabled when no eligible target window is tracked.
- Standard un-elevated GGShell cannot synthesize `SendInput` into UIPI-elevated Administrator windows.
- Some Electron/custom Win32 apps expect `Ctrl+Shift+Z` instead of `Ctrl+Y` for Redo, or ignore `F11` when fullscreen is disabled; custom per-app overrides are deferred out of 1.0.0 scope.
