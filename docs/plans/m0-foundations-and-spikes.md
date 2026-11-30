# Plan: M0 — Foundations and Risk Spikes

Goal: Stand up the clean multi-layer skeleton (Vite/React/TS + Tauri v2 + CMake C++20 `shellcore` & `guardian`) and prove all six Windows 11 integration risks (S1–S6) empirically with measurements and ADRs before building any user-facing features.

## Scope & Constraints
- **No product features** in M0 (no finished Dock, Menu bar, or Settings UI).
- **Safety on real machine:** never kill/restart `explorer.exe`, never touch `Winlogon\Shell` or `HKLM`, never hide the real taskbar unless `GGSHELL_HIDE_TASKBAR=1` is explicitly passed in an isolated spike test with guaranteed RAII restore.
- **Pin all dependency versions** in `package.json` and `Cargo.toml`.

## Architecture Choices
1. **Native boundary (`native/include/shellcore.h`):** Plain C ABI (`extern "C"`) compiled as a static C++20 library via `cmake` crate in `src-tauri/build.rs`. Same library powers `ctest` GoogleTest targets and `spike_harness.exe` directly, so native code can be tested both standalone and through Tauri.
2. **Tauri v2 host (`src-tauri/`):** Thin glue layer only — creates windows (`main` sandbox/diagnostics + `overlay-spike` for S1/S2/S3 tests), resolves `HWND` via `raw-window-handle`, exposes typed IPC commands/events, implements `--restore-taskbar` CLI escape hatch and `std::panic::set_hook` taskbar restore.
3. **Frontend + Sandbox (`src/`):** Strict TypeScript + React + Zustand + `motion`, sharing one typed IPC contract (`src/shared/ipc/`). `pnpm dev:web` runs the M0 diagnostic/sandbox view against a mocked native bridge; Tauri mode connects to real IPC.

## Verification Plan
- `pnpm typecheck` (`tsc --noEmit`) and `pnpm test` (`vitest run`)
- `cmake` build (`native/`) + `ctest` (GoogleTest unit/integration tests including `guardian.exe` 3-crash-in-60s fallback test)
- `spike_harness.exe` running S1, S3, S4, S5 (safe RAII test), S6 on live Windows 11 25H2 and logging timings/results
- `cargo check` / `pnpm tauri build --debug` (or dev binary) launching the real `overlay-spike` transparent non-activating Tauri WebView2 window to prove S1 (wallpaper glass alignment) + S2 (click inside hits WebView2 without changing `GetForegroundWindow()`; click outside reaches underlying window) + S3 (`WH_KEYBOARD_LL` swallows nav keys without stealing focus)
- Write ADRs `001`–`006` from observed results and update `docs/status.md`.
