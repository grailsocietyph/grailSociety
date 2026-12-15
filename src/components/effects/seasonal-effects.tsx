"use client";

/**
 * Decides WHETHER seasonal effects render on the current route; never animates anything itself.
 * The animation engine is code-split and only downloaded when an effect is actually active.
 */
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import {
  PAUSE_SIGNALS,
  SEASONAL_CONFIG,
  isPathExcluded,
  isSnowScheduled,
  resolveRouteRule,
} from "@/lib/seasonal";
import { usePauseSignals } from "./pause-signals";

const Snowfall = dynamic(() => import("./snowfall"), { ssr: false });

const snow = SEASONAL_CONFIG.snow;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(notify: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION_QUERY);
  mq.addEventListener("change", notify);
  return () => mq.removeEventListener("change", notify);
}
const getReducedMotion = () => window.matchMedia(REDUCED_MOTION_QUERY).matches;
const noopSubscribe = () => () => {};
// Evaluated in the browser on every render (incl. route changes), so the date is the visitor's
// "today" — never the build date — and `?snow=` overrides are picked up.
const getSnowScheduled = () => isSnowScheduled(snow);

export default function SeasonalEffects() {
  const pathname = usePathname() ?? "/";
  // Server snapshots are "off", so SSR/hydration always render nothing; the client then decides.
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => true);
  const scheduled = useSyncExternalStore(noopSubscribe, getSnowScheduled, () => false);

  if (reducedMotion || !scheduled || isPathExcluded(pathname, snow.excludePaths)) return null;

  const rule = resolveRouteRule(pathname, snow.routeRules);
  return <ActiveSnow densityScale={rule.density} opacityScale={rule.opacity} />;
}

/** Only mounted while snow is active, so pause signals subscribe only when they're needed. */
function ActiveSnow({ densityScale, opacityScale }: { densityScale: number; opacityScale: number }) {
  const paused = usePauseSignals(PAUSE_SIGNALS);
  return (
    <Snowfall config={snow} paused={paused} densityScale={densityScale} opacityScale={opacityScale} />
  );
}
