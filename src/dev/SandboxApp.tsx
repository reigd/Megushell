import { useEffect, useState } from "react";
import { getNativeBridge } from "../shared/ipc/bridge";
import type {
  BlurredWallpaperResult,
  FullscreenState,
  MenuKeyEvent,
  MonitorSnapshot,
  OverlaySpikeStatus,
  SystemAppearance,
  TrackedWindow,
} from "../shared/ipc/types";

declare global {
  interface Window {
    __ready?: boolean;
  }
}

export function SandboxApp({
  onSwitchToM1,
  onSwitchToM2,
  onSwitchToM3,
}: {
  onSwitchToM1?: () => void;
  onSwitchToM2?: () => void;
  onSwitchToM3?: () => void;
} = {}) {
  const bridge = getNativeBridge();
  const [appearance, setAppearance] = useState<SystemAppearance | null>(null);
  const [monitors, setMonitors] = useState<MonitorSnapshot[]>([]);
  const [wallpaper, setWallpaper] = useState<BlurredWallpaperResult | null>(null);
  const [blurRadius, setBlurRadius] = useState<number>(22);
  const [overlayStatus, setOverlayStatus] = useState<OverlaySpikeStatus | null>(null);
  const [useDwmFallback, setUseDwmFallback] = useState<boolean>(false);
  const [hookEnabled, setHookEnabled] = useState<boolean>(false);
  const [keyLog, setKeyLog] = useState<string[]>([]);
  const [appBarActive, setAppBarActive] = useState<boolean>(false);
  const [fullscreenState, setFullscreenState] = useState<FullscreenState | null>(null);
  const [taskbarVisible, setTaskbarVisible] = useState<boolean | null>(null);
  const [windows, setWindows] = useState<TrackedWindow[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    document.body.className = "mode-console";
    let unlistenKeys: (() => void) | undefined;
    let cancelled = false;

    async function loadInitial() {
      try {
        const [appInfo, monList, wall, tbVis, fsState] = await Promise.all([
          bridge.getSystemAppearance(),
          bridge.getMonitors(),
          bridge.captureBlurredWallpaper(0, 22),
          bridge.getTaskbarVisibility(),
          bridge.getFullscreenState(0),
        ]);
        if (cancelled) return;
        setAppearance(appInfo);
        setMonitors(monList);
        setWallpaper(wall);
        setTaskbarVisible(tbVis);
        setFullscreenState(fsState);
        window.__ready = true;
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
          window.__ready = true;
        }
      }
    }

    loadInitial();
    bridge.onMenuKey((ev: MenuKeyEvent) => {
      if (!ev.isDown) return;
      const mods = [
        ev.ctrl ? "Ctrl" : "",
        ev.alt ? "Alt" : "",
        ev.shift ? "Shift" : "",
        ev.win ? "Win" : "",
      ]
        .filter(Boolean)
        .join("+");
      const label = `${mods ? `${mods}+` : ""}vk=${ev.vkCode}${ev.charText ? ` ('${ev.charText}')` : ""}`;
      setKeyLog((prev) => [label, ...prev].slice(0, 8));
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenKeys = fn;
    });

    return () => {
      cancelled = true;
      unlistenKeys?.();
    };
  }, [bridge]);

  const handleRefreshBlur = async (radius: number) => {
    setBlurRadius(radius);
    try {
      const res = await bridge.captureBlurredWallpaper(0, radius);
      setWallpaper(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
    }
  };

  const handleToggleOverlay = async (show: boolean) => {
    try {
      const status = await bridge.toggleOverlaySpike(show, useDwmFallback);
      setOverlayStatus(status);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
    }
  };

  const handleToggleHook = async () => {
    const next = !hookEnabled;
    try {
      await bridge.setMenuKeyboardHook(next, true);
      setHookEnabled(next);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
    }
  };

  const handleToggleAppBar = async () => {
    const next = !appBarActive;
    try {
      const updated = await bridge.setSpikeAppBar(next, 28);
      setMonitors(updated);
      setAppBarActive(next);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
    }
  };

  const handleEnumerateWindows = async () => {
    try {
      const list = await bridge.enumerateWindows(true);
      setWindows(list);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : JSON.stringify(err));
    }
  };

  return (
    <main className="console-shell">
      <header className="console-header">
        <div>
          <h1 className="console-title">GGShell M0 — Foundations & Risk Spikes</h1>
          <p className="console-subtitle">
            Verification console for native Win32/COM/Direct2D spikes (S1–S6) and web sandbox bridge.
          </p>
        </div>
        <div className="btn-row">
          {onSwitchToM3 && (
            <button type="button" className="btn btn-primary" onClick={onSwitchToM3}>
              ← M3 Menu Bar & Settings
            </button>
          )}
          {onSwitchToM2 && (
            <button type="button" className="btn btn-primary" onClick={onSwitchToM2}>
              ← M2 Dock (P0)
            </button>
          )}
          {onSwitchToM1 && (
            <button type="button" className="btn" onClick={onSwitchToM1}>
              M1 Design System
            </button>
          )}
          <span className={`badge ${bridge.isNative ? "badge-ok" : "badge-mock"}`} data-testid="runtime-badge">
            {bridge.isNative ? "Tauri Native Runtime" : "Web Sandbox Mock"}
          </span>
          {appearance && (
            <span className="badge">
              {appearance.darkMode ? "Dark" : "Light"} | RT:{String(appearance.reduceTransparency)} | RM:
              {String(appearance.reduceMotion)}
            </span>
          )}
        </div>
      </header>

      {errorMsg && (
        <pre className="mono-box" style={{ borderColor: "var(--danger)", color: "#fca5a5" }}>
          Error: {errorMsg}
        </pre>
      )}

      <section className="spike-grid">
        <article className="spike-card">
          <h2>S1 — Glass Material (Owned Wallpaper + GPU Blur)</h2>
          <p className="spike-desc">
            Queries IDesktopWallpaper and runs Direct2D GaussianBlur on GPU (or SVG mock in browser sandbox).
          </p>
          <div className="preview-stage">
            {wallpaper && <img className="preview-wallpaper" src={wallpaper.dataUrl} alt="Blurred wallpaper preview" />}
            <span className="preview-glass-chip">
              Blur {blurRadius}px {wallpaper ? `(${wallpaper.width}x${wallpaper.height}, ${wallpaper.elapsedMs} ms)` : ""}
            </span>
          </div>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => handleRefreshBlur(6)}>
              Blur 6
            </button>
            <button type="button" className="btn" onClick={() => handleRefreshBlur(22)}>
              Blur 22
            </button>
            <button type="button" className="btn" onClick={() => handleRefreshBlur(40)}>
              Blur 40
            </button>
          </div>
        </article>

        <article className="spike-card">
          <h2>S2 — Non-Activating Overlay & Click-Through</h2>
          <p className="spike-desc">
            Spawns a transparent frameless window with WS_EX_NOACTIVATE + WM_MOUSEACTIVATE + SetWindowRgn capsule.
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => handleToggleOverlay(true)}>
              Show Overlay Spike
            </button>
            <button type="button" className="btn" onClick={() => handleToggleOverlay(false)}>
              Hide Overlay
            </button>
            <button type="button" className="btn" onClick={() => setUseDwmFallback((v) => !v)}>
              DWM Fallback: {useDwmFallback ? "ON" : "OFF"}
            </button>
          </div>
          <pre className="mono-box">
            {overlayStatus ? JSON.stringify(overlayStatus, null, 2) : "Overlay not opened yet."}
          </pre>
        </article>

        <article className="spike-card">
          <h2>S3 — Menu Keyboard Hook Without Focus</h2>
          <p className="spike-desc">
            Installs WH_KEYBOARD_LL while menu mode is active and swallows navigation keys without stealing focus.
          </p>
          <div className="btn-row">
            <button
              type="button"
              className={`btn ${hookEnabled ? "btn-primary" : ""}`}
              onClick={handleToggleHook}
            >
              {hookEnabled ? "Disable Keyboard Hook" : "Enable Keyboard Hook"}
            </button>
            <button type="button" className="btn" onClick={() => setKeyLog([])}>
              Clear Log
            </button>
          </div>
          <pre className="mono-box">{keyLog.length > 0 ? keyLog.join("\n") : "No captured keys yet."}</pre>
        </article>

        <article className="spike-card">
          <h2>S4 — AppBar Work Area & Fullscreen Detection</h2>
          <p className="spike-desc">
            Reserves a top 28px AppBar work area cleanly and queries SHQueryUserNotificationState + foreground rect.
          </p>
          <div className="btn-row">
            <button
              type="button"
              className={`btn ${appBarActive ? "btn-primary" : ""}`}
              onClick={handleToggleAppBar}
            >
              {appBarActive ? "Release Top AppBar" : "Reserve Top AppBar (28px)"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={async () => setFullscreenState(await bridge.getFullscreenState(0))}
            >
              Poll Fullscreen
            </button>
          </div>
          <pre className="mono-box">
            {JSON.stringify(
              {
                primaryWorkArea: monitors[0]
                  ? `${monitors[0].workLeft},${monitors[0].workTop} -> ${monitors[0].workRight},${monitors[0].workBottom}`
                  : null,
                fullscreenState,
              },
              null,
              2
            )}
          </pre>
        </article>

        <article className="spike-card">
          <h2>S5 — Taskbar Guard & Escape Hatch</h2>
          <p className="spike-desc">
            Dev builds never hide the real taskbar unless GGSHELL_HIDE_TASKBAR=1. Guardian + CLI restore tested in C++.
          </p>
          <pre className="mono-box">
            {JSON.stringify(
              {
                taskbarCurrentlyVisible: taskbarVisible,
                cliEscapeHatch: "ggshell --restore-taskbar",
              },
              null,
              2
            )}
          </pre>
        </article>

        <article className="spike-card">
          <h2>S6 — Window Tracking & 256px Icon Extraction</h2>
          <p className="spike-desc">
            Enumerates taskbar-eligible windows (incl. ApplicationFrameHost UWP mapping) and extracts 256px icons.
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={handleEnumerateWindows}>
              Enumerate Windows ({windows.length})
            </button>
          </div>
          <pre className="mono-box">
            {windows.length > 0
              ? windows
                  .slice(0, 6)
                  .map((w) => `[${w.hwnd}] ${w.title || "(untitled)"} | UWP=${w.isUwp} | ${w.aumid || w.exePath}`)
                  .join("\n")
              : "Click Enumerate Windows to inspect desktop state."}
          </pre>
        </article>
      </section>
    </main>
  );
}
