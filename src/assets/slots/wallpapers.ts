export interface WallpaperPreset {
  id: string;
  label: string;
  topLuminance: number;
  bottomLuminance: number;
  dominantAccent: string;
  dataUrl: string;
}

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Generated procedural Golden Gate-inspired wallpaper presets (no Apple wallpapers).
 * Replaceable slot: native live desktop wallpaper from IDesktopWallpaper overrides when attached in M2/M3.
 */
export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: "golden-gate-sunlit",
    label: "Golden Gate Sunlit",
    topLuminance: 0.72,
    bottomLuminance: 0.34,
    dominantAccent: "#0a84ff",
    dataUrl: encodeSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
      <defs>
        <linearGradient id="sky-day" x1="0.1" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stop-color="#87c3f0"/>
          <stop offset="34%" stop-color="#cfe7f8"/>
          <stop offset="60%" stop-color="#fce0b8"/>
          <stop offset="78%" stop-color="#35688f"/>
          <stop offset="100%" stop-color="#132c44"/>
        </linearGradient>
        <radialGradient id="sun-day" cx="72%" cy="54%" r="42%">
          <stop offset="0%" stop-color="#fff8de" stop-opacity="0.96"/>
          <stop offset="45%" stop-color="#ffd089" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#ffd089" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="water-day" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2e678c"/>
          <stop offset="100%" stop-color="#0f253a"/>
        </linearGradient>
      </defs>
      <rect width="1600" height="1000" fill="url(#sky-day)"/>
      <rect width="1600" height="1000" fill="url(#sun-day)"/>
      <path d="M0 640 Q280 560 560 615 Q890 655 1230 570 Q1430 535 1600 580 L1600 720 L0 720 Z" fill="#3b5369" opacity="0.58"/>
      <rect y="685" width="1600" height="315" fill="url(#water-day)"/>
      <path d="M290 715 L306 340 L322 715 M940 700 L958 270 L976 700" stroke="#c8452c" stroke-width="11" fill="none"/>
      <path d="M294 420 H318 M297 500 H315 M944 360 H972 M947 450 H969" stroke="#b33822" stroke-width="6"/>
      <path d="M0 545 Q150 610 306 342 Q630 620 958 274 Q1290 610 1600 470" stroke="#d44d33" stroke-width="6" fill="none"/>
      <path d="M0 615 H1600" stroke="#8b2d1b" stroke-width="7" opacity="0.88"/>
      <ellipse cx="1140" cy="830" rx="480" ry="70" fill="#ffd89c" opacity="0.22"/>
    </svg>`),
  },
  {
    id: "golden-gate-twilight",
    label: "Golden Gate Twilight",
    topLuminance: 0.28,
    bottomLuminance: 0.18,
    dominantAccent: "#ff6b4a",
    dataUrl: encodeSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
      <defs>
        <linearGradient id="sky-dusk" x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0%" stop-color="#14233b"/>
          <stop offset="36%" stop-color="#3a4c7a"/>
          <stop offset="62%" stop-color="#d46b5c"/>
          <stop offset="78%" stop-color="#f2a666"/>
          <stop offset="100%" stop-color="#111a2b"/>
        </linearGradient>
        <radialGradient id="sun-dusk" cx="62%" cy="62%" r="38%">
          <stop offset="0%" stop-color="#fff2cb" stop-opacity="0.95"/>
          <stop offset="55%" stop-color="#ff9d5c" stop-opacity="0.38"/>
          <stop offset="100%" stop-color="#ff9d5c" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1600" height="1000" fill="url(#sky-dusk)"/>
      <rect width="1600" height="1000" fill="url(#sun-dusk)"/>
      <path d="M0 675 Q320 595 660 650 T1600 620 L1600 1000 L0 1000 Z" fill="#131f33" opacity="0.92"/>
      <path d="M310 715 L324 350 L338 715 M925 695 L943 275 L961 695" stroke="#c84630" stroke-width="11" fill="none"/>
      <path d="M0 555 Q165 620 324 352 Q635 615 943 278 Q1280 612 1600 485" stroke="#d85239" stroke-width="5.5" fill="none"/>
      <path d="M0 622 H1600" stroke="#7c281b" stroke-width="6.5"/>
    </svg>`),
  },
  {
    id: "marin-midnight",
    label: "Marin Midnight",
    topLuminance: 0.11,
    bottomLuminance: 0.1,
    dominantAccent: "#0a84ff",
    dataUrl: encodeSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
      <defs>
        <linearGradient id="sky-night" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#07111e"/>
          <stop offset="48%" stop-color="#112c4e"/>
          <stop offset="100%" stop-color="#091322"/>
        </linearGradient>
        <radialGradient id="aurora-night" cx="56%" cy="46%" r="52%">
          <stop offset="0%" stop-color="#2e8cff" stop-opacity="0.34"/>
          <stop offset="55%" stop-color="#1d5f9e" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="#091322" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1600" height="1000" fill="url(#sky-night)"/>
      <rect width="1600" height="1000" fill="url(#aurora-night)"/>
      <path d="M0 660 Q360 585 780 640 T1600 595 L1600 1000 L0 1000 Z" fill="#08121f" opacity="0.95"/>
      <path d="M320 715 L334 360 L348 715 M950 700 L968 290 L986 700" stroke="#7b3228" stroke-width="10" fill="none" opacity="0.88"/>
      <path d="M0 560 Q170 620 334 362 Q650 618 968 292 Q1285 612 1600 495" stroke="#a04436" stroke-width="4.5" fill="none" opacity="0.8"/>
    </svg>`),
  },
  {
    id: "coastal-mist-bright",
    label: "Coastal Mist Bright",
    topLuminance: 0.85,
    bottomLuminance: 0.74,
    dominantAccent: "#007aff",
    dataUrl: encodeSvgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
      <defs>
        <linearGradient id="sky-mist" x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stop-color="#e5f0fb"/>
          <stop offset="52%" stop-color="#f5f8fc"/>
          <stop offset="100%" stop-color="#bdd2e6"/>
        </linearGradient>
        <radialGradient id="warm-mist" cx="68%" cy="40%" r="48%">
          <stop offset="0%" stop-color="#ffe7cc" stop-opacity="0.72"/>
          <stop offset="100%" stop-color="#f5f8fc" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1600" height="1000" fill="url(#sky-mist)"/>
      <rect width="1600" height="1000" fill="url(#warm-mist)"/>
      <path d="M0 710 Q380 650 820 695 T1600 660 L1600 1000 L0 1000 Z" fill="#9fb6cd" opacity="0.52"/>
      <path d="M320 740 L332 410 L344 740 M960 725 L974 345 L988 725" stroke="#d86c57" stroke-width="9" fill="none" opacity="0.68"/>
      <path d="M0 590 Q175 650 332 412 Q650 645 974 348 Q1290 640 1600 535" stroke="#e2816e" stroke-width="4.5" fill="none" opacity="0.64"/>
    </svg>`),
  },
];

export function getWallpaperPreset(id: string): WallpaperPreset {
  return WALLPAPER_PRESETS.find((preset) => preset.id === id) ?? WALLPAPER_PRESETS[0]!;
}
