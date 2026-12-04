import type { DockIndicatorState } from "../design/dock.tokens";
import type {
  DockContextMenuPayload,
  DockPinRecord,
  DockPosition,
  DockSettingsState,
  TrackedWindow,
} from "../shared/ipc/types";

export type DockSectionKind = "finder" | "pinned" | "running" | "trash";

export interface DockSlotItem {
  slotId: string;
  kind: "finder" | "app" | "trash";
  section: DockSectionKind;
  label: string;
  exePath: string;
  aumid: string;
  args: string;
  iconKey?: string;
  iconDataUrl: string | null;
  iconFullBleed: boolean;
  trashFull?: boolean;
  isPinned: boolean;
  isRecent: boolean;
  indicator: DockIndicatorState;
  isForeground: boolean;
  isFlashing: boolean;
  windows: TrackedWindow[];
  pids: number[];
}

export type DockRenderEntry =
  | { type: "item"; item: DockSlotItem }
  | { type: "separator"; id: "sep-left" | "sep-right" };

export type DockClickAction =
  | { type: "noop" }
  | { type: "launch" }
  | { type: "activate"; hwnd: number };

export interface DragReorderPreview {
  sourceSlotId: string;
  targetPinnedIndex: number;
  clearOfDock: boolean;
}

export interface PoofParticleBurst {
  id: number;
  x: number;
  y: number;
}

export type { DockContextMenuPayload, DockPinRecord, DockPosition, DockSettingsState };
