import { useId, type SVGProps } from "react";

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

/**
 * Crisp classic Apple silhouette for Settings / style toggle indicators.
 */
export function AppleLogoSlot({ size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      data-logo-variant="apple"
      {...rest}
    >
      <g transform="translate(-1.38 0.3)">
        <path
          d="M9.55 4.45C10.35 4.45 11.45 3.65 11.9 2.65C12.22 1.95 12.18 1.25 12.08 1C11.15 1.05 10.15 1.72 9.6 2.55C9.22 3.12 8.95 3.88 9.05 4.42C9.2 4.45 9.38 4.45 9.55 4.45Z"
          fill="currentColor"
        />
        <path
          d="M14.35 9.65C14.32 7.82 15.85 6.92 15.92 6.87C15.05 5.62 13.72 5.45 13.25 5.4C12.12 5.28 11.02 6.08 10.45 6.08C9.88 6.08 9.0 5.42 8.05 5.44C6.82 5.46 5.68 6.16 5.05 7.26C3.76 9.5 4.72 12.8 5.95 14.58C6.57 15.46 7.3 16.44 8.24 16.4C9.16 16.36 9.52 15.8 10.62 15.8C11.72 15.8 12.04 16.4 13.0 16.38C13.98 16.36 14.6 15.5 15.2 14.62C15.9 13.6 16.18 12.6 16.2 12.55C16.18 12.53 14.38 11.84 14.35 9.65Z"
          fill="currentColor"
        />
      </g>
    </svg>
  );
}

/**
 * Circular GGShell app logo badge matching System Settings' brand avatar.
 */
export function GgshellAppLogoIcon({ size = 18, ...rest }: IconProps) {
  const gradId = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...rest}>
      <defs>
        <linearGradient id={gradId} x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2b8cff" />
          <stop offset="100%" stopColor="#0058d0" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="11" fill={`url(#${gradId})`} stroke="rgba(255,255,255,0.34)" strokeWidth="1" />
      <path
        d="M10.75 9.65C10.1 9.05 9.15 8.85 8.2 9.15C6.85 9.58 6.1 10.95 6.42 12.48C6.75 14.08 8.05 15.05 9.55 14.88C10.52 14.77 11.15 14.12 11.2 13.15V12.25H9.1"
        stroke="#ffffff"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17.55 9.65C16.9 9.05 15.95 8.85 15.0 9.15C13.65 9.58 12.9 10.95 13.22 12.48C13.55 14.08 14.85 15.05 16.35 14.88C17.32 14.77 17.95 14.12 18.0 13.15V12.25H15.9"
        stroke="#ffffff"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Minimalist Golden Gate architectural arch & poised orb emblem for the Menu Bar custom mode.
 */
export function CustomMenuBarLogo({ size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      data-logo-variant="custom"
      {...rest}
    >
      <path
        d="M1.8 9.3A7.2 7.2 0 0 1 16.2 9.3V14.85A1.05 1.05 0 0 1 15.15 15.9H14.5A1.05 1.05 0 0 1 13.45 14.85V9.3A4.45 4.45 0 0 0 4.55 9.3V14.85A1.05 1.05 0 0 1 3.5 15.9H2.85A1.05 1.05 0 0 1 1.8 14.85V9.3Z"
        fill="currentColor"
      />
      <circle cx="9" cy="10.35" r="2.45" fill="currentColor" />
    </svg>
  );
}

/**
 * Top-left Menu Bar emblem switcher: Apple logo (default) or minimalist Golden Gate emblem.
 */
export function MenuBarLogo({
  useCustomLogo = false,
  size = 16,
  ...rest
}: IconProps & { useCustomLogo?: boolean }) {
  return useCustomLogo ? (
    <CustomMenuBarLogo size={size} {...rest} />
  ) : (
    <AppleLogoSlot size={size} {...rest} />
  );
}

/**
 * Backwards-compatible alias delegating to the minimalist Golden Gate emblem.
 */
export function ShellMenuEmblem({ size = 16, ...rest }: IconProps) {
  return <CustomMenuBarLogo size={size} {...rest} />;
}

/**
 * Redrawn geometric menu bar status glyphs (macOS 27 optical strokes, crisp grid-snapped viewBox).
 */
export function WifiStatusIcon({
  size = 16,
  signal = 100,
  offline = false,
  ...rest
}: IconProps & { signal?: number; offline?: boolean }) {
  const outerOpacity = offline ? 0.26 : signal >= 60 ? 1 : 0.28;
  const midOpacity = offline ? 0.26 : signal >= 25 ? 1 : 0.28;
  const dotOpacity = offline ? 0.26 : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M1.85 6.85C5.85 3.1 12.15 3.1 16.15 6.85"
        stroke="currentColor"
        strokeOpacity={outerOpacity}
        strokeWidth="2.05"
        strokeLinecap="round"
      />
      <path
        d="M4.65 9.85C7.1 7.55 10.9 7.55 13.35 9.85"
        stroke="currentColor"
        strokeOpacity={midOpacity}
        strokeWidth="2.05"
        strokeLinecap="round"
      />
      <path
        d="M7.1 12.7C8.18 11.75 9.82 11.75 10.9 12.7L9.36 14.5C9.17 14.72 8.83 14.72 8.64 14.5L7.1 12.7Z"
        fill="currentColor"
        fillOpacity={dotOpacity}
      />
      {offline && (
        <path
          d="M3.1 14.9L14.9 3.1"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function EthernetStatusIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M5.75 5.4L2.5 9L5.75 12.6M12.25 5.4L15.5 9L12.25 12.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="6.75" cy="9" r="0.95" fill="currentColor" />
      <circle cx="9" cy="9" r="0.95" fill="currentColor" />
      <circle cx="11.25" cy="9" r="0.95" fill="currentColor" />
    </svg>
  );
}

export function VolumeStatusIcon({
  size = 16,
  level = 0.72,
  ...rest
}: IconProps & { level?: number }) {
  const rawMaskId = useId();
  const maskId = `gg-vol-mute-mask-${rawMaskId.replace(/:/g, "")}`;
  const muted = level <= 0;
  const showWave1 = level > 0;
  const showWave2 = level >= 0.34;
  const showWave3 = level >= 0.67;
  return (
    <svg
      width={Math.round((size * 22) / 18)}
      height={size}
      viewBox="0 0 22 18"
      fill="none"
      aria-hidden="true"
      {...rest}
    >
      {muted && (
        <defs>
          <mask id={maskId}>
            <rect width="22" height="18" fill="#ffffff" />
            <path
              d="M3.4 2.4L17.4 15.6"
              stroke="#000000"
              strokeWidth="2.9"
              strokeLinecap="round"
            />
          </mask>
        </defs>
      )}
      <path
        d="M2.2 6.8C1.65 6.8 1.2 7.25 1.2 7.8V10.2C1.2 10.75 1.65 11.2 2.2 11.2H5.15L9.15 14.45C9.68 14.88 10.45 14.5 10.45 13.82V4.18C10.45 3.5 9.68 3.12 9.15 3.55L5.15 6.8H2.2Z"
        fill="currentColor"
        mask={muted ? `url(#${maskId})` : undefined}
      />
      {muted ? (
        <path
          d="M3.4 2.4L17.4 15.6"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      ) : (
        <>
          {showWave1 && (
            <path
              d="M13.1 6.75C14.15 7.95 14.15 10.05 13.1 11.25"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          )}
          {showWave2 && (
            <path
              d="M15.65 4.85C17.55 7.1 17.55 10.9 15.65 13.15"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          )}
          {showWave3 && (
            <path
              d="M18.25 3.05C20.9 6.3 20.9 11.7 18.25 14.95"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          )}
        </>
      )}
    </svg>
  );
}

export function BatteryStatusIcon({
  size = 22,
  percent = 84,
  charging = false,
  onAcPower = false,
  ...rest
}: IconProps & { percent?: number; charging?: boolean; onAcPower?: boolean }) {
  const clamped = Math.max(4, Math.min(100, percent));
  const fillWidth = !charging && clamped >= 98 ? 15.4 : Math.round((clamped / 100) * 14.8 * 10) / 10;
  const fillColor = charging
    ? "#30d158"
    : clamped <= 20
      ? "#ff3b30"
      : "currentColor";
  return (
    <svg width={size} height={Math.round((size * 14) / 22)} viewBox="0 0 24 14" fill="none" aria-hidden="true" {...rest}>
      <rect
        x="1.1"
        y="1.9"
        width="18.8"
        height="10.2"
        rx="2.9"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.25"
      />
      <rect x="2.8" y="3.7" width={fillWidth} height="6.6" rx="1.45" fill={fillColor} />
      <path d="M21.2 5.15C21.85 5.32 22.35 6.08 22.35 7C22.35 7.92 21.85 8.68 21.2 8.85V5.15Z" fill="currentColor" fillOpacity="0.55" />
      {charging && (
        <path
          d="M11.35 2.75L8.25 7.3H10.55L9.55 11.25L12.75 6.7H10.45L11.35 2.75Z"
          fill="#ffffff"
          stroke="rgba(0,0,0,0.35)"
          strokeWidth="0.45"
          strokeLinejoin="round"
        />
      )}
      {!charging && onAcPower && clamped >= 98 && (
        <circle cx="10.5" cy="7" r="1.4" fill="var(--gg-battery-plug, #ffffff)" fillOpacity="0.88" />
      )}
    </svg>
  );
}

export function BluetoothStatusIcon({
  size = 15,
  enabled = true,
  connected = false,
  ...rest
}: IconProps & { enabled?: boolean; connected?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      style={{ opacity: enabled ? 1 : 0.42, ...(rest.style ?? {}) }}
      {...rest}
    >
      <path
        d="M5.1 5.6L12.7 12.1L9.0 15.4V2.6L12.7 5.9L5.1 12.4"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {connected && (
        <>
          <circle cx="2.75" cy="9" r="1.05" fill="currentColor" />
          <circle cx="15.25" cy="9" r="1.05" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function DisplayStatusIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <circle cx="9" cy="9" r="3.1" fill="currentColor" />
      <path
        d="M9 2.2V3.8M9 14.2V15.8M2.2 9H3.8M14.2 9H15.8M4.2 4.2L5.35 5.35M12.65 12.65L13.8 13.8M13.8 4.2L12.65 5.35M5.35 12.65L4.2 13.8"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function OverflowStatusIcon({ size = 14, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M4.2 5.2L8.0 9.0L4.2 12.8M9.8 5.2L13.6 9.0L9.8 12.8"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TrayDrawerStatusIcon({
  size = 15,
  open = false,
  hasItems: _hasItems = false,
  className = "",
  ...rest
}: IconProps & { open?: boolean; hasItems?: boolean }) {
  void _hasItems;
  const classes = `gg-mb-tray-chevron ${open ? "is-open" : ""} ${className}`.trim();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className={classes}
      {...rest}
    >
      <path
        d="M4.75 7.25L9 11.45L13.25 7.25"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function InputSourceBadge({ code = "EN" }: { code?: string }) {
  const clean = (code || "EN").trim().toUpperCase().slice(0, 3) || "EN";
  return (
    <span className="gg-mb-input-badge" aria-hidden="true">
      {clean}
    </span>
  );
}

export function ControlCenterStatusIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <rect x="2.1" y="2.8" width="13.8" height="5.2" rx="2.6" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="12.1" cy="5.4" r="1.75" fill="currentColor" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M4.7 9.9H13.3C14.79 9.9 16.0 11.11 16.0 12.6C16.0 14.09 14.79 15.3 13.3 15.3H4.7C3.21 15.3 2.0 14.09 2.0 12.6C2.0 11.11 3.21 9.9 4.7 9.9ZM5.7 10.75C4.68 10.75 3.85 11.58 3.85 12.6C3.85 13.62 4.68 14.45 5.7 14.45C6.72 14.45 7.55 13.62 7.55 12.6C7.55 11.58 6.72 10.75 5.7 10.75Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function SpotlightStatusIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <circle cx="7.8" cy="7.8" r="4.8" stroke="currentColor" strokeWidth="1.6" />
      <path d="M11.4 11.4L15.4 15.4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function NearbyShareIcon({ size = 18, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...rest}>
      <circle cx="10" cy="11.2" r="1.4" fill="currentColor" />
      <path
        d="M7.6 13.6A3.4 3.4 0 1 1 12.4 13.6"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
      <path
        d="M5.5 15.6A6.1 6.1 0 1 1 14.5 15.6"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
      <path
        d="M3.4 17.6A8.8 8.8 0 1 1 16.6 17.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function StageManagerIcon({ size = 22, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true" {...rest}>
      <rect x="3.1" y="4.9" width="2.4" height="3.1" rx="0.9" fill="currentColor" />
      <rect x="3.1" y="9.45" width="2.4" height="3.1" rx="0.9" fill="currentColor" />
      <rect x="3.1" y="14.0" width="2.4" height="3.1" rx="0.9" fill="currentColor" />
      <rect
        x="7.4"
        y="5.0"
        width="11.4"
        height="12.0"
        rx="2.6"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

export function ScreenMirroringIcon({ size = 22, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M7.2 14.2H5.1C3.88 14.2 2.9 13.22 2.9 12.0V6.2C2.9 4.98 3.88 4.0 5.1 4.0H12.9C14.12 4.0 15.1 4.98 15.1 6.2V7.8"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <rect
        x="7.3"
        y="8.0"
        width="11.8"
        height="9.6"
        rx="2.3"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
}

export function AppearanceToggleIcon({ size = 22, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true" {...rest}>
      <circle cx="11" cy="11" r="7.4" stroke="currentColor" strokeWidth="1.75" />
      <path d="M11 3.6A7.4 7.4 0 0 0 11 18.4V3.6Z" fill="currentColor" />
    </svg>
  );
}

export function DesktopToggleIcon({ size = 22, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true" {...rest}>
      <rect
        x="3.0"
        y="4.8"
        width="16.0"
        height="12.4"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <rect x="5.4" y="13.1" width="11.2" height="2.1" rx="1.05" fill="currentColor" />
      <line x1="6.4" y1="8.2" x2="15.6" y2="8.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function AudioOutputIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M5.7 11.4A4.0 4.0 0 1 1 12.3 11.4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M3.4 13.0A6.8 6.8 0 1 1 14.6 13.0"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path d="M9 9.7L12.6 14.3H5.4L9 9.7Z" fill="currentColor" />
    </svg>
  );
}

export function MediaPrevIcon({ size = 18, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...rest}>
      <path d="M9.7 5.3V14.7L3.1 10.0L9.7 5.3ZM16.8 5.3V14.7L10.2 10.0L16.8 5.3Z" fill="currentColor" />
    </svg>
  );
}

export function MediaNextIcon({ size = 18, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...rest}>
      <path d="M3.2 5.3L9.8 10.0L3.2 14.7V5.3ZM10.3 5.3L16.9 10.0L10.3 14.7V5.3Z" fill="currentColor" />
    </svg>
  );
}

export function MediaPlayIcon({ size = 20, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...rest}>
      <path d="M6.2 4.3L15.8 10.0L6.2 15.7V4.3Z" fill="currentColor" />
    </svg>
  );
}

export function MediaPauseIcon({ size = 20, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...rest}>
      <rect x="5.4" y="4.5" width="3.2" height="11.0" rx="1.1" fill="currentColor" />
      <rect x="11.4" y="4.5" width="3.2" height="11.0" rx="1.1" fill="currentColor" />
    </svg>
  );
}

/**
 * Sample non-proprietary Dock icons (Finder-slot, Browser, Terminal, Music, Settings, Legacy non-bleed, Trash).
 */
export function DockSampleIcon({
  kind,
  size = 52,
}: {
  kind: "finder" | "browser" | "terminal" | "music" | "notes" | "settings" | "legacy-win" | "trash";
  size?: number;
}) {
  if (kind === "finder") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gg-finder-l" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#65c4ff" />
            <stop offset="100%" stopColor="#1b6ef3" />
          </linearGradient>
          <linearGradient id="gg-finder-r" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#e8f6ff" />
            <stop offset="100%" stopColor="#b8dcff" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill="url(#gg-finder-r)" />
        <path d="M0 0H34C29.5 19 29.5 41 35 64H0V0Z" fill="url(#gg-finder-l)" />
        <path d="M22 21V26M42 21V26" stroke="#102542" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M19.5 40C25.5 45.5 38.5 45.5 44.5 40" stroke="#102542" strokeWidth="3.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "browser") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gg-browser-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#35a9ff" />
            <stop offset="100%" stopColor="#1752d8" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill="url(#gg-browser-bg)" />
        <circle cx="32" cy="32" r="20" fill="#ffffff" fillOpacity="0.16" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="1.5" />
        <path d="M32 17L38 32L32 47L26 32L32 17Z" fill="#ff5b49" opacity="0.95" transform="rotate(38 32 32)" />
        <path d="M32 32L26 32L32 47L38 32H32Z" fill="#f7f9fc" transform="rotate(38 32 32)" />
        <circle cx="32" cy="32" r="2.8" fill="#1752d8" />
      </svg>
    );
  }
  if (kind === "terminal") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gg-term-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#343a44" />
            <stop offset="100%" stopColor="#14181f" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill="url(#gg-term-bg)" />
        <rect x="6" y="6" width="52" height="52" rx="11" stroke="rgba(255,255,255,0.12)" strokeWidth="1.5" />
        <path d="M18 24L27 31.5L18 39" stroke="#53e28b" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M31 40H45" stroke="#eef3f8" strokeWidth="3.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "music") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gg-music-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff7452" />
            <stop offset="100%" stopColor="#df2d6b" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill="url(#gg-music-bg)" />
        <path
          d="M25 41V21.5L43 17.5V37"
          stroke="#ffffff"
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="21.5" cy="42.5" r="5" fill="#ffffff" />
        <circle cx="39.5" cy="38.5" r="5" fill="#ffffff" />
      </svg>
    );
  }
  if (kind === "notes") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect width="64" height="64" fill="#faf7ef" />
        <rect width="64" height="19" fill="#ffbe2e" />
        <path d="M12 31H52M12 42H46M12 52H36" stroke="#d5cdbc" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "settings") {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gg-set-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c5cbd4" />
            <stop offset="100%" stopColor="#6c7583" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" fill="url(#gg-set-bg)" />
        <circle cx="32" cy="32" r="17" stroke="#1f252e" strokeOpacity="0.72" strokeWidth="6" strokeDasharray="5 4.2" />
        <circle cx="32" cy="32" r="9.5" fill="#2c333e" stroke="#f0f4f9" strokeWidth="2" />
        <circle cx="32" cy="32" r="3.6" fill="#82c2ff" />
      </svg>
    );
  }
  if (kind === "legacy-win") {
    // Intentionally non-full-bleed silhouette to show macOS 27 squircle glass normalization plate.
    return (
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M8 14L24 6L40 14V34L24 42L8 34V14Z" fill="#f59e0b" />
        <path d="M24 6V42M8 14L24 22L40 14" stroke="#fffbeb" strokeWidth="2.4" strokeLinejoin="round" />
      </svg>
    );
  }
  // Trash slot (metallic translucent basket readable on both clear & solid light/dark glass)
  return (
    <svg width={size * 0.84} height={size * 0.84} viewBox="0 0 56 56" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="gg-trash-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#d8e1ec" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#8fa0b5" stopOpacity="0.88" />
        </linearGradient>
      </defs>
      <path
        d="M14 14H42L39.5 47C39.3 49 37.8 50.5 35.8 50.5H20.2C18.2 50.5 16.7 49 16.5 47L14 14Z"
        fill="url(#gg-trash-body)"
        stroke="#5d6e84"
        strokeOpacity="0.72"
        strokeWidth="1.7"
      />
      <ellipse cx="28" cy="14" rx="14" ry="3.6" fill="#edf2f7" stroke="#5d6e84" strokeOpacity="0.78" strokeWidth="1.5" />
      <path d="M22 21L23 44M28 21V44M34 21L33 44" stroke="#3c4b5e" strokeOpacity="0.48" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
