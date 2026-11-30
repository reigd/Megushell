# Design System Tokens (M1)

All numeric geometry, optical material curves, and animation parameters for GGShell live here (marked `BASELINE` until `/reference` screenshots/clips are supplied and calibrated):

- `glass.tokens.ts`: Continuous global Liquid Glass slider (`0.0 Clear` / `0.5 Medium` / `1.0 Opaque`), `Reduce Transparency` solid fallback, Light/Dark palettes, and bright-wallpaper legibility protection mapped to ReactBits `GlassSurface` props + CSS variables.
- `dock.tokens.ts`: Dock capsule geometry (`iconSize` 16–128 pt, `56/64 pt` baseline), Gaussian neighbour magnification curve, running vs background-running indicator styles.
- `menubar.tokens.ts`: 24 px Menu Bar dimensions, adaptive wallpaper-luminance text/icon ink, and Windows-to-macOS shortcut modifier glyphs (`⌃⌥⇧⌘`).
- `motion.tokens.ts`: Spring presets, bounce/poof/menu/popover timings, and `Reduce Motion` variants.
- `squircle.ts`: Continuous-corner superellipse (`n = 4.5`) SVG path generation and non-full-bleed icon glass plate classifier.
- `appearanceStore.ts`: Zustand store synchronizing system appearance from `NativeBridge` and sandbox controls.
