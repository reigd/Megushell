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
      <g transform="translate(-1.2 0.3)">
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
 * Redrawn geometric menu bar status glyphs (1.5px optical stroke, crisp grid-snapped viewBox).
 */
export function WifiStatusIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M2.25 6.5C6.15 3.15 11.85 3.15 15.75 6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M4.75 9.25C7.2 7.1 10.8 7.1 13.25 9.25"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M7.25 11.9C8.3 11.0 9.7 11.0 10.75 11.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="9" cy="14.2" r="1.2" fill="currentColor" />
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
  size = 15,
  level = 0.72,
  ...rest
}: IconProps & { level?: number }) {
  const showLow = level > 0;
  const showHigh = level >= 0.48;
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M2.6 7.3H5.2L8.9 4.2V13.8L5.2 10.7H2.6C2.27 10.7 2 10.43 2 10.1V7.9C2 7.57 2.27 7.3 2.6 7.3Z"
        fill="currentColor"
      />
      {showLow && (
        <path
          d="M11.35 6.8C12.2 7.95 12.2 10.05 11.35 11.2"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      )}
      {showHigh && (
        <path
          d="M13.5 5.0C15.05 7.2 15.05 10.8 13.5 13.0"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      )}
      {!showLow && (
        <path
          d="M11.5 6.8L15.2 11.2M15.2 6.8L11.5 11.2"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function BatteryStatusIcon({
  size = 22,
  percent = 84,
  charging = false,
  ...rest
}: IconProps & { percent?: number; charging?: boolean }) {
  const clamped = Math.max(4, Math.min(100, percent));
  const fillWidth = !charging && clamped >= 98 ? 15.2 : Math.round((clamped / 100) * 14.5 * 10) / 10;
  return (
    <svg width={size} height={Math.round((size * 14) / 22)} viewBox="0 0 24 14" fill="none" aria-hidden="true" {...rest}>
      <rect
        x="1.2"
        y="2.1"
        width="18.6"
        height="9.8"
        rx="2.6"
        stroke="currentColor"
        strokeOpacity="0.82"
        strokeWidth="1.35"
      />
      <rect x="3.0" y="4.0" width={fillWidth} height="6.0" rx="1.2" fill="currentColor" />
      <path d="M21.2 5.2C21.85 5.35 22.3 6.1 22.3 7C22.3 7.9 21.85 8.65 21.2 8.8V5.2Z" fill="currentColor" fillOpacity="0.82" />
      {charging && (
        <path
          d="M11.2 3.4L8.6 7.2H10.7L9.8 10.6L12.6 6.8H10.5L11.2 3.4Z"
          fill="var(--gg-battery-bolt, #ffd60a)"
        />
      )}
    </svg>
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
