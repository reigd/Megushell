# GGShell

macOS 27 ("Golden Gate") Dock, Top Menu Bar, Liquid Glass Appearance Engine, and System Settings desktop shell for Windows 11.

## Architecture

- **Frontend (`src/`, React 19 + TypeScript + Vite):** Non-activating Dock overlay (`src/dock/`), multi-monitor top Menu Bar (`src/menubar/`), Liquid Glass surface shaders/tokens (`src/design/`), macOS-styled System Settings (`src/settings/`), and browser UI sandbox (`src/dev/`).
- **Host (`src-tauri/`, Tauri v2 + Rust):** Window lifecycle, single-instance CLI router, atomic config persistence (`%APPDATA%\GGShell\dock.json` and `shell-settings.json`), IPC validation, panic/exit taskbar restoration, and per-user HKCU Run autostart (`--desktop`).
- **Native Layer (`native/`, C++20 `shellcore` + `guardian.exe`):** Per-Monitor DPI v2 helpers, `IDesktopWallpaper` D2D/D3D11 GPU blur texture extraction, `SetWindowRgn` click-through shaping, `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` non-activating overlay control, temporary `WH_KEYBOARD_LL` menu keyboard navigation, `SHAppBarMessage` work-area reservation, fullscreen detection, `EnumWindows` / `SetWinEventHook` / `ApplicationFrameHost` window tracking, `IShellItemImageFactory` icon extraction, and taskbar hide/restore crash protection.

## Quick Start (Release Binary or Installer)

Double-clicking `ggshell.exe` in a release build starts **Desktop mode** (Dock + Menu Bar overlays) and automatically hides the Windows taskbar (blocking bottom-edge hover reveal) until GGShell exits, when the taskbar is restored cleanly. If `GGShell` is already running in Desktop mode, launching `ggshell.exe` again opens **System Settings**.

### CLI Flags

| Flag | Behavior |
| --- | --- |
| *(no args, Release)* | Start Dock + Menu Bar overlays (`--desktop`), hiding the Windows taskbar while GGShell runs; if already running, open System Settings. |
| `--desktop` | Ensure Dock + Menu Bar overlays are running (hides Windows taskbar in Release; pass `--no-hide-taskbar` to keep it visible). |
| `--dock` / `--dock-only` | Start or show the Dock overlay only. |
| `--menubar` / `--menubar-only` | Start or show the Menu Bar overlays only. |
| `--settings [appearance\|dock\|menubar]` | Open or focus System Settings on the specified pane. |
| `--sandbox` | Open the internal M0–M4 UI sandbox & diagnostics window (`index.html?window=main`). |
| `--shell-mode` | Start Desktop mode under `guardian.exe` shell supervision. |
| `--hide-taskbar` | Force-enable Windows taskbar hiding in Debug/dev builds (`--desktop`/`--shell-mode`). |
| `--no-hide-taskbar` / `--keep-taskbar` | Keep the native Windows taskbar visible during a Release Desktop run. |
| `--restore-taskbar` | Escape hatch: immediately unhide & re-enable any hidden Windows taskbar windows (`SW_SHOWNA`, restoring prior `ABS_AUTOHIDE` state) and clear `taskbar_hidden.flag`. |

Environment overrides:
- `GGSHELL_HIDE_TASKBAR=1` — opts into hiding the native Windows taskbar when running in Desktop mode.
- `GGSHELL_START_DOCK=1` / `GGSHELL_START_MENUBAR=1` — enable individual overlays during `pnpm tauri dev`.

## Development & Building from Source

### Prerequisites (Windows 11)
- Node.js + `pnpm`
- Rust toolchain (`rustup` / `cargo`, MSVC target)
- Visual Studio C++20 Build Tools + CMake 3.28+ (and Ninja or MSBuild)

### Commands

```powershell
# Install frontend dependencies
pnpm install

# Fast browser UI sandbox (mocked native IPC)
pnpm dev:web

# Type-check & unit tests (Frontend + Rust + Native C++ GoogleTest)
pnpm typecheck
pnpm test
Push-Location src-tauri; cargo clippy --all-targets -- -D warnings; cargo test; Pop-Location
cmake --build native\build\release --config Release
ctest --test-dir native\build\release -C Release --output-on-failure

# Build release executable + NSIS & MSI installers
pnpm tauri build
# Or build binaries without packaging installers (ggshell.exe + guardian.exe):
pnpm tauri build --no-bundle
```

Build outputs:
- Release executable + staged sidecar: `src-tauri\target\release\ggshell.exe` and `src-tauri\target\release\guardian.exe`
- Installers: `src-tauri\target\release\bundle\nsis\` and `src-tauri\target\release\bundle\msi\`

## Autostart

- **System Settings -> Desktop & Dock -> Запуск вместе с виндовс** toggles `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\GGShell` (`"<path>\ggshell.exe" --desktop`) and clears any Windows `StartupApproved\Run` disable override when enabled.
- Uninstalling GGShell via the NSIS uninstaller automatically restores the taskbar, cleans up `HKCU\...\Run\GGShell`, and removes any GGShell `Winlogon\Shell` override.

## Opt-In Shell Mode (`guardian.exe`) & Recovery

Replacing `explorer.exe` as the per-user shell (`HKCU\Software\Microsoft\Windows NT\CurrentVersion\Winlogon\Shell`) is **strictly opt-in** and **must be tested first in a VM or Windows Sandbox**.

1. **Test in Windows Sandbox (recommended):**
   Open [scripts/ggshell-sandbox.wsb](scripts/ggshell-sandbox.wsb) after running `pnpm tauri build` (requires the Windows Sandbox optional feature enabled). It maps the release binaries and `scripts/` read-only into an isolated sandbox session and runs [scripts/sandbox-test-shell-mode.ps1](scripts/sandbox-test-shell-mode.ps1).
2. **Opt into per-user Shell Mode:**
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\enable-shell-mode.ps1
   ```
   `guardian.exe` supervises `ggshell.exe --desktop --shell-mode`. If GGShell exits abnormally `3` times within `60` seconds (`--max-crashes 3 --window-sec 60`), `guardian.exe` restores hidden taskbar windows, logs the event to `%APPDATA%\GGShell\guardian.log`, and launches `C:\Windows\explorer.exe`.
3. **Recovery / Restore Explorer & Taskbar:**
   Double-click [scripts/restore-explorer.bat](scripts/restore-explorer.bat) or run via Task Manager (`Ctrl+Shift+Esc` -> Run new task):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-explorer.ps1
   ```
   This removes any `GGShell`/`guardian` `Winlogon\Shell` override, calls `ggshell.exe --restore-taskbar`, clears `taskbar_hidden.flag`, forces `ShowWindow(..., SW_SHOWNA)` via Win32 P/Invoke even if `ggshell.exe` is missing, and starts `explorer.exe` if absent.
   Pass `-DryRun` to preview actions without modifying the system.

## Known Limitations

See [docs/limitations.md](docs/limitations.md) for current 1.0.0 scope boundaries (third-party `Shell_NotifyIcon` tray icons, UIPI with elevated Admin windows, synthetic foreign app menu mapping, and Shell Mode gaps).
