# ADR 001 — Liquid Glass Material & Owned Wallpaper Blur (S1)

- **Status:** Accepted for M0 / M1
- **Date:** 2026-11-15
- **Files:** `native/src/appearance_and_glass.cpp`, `src-tauri/src/commands.rs`, `src/dev/OverlaySpikeApp.tsx`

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

## Measured Evidence (Windows 11 25H2, 1920x1080 @ 96 DPI)
- `ShellCoreS1.QueriesAppearanceMonitorsAndGpuBlurPng`: **Passed** (`0.23s` Debug, `0.25s` Release).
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
