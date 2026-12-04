import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./assets/slots/fonts";
import "./styles/base.css";
import "./styles/tokens.css";
import "./dock/dock.css";
import "./menubar/menubar.css";
import "./settings/settings.css";
import "./dev/designSandbox.css";
import { DevWorkspace } from "./dev/DevWorkspace";
import { OverlaySpikeApp } from "./dev/OverlaySpikeApp";
import { DockWindowApp } from "./dock/DockWindowApp";
import { ForceQuitWindowApp } from "./menubar/ForceQuitWindowApp";
import { MenuBarWindowApp } from "./menubar/MenuBarWindowApp";
import { PowerDialogWindowApp } from "./menubar/PowerDialogWindowApp";
import { PopoverWindowApp } from "./popover/PopoverWindowApp";
import { SettingsWindowApp } from "./settings/SettingsWindowApp";
import { installGlobalContextMenuBlocker } from "./shared/contextMenuBlocker";

installGlobalContextMenuBlocker();

function resolveWindowView(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get("window") ?? "main";
}

const view = resolveWindowView();
const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

function renderView() {
  if (view === "overlay-spike") return <OverlaySpikeApp />;
  if (view === "dock") return <DockWindowApp />;
  if (view === "popover") return <PopoverWindowApp />;
  if (view === "menubar") return <MenuBarWindowApp />;
  if (view === "settings") return <SettingsWindowApp />;
  if (view === "force-quit") return <ForceQuitWindowApp />;
  if (view === "power-dialog") return <PowerDialogWindowApp />;
  return <DevWorkspace />;
}

createRoot(rootEl).render(<StrictMode>{renderView()}</StrictMode>);
