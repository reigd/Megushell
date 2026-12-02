import { useEffect, useState } from "react";
import { LogOut, Power, RotateCcw } from "lucide-react";
import { formatSecondsUnit, formatWindowCount, useI18n } from "../shared/i18n";
import { MacTrafficLights } from "../shared/ui/MacTrafficLights";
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
  const { language, t } = useI18n();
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
          if (e.button === 0 && !(e.target instanceof Element && e.target.closest("button"))) {
            onDragTitlebar?.();
          }
        }}
      >
        <MacTrafficLights closeLabel={t("dialogs.fq.closeAria")} onClose={onClose} />
        <span className="gg-mac-title">{t("dialogs.fq.title")}</span>
        <span style={{ width: 44 }} aria-hidden="true" />
      </div>

      <div className="gg-fq-list" role="listbox" aria-label={t("dialogs.fq.listAria")}>
        {groups.length === 0 ? (
          <div style={{ padding: 18, textAlign: "center", fontSize: 12.5, opacity: 0.7 }}>
            {t("dialogs.fq.empty")}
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
                  {g.windowCount > 1
                    ? formatWindowCount(language, g.windowCount)
                    : t("dialogs.fq.running")}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="gg-dialog-footer">
        <span className="gg-dialog-hint">{t("dialogs.fq.hint")}</span>
        <div className="gg-dialog-actions">
          <button
            type="button"
            className="gg-mac-btn is-primary"
            disabled={!activeGroup}
            onClick={() => {
              if (activeGroup) onForceQuit(activeGroup.pids, activeGroup.label);
            }}
          >
            {t("dialogs.fq.action")}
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
  const { language, t } = useI18n();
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
      ? t("dialogs.power.restart.title")
      : kind === "shutdown"
        ? t("dialogs.power.shutdown.title")
        : t("dialogs.power.logoff.title", { username });

  const actionLabel =
    kind === "restart"
      ? t("dialogs.power.restart.action")
      : kind === "shutdown"
        ? t("dialogs.power.shutdown.action")
        : t("dialogs.power.logoff.action");

  const countdownKey =
    kind === "restart"
      ? "dialogs.power.restart.countdown"
      : kind === "shutdown"
        ? "dialogs.power.shutdown.countdown"
        : "dialogs.power.logoff.countdown";
  const countdownParts = t(countdownKey, {
    count: "__COUNT__",
    unit: formatSecondsUnit(language, secondsLeft),
  }).split("__COUNT__");

  return (
    <div className="gg-mac-window">
      <div
        className="gg-mac-titlebar"
        style={{ height: 30 }}
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target instanceof Element && e.target.closest("button"))) {
            onDragTitlebar?.();
          }
        }}
      >
        <MacTrafficLights closeLabel={t("dialogs.power.cancelAria")} onClose={onCancel} />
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
            {countdownParts[0]}
            <strong>{secondsLeft}</strong>
            {countdownParts[1] ?? ""}
          </div>
        </div>
      </div>

      <div className="gg-dialog-footer" style={{ justifyContent: "flex-end" }}>
        <div className="gg-dialog-actions">
          <button type="button" className="gg-mac-btn" onClick={onCancel}>
            {t("dialogs.power.cancel")}
          </button>
          <button type="button" className="gg-mac-btn is-primary" onClick={onConfirm}>
            {actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
