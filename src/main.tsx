import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import "./assets/slots/fonts";
import "./styles/base.css";
import "./styles/tokens.css";
import "./dock/dock.css";
import "./menubar/menubar.css";
import "./settings/settings.css";
import "./dev/designSandbox.css";
import { installGlobalContextMenuBlocker } from "./shared/contextMenuBlocker";

const DevWorkspace = lazy(() =>
  import("./dev/DevWorkspace").then((m) => ({ default: m.DevWorkspace }))
);
const OverlaySpikeApp = lazy(() =>
  import("./dev/OverlaySpikeApp").then((m) => ({ default: m.OverlaySpikeApp }))
);
const DockWindowApp = lazy(() =>
  import("./dock/DockWindowApp").then((m) => ({ default: m.DockWindowApp }))
);
const ForceQuitWindowApp = lazy(() =>
  import("./menubar/ForceQuitWindowApp").then((m) => ({ default: m.ForceQuitWindowApp }))
);
const MenuBarWindowApp = lazy(() =>
  import("./menubar/MenuBarWindowApp").then((m) => ({ default: m.MenuBarWindowApp }))
);
const PowerDialogWindowApp = lazy(() =>
  import("./menubar/PowerDialogWindowApp").then((m) => ({ default: m.PowerDialogWindowApp }))
);
const PopoverWindowApp = lazy(() =>
  import("./popover/PopoverWindowApp").then((m) => ({ default: m.PopoverWindowApp }))
);
const SettingsWindowApp = lazy(() =>
  import("./settings/SettingsWindowApp").then((m) => ({ default: m.SettingsWindowApp }))
);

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

createRoot(rootEl).render(
  <StrictMode>
    <Suspense fallback={null}>{renderView()}</Suspense>
  </StrictMode>
);
