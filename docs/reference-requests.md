# Reference Requests for macOS 27 ("Golden Gate")

Drop captured PNG screenshots and lossless/high-bitrate 60–120 fps `.mov`/`.mp4` screen recordings into `/reference` (ignored by git).
To let us measure pixel geometry 1:1 (padding, radii, gaps, dot sizes, shadows, specular edges) and extract frame strips for motion curves, please note the display scaling (`1x` or `2x` Retina) and wallpaper used, and keep a clean desktop without extra overlapping windows when capturing.

## 1. Dock — Idle Appearance & Material (Screenshots)
1. **Dock idle at Liquid Glass slider Min / Mid (default) / Max — Light mode** (3 PNGs)
   - Over a colorful/textured wallpaper (ideally Golden Gate / default macOS 27 wallpaper) so refraction, tint, and specular top edge are visible.
2. **Dock idle at Liquid Glass slider Min / Mid (default) / Max — Dark mode** (3 PNGs)
3. **Dock idle with Reduce Transparency enabled — Light & Dark** (2 PNGs)
   - Needed to measure classic opaque Dock fill, border, and shadow.
4. **Dock on screen left / right (vertical orientation)** (2 PNGs, Light & Dark)
   - Needed to verify separator orientation, indicator dot placement, and capsule padding.
5. **Non-adapted / legacy app icon in Dock** (1 PNG)
   - Showing Tahoe/Golden Gate squircle glass plate normalization around a non-full-bleed icon.

## 2. Dock — Indicators, Labels & Menus (Screenshots)
6. **Normal running indicator vs "Running in Background" indicator** (2 PNGs)
   - Close-up of active app dot vs lighter gray background dot, plus hovering the background app to show the `"Running in Background"` hover label.
7. **Standard Dock hover label** (1 PNG)
   - Close-up showing pill glass material, corner radius, text size/weight, and vertical gap above the icon (both idle and magnified if gap changes).
8. **Dock context menu (right-click)** (3 PNGs)
   - Running app with multiple open windows (showing check mark on active window, `Options >`, `Hide`, `Quit`).
   - Same menu while holding `Option` (`Quit` -> `Force Quit`).
   - Background-only app context menu showing `"Stop Running in Background"`.
9. **Drag-out `"Remove"` badge** (1 PNG)
   - Pinned icon dragged clear of the Dock showing the `"Remove"` pill/badge before mouse release.

## 3. Dock — Motion Recordings (60 or 120 fps video)
10. **Magnification sweep** (video)
    - Pointer enters from empty desktop -> sweeps smoothly left-to-right across the full Dock -> exits upward/off. Magnification enabled at default and max sizes. Used to measure neighbour falloff curve (how many neighbours spread), capsule upward growth from fixed bottom edge, and spring settle.
11. **Launch bounce** (video)
    - Click an unlaunched app until its window opens (and/or multi-cycle bounce) to measure hop height, cycle duration, and decay curve.
12. **Attention bounce** (video)
    - Background app requesting attention (single hop / pause cadence).
13. **Hover label transition** (video)
    - Sweeping pointer across multiple adjacent icons to verify instant label switching vs fade in/out.
14. **Drag reorder & remove poof** (video)
    - Dragging an icon between neighbours (gap open/close spring) and dragging an icon out to release for the poof animation.
15. **Dock auto-hide** (video)
    - Moving pointer to bottom edge -> trigger delay -> slide-in -> leaving -> slide-out.

## 4. Menu Bar — Idle & Material (Screenshots)
16. **Menu bar idle — transparent default vs `"Show menu bar background"`** (4 PNGs)
    - Light & Dark, over both a bright sky wallpaper and a dark wallpaper (to verify adaptive text/icon luminance and top edge spacing).
17. **Menu bar right-side status icons** (2 PNGs, Light & Dark)
    - Showing redrawn macOS 27 icons: Wi-Fi, Ethernet (cable connected), Battery (with and without percentage), Sound, Control Center, Spotlight, and clock (`"Sun Nov 15  2:32 PM"` style).

## 5. Menu Bar — Menus, Popovers & Motion (Screenshots + Video)
18. **Apple menu open** (1 PNG)
    - Showing item heights, horizontal padding, separators, shortcut alignment, disabled state, and which icons remain visible vs hidden.
19. **App menu + Edit / Window menus** (3 PNGs)
    - Showing bold app name, standard shortcuts with modifier glyphs, checkmarks, and `Help` menu with its search field.
20. **Open submenu + diagonal sweep** (1 PNG + video)
    - Moving diagonally from parent item into submenu to measure hover delay and diagonal tolerance corridor.
21. **Menu open / switch / blink / fade** (60–120 fps video)
    - Click menu title -> sweep across adjacent menu bar titles -> click an item to capture the selection blink and fast fade-out.
22. **Popovers anchored under status icons** (PNGs + video)
    - Clock/Calendar popover, Sound slider popover (27.2 beta style if applicable), Wi-Fi/Control Center style popover, capturing scale + fade appear/dismiss animation and anchor arrow/gap.

## 6. System Settings Reference (Screenshots)
23. **System Settings > Appearance** (2 PNGs: Light & Dark)
    - Showing edge-to-edge sidebar, colorful sidebar icons, bold selected item, Liquid Glass slider with clear/medium/opaque notches and live preview, Auto/Light/Dark picker.
24. **System Settings > Desktop & Dock** (1 PNG)
    - Dock section layout and toggle/slider wording.
25. **System Settings > Menu Bar** (1 PNG)
    - Menu Bar section layout (`Show menu bar background`, autohide 4 options, status item visibility).
