# ADR 005 — Taskbar Hide/Restore Guardrail & Guardian Process (S5)

- **Status:** Accepted
- **Date:** 2026-11-15
- **Files:** `native/src/taskbar_guard.cpp`, `native/guardian/main.cpp`, `native/tests/crash_dummy.cpp`, `src-tauri/src/lib.rs`

## Context
In desktop-app mode (`explorer.exe` active), hiding the native Windows taskbar carries a high safety risk: if GGShell crashes or exits abruptly while `Shell_TrayWnd` / `Shell_SecondaryTrayWnd` are hidden, the user can be left without any taskbar or launcher. Similarly, opt-in shell replacement (`Winlogon\Shell`) must guarantee automatic recovery if GGShell enters a crash loop.

## Decision
1. **Dev-safe guard & atomic flag recovery (`taskbar_guard.cpp`, `lib.rs`):**
   - Development runs NEVER hide the real taskbar unless `GGSHELL_HIDE_TASKBAR=1` is explicitly enabled and opt-in shell/hide mode is invoked.
   - `gg_taskbar_set_hidden(1, flag_file)` atomically writes (`*.tmp` + `rename`) a crash-recovery flag file (`%APPDATA%\GGShell\taskbar_hidden.flag`) before calling `ShowWindow(tb, SW_HIDE)` on `Shell_TrayWnd` and all `Shell_SecondaryTrayWnd` handles, and subscribes to `"TaskbarCreated"` so an Explorer restart re-applies hidden state only while intentionally active.
   - Four independent restore triggers ensure the taskbar is always brought back with `ShowWindow(tb, SW_SHOWNA)` and the flag file deleted:
     1. Clean shutdown (`RunEvent::Exit` in `lib.rs` calling `ffi::restore_taskbar_safe`).
     2. Rust panic hook (`std::panic::set_hook` in `lib.rs`).
     3. Startup self-heal if `taskbar_hidden.flag` remained from an unclean kill and `GGSHELL_HIDE_TASKBAR != 1`.
     4. CLI escape hatch `ggshell.exe --restore-taskbar` (also handled via `tauri_plugin_single_instance` if an existing instance is running).
2. **Watchdog supervisor (`guardian.exe`):**
   - `WIN32` subsystem supervisor launches the target shell executable, tracks unexpected non-zero crash exits (`GetExitCodeProcess` != 0) over a sliding 60-second window (configurable via `--max-crashes`, `--window-sec`), restores any hidden Windows taskbar HWNDs (`unless --no-taskbar-touch`), and launches the fallback shell (`C:\Windows\explorer.exe`, configurable via `--fallback`) once the threshold (`3` crashes in `60s`) is reached, exiting with code `2`.

## Measured Evidence
- `ShellCoreS5.GuardianLaunchesFallbackAfterThreeCrashes`: **Passed** (`1.85s` Debug, `1.80s` Release) — runs `guardian.exe --no-taskbar-touch --max-crashes 3 --window-sec 60` against `crash_dummy.exe --crash` (exiting `137`), asserts `guardian.exe` exits with `2` and launches the fallback binary (verified via marker file creation).
- `ggshell.exe --restore-taskbar`: exited `0` cleanly and printed `"GGShell: taskbar restored and flag cleared."`.
- Release `spike_harness.exe`: verified safe mode skips live hide when `GGSHELL_HIDE_TASKBAR != 1`.

## Verification Gaps on Interactive Desktop
- Live `ShowWindow(Shell_TrayWnd, SW_HIDE / SW_SHOWNA)` and `"TaskbarCreated"` re-hide behavior could not be observed inside the isolated `exebox` desktop (`FindWindowW(L"Shell_TrayWnd", nullptr) == 0`); must be verified on the user's real Explorer desktop (M2/M3) and shell-mode VM/Windows Sandbox test (M5).
