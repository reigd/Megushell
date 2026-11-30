# M3 Plan: Menu Bar & System Settings (P0)

## Goal
Implement every P0 Menu Bar item (`M-01`..`M-08`, `A-05`..`A-10`) from `Agent.md` sections 6, 7, and 8 plus the macOS 27-styled **System Settings** window (`Appearance`, `Desktop & Dock`, `Menu Bar`) first in the browser sandbox (`pnpm dev:web`), then wire them cleanly to `shellcore` (C++20) and Tauri v2 non-activating overlay windows (`menubar-0..N`, reusable `popover`, plus on-demand `settings`, `force-quit`, and `power-dialog` windows).

## Data-First Contract
- **Persisted Shell Config (`%APPDATA%\GGShell\settings.json`, version `1`)**:
  - `appearance`: `liquidGlass` (`0..1`, default `0.5`), `themePreference` (`"auto" | "light" | "dark"`), `reduceTransparency`, `reduceMotion`, `wallpaperId`.
  - `menubar`: `showBackground` (`false` default), `autohideMode` (`"never" | "desktop" | "fullscreen" | "always"`, default `"fullscreen"`), `showWifi` (`true`), `showSound` (`"always" | "when-active" | "never"`, default `"always"`), `showBattery` (`true`), `showBatteryPercentage` (`true`), `clockShowDayOfWeek` (`true`), `clockShowDate` (`true`), `clockUse24Hour` (`"system" | "12h" | "24h"`), `clockShowSeconds` (`false`).
- **System Status Telemetry (`GgSystemStatus`)**:
  - Real Windows Battery (`GetSystemPowerStatus`), Wi-Fi / Ethernet (`GetAdaptersAddresses` + dynamic `wlanapi.dll`), Master Volume + Mute + active audio render endpoints (Core Audio COM `IMMDeviceEnumerator` / `IAudioEndpointVolume`), active Windows username (`GetUserNameW`), OS 12h/24h preference (`GetLocaleInfoEx`), and per-monitor top-strip wallpaper luminance (`IDesktopWallpaper` + WIC Rec.709 sampling).
- **Per-Monitor AppBar & Autohide Truth Table**:
  - `d3dExclusive`: hidden, never reveals on edge hover.
  - `fullscreen`: hidden if `autohideMode === "fullscreen" || "always"`, reveals on top-edge hover.
  - `desktop`: hidden if `autohideMode === "desktop" || "always"` (AppBar released while hidden, top `2px` edge strip triggers reveal slide); otherwise visible and AppBar reserved (`id = 100 + monitorIndex`).

## Planned Implementation Slices
1. **ReactBits Settings Motion & Native C++20 `shellcore` Extensions (`native/src/menubar_shell.cpp`, `appearance_and_glass.cpp`, `menu_keyboard_hook.cpp`)**:
   - Add `gg_sample_monitor_top_luminance`, `gg_query_system_status`, `gg_set_master_volume`, `gg_send_shortcut_to_hwnd`, `gg_window_command`, `gg_enumerate_recent_windows_items`, and `gg_open_system_action`.
   - Upgrade `menu_keyboard_hook.cpp` with injected-key filtering (`LLKHF_INJECTED`), optional printable key interception (`swallow_mode == 2`), and on-demand `WH_MOUSE_LL` outside-click dismissal when a menu/popover is open without stealing foreground focus.
   - Add GoogleTest unit checks in `native/tests/shellcore_tests.cpp`.
2. **Rust / Tauri v2 Multi-Window Orchestration & IPC (`src-tauri/src/{ffi.rs, commands.rs, state.rs, lib.rs}`, `src/shared/ipc/*`)**:
   - Atomic `load_shell_settings` / `save_shell_settings` with `ggshell://shell-settings-changed` and `ggshell://dock-config-changed` live cross-window sync.
   - Per-monitor non-activating `menubar-0`, `menubar-1`, ... windows (`28px` height including `4px` reveal strip when hidden, `SetWindowRgn` click-through when hidden).
   - Shared `popover` host supporting `dock-context`, `menubar-menu`, and `menubar-calendar/network/battery/sound` popovers via `open_shell_popover` + `SetWindowRgn` click-through outside the open menu & submenu rectangles.
   - On-demand `settings`, `force-quit`, and `power-dialog` windows.
3. **Menu Bar, Full macOS Menu Engine, Popovers & System Dialogs (`src/menubar/`)**:
   - Pure geometry & behavior helpers (`src/menubar/menuGeometry.ts` + `menuGeometry.test.ts`): diagonal triangle corridor math, separator/disabled-skipping keyboard traversal, Help live menu search filter, 4-mode autohide matrix, and system clock formatter.
   - `MenuBarStrip.tsx`: adaptive ink tone (`resolveAdaptiveMenuBarTone`), bold frontmost non-GGShell app title, instant hover switching while open, P0 status items (optional Sound slider icon, Wi-Fi/Ethernet auto-switch, Battery + %, Clock).
   - `MacMenuPanel.tsx`: full `Apple` menu + mapped `<App> / File / Edit / View / Window / Help (with Search)` menus, nested submenus (`Recent Items >`), diagonal hover tolerance, item blink (`42ms x 2`) + fast close fade, right-aligned `⌃⌥⇧⌘` shortcuts, dynamic `Alt` `Quit` -> `Force Quit`.
   - `MenuBarPopovers.tsx` & `SystemDialogs.tsx`: Calendar, Network, Battery, real Master Volume popover, Force Quit dialog, and 60s auto-confirm Restart / Shut Down / Log Out dialog.
4. **System Settings Window & M3 Sandbox (`src/settings/`, `src/dev/MenuBarSettingsSandboxApp.tsx`)**:
   - macOS 27-styled System Settings with edge-to-edge sidebar, colorful squircle category glyphs, bold active label, and ReactBits `FadeContent` / `AnimatedContent` entrances across 3 panes: **Appearance** (live preview desktop card, Auto/Light/Dark, Liquid Glass slider, Reduce Transparency, Reduce Motion), **Desktop & Dock** (live parity controls), and **Menu Bar** (background toggle, 4 autohide options, Clock & status item visibility).
   - M3 tab added to `DevWorkspace.tsx` for full browser QA (`1440x900` + `1024x768`) before desktop smoke verification.
5. **Documentation & Verification**:
   - Expand `docs/mappings.md` with exact Win32 key codes, UIPI limits, and action behaviors.
   - Record M3 baseline measurements in `docs/fidelity.md`, `docs/perf.md`, and update `docs/status.md`.

## Risks & Edge Cases
- Never steal foreground focus when clicking `menubar-*` or `popover` items, so `Edit` shortcuts (`Ctrl+C`, `Ctrl+Z`, etc.) and `<App>` commands target the real active Windows application rather than GGShell itself.
- Never trigger `Sleep` / `Lock` / `Restart` / `Shut Down` / `Log Out` in unit tests or without explicit user confirmation (60s countdown + Cancel on destructive power actions).
- Ensure `popover` `SetWindowRgn` updates dynamically whenever a submenu opens/closes or popover switches panels so transparent space outside menus stays click-through and non-blocking.
