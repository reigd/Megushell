import { describe, expect, it } from "vitest";
import {
  buildDockKeepOpenScreenRect,
  clampRectToViewport,
  evaluateDockEdgeHover,
  isCursorAtDockTriggerEdge,
  parseCssTransformTranslate,
  resolveDockHiddenState,
  stripAnchorSlideTransform,
} from "./dockAutoHide";

const MON_1X = { left: 0, top: 0, right: 1920, bottom: 1080, dpiX: 96 };
const MON_15X = { left: 1920, top: 0, right: 4480, bottom: 1440, dpiX: 144 };
const CAPSULE = { left: 660, top: 992, right: 1260, bottom: 1072 };

describe("dockAutoHide geometry & state", () => {
  it("detects trigger edge on bottom/left/right at 100% and 150% DPI and rejects other monitors", () => {
    expect(isCursorAtDockTriggerEdge({ screenX: 100, screenY: 1078 }, MON_1X, "bottom")).toBe(true);
    expect(isCursorAtDockTriggerEdge({ screenX: 100, screenY: 1075 }, MON_1X, "bottom")).toBe(false);
    expect(isCursorAtDockTriggerEdge({ screenX: 1920, screenY: 1078 }, MON_1X, "bottom")).toBe(false);

    // 150% DPI -> 5px trigger strip
    expect(isCursorAtDockTriggerEdge({ screenX: 2500, screenY: 1435 }, MON_15X, "bottom")).toBe(true);
    expect(isCursorAtDockTriggerEdge({ screenX: 2500, screenY: 1434 }, MON_15X, "bottom")).toBe(false);

    expect(isCursorAtDockTriggerEdge({ screenX: 2, screenY: 540 }, MON_1X, "left")).toBe(true);
    expect(isCursorAtDockTriggerEdge({ screenX: 4, screenY: 540 }, MON_1X, "left")).toBe(false);

    expect(isCursorAtDockTriggerEdge({ screenX: 1918, screenY: 540 }, MON_1X, "right")).toBe(true);
    expect(isCursorAtDockTriggerEdge({ screenX: 1915, screenY: 540 }, MON_1X, "right")).toBe(false);
  });

  it("evaluates exact keep-open bounds around Dock capsule, edge gap, and magnification headroom", () => {
    const keepOpenNoMag = buildDockKeepOpenScreenRect(CAPSULE, MON_1X, "bottom", 0);

    // 1. Cursor on bottom edge far left of Dock -> atTriggerEdge keeps it open
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 120, screenY: 1079 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: true, touchingDock: false, shouldStayRevealed: true });

    // 2. Cursor lifted 30px above bottom edge to the left of Dock -> hides! (old nearDockBand bug)
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 120, screenY: 1050 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: false, shouldStayRevealed: false });

    // 3. Cursor in the 8px gap directly beneath the Dock capsule -> stays open
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 900, screenY: 1075 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: true, shouldStayRevealed: true });

    // 4. Cursor on the Dock capsule -> stays open
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 900, screenY: 1020 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: true, shouldStayRevealed: true });

    // 5. Cursor lifted 15px above the Dock capsule (magnification OFF) -> hides
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 900, screenY: 977 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: false, shouldStayRevealed: false });

    // 6. Magnification ON with 36px headroom -> elevated icon stays open, further above hides
    const keepOpenMag = buildDockKeepOpenScreenRect(CAPSULE, MON_1X, "bottom", 36);
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 900, screenY: 960 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: true, shouldStayRevealed: true });
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 900, screenY: 940 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenMag,
        isInteracting: false,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: false, shouldStayRevealed: false });

    // 7. Interacting (context menu or drag) keeps Dock open regardless of cursor
    expect(
      evaluateDockEdgeHover({
        cursor: { screenX: 200, screenY: 200 },
        monitor: MON_1X,
        position: "bottom",
        dockKeepOpenRect: keepOpenNoMag,
        isInteracting: true,
      })
    ).toEqual({ atTriggerEdge: false, touchingDock: false, shouldStayRevealed: true });
  });

  it("strips anchor slide-out transforms without disturbing centering axis", () => {
    expect(parseCssTransformTranslate("none")).toEqual({ tx: 0, ty: 0 });
    expect(parseCssTransformTranslate("matrix(1, 0, 0, 1, -300, 106)")).toEqual({ tx: -300, ty: 106 });
    expect(parseCssTransformTranslate("matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,0, -106, -240, 0, 1)")).toEqual({
      tx: -106,
      ty: -240,
    });

    expect(
      stripAnchorSlideTransform(
        { left: 660, top: 258, width: 600, height: 80 },
        "matrix(1, 0, 0, 1, -300, 106)",
        "bottom"
      )
    ).toEqual({ left: 660, top: 152, width: 600, height: 80 });

    expect(
      stripAnchorSlideTransform(
        { left: -98, top: 300, width: 80, height: 500 },
        "matrix(1, 0, 0, 1, -106, -250)",
        "left"
      )
    ).toEqual({ left: 8, top: 300, width: 80, height: 500 });

    expect(
      stripAnchorSlideTransform(
        { left: 266, top: 300, width: 80, height: 500 },
        "matrix(1, 0, 0, 1, 106, -250)",
        "right"
      )
    ).toEqual({ left: 160, top: 300, width: 80, height: 500 });
  });

  it("clamps live glass rect to viewport during slide transitions", () => {
    expect(clampRectToViewport({ left: 400, top: 210, width: 600, height: 80 }, 1920, 240)).toEqual({
      left: 400,
      top: 210,
      width: 600,
      height: 30,
    });
    expect(clampRectToViewport({ left: 400, top: 236, width: 600, height: 80 }, 1920, 240)).toBeNull();
  });

  it("resolves hidden state consistently across native, embedded, D3D, drag, and menu states", () => {
    expect(
      resolveDockHiddenState({
        autoHide: false,
        isFullscreenHidden: false,
        isD3dExclusive: false,
        edgeRevealActive: false,
        autoHideVisible: false,
        isDragging: false,
        hasActiveMenu: false,
        embedded: false,
      })
    ).toBe(false);

    expect(
      resolveDockHiddenState({
        autoHide: false,
        isFullscreenHidden: true,
        isD3dExclusive: false,
        edgeRevealActive: false,
        autoHideVisible: true,
        isDragging: false,
        hasActiveMenu: false,
        embedded: false,
      })
    ).toBe(true);

    expect(
      resolveDockHiddenState({
        autoHide: false,
        isFullscreenHidden: true,
        isD3dExclusive: false,
        edgeRevealActive: true,
        autoHideVisible: false,
        isDragging: false,
        hasActiveMenu: false,
        embedded: false,
      })
    ).toBe(false);

    expect(
      resolveDockHiddenState({
        autoHide: true,
        isFullscreenHidden: true,
        isD3dExclusive: true,
        edgeRevealActive: true,
        autoHideVisible: true,
        isDragging: true,
        hasActiveMenu: true,
        embedded: false,
      })
    ).toBe(true);

    expect(
      resolveDockHiddenState({
        autoHide: false,
        isFullscreenHidden: true,
        isD3dExclusive: false,
        edgeRevealActive: false,
        autoHideVisible: false,
        isDragging: false,
        hasActiveMenu: true,
        embedded: false,
      })
    ).toBe(false);

    expect(
      resolveDockHiddenState({
        autoHide: false,
        isFullscreenHidden: true,
        isD3dExclusive: false,
        edgeRevealActive: false,
        autoHideVisible: true,
        isDragging: false,
        hasActiveMenu: false,
        embedded: true,
      })
    ).toBe(false);

    // Game overlay hotkey (Ctrl+]) force-reveals Dock even during D3D exclusive or auto-hide
    expect(
      resolveDockHiddenState({
        autoHide: true,
        isFullscreenHidden: true,
        isD3dExclusive: true,
        gameOverlayReveal: true,
        edgeRevealActive: false,
        autoHideVisible: false,
        isDragging: false,
        hasActiveMenu: false,
        embedded: false,
      })
    ).toBe(false);
  });
});
