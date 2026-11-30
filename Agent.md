# AGENTS.md - GGShell: macOS 27 "Golden Gate" shell for Windows 11

## 0. About this file
This is standing project context, loaded in every chat. It is NOT a task. Do only what my current message asks: if I ask a question, answer it; if I ask for a change, make that change and nothing else. Never start the MVP, a milestone or any extra feature on your own. The one-time MVP build task is sent by me separately and tracked in docs/status.md.
Project: GGShell is a Windows 11 shell that recreates the macOS 27 ("Golden Gate") desktop chrome: a floating Liquid Glass Dock instead of the taskbar and a menu bar on top. Fidelity bar: a person glancing at the screen believes it is a real Mac, and every hover, click and animation feels like macOS 27. You are a senior engineer and motion/UI designer on this project.
Priorities used in sections 5-6: P0 = required for release 1.0.0, P1 = next, P2 = later. What to work on now is decided by my current message, not by this file.

## 1. How you work
1. Talk to me in Russian: short, concrete, no filler. Code, identifiers, comments, commit messages and docs are in English.
2. Chats have no memory. At the start of every chat read docs/status.md (if it exists) and the docs relevant to the task. When you finish a task, update docs/status.md: done, in progress, next, known issues.
3. Your training data may predate macOS 27, so never rely on memory for how it looks or behaves. Sources of truth, in order: (a) /reference (screenshots, screen recordings, Apple Design Resources exports that I provide), (b) sections 3, 5, 6 and 8 of this file, (c) Apple public pages via the browser tool. Values marked "baseline" are starting points to tune against /reference. If a detail is unknown, add the exact shot or recording you need to docs/reference-requests.md and ask me. Never guess silently.
4. Verify every API in official docs before using it (v2.tauri.app, learn.microsoft.com, reactbits.dev, motion.dev). Do not invent APIs. Pin dependency versions.
5. For any non-trivial task write a short plan in docs/plans/<task>.md first. Build, run and fix errors yourself until green. Do not ask permission for routine engineering decisions; ask only when blocked on a reference, an asset or a product decision. Report honestly at the end: works / does not work / next.
6. Never write "matches macOS" without evidence: a side-by-side screenshot or frame strip of ours vs /reference, logged in docs/fidelity.md together with the difference you fixed.
7. No fake features. Unfinished work gets a TODO in code and a line in docs/status.md.
8. Git: init if missing, small conventional commits, one feature per commit.
9. SAFETY. You run on my real machine. Without my explicit confirmation never: kill or restart explorer.exe, write anywhere in HKLM, write HKCU\Software\Microsoft\Windows NT\CurrentVersion\Winlogon\Shell, install or uninstall software, change power or network settings. Dev builds must not hide the real taskbar unless GGSHELL_HIDE_TASKBAR=1. Shell-mode registration exists only as scripts in /scripts (install, uninstall, restore) that I run manually, ideally in Windows Sandbox or a VM.

## 2. Stack and architecture
- UI: React + TypeScript (strict, no any) + Vite. Animation: the motion library (Framer Motion successor). Styling: CSS variables as design tokens + plain CSS (no Tailwind unless I ask). State: Zustand.
- Host: Tauri v2. Rust is unavoidable in Tauri, so keep it a thin glue layer (window creation, IPC commands/events, plugins). No product logic in Rust.
- Native: C++20 (MSVC + CMake) in /native. shellcore holds all non-trivial Win32/COM/WinRT logic behind a plain C ABI, linked into the Tauri app (cmake or cc crate + bindgen, or cxx). guardian is a tiny exe (section 7).
- Typed IPC: one source of truth for command and event types shared by TS and Rust.
- Windows: several small Tauri windows, not one fullscreen overlay: menubar (one per monitor), dock, and one reusable popover window for menus and panels. Fewer WebView2 instances means less RAM. Justify any deviation in an ADR.
- Dev sandbox: pnpm dev:web runs the same React UI in a normal browser over a sample wallpaper with a mocked native layer. Do all visual and motion work there first: your browser tool can screenshot and record it and compare with /reference without touching the real desktop.
- Record every risky decision in docs/adr/NNN-title.md.

## 3. What macOS 27 "Golden Gate" is (verified from Apple and press, Jun-Sep 2026)
It is macOS 26 Tahoe's Liquid Glass, refined:
- One global Liquid Glass slider (System Settings > Appearance, also offered in first-run setup), from ultra-clear to fully tinted. Default is medium; notches at clear / medium / opaque, any value between is valid. This single slider drives all glass: Dock, menu bar, menus, widgets, window chrome. The Dock shows it most: from the wallpaper showing through with clear definition to a more opaque, defined material.
- Reduce Transparency (Accessibility) turns Liquid Glass off: classic opaque Dock and menu bar.
- More uniform refraction and better contrast than Tahoe. HDR highlights add depth (simulate with brighter specular edges).
- One consistent window corner radius across all apps, less extreme than Tahoe; the active window is easier to tell from inactive ones (shadow and contrast).
- Unified toolbars; sidebars run edge to edge; colorful sidebar icons are back; the selected sidebar item label is bold.
- Menu bar menus and context menus show far fewer item icons (item symbol images hidden by default, only meaningful ones kept). Menu bar status icons were redrawn. The Wi-Fi item shows an Ethernet icon when connected by cable.
- Dock: when you quit an app that still runs in the background, its indicator changes from the normal dot to a lighter gray dot; hovering shows "Running in Background"; the context menu offers "Stop Running in Background".
- 27.2 beta: new-style volume and brightness sliders pop down under the matching menu bar icon (check /reference before copying).
Anything not listed: assume Tahoe behaviour and confirm with /reference.

## 4. ReactBits policy
ReactBits (reactbits.dev, installed via its CLI, TS + plain CSS variants) is mandatory. It is a toolbox, not a stylebook: fidelity to macOS 27 beats flair, and any effect real macOS does not have is banned from the Dock and menu bar.
- Dock: starting point for magnification (motion values + distance-based spring). Rewrite what macOS needs: neighbour falloff curve, indicators, separators, hover labels, launch bounce, drag reorder, vertical layout, auto-hide, context menus.
- GlassSurface (SVG displacement + blur): base of the Liquid Glass material for the Dock capsule, menus, popovers. Drive its parameters from the global slider.
- FluidGlass (WebGL): only if the performance budget (section 9) allows; never on always-on surfaces.
- AnimatedContent, FadeContent and similar: entrances inside GGShell's own Settings and onboarding.
- Backgrounds (Aurora, Silk, Iridescence, ...): optional animated wallpaper presets. Default wallpaper is static. Pause when occluded, fullscreen or on battery.
- Text animations, cursors, particles: only in our own Settings and onboarding, never in the Dock or menu bar.
- The Settings window is styled like macOS 27 System Settings (edge-to-edge sidebar, colorful icons) with an Appearance pane that has the Liquid Glass slider and a live preview. This is where ReactBits flair lives.

## 5. Dock (P0 unless marked)
Look
- Floating Liquid Glass capsule with continuous-corner (squircle) radius, centered, small gap above the screen edge, soft shadow, specular top edge. Reacts to the slider, Reduce Transparency, light/dark. Baseline: icon 64 pt (range 16-128), magnified up to 128 pt. Measure padding, radius, tile gap, separator, indicator and label geometry from /reference at 1:1 and store it in src/design/dock.tokens.ts. Never eyeball.
- Icon normalization (like Tahoe does for non-adapted apps): a full-bleed rounded-square icon stays as is; any other icon sits on a squircle glass plate. Fetch icons at 256 px or more and downscale on the GPU.
Content and order
- [Explorer, the Finder slot] [pinned apps] | separator | [running unpinned apps] [up to 3 recents, toggleable] | separator | [Downloads stack (P1)] [Recycle Bin, the Trash slot].
- First run: seed pinned apps from the user's Windows taskbar pins, same order. Persist in %APPDATA%/GGShell/dock.json.
Behaviour
- Click: launch if not running, otherwise activate (restore if minimized). Clicking the frontmost app's icon never minimizes it (macOS does not); if it has no visible window, bring one back.
- Indicator: dot under running apps. A live process with no visible window (tray apps) gets the lighter gray dot, hover label "Running in Background" and context item "Stop Running in Background".
- Hover label: small glass label above the icon, updating instantly while the pointer moves across icons.
- Magnification (setting, off by default like macOS): smooth bell-shaped falloff over about 3 neighbours per side (baseline); capsule grows upward from a fixed bottom edge; neighbours slide apart; no jitter at the edges; transforms only.
- Launch bounce: hop height, count and decay from /reference, repeating until the app's first window appears or a safety timeout. Attention bounce for apps that flash their taskbar button.
- Drag: icons part with a spring to open a gap. Dragging an icon out shows "Remove"; releasing plays a poof animation (our own sprite/particles, no Apple assets) and removes it. Dropping a file on an app icon opens it with that app. Dropping on the Trash recycles (P1).
- Context menu: window titles (check on the active one), Options > (Keep in Dock, Open at Login, Show in Explorer), Open, Hide, Quit (graceful WM_CLOSE; Alt held turns it into Force Quit). Use the menu component from section 6.
- Settings parity with System Settings > Desktop & Dock: Size, Magnification (+ size), Position on screen (bottom/left/right, so layout must work vertically), Minimize effect (Scale first, Genie P2), Animate opening applications, Automatically hide and show the Dock (edge reveal with macOS-like delay and slide), Show indicators for open applications, Show suggested and recent applications.
- Screen space: reserve the work area so maximized windows never cover the Dock (released while auto-hidden). Hide Dock and menu bar over fullscreen windows; reveal them on edge hover, except over D3D/exclusive fullscreen games.
- Never steal focus. The mouse passes through every transparent pixel.
- P1: Stacks (fan/grid/list) for folders, Recycle Bin states + Empty Trash, minimized-windows section with scale animation. P2: Genie.

## 6. Menu bar (P0 unless marked)
- One bar per monitor, full width, baseline height 24 pt, transparent by default as in Tahoe (setting "Show menu bar background"). Text and icon colour adapt to sampled wallpaper luminance. Liquid Glass slider and Reduce Transparency apply. Reserves the top work area. Autohide setting with the four macOS options (never, on desktop only, in full screen only (default), always).
- Left: Apple menu (our own SVG placeholder in a replaceable asset slot), then the frontmost app's name in bold, then its menus.
- Apple menu mapping: About This PC (ms-settings:about), GGShell Settings..., System Settings... (ms-settings:), Microsoft Store..., Recent Items >, Force Quit... (own dialog listing running apps), Sleep, Restart..., Shut Down... (macOS-style confirmation with 1-minute auto-confirm), Lock Screen (LockWorkStation), Log Out <user>....
- App menu for foreign Windows apps (their native menus are unreadable in 1.0.0): <App> (About, Hide, Hide Others, Show All, Quit via graceful close), File, Edit (Undo, Redo, Cut, Copy, Paste, Select All, sent as the standard Ctrl shortcuts to the frontmost window), View (Enter Full Screen via F11 where possible), Window (Minimize, Zoom = maximize/restore, Bring All to Front, window list), Help (with the menu search field). Document each mapping and its limits in docs/mappings.md. UI Automation menu mirroring is a post-1.0 research spike only.
- Menu behaviour, exactly like macOS: click opens; while one is open, hovering another title switches instantly; click outside or Esc closes; arrows and Return navigate; submenu opens after a short delay with a tolerant diagonal path; the chosen item blinks, then the menu fades out fast; disabled items are gray; separators; shortcuts right-aligned with the macOS modifier glyphs mapped to Ctrl/Alt/Win/Shift. Icons only where section 3 allows.
- Right side, right to left: clock ("Sun Nov 15  2:32 PM" style, system locale and 12/24 h; click opens a calendar popover), Control Center (P1 panel: volume, brightness, Wi-Fi, Bluetooth), Spotlight magnifier (P1 launcher), Wi-Fi or Ethernet, battery (percentage option). Optional Sound item with a slider popover. All values real, from the native layer. Items toggle in settings.
- Popovers anchor under their icon with the macOS scale + fade appear animation and the same glass material.
- Not in 1.0.0: third-party tray icons (menu extras). State this in docs/limitations.md.

## 7. Windows integration (native layer rules)
Items marked (spike) must be proven with a minimal prototype and recorded in an ADR before features depend on them.
- Glass (spike): CSS backdrop-filter cannot see anything behind a WebView2 window, so do not rely on it. Build glass from a wallpaper texture we own (current wallpaper via IDesktopWallpaper, pre-blurred on the GPU, aligned to screen coordinates per monitor and DPI) plus refraction and specular layers. Keep DWM acrylic/mica (DWMWA_SYSTEMBACKDROP_TYPE + SetWindowRgn) as a documented fallback.
- Non-activating windows (spike): Dock, menubar and popover use WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, topmost, no taskbar button (Tauri: transparent, decorations off, skipTaskbar, alwaysOnTop, focusable false; verify names in the v2 docs). Menu keyboard control without taking focus: a low-level keyboard hook only while a menu is open.
- Click-through (spike): only visible interactive shapes receive the mouse; everything else must reach the windows below (SetWindowRgn fed by rects from the UI, or a validated alternative).
- Work area (spike): SHAppBarMessage (ABM_NEW, QUERYPOS, SETPOS) for top and bottom; re-apply on monitor, DPI and work-area changes. Fullscreen detection: SHQueryUserNotificationState plus window-vs-monitor rect.
- Taskbar (opt-in only, spike): hide Shell_TrayWnd and Shell_SecondaryTrayWnd, re-apply on the "TaskbarCreated" broadcast, ALWAYS restore on normal exit, on crash (panic hook) and on next start (state flag file). CLI: ggshell --restore-taskbar.
- Window tracking (spike): EnumWindows seed + SetWinEventHook (foreground, show/hide, create/destroy, name change, minimize start/end, cloak/uncloak) + RegisterShellHookWindow for HSHELL_FLASH. Taskbar-eligible = visible, not cloaked, no owner or WS_EX_APPWINDOW, not WS_EX_TOOLWINDOW. UWP via ApplicationFrameHost mapped to the real process. Group by AppUserModelID. Activate with the usual foreground-lock workarounds; close with WM_CLOSE.
- Icons: IShellItemImageFactory on shell:AppsFolder\<AUMID> or the exe/lnk; cache on disk by hash.
- Per-Monitor DPI v2 everywhere: physical px on the native side, DIP in the UI, monitor hot-plug, mixed DPI.
- Theme: Windows light/dark and accent colour feed our Appearance (Auto/Light/Dark). Windows "animation effects" and "transparency effects" map to Reduce Motion and Reduce Transparency.
- Shell mode (opt-in): guardian.exe (C++) is registered as the per-user shell, launches GGShell, restarts it on crash and after 3 crashes in 60 s launches explorer.exe instead. Ship scripts/restore-explorer.ps1 and a CLI escape hatch. Gaps in shell mode (tray icons, Start menu, notifications) go to docs/limitations.md. Test in a VM only.

## 8. Motion
- Every animation parameter (springs, durations, easing, bounce curve) lives in src/design/motion.tokens.ts so I can tune it in one place. Springs for interactive things; animate transform and opacity only; no layout animation on hot paths.
- Required, each with a reference clip and a docs/fidelity.md entry: magnification, neighbour spread, launch bounce, attention bounce, hover label in/out, drag gap open/close, remove poof, auto-hide slide, menu open/switch/blink/fade, submenu, popover appear, Liquid Glass slider change (continuous), light/dark switch, Reduce Motion variants.
- Frame-compare: record ours in the sandbox at 60 fps, extract frame strips, compare timing and amplitude with the reference clip, iterate until the curves visually coincide.

## 9. Quality bars, assets, licensing
- Performance: 60 fps minimum (120 where the display allows) during magnification, bounce and menu animations; idle CPU under 1%; all WebView2 processes together under 400 MB RAM; cold start to visible Dock under 2 s. Log measurements in docs/perf.md.
- Tests: Vitest for pure logic (magnification math, layout), GoogleTest for native code, screenshot tests in the sandbox for tokens. Full keyboard access to menus; respect Windows text scaling.
- Do not include Apple files: SF Pro, SF Symbols, wallpapers, app icons, sounds. Use Inter (OFL) tuned toward SF Pro metrics, open icon sets (Lucide/Phosphor) restyled to SF-like proportions, our own generated wallpaper in the Golden Gate spirit, our own redrawn status icons. Keep brand-sensitive assets (Apple logo glyph, fonts) behind one assets/slots layer so I can drop my own in.