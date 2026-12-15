"use client";

import { useEffect, useRef } from "react";
import type { Range, SnowConfig, SnowLayer } from "@/lib/seasonal";
import {
  SPRITE_EXTENT,
  createSnowAtlas,
  releaseSnowAtlas,
  tierForSize,
  type SnowAtlas,
} from "./snow-sprites";

interface SnowfallProps {
  config: SnowConfig;
  /** Stop animating (frame stays frozen). Decided by pause signals outside this component. */
  paused: boolean;
  /** Multiplier on flake count; changes are applied gradually. */
  densityScale: number;
  /** Multiplier on flake opacity; changes are eased. */
  opacityScale: number;
}

interface Flake {
  alive: boolean;
  baseX: number;
  y: number;
  /** Destination sprite size in CSS px. */
  size: number;
  vy: number;
  opacity: number;
  amp1: number;
  amp2: number;
  freq1: number;
  freq2: number;
  phase1: number;
  phase2: number;
  windFactor: number;
  /** Rotation in radians and its speed (rad/s, signed). */
  angle: number;
  spin: number;
  /** Atlas detail tier and cell (design × tone). */
  tier: number;
  cell: number;
}

interface SnowEngine {
  start(): void;
  stop(): void;
  setScales(density: number, opacity: number): void;
  destroy(): void;
}

const TAU = Math.PI * 2;
const MAX_DT = 0.05; // s — prevents jumps after stalls/resume
const X_MARGIN = 30; // px — horizontal wrap happens off-screen
const FRAME_TOLERANCE_MS = 1; // jitter tolerance used until the display frame period is known
const MIN_GAP_RATIO = 0.6; // never draw two frames closer than 0.6 × frameInterval
const WAKE_LEAD = 0.8; // wake this many vsyncs before the target vsync (tolerates timer lateness)

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const lerp = ([min, max]: Range, t: number) => min + (max - min) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

function detectLowPower(): boolean {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  return (
    (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 4) ||
    (nav.deviceMemory !== undefined && nav.deviceMemory <= 4) ||
    nav.connection?.saveData === true
  );
}

function createSnowEngine(canvas: HTMLCanvasElement, config: SnowConfig): SnowEngine | null {
  const maybeCtx = canvas.getContext("2d");
  const maybeAtlas = createSnowAtlas(config.sprite);
  if (!maybeCtx || !maybeAtlas) return null;
  const ctx: CanvasRenderingContext2D = maybeCtx;
  const atlas: SnowAtlas = maybeAtlas;

  const lowPower = detectLowPower();
  const maxDpr = lowPower ? config.lowPower.maxDpr : config.maxDpr;
  // Render-rate cap (ms between drawn frames). Low-power devices use their lower limit.
  const targetFps = Math.min(config.maxFps, lowPower ? config.lowPower.fps : config.maxFps);
  const frameInterval = targetFps > 0 ? 1000 / targetFps : 0;
  const totalShare = config.layers.reduce((sum, l) => sum + l.share, 0) || 1;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let densityScale = 1;
  let opacityTarget = 1;
  let opacityCurrent = 1;
  let alive = 0;
  let time = 0; // s of animated time (does not advance while paused)
  let lastFrame = 0; // timestamp of the last DRAWN frame (0 = none since start/resume)
  let nextFrameAt = 0; // earliest timestamp at which the next frame may be drawn
  let spawnTimer = 0;
  let rafId = 0;
  let wakeTimer = 0; // setTimeout that hands off to the next rAF on high-refresh displays
  let vsync = 0; // estimated display frame period in ms (0 = not measured yet)
  let prevCallbackAt = 0; // timestamp of the previous rAF callback
  let chained = false; // true when this callback was requested directly from the previous one
  let resizeRafId = 0;
  let running = false;
  let seeded = false;

  const pool: Flake[] = Array.from({ length: config.count.max }, () => ({
    alive: false, baseX: 0, y: 0, size: 0, vy: 0, opacity: 0, amp1: 0, amp2: 0,
    freq1: 0, freq2: 0, phase1: 0, phase2: 0, windFactor: 1, angle: 0, spin: 0, tier: 0, cell: 0,
  }));

  function pickLayer(): SnowLayer {
    let roll = Math.random() * totalShare;
    for (const layer of config.layers) {
      roll -= layer.share;
      if (roll <= 0) return layer;
    }
    return config.layers[config.layers.length - 1];
  }

  /** (Re)initialise a flake with fresh random properties. Mutates in place — no allocation. */
  function spawn(f: Flake, y: number | null) {
    const layer = pickLayer();
    // Position within the layer drives size, speed and opacity together (depth cue).
    const depth = Math.random();
    const visibleSize = lerp(layer.size, depth);
    const amp = lerp(layer.sway, Math.random());

    f.alive = true;
    f.size = visibleSize / SPRITE_EXTENT; // sprite square incl. padding
    f.tier = tierForSize(atlas, visibleSize);
    f.angle = rand(0, TAU);
    f.spin = lerp(layer.spin, Math.random()) * (Math.random() < 0.5 ? -1 : 1);
    f.vy =
      lerp(layer.speed, clamp01(depth + rand(-0.15, 0.15))) *
      (1 + rand(-config.speedJitter, config.speedJitter));
    f.opacity = lerp(layer.opacity, clamp01(depth + rand(-0.15, 0.15)));
    f.amp1 = amp * 0.7;
    f.amp2 = amp * 0.3;
    f.freq1 = TAU / lerp(config.swayPeriods.primary, Math.random());
    f.freq2 = TAU / lerp(config.swayPeriods.secondary, Math.random());
    f.phase1 = rand(0, TAU);
    f.phase2 = rand(0, TAU);
    f.windFactor = layer.wind;
    f.cell = Math.floor(Math.random() * atlas.cells);
    f.baseX = rand(-X_MARGIN, width + X_MARGIN);
    f.y = y ?? -f.size - rand(0, 40);
  }

  function targetCount(): number {
    const { count } = config;
    const base =
      width < count.mobileBreakpoint
        ? count.mobile
        : Math.min(count.max, Math.max(count.min, Math.round((width * height) / count.areaPerFlake)));
    const scaled = base * (lowPower ? config.lowPower.countScale : 1) * densityScale;
    return Math.max(0, Math.min(pool.length, Math.round(scaled)));
  }

  function applySize(): boolean {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return false;
    dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const prevWidth = width;
    width = w;
    height = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingQuality = "high"; // resizing the canvas resets context state
    // Width change: keep flakes, just rescale horizontally. Height-only change (mobile address
    // bar): nothing to do — flakes simply fall a little further.
    if (prevWidth > 0 && prevWidth !== w) {
      const ratio = w / prevWidth;
      for (const f of pool) if (f.alive) f.baseX *= ratio;
    }
    return true;
  }

  /** Fill the screen on first use (after route scales are known), spread over the full height. */
  function ensureSeeded() {
    if (seeded || width === 0) return;
    seeded = true;
    const target = targetCount();
    for (let i = 0; i < target; i++) spawn(pool[i], rand(-20, height));
    alive = target;
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    for (const f of pool) {
      if (!f.alive) continue;
      const x =
        f.baseX +
        f.amp1 * Math.sin(f.freq1 * time + f.phase1) +
        f.amp2 * Math.sin(f.freq2 * time + f.phase2);
      const tier = atlas.tiers[f.tier];
      const cell = tier.cell;
      const half = f.size / 2;
      // Rotate around the flake centre: one setTransform per flake, no save/restore.
      const cos = Math.cos(f.angle) * dpr;
      const sin = Math.sin(f.angle) * dpr;
      ctx.setTransform(cos, sin, -sin, cos, x * dpr, f.y * dpr);
      ctx.globalAlpha = f.opacity * opacityCurrent;
      ctx.drawImage(tier.canvas, f.cell * cell, 0, cell, cell, -half, -half, f.size, f.size);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  function step(dt: number) {
    time += dt;
    opacityCurrent += (opacityTarget - opacityCurrent) * Math.min(1, dt * 1.5);
    const wind =
      config.wind.amplitude *
      (0.75 * Math.sin((TAU * time) / config.wind.period) +
        0.25 * Math.sin((TAU * time) / (config.wind.period * 0.37)));

    const target = targetCount();
    const span = width + X_MARGIN * 2;

    for (const f of pool) {
      if (!f.alive) continue;
      f.y += f.vy * dt;
      f.angle += f.spin * dt;
      f.baseX += wind * f.windFactor * dt;
      if (f.baseX > width + X_MARGIN) f.baseX -= span;
      else if (f.baseX < -X_MARGIN) f.baseX += span;

      if (f.y - f.size > height) {
        if (alive > target) {
          f.alive = false; // retire gradually when density drops
          alive--;
        } else {
          spawn(f, null);
        }
      }
    }

    // Add new flakes one at a time when density rises (e.g. leaving a product page).
    spawnTimer += dt;
    if (alive < target && spawnTimer >= config.count.spawnInterval) {
      for (const f of pool) {
        if (f.alive) continue;
        spawn(f, null);
        alive++;
        break;
      }
      spawnTimer = 0;
    }
  }

  function requestFrame(fromCallback: boolean) {
    chained = fromCallback;
    rafId = requestAnimationFrame(frame);
  }

  /**
   * After a draw, ask for the next animation frame — but on high-refresh displays don't wake on
   * every vsync just to skip it: sleep (one setTimeout) until shortly after the vsync before the
   * one nearest the due time, then request the animation frame, which lands on that vsync. Timers
   * never fire early, and waking `WAKE_LEAD` vsyncs ahead absorbs most timer lateness; landing a
   * vsync early only costs one cheap skipped callback. On 60 Hz, or before the display rate is
   * known, this is a plain direct rAF request.
   */
  function scheduleNext() {
    if (!frameInterval || !vsync) return requestFrame(true);
    const k = Math.round((nextFrameAt - lastFrame) / vsync); // vsyncs until the due one
    if (k <= 1) return requestFrame(true);
    const wait = lastFrame + (k - WAKE_LEAD) * vsync - performance.now();
    if (wait < 1) return requestFrame(true);
    wakeTimer = window.setTimeout(() => {
      wakeTimer = 0;
      if (running) requestFrame(false);
    }, wait);
  }

  /**
   * The rAF loop, capped to `frameInterval`. Frames are due on a fixed schedule
   * (nextFrameAt += interval), so the drawn rate averages exactly the cap at any refresh rate.
   * A frame is drawn on the vsync nearest its due time, and never sooner than 0.6 × interval
   * after the previous one (so never on adjacent vsyncs). Skipped callbacks do no canvas work.
   */
  function frame(now: number) {
    rafId = 0;
    // Learn the display frame period from back-to-back callbacks (self-corrects on monitor change).
    if (chained && prevCallbackAt) {
      const delta = now - prevCallbackAt;
      if (delta > 4 && delta < 50 && (!vsync || delta < vsync * 1.5)) {
        vsync = vsync ? vsync * 0.8 + delta * 0.2 : delta;
      }
    }
    prevCallbackAt = now;

    if (frameInterval) {
      if (lastFrame) {
        const tolerance = vsync ? vsync / 2 : FRAME_TOLERANCE_MS;
        if (now < nextFrameAt - tolerance || now - lastFrame < frameInterval * MIN_GAP_RATIO) {
          requestFrame(true);
          return;
        }
      }
      // Re-anchor after a stall or on (re)start instead of bursting to catch up.
      if (!lastFrame || now - nextFrameAt > frameInterval) nextFrameAt = now;
      nextFrameAt += frameInterval;
    }
    // Movement is scaled by real elapsed time, so speeds are identical at any frame rate.
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, MAX_DT) : 0;
    lastFrame = now;
    step(dt);
    draw();
    scheduleNext();
  }

  function cancelScheduled() {
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (wakeTimer) window.clearTimeout(wakeTimer);
    wakeTimer = 0;
  }

  const resizeObserver = new ResizeObserver(() => {
    cancelAnimationFrame(resizeRafId);
    resizeRafId = requestAnimationFrame(() => {
      if (!applySize()) return;
      ensureSeeded();
      if (!running) draw();
    });
  });

  applySize();
  resizeObserver.observe(canvas);

  return {
    start() {
      if (running) return;
      ensureSeeded();
      running = true;
      lastFrame = 0; // resume without a time jump (first frame uses dt = 0)
      prevCallbackAt = 0; // don't measure a "vsync" across the pause
      requestFrame(false);
    },
    stop() {
      running = false;
      cancelScheduled();
    },
    setScales(density, opacity) {
      densityScale = density;
      opacityTarget = opacity;
      if (!seeded) opacityCurrent = opacity; // first paint starts at the route's opacity
    },
    destroy() {
      running = false;
      cancelScheduled();
      cancelAnimationFrame(resizeRafId);
      resizeObserver.disconnect();
      releaseSnowAtlas(atlas);
    },
  };
}

/** Full-viewport, click-through Canvas 2D snowfall. Mount via `SeasonalEffects`, not directly. */
export default function Snowfall({ config, paused, densityScale, opacityScale }: SnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SnowEngine | null>(null);

  // Effects run in declaration order: create → apply route scales → start/stop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = createSnowEngine(canvas, config);
    engineRef.current = engine;
    return () => {
      engine?.destroy();
      engineRef.current = null;
    };
  }, [config]);

  useEffect(() => {
    engineRef.current?.setScales(densityScale, opacityScale);
  }, [config, densityScale, opacityScale]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (paused) engine.stop();
    else engine.start();
    return () => engine.stop();
  }, [config, paused]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 h-full w-full print:hidden"
    />
  );
}
