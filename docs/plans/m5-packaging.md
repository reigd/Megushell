# Plan: M5 — Packaging

Goal: Ship GGShell MVP 1.0.0 as a safe, self-healing packaged Windows 11 desktop shell with NSIS and MSI installers, per-user `--desktop` autostart, deterministic single-instance routing, staged `guardian.exe` shell-mode supervision, PowerShell/batch recovery scripts, Windows Sandbox shell-mode test tooling, and root `README.md`.

## Scope & Deliverables
1. **Installer & Binary Staging (`src-tauri/`, `native/CMakeLists.txt`):**
   - Bump `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` to `1.0.0` (with identifier `com.ggshell.desktop`).
   - Install/stage `guardian.exe` built by CMake via `src-tauri/build.rs` into `src-tauri/binaries/guardian-<TARGET>.exe` and bundle it with Tauri `externalBin` so `guardian.exe` sits alongside `ggshell.exe` in both `--no-bundle` release builds and NSIS/MSI installers.
   - Bundle `scripts/*` via `bundle.resources` and hook `installer-hooks.nsh` so NSIS Start Menu gets a recovery shortcut and uninstall runs `--restore-taskbar`, clears `HKCU\...\Run\GGShell`, and safely removes any GGShell `Winlogon\Shell` override.
2. **Per-User Autostart (`native/src/dock_shell.cpp`, `src-tauri/src/commands.rs`, `src/settings/DesktopDockPane.tsx`):**
   - Expose `get_shell_autostart` / `set_shell_autostart` managing `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\GGShell` pointing to `"<current_exe>" --desktop` (path resolved strictly on Rust side).
   - Add a `System Startup` toggle in System Settings -> Desktop & Dock.
3. **Single Instance & CLI Modes (`src-tauri/src/lib.rs`, `native/src/taskbar_guard.cpp`):**
   - Pure, unit-tested CLI launch/secondary routing (`--desktop`, `--sandbox`, `--dock`, `--menubar`, `--settings [pane]`, `--shell-mode`, opt-in `--hide-taskbar`, `--restore-taskbar`).
   - Release no-args launches Desktop mode; secondary no-args launch opens System Settings instead of popping open the dev sandbox or spawning a duplicate host.
   - Disarm `TaskbarWatchState` automatically on `TaskbarCreated` if `taskbar_hidden.flag` was removed externally by `--restore-taskbar`.
4. **Opt-In Shell Mode, Guardian & Recovery (`native/guardian/main.cpp`, `scripts/`):**
   - Harden `guardian.exe` CLI parsing (`--help`, bounds-checked `--max-crashes` / `--window-sec`, default `--desktop --shell-mode` for `ggshell.exe`, `%APPDATA%\GGShell\guardian.log`).
   - Ship `scripts/restore-explorer.ps1` (plus `-DryRun`), `scripts/restore-explorer.bat`, `scripts/enable-shell-mode.ps1` (opt-in + Winlogon backup), and `scripts/ggshell-sandbox.wsb` + `scripts/sandbox-test-shell-mode.ps1`.
5. **Documentation & Verification:**
   - Author root `README.md`, update `docs/limitations.md` and `docs/status.md`.
   - Verify with CTest, Cargo fmt/clippy/test, Vitest/tsc, `pnpm tauri build`, live single-instance & `--restore-taskbar` checks, Settings UI screenshot/layout audit, and non-destructive script `-DryRun` tests. Keep Windows Explorer untouched on the host and document Windows Sandbox / VM requirements honestly.
