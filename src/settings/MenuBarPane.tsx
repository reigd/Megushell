import { useAppearanceStore } from "../design/appearanceStore";
import type { MenuBarAutohideMode } from "../design/menubar.tokens";
import { DEFAULT_STATUS_ITEM_ORDER } from "../shared/ipc/types";
import { PillSwitch } from "./AppearancePane";

const AUTOHIDE_OPTIONS: Array<{ value: MenuBarAutohideMode; label: string }> = [
  { value: "fullscreen", label: "In Full Screen Only" },
  { value: "never", label: "Never" },
  { value: "desktop", label: "On Desktop Only" },
  { value: "always", label: "Always" },
];

export function MenuBarPane() {
  const store = useAppearanceStore();
  const isDefaultOrder =
    store.statusItemOrder.length === DEFAULT_STATUS_ITEM_ORDER.length &&
    store.statusItemOrder.every((id, idx) => id === DEFAULT_STATUS_ITEM_ORDER[idx]);

  return (
    <div className="gg-set-pane-stack">
      <div className="gg-set-section-label">Menu Bar Appearance &amp; Visibility</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show menu bar background</span>
            <span className="gg-set-row-desc">
              Off by default so the menu bar is completely transparent over your wallpaper (macOS 27 Golden Gate); turn on for a frosted Liquid Glass bar.
            </span>
          </div>
          <PillSwitch
            label="Show menu bar background"
            checked={store.showMenuBarBackground}
            onChange={(next) => void store.persistShellPatch({ showMenuBarBackground: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Automatically hide and show the menu bar</span>
            <span className="gg-set-row-desc">
              Exclusive Direct3D fullscreen games always suppress hover reveal.
            </span>
          </div>
          <select
            className="gg-set-select"
            aria-label="Automatically hide and show the menu bar"
            value={store.menuBarAutohide}
            onChange={(e) =>
              void store.persistShellPatch({
                menuBarAutohide: e.target.value as MenuBarAutohideMode,
              })
            }
          >
            {AUTOHIDE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="gg-set-section-label">Menu Bar Controls</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Wi-Fi / Network</span>
            <span className="gg-set-row-desc">
              Automatically switches between Wi-Fi and Ethernet icon based on active link.
            </span>
          </div>
          <PillSwitch
            label="Show Network in menu bar"
            checked={store.showWifi}
            onChange={(next) => void store.persistShellPatch({ showWifi: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Bluetooth</span>
            <span className="gg-set-row-desc">
              Show Bluetooth status and paired devices in the menu bar.
            </span>
          </div>
          <PillSwitch
            label="Show Bluetooth in menu bar"
            checked={store.showBluetooth}
            onChange={(next) => void store.persistShellPatch({ showBluetooth: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Battery</span>
            <span className="gg-set-row-desc">
              Show charge status and power source details on devices with a battery.
            </span>
          </div>
          <PillSwitch
            label="Show Battery in menu bar"
            checked={store.showBattery}
            onChange={(next) => void store.persistShellPatch({ showBattery: next })}
          />
        </div>

        <div className="gg-set-row" style={{ opacity: store.showBattery ? 1 : 0.48 }}>
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show battery percentage</span>
            <span className="gg-set-row-desc">
              Display numeric charge percentage next to the battery glyph.
            </span>
          </div>
          <PillSwitch
            label="Show battery percentage"
            disabled={!store.showBattery}
            checked={store.showBatteryPercent}
            onChange={(next) => void store.persistShellPatch({ showBatteryPercent: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Sound</span>
            <span className="gg-set-row-desc">
              Menu bar speaker icon with macOS 27.2 segmented volume slider and output switcher.
            </span>
          </div>
          <PillSwitch
            label="Show Sound in menu bar"
            checked={store.showSound}
            onChange={(next) => void store.persistShellPatch({ showSound: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Display Brightness</span>
            <span className="gg-set-row-desc">
              Show Display icon with quick brightness slider and scroll-wheel control.
            </span>
          </div>
          <PillSwitch
            label="Show Display in menu bar"
            checked={store.showDisplay}
            onChange={(next) => void store.persistShellPatch({ showDisplay: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Input Source</span>
            <span className="gg-set-row-desc">
              Show active keyboard language badge (e.g. EN / RU) and switch layouts from the menu bar.
            </span>
          </div>
          <PillSwitch
            label="Show Input Source in menu bar"
            checked={store.showInputSource}
            onChange={(next) => void store.persistShellPatch({ showInputSource: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Spotlight</span>
            <span className="gg-set-row-desc">
              Show Spotlight search magnifier to launch apps, calculate math, and search settings.
            </span>
          </div>
          <PillSwitch
            label="Show Spotlight in menu bar"
            checked={store.showSpotlight}
            onChange={(next) => void store.persistShellPatch({ showSpotlight: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Control Center</span>
            <span className="gg-set-row-desc">
              Show Control Center switches for Network, Bluetooth, Dark Mode, Display, Sound, Now Playing, and Liquid Glass.
            </span>
          </div>
          <PillSwitch
            label="Show Control Center in menu bar"
            checked={store.showControlCenter}
            onChange={(next) => void store.persistShellPatch({ showControlCenter: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Status Icon Order</span>
            <span className="gg-set-row-desc">
              Hold Alt and drag movable status icons directly on the menu bar to rearrange them.
            </span>
          </div>
          <button
            type="button"
            className="gg-mac-btn"
            disabled={isDefaultOrder}
            onClick={() =>
              void store.persistShellPatch({ statusItemOrder: [...DEFAULT_STATUS_ITEM_ORDER] })
            }
          >
            Reset Icon Order
          </button>
        </div>
      </div>

      <div className="gg-set-section-label">Clock Options</div>
      <div className="gg-set-group">
        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show date</span>
            <span className="gg-set-row-desc">Include short month and day beside the clock.</span>
          </div>
          <PillSwitch
            label="Show date"
            checked={store.showClockDate}
            onChange={(next) => void store.persistShellPatch({ showClockDate: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show the day of the week</span>
            <span className="gg-set-row-desc">Display abbreviated weekday before the date.</span>
          </div>
          <PillSwitch
            label="Show the day of the week"
            checked={store.showDayOfWeek}
            onChange={(next) => void store.persistShellPatch({ showDayOfWeek: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Use a 24-hour clock</span>
            <span className="gg-set-row-desc">Format menu bar time from 00:00 to 23:59.</span>
          </div>
          <PillSwitch
            label="Use a 24-hour clock"
            checked={store.clockUse24h}
            onChange={(next) => void store.persistShellPatch({ clockUse24h: next })}
          />
        </div>

        <div className="gg-set-row" style={{ opacity: store.clockUse24h ? 0.48 : 1 }}>
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Show AM/PM</span>
            <span className="gg-set-row-desc">Display AM or PM period suffix in 12-hour mode.</span>
          </div>
          <PillSwitch
            label="Show AM/PM"
            disabled={store.clockUse24h}
            checked={store.showClockAmPm}
            onChange={(next) => void store.persistShellPatch({ showClockAmPm: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Display the time with seconds</span>
            <span className="gg-set-row-desc">Update clock readout every second with `:SS`.</span>
          </div>
          <PillSwitch
            label="Display the time with seconds"
            checked={store.showClockSeconds}
            onChange={(next) => void store.persistShellPatch({ showClockSeconds: next })}
          />
        </div>

        <div className="gg-set-row">
          <div className="gg-set-row-copy">
            <span className="gg-set-row-title">Flash the time separators</span>
            <span className="gg-set-row-desc">Pulse clock colons once per second (disabled under Reduce Motion).</span>
          </div>
          <PillSwitch
            label="Flash the time separators"
            checked={store.flashClockSeparators}
            onChange={(next) => void store.persistShellPatch({ flashClockSeparators: next })}
          />
        </div>
      </div>
    </div>
  );
}
