import { useState } from "react";
import { DesignSystemSandboxApp } from "./DesignSystemSandboxApp";
import { DockSandboxApp } from "./DockSandboxApp";
import { MenuBarSettingsSandboxApp } from "./MenuBarSettingsSandboxApp";
import { SandboxApp } from "./SandboxApp";

export type WorkspaceTab = "m3" | "m2" | "m1" | "m0";

function resolveInitialTab(): WorkspaceTab {
  if (typeof window === "undefined") return "m3";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "m0") return "m0";
  if (tab === "m1") return "m1";
  if (tab === "m2") return "m2";
  return "m3";
}

export function DevWorkspace() {
  const [tab, setTab] = useState<WorkspaceTab>(resolveInitialTab);

  if (tab === "m0") {
    return (
      <SandboxApp
        onSwitchToM1={() => setTab("m1")}
        onSwitchToM2={() => setTab("m2")}
        onSwitchToM3={() => setTab("m3")}
      />
    );
  }
  if (tab === "m1") {
    return (
      <DesignSystemSandboxApp
        onSwitchToM0={() => setTab("m0")}
        onSwitchToM2={() => setTab("m2")}
        onSwitchToM3={() => setTab("m3")}
      />
    );
  }
  if (tab === "m2") {
    return <DockSandboxApp onSwitchTab={setTab} />;
  }
  return <MenuBarSettingsSandboxApp onSwitchTab={setTab} />;
}
