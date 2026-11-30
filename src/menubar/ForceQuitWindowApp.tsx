import { useCallback, useEffect, useMemo, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { TrackedWindow } from "../shared/ipc/types";
import { ForceQuitDialogView } from "./SystemDialogs";

export function ForceQuitWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const store = useAppearanceStore();
  const [windows, setWindows] = useState<TrackedWindow[]>([]);

  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  const refreshWindows = useCallback(async () => {
    try {
      const list = await bridge.enumerateWindows(true);
      setWindows(list);
    } catch {
      // Ignore transient query errors
    }
  }, [bridge]);

  useEffect(() => {
    document.body.className = "mode-overlay";
    void store.syncFromSystem();
    void refreshWindows();
    const timer = window.setInterval(() => void refreshWindows(), 1600);
    return () => window.clearInterval(timer);
  }, [refreshWindows]);

  const handleClose = useCallback(() => {
    void bridge.closeAuxWindow("force-quit");
  }, [bridge]);

  const handleDrag = useCallback(() => {
    if (!bridge.isNative) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
      .catch(() => {});
  }, [bridge.isNative]);

  return (
    <div className={`gg-dialog-stage ${effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}`}>
      <ForceQuitDialogView
        windows={windows}
        onForceQuit={(pids) => {
          void bridge.terminateApp(pids, true).then(() => refreshWindows());
        }}
        onClose={handleClose}
        onDragTitlebar={handleDrag}
      />
    </div>
  );
}
