import * as THREE from 'three';

import type { JumboStyle } from './eraArena';
import { createPainter, painterReady } from './painter';
import type { Painter } from './painterTypes';
import {
  applyLampMatrix,
  applyWoodGrainOverlay,
  buildPaintedFasciaPixelTexture,
  buildRollBoardPixelTexture,
  buildWoodBoardPixelTexture,
  paintJumboPixel,
} from './textures';

// Textures that need real type: the jersey (number and surname in the app's
// display face, collar, piping, fabric rib) and the championship banners in
// the rafters. Drawn with the platform brush (painter.ts: Skia on the phone,
// the browser canvas on the web) instead of the pixel painter in textures.ts,
// whose 5x7 font is fine at scoreboard distance but blocky on a chest.

/** Canvas rows run top-down; a DataTexture's row 0 is the bottom of the face. */
const flipInto = (src: Uint8Array, dst: Uint8Array, w: number, h: number) => {
  const row = w * 4;
  for (let y = 0; y < h; y++) dst.set(src.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
};

const lum = (hex: string) => {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
};
/** The number's fill: the secondary if it stands out on the primary, else white or ink. */
export const inkFor = (primary: string, secondary: string) =>
  Math.abs(lum(primary) - lum(secondary)) >= 0.25 ? secondary : lum(primary) > 0.5 ? '#141418' : '#f5f5f5';
const outlineFor = (primary: string, ink: string) => (ink === '#f5f5f5' || ink === '#141418' ? primary : lum(ink) > 0.5 ? '#141418' : '#f5f5f5');

export const JERSEY_W = 512;
export const JERSEY_H = 256;

/** "Shai Gilgeous-Alexander" -> "GILGEOUS-ALEXANDER"; suffixes dropped. */
const surname = (name: string) => {
  const parts = name.split(' ').filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w));
  return (parts.length > 1 ? parts.slice(1).join(' ') : parts[0] ?? '').toUpperCase();
};

export interface JerseyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Draws the team jersey (fabric rib, hem, V-neck, side seams, number and
 * surname) into `rect`, defaulting to the full painter canvas. Used by both
 * the standalone jersey texture and the skinned player atlas.
 */
export const drawJersey = (
  p: Painter,
  primary: string,
  secondary: string,
  number: number | null,
  name?: string,
  rect?: JerseyRect,
  maxNameWidth = 0.36,
) => {
  const ox = rect?.x ?? 0;
  const oy = rect?.y ?? 0;
  const W = rect?.w ?? p.w;
  const H = rect?.h ?? p.h;
  const sx = W / JERSEY_W;
  const sy = H / JERSEY_H;

  // Clip horizontal rects (side seams) to [ox, ox + W] so sub-region paints never spill.
  const clampedRect = (rx: number, ry: number, rw: number, rh: number, color: string) => {
    const x0 = Math.max(ox, rx);
    const x1 = Math.min(ox + W, rx + rw);
    if (x1 > x0) p.rect(x0, ry, x1 - x0, rh, color);
  };

  // u wraps the torso: 0.25 is the chest, 0.75 the back (see textures.ts).
  const chest = ox + W * 0.25;
  const back = ox + W * 0.75;
  p.rect(ox, oy, W, H, primary);
  // Rib of the mesh fabric: faint horizontal lines, cheap to draw.
  const ribStep = Math.max(2, Math.round(4 * sy));
  const ribH = Math.max(1, Math.round(sy));
  for (let y = 0; y < H; y += ribStep) p.rect(ox, oy + y, W, ribH, 'rgba(0,0,0,0.07)');
  // Hem and collar band.
  p.rect(ox, oy + H * 0.92, W, H * 0.08, secondary);
  p.rect(ox, oy + H * 0.08, W, H * 0.06, secondary);
  // V-neck on the chest: the trim color, with the body color cut back in.
  p.poly([chest - 34 * sx, oy + H * 0.08, chest + 34 * sx, oy + H * 0.08, chest, oy + H * 0.3], secondary);
  p.poly([chest - 20 * sx, oy + H * 0.08, chest + 20 * sx, oy + H * 0.08, chest, oy + H * 0.24], primary);
  // Side seams with white piping.
  for (const x of [ox, ox + W / 2, ox + W]) {
    clampedRect(x - 14 * sx, oy + H * 0.14, 28 * sx, H * 0.78, secondary);
    clampedRect(x - 16 * sx, oy + H * 0.14, 2 * sx, H * 0.78, 'rgba(255,255,255,0.75)');
    clampedRect(x + 14 * sx, oy + H * 0.14, 2 * sx, H * 0.78, 'rgba(255,255,255,0.75)');
  }
  if (number === null) return;
  const ink = inkFor(primary, secondary);
  const edge = outlineFor(primary, ink);
  const num = String(number);
  p.text(num, chest, oy + H * 0.72, H * 0.44, ink, { stroke: edge, strokeWidth: 9 * sy });
  p.text(num, back, oy + H * 0.76, H * 0.44, ink, { stroke: edge, strokeWidth: 9 * sy });
  if (name) {
    const label = surname(name);
    // Long names shrink to fit the back, as on a real jersey.
    const size = Math.min(H * 0.12, (W * maxNameWidth) / Math.max(1, p.textWidth(label, 100) / 100));
    p.text(label, back, oy + H * 0.29, size, ink, { stroke: edge, strokeWidth: 3 * sy });
  }
};

/**
 * Repaints `tex` (a JERSEY_W x JERSEY_H DataTexture) with the rich jersey.
 * Returns false when the platform brush isn't available, so the caller can
 * keep the pixel-font jersey.
 */
export const paintRichJersey = (
  tex: THREE.DataTexture, primary: string, secondary: string, number: number | null, name?: string,
): boolean => {
  const p = createPainter(JERSEY_W, JERSEY_H);
  if (!p) return false;
  drawJersey(p, primary, secondary, number, name);
  const px = p.pixels();
  if (!px) return false;
  flipInto(px, tex.image.data as Uint8Array, JERSEY_W, JERSEY_H);
  tex.needsUpdate = true;
  return true;
};

export const createJerseyDataTexture = (): THREE.DataTexture => {
  const tex = new THREE.DataTexture(new Uint8Array(JERSEY_W * JERSEY_H * 4), JERSEY_W, JERSEY_H, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

/* ------------------------------------------------------------------ */
/* Championship banners                                                 */
/* ------------------------------------------------------------------ */

export const BANNER_W = 128;
export const BANNER_H = 256;

/**
 * Every banner side by side in one texture (one draw per banner quad, one
 * texture for all of them): the franchise's title years, oldest first.
 */
export const buildBannerTexture = (years: number[], primary: string, secondary: string): THREE.DataTexture | null => {
  if (!years.length) return null;
  const W = BANNER_W * years.length;
  const p = createPainter(W, BANNER_H);
  if (!p) return null;
  const ink = inkFor(primary, secondary);
  years.forEach((year, i) => {
    const x = i * BANNER_W;
    const cx = x + BANNER_W / 2;
    p.rect(x, 0, BANNER_W, BANNER_H, primary);
    p.rect(x + 6, 6, BANNER_W - 12, BANNER_H - 12, secondary);
    p.rect(x + 12, 12, BANNER_W - 24, BANNER_H - 24, primary);
    p.text('CAMPEÕES', cx, 70, 22, ink);
    p.text('DA NBA', cx, 96, 22, ink);
    p.text(String(year), cx, 170, 50, '#f5f5f5', { stroke: secondary, strokeWidth: 5 });
    p.rect(cx - 28, 196, 56, 4, secondary);
  });
  const px = p.pixels();
  if (!px) return null;
  const data = new Uint8Array(W * BANNER_H * 4);
  flipInto(px, data, W, BANNER_H);
  const tex = new THREE.DataTexture(data, W, BANNER_H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

/* ------------------------------------------------------------------ */
/* Floor decals: the home team's type, laid over the hardwood           */
/* ------------------------------------------------------------------ */

/** Type alone on a transparent ground, mipmapped (the floor is seen edge-on). */
const decalTexture = (W: number, H: number, draw: (p: Painter) => void): THREE.DataTexture | null => {
  const p = createPainter(W, H);
  if (!p) return null;
  draw(p);
  const px = p.pixels();
  if (!px) return null;
  const data = new Uint8Array(W * H * 4);
  flipInto(px, data, W, H);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
};

/** One word as big as fits the canvas, with an outline. */
const fitWord = (p: Painter, word: string, color: string, edge: string, fill = 0.92) => {
  const size = Math.min(p.h * 0.82, (p.w * fill) / Math.max(1, p.textWidth(word, 100) / 100));
  p.text(word, p.w / 2, p.h / 2 + size * 0.36, size, color, { stroke: edge, strokeWidth: Math.max(4, size * 0.08) });
};

/** Center court: the nickname across the circle, the way a logo spills over it. */
export const buildCenterDecal = (nickname: string, primary: string, secondary: string) => {
  const ink = inkFor(primary, secondary);
  return decalTexture(1024, 512, (p) => fitWord(p, nickname.toUpperCase(), ink, outlineFor(primary, ink)));
};

/** A wordmark for the painted apron (the city, the nickname): light type, a dark edge. */
export const buildApronDecal = (word: string, primary: string, secondary: string, W = 1024, H = 128) => {
  const ink = lum(secondary) > 0.35 && Math.abs(lum(primary) - lum(secondary)) >= 0.25 ? secondary : '#f5f5f5';
  return decalTexture(W, H, (p) => fitWord(p, word.toUpperCase(), ink, 'rgba(0,0,0,0.55)', 0.96));
};

/* ------------------------------------------------------------------ */
/* The jumbotron on the far wall                                        */
/* ------------------------------------------------------------------ */

export const JUMBO_W = 768;
export const JUMBO_H = 256;

/** What the big screen shows. */
export interface JumboFace {
  homeLabel: string;
  awayLabel: string;
  home: number;
  away: number;
  period: string;
  clock: string;
  homeColor: string;
  awayColor: string;
  accent: string;
  /** The game's top scorer so far. */
  leader?: { name: string; pts: number };
  /** A moment: "DE TRÊS!" with the shooter, "REPLAY"... */
  message?: { title: string; sub?: string };
  /** The home team is on defense: the crowd gets told. */
  defense?: boolean;
}

export const createJumboTexture = () => {
  const tex = new THREE.DataTexture(new Uint8Array(JUMBO_W * JUMBO_H * 4), JUMBO_W, JUMBO_H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  return tex;
};

/** Repaints the jumbotron; falls back to the 5x7 pixel font when the painter isn't ready. */
export const paintJumbo = (tex: THREE.DataTexture, f: JumboFace, style: JumboStyle = 'modern'): boolean => {
  const dst = tex.image.data as Uint8Array;
  const W = JUMBO_W;
  const H = JUMBO_H;
  const TOP = 70;
  const block = 250;
  const p = painterReady() ? createPainter(W, H) : null;

  if (!p) {
    paintJumboPixel(dst, W, H, f, style);
    if (style !== 'modern') applyLampMatrix(dst, W, H, style);
    tex.needsUpdate = true;
    return true;
  }

  if (style === 'modern') {
    p.rect(0, 0, W, H, '#05060a');
    // Score bar: each team's color block with its tricode and score, the
    // period and clock between them.
    p.rect(0, 0, block, TOP, f.homeColor);
    p.rect(W - block, 0, block, TOP, f.awayColor);
    const onBlock = (c: string) => (lum(c) > 0.55 ? '#141418' : '#f5f5f5');
    p.text(f.homeLabel, 18, 54, 50, onBlock(f.homeColor), { align: 'left' });
    p.text(String(f.home), block - 64, 56, 60, onBlock(f.homeColor));
    p.text(f.awayLabel, W - block + 18, 54, 50, onBlock(f.awayColor), { align: 'left' });
    p.text(String(f.away), W - 64, 56, 60, onBlock(f.awayColor));
    p.text(f.clock ? `${f.period}  ${f.clock}` : f.period, W / 2, 52, 46, '#f5f5f5');
    p.rect(0, TOP, W, 4, f.accent);
    // The main panel.
    const mid = TOP + (H - TOP) / 2;
    const big = (word: string, color: string, size: number, y: number) => {
      const s = Math.min(size, (W * 0.92) / Math.max(1, p.textWidth(word, 100) / 100));
      p.text(word, W / 2, y, s, color, { stroke: '#000000', strokeWidth: Math.max(3, s * 0.05) });
    };
    if (f.message) {
      big(f.message.title, f.accent === '#f5f5f5' ? '#ffd23f' : f.accent, f.message.sub ? 104 : 130, f.message.sub ? mid + 22 : mid + 44);
      if (f.message.sub) big(f.message.sub.toUpperCase(), '#f5f5f5', 46, H - 16);
    } else if (f.defense) {
      big('DEFENSE!', '#f5f5f5', 140, mid + 48);
    } else if (f.leader) {
      p.text('CESTINHA DO JOGO', W / 2, TOP + 46, 30, f.accent === '#f5f5f5' ? '#ffd23f' : f.accent);
      big(f.leader.name.toUpperCase(), '#f5f5f5', 82, TOP + 122);
      p.text(`${f.leader.pts} PONTOS`, W / 2, H - 14, 36, '#c9c9c9');
    } else {
      big(f.homeLabel, f.homeColor, 120, mid + 42);
    }
    const px = p.pixels();
    if (!px) return false;
    flipInto(px, dst, W, H);
    tex.needsUpdate = true;
    return true;
  }

  // Retro bulb-matrix jumbotron: mono amber (80s) or 3-color amber/red/green (90s).
  const isTri = style === 'tri_color';
  const amber = '#ffb830';
  const amberDim = '#d28a24';
  const red = '#ff3422';
  const green = '#38e25c';
  const hCol = isTri ? green : amber;
  const aCol = isTri ? red : amber;
  const pCol = isTri ? red : amberDim;

  p.rect(0, 0, W, H, '#000000');
  // Outlined score boxes stay legible once quantized to the 4x4 bulb grid.
  p.rect(8, 6, block - 16, 4, hCol);
  p.rect(8, TOP - 8, block - 16, 4, hCol);
  p.rect(W - block + 8, 6, block - 16, 4, aCol);
  p.rect(W - block + 8, TOP - 8, block - 16, 4, aCol);
  p.text(f.homeLabel, 20, 54, 48, hCol, { align: 'left' });
  p.text(String(f.home), block - 64, 56, 58, amber);
  p.text(f.awayLabel, W - block + 20, 54, 48, aCol, { align: 'left' });
  p.text(String(f.away), W - 64, 56, 58, amber);
  p.text(f.clock ? `${f.period}  ${f.clock}` : f.period, W / 2, 52, 44, pCol);
  p.rect(0, TOP, W, 4, isTri ? red : amberDim);

  const mid = TOP + (H - TOP) / 2;
  const big = (word: string, color: string, size: number, y: number) => {
    const s = Math.min(size, (W * 0.90) / Math.max(1, p.textWidth(word, 100) / 100));
    p.text(word, W / 2, y, s, color);
  };
  if (f.message) {
    big(f.message.title, amber, f.message.sub ? 100 : 126, f.message.sub ? mid + 20 : mid + 42);
    if (f.message.sub) big(f.message.sub.toUpperCase(), isTri ? green : amberDim, 46, H - 16);
  } else if (f.defense) {
    big('DEFENSE!', isTri ? red : amber, 136, mid + 46);
  } else if (f.leader) {
    p.text('CESTINHA DO JOGO', W / 2, TOP + 46, 30, isTri ? green : amberDim);
    big(f.leader.name.toUpperCase(), amber, 80, TOP + 122);
    p.text(`${f.leader.pts} PONTOS`, W / 2, H - 14, 36, isTri ? green : amberDim);
  } else {
    big(f.homeLabel, amber, 118, mid + 40);
  }

  const px = p.pixels();
  if (!px) {
    paintJumboPixel(dst, W, H, f, style);
  } else {
    flipInto(px, dst, W, H);
  }
  applyLampMatrix(dst, W, H, style);
  tex.needsUpdate = true;
  return true;
};

/* ------------------------------------------------------------------ */
/* Retro courtside & upper fascia boards (painter + pixel fallback).   */
/* ------------------------------------------------------------------ */

const makeRepeatTex = (data: Uint8Array, W: number, H: number) => {
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
};

const woodInkHex = (primary: string, secondary: string) => {
  if (lum(primary) <= 0.50) return primary;
  if (lum(secondary) <= 0.45) return secondary;
  const c = new THREE.Color(primary).multiplyScalar(0.45);
  return `#${c.getHexString()}`;
};

const fitInBox = (p: Painter, word: string, cx: number, cy: number, maxW: number, maxH: number, color: string) => {
  const clean = word.trim().toUpperCase();
  if (!clean) return;
  const size = Math.min(maxH, maxW / Math.max(1, p.textWidth(clean, 100) / 100));
  p.text(clean, cx, cy + size * 0.35, size, color);
};

/** 80s hand-painted light wood courtside panels: stationary, unlit, team-color lettering. */
export const buildWoodCourtsideTexture = (
  primary: string,
  secondary: string,
  label?: string,
  nickname?: string,
  city?: string,
): THREE.DataTexture => {
  const leftWord = (nickname || city || label || 'NBA MANAGER').toUpperCase();
  const rightWord = 'NBA MANAGER';
  const p = painterReady() ? createPainter(512, 64) : null;
  if (!p) return buildWoodBoardPixelTexture(primary, secondary, [leftWord, rightWord]);

  const W = 512;
  const H = 64;
  const ink = woodInkHex(primary, secondary);
  const trim = lum(secondary) <= 0.55 ? secondary : ink;
  p.rect(0, 0, W, H, '#e0d2b2');
  p.rect(0, 0, W, 5, ink);
  p.rect(0, H - 5, W, 5, ink);
  p.rect(0, 6, W, 2, trim);
  p.rect(0, H - 8, W, 2, trim);
  // Small hand-painted corner blocks dividing the two boards.
  p.rect(6, 12, 6, H - 24, trim);
  p.rect(244, 12, 6, H - 24, trim);
  p.rect(262, 12, 6, H - 24, trim);
  p.rect(500, 12, 6, H - 24, trim);
  fitInBox(p, leftWord, 128, H / 2, 212, 40, ink);
  fitInBox(p, rightWord, 384, H / 2, 212, 40, ink);

  const px = p.pixels();
  if (!px) return buildWoodBoardPixelTexture(primary, secondary, [leftWord, rightWord]);
  const data = new Uint8Array(W * H * 4);
  flipInto(px, data, W, H);
  applyWoodGrainOverlay(data, W, H);
  return makeRepeatTex(data, W, H);
};

/** 90s 3-panel backlit roller boards stacked vertically for ~18 s roll transitions. */
export const buildRollCourtsideTexture = (
  primary: string,
  secondary: string,
  label?: string,
  nickname?: string,
  city?: string,
): THREE.DataTexture => {
  const s0 = (nickname ? (city ? `${city} ${nickname}` : nickname) : label || 'NBA MANAGER').toUpperCase();
  const s1 = 'NBA MANAGER';
  const s2 = label ? `${label}  DEFENSE` : 'DEFENSE';
  const p = painterReady() ? createPainter(512, 192) : null;
  if (!p) return buildRollBoardPixelTexture(primary, secondary, [s0, s1, s2]);

  const W = 512;
  const H = 192;
  const SH = 64;
  const inkLight = woodInkHex(primary, secondary);
  const inkOnPrimary = inkFor(primary, secondary);
  const accent = lum(secondary) > 0.2 ? secondary : '#e6e4dc';

  // Panel 0 (top): warm cream backlit print with team bars.
  p.rect(0, 0, W, SH, '#eee8d8');
  p.rect(0, 0, W, 4, '#181a20');
  p.rect(0, SH - 4, W, 4, '#181a20');
  p.rect(0, 4, 14, SH - 8, primary);
  p.rect(249, 4, 14, SH - 8, primary);
  p.rect(W - 14, 4, 14, SH - 8, primary);
  fitInBox(p, s0, 128, SH / 2, 210, 38, inkLight);
  fitInBox(p, s0, 384, SH / 2, 210, 38, inkLight);

  // Panel 1 (middle): solid team-primary backlit print.
  p.rect(0, SH, W, SH, primary);
  p.rect(0, SH, W, 4, '#181a20');
  p.rect(0, SH * 2 - 4, W, 4, '#181a20');
  p.rect(0, SH + 5, W, 3, accent);
  p.rect(0, SH * 2 - 8, W, 3, accent);
  fitInBox(p, s1, 128, SH + SH / 2, 216, 40, inkOnPrimary);
  fitInBox(p, s1, 384, SH + SH / 2, 216, 40, inkOnPrimary);

  // Panel 2 (bottom): deep navy backlit print with DEFENSE chant.
  const y2 = SH * 2;
  p.rect(0, y2, W, SH, '#141926');
  p.rect(0, y2, W, 4, '#0e1016');
  p.rect(0, H - 4, W, 4, '#0e1016');
  p.rect(0, y2 + 5, W, 3, primary);
  p.rect(0, H - 8, W, 3, primary);
  fitInBox(p, s2, 128, y2 + SH / 2, 216, 40, '#f6f4ec');
  fitInBox(p, s2, 384, y2 + SH / 2, 216, 40, '#f6f4ec');

  const px = p.pixels();
  if (!px) return buildRollBoardPixelTexture(primary, secondary, [s0, s1, s2]);
  const data = new Uint8Array(W * H * 4);
  flipInto(px, data, W, H);
  return makeRepeatTex(data, W, H);
};

/** 80s/90s static painted upper-ring fascia (unlit in 80s, lightly backlit in 90s). */
export const buildPaintedFasciaTexture = (
  primary: string,
  secondary: string,
  label?: string,
  nickname?: string,
  backlit = false,
): THREE.DataTexture => {
  const word = (nickname || label || 'NBA MANAGER').toUpperCase();
  const p = painterReady() ? createPainter(512, 64) : null;
  if (!p) return buildPaintedFasciaPixelTexture(primary, secondary, word, backlit);

  const W = 512;
  const H = 64;
  const bg = new THREE.Color(primary).lerp(new THREE.Color(backlit ? '#0e1016' : '#1a1816'), backlit ? 0.32 : 0.45);
  const trim = lum(secondary) > 0.2 ? secondary : '#e6e0ce';
  const ink = backlit ? '#f6f2e6' : '#e8e0ca';
  p.rect(0, 0, W, H, `#${bg.getHexString()}`);
  p.rect(0, 0, W, 5, trim);
  p.rect(0, H - 5, W, 5, trim);
  fitInBox(p, word, 148, H / 2, 236, 38, ink);
  fitInBox(p, 'NBA MANAGER', 384, H / 2, 200, 32, trim);

  const px = p.pixels();
  if (!px) return buildPaintedFasciaPixelTexture(primary, secondary, word, backlit);
  const data = new Uint8Array(W * H * 4);
  flipInto(px, data, W, H);
  return makeRepeatTex(data, W, H);
};
