import type { SnowSpriteStyle } from "@/lib/seasonal";

/**
 * Six-arm crystalline snowflake sprites, drawn once at startup with Canvas paths and reused
 * every frame via `drawImage` — no path drawing happens while animating.
 *
 * Sprites are rendered in three detail tiers. Small flakes use a coarse cell with bolder,
 * simpler strokes; large flakes use a fine cell with every branch. Downscaling one big sprite to
 * 4–6 px would turn the thin branches into mush, so each size range gets art drawn for it.
 */

/** Tip-to-tip flake diameter as a fraction of the cell (the rest is padding for stroke width). */
export const SPRITE_EXTENT = 0.88;

export interface SnowAtlasTier {
  canvas: HTMLCanvasElement;
  /** Cell size in px. Cells are laid out in a single row. */
  cell: number;
  /** Use this tier for flakes up to this visible diameter (CSS px). */
  maxSize: number;
}

export interface SnowAtlas {
  /** Ordered small → large. */
  tiers: SnowAtlasTier[];
  /** Cells per tier: `variants × tones`. */
  cells: number;
}

interface Branch {
  /** Position along the arm (0 = centre, 1 = tip). */
  at: number;
  /** Length as a fraction of the arm. */
  len: number;
  /** Angle away from the arm in degrees (60 is the natural ice-crystal angle). */
  angle: number;
}

interface CrystalDesign {
  branches: Branch[];
  /** Optional hexagonal plate at the centre, radius as a fraction of the arm. */
  plate?: number;
}

/** Five recognisably different crystal habits. */
const DESIGNS: CrystalDesign[] = [
  // Stellar dendrite: three pairs of branches, getting shorter towards the tip.
  { branches: [{ at: 0.3, len: 0.3, angle: 60 }, { at: 0.54, len: 0.3, angle: 60 }, { at: 0.76, len: 0.18, angle: 60 }] },
  // Fern-like: two long swept-back pairs.
  { branches: [{ at: 0.4, len: 0.38, angle: 50 }, { at: 0.68, len: 0.26, angle: 50 }] },
  // Plate star: small hexagonal centre with a branch pair near each tip.
  { plate: 0.3, branches: [{ at: 0.66, len: 0.24, angle: 60 }] },
  // Forked star: a short inner pair and a V at each tip.
  { branches: [{ at: 0.42, len: 0.16, angle: 60 }, { at: 0.8, len: 0.2, angle: 38 }] },
  // Sectored: tiny centre plate with one wide pair per arm.
  { plate: 0.18, branches: [{ at: 0.5, len: 0.34, angle: 58 }] },
];

interface TierSpec {
  cell: number;
  maxSize: number;
  /** Core stroke width as a fraction of the cell. */
  line: number;
  /** Branches shorter than this (fraction of arm) are dropped at this tier. */
  minBranch: number;
  /** Max branch pairs kept per arm at this tier. */
  maxBranches: number;
}

const TIERS: TierSpec[] = [
  { cell: 24, maxSize: 7, line: 0.115, minBranch: 0.2, maxBranches: 1 }, // small 4–6 px
  { cell: 40, maxSize: 10.5, line: 0.08, minBranch: 0.15, maxBranches: 2 }, // medium 7–10 px
  { cell: 64, maxSize: Infinity, line: 0.058, minBranch: 0, maxBranches: 3 }, // large 11–14 px
];

const DEG = Math.PI / 180;

function tierBranches(design: CrystalDesign, tier: TierSpec): Branch[] {
  return design.branches
    .filter((b) => b.len >= tier.minBranch)
    .sort((a, b) => b.len - a.len)
    .slice(0, tier.maxBranches);
}

/** Adds the full six-fold crystal to the current path, centred on the origin. */
function traceCrystal(ctx: CanvasRenderingContext2D, design: CrystalDesign, arm: number, tier: TierSpec) {
  const branches = tierBranches(design, tier);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    ctx.moveTo(0, 0);
    ctx.lineTo(ux * arm, uy * arm);
    for (const b of branches) {
      const px = ux * arm * b.at;
      const py = uy * arm * b.at;
      for (const side of [-1, 1]) {
        const ba = a + side * b.angle * DEG;
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(ba) * arm * b.len, py + Math.sin(ba) * arm * b.len);
      }
    }
  }
  if (design.plate) {
    const r = arm * design.plate;
    ctx.moveTo(r, 0);
    for (let k = 1; k <= 6; k++) ctx.lineTo(Math.cos((k * Math.PI) / 3) * r, Math.sin((k * Math.PI) / 3) * r);
  }
}

function renderTier(spec: TierSpec, style: SnowSpriteStyle, designs: CrystalDesign[]): SnowAtlasTier | null {
  const tones = style.tones.length ? style.tones : ["255, 255, 255"];
  const canvas = document.createElement("canvas");
  canvas.width = spec.cell * designs.length * tones.length;
  canvas.height = spec.cell;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const arm = (spec.cell * SPRITE_EXTENT) / 2 - spec.cell * spec.line; // keep round caps inside the cell
  const core = spec.cell * spec.line;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  designs.forEach((design, d) => {
    tones.forEach((tone, t) => {
      const index = d * tones.length + t;
      ctx.save();
      ctx.translate(index * spec.cell + spec.cell / 2, spec.cell / 2);
      ctx.beginPath();
      traceCrystal(ctx, design, arm, spec);
      // 1) thin translucent icy edge — gives definition on white pages (not a glow, no blur)
      ctx.strokeStyle = `rgba(${style.edge}, ${style.edgeAlpha})`;
      ctx.lineWidth = core * 1.9;
      ctx.stroke();
      // 2) the crystal itself
      ctx.strokeStyle = `rgb(${tone})`;
      ctx.lineWidth = core;
      ctx.stroke();
      ctx.restore();
    });
  });

  return { canvas, cell: spec.cell, maxSize: spec.maxSize };
}

export function createSnowAtlas(style: SnowSpriteStyle): SnowAtlas | null {
  const count = Math.min(DESIGNS.length, Math.max(3, Math.floor(style.variants)));
  const designs = DESIGNS.slice(0, count);
  const tiers: SnowAtlasTier[] = [];
  for (const spec of TIERS) {
    const tier = renderTier(spec, style, designs);
    if (!tier) return null;
    tiers.push(tier);
  }
  return { tiers, cells: designs.length * Math.max(1, style.tones.length) };
}

/** Index of the tier to use for a flake of the given visible diameter. */
export function tierForSize(atlas: SnowAtlas, size: number): number {
  const i = atlas.tiers.findIndex((t) => size <= t.maxSize);
  return i === -1 ? atlas.tiers.length - 1 : i;
}

export function releaseSnowAtlas(atlas: SnowAtlas) {
  for (const t of atlas.tiers) {
    t.canvas.width = 0;
    t.canvas.height = 0;
  }
}
