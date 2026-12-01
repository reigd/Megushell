# Menu Bar — macOS 27 ("Golden Gate") Fidelity & Completion Plan

## Goal
Bring the top Menu Bar (`src/menubar/`, `src/popover/`, `src-tauri/src/menubar_commands.rs`, `native/src/menubar_shell.cpp`, `native/src/media_smtc.cpp`, `src/settings/MenuBarPane.tsx`) up to full macOS 27 Golden Gate fidelity while keeping the top bar's existing colors, tint alphas, blur sigmas, saturation, and backdrop blur pipeline untouched.

## Summary of Changes
1. **Native C++20 Telemetry & Actions (`shellcore.h`, `menubar_shell.cpp`, `media_smtc.cpp`):**
   - Fixed `audio_devices_json` schema (`isMuted`, `volume`) and added `gg_set_default_audio_device` (`IPolicyConfig`).
   - Added real keyboard input source enumeration + `gg_set_keyboard_layout` (`WM_INPUTLANGCHANGEREQUEST`).
   - Added dynamic `BluetoothAPIs.dll` radio & paired/connected device enumeration.
   - Added display brightness telemetry + `gg_set_display_brightness` (`\\.\LCD` IOCTL + `dxva2.dll` DDC/CI fallback with 30s negative cache).
   - Added WinRT SMTC Now Playing telemetry + `gg_media_control` (`media_smtc.cpp`).
   - Added macOS 26/27 `Window -> Move & Resize` tiling (`gg_window_command` codes `4..13` with DWM frame border compensation) and extra system actions (`system-info`, `keyboard-settings`, `datetime-settings`, `empty-trash`, `recents`, `utilities`).
2. **Menu Bar Strip & Redrawn Icons (`icons.tsx`, `MenuBarStrip.tsx`, `menubar.css`):**
   - Capsule pill (`999px`) hover/active backgrounds, macOS 27 right-side order (`[movable items]` + pinned `Control Center` + `Clock`).
   - Redrawn signal-aware `WifiStatusIcon`, 3-wave `VolumeStatusIcon`, color-state `BatteryStatusIcon`, `BluetoothStatusIcon`, `DisplayStatusIcon`, `OverflowStatusIcon` (`»`), and `InputSourceBadge`.
   - Native `»` overflow folding on narrow bars, `Alt+drag` horizontal reordering, scroll-wheel volume/brightness steps, and clock AM/PM + flashing colon options.
3. **Menus & Popovers (`menuGeometry.ts`, `MacMenuPanel.tsx`, `MenuBarPopovers.tsx`, `spotlightSearch.ts`, `PopoverWindowApp.tsx`):**
   - Finder-specific `Finder` / `File` / `Go` menus, categorized `Recent Items >`, `Window -> Fill / Center / Move & Resize >`, and expanded Windows app name mapping.
   - `MacGlassSlider` (pill, thin Control Center, & macOS 27.2 16-segment HUD sliders), Input Source, Bluetooth, Overflow, live-ticking Calendar, and Spotlight safe arithmetic calculator + category filters.
   - **Floating Liquid Glass Control Center (macOS 27 Golden Gate parity):** Replaced the opaque outer Control Center container with a 100% transparent 4×68px grid + floating `Edit Controls` pill + optional expandable Sound Output drawer where each tile is an independent `kind="dock"` Liquid Glass surface (`Wi-Fi`, `2×2 Now Playing`, `Bluetooth`, `Nearby Share` via `HKCU\...\CDP`, `Task View`, `Screen Mirroring`, `Dark Mode`, `Show Desktop`, `Focus`, `Display`, `Sound`, `Edit Controls`). Added multi-shape WinRT/D2D native companion blur (`gg_sync_window_backdrop_blur_rects` in `overlay_backdrop_blur.cpp`) so every rounded pill/circle blurs the real Windows desktop behind it while gaps stay transparent.
4. **Settings Parity (`MenuBarPane.tsx`):**
   - Toggles for Bluetooth, Display Brightness, Input Source, Reset Icon Order, Show AM/PM, and Flash Time Separators.
