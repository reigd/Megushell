import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { Monitor, Wifi, Maximize2 } from "lucide-react";
import { getWallpaperPreset } from "../assets/slots/wallpapers";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { DockBar } from "../dock/DockBar";
import { useDockController } from "../dock/useDockController";
import { MacMenuPanel } from "../menubar/MacMenuPanel";
import { executeMenuAction } from "../menubar/menuExecutor";
import { buildMenuBarMenus, resolveMenuBarAutohideState } from "../menubar/menuGeometry";
import { MenuBarStatusPopover, type StatusPopoverKind } from "../menubar/MenuBarPopovers";
import { MenuBarStrip, type BarTriggerKey } from "../menubar/MenuBarStrip";
import { ForceQuitDialogView, PowerConfirmDialogView } from "../menubar/SystemDialogs";
import type { MenuActionDescriptor } from "../menubar/menuTypes";
import { SettingsShellView } from "../settings/SettingsWindowApp";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  MovableStatusItemId,
  PowerDialogKind,
  RecentItemEntry,
  SettingsPaneId,
  SystemStatusSnapshot,
  TrayIconEntry,
} from "../shared/ipc/types";
import type { WorkspaceTab } from "./DevWorkspace";

const SANDBOX_FALLBACK_STATUS: SystemStatusSnapshot = {
  hasBattery: true,
  onAcPower: true,
  isCharging: true,
  batteryPercent: 87,
  batterySecondsRemaining: 14700,
  networkKind: "wifi",
  wifiSignal: 88,
  networkName: "Studio-5G",
  ipv4: "192.168.1.42",
  volumeLevel: 0.64,
  volumeMuted: false,
  audioDevices: [
    {
      id: "mock-speakers",
      name: "Mac Studio Speakers",
      isDefault: true,
      isMuted: false,
      volume: 0.64,
    },
    {
      id: "mock-headphones",
      name: "Studio Headphones (USB-C)",
      isDefault: false,
      isMuted: false,
      volume: 0.48,
    },
  ],
  username: "Alex",
  osPrefers24h: false,
  inputSourceCode: "EN",
  inputSourceName: "English (US)",
  inputSources: [
    { hkl: "0x04090409", code: "EN", name: "English (US)", isActive: true },
    { hkl: "0x04190419", code: "RU", name: "Russian", isActive: false },
  ],
  bluetoothAvailable: true,
  bluetoothEnabled: true,
  bluetoothDevices: [
    { name: "AirPods Pro", connected: true, address: "A4:83:E7:19:44:10" },
    { name: "Magic Mouse", connected: true, address: "D8:BB:2C:71:99:02" },
  ],
  brightnessSupported: true,
  brightnessPercent: 78,
  media: {
    active: true,
    playing: true,
    title: "Midnight in San Francisco",
    artist: "Golden Gate Quartet",
    app: "Music",
  },
  nearbyShareMode: 1,
};

function readInitialSandboxOverrides() {
  if (typeof window === "undefined") {
    return {
      pane: "appearance" as SettingsPaneId,
      openTrigger: null as BarTriggerKey | null,
      dialog: null as "force-quit" | PowerDialogKind | null,
      themeOverride: null as "light" | "dark" | null,
    };
  }
  const p = new URLSearchParams(window.location.search);
  const rawPane = p.get("pane");
  const pane: SettingsPaneId =
    rawPane === "dock" ||
    rawPane === "menubar" ||
    rawPane === "tray" ||
    rawPane === "customization" ||
    rawPane === "language"
      ? rawPane
      : "appearance";

  const rawTrigger = p.get("openMenu");
  const validTriggers: BarTriggerKey[] = [
    "apple",
    "app",
    "file",
    "edit",
    "view",
    "go",
    "window",
    "calendar",
    "network",
    "battery",
    "sound",
    "display",
    "bluetooth",
    "input-source",
    "tray-drawer",
    "overflow",
    "control-center",
    "spotlight",
  ];
  const openTrigger = validTriggers.includes(rawTrigger as BarTriggerKey)
    ? (rawTrigger as BarTriggerKey)
    : null;

  const rawDialog = p.get("dialog");
  const dialog: "force-quit" | PowerDialogKind | null =
    rawDialog === "force-quit"
      ? "force-quit"
      : rawDialog === "restart"
        ? "restart"
        : rawDialog === "shutdown"
          ? "shutdown"
          : rawDialog === "logoff"
            ? "logoff"
            : null;

  const rawTheme = p.get("theme");
  const themeOverride: "light" | "dark" | null =
    rawTheme === "light" ? "light" : rawTheme === "dark" ? "dark" : null;

  return { pane, openTrigger, dialog, themeOverride };
}

export function MenuBarSettingsSandboxApp({
  onSwitchTab,
}: {
  onSwitchTab: (tab: WorkspaceTab) => void;
}) {
  const bridge = useMemo(() => getNativeBridge(), []);
  const dock = useDockController({ monitorIndex: 0 });
  const appearance = useAppearanceStore();
  const initialOverrides = useMemo(() => readInitialSandboxOverrides(), []);

  const [settingsPane, setSettingsPane] = useState<SettingsPaneId>(initialOverrides.pane);
  const [status, setStatus] = useState<SystemStatusSnapshot>(SANDBOX_FALLBACK_STATUS);
  const [recentItems, setRecentItems] = useState<RecentItemEntry[]>([]);
  const [trayIcons, setTrayIcons] = useState<TrayIconEntry[]>([]);
  const [now, setNow] = useState(() => new Date());

  const [activeTrigger, setActiveTrigger] = useState<BarTriggerKey | null>(initialOverrides.openTrigger);
  const [triggerOffsetLeft, setTriggerOffsetLeft] = useState<number>(8);
  const [triggerOffsetRight, setTriggerOffsetRight] = useState<number>(12);
  const [sandboxOverflowItems, setSandboxOverflowItems] = useState<MovableStatusItemId[]>([]);
  const [sandboxOverflowTrayIcons, setSandboxOverflowTrayIcons] = useState<TrayIconEntry[]>([]);
  const [altHeld, setAltHeld] = useState(false);
  const [stageFullscreen, setStageFullscreen] = useState<"none" | "fs" | "d3d">("none");
  const [edgeHovered, setEdgeHovered] = useState(false);
  const [inlineDialog, setInlineDialog] = useState<"force-quit" | PowerDialogKind | null>(
    initialOverrides.dialog
  );
  const [nativeBarsOpen, setNativeBarsOpen] = useState(false);
  const [toast, setToast] = useState(
    "Click any Menu Bar trigger or Status icon · Edit Settings panes below for live updates"
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(1120);

  useEffect(() => {
    document.body.className = "";
    let alive = true;
    void appearance.syncFromSystem().then(() => {
      if (alive && initialOverrides.themeOverride) {
        appearance.setThemePreference(initialOverrides.themeOverride);
      }
    });
    void Promise.all([
      bridge.querySystemStatus().catch(() => SANDBOX_FALLBACK_STATUS),
      bridge.enumerateRecentItems().catch(() => []),
      bridge.enumerateTrayIcons().catch(() => []),
    ]).then(([st, rec, tray]) => {
      if (!alive) return;
      setStatus({ ...st, hasBattery: true });
      setRecentItems(rec);
      setTrayIcons(tray);
    });

    const tick = window.setInterval(() => setNow(new Date()), 1000);
    return () => {
      alive = false;
      window.clearInterval(tick);
    };
  }, [bridge, initialOverrides.themeOverride]);

  // Measure live stage width for menu bounds
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageWidth(el.clientWidth || 1120);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isStatusPopover =
    activeTrigger === "calendar" ||
    activeTrigger === "network" ||
    activeTrigger === "battery" ||
    activeTrigger === "sound" ||
    activeTrigger === "display" ||
    activeTrigger === "bluetooth" ||
    activeTrigger === "input-source" ||
    activeTrigger === "tray-drawer" ||
    activeTrigger === "overflow" ||
    activeTrigger === "control-center" ||
    activeTrigger === "spotlight";

  // Live Alt & Escape preview detection
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(true);
      if (e.key === "Escape" && isStatusPopover) setActiveTrigger(null);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [isStatusPopover]);

  const effectiveTheme = resolveEffectiveTheme(appearance.themePreference, appearance.systemDarkMode);
  const wallpaper = getWallpaperPreset(appearance.wallpaperId);
  const settings = appearance.toShellSettingsDto();

  const frontWindow = useMemo(
    () =>
      dock.windows.find((w) => w.isForeground && !w.isMinimized) ??
      dock.windows.find((w) => !w.isMinimized) ??
      null,
    [dock.windows]
  );

  const menus = useMemo(
    () =>
      buildMenuBarMenus({
        frontWindow,
        allWindows: dock.windows,
        recentItems,
        status,
        themePreference: appearance.themePreference,
        language: appearance.language,
      }),
    [appearance.language, appearance.themePreference, dock.windows, frontWindow, recentItems, status]
  );

  const autohideState = resolveMenuBarAutohideState({
    mode: appearance.menuBarAutohide,
    isFullscreen: stageFullscreen !== "none",
    isD3dExclusive: stageFullscreen === "d3d",
    isHoveredTopEdge: edgeHovered,
    isMenuOpen: activeTrigger !== null,
  });

  const activeTopMenu = !isStatusPopover && activeTrigger
    ? menus.find((m) => m.key === activeTrigger) ?? menus[0] ?? null
    : null;

  const positionTrigger = useCallback((el: HTMLButtonElement) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const sr = stageEl.getBoundingClientRect();
    const br = el.getBoundingClientRect();
    setTriggerOffsetLeft(Math.max(8, Math.round(br.left - sr.left)));
    setTriggerOffsetRight(Math.max(8, Math.round(sr.right - br.right)));
  }, []);

  // Re-align dropdown offset when initialized from URL (?openMenu=...) or cycled via keyboard
  useEffect(() => {
    if (!activeTrigger) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const btn = stageEl.querySelector<HTMLButtonElement>(`[data-trigger-key="${activeTrigger}"]`);
    if (btn) positionTrigger(btn);
  }, [activeTrigger, menus, positionTrigger]);

  const handleTriggerClick = (
    key: BarTriggerKey,
    el: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[],
    overflowTrayIcons?: TrayIconEntry[]
  ) => {
    if (activeTrigger === key) {
      setActiveTrigger(null);
      return;
    }
    if (overflowItems) setSandboxOverflowItems(overflowItems);
    if (overflowTrayIcons) setSandboxOverflowTrayIcons(overflowTrayIcons);
    positionTrigger(el);
    setActiveTrigger(key);
  };

  const handleTriggerHover = (
    key: BarTriggerKey,
    el: HTMLButtonElement,
    overflowItems?: MovableStatusItemId[]
  ) => {
    if (activeTrigger !== null && activeTrigger !== key) {
      if (overflowItems) setSandboxOverflowItems(overflowItems);
      positionTrigger(el);
      setActiveTrigger(key);
    }
  };

  const handleCycleTopMenu = (delta: 1 | -1) => {
    if (!activeTopMenu) return;
    const idx = menus.findIndex((m) => m.key === activeTopMenu.key);
    const nextIdx = (((idx < 0 ? 0 : idx) + delta) % menus.length + menus.length) % menus.length;
    const next = menus[nextIdx];
    if (next) setActiveTrigger(next.key);
  };

  const handleMenuAction = (action: MenuActionDescriptor) => {
    setActiveTrigger(null);
    void executeMenuAction(action, {
      onStatusToast: setToast,
      onUpdateShellTheme: (theme) => appearance.persistShellPatch({ themePreference: theme }),
      onOpenInlineSettings: (pane) => {
        setSettingsPane(pane);
        setToast(`Switched System Settings to ${pane}`);
      },
      onOpenInlineForceQuit: () => {
        setInlineDialog("force-quit");
        setToast("Opened Force Quit Applications dialog");
      },
      onOpenInlinePowerDialog: (kind) => {
        setInlineDialog(kind);
        setToast(`Opened ${kind} confirmation dialog (60s auto-countdown)`);
      },
    });
  };

  const cycleMockNetwork = () => {
    setStatus((prev) => {
      if (prev.networkKind === "wifi") {
        setToast("Simulated network switch: Wired Ethernet");
        return { ...prev, networkKind: "ethernet", networkName: "Ethernet (Intel I225-V)", ipv4: "192.168.1.44" };
      }
      if (prev.networkKind === "ethernet") {
        setToast("Simulated network switch: Offline");
        return { ...prev, networkKind: "offline", networkName: "Disconnected", ipv4: "" };
      }
      setToast("Simulated network switch: Wi-Fi (Studio-5G)");
      return { ...prev, networkKind: "wifi", networkName: "Studio-5G", wifiSignal: 88, ipv4: "192.168.1.42" };
    });
  };

  const toggleNativeBars = async () => {
    if (!bridge.isNative) {
      setToast("Native per-monitor Menu Bar overlay runs inside Tauri (`ggshell.exe --menubar`).");
      return;
    }
    const next = !nativeBarsOpen;
    const indices = await bridge.ensureMenuBarOverlayWindows(next, 24);
    setNativeBarsOpen(next);
    setToast(
      next
        ? `Opened native Menu Bar on monitor(s): ${indices.join(", ")}`
        : "Hidden native Menu Bar overlays"
    );
  };

  return (
    <div className={`gg-sandbox-page ${effectiveTheme === "dark" ? "gg-theme-dark" : ""}`}>
      <header className="gg-inspector-bar">
        <div className="gg-inspector-top">
          <div className="gg-brand-group">
            <div className="gg-segmented" role="tablist" aria-label="Sandbox Workspace Mode">
              <button type="button" className="gg-seg-btn is-selected" aria-selected="true" role="tab">
                M3 Menu Bar &amp; Settings
              </button>
              <button
                type="button"
                className="gg-seg-btn"
                role="tab"
                aria-selected="false"
                onClick={() => onSwitchTab("m2")}
              >
                M2 Dock (P0)
              </button>
              <button
                type="button"
                className="gg-seg-btn"
                role="tab"
                aria-selected="false"
                onClick={() => onSwitchTab("m1")}
              >
                M1 Design System
              </button>
              <button
                type="button"
                className="gg-seg-btn"
                role="tab"
                aria-selected="false"
                onClick={() => onSwitchTab("m0")}
              >
                M0 Native Spikes
              </button>
            </div>
            <div>
              <h1 className="gg-page-title">GGShell M3 · Menu Bar &amp; System Settings</h1>
              <p className="gg-page-subtitle">
                Bridge: <strong>{bridge.isNative ? "Tauri Win32 + shellcore" : "Browser Sandbox Mock"}</strong> ·{" "}
                {toast}
              </p>
            </div>
          </div>

          <div className="gg-inspector-status-pills">
            {bridge.isNative && (
              <>
                <button
                  type="button"
                  className={`gg-toggle-btn ${nativeBarsOpen ? "is-selected" : ""}`}
                  onClick={() => void toggleNativeBars()}
                >
                  <Monitor size={13} /> {nativeBarsOpen ? "Hide Native Menu Bars" : "Launch Native Menu Bars"}
                </button>
                <button
                  type="button"
                  className="gg-toggle-btn"
                  onClick={() => void bridge.openSettingsWindow(settingsPane)}
                >
                  Open Settings Window
                </button>
              </>
            )}
            <button
              type="button"
              className={`gg-toggle-btn ${altHeld ? "is-selected" : ""}`}
              onClick={() => setAltHeld((a) => !a)}
            >
              ⌥ Alt Held: {altHeld ? "On" : "Off"}
            </button>
            <button type="button" className="gg-toggle-btn" onClick={cycleMockNetwork}>
              <Wifi size={13} /> Net: {status.networkKind}
            </button>
            <button
              type="button"
              className={`gg-toggle-btn ${stageFullscreen !== "none" ? "is-selected" : ""}`}
              onClick={() =>
                setStageFullscreen((prev) =>
                  prev === "none" ? "fs" : prev === "fs" ? "d3d" : "none"
                )
              }
            >
              <Maximize2 size={13} /> Stage: {stageFullscreen === "none" ? "Desktop" : stageFullscreen === "fs" ? "Borderless FS" : "D3D Exclusive"}
            </button>
          </div>
        </div>
      </header>

      <section className="gg-section-block">
        <div className="gg-section-head">
          <h2>Interactive macOS 27 Desktop Stage</h2>
          <span className="gg-section-caption">
            Frontmost app: <strong>{frontWindow?.title ?? "Desktop / Finder"}</strong> · Auto-hide mode:{" "}
            <code>{appearance.menuBarAutohide}</code> · Top lum: {wallpaper.topLuminance.toFixed(2)}
          </span>
        </div>

        <div
          ref={stageRef}
          className="gg-stage-canvas"
          style={{
            backgroundImage: `url("${wallpaper.dataUrl}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            minHeight: 790,
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && activeTrigger) {
              setActiveTrigger(null);
            }
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relY = e.clientY - rect.top;
            if (autohideState.allowEdgeReveal && relY <= 18) {
              setEdgeHovered(true);
            } else if (relY > 36) {
              setEdgeHovered(false);
            }
          }}
        >
          <div style={{ position: "relative", zIndex: 45 }}>
            <MenuBarStrip
              menus={menus}
              settings={settings}
              theme={effectiveTheme}
              wallpaperTopLuminance={wallpaper.topLuminance}
              status={status}
              now={now}
              activeTrigger={activeTrigger}
              hiddenByAutohide={!autohideState.visible}
              forceShowBatteryInPreview
              trayIcons={trayIcons}
              onTriggerClick={handleTriggerClick}
              onTriggerHover={handleTriggerHover}
              onTrayIconInteract={(icon, action) => {
                setToast(`Tray icon: ${icon.appName || icon.tooltip} (${action})`);
              }}
              onReorderStatusItems={(nextOrder) => {
                void appearance.persistShellPatch({ statusItemOrder: nextOrder });
                setToast("Reordered Menu Bar status icons");
              }}
              onQuickVolumeStep={(delta) => {
                const base = status.volumeMuted ? 0 : status.volumeLevel;
                const next = Math.max(0, Math.min(1, Math.round((base + delta) * 20) / 20));
                const muted = next === 0;
                setStatus((prev) => ({ ...prev, volumeLevel: next, volumeMuted: muted }));
                void bridge.setMasterVolume(next, muted);
                setToast(`Output volume: ${muted ? "Muted" : `${Math.round(next * 100)}%`}`);
              }}
              onQuickBrightnessStep={(delta) => {
                const next = Math.max(0, Math.min(100, Math.round((status.brightnessPercent ?? 80) + delta)));
                setStatus((prev) => ({ ...prev, brightnessPercent: next }));
                void bridge.setDisplayBrightness(next);
                setToast(`Display brightness: ${next}%`);
              }}
              onShowDesktop={() => {
                setActiveTrigger(null);
                void bridge
                  .openSystemAction("show-desktop")
                  .then(() => bridge.enumerateWindows(false))
                  .then((wins) => {
                    const allMin = wins.length > 0 && wins.every((w) => w.isMinimized);
                    setToast(
                      allMin
                        ? "Show Desktop: minimized all open windows"
                        : "Show Desktop: restored open windows"
                    );
                  })
                  .catch(() => {});
              }}
            />

            <AnimatePresence>
              {activeTopMenu && (
                <div
                  key={`top-menu-${activeTopMenu.key}`}
                  style={{
                    position: "absolute",
                    top: 28,
                    left: Math.min(Math.max(8, triggerOffsetLeft), Math.max(8, stageWidth - 260)),
                    zIndex: 30,
                  }}
                >
                  <MacMenuPanel
                    menu={activeTopMenu}
                    allMenus={menus}
                    slider={appearance.liquidGlass}
                    theme={effectiveTheme}
                    reduceTransparency={appearance.reduceTransparency}
                    reduceMotion={appearance.reduceMotion}
                    altHeld={altHeld}
                    anchorLeftCss={Math.min(Math.max(8, triggerOffsetLeft), Math.max(8, stageWidth - 260))}
                    anchorTopCss={28}
                    boundsCss={{ left: 0, top: 28, right: stageWidth, bottom: 420 }}
                    onAction={handleMenuAction}
                    onDismiss={() => setActiveTrigger(null)}
                    onCycleTopMenu={handleCycleTopMenu}
                  />
                </div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {isStatusPopover && activeTrigger && (
                <div
                  key={`status-popover-${activeTrigger}`}
                  style={
                    activeTrigger === "spotlight"
                      ? {
                          position: "absolute",
                          top: 34,
                          left: "50%",
                          transform: "translateX(-50%)",
                          zIndex: 45,
                        }
                      : {
                          position: "absolute",
                          top: 30,
                          right: Math.min(Math.max(8, triggerOffsetRight), Math.max(8, stageWidth - 340)),
                          zIndex: 45,
                        }
                  }
                >
                  <MenuBarStatusPopover
                    kind={activeTrigger as StatusPopoverKind}
                    slider={appearance.liquidGlass}
                    theme={effectiveTheme}
                    reduceTransparency={appearance.reduceTransparency}
                    reduceMotion={appearance.reduceMotion}
                    status={status}
                    settings={settings}
                    overflowItems={sandboxOverflowItems}
                    overflowTrayIcons={sandboxOverflowTrayIcons}
                    trayIcons={trayIcons}
                    trackedWindows={dock.windows}
                    recentItems={recentItems}
                    menus={menus}
                    onVolumeChange={(level, muted) => {
                      setStatus((prev) => ({
                        ...prev,
                        volumeLevel: level,
                        volumeMuted: muted,
                      }));
                      void bridge.setMasterVolume(level, muted);
                      setToast(`Output volume: ${muted ? "Muted" : `${Math.round(level * 100)}%`}`);
                    }}
                    onSelectAudioDevice={(deviceId) => {
                      setStatus((prev) => {
                        const hit = prev.audioDevices.find((d) => d.id === deviceId);
                        return {
                          ...prev,
                          volumeLevel: hit ? hit.volume : prev.volumeLevel,
                          volumeMuted: hit ? hit.isMuted : prev.volumeMuted,
                          audioDevices: prev.audioDevices.map((d) => ({
                            ...d,
                            isDefault: d.id === deviceId,
                          })),
                        };
                      });
                      void bridge.setDefaultAudioDevice(deviceId);
                      setToast("Switched default audio output device");
                    }}
                    onBrightnessChange={(percent) => {
                      setStatus((prev) => ({ ...prev, brightnessPercent: percent }));
                      void bridge.setDisplayBrightness(percent);
                      setToast(`Display brightness: ${percent}%`);
                    }}
                    onSelectInputSource={(hkl) => {
                      setStatus((prev) => {
                        const hit = prev.inputSources?.find((s) => s.hkl === hkl);
                        return {
                          ...prev,
                          inputSourceCode: hit?.code ?? prev.inputSourceCode,
                          inputSourceName: hit?.name ?? prev.inputSourceName,
                          inputSources: (prev.inputSources ?? []).map((s) => ({
                            ...s,
                            isActive: s.hkl === hkl,
                          })),
                        };
                      });
                      void bridge.setKeyboardLayout(frontWindow?.hwnd ?? 0, hkl);
                      setActiveTrigger(null);
                      setToast("Switched keyboard input source");
                    }}
                    onMediaControl={(action) => {
                      void bridge.mediaControl(action).then(() =>
                        bridge.querySystemStatus().then((st) => setStatus((prev) => ({ ...prev, media: st.media })))
                      );
                      setToast(`Media control: ${action}`);
                    }}
                    onOpenOverflowItem={(id) => {
                      setActiveTrigger(id);
                    }}
                    onTrayIconInteract={(icon, action) => {
                      setActiveTrigger(null);
                      setToast(`Tray icon: ${icon.appName || icon.tooltip} (${action})`);
                    }}
                    onRefreshTrayIcons={() => {
                      void bridge.refreshTrayIcons();
                      setToast("Refreshed system tray icons");
                    }}
                    onUpdateShellSettings={(patch) => void appearance.persistShellPatch(patch)}
                    onOpenSystemAction={(act) => {
                      setActiveTrigger(null);
                      setToast(`Opening Windows action: ${act}`);
                      void bridge.openSystemAction(act);
                    }}
                    onOpenMenuBarSettings={() => {
                      setActiveTrigger(null);
                      setSettingsPane("menubar");
                    }}
                    onOpenSettingsPane={(pane) => {
                      setActiveTrigger(null);
                      setSettingsPane(pane);
                    }}
                    onExecuteMenuAction={handleMenuAction}
                    onLaunchDockTarget={(target) => {
                      setActiveTrigger(null);
                      void bridge.launchDockApp(target);
                      setToast(`Launching ${target.kind}`);
                    }}
                    onDismiss={() => setActiveTrigger(null)}
                  />
                </div>
              )}
            </AnimatePresence>
          </div>

          {inlineDialog && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: inlineDialog === "force-quit" ? "flex-start" : "center",
                justifyContent: "center",
                background: "rgba(10, 15, 25, 0.28)",
                zIndex: 60,
                padding: inlineDialog === "force-quit" ? "32px 16px 96px" : "28px 16px 86px",
              }}
            >
              {inlineDialog === "force-quit" ? (
                <div style={{ width: 420, height: 328 }}>
                  <ForceQuitDialogView
                    windows={dock.windows}
                    onForceQuit={(pids, label) => {
                      void bridge.terminateApp(pids, true);
                      setToast(`Force Quit sent to ${label}`);
                    }}
                    onClose={() => setInlineDialog(null)}
                  />
                </div>
              ) : (
                <div style={{ width: 440, height: 200 }}>
                  <PowerConfirmDialogView
                    kind={inlineDialog}
                    username={status.username}
                    onConfirm={() => {
                      const k = inlineDialog;
                      setInlineDialog(null);
                      setToast(`Confirmed "${k}" action safely in sandbox (OS power state unchanged)`);
                    }}
                    onCancel={() => {
                      setInlineDialog(null);
                      setToast("Cancelled power action");
                    }}
                  />
                </div>
              )}
            </div>
          )}

          <DockBar
            embedded
            entries={dock.entries}
            settings={dock.config.settings}
            slider={appearance.liquidGlass}
            theme={effectiveTheme}
            reduceTransparency={appearance.reduceTransparency}
            reduceMotion={appearance.reduceMotion}
            wallpaperLuminance={wallpaper.bottomLuminance}
            launchingSlotIds={dock.launchingSlotIds}
            flashingSlotIds={dock.flashingSlotIds}
            poofs={dock.poofs}
            isFullscreenHidden={stageFullscreen !== "none"}
            isD3dExclusive={stageFullscreen === "d3d"}
            edgeRevealActive={edgeHovered}
            activeMenu={dock.activeMenu}
            onDismissMenu={dock.dismissMenu}
            onClickSlot={(item) => void dock.clickSlot(item)}
            onOpenContextMenu={(item, ax, ay) => void dock.openContextMenu(item, ax, ay)}
            onMenuAction={(act) => void dock.handleMenuAction(act)}
            onDropFiles={(item, paths) => void dock.dropFilesOnSlot(item, paths)}
            onReorderPinned={(src, idx) => void dock.reorderPinnedSlot(src, idx)}
            onRemovePinned={(item, x, y) => void dock.removePinnedSlot(item, x, y)}
          />
        </div>
      </section>

      <section className="gg-section-block">
        <div className="gg-section-head">
          <h2>System Settings (macOS 27 P0 Panes)</h2>
          <span className="gg-section-caption">
            All controls sync live across Menu Bar, Dock, and native windows via <code>settings.json</code> /{" "}
            <code>dock.json</code>
          </span>
        </div>

        <div style={{ height: 610, width: "100%", maxWidth: 980, margin: "0 auto" }}>
          <SettingsShellView
            pane={settingsPane}
            onPaneChange={setSettingsPane}
            showTrafficLights={true}
            externalDockConfig={dock.config}
            onSaveExternalDockConfig={(nextCfg) => void bridge.saveDockConfig(nextCfg)}
            onClose={() => setToast("Close clicked in System Settings preview")}
            onMinimize={() => setToast("Minimize clicked in System Settings preview")}
          />
        </div>
      </section>
    </div>
  );
}
