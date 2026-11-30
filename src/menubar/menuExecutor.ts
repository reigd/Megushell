import { getNativeBridge } from "../shared/ipc/bridge";
import type { SettingsPaneId } from "../shared/ipc/types";
import type { MenuActionDescriptor } from "./menuTypes";

export interface MenuExecutionCallbacks {
  onStatusToast?: (msg: string) => void;
  onUpdateShellTheme?: (theme: "auto" | "light" | "dark") => Promise<void> | void;
  onOpenInlineSettings?: (pane: SettingsPaneId) => void;
  onOpenInlineForceQuit?: () => void;
  onOpenInlinePowerDialog?: (kind: "restart" | "shutdown" | "logoff") => void;
}

/**
 * Executes a `MenuActionDescriptor` in either real Win32 mode or web sandbox mode.
 */
export async function executeMenuAction(
  action: MenuActionDescriptor,
  cbs: MenuExecutionCallbacks = {}
): Promise<void> {
  const bridge = getNativeBridge();

  switch (action.type) {
    case "open-settings": {
      const pane = action.pane ?? "appearance";
      if (!bridge.isNative && cbs.onOpenInlineSettings) {
        cbs.onOpenInlineSettings(pane);
        return;
      }
      await bridge.openSettingsWindow(pane);
      cbs.onStatusToast?.(`Opened Settings (${pane})`);
      return;
    }

    case "set-theme": {
      await cbs.onUpdateShellTheme?.(action.theme);
      cbs.onStatusToast?.(`Appearance theme switched to ${action.theme}`);
      return;
    }

    case "system-action": {
      await bridge.openSystemAction(action.action, action.arg);
      cbs.onStatusToast?.(`System action: ${action.action}`);
      return;
    }

    case "power-dialog": {
      if (!bridge.isNative && cbs.onOpenInlinePowerDialog) {
        cbs.onOpenInlinePowerDialog(action.kind);
        return;
      }
      const status = await bridge.querySystemStatus();
      await bridge.openPowerDialogWindow(action.kind, status.username);
      cbs.onStatusToast?.(`Opened ${action.kind} confirmation dialog`);
      return;
    }

    case "open-force-quit": {
      if (!bridge.isNative && cbs.onOpenInlineForceQuit) {
        cbs.onOpenInlineForceQuit();
        return;
      }
      await bridge.openForceQuitWindow();
      cbs.onStatusToast?.("Opened Force Quit Applications");
      return;
    }

    case "shortcut": {
      if (action.targetHwnd) {
        await bridge.sendAppShortcut(
          action.targetHwnd,
          action.ctrl,
          action.alt,
          action.shift,
          action.win,
          action.vkCode
        );
        cbs.onStatusToast?.(`Sent shortcut: ${action.label}`);
      }
      return;
    }

    case "window-cmd": {
      await bridge.executeWindowCommand(action.hwnd ?? 0, action.command);
      cbs.onStatusToast?.(`Window command: ${action.command}`);
      return;
    }

    case "activate-window": {
      await bridge.activateWindow(action.hwnd);
      cbs.onStatusToast?.(`Activated window #${action.hwnd}`);
      return;
    }

    case "launch-app": {
      await bridge.launchDockApp({
        kind: "app",
        exePath: action.exePath,
        aumid: action.aumid ?? "",
        args: "",
        openFiles: action.openFile ? [action.openFile] : [],
      });
      cbs.onStatusToast?.(`Launched ${action.exePath}`);
      return;
    }

    case "hide-app": {
      const wins = await bridge.enumerateWindows(false);
      const hwnds = wins.filter((w) => w.pid === action.pid).map((w) => w.hwnd);
      if (hwnds.length > 0) {
        await bridge.hideAppWindows(hwnds);
        cbs.onStatusToast?.(`Hid app (PID ${action.pid})`);
      }
      return;
    }

    case "hide-others": {
      const wins = await bridge.enumerateWindows(false);
      const hwnds = wins.filter((w) => w.pid !== action.keepPid).map((w) => w.hwnd);
      if (hwnds.length > 0) {
        await bridge.hideAppWindows(hwnds);
        cbs.onStatusToast?.("Hid other applications");
      }
      return;
    }

    case "quit-app": {
      await bridge.terminateApp([action.pid], action.force);
      cbs.onStatusToast?.(
        action.force ? `Force quit PID ${action.pid}` : `Sent close request to PID ${action.pid}`
      );
      return;
    }

    case "open-popover": {
      cbs.onStatusToast?.(`Opened ${action.kind} popover`);
      return;
    }

    case "quit-shell": {
      await bridge.quitGgshell();
      cbs.onStatusToast?.("Quit GGShell");
      return;
    }
  }
}
