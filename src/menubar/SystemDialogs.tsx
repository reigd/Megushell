import { useEffect, useState } from "react";
import { LogOut, Power, RotateCcw } from "lucide-react";
import type { PowerDialogKind, TrackedWindow } from "../shared/ipc/types";
import { resolveFrontmostAppDisplayName } from "./menuGeometry";

export interface ForceQuitGroup {
  key: string;
  label: string;
  pids: number[];
  iconDataUrl: string | null;
  exePath: string;
  windowCount: number;
}

export function groupWindowsForForceQuit(windows: readonly TrackedWindow[]): ForceQuitGroup[] {
  const groups = new Map<string, ForceQuitGroup>();
  for (const w of windows) {
    const label = resolveFrontmostAppDisplayName(w);
    const key = w.exePath ? w.exePath.toLowerCase() : `pid-${w.pid}`;
    const existing = groups.get(key);
    if (existing) {
      if (!existing.pids.includes(w.pid)) existing.pids.push(w.pid);
      existing.windowCount += 1;
      if (!existing.iconDataUrl && w.iconDataUrl) existing.iconDataUrl = w.iconDataUrl;
    } else {
      groups.set(key, {
        key,
        label,
        pids: [w.pid],
        iconDataUrl: w.iconDataUrl,
        exePath: w.exePath,
        windowCount: 1,
      });
    }
  }
  return Array.from(groups.values());
}

export interface ForceQuitDialogViewProps {
  windows: TrackedWindow[];
  onForceQuit: (pids: number[], label: string) => void;
  onClose: () => void;
  onDragTitlebar?: () => void;
}

export function ForceQuitDialogView({
  windows,
  onForceQuit,
  onClose,
  onDragTitlebar,
}: ForceQuitDialogViewProps) {
  const groups = groupWindowsForForceQuit(windows);
  const [selectedKey, setSelectedKey] = useState<string>(groups[0]?.key ?? "");
  const activeGroup = groups.find((g) => g.key === selectedKey) ?? groups[0] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="gg-mac-window">
      <div
        className="gg-mac-titlebar"
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target instanceof HTMLButtonElement)) {
            onDragTitlebar?.();
          }
        }}
      >
        <div className="gg-mac-traffic">
          <button
            type="button"
            className="gg-traffic-dot is-close"
            aria-label="Close Force Quit dialog"
            onClick={onClose}
          />
          <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
          <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
        </div>
        <span className="gg-mac-title">Force Quit Applications</span>
        <span style={{ width: 44 }} aria-hidden="true" />
      </div>

      <div className="gg-fq-list" role="listbox" aria-label="Running applications">
        {groups.length === 0 ? (
          <div style={{ padding: 18, textAlign: "center", fontSize: 12.5, opacity: 0.7 }}>
            No active user applications found.
          </div>
        ) : (
          groups.map((g) => {
            const selected = activeGroup?.key === g.key;
            return (
              <button
                key={g.key}
                type="button"
                role="option"
                aria-selected={selected}
                className={`gg-fq-row ${selected ? "is-selected" : ""}`.trim()}
                onClick={() => setSelectedKey(g.key)}
                onDoubleClick={() => onForceQuit(g.pids, g.label)}
              >
                {g.iconDataUrl ? (
                  <img src={g.iconDataUrl} alt="" className="gg-fq-icon" />
                ) : (
                  <span
                    className="gg-fq-icon"
                    style={{
                      background: "rgba(128,138,158,0.24)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {g.label.charAt(0)}
                  </span>
                )}
                <span style={{ flex: 1, fontWeight: 550 }}>{g.label}</span>
                <span style={{ fontSize: 11, opacity: selected ? 0.85 : 0.6 }}>
                  {g.windowCount > 1 ? `${g.windowCount} windows` : "Running"}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="gg-dialog-footer">
        <span className="gg-dialog-hint">
          If an application doesn&apos;t respond, select its name and click Force Quit.
        </span>
        <div className="gg-dialog-actions">
          <button
            type="button"
            className="gg-mac-btn is-primary"
            disabled={!activeGroup}
            onClick={() => {
              if (activeGroup) onForceQuit(activeGroup.pids, activeGroup.label);
            }}
          >
            Force Quit
          </button>
        </div>
      </div>
    </div>
  );
}

export interface PowerConfirmDialogViewProps {
  kind: PowerDialogKind;
  username: string;
  initialSeconds?: number;
  onConfirm: () => void;
  onCancel: () => void;
  onDragTitlebar?: () => void;
}

export function PowerConfirmDialogView({
  kind,
  username,
  initialSeconds = 60,
  onConfirm,
  onCancel,
  onDragTitlebar,
}: PowerConfirmDialogViewProps) {
  const [secondsLeft, setSecondsLeft] = useState(initialSeconds);

  useEffect(() => {
    setSecondsLeft(initialSeconds);
  }, [kind, initialSeconds]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          onConfirm();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [onConfirm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const title =
    kind === "restart"
      ? "Are you sure you want to restart your computer now?"
      : kind === "shutdown"
        ? "Are you sure you want to shut down your computer now?"
        : `Are you sure you want to quit all applications and log out ${username} now?`;

  const actionLabel =
    kind === "restart" ? "Restart" : kind === "shutdown" ? "Shut Down" : "Log Out";

  const verbPhrase =
    kind === "restart"
      ? "restart automatically"
      : kind === "shutdown"
        ? "shut down automatically"
        : "log out automatically";

  return (
    <div className="gg-mac-window">
      <div
        className="gg-mac-titlebar"
        style={{ height: 30 }}
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target instanceof HTMLButtonElement)) {
            onDragTitlebar?.();
          }
        }}
      >
        <div className="gg-mac-traffic">
          <button
            type="button"
            className="gg-traffic-dot is-close"
            aria-label="Cancel power action"
            onClick={onCancel}
          />
          <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
          <span className="gg-traffic-dot is-disabled" aria-hidden="true" />
        </div>
        <span className="gg-mac-title" style={{ fontSize: 12 }}>
          {actionLabel}
        </span>
        <span style={{ width: 44 }} aria-hidden="true" />
      </div>

      <div className="gg-power-body">
        <div className="gg-power-emblem" aria-hidden="true">
          {kind === "restart" ? (
            <RotateCcw size={24} />
          ) : kind === "shutdown" ? (
            <Power size={24} />
          ) : (
            <LogOut size={24} />
          )}
        </div>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.35, marginBottom: 6 }}>
            {title}
          </div>
          <div className="gg-dialog-hint" style={{ fontSize: 12 }}>
            If you do nothing, this PC will {verbPhrase} in <strong>{secondsLeft}</strong>{" "}
            {secondsLeft === 1 ? "second" : "seconds"}.
          </div>
        </div>
      </div>

      <div className="gg-dialog-footer" style={{ justifyContent: "flex-end" }}>
        <div className="gg-dialog-actions">
          <button type="button" className="gg-mac-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="gg-mac-btn is-primary" onClick={onConfirm}>
            {actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
