# ADR 002 — Click-Through & Non-Activating WebView2 Overlays (S2)

- **Status:** Accepted
- **Date:** 2026-11-15
- **Files:** `native/src/window_overlay.cpp`, `src-tauri/src/commands.rs`, `src/dev/OverlaySpikeApp.tsx`

## Context
The GGShell Dock, Menu bar, and hover labels live in frameless transparent Chromium/WebView2 windows above user applications. Clicking a Dock icon or menu item must **never steal focus** from the user's active window (`GetForegroundWindow()` must remain unchanged until GGShell explicitly activates a target window), and transparent pixels around the Dock capsule or hover label must pass pointer events straight through to underlying desktop windows without dead click zones.

## Decision
1. **Non-activating HWND + child WebView2 subclassing (`gg_make_window_non_activating`):**
   - Apply `WS_EX_NOACTIVATE` (and `WS_EX_TOOLWINDOW`, clearing `WS_EX_APPWINDOW`, when `hide_from_taskbar != 0`), plus `DwmSetWindowAttribute(DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND)` to avoid Windows 11 DWM ghost borders.
   - Because WebView2 (`Chrome_WidgetWin_0` / `Chrome_WidgetWin_1`) hosts internal child HWNDs inside the top-level Tauri window, subclass both the top-level window and all existing/future children (`EnumChildWindows` + `WM_PARENTNOTIFY / WM_CREATE`) using `SetWindowSubclass` to return `MA_NOACTIVATE` on `WM_MOUSEACTIVATE` and suppress `WM_NCACTIVATE` activation visual state (`wparam != FALSE -> return 0`).
2. **Unclipped hit-test passthrough (`gg_set_window_click_through_rects`, updated 2026-11-15):**
   - Initially prototyped with Win32 `SetWindowRgn` (`CreateRoundRectRgn`), which clipped CSS outer `box-shadow` and left stair-stepped 2-band anti-aliased edges on DirectComposition transparent windows.
   - Replaced `SetWindowRgn` with an in-memory logical rounded-rect region per overlay HWND evaluated by the shared `WH_MOUSE_LL` pointer hook (`native/src/menu_keyboard_hook.cpp` -> `native/src/window_overlay.cpp`). When the cursor moves outside every interactive rounded rect (and no drag capture is active), `WS_EX_TRANSPARENT | WS_EX_LAYERED` is enabled so pointer clicks pass straight through while preserving smooth Chromium WebView2 shadows and `WS_EX_NOREDIRECTIONBITMAP` alpha; when inside, `WS_EX_TRANSPARENT` is cleared.
   - Added `gg_get_window_click_through_bounds` to query the registered hit-test bounds and live passthrough state directly in tests (`ShellCoreS2.NonActivatingAndSetWindowRgnBench`).
3. **Async window creation on Tauri v2 Windows (`commands.rs`):**
   - `toggle_overlay_spike` was converted from synchronous `fn` to `pub async fn`. On Windows WebView2/tao, calling `WebviewWindowBuilder::build()` inside a synchronous `#[tauri::command]` blocks the UI/message loop needed for `CreateCoreWebView2Controller`; `async fn` avoids the deadlock cleanly.

## Measured Evidence
- `ShellCoreS2.NonActivatingAndSetWindowRgnBench`: **Passed** (`0.04s` Debug & Release) — verifies `WS_EX_NOACTIVATE`, `WS_EX_TOOLWINDOW`, `WM_MOUSEACTIVATE -> MA_NOACTIVATE`, non-empty `GetWindowRgnBox`, and 250 consecutive region updates completing well under 500 ms.
- Release `spike_harness.exe`: `[S2] SetWindowRgn 250 updates: total=25.78 ms (avg=0.103 ms/update)` (~0.10 ms per frame update -> negligible overhead for 60/120 Hz Dock magnification).
- Live Tauri `ggshell.exe` (`overlay-spike`, `600x200` outer transparent window with `440x76` capsule): spawned cleanly, blurred glass capsule visually verified, simulated pointer click on `Test Click` registered `Clicks: 1` while `FG HWND` remained `unchanged`.

## Verification Gaps & Alternatives
- In the isolated `exebox` agent desktop (`GetForegroundWindow() == 0` with no external interactive explorer windows), cross-app click-through onto a live underlying window outside the capsule and visual confirmation with two overlapping real user windows should also be spot-checked on the interactive Windows 11 desktop.
- Note: `SetWindowRgn` clips **painting** as well as hit-testing at the exact rounded-rect boundary; box shadows outside the `SetWindowRgn` contour will be clipped unless margin rects or a shadow-padding alpha strategy / layered `WS_EX_TRANSPARENT` fallback is used. In M1/M2 we should verify whether Dock outer shadow needs a slightly larger visual margin or DWM/multi-layered approach (e.g. toggling `WS_EX_TRANSPARENT` via low-overhead `LL` cursor hit-test if shadows extend far beyond the interactive capsule).
