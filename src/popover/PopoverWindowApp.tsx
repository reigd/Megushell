import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { MENUBAR_METRICS } from "../design/menubar.tokens";
import { DockContextMenu } from "../dock/DockContextMenu";
import { MacMenuPanel } from "../menubar/MacMenuPanel";
import { executeMenuAction } from "../menubar/menuExecutor";
import { MenuBarStatusPopover } from "../menubar/MenuBarPopovers";
import type { MenuActionDescriptor, TopMenuDefinition, TopMenuKey } from "../menubar/menuTypes";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  DockContextMenuPayload,
  DockMenuActionEvent,
  RegionRect,
  ShellPopoverPayload,
  SystemActionKind,
  SystemStatusSnapshot,
} from "../shared/ipc/types";

const FALLBACK_STATUS: SystemStatusSnapshot = {
  hasBattery: false,
  onAcPower: true,
  isCharging: false,
  batteryPercent: 100,
  batterySecondsRemaining: null,
  networkKind: "wifi",
  wifiSignal: 80,
  networkName: "",
  ipv4: "",
  volumeLevel: 0.7,
  volumeMuted: false,
  audioDevices: [],
  username: "User",
  osPrefers24h: false,
};

export function PopoverWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const store = useAppearanceStore();

  const [dockPayload, setDockPayload] = useState<DockContextMenuPayload | null>(null);
  const [shellPayload, setShellPayload] = useState<ShellPopoverPayload | null>(null);
  const [altHeld, setAltHeld] = useState(false);
  const [liveStatus, setLiveStatus] = useState<SystemStatusSnapshot>(FALLBACK_STATUS);

  const openedAtRef = useRef<number>(0);
  const statusPopoverWrapRef = useRef<HTMLDivElement | null>(null);
  const lastRectSigRef = useRef<string>("");
  const shellPayloadRef = useRef<ShellPopoverPayload | null>(null);
  shellPayloadRef.current = shellPayload;

  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  const pushClickThroughRects = useCallback(
    (rects: RegionRect[]) => {
      if (!bridge.isNative) return;
      const sig = rects.map((r) => `${r.x},${r.y},${r.width},${r.height},${r.radius}`).join("|");
      if (sig === lastRectSigRef.current) return;
      lastRectSigRef.current = sig;
      void bridge.setWindowClickThroughRects("popover", rects).catch(() => {});
    },
    [bridge]
  );

  const dismiss = useCallback(() => {
    setDockPayload(null);
    setShellPayload(null);
    void bridge.closePopoverWindow();
    void bridge.closeShellPopover();
  }, [bridge]);

  useEffect(() => {
    document.body.className = "mode-overlay";
    void store.syncFromSystem();

    let alive = true;
    let unlistenDockPayload: (() => void) | null = null;
    let unlistenShellPayload: (() => void) | null = null;
    let unlistenShellClosed: (() => void) | null = null;
    let unlistenOutsideClick: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;
    let unlistenWin: (() => void) | null = null;
    let unlistenMenuKey: (() => void) | null = null;

    void bridge
      .onDockContextMenuPayload((next) => {
        if (!alive) return;
        openedAtRef.current = performance.now();
        setShellPayload(null);
        setDockPayload(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDockPayload = fn;
      });

    void bridge
      .onShellPopoverPayload((next) => {
        if (!alive) return;
        openedAtRef.current = performance.now();
        setDockPayload(null);
        setShellPayload(next);
        setAltHeld(Boolean(next.altHeld));
        if (next.statusSnapshot) setLiveStatus(next.statusSnapshot);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShellPayload = fn;
      });

    void bridge
      .onShellPopoverClosed(() => {
        if (alive) setShellPayload(null);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenShellClosed = fn;
      });

    void bridge
      .onMenuOutsideClick(() => {
        if (alive && performance.now() - openedAtRef.current > 80) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenOutsideClick = fn;
      });

    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenSettings = fn;
      });

    void bridge
      .onMenuKey((ev) => {
        if (!alive) return;
        setAltHeld(ev.alt);
        const cur = shellPayloadRef.current;
        if (
          ev.isDown &&
          ev.vkCode === 0x1b &&
          cur &&
          cur.kind !== "menubar-menu" &&
          cur.kind !== "spotlight"
        ) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenMenuKey = fn;
      });

    void bridge
      .getPendingDockMenuPayload()
      .then((pending) => {
        if (alive && pending) {
          openedAtRef.current = performance.now();
          setDockPayload((cur) => cur ?? pending);
        }
      })
      .catch(() => {});

    void bridge
      .getPendingShellPopover()
      .then((pending) => {
        if (alive && pending) {
          openedAtRef.current = performance.now();
          setShellPayload((cur) => cur ?? pending);
          setAltHeld(Boolean(pending.altHeld));
          if (pending.statusSnapshot) setLiveStatus(pending.statusSnapshot);
        }
      })
      .catch(() => {});

    void bridge
      .onWindowEvent((ev) => {
        if (alive && ev.kind === "foreground" && performance.now() - openedAtRef.current > 180) {
          dismiss();
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenWin = fn;
      });

    return () => {
      alive = false;
      if (unlistenDockPayload) unlistenDockPayload();
      if (unlistenShellPayload) unlistenShellPayload();
      if (unlistenShellClosed) unlistenShellClosed();
      if (unlistenOutsideClick) unlistenOutsideClick();
      if (unlistenSettings) unlistenSettings();
      if (unlistenWin) unlistenWin();
      if (unlistenMenuKey) unlistenMenuKey();
    };
  }, [bridge, dismiss]);

  // Reset native click-through cache once hidden so next open always refreshes SetWindowRgn
  useEffect(() => {
    if (!dockPayload && !shellPayload) {
      lastRectSigRef.current = "";
    }
  }, [dockPayload, shellPayload]);

  // Report exact clickable bounds for right-side & Spotlight status popovers
  useEffect(() => {
    if (!shellPayload || shellPayload.kind === "menubar-menu") return;
    const el = statusPopoverWrapRef.current;
    if (!el) return;
    const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      pushClickThroughRects([
        {
          x: Math.floor(r.left * dpr),
          y: Math.floor(r.top * dpr),
          width: Math.ceil(r.width * dpr),
          height: Math.ceil(r.height * dpr),
          radius: Math.round(MENUBAR_METRICS.popoverRadius * dpr),
        },
      ]);
    };
    const raf = window.requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [liveStatus, pushClickThroughRects, shellPayload, store.showBatteryPercent]);

  const handleDockAction = (act: DockMenuActionEvent) => {
    void bridge.dispatchDockMenuAction(act).then(() => {
      setDockPayload(null);
      void bridge.closePopoverWindow();
    });
  };

  const handleShellMenuAction = useCallback(
    (action: MenuActionDescriptor) => {
      dismiss();
      void executeMenuAction(action, {
        onUpdateShellTheme: (theme) => useAppearanceStore.getState().persistShellPatch({ themePreference: theme }),
      });
    },
    [dismiss]
  );

  const handleCycleTopMenu = useCallback(
    (delta: 1 | -1) => {
      if (!shellPayload || shellPayload.kind !== "menubar-menu") return;
      const menus = (shellPayload.menuSnapshot as TopMenuDefinition[] | undefined) ?? [];
      if (menus.length === 0) return;
      const curIdx = menus.findIndex((m) => m.key === shellPayload.menuKey);
      const nextIdx = (((curIdx < 0 ? 0 : curIdx) + delta) % menus.length + menus.length) % menus.length;
      const nextMenu = menus[nextIdx];
      if (!nextMenu) return;

      const nextPayload: ShellPopoverPayload = {
        ...shellPayload,
        menuKey: nextMenu.key as TopMenuKey,
        showHelpSearch: nextMenu.key === "help",
      };
      setShellPayload(nextPayload);
      void bridge.openShellPopover(nextPayload);
      void bridge.setMenuInteractionWatch(true, nextMenu.key === "help");
    },
    [bridge, shellPayload]
  );

  // 1) M2 Dock Context Menu Popover
  if (dockPayload) {
    const dpr = dockPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const hostLeft = dockPayload._hostRect?.left ?? 0;
    const hostWidthCss = dockPayload._hostRect?.width
      ? dockPayload._hostRect.width / dpr
      : window.innerWidth || 472;
    const menuWidthCss = Math.max(236, MENUBAR_METRICS.menuMinWidth);
    const reportDockPanelRects = (
      cssRects: Array<{ left: number; top: number; width: number; height: number; radius: number }>
    ) => {
      const nativeRects: RegionRect[] = cssRects.map((r) => ({
        x: Math.max(0, Math.floor(r.left * dpr)),
        y: Math.max(0, Math.floor(r.top * dpr)),
        width: Math.ceil(r.width * dpr),
        height: Math.ceil(r.height * dpr),
        radius: Math.round(r.radius * dpr),
      }));
      pushClickThroughRects(nativeRects);
    };

    if (dockPayload.position === "bottom") {
      const anchorCssX = dockPayload._hostRect
        ? (dockPayload.anchorScreenX - hostLeft) / dpr
        : menuWidthCss / 2 + 32;
      const clampedLeft = Math.max(32, Math.min(hostWidthCss - menuWidthCss - 32, anchorCssX - menuWidthCss / 2));
      const roomOnRight = hostWidthCss - (clampedLeft + menuWidthCss);
      const shouldFlip = roomOnRight < 236;
      const boxPosStyle: React.CSSProperties = shouldFlip
        ? {
            position: "absolute",
            bottom: "36px",
            right: `${Math.max(32, roomOnRight)}px`,
          }
        : {
            position: "absolute",
            bottom: "36px",
            left: `${clampedLeft}px`,
          };

      return (
        <div
          style={{
            width: "100vw",
            height: "100vh",
            position: "relative",
            background: "transparent",
          }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) dismiss();
          }}
        >
          <div style={boxPosStyle}>
            <DockContextMenu
              payload={dockPayload}
              slider={store.liquidGlass}
              theme={effectiveTheme}
              reduceTransparency={store.reduceTransparency}
              reduceMotion={store.reduceMotion}
              backdrop={dockPayload._backdrop ?? null}
              positionMode="fixed"
              flipped={shouldFlip}
              onPanelRectsChange={reportDockPanelRects}
              onAction={handleDockAction}
              onDismiss={dismiss}
            />
          </div>
        </div>
      );
    }

    const justifyContent = dockPayload.position === "right" ? "flex-end" : "flex-start";
    const shouldFlipSide = dockPayload.position === "right";

    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent,
          padding: "28px 32px",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <DockContextMenu
          payload={dockPayload}
          slider={store.liquidGlass}
          theme={effectiveTheme}
          reduceTransparency={store.reduceTransparency}
          reduceMotion={store.reduceMotion}
          backdrop={dockPayload._backdrop ?? null}
          positionMode="fixed"
          flipped={shouldFlipSide}
          onPanelRectsChange={reportDockPanelRects}
          onAction={handleDockAction}
          onDismiss={dismiss}
        />
      </div>
    );
  }

  // 2) M3 Menu Bar Dropdown Menu + Submenu
  if (shellPayload && shellPayload.kind === "menubar-menu") {
    const allMenus = (shellPayload.menuSnapshot as TopMenuDefinition[] | undefined) ?? [];
    const activeMenu = allMenus.find((m) => m.key === shellPayload.menuKey) ?? allMenus[0];
    if (!activeMenu) return null;

    const dpr = shellPayload._hostRect?.scale || window.devicePixelRatio || 1;
    const hostLeft = shellPayload._hostRect?.left ?? 0;
    const hostWidthCss = (shellPayload._hostRect?.width ?? 760) / dpr;
    const hostHeightCss = (shellPayload._hostRect?.height ?? 600) / dpr;
    const rawAnchorCss = Math.round((shellPayload.anchorScreenX - hostLeft) / dpr);
    const panelWidthCss = activeMenu.key === "help" ? 292 : 244;
    const anchorLeftCss = Math.max(4, Math.min(hostWidthCss - panelWidthCss - 4, rawAnchorCss));
    const anchorTopCss = 4;

    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          position: "relative",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <div
          style={{
            position: "absolute",
            left: `${anchorLeftCss}px`,
            top: `${anchorTopCss}px`,
          }}
        >
          <MacMenuPanel
            menu={activeMenu}
            allMenus={allMenus}
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            reduceMotion={store.reduceMotion}
            altHeld={altHeld}
            backdrop={shellPayload._backdrop ?? null}
            anchorLeftCss={anchorLeftCss}
            anchorTopCss={anchorTopCss}
            boundsCss={{
              left: 4,
              top: 0,
              right: Math.max(260, hostWidthCss - 24),
              bottom: Math.max(240, hostHeightCss - 32),
            }}
            onAction={handleShellMenuAction}
            onDismiss={dismiss}
            onCycleTopMenu={handleCycleTopMenu}
            onPanelRectsChange={(cssRects) => {
              const nativeRects: RegionRect[] = cssRects.map((r) => ({
                x: Math.floor(r.left * dpr),
                y: Math.floor(r.top * dpr),
                width: Math.ceil(r.width * dpr),
                height: Math.ceil(r.height * dpr),
                radius: Math.round(r.radius * dpr),
              }));
              pushClickThroughRects(nativeRects);
            }}
          />
        </div>
      </div>
    );
  }

  // 3) M3 Right-Side & Spotlight Popovers (Calendar, Network, Battery, Sound, Control Center, Spotlight)
  if (shellPayload && shellPayload.kind !== "menubar-menu") {
    const isSpotlight = shellPayload.kind === "spotlight";
    const statusPosStyle: React.CSSProperties = isSpotlight
      ? {
          position: "absolute",
          left: "50%",
          transform: "translateX(-50%)",
          top: "6px",
        }
      : {
          position: "absolute",
          right: "28px",
          top: "6px",
        };

    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          position: "relative",
          background: "transparent",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        <div ref={statusPopoverWrapRef} style={statusPosStyle}>
          <MenuBarStatusPopover
            kind={shellPayload.kind}
            slider={store.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={store.reduceTransparency}
            reduceMotion={store.reduceMotion}
            backdrop={shellPayload._backdrop ?? null}
            status={liveStatus}
            settings={store.toShellSettingsDto()}
            trackedWindows={shellPayload.trackedWindows}
            recentItems={shellPayload.recentItems}
            menus={(shellPayload.menuSnapshot as TopMenuDefinition[] | undefined) ?? []}
            onVolumeChange={(level, muted) => {
              setLiveStatus((prev) => ({ ...prev, volumeLevel: level, volumeMuted: muted }));
              void bridge.setMasterVolume(level, muted);
            }}
            onUpdateShellSettings={(patch) => void store.persistShellPatch(patch)}
            onOpenSystemAction={(action: SystemActionKind) => {
              dismiss();
              void bridge.openSystemAction(action);
            }}
            onOpenMenuBarSettings={() => {
              dismiss();
              void bridge.openSettingsWindow("menubar");
            }}
            onOpenSettingsPane={(pane) => {
              dismiss();
              void bridge.openSettingsWindow(pane);
            }}
            onExecuteMenuAction={handleShellMenuAction}
            onLaunchDockTarget={(target) => {
              dismiss();
              void bridge.launchDockApp(target);
            }}
            onDismiss={dismiss}
          />
        </div>
      </div>
    );
  }

  return null;
}
