# ADR 001 — Liquid Glass Material & Owned Wallpaper Blur (S1)

- **Status:** Accepted for M0 / M1
- **Date:** 2026-11-15
- **Files:** `native/src/appearance_and_glass.cpp`, `native/src/overlay_backdrop_blur.cpp`, `src-tauri/src/commands.rs`, `src/dev/OverlaySpikeApp.tsx`

## Context
macOS 27 Liquid Glass overlays (Dock capsule, Menu bar background, menus, popovers) require predictable multi-stage blur, slider-controlled intensity (`min -> mid -> max`), specular highlight rim, and optical sampling of the desktop wallpaper—working both when Explorer is running and in standalone shell mode. DWM `DWMWA_SYSTEMBACKDROP_TYPE` / Acrylic (`DWMSBT_TRANSIENTWINDOW`) alone does not give fine continuous radius control across the slider range or full control over specular rim + Reduce Transparency curves.

## Decision
1. **Primary path — Owned wallpaper + Direct2D GPU Gaussian blur (`gg_capture_blurred_wallpaper_png`):**
   - Query the per-monitor wallpaper file path, position mode (`Fill`, `Fit`, `Stretch`, `Tile`, `Center`, `Span`), and background color via `IDesktopWallpaper`.
   - Decode and scale/crop cleanly via WIC (`IWICImagingFactory`) into a monitor-proportional buffer (`960x540` half-res on `1920x1080` in M0 spike), then cache the decoded `ID2D1Bitmap1` (`GlassGpuCache`) alongside `ID3D11Device` (hardware with WARP fallback), `ID2D1DeviceContext`, and `CLSID_D2D1GaussianBlur`.
   - When the Liquid Glass slider or blur radius changes without a wallpaper change, re-run `CLSID_D2D1GaussianBlur` on the already-uploaded GPU bitmap without re-reading or re-decoding disk files.
   - Align the overlay's wallpaper layer in WebView2 using screen coordinates (`winPos` vs monitor bounds and DPR) so the blurred wallpaper aligns behind translucent UI capsules.
2. **System signal & DWM fallback (`gg_get_system_appearance`, `gg_apply_dwm_backdrop_fallback`):**
   - Read HKCU personalization registry keys (`AppsUseLightTheme`, `EnableTransparency`, `AccentColor`) and `SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION)` to detect Light/Dark, Reduce Transparency, and Reduce Motion.
   - Keep `DwmSetWindowAttribute(DWMWA_SYSTEMBACKDROP_TYPE)` (`DWMSBT_TRANSIENTWINDOW` / `DWMSBT_NONE`) available as a per-window diagnostic toggle / fallback for cases where underlying app windows should show through behind menus or popovers.
3. **Live Native Companion Backdrop Blur (`native/src/overlay_backdrop_blur.cpp`, M5 Liquid Glass Calibration):**
   - `native-transparent` WebView2 overlays (Dock capsule and optional frosted Menu Bar) cannot sample pixels behind their own HWND via CSS `backdrop-filter`, and DWM `ACCENT_ENABLE_BLURBEHIND` / `CreateHostBackdropBrush` lose blur on unfocused `WS_EX_NOACTIVATE` windows or clip square corners.
   - Instead, each visible glass overlay spawns an STA-hosted, click-through `WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT` companion window (`blur_hwnd`) placed immediately behind `owner_hwnd` in Z-order.
   - Inside `blur_hwnd`, a child Magnification API control (`WC_MAGNIFIER`) excludes all GGShell overlay & companion HWNDs via `MagSetWindowFilterList(..., MW_FILTERMODE_EXCLUDE, ...)` so the glass never captures its own tint or specular rim.
   - A `Windows.UI.Composition` `DesktopWindowTarget` renders `Compositor::CreateBackdropBrush()` through custom C++/WinRT `IGraphicsEffectD2D1Interop` effects (`CLSID_D2D1Saturation` + `CLSID_D2D1GaussianBlur`, `D2D1_GAUSSIANBLUR_BORDER_MODE_HARD`), clipped to a `1 px`-inset `CompositionRoundedRectangleGeometry` + `CreateRoundRectRgn` capsule.
   - Adaptive refresh runs `16 ms` (`~60 Hz`) for `1500 ms` after UI/hook/drag/wheel activity, `120 ms` (`~8 Hz`) during quiet periods with active overlays, and `0 ms` (timer stopped) when overlays are hidden or Reduce Transparency is on.
   - Continuous slider & Reduce Transparency tuning matches the macOS 27 Golden Gate capture (`sigma = 7.5 / 12.5 / 22.0 px` for Clear / Medium / Opaque, saturation `1.1x`, subtle tint alpha `0.14..0.62` Light / `0.16..0.66` Dark).

## Measured Evidence (Windows 11 25H2, 1920x1080 @ 96 DPI)
- `ShellCoreS1.QueriesAppearanceMonitorsAndGpuBlurPng`: **Passed** (`0.23s` Debug, `0.25s` Release).
- `ShellCoreS2.CompanionBackdropBlurLifecycleAndInsetBounds`: **Passed** (`0.19s` Release; verifies companion `active == 1`, `1 px` inset rounded capsule geometry, hide -> `0`, and re-show -> `1`).
- Release `spike_harness.exe`:
  - Appearance: `dark=1 reduce_transparency=0 reduce_motion=0 accent=#0078d4`
  - Monitor 0 (`\\.\DISPLAY1`): `bounds=(0,0,1920,1080) work=(0,0,1920,1032) dpi=96 pos=4`
  - Cold GPU blur + 960x540 PNG encode (`304,648` bytes): `194.40 ms`
  - Warm GPU blur + 960x540 PNG encode (cached GPU bitmap): `30.78 ms`
- Live Tauri `ggshell.exe` (`shellcore` built in Release profile via `build.rs`): `24.53 ms`–`31.46 ms` end-to-end blur + PNG encode + base64 transfer; aligned blurred wallpaper verified visually in screenshot of `overlay-spike`.

## Known Limits & M1 Improvements
- Current M0 spike re-encodes the `960x540` PNG on every blur radius change (~`25–31 ms` CPU/PNG overhead). In M1, encode once per base texture / serve via custom `asset` or raw RGBA canvas/WebGL texture / stepped mip levels when dragging the continuous slider at 60/120 Hz so interactive slider scrubs never stall on PNG encoding.
- Wallpaper changes trigger cache invalidation on `WM_SETTINGCHANGE` / `SPI_SETDESKWALLPAPER` + `WM_DISPLAYCHANGE` (to be wired in M1/M2).
- `desktop.png` / underlying open windows behind the Dock are not captured in the GPU wallpaper layer (wallpaper-only optical base, supplemented by CSS backdrop/overlay tint or optional DWM Acrylic fallback).
