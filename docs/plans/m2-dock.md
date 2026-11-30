# M2 Plan: Dock (P0)

## Goal
Implement every P0 Dock item from `Agent.md` sections 5, 7, and 8 in the browser sandbox first (`pnpm dev:web`), then wire them cleanly to `shellcore` (C++20) and Tauri v2 non-activating overlay windows (`dock` and reusable `popover`), updating `docs/fidelity.md`, `docs/perf.md`, and `docs/status.md`.

## Data-First Contract
- **Persisted Config (`%APPDATA%\GGShell\dock.json`, version `1`)**:
  - `pinnedApps`: ordered array of `DockPinRecord` (`id`, `label`, `exePath`, `aumid`, `args`, `iconFullBleed`).
  - `recentApps`: up to 3 unpinned recently used apps (`DockRecentRecord`, same key fields + `lastUsedMs`).
  - `settings`: `DockSettingsState` (`iconSize` 16–128 default `64`, `magnificationEnabled` default `false`, `magnifiedSize` default `96`, `position` `"bottom" | "left" | "right"`, `minimizeEffect` `"scale" | "genie"`, `animateOpeningApplications` default `true`, `autoHide` default `false`, `showIndicators` default `true`, `showSuggestedAndRecentApps` default `true`).
- **Ordered Dock Sections**:
  `[Finder -> Windows Explorer] [Pinned Apps...] | sep1 | [Running Unpinned Apps + <=3 Recents (when enabled)] | sep2 | [Trash -> Recycle Bin]`
- **Matching Rules**:
  - Normalized exe path (lowercase) OR normalized AUMID links live windows and background processes to a pin/recent/special slot.
  - Background-only live processes matching a pin or recent/tray-app record get `indicator: "background"` (lighter gray dot, 2-line hover label with `"Running in Background"`, context item `"Stop Running in Background"`).

## Planned Implementation Slices
1. **ReactBits `Dock` Installation (`src/shared/ui/Dock.tsx`, `Dock.css`)**:
   - Fix strict TypeScript (`noUncheckedIndexedAccess`), retain ReactBits `Dock` physics & API cleanly in `src/shared/ui/`.
2. **Pure Dock Logic & Tests (`src/dock/dockTypes.ts`, `src/dock/dockLayout.ts`, `src/dock/dockStore.ts`)**:
   - Slot ordering, deduplication, click behavior (`decideDockClickAction` — launch if stopped, restore if minimized, activate if inactive, **no-op if already foreground**), magnification falloff math, spring neighbor spread calculation, drag insertion index, drag-out `"Remove"` threshold math, and full Vitest coverage (`dockLayout.test.ts`).
3. **UI Components & Sandbox (`src/dock/DockBar.tsx`, `DockPoofBurst.tsx`, `DockContextMenu.tsx`, `dock.css`, M2 Sandbox tab in `DevWorkspace.tsx`)**:
   - Unclipped `LiquidGlassSurface (kind="dock")` capsule backing with fixed cross-axis thickness and smooth main-axis growth for Bottom, Left, and Right positions.
   - Normalized `SquircleFrame` icons (full-bleed vs glass-plated automatically via icon corner alpha analysis).
   - Unclipped instant hover pill (`"App"` or `"App / Running in Background"`), drag reorder with spring gap, drag-clear `"Remove"` pill + original procedural particle poof burst, repeating launch bounce (until first window appears or safety timeout), flash/attention bounce, file drag-and-drop onto icons, auto-hide slide + fullscreen hide, and shared M1 glass context menu (window list with foreground checkmark, `Options > Keep in Dock / Open at Login / Show in Explorer`, `Open`, `Hide`, `Quit` / live `Alt` `Force Quit`, `Stop Running in Background`).
4. **Native C++20 `shellcore` Extensions (`native/include/shellcore.h`, `native/src/dock_shell.cpp`, `window_tracker_and_icons.cpp`, `tests/shellcore_tests.cpp`)**:
   - `gg_enumerate_taskbar_pins`: first-run taskbar pins reader (`%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar` + Explorer `Taskband` order hint, resolving `.lnk` path, args, display name, and `PKEY_AppUserModel_ID`).
   - `gg_extract_icon_png_v2`: >= 256 px PNG extraction + deterministic corner/edge alpha full-bleed classification (`out_is_full_bleed`).
   - `gg_launch_target`: `ShellExecuteExW` / `IApplicationActivationManager` launch for Explorer, `shell:RecycleBinFolder`, `.exe`/`.lnk`/AUMID, and dropped file paths.
   - `gg_enumerate_background_apps`: current-session background processes matching non-visible-window running apps.
   - `gg_hide_app_windows`, `gg_terminate_pid`, `gg_show_in_explorer`, `gg_get_open_at_login` / `gg_set_open_at_login` (HKCU `Run` only, never HKLM/Winlogon), `gg_position_overlay_window`, `gg_get_cursor_pos`, `gg_is_key_down` (live `Alt` for `Force Quit`).
   - GoogleTest coverage for pin normalization, icon squircle corner alpha classifier, and launch target validation.
5. **Tauri v2 Non-Activating `dock` & `popover` Windows (`src-tauri/`, `src/dock/DockWindowApp.tsx`, `src/popover/PopoverWindowApp.tsx`)**:
   - Atomic `dock.json` read/write under `%APPDATA%\GGShell\dock.json` with first-run taskbar pin seeding.
   - Commands for `load_dock_state`, `save_dock_state`, `launch_dock_app`, `open_dock_context_menu` (uses reusable non-activating `popover` window with S3 keyboard hook & click-outside dismiss!), `set_dock_appbar` (Bottom/Left/Right via `shellcore` `gg_appbar_set`), `set_dock_window_bounds`, `get_cursor_and_modifiers`, and `onDragDropEvent` on `dock`.
   - Dynamic `SetWindowRgn` sync from measured capsule + hover pill + active poof rects so empty overlay space is 100% click-through and focus is never stolen.

## Risks & Edge Cases
- Never clip magnified icons, hover pills, `"Remove"` tag, or poof particles inside `GlassSurface`'s `overflow: hidden` — render `LiquidGlassSurface` as a sized background sibling behind the `overflow: visible` icon strip.
- External app `"Hide"` minimizes windows safely (`SW_MINIMIZE`) rather than `SW_HIDE`, ensuring external apps cannot be orphaned invisible if GGShell exits.
- Running `ggshell.exe` alongside an existing release instance during testing must use an isolated `WEBVIEW2_USER_DATA_FOLDER` and never touch the user's running process or `Shell_TrayWnd` (unless `GGSHELL_HIDE_TASKBAR=1`).
