import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MOTION_TIMINGS } from "../design/motion.tokens";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  BackgroundAppProcess,
  DockContextMenuPayload,
  DockMenuActionEvent,
  DockPersistedConfig,
  DockPinRecord,
  DockRecentRecord,
  DockSettingsState,
  ResolvedDropApp,
  TrackedWindow,
} from "../shared/ipc/types";
import {
  buildContextMenuPayload,
  buildDockEntries,
  canonicalAppKey,
  decideDockClickAction,
  deriveAppNameFromPath,
  isExplorerExecutable,
  isExplorerWindow,
  matchesExactPinRecord,
  matchesPinIdentity,
  recordRecentApp,
  reorderPinnedList,
} from "./dockLayout";
import type { DockRenderEntry, DockSlotItem, PoofParticleBurst } from "./dockTypes";

const DEFAULT_DOCK_CONFIG: DockPersistedConfig = {
  version: 2,
  pinnedApps: [],
  recentApps: [],
  settings: {
    iconSize: 64,
    magnificationEnabled: true,
    magnifiedSize: 104,
    position: "bottom",
    minimizeEffect: "scale",
    animateOpeningApplications: true,
    autoHide: false,
    showIndicators: true,
    showSuggestedAndRecentApps: true,
  },
};

export interface DockControllerResult {
  ready: boolean;
  config: DockPersistedConfig;
  entries: DockRenderEntry[];
  windows: TrackedWindow[];
  backgroundProcesses: BackgroundAppProcess[];
  launchingSlotIds: ReadonlySet<string>;
  flashingSlotIds: ReadonlySet<string>;
  poofs: readonly PoofParticleBurst[];
  isTrueFullscreen: boolean;
  isFullscreenHidden: boolean;
  isMaximized: boolean;
  isD3dExclusive: boolean;
  isContextMenuOpen: boolean;
  activeMenu: DockContextMenuPayload | null;
  trashHasItems: boolean;
  dismissMenu: () => void;
  refreshRuntime: () => Promise<void>;
  updateSettings: (patch: Partial<DockSettingsState>) => Promise<void>;
  clickSlot: (item: DockSlotItem) => Promise<void>;
  dropFilesOnSlot: (item: DockSlotItem, files: string[]) => Promise<void>;
  openContextMenu: (item: DockSlotItem, anchorScreenX: number, anchorScreenY: number) => Promise<void>;
  handleMenuAction: (action: DockMenuActionEvent) => Promise<void>;
  reorderPinnedSlot: (sourceSlotId: string, targetPinnedIndex: number) => Promise<void>;
  pinExternalApps: (apps: ResolvedDropApp[], targetPinnedIndex: number) => Promise<void>;
  removePinnedSlot: (
    item: DockSlotItem,
    poofX: number,
    poofY: number,
    skipLocalPoof?: boolean
  ) => Promise<void>;
  spawnPoof: (x: number, y: number) => void;
  toggleMockFlash: (hwnd: number) => void;
  setSimulatedFullscreen: (fullscreen: boolean, d3d?: boolean) => void;
  setSimulatedTrashFull: (full: boolean) => void;
}

export function useDockController(options?: {
  monitorIndex?: number;
  onBeforeSwitchApp?: () => Promise<void> | void;
}): DockControllerResult {
  const monitorIndex = options?.monitorIndex ?? 0;
  const onBeforeSwitchAppRef = useRef(options?.onBeforeSwitchApp);
  onBeforeSwitchAppRef.current = options?.onBeforeSwitchApp;
  const bridge = useMemo(() => getNativeBridge(), []);

  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<DockPersistedConfig>(DEFAULT_DOCK_CONFIG);
  const [windows, setWindows] = useState<TrackedWindow[]>([]);
  const [backgroundProcesses, setBackgroundProcesses] = useState<BackgroundAppProcess[]>([]);
  const [launchingSlotIds, setLaunchingSlotIds] = useState<Set<string>>(() => new Set());
  const [poofs, setPoofs] = useState<PoofParticleBurst[]>([]);
  const [activeMenu, setActiveMenu] = useState<DockContextMenuPayload | null>(null);
  const [nativeContextMenuOpen, setNativeContextMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isD3dExclusive, setIsD3dExclusive] = useState(false);
  const [simulatedFs, setSimulatedFs] = useState<{ fs: boolean; d3d: boolean }>({
    fs: false,
    d3d: false,
  });
  const [iconCache, setIconCache] = useState<
    Map<string, { iconDataUrl: string | null; iconFullBleed: boolean }>
  >(() => new Map());
  const [trashHasItems, setTrashHasItems] = useState(false);

  const configRef = useRef(config);
  configRef.current = config;
  const iconCacheRef = useRef(iconCache);
  iconCacheRef.current = iconCache;
  const trashHasItemsRef = useRef(trashHasItems);
  trashHasItemsRef.current = trashHasItems;
  const entriesRef = useRef<DockRenderEntry[]>([]);
  const launchTimeoutsRef = useRef<Map<string, number>>(new Map());
  const prevUnpinnedRunningRef = useRef<Map<string, DockPinRecord>>(new Map());
  const pendingIconFetchRef = useRef<Set<string>>(new Set());
  const runtimeSigRef = useRef<string>("");
  const fsStateRef = useRef<{ fs: boolean; max: boolean; d3d: boolean }>({
    fs: false,
    max: false,
    d3d: false,
  });
  const poofSerialRef = useRef(0);
  const mockFlashOverridesRef = useRef<Set<number>>(new Set());

  const persistConfig = useCallback(
    async (next: DockPersistedConfig) => {
      configRef.current = next;
      setConfig(next);
      await bridge.saveDockConfig(next);
    },
    [bridge]
  );

  const clearLaunchBounce = useCallback((slotId: string) => {
    const timer = launchTimeoutsRef.current.get(slotId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      launchTimeoutsRef.current.delete(slotId);
    }
    setLaunchingSlotIds((prev) => {
      if (!prev.has(slotId)) return prev;
      const copy = new Set(prev);
      copy.delete(slotId);
      return copy;
    });
  }, []);

  const startLaunchBounce = useCallback(
    (slotId: string) => {
      if (!configRef.current.settings.animateOpeningApplications) return;
      const existing = launchTimeoutsRef.current.get(slotId);
      if (existing !== undefined) window.clearTimeout(existing);
      setLaunchingSlotIds((prev) => {
        const copy = new Set(prev);
        copy.add(slotId);
        return copy;
      });
      const timer = window.setTimeout(() => {
        launchTimeoutsRef.current.delete(slotId);
        setLaunchingSlotIds((prev) => {
          if (!prev.has(slotId)) return prev;
          const copy = new Set(prev);
          copy.delete(slotId);
          return copy;
        });
      }, MOTION_TIMINGS.dockLaunchBounce.safetyTimeoutMs);
      launchTimeoutsRef.current.set(slotId, timer);
    },
    []
  );

  const ensureIconsResolved = useCallback(
    async (cfg: DockPersistedConfig, wins: TrackedWindow[]) => {
      if (!bridge.isNative) return;
      const knownIcons = iconCacheRef.current;
      const targets: Array<{ exePath: string; aumid: string; key: string }> = [];
      for (const pin of cfg.pinnedApps) {
        const k = canonicalAppKey(pin.exePath, pin.aumid);
        if (k && !pin.iconDataUrl && !knownIcons.has(k) && !pendingIconFetchRef.current.has(k)) {
          targets.push({ exePath: pin.exePath, aumid: pin.aumid, key: k });
        }
      }
      for (const rec of cfg.recentApps) {
        const k = canonicalAppKey(rec.exePath, rec.aumid);
        if (k && !rec.iconDataUrl && !knownIcons.has(k) && !pendingIconFetchRef.current.has(k)) {
          targets.push({ exePath: rec.exePath, aumid: rec.aumid, key: k });
        }
      }
      for (const w of wins) {
        const k = canonicalAppKey(w.exePath, w.aumid);
        if (k && !w.iconDataUrl && !knownIcons.has(k) && !pendingIconFetchRef.current.has(k)) {
          targets.push({ exePath: w.exePath, aumid: w.aumid, key: k });
        }
      }
      if (targets.length === 0) return;

      for (const t of targets) pendingIconFetchRef.current.add(t.key);
      const updates: Array<[string, { iconDataUrl: string | null; iconFullBleed: boolean }]> = [];
      await Promise.all(
        targets.map(async (t) => {
          try {
            const res = await bridge.resolveIconPreview(t.exePath, t.aumid);
            updates.push([t.key, res]);
          } catch {
            updates.push([t.key, { iconDataUrl: null, iconFullBleed: false }]);
          }
        })
      );
      if (updates.length > 0) {
        setIconCache((prev) => {
          const next = new Map(prev);
          for (const [k, v] of updates) {
            next.set(k, v);
          }
          iconCacheRef.current = next;
          return next;
        });
      }
    },
    [bridge]
  );

  const applyRuntimeSnapshot = useCallback(
    async (
      cfg: DockPersistedConfig,
      winsRaw: TrackedWindow[],
      bg: BackgroundAppProcess[],
      resolveIconsAsync: boolean
    ) => {
      const knownIcons = iconCacheRef.current;
      const discoveredIcons: Array<[string, { iconDataUrl: string | null; iconFullBleed: boolean }]> = [];
      const wins = winsRaw.map((w) => {
        const k = canonicalAppKey(w.exePath, w.aumid);
        if (k && w.iconDataUrl && !knownIcons.has(k)) {
          discoveredIcons.push([k, { iconDataUrl: w.iconDataUrl, iconFullBleed: Boolean(w.iconFullBleed) }]);
        }
        const cached = k ? knownIcons.get(k) : undefined;
        const iconDataUrl = w.iconDataUrl ?? cached?.iconDataUrl ?? null;
        return {
          ...w,
          iconDataUrl,
          iconFullBleed: w.iconDataUrl ? Boolean(w.iconFullBleed) : Boolean(cached?.iconFullBleed ?? w.iconFullBleed),
          isFlashing: bridge.isNative
            ? w.isFlashing
            : w.isFlashing || mockFlashOverridesRef.current.has(w.hwnd),
        };
      });

      if (discoveredIcons.length > 0) {
        setIconCache((prev) => {
          const next = new Map(prev);
          for (const [k, v] of discoveredIcons) {
            next.set(k, v);
          }
          iconCacheRef.current = next;
          return next;
        });
      }

      const runtimeSig = `${wins
        .map(
          (w) =>
            `${w.hwnd}:${w.pid}:${w.isMinimized ? 1 : 0}:${w.isForeground ? 1 : 0}:${w.isFlashing ? 1 : 0}:${w.title}:${w.iconDataUrl ? 1 : 0}`
        )
        .join("|")}#${bg.map((b) => `${b.pid}:${b.exePath}:${b.name}`).join("|")}`;
      const runtimeChanged = runtimeSig !== runtimeSigRef.current;
      runtimeSigRef.current = runtimeSig;

      if (runtimeChanged) {
        setWindows(wins);
        setBackgroundProcesses(bg);
      }

      // Track unpinned apps closing so we can record up to 3 Recent Apps cleanly
      const nextUnpinnedRunning = new Map<string, DockPinRecord>();
      for (const w of wins) {
        if (isExplorerWindow(w)) continue;
        const isPinned = cfg.pinnedApps.some((p) => matchesPinIdentity(p, w.exePath, w.aumid));
        if (isPinned) continue;
        const key = canonicalAppKey(w.exePath, w.aumid);
        if (!key) continue;
        if (!nextUnpinnedRunning.has(key)) {
          nextUnpinnedRunning.set(key, {
            id: key,
            label: deriveAppNameFromPath(w.exePath, w.aumid, w.title),
            exePath: w.exePath,
            aumid: w.aumid,
            args: "",
            iconDataUrl: w.iconDataUrl ?? undefined,
            iconFullBleed: Boolean(w.iconFullBleed),
          });
        }
      }

      let updatedRecents: DockRecentRecord[] | null = null;
      for (const [key, prevApp] of prevUnpinnedRunningRef.current.entries()) {
        if (!nextUnpinnedRunning.has(key)) {
          const currentRecents = updatedRecents ?? cfg.recentApps;
          updatedRecents = recordRecentApp(currentRecents, prevApp, Date.now());
        }
      }
      prevUnpinnedRunningRef.current = nextUnpinnedRunning;

      if (updatedRecents) {
        await persistConfig({ ...cfg, recentApps: updatedRecents });
      }

      if (resolveIconsAsync) {
        void ensureIconsResolved(cfg, wins);
      }

      // Stop launch bounce once a matching window is observed
      setLaunchingSlotIds((prev) => {
        if (prev.size === 0) return prev;
        let changed = false;
        const copy = new Set(prev);
        for (const entry of entriesRef.current) {
          if (entry.type !== "item") continue;
          if (copy.has(entry.item.slotId) && entry.item.windows.length > 0) {
            copy.delete(entry.item.slotId);
            const timer = launchTimeoutsRef.current.get(entry.item.slotId);
            if (timer !== undefined) {
              window.clearTimeout(timer);
              launchTimeoutsRef.current.delete(entry.item.slotId);
            }
            changed = true;
          }
        }
        return changed ? copy : prev;
      });
    },
    [bridge.isNative, ensureIconsResolved, persistConfig]
  );

  const refreshRecycleBin = useCallback(async () => {
    const rb = await bridge.getRecycleBinState().catch(() => null);
    if (rb && rb.hasItems !== trashHasItemsRef.current) {
      trashHasItemsRef.current = rb.hasItems;
      setTrashHasItems(rb.hasItems);
    }
    return rb;
  }, [bridge]);

  const refreshRuntime = useCallback(
    async (forceIcons = false) => {
      const [winsRaw, bg] = await Promise.all([
        bridge.enumerateWindows(forceIcons),
        bridge.enumerateBackgroundApps(),
      ]);
      await applyRuntimeSnapshot(configRef.current, winsRaw, bg, true);
    },
    [applyRuntimeSnapshot, bridge]
  );

  useEffect(() => {
    let alive = true;
    const init = async () => {
      try {
        const [cfg, winsFast, bg, rb] = await Promise.all([
          bridge.loadDockConfig(),
          bridge.enumerateWindows(false),
          bridge.enumerateBackgroundApps(),
          bridge.getRecycleBinState().catch(() => null),
        ]);
        if (!alive) return;
        configRef.current = cfg;
        setConfig(cfg);
        if (rb) {
          trashHasItemsRef.current = rb.hasItems;
          setTrashHasItems(rb.hasItems);
        }
        await applyRuntimeSnapshot(cfg, winsFast, bg, false);
        if (!alive) return;
        setReady(true);
        void ensureIconsResolved(cfg, winsFast);
        void refreshRuntime(true);
      } catch {
        if (alive) setReady(true);
      }
    };
    void init();
    return () => {
      alive = false;
    };
  }, [applyRuntimeSnapshot, bridge, ensureIconsResolved, refreshRuntime]);

  useEffect(() => {
    let unlistenWin: (() => void) | null = null;
    let unlistenDockCfg: (() => void) | null = null;
    let unlistenPopoverClosed: (() => void) | null = null;
    let unlistenRecycleBin: (() => void) | null = null;
    let eventDebounceTimer: number | null = null;
    let fsDebounceTimer: number | null = null;
    let alive = true;

    const checkFullscreenState = () => {
      if (!bridge.isNative) return;
      void bridge
        .getFullscreenState(monitorIndex)
        .then((fs) => {
          if (!alive) return;
          const prev = fsStateRef.current;
          if (
            prev.fs !== fs.isFullscreen ||
            prev.max !== fs.isMaximized ||
            prev.d3d !== fs.isD3dExclusive
          ) {
            fsStateRef.current = {
              fs: fs.isFullscreen,
              max: fs.isMaximized,
              d3d: fs.isD3dExclusive,
            };
            setIsFullscreen(fs.isFullscreen);
            setIsMaximized(fs.isMaximized);
            setIsD3dExclusive(fs.isD3dExclusive);
          }
        })
        .catch(() => {});
    };

    checkFullscreenState();

    void bridge
      .onWindowEvent((ev) => {
        if (!alive || ev.kind === "input-lang") return;
        if (bridge.isNative) {
          if (fsDebounceTimer !== null) {
            window.clearTimeout(fsDebounceTimer);
          }
          fsDebounceTimer = window.setTimeout(() => {
            fsDebounceTimer = null;
            if (alive) checkFullscreenState();
          }, 60);
        }
        if (ev.kind === "layout") {
          return;
        }
        if (eventDebounceTimer !== null) {
          window.clearTimeout(eventDebounceTimer);
        }
        eventDebounceTimer = window.setTimeout(() => {
          eventDebounceTimer = null;
          if (alive) {
            void refreshRuntime(false);
            if (bridge.isNative) void refreshRecycleBin();
          }
        }, 150);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenWin = fn;
      });

    void bridge
      .onDockConfigChanged((nextCfg) => {
        if (!alive) return;
        configRef.current = nextCfg;
        setConfig(nextCfg);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenDockCfg = fn;
      });

    void bridge
      .onShellPopoverClosed(() => {
        if (alive) setNativeContextMenuOpen(false);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenPopoverClosed = fn;
      });

    void bridge
      .onRecycleBinChanged((rb) => {
        if (!alive) return;
        if (rb.hasItems !== trashHasItemsRef.current) {
          trashHasItemsRef.current = rb.hasItems;
          setTrashHasItems(rb.hasItems);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenRecycleBin = fn;
      });

    const reconcileTimer = window.setInterval(() => {
      void refreshRuntime(false);
      if (bridge.isNative) void refreshRecycleBin();
    }, 12000);

    const recyclePollTimer = bridge.isNative
      ? window.setInterval(() => {
          void refreshRecycleBin();
        }, 2500)
      : null;

    const fsTimer = bridge.isNative
      ? window.setInterval(() => {
          checkFullscreenState();
        }, 750)
      : null;

    return () => {
      alive = false;
      if (eventDebounceTimer !== null) window.clearTimeout(eventDebounceTimer);
      if (fsDebounceTimer !== null) window.clearTimeout(fsDebounceTimer);
      if (unlistenWin) unlistenWin();
      if (unlistenDockCfg) unlistenDockCfg();
      if (unlistenPopoverClosed) unlistenPopoverClosed();
      if (unlistenRecycleBin) unlistenRecycleBin();
      window.clearInterval(reconcileTimer);
      if (recyclePollTimer !== null) window.clearInterval(recyclePollTimer);
      if (fsTimer !== null) window.clearInterval(fsTimer);
    };
  }, [bridge, monitorIndex, refreshRecycleBin, refreshRuntime]);

  const entries = useMemo(() => {
    const built = buildDockEntries({
      config,
      windows,
      backgroundProcesses,
      iconCache,
      trashFull: trashHasItems,
    });
    entriesRef.current = built;
    return built;
  }, [backgroundProcesses, config, iconCache, trashHasItems, windows]);

  // Stop any launch bounce as soon as windows populate in `entries`
  useEffect(() => {
    for (const entry of entries) {
      if (entry.type === "item" && launchingSlotIds.has(entry.item.slotId) && entry.item.windows.length > 0) {
        clearLaunchBounce(entry.item.slotId);
      }
    }
  }, [clearLaunchBounce, entries, launchingSlotIds]);

  const flashingSlotIds = useMemo(() => {
    const set = new Set<string>();
    for (const entry of entries) {
      if (entry.type === "item" && entry.item.isFlashing && !entry.item.isForeground) {
        set.add(entry.item.slotId);
      }
    }
    return set;
  }, [entries]);

  const spawnPoof = useCallback((x: number, y: number) => {
    const id = ++poofSerialRef.current;
    setPoofs((prev) => [...prev, { id, x, y }]);
    window.setTimeout(() => {
      setPoofs((prev) => prev.filter((p) => p.id !== id));
    }, MOTION_TIMINGS.dockRemovePoof.durationMs + 80);
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<DockSettingsState>) => {
      const curr = configRef.current;
      const next: DockPersistedConfig = {
        ...curr,
        settings: { ...curr.settings, ...patch },
      };
      await persistConfig(next);
    },
    [persistConfig]
  );

  const clickSlot = useCallback(
    async (item: DockSlotItem) => {
      const action = decideDockClickAction(item);
      if (action.type === "noop") return;
      await onBeforeSwitchAppRef.current?.();
      if (action.type === "activate") {
        await bridge.activateWindow(action.hwnd);
        await refreshRuntime();
        return;
      }
      if (item.kind === "app") {
        startLaunchBounce(item.slotId);
      }
      await bridge.launchDockApp({
        kind: item.kind,
        exePath: item.exePath,
        aumid: item.aumid,
        args: item.args,
      });
      await refreshRuntime();
    },
    [bridge, refreshRuntime, startLaunchBounce]
  );

  const dropFilesOnSlot = useCallback(
    async (item: DockSlotItem, files: string[]) => {
      if (files.length === 0 || item.kind === "trash") return;
      await onBeforeSwitchAppRef.current?.();
      if (item.kind === "app" && item.windows.length === 0) {
        startLaunchBounce(item.slotId);
      }
      await bridge.launchDockApp({
        kind: item.kind,
        exePath: item.exePath,
        aumid: item.aumid,
        args: item.args,
        openFiles: files,
      });
      await refreshRuntime();
    },
    [bridge, refreshRuntime, startLaunchBounce]
  );

  const dismissMenu = useCallback(() => {
    setActiveMenu(null);
    setNativeContextMenuOpen(false);
    if (bridge.isNative) {
      void bridge.closePopoverWindow();
    }
  }, [bridge]);

  const handleMenuAction = useCallback(
    async (ev: DockMenuActionEvent) => {
      const slotEntry = entriesRef.current.find(
        (e) => e.type === "item" && e.item.slotId === ev.slotId
      );
      if (!slotEntry || slotEntry.type !== "item") return;
      const item = slotEntry.item;

      if (ev.action === "activate-window" && ev.hwnd !== undefined) {
        await onBeforeSwitchAppRef.current?.();
        await bridge.activateWindow(ev.hwnd);
        await refreshRuntime();
        return;
      }
      if (ev.action === "open" || ev.action === "open-trash") {
        await onBeforeSwitchAppRef.current?.();
        if (item.kind === "app" && item.windows.length === 0) {
          startLaunchBounce(item.slotId);
        }
        await bridge.launchDockApp({
          kind: item.kind,
          exePath: item.exePath,
          aumid: item.aumid,
          args: item.args,
        });
        await refreshRuntime();
        return;
      }
      if (ev.action === "empty-trash") {
        await onBeforeSwitchAppRef.current?.();
        const nextState = await bridge.emptyRecycleBin();
        trashHasItemsRef.current = nextState.hasItems;
        setTrashHasItems(nextState.hasItems);
        return;
      }
      if (ev.action === "hide") {
        await bridge.hideAppWindows(item.windows.map((w) => w.hwnd));
        await refreshRuntime();
        return;
      }
      if (ev.action === "quit") {
        for (const w of item.windows) {
          await bridge.closeWindow(w.hwnd);
        }
        await refreshRuntime();
        return;
      }
      if (ev.action === "force-quit" || ev.action === "stop-background") {
        await bridge.terminateApp(item.pids, true);
        await refreshRuntime();
        return;
      }
      if (ev.action === "show-in-explorer") {
        await onBeforeSwitchAppRef.current?.();
        if (item.exePath) await bridge.showInExplorer(item.exePath);
        return;
      }
      if (ev.action === "toggle-open-at-login") {
        const current = await bridge.getOpenAtLogin(item.slotId, item.exePath, item.aumid);
        await bridge.setOpenAtLogin(item.slotId, item.exePath, item.aumid, item.args, !current);
        return;
      }
      if (ev.action === "remove-recent") {
        const curr = configRef.current;
        const nextRecents = curr.recentApps.filter(
          (r) =>
            `recent:${r.id}` !== item.slotId &&
            !matchesPinIdentity(r, item.exePath, item.aumid)
        );
        if (nextRecents.length !== curr.recentApps.length) {
          await persistConfig({ ...curr, recentApps: nextRecents });
        }
        return;
      }
      if (ev.action === "toggle-pin") {
        const curr = configRef.current;
        if (item.isPinned) {
          const nextPinned = curr.pinnedApps.filter(
            (p) => !matchesPinIdentity(p, item.exePath, item.aumid)
          );
          await persistConfig({ ...curr, pinnedApps: nextPinned });
        } else {
          const newPin: DockPinRecord = {
            id: canonicalAppKey(item.exePath, item.aumid) || `pin-${Date.now()}`,
            label: item.label,
            exePath: item.exePath,
            aumid: item.aumid,
            args: item.args,
            iconKey: item.iconKey,
            iconDataUrl: item.iconDataUrl,
            iconFullBleed: item.iconFullBleed,
          };
          const nextRecents = curr.recentApps.filter(
            (r) => !matchesPinIdentity(r, item.exePath, item.aumid)
          );
          await persistConfig({
            ...curr,
            pinnedApps: [...curr.pinnedApps, newPin],
            recentApps: nextRecents,
          });
        }
      }
    },
    [bridge, persistConfig, refreshRuntime, startLaunchBounce]
  );

  useEffect(() => {
    if (!bridge.isNative) return;
    let alive = true;
    let unlisten: (() => void) | null = null;
    void bridge
      .onDockMenuAction((act) => {
        if (alive) {
          setActiveMenu(null);
          setNativeContextMenuOpen(false);
          void handleMenuAction(act);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });
    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, [bridge, handleMenuAction]);

  const openContextMenu = useCallback(
    async (item: DockSlotItem, anchorScreenX: number, anchorScreenY: number) => {
      const openAtLogin =
        item.kind === "app"
          ? await bridge.getOpenAtLogin(item.slotId, item.exePath, item.aumid).catch(() => false)
          : false;
      let menuItem = item;
      if (item.kind === "trash") {
        if (bridge.isNative) {
          const rb = await refreshRecycleBin();
          if (rb) {
            menuItem = { ...item, trashFull: rb.hasItems };
          }
        } else {
          menuItem = { ...item, trashFull: trashHasItemsRef.current };
        }
      }
      const payload = buildContextMenuPayload(
        menuItem,
        openAtLogin,
        anchorScreenX,
        anchorScreenY,
        configRef.current.settings.position
      );
      if (bridge.isNative) {
        await bridge.openDockContextMenuPopover(payload);
        setNativeContextMenuOpen(true);
      } else {
        setActiveMenu(payload);
      }
    },
    [bridge, refreshRecycleBin]
  );

  const reorderPinnedSlot = useCallback(
    async (sourceSlotId: string, targetPinnedIndex: number) => {
      const curr = configRef.current;
      if (sourceSlotId.startsWith("pin:")) {
        const pinId = sourceSlotId.slice(4);
        const fromIdx = curr.pinnedApps.findIndex((p) => p.id === pinId);
        if (fromIdx < 0) return;
        const nextPinned = reorderPinnedList(curr.pinnedApps, fromIdx, targetPinnedIndex);
        if (nextPinned !== curr.pinnedApps) {
          await persistConfig({ ...curr, pinnedApps: nextPinned });
        }
        return;
      }

      // Pinning a running or recent unpinned app by dragging into pinned zone
      const entry = entriesRef.current.find((e) => e.type === "item" && e.item.slotId === sourceSlotId);
      if (!entry || entry.type !== "item" || entry.item.kind !== "app") return;
      const src = entry.item;
      const clampedIdx = Math.max(0, Math.min(curr.pinnedApps.length, targetPinnedIndex));
      const newPin: DockPinRecord = {
        id: canonicalAppKey(src.exePath, src.aumid) || `pin-${Date.now()}`,
        label: src.label,
        exePath: src.exePath,
        aumid: src.aumid,
        args: src.args,
        iconKey: src.iconKey,
        iconDataUrl: src.iconDataUrl,
        iconFullBleed: src.iconFullBleed,
      };
      const nextPinned = [...curr.pinnedApps];
      nextPinned.splice(clampedIdx, 0, newPin);
      const nextRecents = curr.recentApps.filter(
        (r) => !matchesPinIdentity(r, src.exePath, src.aumid)
      );
      await persistConfig({ ...curr, pinnedApps: nextPinned, recentApps: nextRecents });
    },
    [persistConfig]
  );

  const pinExternalApps = useCallback(
    async (apps: ResolvedDropApp[], targetPinnedIndex: number) => {
      if (apps.length === 0) return;
      const curr = configRef.current;
      const newPins: DockPinRecord[] = [];
      const iconUpdates: Array<[string, { iconDataUrl: string | null; iconFullBleed: boolean }]> = [];

      for (const app of apps) {
        if (!app.isPinnableApp) continue;
        if (!app.exePath.trim() && !app.aumid.trim()) continue;
        if (isExplorerExecutable(app.exePath, app.args)) continue;

        const candidate: DockPinRecord = {
          id: app.id || canonicalAppKey(app.exePath, app.aumid) || `pin-${Date.now()}-${newPins.length}`,
          label: app.label || deriveAppNameFromPath(app.exePath, app.aumid, ""),
          exePath: app.exePath,
          aumid: app.aumid,
          args: app.args,
          iconKey: app.iconKey,
          iconDataUrl: app.iconDataUrl ?? undefined,
          iconFullBleed: app.iconFullBleed,
        };
        const alreadyPinned =
          curr.pinnedApps.some((p) => matchesExactPinRecord(p, candidate)) ||
          newPins.some((p) => matchesExactPinRecord(p, candidate));
        if (alreadyPinned) continue;

        // Avoid pin id collisions if two shortcuts share the same label/exe hash
        if (
          curr.pinnedApps.some((p) => p.id === candidate.id) ||
          newPins.some((p) => p.id === candidate.id)
        ) {
          candidate.id = `${candidate.id}-${Date.now().toString(36)}-${newPins.length}`;
        }

        newPins.push(candidate);
        const key = canonicalAppKey(candidate.exePath, candidate.aumid);
        if (key && candidate.iconDataUrl) {
          iconUpdates.push([
            key,
            { iconDataUrl: candidate.iconDataUrl, iconFullBleed: candidate.iconFullBleed },
          ]);
        }
      }

      if (newPins.length === 0) return;

      if (iconUpdates.length > 0) {
        setIconCache((prev) => {
          const next = new Map(prev);
          for (const [k, v] of iconUpdates) next.set(k, v);
          iconCacheRef.current = next;
          return next;
        });
      }

      const clampedIdx = Math.max(0, Math.min(curr.pinnedApps.length, targetPinnedIndex));
      const nextPinned = [...curr.pinnedApps];
      nextPinned.splice(clampedIdx, 0, ...newPins);
      const nextRecents = curr.recentApps.filter(
        (r) => !newPins.some((p) => matchesPinIdentity(p, r.exePath, r.aumid))
      );
      const nextConfig: DockPersistedConfig = {
        ...curr,
        pinnedApps: nextPinned,
        recentApps: nextRecents,
      };
      await persistConfig(nextConfig);
      if (newPins.some((p) => !p.iconDataUrl)) {
        void ensureIconsResolved(nextConfig, windows);
      }
    },
    [ensureIconsResolved, persistConfig, windows]
  );

  const removePinnedSlot = useCallback(
    async (item: DockSlotItem, poofX: number, poofY: number, skipLocalPoof = false) => {
      if (item.kind !== "app" || (!item.isPinned && !item.isRecent)) return;
      if (!skipLocalPoof) {
        spawnPoof(poofX, poofY);
      }
      const curr = configRef.current;
      const nextPinned = item.isPinned
        ? curr.pinnedApps.filter(
            (p) => `pin:${p.id}` !== item.slotId && !matchesPinIdentity(p, item.exePath, item.aumid)
          )
        : curr.pinnedApps;
      const nextRecents = curr.recentApps.filter(
        (r) =>
          `recent:${r.id}` !== item.slotId && !matchesPinIdentity(r, item.exePath, item.aumid)
      );
      if (
        nextPinned.length !== curr.pinnedApps.length ||
        nextRecents.length !== curr.recentApps.length
      ) {
        await persistConfig({ ...curr, pinnedApps: nextPinned, recentApps: nextRecents });
      }
    },
    [persistConfig, spawnPoof]
  );

  const toggleMockFlash = useCallback(
    (hwnd: number) => {
      if (mockFlashOverridesRef.current.has(hwnd)) {
        mockFlashOverridesRef.current.delete(hwnd);
      } else {
        mockFlashOverridesRef.current.add(hwnd);
      }
      void refreshRuntime();
    },
    [refreshRuntime]
  );

  const setSimulatedFullscreen = useCallback((fs: boolean, d3d = false) => {
    setSimulatedFs({ fs, d3d });
  }, []);

  const setSimulatedTrashFull = useCallback((full: boolean) => {
    trashHasItemsRef.current = full;
    setTrashHasItems(full);
  }, []);

  return {
    ready,
    config,
    entries,
    windows,
    backgroundProcesses,
    launchingSlotIds,
    flashingSlotIds,
    poofs,
    isTrueFullscreen: bridge.isNative ? isFullscreen : simulatedFs.fs,
    isFullscreenHidden: bridge.isNative ? isFullscreen || isMaximized : simulatedFs.fs,
    isMaximized: bridge.isNative ? isMaximized : false,
    isD3dExclusive: bridge.isNative ? isD3dExclusive : simulatedFs.d3d,
    isContextMenuOpen: activeMenu !== null || nativeContextMenuOpen,
    activeMenu,
    trashHasItems,
    dismissMenu,
    refreshRuntime,
    updateSettings,
    clickSlot,
    dropFilesOnSlot,
    openContextMenu,
    handleMenuAction,
    reorderPinnedSlot,
    pinExternalApps,
    removePinnedSlot,
    spawnPoof,
    toggleMockFlash,
    setSimulatedFullscreen,
    setSimulatedTrashFull,
  };
}
