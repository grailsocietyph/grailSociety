/**
 * Pause signals — small, swappable detectors that decide when decorative effects should stop
 * animating. The animation engine only receives a `paused` boolean; it never inspects the page.
 * To support a new kind of overlay, add a signal (or use `requestEffectsPause`) — do not edit
 * the engine. The active list lives in `PAUSE_SIGNALS` in `src/lib/seasonal.ts`.
 *
 * ASSUMPTION (scrollLockSignal):
 *   Opaque full-screen overlays on this site lock page scrolling while open — today the mobile
 *   menu (`src/components/header.tsx`) and the product lightbox (`src/app/products/[id]/page.tsx`)
 *   both set `document.body.style.overflow = "hidden"`. While scrolling is locked the snow is
 *   hidden behind them, so it pauses.
 *
 *   An overlay that covers the screen WITHOUT locking scroll will not pause effects. That is
 *   intentional for the current translucent filter drawers (snow stays visible under them). For a
 *   future opaque overlay that doesn't lock scroll, either:
 *     - call `const release = requestEffectsPause("my-overlay")` when it opens and `release()`
 *       when it closes, or
 *     - write a new `PauseSignal` and add it to `PAUSE_SIGNALS`.
 */
import { useCallback, useSyncExternalStore } from "react";

export interface PauseSignal {
  /** For debugging. */
  name: string;
  /** Start watching; call `notify` whenever `isPaused()` may have changed. Returns cleanup. */
  subscribe(notify: () => void): () => void;
  /** Current state. Must be cheap and side-effect free. */
  isPaused(): boolean;
}

/** Browser tab hidden / window minimized. */
export const documentHiddenSignal: PauseSignal = {
  name: "document-hidden",
  subscribe(notify) {
    document.addEventListener("visibilitychange", notify);
    return () => document.removeEventListener("visibilitychange", notify);
  },
  isPaused: () => document.visibilityState === "hidden",
};

function isScrollLocked(el: HTMLElement): boolean {
  if (el.style.overflow === "hidden" || el.style.overflowY === "hidden") return true;
  return getComputedStyle(el).overflowY === "hidden";
}

/**
 * Page scrolling locked via `overflow: hidden` on <body> or <html> — inline style or class
 * (e.g. Tailwind `overflow-hidden`). Observes only the `style`/`class` attributes of those two
 * elements, never the subtree.
 */
export const scrollLockSignal: PauseSignal = {
  name: "scroll-lock",
  subscribe(notify) {
    const observer = new MutationObserver(notify);
    const options = { attributes: true, attributeFilter: ["style", "class"] };
    observer.observe(document.documentElement, options);
    observer.observe(document.body, options);
    return () => observer.disconnect();
  },
  isPaused: () => isScrollLocked(document.body) || isScrollLocked(document.documentElement),
};

/* -------- Manual opt-in (reference counted, so overlapping overlays work) -------- */

const pauseRequests = new Set<symbol>();
const manualListeners = new Set<() => void>();

/**
 * Pause effects until the returned `release` function is called. Safe to call `release` more
 * than once. Every request must be released before effects resume.
 */
export function requestEffectsPause(source: string): () => void {
  const token = Symbol(source);
  pauseRequests.add(token);
  manualListeners.forEach((l) => l());
  return () => {
    if (pauseRequests.delete(token)) manualListeners.forEach((l) => l());
  };
}

export const manualPauseSignal: PauseSignal = {
  name: "manual",
  subscribe(notify) {
    manualListeners.add(notify);
    return () => {
      manualListeners.delete(notify);
    };
  },
  isPaused: () => pauseRequests.size > 0,
};

// Dev-only console hook for testing: `const r = __seasonalEffects.requestEffectsPause("test"); r()`
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  Object.assign(window, { __seasonalEffects: { requestEffectsPause } });
}

/* -------- Hook -------- */

/** True while ANY of the given signals reports paused. `signals` should be a stable array. */
export function usePauseSignals(signals: readonly PauseSignal[]): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const cleanups = signals.map((s) => s.subscribe(notify));
      return () => cleanups.forEach((c) => c());
    },
    [signals]
  );
  const getSnapshot = useCallback(() => signals.some((s) => s.isPaused()), [signals]);
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
