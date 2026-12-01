import type { ShortcutSpec } from "../design/menubar.tokens";
import type {
  PowerDialogKind,
  SettingsPaneId,
  ShellPopoverKind,
  SystemActionKind,
  WindowCommandKind,
} from "../shared/ipc/types";

export type MenuActionDescriptor =
  | { type: "open-settings"; pane?: SettingsPaneId }
  | { type: "set-theme"; theme: "auto" | "light" | "dark" }
  | { type: "system-action"; action: SystemActionKind; arg?: string }
  | { type: "power-dialog"; kind: PowerDialogKind }
  | { type: "open-force-quit" }
  | { type: "quit-shell" }
  | {
      type: "shortcut";
      targetHwnd: number;
      ctrl: boolean;
      alt: boolean;
      shift: boolean;
      win: boolean;
      vkCode: number;
      label: string;
    }
  | { type: "window-cmd"; command: WindowCommandKind; hwnd?: number }
  | { type: "activate-window"; hwnd: number }
  | { type: "launch-app"; exePath: string; aumid?: string; openFile?: string }
  | { type: "hide-app"; pid: number }
  | { type: "hide-others"; keepPid: number }
  | { type: "quit-app"; pid: number; force: boolean }
  | { type: "open-popover"; kind: ShellPopoverKind };

export interface MenuItemNode {
  id: string;
  kind: "item" | "separator" | "search-header" | "section-header";
  label?: string;
  altLabel?: string;
  shortcut?: ShortcutSpec;
  altShortcut?: ShortcutSpec;
  disabled?: boolean;
  checked?: boolean;
  badge?: string;
  danger?: boolean;
  submenu?: MenuItemNode[];
  action?: MenuActionDescriptor;
  altAction?: MenuActionDescriptor;
}

export type TopMenuKey = "apple" | "app" | "file" | "edit" | "view" | "go" | "window" | "help";

export interface TopMenuDefinition {
  key: TopMenuKey;
  title: string;
  isBold?: boolean;
  isEmblem?: boolean;
  items: MenuItemNode[];
}

export interface HelpSearchMatch {
  id: string;
  label: string;
  breadcrumb: string;
  shortcut?: ShortcutSpec;
  action: MenuActionDescriptor;
  score: number;
}
