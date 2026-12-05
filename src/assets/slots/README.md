# Replaceable Asset Slots (M1)

No proprietary Apple fonts, logos, symbols, wallpapers, or sounds live in the repository. Brand-sensitive or swappable assets stay behind these clean slot boundaries:

- `fonts.ts`: Imports bundled offline `@fontsource-variable/inter` (OFL-1.1) and configures SF-Pro-tuned optical font features and tracking under strict Tauri CSP (`default-src 'self'`).
- `icons.tsx`: Replaceable top-left emblem (`ShellMenuEmblem`), redrawn thin-stroke status icons (`WifiStatusIcon`, `EthernetStatusIcon`, `VolumeStatusIcon`, `BatteryStatusIcon`, `ControlCenterStatusIcon`, `SpotlightStatusIcon`), and Dock icons (`DockSampleIcon`, with the Finder slot backed by `finder/` and the Trash slot backed by `trash/`).
- `finder/`: Replaceable macOS 27 Golden Gate Finder icon (`finder.png`, 512×512 PNG with cleaned transparent corners).
- `trash/`: Replaceable macOS 27 Golden Gate frosted Liquid Glass Trash slot (`trash-empty.svg`, `trash-full.svg`) sourced from the open-source `vinceliuice/MacTahoe-icon-theme` (GPL-3.0).
- `wallpapers.ts`: Procedural Golden Gate SVG presets (`WALLPAPER_PRESETS`) with measured top/bottom luminance values for adaptive contrast; native live desktop wallpapers via `IDesktopWallpaper` plug into the same slot.
