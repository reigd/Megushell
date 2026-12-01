# Menu & Shortcut Mappings (1.0.0)

Verified M3 P0 mappings implemented across `src/menubar/menuGeometry.ts`, `src/menubar/menuExecutor.ts`, `src-tauri/src/menubar_commands.rs`, and `native/src/menubar_shell.cpp`.

## 1. Apple (Shell) Menu → Windows 11
| Item | Display Shortcut | Alt Alternate | Native / Internal Action | Edge-Case / Safety Notes |
|------|------------------|---------------|--------------------------|--------------------------|
| `About This PC` | — | `System Information...` | `gg_open_system_action("about-pc")` / `"system-info"` (`ms-settings:about` / `msinfo32.exe`) | Uses Settings URI by default, `msinfo32.exe` when `Alt` is held |
| `System Settings...` | — | — | `gg_open_system_action("system-settings")` (`ms-settings:`) | Opens Windows Settings |
| `GGShell Settings...` | — | — | `open_settings_window("appearance")` (sandbox switches inline pane) | Opens non-stealing / single-window GGShell Settings |
| `Recent Items >` | — | — | `gg_enumerate_recent_items` → categorized `Applications` & `Documents` (`open-path`) | Disabled `"No Recent Items"` item when empty |
| `Force Quit...` | `⌥⌘⎋` | `Force Quit <App>...` | `open_force_quit_window` | Termination always requires explicit selection/click |
| `Sleep` | — | — | `gg_open_system_action("sleep")` (`SetSuspendState(FALSE, FALSE, FALSE)`) | Triggered ONLY on explicit user click |
| `Restart...` | — | `Restart` | `open_power_dialog_window("restart")` → 60s countdown → `Restart` | Confirmation window prevents accidental reboot |
| `Shut Down...` | — | `Shut Down` | `open_power_dialog_window("shutdown")` → 60s countdown → `Shut Down` | Confirmation window prevents accidental shutdown |
| `Lock Screen` | `⌃⌘Q` | — | `gg_open_system_action("lock")` (`LockWorkStation()`) | Immediate workstation lock on explicit click |
| `Log Out <user>...` | `⇧⌘Q` | `Log Out <user>` | `open_power_dialog_window("logoff")` → 60s countdown → `Log Out` | Explicit confirmation dialog |
| `Quit GGShell` | — | — | `quit_ggshell` (`app.exit(0)` after releasing hooks, AppBars, taskbar) | Clean exit with exit code `0` |

## 2. Dynamic Frontmost Application Menu (`<App>`)
Frontmost display name resolves via `resolveFrontmostAppDisplayName` (`explorer.exe` → `Finder`, `code.exe` → `Visual Studio Code`, `cursor.exe` → `Cursor`, `windowsterminal.exe`/`wt.exe`/`powershell.exe`/`pwsh.exe` → `Terminal`, `chrome.exe` → `Google Chrome`, `msedge.exe` → `Microsoft Edge`, `firefox.exe` → `Firefox`, `notepad.exe` → `TextEdit`, `spotify.exe` → `Music`, `discord.exe` → `Discord`, `telegram.exe` → `Telegram`, `steam.exe` → `Steam`, etc., otherwise delimited Title-Case `.exe` stem). When `Finder` is frontmost, `<App>` offers `About Finder`, `Settings...` (Dock pane), `Empty Trash...` (`SHEmptyRecycleBinW`), and hide/show actions.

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
| **Window** | `Fill` / `Center` | — | `gg_window_command(hwnd, 4..5)` (`rcWork` fill / centered 85%-clamped bounds with DWM border compensation) |
| **Window** | `Move & Resize >` (`Halves`, `Quarters`, `Fill`, `Center`) | `⌃⌘←/→/↑/↓` | `gg_window_command(hwnd, 4..13)` (`SetWindowPos` on `rcWork` halves/quarters with `DWMWA_EXTENDED_FRAME_BOUNDS` offset) |
| **Window** | `Bring All to Front` | — | `gg_window_command(hwnd, 2)` (raises same-PID visible windows) |
| **Window** | Active window rows (up to 10) | — | `activateWindow(hwnd)` (checkmark on frontmost; `Min` badge if minimized) |
| **Help** | `Search` input | — | Live filter across `File`/`Edit`/`View`/`Window`/`Help` with breadcrumb paths |
| **Help** | `Menu Bar & Shortcuts Settings...` | — | Opens Settings (`menubar` pane) |
| **Help** | `<App> Help` | `F1` | `F1` (`0x70`) |

## 4. Right Status Items & Popovers
- **Movable Items (ordered via `statusItemOrder`, `Alt+Drag` reorderable, auto-fold into native `»` Overflow on narrow bars):**
  - **Bluetooth**: dynamic `BluetoothAPIs.dll` radio & paired/connected device list + `ms-settings:bluetooth`.
  - **Display**: `\\.\LCD` IOCTL / `dxva2.dll` DDC/CI hardware brightness (`gg_set_display_brightness`, scroll-wheel adjustable) + Dark Mode toggle + `ms-settings:display`.
  - **Input Source**: `GetKeyboardLayout` / `GetKeyboardLayoutList` active language badge (`EN`, `RU`, etc.), click to switch via `gg_set_keyboard_layout` (`WM_INPUTLANGCHANGEREQUEST`) + `ms-settings:typing`.
  - **Sound**: Core Audio `IMMDeviceEnumerator` + `IAudioEndpointVolume` (`gg_set_master_volume`, scroll-wheel adjustable), macOS 27.2 16-segment slider, clickable output device switching (`gg_set_default_audio_device` via `IPolicyConfig`), + `ms-settings:sound`.
  - **Battery**: `GetSystemPowerStatus` (`hasBattery`, `onAcPower`, `isCharging`, `batteryPercent`, `batterySecondsRemaining`), charge meter, `Show Percentage` toggle + `ms-settings:powersleep`.
  - **Wi-Fi / Ethernet (Network)**: `GetAdaptersAddresses` + `WlanQueryInterface` (auto-switches glyph between Wi-Fi with signal-strength arcs, Ethernet, and offline slash) + `ms-settings:network-status`.
  - **Spotlight**: instant search across windows, Dock apps, recent files, settings, menu commands, category tabs, and pure safe arithmetic calculator (`evaluateSpotlightMath`).
- **Pinned Right Items:**
  - **Control Center**: Wi-Fi/Ethernet + Bluetooth connectivity card, Dark Mode + Show Desktop + Lock tiles, Display brightness slider, Sound slider with expandable output device picker, WinRT SMTC Now Playing card (`gg_media_control` prev/play-pause/next), Liquid Glass slider, and `Edit Controls...`.
  - **Clock / Calendar**: formats via `formatMenuBarClockParts` (`showDayOfWeek`, `showClockDate`, `clockUse24h`, `showClockAmPm`, `showClockSeconds`, `flashClockSeparators`), live-ticking month calendar popover + `ms-settings:dateandtime` + `Clock & Menu Bar Settings...`.

## 5. Known Win32 Edge-Case Limits
- Shortcut menu items require `targetHwnd !== 0 && appName !== "Finder"`; items are marked disabled when no eligible target window is tracked.
- Standard un-elevated GGShell cannot synthesize `SendInput` into UIPI-elevated Administrator windows.
- Some Electron/custom Win32 apps expect `Ctrl+Shift+Z` instead of `Ctrl+Y` for Redo, or ignore `F11` when fullscreen is disabled; custom per-app overrides are deferred out of 1.0.0 scope.
