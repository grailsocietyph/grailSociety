/**
 * Seasonal decorative effects (currently: winter snowfall).
 *
 * How snow gets switched on, highest priority first:
 *   1. Excluded routes (`excludePaths`) and `prefers-reduced-motion: reduce` always win → no snow.
 *   2. Preview override: `?snow=on` / `?snow=off` on any URL (kept in sessionStorage for the tab),
 *      `?snow=auto` clears it. Lets you preview out of season without touching this file.
 *   3. `NEXT_PUBLIC_SNOW=on|off` env var (whole deployment; needs rebuild/restart).
 *   4. `enabled` + the `start`–`end` date window below (evaluated in the visitor's browser).
 */
import {
  documentHiddenSignal,
  manualPauseSignal,
  scrollLockSignal,
  type PauseSignal,
} from "@/components/effects/pause-signals";

export type Range = readonly [min: number, max: number];

export interface SnowLayer {
  /** Fraction of all flakes that belong to this depth layer. */
  share: number;
  /** Visible flake diameter (tip to tip) in CSS px. */
  size: Range;
  /** Fall speed in CSS px per second. */
  speed: Range;
  opacity: Range;
  /** Total horizontal sway amplitude in CSS px. */
  sway: Range;
  /** Rotation speed in radians per second (direction is randomised per flake). */
  spin: Range;
  /** How strongly the shared wind pushes this layer (lighter, farther flakes drift more). */
  wind: number;
}

export interface SnowRouteRule {
  /** Path prefix, e.g. "/products/". */
  prefix: string;
  /** Multiplier on flake count. */
  density: number;
  /** Multiplier on flake opacity. */
  opacity: number;
}

export interface SnowSpriteStyle {
  /** Number of distinct six-arm crystal designs to use (3–5). */
  variants: number;
  /** "r, g, b" stroke tones for the crystal arms (white → faint icy blue); one is picked per flake. */
  tones: readonly string[];
  /**
   * "r, g, b" of a thin translucent icy-blue edge drawn under the arms. It is what keeps white
   * flakes visible on white pages; on dark backgrounds it just reads as a cold tint.
   */
  edge: string;
  /** Alpha of that edge stroke. */
  edgeAlpha: number;
}

export interface SnowConfig {
  enabled: boolean;
  /** Inclusive "MM-DD". The window may wrap into the new year (e.g. 12-01 → 01-06). */
  start: string;
  end: string;
  /** Routes where the effect never renders (prefix match on path segments). */
  excludePaths: readonly string[];
  routeRules: readonly SnowRouteRule[];
  count: {
    /** Desktop/tablet: one flake per this many CSS px² of viewport… */
    areaPerFlake: number;
    /** …clamped to [min, max]. */
    min: number;
    max: number;
    /** Fixed count below `mobileBreakpoint` width. */
    mobile: number;
    mobileBreakpoint: number;
    /** Seconds between new flakes when density increases (keeps changes gradual). */
    spawnInterval: number;
  };
  layers: readonly SnowLayer[];
  /** ± fraction of random variation applied to each flake's fall speed. */
  speedJitter: number;
  /** Seconds per sway cycle for the two summed sine waves. */
  swayPeriods: { primary: Range; secondary: Range };
  /** Shared wind: peak speed in px/s and seconds per full cycle. */
  wind: { amplitude: number; period: number };
  maxDpr: number;
  /** Render-rate cap. Slow-falling snow gains nothing above 60 fps on 120–144 Hz displays. */
  maxFps: number;
  lowPower: { countScale: number; fps: number; maxDpr: number };
  sprite: SnowSpriteStyle;
}

export const SEASONAL_CONFIG = {
  snow: {
    enabled: true,
    start: "12-01",
    end: "01-06",
    excludePaths: ["/admin"],
    routeRules: [{ prefix: "/products/", density: 0.4, opacity: 0.75 }],
    count: {
      areaPerFlake: 28_000,
      min: 30,
      max: 50,
      mobile: 24,
      mobileBreakpoint: 640,
      spawnInterval: 0.25,
    },
    layers: [
      // far: small, slow, faint, drifts most with the wind, turns slowly
      { share: 0.5, size: [4, 6], speed: [14, 24], opacity: [0.4, 0.6], sway: [4, 8], spin: [0.1, 0.35], wind: 1 },
      // mid
      { share: 0.35, size: [7, 10], speed: [24, 38], opacity: [0.55, 0.75], sway: [8, 14], spin: [0.15, 0.5], wind: 0.8 },
      // near: larger, faster, brighter — kept to a small share so the effect stays quiet
      { share: 0.15, size: [11, 14], speed: [38, 55], opacity: [0.65, 0.85], sway: [12, 22], spin: [0.2, 0.7], wind: 0.6 },
    ],
    speedJitter: 0.1,
    swayPeriods: { primary: [4, 9], secondary: [11, 17] },
    wind: { amplitude: 6, period: 25 },
    maxDpr: 2,
    maxFps: 60,
    lowPower: { countScale: 0.7, fps: 30, maxDpr: 1.5 },
    sprite: {
      variants: 5,
      tones: ["255, 255, 255", "236, 244, 253", "222, 235, 250"], // white → faint icy blue
      edge: "130, 165, 208", // soft steel blue
      edgeAlpha: 0.5,
    },
  } satisfies SnowConfig,
};

/**
 * Conditions that pause running effects (the animation stops; nothing is unmounted).
 * Add or remove entries here — the animation engine never needs to change.
 * See `src/components/effects/pause-signals.ts` for the assumptions each signal makes.
 */
export const PAUSE_SIGNALS: readonly PauseSignal[] = [
  documentHiddenSignal,
  scrollLockSignal,
  manualPauseSignal,
];

/* ------------------------------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------------------------- */

function monthDayValue(monthDay: string): number {
  const [month, day] = monthDay.split("-").map(Number);
  return month * 100 + day;
}

/** Is `date` inside the inclusive "MM-DD" window? Handles windows that wrap into the new year. */
export function isWithinSeason(date: Date, start: string, end: string): boolean {
  const today = (date.getMonth() + 1) * 100 + date.getDate();
  const from = monthDayValue(start);
  const to = monthDayValue(end);
  return from <= to ? today >= from && today <= to : today >= from || today <= to;
}

export function isPathExcluded(pathname: string, excludePaths: readonly string[]): boolean {
  return excludePaths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function resolveRouteRule(
  pathname: string,
  rules: readonly SnowRouteRule[]
): { density: number; opacity: number } {
  const rule = rules.find((r) => pathname.startsWith(r.prefix));
  return rule ? { density: rule.density, opacity: rule.opacity } : { density: 1, opacity: 1 };
}

const OVERRIDE_STORAGE_KEY = "gs-snow-override";
type Override = "on" | "off";

function asOverride(value: string | null | undefined): Override | null {
  return value === "on" || value === "off" ? value : null;
}

/**
 * Preview/testing override. Browser-only.
 * Precedence: `?snow=` query (persisted to sessionStorage) → sessionStorage → NEXT_PUBLIC_SNOW.
 */
export function readSnowOverride(): Override | null {
  if (typeof window === "undefined") return null;

  const param = new URLSearchParams(window.location.search).get("snow");
  const fromQuery = asOverride(param);
  try {
    if (fromQuery) sessionStorage.setItem(OVERRIDE_STORAGE_KEY, fromQuery);
    else if (param === "auto") sessionStorage.removeItem(OVERRIDE_STORAGE_KEY);
    const stored = asOverride(sessionStorage.getItem(OVERRIDE_STORAGE_KEY));
    if (fromQuery || stored) return fromQuery ?? stored;
  } catch {
    // Storage unavailable (privacy mode etc.) — the query param still applies to this page.
    if (fromQuery) return fromQuery;
  }

  // Must be referenced literally so Next.js inlines it at build time.
  return asOverride(process.env.NEXT_PUBLIC_SNOW);
}

/** Should snow run right now (ignoring route exclusion and reduced motion)? Browser-only. */
export function isSnowScheduled(config: SnowConfig, now: Date = new Date()): boolean {
  const override = readSnowOverride();
  if (override) return override === "on";
  return config.enabled && isWithinSeason(now, config.start, config.end);
}
