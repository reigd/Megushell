import "@fontsource-variable/inter";

/**
 * Replaceable typography slot for GGShell.
 * Keep proprietary fonts (e.g. SF Pro) out of the repo; swap this file locally if you drop in custom fonts.
 */
export const FONT_SLOT_META = {
  id: "inter-variable-ofl",
  familyName: "Inter Variable",
  license: "OFL-1.1",
  bundled: true,
} as const;

export const UI_FONT_FAMILY =
  '"Inter Variable", "Segoe UI Variable", system-ui, -apple-system, sans-serif';

export const MONO_FONT_FAMILY =
  '"Cascadia Mono", "Cascadia Code", ui-monospace, Consolas, monospace';

/**
 * Optical adjustments aligning Inter Variable proportions toward SF Pro metrics
 * (single-story lowercase tuning, crisp numeric clarity, tight editorial tracking).
 */
export const SF_PRO_METRIC_TUNING = {
  fontFeatureSettings: '"cv05" 1, "cv11" 1, "ss01" 1',
  trackingUi: "-0.014em",
  trackingDisplay: "-0.022em",
  trackingTightCaption: "-0.008em",
} as const;
