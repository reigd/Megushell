# macOS 27 / iOS 27 Liquid Glass Jelly Opening Animations

## Goal
Give every Menu Bar dropdown menu, cascading submenu, right-side status popover (Control Center, Calendar, Spotlight, Network, Sound, Input Source, Battery, Display, Bluetooth, Overflow), Dock context menu, and preview surface the signature macOS 27 ("Golden Gate") / iOS 27 Liquid Glass jelly spring opening animation — synchronized 1:1 between WebView2 (`motion/react`) and the native Windows D3D11/DirectComposition companion glass surface (`GGShellBackdropBlurWnd`).

## Root Causes Addressed
1. `MacMenuPanel` and `MenuBarStatusPopover` previously stripped scale/translate springs in `native-transparent` mode, leaving only a short opacity fade (`0.06s` / `0.11s`).
2. Sandbox mode used an overdamped/critically-damped `popoverAppear` (`430 / 30 / 0.8`) or fast `easeOut` micro-scale (`0.985 -> 1` in `0.06s`) without trigger-anchored `transformOrigin` or anisotropic liquid squash-and-stretch (`scaleX` vs `scaleY`).
3. `PopoverWindowApp` started animations while the `popover` HWND was still cloaked (`DWMWA_CLOAK = 1`), and `<MacMenuPanel>` / `<MenuBarStatusPopover>` lacked remount keys on menu/popover switches.
4. `LiquidGlassD3D11Runtime::play_open_animation` only animated opacity before uncloak and did not apply synchronized DirectComposition `ScaleX`, `ScaleY`, and `OffsetY` spring curves.

## Design
- **Single source of truth (`src/design/motion.tokens.ts`):**
  - Underdamped anisotropic jelly springs (`popoverAppear`, `popoverJellyX`, `menuJellyX`, `menuJellyY`, `submenuAppear`) with damping ratios ~`0.48–0.56` (~`12–17%` overshoot, settling smoothly by ~`0.56s`) and fast ease-out opacity ramps (`0.11s` / `0.13s`).
  - Shared `buildJellyOpenTransition` (for `motion/react`) and `resolveJellyNativeOpenAnim` (for native DirectComposition).
  - Full `reduceMotion` fallback: instant scale `1`, calm `0.08s` opacity fade.
- **Untransformed Bounds (`src/menubar/menuGeometry.ts`):**
  - `getUntransformedViewportRect` reads `offsetLeft`/`offsetTop`/`offsetWidth`/`offsetHeight` (falling back to `getBoundingClientRect()` if `0` in jsdom) so `SetWindowRgn` and native blur rects always target full `100%` bounds even while parked at initial `scale(0.78, 0.68)`.
- **Synchronized Native Reveal (`native/` + `src-tauri/` + `PopoverWindowApp.tsx`):**
  - While `DWMWA_CLOAK` is set, companion blur parks hidden (`opacity = 0`, identity transform) and React holds `<motion.div>` at `initial` via `openReady={false}`.
  - Once `syncWindowBackdropBlurRects` finishes and `revealPopoverWindow(seq, openAnim)` runs, Rust uncloaks `popover` and invokes `gg_play_window_backdrop_open_animation`, committing DirectComposition Hermite cubic spring segments (`IDCompositionScaleTransform` + `IDCompositionTranslateTransform` + `IDCompositionEffectGroup`) simultaneously with React setting `openReady = true`.
  - Swapchain padding in `compute_companion_alloc_bounds` expands to `max(48, max(w, h) / 14)` so overshoot never clips.

## Verification Plan
- Vitest (`src/design/designTokens.test.ts`, `src/menubar/ControlCenter.test.tsx`)
- CMake Release build & CTest (`eval_damped_spring` analytical invariants + `gg_play_window_backdrop_open_animation` lifecycle)
- Rust `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- Headless Chrome live animation sampling (`0..500 ms`) & `layout-audit.js` on `pnpm dev:web`, plus Reduce Motion check
- `pnpm tauri build --no-bundle`


## Pass 2 Addendum — Heavy Slow-Settle Forward Springs & Reverse-Jelly Close

1. **Weighted Forward Springs (`src/design/motion.tokens.ts`, `native/src/liquid_glass_d3d11.cpp`)**:
   - Increased mass and lowered stiffness so post-overshoot rebound settles with physical weight (`popoverAppear: 240 / 16.2 / 1.25`, `popoverJellyX: 275 / 18.8 / 1.15`, `menuJellyY: 280 / 17.8 / 1.15`, `menuJellyX: 320 / 20.5 / 1.08`, `submenuAppear: 310 / 19.2 / 1.08`, native DirectComposition `kSpringDurationSec = 0.82s`).
2. **Synchronized Reverse-Jelly Shrink & Fade-Out Close**:
   - Added `easings.jellyClose`, `buildJellyCloseTransition`, and `resolveJellyNativeCloseAnim` (`popover` `0.22s` scale `0.80 / 0.66`, `y: -8`, `0.19s` opacity; `menu` `0.21s` scale `0.84 / 0.72`, `y: -7`, `0.18s` opacity; flat `0.08s` fade under `Reduce Motion`).
   - Added `GgBackdropCloseAnim`, `eval_cubic_bezier`, `gg_play_window_backdrop_close_animation`, `begin_close_shell_popover`, and `request_close_shell_popover` with immediate hook/hit-test disarm, `expected_seq` race guards, and `AnimatePresence` exit transitions across menus, cascading submenus, all 10 status popovers, Dock context menus, and sandbox previews.
3. **Pass 2 Verification**:
   - `pnpm typecheck`, `pnpm test` (`13` files, `91/91`), `pnpm build:web`, CMake/CTest (`30/30`), `cargo clippy --all-targets -- -D warnings` + `cargo test` (`18/18`), headless Chrome open/close curve sampling (`0` console errors; weighted open peaks at `~254-403ms`, `13-14` reverse-jelly close frames before unmount), and `pnpm tauri build --no-bundle`.
