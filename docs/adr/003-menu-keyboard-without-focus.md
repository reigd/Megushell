# ADR 003 — Menu Keyboard Navigation Without Focus Stealing (S3)

- **Status:** Accepted
- **Date:** 2026-11-15
- **Files:** `native/src/menu_keyboard_hook.cpp`, `src-tauri/src/commands.rs`

## Context
When the user opens a Menu bar dropdown (`Apple`, `<App>`, `File`, etc.) or Dock context menu, the frontmost Windows application must keep keyboard/window focus until an action completes, yet arrow keys (`Up`, `Down`, `Left`, `Right`), `Return`, `Escape`, `Home`, `End`, `Tab`, `Space`, and type-ahead letter keys must control the open menu instead of scrolling or typing into the background document.

## Decision
1. **On-demand `WH_KEYBOARD_LL` on a dedicated Win32 message-pump thread (`gg_set_menu_keyboard_hook`):**
   - `HookRuntime` runs a dedicated hook message-loop thread and an asynchronous dispatch thread.
   - `SetWindowsHookExW(WH_KEYBOARD_LL, ll_keyboard_proc, ...)` is **installed only while a menu is open** (`enabled != 0`) via `WM_GG_TOGGLE_HOOK` and **immediately uninstalled (`UnhookWindowsHookEx`)** when `enabled == 0` or during `gg_core_shutdown()`.
   - Inside `ll_keyboard_proc`, events are pushed into a mutex-protected `std::deque<QueuedKeyEvent>` and dispatched off the hook thread (avoiding blocking inside `WH_KEYBOARD_LL`). When `swallow_nav_keys != 0`, `is_nav_or_menu_vk` matches `VK_UP`, `VK_DOWN`, `VK_LEFT`, `VK_RIGHT`, `VK_RETURN`, `VK_ESCAPE`, `VK_HOME`, `VK_END`, `VK_TAB`, and `VK_SPACE` and returns `1` to consume them before the foreground window receives them.
   - `translate_vk_utf8` uses `ToUnicodeEx` + `GetKeyboardLayout(0)` on the dispatch thread for non-modifier key-down events and delivers events to Tauri (`ggshell://menu-key`).

## Measured Evidence
- `ShellCoreS3.LowLevelMenuKeyboardHookTogglesCleanly`: **Passed** (`0.04s` Debug, `0.05s` Release) — verifies enabling with `swallow_nav_keys = 1` leaves `GetForegroundWindow()` unchanged and toggling off / tearing down exits cleanly without thread or hook leaks.
- Live Tauri `ggshell.exe`: `set_menu_keyboard_hook(true, true)` and disabling back to `false` verified via IPC in `SandboxApp`.

## Known Limits & M3 Planned Additions
- **Type-ahead swallowing & injected keys (`M3`):** Currently `ll_keyboard_proc` swallows navigation keys (`is_nav_or_menu_vk`) while forwarding printable characters and `LLKHF_INJECTED` flags are not yet filtered; in M3, when a menu search box isn't focused, check `!(kb->flags & LLKHF_INJECTED)` and optionally swallow printable type-ahead keys while menu mode is active.
- **UIPI boundary (`docs/limitations.md`):** On Windows 11, if the foreground window runs elevated (UAC Administrator) while GGShell runs at standard privilege, Windows User Interface Privilege Isolation prevents standard-privilege `WH_KEYBOARD_LL` from intercepting keystrokes aimed at that elevated window. Documented as a 1.0.0 limitation unless elevated or using click selection.
- Real cross-window keystroke swallowing against an active Notepad/Explorer window remains to be verified on the user's interactive desktop once M3 menus are built.
