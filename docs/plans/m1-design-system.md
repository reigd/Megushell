# M1 Plan: Design System & Liquid Glass Material

## Goal
Implement the complete GGShell design system (`src/design/*.tokens.ts`, `src/styles/tokens.css`, `src/assets/slots/*`, `src/shared/ui/*`) grounded in macOS 27 ("Golden Gate") Liquid Glass behavior and pass the M1 Gate in the sandbox: a **Dock capsule**, a **menu**, and a **popover** at **slider min / mid / max** (plus Reduce Transparency), in **Light and Dark** modes, with a `/reference` comparison status (`BASELINE` until captures are provided in `/reference`).

## Visual Direction (before coding)
- **Visual thesis**: Luminous, tactile Liquid Glass surfaces floating over sunlit and twilight Golden Gate atmospheres—high-legibility foregrounds backed by continuous-corner squircle geometry, subtle optical refraction (`GlassSurface`), and crisp 1px specular top rims without murky fog or generic neon cards.
- **Hierarchy & focal point**:
  1. Primary Live Desktop Stage (realistic Golden Gate wallpaper backdrop, interactive 24 px Menu Bar with openable Menu & Popover, centered floating Dock Capsule reacting live to slider/theme/Reduce Transparency).
  2. Direct Inspection Controls (compact Liquid Glass toolbar: continuous slider with Clear / Medium / Opaque notches, Light / Dark / Auto, Reduce Transparency, Reduce Motion, Wallpaper selector, tab toggle to M0 Native Spikes).
  3. Calibration Matrix (clean 2x4 comparison grid showing Dock capsule, Menu, and Popover across `Min (0.0 Clear)`, `Mid (0.5 Medium)`, `Max (1.0 Opaque)`, and `Reduce Transparency` in both Light and Dark skins).
- **Material tokens & type**:
  - Offline bundled `@fontsource-variable/inter` (OFL) with SF-Pro-tuned letter-spacing (`-0.015em` UI, `-0.022em` display), tabular figures (`font-variant-numeric: tabular-nums`), `-webkit-font-smoothing: antialiased`.
  - No Apple proprietary assets (`src/assets/slots/` holds replaceable menu emblem SVG, redrawn status SVG glyphs, font family registration, and procedural Golden Gate SVG/canvas wallpapers).
  - Plain CSS variables + clean modular CSS (no Tailwind, per `Agent.md` section 2).

## Planned Architecture
1. **Dependencies & ReactBits CLI**
   - Install ReactBits `GlassSurface` (`TS + CSS` variant via `shadcn` / `jsrepo` CLI per `Agent.md` section 4) into `src/shared/ui/GlassSurface/`. Fix strict TS checks and ensure unique `<svg>` filter IDs per instance (`useId()`).
   - Install `@fontsource-variable/inter` (pinned exact version) so typography works strictly offline under Tauri CSP `default-src 'self'`.
2. **Replaceable Asset Slots (`src/assets/slots/`)**
   - `fonts.ts`: imports bundled `Inter Variable` CSS and exports replaceable font-stack constants (`UI_FONT_FAMILY`, `MONO_FONT_FAMILY`).
   - `icons.tsx`: replaceable geometric Apple-menu emblem slot (`ShellMenuEmblem`) + redrawn thin-stroke macOS 27 status icons (`WifiStatusIcon`, `EthernetStatusIcon`, `BatteryStatusIcon`, `VolumeStatusIcon`, `ControlCenterStatusIcon`, `SpotlightStatusIcon`) + sample non-copyrighted placeholder Dock app icons (Finder-slot, Browser, Terminal, Music, Settings, Trash).
   - `wallpapers.ts`: procedural SVG data-URL presets (`Golden Gate Dawn`, `Golden Gate Daylight`, `Twilight Bridge`, `Midnight Bay`, `Snow Mist Light`) with measured average top/bottom luminance values for deterministic contrast calibration, plus helper to wrap Tauri native `captureBlurredWallpaper`.
3. **Token Modules (`src/design/`)**
   - `glass.tokens.ts`: `resolveGlassMaterial(options)` + `resolveGlassSliderNotch(value)` computing continuous `0..1` (`Clear=0`, `Medium=0.5`, `Opaque=1`) parameters for `GlassSurface` (`distortionScale`, `blur`, `saturation`, `brightness`, `opacity`, `backgroundOpacity`), frosted fill, specular rim highlight, edge shadow, and contrast scrim—plus hard opaque overrides when `reduceTransparency` is enabled.
   - `dock.tokens.ts`: `BASELINE` Dock metrics (`iconSize = 64`, `minIconSize = 16`, `maxIconSize = 128`, capsule padding/radius/gap, indicator dot sizes, separator width, hover pill padding, vertical margin) plus pure magnification falloff curve helpers (`computeDockMagnificationScale`) for Vitest & M2 reuse.
   - `menubar.tokens.ts`: `BASELINE` Menu Bar metrics (`height = 24`, item padding, dropdown width/radius/row-height, popover padding/radius, Windows shortcut glyph mapper `formatShortcutGlyphs`), plus `resolveAdaptiveForeground(luminance)` ensuring >= 4.5:1 contrast.
   - `motion.tokens.ts`: `BASELINE` spring configs, animation durations, easings, launch/attention bounce keyframes, poof, blink/fade, popover spring, slider/theme transition tokens, and `Reduce Motion` zero-bounce/instant fallback variants.
   - `squircle.ts`: superellipse SVG clip path generator (`generateSquirclePath`, `buildSquircleClipPath`) and non-full-bleed icon normalization decision (`needsIconGlassPlate`).
4. **Reusable Shared UI (`src/shared/ui/`) & Zustand Appearance Store**
   - `src/design/appearanceStore.ts`: Zustand store holding `liquidGlass` (`0..1`, default `0.5`), `themeMode` (`"auto" | "light" | "dark"`), `reduceTransparency`, `reduceMotion`, `showMenuBarBackground`, `dockIconSize`, `dockMagnification`, `wallpaperId`, plus helper to sync from `NativeBridge.getSystemAppearance()`.
   - `LiquidGlassSurface.tsx`: wrapper around ReactBits `GlassSurface` binding `resolveGlassMaterial`, CSS custom properties, specular highlight border, optional `useFallbackSolid` / `Reduce Transparency` path, and clean nested layout.
   - `SquircleFrame.tsx`: continuous-corner frame + normalized Dock app icon plate.
   - `GlassDockCapsule.tsx`: M1 preview Dock capsule (supports light/dark, slider min/mid/max, Reduce Transparency, normal & background-running dots, Trash & Finder slot, optional hover pill).
   - `GlassMenuBarPreview.tsx` & `GlassMenuDropdown.tsx`: M1 preview Menu Bar + macOS-style menu dropdown (bold app name, symbols hidden by default except semantic ones, right-aligned macOS modifier glyphs, disabled item, separator, submenu arrow, blink-and-fade click feedback).
   - `GlassPopoverPreview.tsx`: M1 preview popover anchored under status icon with spring scale + fade entrance (`AnimatePresence` + `motion`).
5. **Sandbox Integration (`src/dev/DesignSystemSandboxApp.tsx`)**
   - Default view tab in `SandboxApp`: `"M1 Design System"` alongside `"M0 Native Spikes"`.
   - Top live interactive stage + compact glass inspector + Light/Dark Min/Mid/Max comparison matrix + Baseline/Reference marker banner (`BASELINE — waiting for /reference screenshots`).

## Verification Plan
- **Vitest (`src/design/*.test.ts`)**: verify slider min/mid/max & Reduce Transparency resolution, adaptive contrast threshold, magnification falloff monotonicity/bounds, Windows-to-macOS shortcut glyph formatting, and squircle SVG path invariants.
- **Typecheck & Build**: `pnpm typecheck`, `pnpm build:web`.
- **Visual & Layout Audit (`shot.mjs` + `layout-audit.js`)**: serve `pnpm dev:web` and capture `1440x900` screenshots in Light and Dark modes, interactive slider Min (`0.0`), Mid (`0.5`), Max (`1.0`), Reduce Transparency ON, and open Menu/Popover states; run `layout-audit.js` and visually inspect every image with `read_file`, fixing any overlap, clip, spacing, or contrast issue before finishing.
- **Native Tauri Smoke Test**: build & run `ggshell` locally (dev or `--no-bundle` check if binary touched) to verify Inter font, SVG displacement filters, CSP compliance (`0` console errors), and live native blurred wallpaper inside M1 Sandbox.
- **Docs**: update `docs/fidelity.md`, `docs/perf.md`, and `docs/status.md`, then stop and report M1 in Russian.
