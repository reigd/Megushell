# Live Real-Time Liquid Glass Refresh (Menus, Popovers & Dock)

## Root Cause
1. **Native D3D11 Liquid Glass freeze (`native/src/overlay_backdrop_blur.cpp`, `native/src/liquid_glass_d3d11.cpp`):**
   - `LiquidGlassD3D11Runtime` previously captured desktop pixels exclusively via DXGI Desktop Duplication (`IDXGIOutputDuplication`), which includes all visible windows unless `WDA_EXCLUDEFROMCAPTURE` is set.
   - To preserve `GetWindowDisplayAffinity == WDA_NONE (0)` for screenshots and screen recordings, `overlay_backdrop_blur.cpp` froze captures:
     - **Menus & Popovers (`spec.multi_rect == true`)**: captured once on initial open (`!comp.active`), never refreshed on menu switches, and skipped inside `process_timer_on_worker()` whenever `any_popover_active` was true.
     - **Dock (`!spec.multi_rect`)**: `compute_dock_exclude_rect()` + `copy_frame_preserving_rect()` masked out the Dock area ±48 px on DXGI frames, updating only 220 ms after `GetForegroundWindow()` changed HWND or moved—never on scrolling, video playback, or in-window animations.
2. **Remaining static PNG popovers (`PopoverWindowApp.tsx`, `MenuBarPopovers.tsx`, `DockContextMenu.tsx`, `commands.rs`, `menubar_commands.rs`):**
   - `battery`, `bluetooth`, `display`, `overflow`, and `DockContextMenu` still used one-shot `capture_popover_backdrop_json` PNG snapshots instead of the live native companion blur.

## Solution Architecture
- **Pixel Source (`MagRoiCapturer`):** Per-companion hidden `WC_MAGNIFIER` + `MagSetImageScalingCallback` + `MagSetWindowFilterList(MW_FILTERMODE_EXCLUDE)` captures the exact ROI (`inset_rects` bbox ± `48 px`, plus `160 px` along the Dock's major axis) while excluding all GGShell overlays and companion HWNDs. `SetWindowDisplayAffinity` stays `WDA_NONE (0)` at all times.
- **Win11 Constraints Handled:**
  - Hidden `host_hwnd` is placed at `(0, 0)` (on-monitor, without `WS_VISIBLE`) so `MagSetImageScalingCallback` fires reliably.
  - `MagSetWindowFilterList` is always called **before** the first `MagSetWindowSource` on a given `mag_hwnd`; whenever the exclusion list or ROI size changes after `source_called == true`, the child `mag_hwnd` is recreated (< 0.2 ms) before applying the filter list and sampling.
- **Zero-Copy DXGI Dirty-Rect Detector + Self-Terminating Present Loop:**
  - `IDXGIOutputDuplication::AcquireNextFrame(0)` inspects `GetFrameDirtyRects` / `GetFrameMoveRects` (skipping cursor-only `LastPresentTime == 0` frames) without full-screen `CopyResource`.
  - Scroll wheel events from `WH_MOUSE_LL` (`WM_MOUSEWHEEL` / `WM_MOUSEHWHEEL`) immediately wake the blur worker via `WM_GG_BLUR_WAKE` for sub-16 ms response at 60 Hz.
  - Each captured ROI is hashed (64-bit FNV-1a). When the background stops changing, the 1-frame echo from our own `Present()` yields an identical hash, so `Present()` is skipped and DXGI stops firing frames (0% idle CPU).
  - Dock hover magnification / slider scrubs reuse `rerender_cached_roi_to_target` whenever the required blur ROI stays inside the cached GPU ROI and DXGI reports no intersecting dirty rect.
- **Static Popover Migration:** All `ShellPopoverKind` popovers (`battery`, `bluetooth`, `display`, `overflow`, etc.) and `DockContextMenu` use `"native-transparent"` mode with `syncWindowBackdropBlurRects`, removing `capture_popover_backdrop_json` snapshots.

## Verification
- Native C++ Release build & `ctest` (including `ShellCoreS2.CompanionBackdropBlurUpdatesLiveWhenBackgroundChangesWithoutSelfCapture`).
- `pnpm typecheck`, `pnpm test`, `pnpm build:web`.
- `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`.
