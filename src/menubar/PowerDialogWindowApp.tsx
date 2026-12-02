import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveTheme, useAppearanceStore } from "../design/appearanceStore";
import { getNativeBridge } from "../shared/ipc/bridge";
import type { PowerDialogPayload } from "../shared/ipc/types";
import { PowerConfirmDialogView } from "./SystemDialogs";

export function PowerDialogWindowApp() {
  const bridge = useMemo(() => getNativeBridge(), []);
  const store = useAppearanceStore();
  const [payload, setPayload] = useState<PowerDialogPayload>({
    kind: "restart",
    username: "User",
  });
  const actedRef = useRef(false);

  const effectiveTheme = resolveEffectiveTheme(store.themePreference, store.systemDarkMode);

  useEffect(() => {
    document.body.className = "mode-overlay";
    void store.syncFromSystem();

    let alive = true;
    let unlisten: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;
    void bridge
      .getPendingPowerDialog()
      .then((p) => {
        if (alive && p) setPayload(p);
      })
      .catch(() => {});

    void bridge
      .onPowerDialogPayload((next) => {
        if (alive) {
          actedRef.current = false;
          setPayload(next);
        }
      })
      .then((fn) => {
        if (!alive) fn();
        else unlisten = fn;
      });

    void bridge
      .onShellSettingsChanged((next) => {
        if (alive) useAppearanceStore.getState().applyShellSettings(next);
      })
      .then((fn) => {
        if (!alive) fn();
        else unlistenSettings = fn;
      });

    return () => {
      alive = false;
      if (unlisten) unlisten();
      if (unlistenSettings) unlistenSettings();
    };
  }, [bridge]);

  const handleConfirm = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    void bridge.openSystemAction(payload.kind).finally(() => {
      void bridge.closeAuxWindow("power-dialog");
    });
  }, [bridge, payload.kind]);

  const handleCancel = useCallback(() => {
    actedRef.current = true;
    void bridge.closeAuxWindow("power-dialog");
  }, [bridge]);

  const handleDrag = useCallback(() => {
    if (!bridge.isNative) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
      .catch(() => {});
  }, [bridge.isNative]);

  return (
    <div className={`gg-dialog-stage ${effectiveTheme === "dark" ? "gg-theme-dark" : "gg-theme-light"}`}>
      <PowerConfirmDialogView
        kind={payload.kind}
        username={payload.username}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
        onDragTitlebar={handleDrag}
      />
    </div>
  );
}
