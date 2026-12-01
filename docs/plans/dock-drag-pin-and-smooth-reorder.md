# Plan: macOS 27 Golden Gate Dock Drag-to-Pin (No Launch), Smooth Expand/Shrink, and Smooth Horizontal Reordering

## Overview
Implement authentic macOS 27 ("Golden Gate") Dock behaviors:
1. **External Drag-to-Pin Without Launching:** Dropping `.exe`, `.lnk`, `.appref-ms`, or `.url` shortcuts onto the Dock pins them directly into the persistent pinned zone at the hovered gap without launching the app or falling back to "open file with app". Non-app files (`.pdf`, `.txt`, `.png`, etc.) continue to trigger file-drop opening on target icons.
2. **Smooth Physics-Driven Expand/Shrink (1:1 Native Backdrop Blur Sync):** Pinning, unpinning, dragging an app over the Dock, or dragging a pinned icon clear to Remove drives critically-damped springs (`MOTION_SPRINGS.dockCapsuleResize`, `dockDragGap`) and FLIP transitions so the capsule glass backing and native `GGShellBackdropBlurWnd` companion blur expand and shrink smoothly without jumps.
3. **Rail-Guided Smooth Horizontal Reordering:** Dragging an icon horizontally along the Dock without lifting keeps it planted on the Dock rail (`railCrossDeadzonePx` / `railCrossDamping`) while adjacent icons and separators slide smoothly via GPU `translate3d` transforms (`MOTION_SPRINGS.dockDragReorder`) with hysteresis against boundary oscillation.

## Architecture & Edge Cases
- **Native C++ (`shellcore`):** `gg_inspect_drop_path` resolves `.lnk` (`IShellLinkW` + `PKEY_AppUserModel_ID`), `.exe`, `.appref-ms`, and `.url` (`[InternetShortcut]`) while rejecting bare Explorer, directories, missing files, and documents; `window_overlay.cpp` + `menu_keyboard_hook.cpp` distinguish internal Dock drags (`internal_drag_active`) from external Explorer/Desktop OLE drags so `WS_EX_TRANSPARENT` restores immediately on drag-leave.
- **Rust IPC (`src-tauri`):** `inspect_drop_paths` runs in `spawn_blocking`, caps batches to 16 paths, resolves 256 px PNG icons (preferring `.lnk`/`.url` icon sources), and emits `ResolvedDropAppDto`.
- **Frontend (`src/dock/`):** `DockBar` eliminates `.gg-dock-drag-gap` DOM spacer reflows and uses unified per-slot/capsule springs + FLIP snapshots across `entries` updates, preserving magnification, arch lift, hover pill continuity, and Reduce Motion variants.
