import * as THREE from 'three';

import { hasRestrictedArc, threePointRadius, type JumboStyle, type ScoreboardFaceStyle } from './eraArena';

// Every texture the court uses, painted pixel by pixel into DataTextures.
//
// There is no 2D canvas in React Native (the HTML prototype this scene grew out
// of drew its floor with one), and shipping image files would mean an asset
// pipeline for a handful of patterns. Computing them is cheap -- each one is
// built once when the screen opens -- and it lets the floor carry the home
// team's colors and tricode without a single bitmap per franchise.

export type RGB = [number, number, number];

export const hexToRgb = (hex: string): RGB => {
  const c = new THREE.Color(hex);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
};

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const luminance = ([r, g, b]: RGB) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/**
 * Deterministic noise in [0,1) -- the same floor every time the screen opens.
 * Integer mixing, not the usual sin() trick: the floor calls it for every one
 * of ~1.2M pixels, and on a phone's JS engine sin() was most of the build time.
 */
const hash = (x: number, y: number) => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

const finish = (data: Uint8Array, w: number, h: number, opts: { repeat?: boolean; srgb?: boolean } = {}) => {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  if (opts.srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
};

/* ------------------------------------------------------------------ */
/* A 5x7 bitmap font -- enough for tricodes and jersey numbers.        */
/* ------------------------------------------------------------------ */
const GLYPHS: { [ch: string]: string[] } = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};

/**
 * Is the point (u, v), in [0,1] across a block of text, inside a lit pixel?
 * Glyphs sit on a 6-wide cell (5 + 1 gap); v grows downward.
 */
const textCovers = (text: string, u: number, v: number): boolean => {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
  const cols = text.length * 6 - 1;
  const cx = Math.floor(u * cols);
  const cy = Math.floor(v * 7);
  const glyph = GLYPHS[text[Math.floor(cx / 6)]?.toUpperCase() ?? ' '] ?? GLYPHS[' '];
  const gx = cx % 6;
  return gx < 5 && glyph[cy]?.[gx] === '1';
};

/* ------------------------------------------------------------------ */
/* The floor.                                                          */
/* ------------------------------------------------------------------ */
/** Where the arena's lights pool on the floor (x, z in feet): painted brighter
 * into the floor here, and the spotlight beams in Arena.tsx fall on the same
 * spots, so the light and where it lands agree. */
export const LIGHT_POOLS: [number, number][] = [[-30, -10], [-30, 10], [0, 0], [30, -10], [30, 10]];

/** Floor extents in feet: the 94x50 court plus a painted apron on every side. */
export const FLOOR_L = 106;
export const FLOOR_W = 62;

/**
 * Hardwood with the court painted on it: maple strips running the length of
 * the floor, every line two inches wide, the lane and the apron in the home
 * team's color, the center circle carrying its tricode. Lines are painted
 * into the wood rather than drawn as geometry -- WebGL draws GL lines one
 * pixel wide whatever you ask for, which is most of why the old court read as
 * a wireframe.
 */
export const buildFloorTexture = (opts: {
  wood: string;
  primary: string;
  secondary: string;
  label: string;
  /** Run the rows the other way along the floor's width. The floor needs it
   *  on the phone and in the browser alike (Court3D passes true); without it
   *  the tricode and the wordmarks read upside down. */
  flipRows?: boolean;
  /** Paint the wordmarks and the center tricode in the pixel font. Off when
   *  Court3D lays the team's type over the floor with the real font instead
   *  (CourtDecals); default on. */
  pixelText?: boolean;
  /** Season end year for historical court lines (restricted arc from 1998,
   *  22 ft three-point arc in 1995-1997). Null or omitted = current rules. */
  year?: number | null;
}): THREE.DataTexture => {
  const pixelText = opts.pixelText !== false;
  const year = opts.year ?? null;
  const restrictedArc = hasRestrictedArc(year);
  // 1536 x 768: ~14.5 px per foot, so a two-inch line is still ~2.4 px wide,
  // and it builds in about half the time of 2048 x 1024 -- this runs on the
  // JS thread when the screen opens, on a phone.
  const W = 1536;
  const H = 768;
  const data = new Uint8Array(W * H * 4);
  const wood = hexToRgb(opts.wood);
  const primary = hexToRgb(opts.primary);
  const secondary = hexToRgb(opts.secondary);
  // Paint has to read against the wood; a near-black primary keeps a hint of grain.
  const paintAlpha = 0.86;
  const white: RGB = [246, 244, 238];
  const lineColor: RGB = luminance(primary) > 0.75 ? [24, 26, 32] : white;
  const textColor: RGB = luminance(secondary) < 0.2 && luminance(primary) < 0.2 ? white : secondary;

  const HALF_L = 47;
  const HALF_W = 25;
  const HOOP = 41.75;
  const LINE = 2 / 12; // two inches, in feet
  const LANE_HALF = 8;
  const LANE_LEN = 19;
  const THREE_R = threePointRadius(year);
  const CORNER_Z = 22;
  // The corner three runs straight from the baseline to where it meets the
  // arc: the hoop's 5.25 ft off the baseline plus sqrt(R^2 - 22^2).
  // In 1995-97 (R = 22), the radical is 0 so the arc meets the corner at x = HOOP.
  const CORNER_LEN = HALF_L - HOOP + Math.sqrt(Math.max(0, THREE_R * THREE_R - CORNER_Z * CORNER_Z));
  const BACKBOARD = HALF_L - 4; // the backboard's face, 4 ft in from the baseline
  const STRIP = 0.5; // visual maple strip width
  const BOARD = 6.5; // board length; ends are staggered strip to strip
  // Varnish under the lights, painted in rather than lit (PLANO-3D Etapa 1: no
  // extra light cost): arena lighting pools on the playing surface and falls
  // off over the apron. A few broad soft pools over each half and the center,
  // on top of a court-wide lift.
  // Every term is a product of an x part and a z part (a gaussian pool is
  // exp(-dx^2) * exp(-dz^2)), so they're tabled per column and per row once
  // instead of costing five exp() calls on each of the ~1.2M pixels.
  const POOLS = LIGHT_POOLS;
  const xOf = (col: number) => ((col + 0.5) / W) * FLOOR_L - FLOOR_L / 2;
  const zOf = (row: number) => {
    const zRaw = ((row + 0.5) / H) * FLOOR_W - FLOOR_W / 2;
    return opts.flipRows ? -zRaw : zRaw;
  };
  const gauss = (d: number) => Math.exp(-(d * d) / (2 * 15 * 15));
  const poolX = POOLS.map(([px]) => Float32Array.from({ length: W }, (_, c) => gauss(xOf(c) - px)));
  const poolZ = POOLS.map(([, pz]) => Float32Array.from({ length: H }, (_, r) => gauss(zOf(r) - pz)));
  const floorX = Float32Array.from({ length: W }, (_, c) => Math.max(0, 1 - Math.max(0, Math.abs(xOf(c)) - 44) / 9));
  const floorZ = Float32Array.from({ length: H }, (_, r) => Math.max(0, 1 - Math.max(0, Math.abs(zOf(r)) - 22) / 9));
  const sheen = (col: number, row: number) => {
    let s = 0;
    for (let p = 0; p < POOLS.length; p++) s += poolX[p][col] * poolZ[p][row];
    return 0.93 + 0.07 * floorX[col] * floorZ[row] + 0.06 * Math.min(1, s);
  };

  for (let row = 0; row < H; row++) {
    // Row 0 lands at -z on the rotated plane. Worked out on paper it should
    // have been +z; on screen the tricode's N came out mirrored, so this is
    // what the renderer actually does.
    const zRaw = ((row + 0.5) / H) * FLOOR_W - FLOOR_W / 2;
    const z = opts.flipRows ? -zRaw : zRaw;
    const az = Math.abs(z);
    // A row lies along one strip, so the strip, its board stagger and its long
    // seam are per row; the board's own look is worked out once per board.
    const strip = Math.floor((z + 100) / STRIP);
    const stagger = hash(strip, 11) * BOARD;
    const stripSeam = ((z + 100) / STRIP) % 1 < 0.06;
    let board = Number.NaN;
    let tone = 1, ph = 0, streak = 0, warm = 0;
    for (let col = 0; col < W; col++) {
      const x = ((col + 0.5) / W) * FLOOR_L - FLOOR_L / 2;
      const ax = Math.abs(x);

      // --- wood -------------------------------------------------------
      const along = (x + 100 + stagger) / BOARD; // staggered board ends
      const b = Math.floor(along);
      if (b !== board) {
        board = b;
        tone = 0.86 + hash(strip, board) * 0.22;
        ph = hash(board, strip) * 40;
        // Streaks across a quarter of the boards.
        streak = hash(strip, board + 7) < 0.25 ? Math.sin(z * 40 + ph) * 0.03 : 0;
        // A board is a touch warmer or cooler than its neighbors.
        warm = (hash(board + 3, strip) - 0.5) * 0.06;
      }
      // Grain: a slow wave along each board, phased per board so no two
      // match, the board's streak, and fine speckle.
      const grain = Math.sin(x * 2.3 + ph) * 0.035 + streak + (hash(col >> 1, row >> 1) - 0.5) * 0.05;
      // Seams: the long joint between strips and the butt joint where one
      // board ends and the next begins (~1 px, darker).
      const seam = stripSeam || (along - b) * BOARD < 0.07 ? 0.84 : 1;
      const lit = (tone + grain) * seam;
      let c: RGB = [wood[0] * lit * (1 + warm), wood[1] * lit, wood[2] * lit * (1 - warm)];

      // --- painted areas ---------------------------------------------
      const onCourt = ax <= HALF_L && az <= HALF_W;
      if (!onCourt) c = mix(c, mix(primary, [0, 0, 0], 0.18), paintAlpha);
      const sx = x >= 0 ? 1 : -1;
      const dLane = HALF_L - ax; // distance in from the baseline
      if (onCourt && dLane <= LANE_LEN && az <= LANE_HALF) c = mix(c, primary, paintAlpha);
      const rCenter = Math.sqrt(x * x + z * z);
      if (rCenter <= 6) c = mix(c, primary, paintAlpha);

      // A stripe of the second color just outside the boundary, all the way
      // round: the trim that makes a home floor look painted, not stained.
      if (!onCourt && Math.max(ax - HALF_L, az - HALF_W) <= 0.75 && Math.max(ax - HALF_L, az - HALF_W) > LINE) c = mix(c, secondary, 0.9);

      // Wordmark on the apron behind each baseline, facing the court.
      if (pixelText && ax > HALF_L + 1 && ax < HALF_L + 5.5 && az < 14) {
        const u = sx > 0 ? (z + 14) / 28 : (14 - z) / 28;
        // Read from midcourt: the edge farther from the court is the top.
        const v = 1 - (ax - (HALF_L + 1)) / 4.5;
        if (textCovers('NBA MANAGER', u, v)) c = white;
      }

      // --- lines --------------------------------------------------------
      let line = false;
      // Boundary.
      if ((ax <= HALF_L && Math.abs(az - HALF_W) <= LINE) || (az <= HALF_W && Math.abs(ax - HALF_L) <= LINE)) line = true;
      // Midcourt line and circles.
      if (az <= HALF_W && Math.abs(x) <= LINE / 2) line = true;
      if (Math.abs(rCenter - 6) <= LINE / 2 || Math.abs(rCenter - 2) <= LINE / 2) line = true;
      if (!line && onCourt) {
        const hx = sx * HOOP;
        const toHoop = Math.sqrt((x - hx) * (x - hx) + z * z);
        // Lane.
        if (dLane <= LANE_LEN && Math.abs(az - LANE_HALF) <= LINE / 2) line = true;
        if (az <= LANE_HALF && Math.abs(dLane - LANE_LEN) <= LINE / 2) line = true;
        // Free-throw circle: solid toward midcourt, dashed inside the lane.
        const ftDx = (x - sx * (HALF_L - LANE_LEN)) * sx;
        const ft = Math.sqrt(ftDx * ftDx + z * z);
        if (Math.abs(ft - 6) <= LINE / 2) {
          const inside = dLane > LANE_LEN;
          // Angle from the circle's own center, mirrored in x and z for 7 equal symmetric dashes.
          const dashIdx = Math.floor((Math.atan2(az, ftDx) / (Math.PI / 2)) * 7.5 + 0.5);
          if (inside || (dashIdx < 7 && dashIdx % 2 === 0)) line = true;
        }
        // Restricted area: a 4 ft arc toward midcourt, then straight back to
        // the backboard's face on both sides (introduced in 1997-98).
        if (restrictedArc) {
          if (Math.abs(toHoop - 4) <= LINE / 2 && sx * (hx - x) >= 0) line = true;
          if (Math.abs(az - 4) <= LINE / 2 && ax >= HOOP && ax <= BACKBOARD) line = true;
        }
        // Lane space marks, outside the lane: the low block (solid, 7-8 ft up
        // from the baseline, 8 in deep) and the hash marks at 11 and 14 ft.
        if (az > LANE_HALF && az <= LANE_HALF + 0.67 && dLane >= 7 && dLane <= 8) line = true;
        if (az > LANE_HALF && az <= LANE_HALF + 0.5 && (Math.abs(dLane - 11) <= LINE / 2 || Math.abs(dLane - 14) <= LINE / 2)) line = true;
        // Three-point line.
        if (dLane <= CORNER_LEN && Math.abs(az - CORNER_Z) <= LINE / 2) line = true;
        if (dLane >= CORNER_LEN && Math.abs(toHoop - THREE_R) <= LINE / 2 && az <= CORNER_Z + LINE / 2) line = true;
        // Coaching box ticks on the sidelines.
        if (Math.abs(ax - 28) <= LINE / 2 && az >= HALF_W - 3 && az <= HALF_W) line = true;
      }
      if (line) c = onCourt || az <= HALF_W + LINE ? lineColor : white;

      // The home emblem: a ring in the secondary color inside the center
      // circle, and the tricode across it, painted over the midcourt line the
      // way a logo is. Read from the near (+z) sideline: the far edge is the top.
      if (rCenter >= 4.75 && rCenter <= 5.35) c = mix(c, secondary, 0.92);
      if (pixelText && rCenter <= 5.2) {
        const tw = 8.4;
        const th = tw * 7 / (opts.label.length * 6 - 1);
        if (textCovers(opts.label, (x + tw / 2) / tw, (z + th / 2) / th)) c = textColor;
      }

      // The varnish is over everything -- wood, paint and lines alike.
      const v = sheen(col, row);
      const i = (row * W + col) * 4;
      data[i] = Math.max(0, Math.min(255, c[0] * v));
      data[i + 1] = Math.max(0, Math.min(255, c[1] * v));
      data[i + 2] = Math.max(0, Math.min(255, c[2] * v));
      data[i + 3] = 255;
    }
  }
  return finish(data, W, H);
};

/**
 * Tileable PBR normalMap + roughnessMap for the varnished maple court.
 * Built once on linear color space (~12ms), tiled over the 106x62 ft hardwood
 * so overhead PMREM arena lights glint realistically along individual maple
 * strips and staggered board seams without washing out the court.
 */
let cachedFloorPbr: { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } | null = null;
export const buildFloorPbrMaps = (): { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } => {
  if (cachedFloorPbr) return cachedFloorPbr;
  const W = 512;
  const H = 512;
  const norm = new Uint8Array(W * H * 4);
  const rough = new Uint8Array(W * H * 4);
  const STRIPS = 16; // 16 strips per tile -> ~32 px per strip
  const STRIP_H = H / STRIPS;
  const BOARD_W = 128; // 4 boards along each 512px tile

  for (let s = 0; s < STRIPS; s++) {
    const stagger = Math.floor(hash(s, 71) * BOARD_W);
    for (let dy = 0; dy < STRIP_H; dy++) {
      const y = s * STRIP_H + dy;
      // Subtle concave bevel right at the plank seam (dy = 0 or STRIP_H - 1).
      const seamY = dy === 0 ? -1 : dy === STRIP_H - 1 ? 1 : 0;
      for (let x = 0; x < W; x++) {
        const bx = (x + stagger) % BOARD_W;
        const boardId = Math.floor((x + stagger) / BOARD_W);
        const seamX = bx === 0 ? -1 : bx === BOARD_W - 1 ? 1 : 0;

        const boardSeed = hash(boardId + s * 37, s * 13);
        // Fine longitudinal wood grain ripple along x.
        const grain = Math.sin(x * 0.09 + boardSeed * 25 + Math.sin(y * 0.35) * 1.2) * 0.5 + 0.5;
        const micro = hash(x >> 1, y >> 1) - 0.5;

        // Tangent-space normal: neutral = (128, 128, 255).
        let nx = seamX * 0.52 + micro * 0.05;
        let ny = seamY * 0.52 + (grain - 0.5) * 0.08 + micro * 0.05;
        const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
        const idx = (y * W + x) * 4;
        norm[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        norm[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        norm[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        norm[idx + 3] = 255;

        // Varnish roughness: glossy boards (0.26-0.37), duller seams (0.62).
        const isSeam = seamX !== 0 || seamY !== 0;
        const rVal = isSeam
          ? 0.62
          : 0.26 + boardSeed * 0.11 + (grain - 0.5) * 0.03 + micro * 0.02;
        const rb = Math.max(30, Math.min(240, Math.round(rVal * 255)));
        rough[idx] = rb;
        rough[idx + 1] = rb;
        rough[idx + 2] = rb;
        rough[idx + 3] = 255;
      }
    }
  }

  const normalMap = finish(norm, W, H, { repeat: true, srgb: false });
  const roughnessMap = finish(rough, W, H, { repeat: true, srgb: false });
  normalMap.repeat.set(8, 5);
  roughnessMap.repeat.set(8, 5);
  cachedFloorPbr = { normalMap, roughnessMap };
  return cachedFloorPbr;
};

/* ------------------------------------------------------------------ */
/* Small props.                                                        */
/* ------------------------------------------------------------------ */

/** Orange pebbled leather with the eight black channels of a real ball. */
export const buildBallTexture = (): THREE.DataTexture => {
  // 512 x 256 (was 256 x 128): the close camera fills a good part of the
  // screen with the ball now, and the pebbling and channels need the pixels.
  const W = 512;
  const H = 256;
  const data = new Uint8Array(W * H * 4);
  const CH = 0.026; // channel half-width, in units of the radius
  for (let y = 0; y < H; y++) {
    const lat = (y / H) * Math.PI - Math.PI / 2;
    const cl = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * Math.PI * 2;
      // Pebbled leather: a grain of small raised dots (lit on one side, the
      // way a pebble catches light), over fine noise.
      const cell = hash(x >> 1, y >> 1);
      const dot = ((x + (y & 2)) & 3) < 2 && ((y & 3) < 2) ? 0.06 : -0.02;
      const pebble = 0.88 + cell * 0.1 + dot;
      // Distance to the nearest of the eight channels: a great circle through
      // the poles, the equator, and the two curved seams where the point's
      // distance along x sits at ~0.7 of the radius.
      const px = cl * Math.cos(lon);
      const d = Math.min(
        Math.abs(Math.sin(lon)) * cl,
        Math.abs(lat),
        Math.abs(Math.abs(px) - 0.7),
      );
      let c: RGB = [206 * pebble, 98 * pebble, 36 * pebble];
      if (d < CH) {
        // The groove: black rubber, a touch lighter toward its middle where
        // it is worn.
        const g = 1 - d / CH;
        c = [24 + g * 10, 18 + g * 6, 16 + g * 4];
      } else if (d < CH * 2.2) {
        // The leather dips into the channel: darker at the lip.
        const k = (d - CH) / (CH * 1.2);
        c = [c[0] * (0.7 + 0.3 * k), c[1] * (0.7 + 0.3 * k), c[2] * (0.7 + 0.3 * k)];
      }
      const i = (y * W + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  return finish(data, W, H, { repeat: true });
};

/** Diamond mesh for the net, alpha-cut so the strings are real holes. */
export const buildNetTexture = (): THREE.DataTexture => {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / S) * 8;
      const v = (y / S) * 6;
      const d1 = Math.abs(((u + v) % 1) - 0.5);
      const d2 = Math.abs(((u - v + 100) % 1) - 0.5);
      const on = d1 > 0.42 || d2 > 0.42;
      const i = (y * S + x) * 4;
      data[i] = 250; data[i + 1] = 250; data[i + 2] = 250; data[i + 3] = on ? 255 : 0;
    }
  }
  return finish(data, S, S, { repeat: true });
};

/** Soft round contact shadow -- one texture shared by every body and the ball. */
export const buildShadowTexture = (): THREE.DataTexture => {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - S / 2 + 0.5, y - S / 2 + 0.5) / (S / 2);
      const a = Math.max(0, 1 - d);
      const i = (y * S + x) * 4;
      data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = Math.round(255 * a * a * 0.85);
    }
  }
  return finish(data, S, S, { srgb: false });
};

/**
 * A jersey: team color, trim at the hem, and the number front and back. The
 * torso is a capsule, so u wraps around the body -- 0.25 is the chest and
 * 0.75 the back once the mesh faces +z.
 */
export const buildJerseyTexture = (primary: string, secondary: string, number: number | null): THREE.DataTexture => {
  const W = 128;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  paintJersey(data, W, H, hexToRgb(primary), hexToRgb(secondary), number);
  return finish(data, W, H);
};

export const paintJersey = (data: Uint8Array, W: number, H: number, primary: RGB, secondary: RGB, number: number | null) => {
  const text = number === null ? '' : String(number);
  const ink: RGB = Math.abs(luminance(primary) - luminance(secondary)) < 0.25
    ? (luminance(primary) > 0.5 ? [20, 20, 24] : [245, 245, 245])
    : secondary;
  for (let y = 0; y < H; y++) {
    const v = y / H; // 0 = bottom of the torso
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let c: RGB = primary;
      if (v < 0.08 || (v > 0.86 && v < 0.92)) c = secondary; // hem and collar trim
      // Side panels: a stripe down each side seam (u 0 and 0.5, between the
      // chest at 0.25 and the back at 0.75).
      if (v >= 0.08 && v <= 0.86 && (Math.abs(u - 0.5) < 0.025 || u < 0.025 || u > 0.975)) c = secondary;
      if (text) {
        for (const centre of [0.25, 0.75]) {
          const nw = 0.13 * text.length;
          const nu = (u - (centre - nw / 2)) / nw;
          const nv = 1 - (v - 0.3) / 0.42;
          if (textCovers(text, nu, nv)) c = ink;
        }
      }
      const i = (y * W + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
};

/**
 * A one-pixel-wide strip of horizontal bands, read by v (0 = bottom): the
 * shorts' waistband and the shoe's sole are painted this way instead of being
 * extra meshes (every mesh on a player is ten draw calls). Nearest filtering
 * keeps the band edges hard.
 */
export const buildBandTexture = (base: string, bands: { from: number; to: number; color: string }[]): THREE.DataTexture => {
  const H = 32;
  const data = new Uint8Array(H * 4);
  const baseRgb = hexToRgb(base);
  const rgbs = bands.map((b) => ({ ...b, rgb: hexToRgb(b.color) }));
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const c = rgbs.find((b) => v >= b.from && v < b.to)?.rgb ?? baseRgb;
    data[y * 4] = c[0]; data[y * 4 + 1] = c[1]; data[y * 4 + 2] = c[2]; data[y * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, 1, H, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
};

/* ------------------------------------------------------------------ */
/* Live numbers: the center-hung scoreboard and the shot clocks.        */
/* ------------------------------------------------------------------ */
// Painted with the same 5x7 font, into DataTextures that are repainted only
// when a number changes (PLANO-3D Etapa 5) -- never per frame.
//
// Rects are given in screen terms (x from the left, y from the TOP); row 0 of
// a DataTexture is the bottom of the face, as on the jerseys and LED boards.

const fillRect = (data: Uint8Array, W: number, H: number, x: number, yTop: number, w: number, h: number, c: RGB) => {
  for (let sy = Math.max(0, yTop); sy < Math.min(H, yTop + h); sy++) {
    const row = H - 1 - sy;
    for (let sx = Math.max(0, x); sx < Math.min(W, x + w); sx++) {
      const i = (row * W + sx) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
};

/** `text` `h` pixels tall, centered on cx, its glyphs kept at their 5:7 shape. */
const drawText = (data: Uint8Array, W: number, H: number, text: string, cx: number, yTop: number, h: number, c: RGB) => {
  if (!text) return;
  const w = Math.round((h * (text.length * 6 - 1)) / 7);
  const x0 = Math.round(cx - w / 2);
  for (let sy = Math.max(0, yTop); sy < Math.min(H, yTop + h); sy++) {
    const row = H - 1 - sy;
    for (let sx = Math.max(0, x0); sx < Math.min(W, x0 + w); sx++) {
      if (!textCovers(text, (sx - x0 + 0.5) / w, (sy - yTop + 0.5) / h)) continue;
      const i = (row * W + sx) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
};

/** A team color made bright enough to read as lit text on a black screen. */
const litColor = (hex: string): RGB => {
  const c = hexToRgb(hex);
  return luminance(c) < 0.35 ? mix(c, [255, 255, 255], 0.45) : c;
};

export interface ScoreboardFace {
  homeLabel: string;
  awayLabel: string;
  home: number;
  away: number;
  period: string;
  clock: string;
  homeColor: string;
  awayColor: string;
}

const SB_W = 256;
const SB_H = 128;

export const buildScoreboardTexture = (): THREE.DataTexture => {
  const data = new Uint8Array(SB_W * SB_H * 4);
  fillRect(data, SB_W, SB_H, 0, 0, SB_W, SB_H, [6, 7, 10]);
  return finish(data, SB_W, SB_H);
};

/** Tricodes over a color bar on each side, the period between them, the two
 *  scores big, and the game clock along the bottom. */
export const paintScoreboard = (
  tex: THREE.DataTexture,
  f: ScoreboardFace,
  style: ScoreboardFaceStyle = 'modern',
) => {
  const data = tex.image.data as Uint8Array;
  const W = SB_W;
  const H = SB_H;
  if (style === 'modern') {
    const white: RGB = [250, 250, 246];
    const amber: RGB = [255, 196, 64];
    fillRect(data, W, H, 0, 0, W, H, [6, 7, 10]);
    fillRect(data, W, H, 8, 6, 104, 5, hexToRgb(f.homeColor));
    fillRect(data, W, H, 144, 6, 104, 5, hexToRgb(f.awayColor));
    drawText(data, W, H, f.homeLabel, 60, 16, 18, litColor(f.homeColor));
    drawText(data, W, H, f.awayLabel, 196, 16, 18, litColor(f.awayColor));
    drawText(data, W, H, f.period, 128, 18, 14, amber);
    drawText(data, W, H, String(f.home), 60, 44, 44, white);
    drawText(data, W, H, String(f.away), 196, 44, 44, white);
    drawText(data, W, H, f.clock, 128, 98, 22, amber);
    tex.needsUpdate = true;
    return;
  }

  // Retro incandescent bulb faces: mono amber (80s) or amber + red (90s).
  const isDuo = style === 'bulb_duo';
  const amber: RGB = [255, 184, 50];
  const amberDim: RGB = [226, 152, 42];
  const red: RGB = [255, 58, 36];
  const cream: RGB = [244, 224, 178];
  fillRect(data, W, H, 0, 0, W, H, [4, 4, 5]);
  if (isDuo) {
    fillRect(data, W, H, 8, 6, 104, 4, mix(hexToRgb(f.homeColor), [0, 0, 0], 0.42));
    fillRect(data, W, H, 144, 6, 104, 4, mix(hexToRgb(f.awayColor), [0, 0, 0], 0.42));
  } else {
    fillRect(data, W, H, 8, 38, W - 16, 2, [34, 26, 16]);
    fillRect(data, W, H, 8, 92, W - 16, 2, [34, 26, 16]);
  }
  drawText(data, W, H, f.homeLabel, 60, 16, 18, isDuo ? cream : amberDim);
  drawText(data, W, H, f.awayLabel, 196, 16, 18, isDuo ? cream : amberDim);
  drawText(data, W, H, f.period, 128, 18, 14, isDuo ? red : amberDim);
  drawText(data, W, H, String(f.home), 60, 44, 44, amber);
  drawText(data, W, H, String(f.away), 196, 44, 44, amber);
  drawText(data, W, H, f.clock, 128, 98, 22, isDuo ? red : amber);

  // Subtle 2x2 lamp-bulb dot mask so digits read as incandescent bulbs.
  for (let y = 0; y < H; y++) {
    const oy = y & 1;
    for (let x = 0; x < W; x++) {
      const k = oy === 0 ? ((x & 1) === 0 ? 1.0 : 0.76) : ((x & 1) === 0 ? 0.76 : 0.42);
      const i = (y * W + x) * 4;
      data[i] = Math.round(data[i] * k);
      data[i + 1] = Math.round(data[i + 1] * k);
      data[i + 2] = Math.round(data[i + 2] * k);
    }
  }
  tex.needsUpdate = true;
};

const SC_W = 64;
const SC_H = 32;

export const buildShotClockTexture = (): THREE.DataTexture => {
  const data = new Uint8Array(SC_W * SC_H * 4);
  fillRect(data, SC_W, SC_H, 0, 0, SC_W, SC_H, [4, 4, 6]);
  return finish(data, SC_W, SC_H);
};

/** Red digits, as shot clocks are. Blank when there is no possession. */
export const paintShotClock = (tex: THREE.DataTexture, seconds: number | null) => {
  const data = tex.image.data as Uint8Array;
  fillRect(data, SC_W, SC_H, 0, 0, SC_W, SC_H, [4, 4, 6]);
  if (seconds !== null) drawText(data, SC_W, SC_H, String(seconds), SC_W / 2, 5, 22, [255, 46, 30]);
  tex.needsUpdate = true;
};

/** Scrolling courtside & fascia LED: broadcast-grade dot-matrix diode grid in team colors.
 *  `coarse` widens the diode pitch for early-2000s boards; false keeps `now` bit-identical. */
export const buildLedTexture = (
  primary: string,
  secondary: string,
  label?: string,
  coarse = false,
): THREE.DataTexture => {
  const W = 512;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  const p = hexToRgb(primary);
  const s = hexToRgb(secondary);
  const bright: RGB = luminance(p) < 0.16 ? s : p;
  const accent: RGB = luminance(s) < 0.18 ? [230, 232, 238] : s;
  const darkBase = mix([8, 10, 16], bright, 0.22);

  for (let y = 0; y < H; y++) {
    const v = 1 - y / H;
    const pitchY = coarse
      ? ((y & 3) === 0 ? 0.44 : (y & 3) === 3 ? 0.80 : 1.0)
      : ((y & 1) === 0 ? 1.0 : 0.82);
    for (let x = 0; x < W; x++) {
      const u = (x % 256) / 256;
      const pitchX = coarse
        ? ((x & 3) === 0 ? 0.44 : (x & 3) === 3 ? 0.80 : 1.0)
        : ((x % 3) === 0 ? 0.86 : 1.0);
      const diode = pitchX * pitchY;

      // Rich team-tinted dark LED backdrop with subtle sweep wave.
      const wave = 0.5 + 0.5 * Math.sin((u * Math.PI * 2) + v * 2.5);
      let c: RGB = mix(darkBase, bright, wave * 0.24);

      // Sleek top & bottom team neon trim lines.
      if (v < 0.08 || v > 0.92) c = mix(bright, accent, 0.35);

      // Diagonal broadcast chevron dividers around the team badge block.
      const diag = ((u * 8 + v * 0.65) % 1 + 1) % 1;
      if ((u > 0.61 && u < 0.65 || u > 0.94 && u < 0.98) && diag < 0.45) {
        c = accent;
      }

      // Team badge panel.
      if (u >= 0.66 && u <= 0.92 && v > 0.14 && v < 0.86) {
        c = mix(bright, [20, 22, 28], 0.18);
        if (label && textCovers(label, (u - 0.70) / 0.18, (v - 0.26) / 0.48)) {
          c = [248, 249, 252];
        }
      }

      // Crisp NBA MANAGER wordmark on the dark-gradient side.
      if (textCovers('NBA MANAGER', (u - 0.06) / 0.52, (v - 0.24) / 0.52)) {
        c = [242, 244, 248];
      }

      const i = (y * W + x) * 4;
      data[i] = Math.round(c[0] * diode);
      data[i + 1] = Math.round(c[1] * diode);
      data[i + 2] = Math.round(c[2] * diode);
      data[i + 3] = 255;
    }
  }
  return finish(data, W, H, { repeat: true });
};

/* ------------------------------------------------------------------ */
/* Retro boards & lamp-matrix helpers (and pixel-font fallbacks).       */
/* ------------------------------------------------------------------ */

const asciiForPixel = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[º°]/g, '').toUpperCase();

/** Draw `text` scaled to fit inside `maxW` pixels, centered on (cx, yTop..yTop+h). */
const drawFitText = (
  data: Uint8Array,
  W: number,
  H: number,
  text: string,
  cx: number,
  yTop: number,
  h: number,
  maxW: number,
  c: RGB,
) => {
  const clean = asciiForPixel(text).trim();
  if (!clean) return;
  const cols = clean.length * 6 - 1;
  const naturalW = (h * cols) / 7;
  const fitH = naturalW > maxW ? Math.max(7, Math.floor((h * maxW) / naturalW)) : h;
  const top = yTop + Math.round((h - fitH) / 2);
  drawText(data, W, H, clean, cx, top, fitH, c);
};

/** Readable team ink on a light painted wood board. */
const woodInkRgb = (primary: string, secondary: string): RGB => {
  const p = hexToRgb(primary);
  if (luminance(p) <= 0.50) return p;
  const s = hexToRgb(secondary);
  if (luminance(s) <= 0.45) return s;
  return mix(p, [20, 20, 24], 0.55);
};

/** Subtle matte plywood grain and panel seams over an 80s painted wood texture. */
export const applyWoodGrainOverlay = (data: Uint8Array, W: number, H: number) => {
  for (let y = 0; y < H; y++) {
    const band = Math.sin(y * 0.55) * 0.025;
    for (let x = 0; x < W; x++) {
      const seam = (x % 256) < 3 || (x % 256) > 253 ? 0.68 : 1.0;
      const grain = 0.96 + band + (hash(x >> 1, y >> 1) - 0.5) * 0.06;
      const k = seam * grain;
      const i = (y * W + x) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round(data[i] * k)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(data[i + 1] * k)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(data[i + 2] * k)));
    }
  }
};

/** 80s hand-painted light-wood courtside boards (pixel-font fallback when painter is unavailable). */
export const buildWoodBoardPixelTexture = (
  primary: string,
  secondary: string,
  words: [string, string],
): THREE.DataTexture => {
  const W = 512;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  const ink = woodInkRgb(primary, secondary);
  const accent = mix(hexToRgb(secondary), ink, 0.35);
  fillRect(data, W, H, 0, 0, W, H, [224, 210, 178]);
  fillRect(data, W, H, 0, 0, W, 5, ink);
  fillRect(data, W, H, 0, H - 5, W, 5, ink);
  fillRect(data, W, H, 0, 6, W, 2, accent);
  fillRect(data, W, H, 0, H - 8, W, 2, accent);
  drawFitText(data, W, H, words[0], 128, 16, 32, 224, ink);
  drawFitText(data, W, H, words[1], 384, 16, 32, 224, ink);
  applyWoodGrainOverlay(data, W, H);
  return finish(data, W, H, { repeat: true });
};

/** 90s 3-panel backlit roller boards stacked vertically (pixel-font fallback). */
export const buildRollBoardPixelTexture = (
  primary: string,
  secondary: string,
  strips: [string, string, string],
): THREE.DataTexture => {
  const W = 512;
  const H = 192;
  const SH = 64;
  const data = new Uint8Array(W * H * 4);
  const p = hexToRgb(primary);
  const s = hexToRgb(secondary);
  const inkOnLight = woodInkRgb(primary, secondary);
  const inkOnP: RGB = Math.abs(luminance(p) - luminance(s)) >= 0.25
    ? s
    : luminance(p) > 0.5 ? [20, 22, 28] : [245, 245, 242];

  // Strip 0: cream backlit panel with team stripes.
  fillRect(data, W, H, 0, 0, W, SH, [238, 232, 216]);
  fillRect(data, W, H, 0, 0, W, 4, [24, 26, 32]);
  fillRect(data, W, H, 0, SH - 4, W, 4, [24, 26, 32]);
  fillRect(data, W, H, 0, 4, 14, SH - 8, p);
  fillRect(data, W, H, W - 14, 4, 14, SH - 8, p);
  drawFitText(data, W, H, strips[0], 128, 16, 30, 212, inkOnLight);
  drawFitText(data, W, H, strips[0], 384, 16, 30, 212, inkOnLight);

  // Strip 1: team-primary backlit panel.
  fillRect(data, W, H, 0, SH, W, SH, p);
  fillRect(data, W, H, 0, SH, W, 4, [24, 26, 32]);
  fillRect(data, W, H, 0, SH * 2 - 4, W, 4, [24, 26, 32]);
  fillRect(data, W, H, 0, SH + 5, W, 3, inkOnP);
  fillRect(data, W, H, 0, SH * 2 - 8, W, 3, inkOnP);
  drawFitText(data, W, H, strips[1], 128, SH + 16, 30, 220, inkOnP);
  drawFitText(data, W, H, strips[1], 384, SH + 16, 30, 220, inkOnP);

  // Strip 2: deep navy backlit panel with team accent frame.
  const y2 = SH * 2;
  fillRect(data, W, H, 0, y2, W, SH, [20, 25, 38]);
  fillRect(data, W, H, 0, y2, W, 4, [14, 16, 22]);
  fillRect(data, W, H, 0, H - 4, W, 4, [14, 16, 22]);
  fillRect(data, W, H, 0, y2 + 5, W, 3, litColor(primary));
  fillRect(data, W, H, 0, H - 8, W, 3, litColor(primary));
  drawFitText(data, W, H, strips[2], 128, y2 + 16, 30, 220, [246, 244, 236]);
  drawFitText(data, W, H, strips[2], 384, y2 + 16, 30, 220, [246, 244, 236]);

  return finish(data, W, H, { repeat: true });
};

/** 80s/90s static painted upper-ring fascia (pixel-font fallback). */
export const buildPaintedFasciaPixelTexture = (
  primary: string,
  secondary: string,
  word: string,
  backlit: boolean,
): THREE.DataTexture => {
  const W = 512;
  const H = 64;
  const data = new Uint8Array(W * H * 4);
  const p = hexToRgb(primary);
  const s = hexToRgb(secondary);
  const bg = backlit ? mix(p, [14, 16, 22], 0.32) : mix(p, [26, 24, 22], 0.45);
  const trim = luminance(s) > 0.2 ? s : [230, 224, 206] as RGB;
  const ink: RGB = backlit ? [246, 242, 230] : [232, 224, 202];
  fillRect(data, W, H, 0, 0, W, H, bg);
  fillRect(data, W, H, 0, 0, W, 5, trim);
  fillRect(data, W, H, 0, H - 5, W, 5, trim);
  drawFitText(data, W, H, word, 148, 16, 30, 230, ink);
  drawFitText(data, W, H, 'NBA MANAGER', 384, 18, 26, 200, trim);
  return finish(data, W, H, { repeat: true });
};

const BULB_4X4 = [
  0.12, 0.48, 0.48, 0.12,
  0.48, 1.00, 1.00, 0.48,
  0.48, 1.00, 1.00, 0.48,
  0.12, 0.48, 0.48, 0.12,
];

/** Quantize an RGBA jumbotron buffer into a 4x4 incandescent lamp-bulb matrix in place. */
export const applyLampMatrix = (
  data: Uint8Array,
  W: number,
  H: number,
  mode: 'mono_amber' | 'tri_color',
) => {
  const amber: RGB = [255, 182, 46];
  const red: RGB = [255, 52, 34];
  const green: RGB = [56, 226, 92];
  for (let cy = 0; cy < H; cy += 4) {
    for (let cx = 0; cx < W; cx += 4) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let dy = 0; dy < 4; dy++) {
        const row = (cy + dy) * W + cx;
        for (let dx = 0; dx < 4; dx++) {
          const i = (row + dx) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          sr += r;
          sg += g;
          sb += b;
          if (r > mr) mr = r;
          if (g > mg) mg = g;
          if (b > mb) mb = b;
        }
      }
      const ar = sr / 16;
      const ag = sg / 16;
      const ab = sb / 16;
      let lamp: RGB = amber;
      let level: number;
      if (mode === 'mono_amber') {
        const lumAvg = (0.299 * ar + 0.587 * ag + 0.114 * ab) / 255;
        const lumMax = (0.299 * mr + 0.587 * mg + 0.114 * mb) / 255;
        level = Math.min(1, lumAvg * 0.72 + lumMax * 0.48);
      } else {
        if (ar > ag * 1.45 && ar > ab * 1.45) lamp = red;
        else if (ag > ar * 1.25 && ag > ab * 1.25) lamp = green;
        else lamp = amber;
        const avgPeak = Math.max(ar, ag, ab) / 255;
        const maxPeak = Math.max(mr, mg, mb) / 255;
        level = Math.min(1, avgPeak * 0.72 + maxPeak * 0.48);
      }
      const lit = level > 0.06;
      for (let dy = 0; dy < 4; dy++) {
        const row = (cy + dy) * W + cx;
        for (let dx = 0; dx < 4; dx++) {
          const k = BULB_4X4[dy * 4 + dx];
          const i = (row + dx) * 4;
          if (lit) {
            const gain = level * k;
            data[i] = Math.min(255, Math.round(4 + lamp[0] * gain));
            data[i + 1] = Math.min(255, Math.round(4 + lamp[1] * gain));
            data[i + 2] = Math.min(255, Math.round(4 + lamp[2] * gain));
          } else {
            // Unlit bulb housing dot.
            const dim = Math.round(3 + 6 * k);
            data[i] = dim;
            data[i + 1] = Math.round(dim * 0.9);
            data[i + 2] = Math.round(dim * 0.8);
          }
          data[i + 3] = 255;
        }
      }
    }
  }
};

/** Pixel-font jumbotron fallback when the Skia/Canvas painter font is unavailable. */
export const paintJumboPixel = (
  data: Uint8Array,
  W: number,
  H: number,
  f: {
    homeLabel: string;
    awayLabel: string;
    home: number;
    away: number;
    period: string;
    clock: string;
    homeColor: string;
    awayColor: string;
    accent: string;
    leader?: { name: string; pts: number };
    message?: { title: string; sub?: string };
    defense?: boolean;
  },
  style: JumboStyle,
) => {
  const TOP = 70;
  const block = 250;
  fillRect(data, W, H, 0, 0, W, H, [4, 5, 8]);
  const amber: RGB = [255, 184, 48];
  const amberDim: RGB = [210, 140, 34];
  const red: RGB = [255, 52, 34];
  const green: RGB = [56, 226, 92];
  const white: RGB = [245, 245, 245];

  if (style === 'modern') {
    const hc = hexToRgb(f.homeColor);
    const ac = hexToRgb(f.awayColor);
    const acc = hexToRgb(f.accent);
    const onH: RGB = luminance(hc) > 0.55 ? [20, 20, 24] : white;
    const onA: RGB = luminance(ac) > 0.55 ? [20, 20, 24] : white;
    fillRect(data, W, H, 0, 0, block, TOP, hc);
    fillRect(data, W, H, W - block, 0, block, TOP, ac);
    fillRect(data, W, H, 0, TOP, W, 4, acc);
    drawFitText(data, W, H, f.homeLabel, 78, 16, 38, 120, onH);
    drawFitText(data, W, H, String(f.home), block - 64, 14, 42, 108, onH);
    drawFitText(data, W, H, f.awayLabel, W - block + 78, 16, 38, 120, onA);
    drawFitText(data, W, H, String(f.away), W - 64, 14, 42, 108, onA);
    drawFitText(data, W, H, f.clock ? `${f.period} ${f.clock}` : f.period, W / 2, 18, 34, 240, white);
  } else {
    const hCol = style === 'tri_color' ? green : amber;
    const aCol = style === 'tri_color' ? red : amber;
    const pCol = style === 'tri_color' ? red : amberDim;
    fillRect(data, W, H, 8, 6, block - 16, 4, hCol);
    fillRect(data, W, H, 8, TOP - 8, block - 16, 4, hCol);
    fillRect(data, W, H, W - block + 8, 6, block - 16, 4, aCol);
    fillRect(data, W, H, W - block + 8, TOP - 8, block - 16, 4, aCol);
    fillRect(data, W, H, 0, TOP, W, 4, style === 'tri_color' ? red : amberDim);
    drawFitText(data, W, H, f.homeLabel, 74, 16, 36, 114, hCol);
    drawFitText(data, W, H, String(f.home), block - 64, 14, 40, 104, amber);
    drawFitText(data, W, H, f.awayLabel, W - block + 74, 16, 36, 114, aCol);
    drawFitText(data, W, H, String(f.away), W - 64, 14, 40, 104, amber);
    drawFitText(data, W, H, f.clock ? `${f.period} ${f.clock}` : f.period, W / 2, 18, 32, 240, pCol);
  }

  const mainCol = style === 'modern' ? white : amber;
  const subCol = style === 'tri_color' ? green : style === 'mono_amber' ? amberDim : white;
  const defCol = style === 'tri_color' ? red : mainCol;
  if (f.message) {
    drawFitText(data, W, H, f.message.title, W / 2, f.message.sub ? 96 : 112, f.message.sub ? 76 : 96, W * 0.9, mainCol);
    if (f.message.sub) drawFitText(data, W, H, f.message.sub, W / 2, 194, 38, W * 0.88, subCol);
  } else if (f.defense) {
    drawFitText(data, W, H, 'DEFENSE!', W / 2, 112, 98, W * 0.9, defCol);
  } else if (f.leader) {
    drawFitText(data, W, H, 'CESTINHA DO JOGO', W / 2, 86, 26, W * 0.85, subCol);
    drawFitText(data, W, H, f.leader.name, W / 2, 126, 62, W * 0.9, mainCol);
    drawFitText(data, W, H, `${f.leader.pts} PONTOS`, W / 2, 204, 30, W * 0.7, subCol);
  } else {
    drawFitText(data, W, H, f.homeLabel, W / 2, 112, 96, W * 0.85, mainCol);
  }
};
