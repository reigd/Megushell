# Replaceable Asset Slots (M1)

No proprietary Apple fonts, logos, symbols, wallpapers, or sounds live in the repository. Brand-sensitive or swappable assets stay behind these clean slot boundaries:

- `fonts.ts`: Imports bundled offline `@fontsource-variable/inter` (OFL-1.1) and configures SF-Pro-tuned optical font features and tracking under strict Tauri CSP (`default-src 'self'`).
- `icons.tsx`: Replaceable top-left emblem (`ShellMenuEmblem`), redrawn thin-stroke status icons (`WifiStatusIcon`, `EthernetStatusIcon`, `VolumeStatusIcon`, `BatteryStatusIcon`, `ControlCenterStatusIcon`, `SpotlightStatusIcon`), and sample procedural Dock icons (`DockSampleIcon`).
- `wallpapers.ts`: Procedural Golden Gate SVG presets (`WALLPAPER_PRESETS`) with measured top/bottom luminance values for adaptive contrast; native live desktop wallpapers via `IDesktopWallpaper` plug into the same slot.
