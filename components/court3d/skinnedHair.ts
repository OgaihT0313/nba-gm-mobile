import * as THREE from 'three';

// Shared head hairline/ear/beard geometry, rest-pose sculpted 3D hair builder
// (with lazy headband-compressed variants), and module-cached roughnessMap
// generator for the skinned GLB player body.
//
// All coordinates for the 3D hair geometries are in rest-pose `headMount` space
// (meters, Y-up, +Z front, +X player-left, origin at the rest `head` bone).

export const HEAD_UV_PAD = 0.004;

export type HeadAtlasBox = readonly [number, number, number, number];

export interface HeadFaceMouth {
  mouth: readonly [number, number];
  uv_per_m: readonly [number, number];
}

export type HairFadeGroup = 0 | 1 | 2;

export interface HeadbandTransform {
  pos: readonly [number, number, number];
  rotX: number;
  scale: readonly [number, number, number];
  cylinderHeight: number;
}

// Single snug headband transform in headMount space (meters) shared by both
// the headband mesh and the headband-compressed hair variants. Clears the bare
// skull by ~4 mm front/sides/back (including the occiput bulge) so skin never
// pokes through on bald players, while hair compresses to <= 1.5 mm underneath.
export const HEADBAND_TRANSFORM: HeadbandTransform = {
  pos: [0, 0.168, -0.006],
  rotX: -0.04,
  scale: [0.213, 0.255, 0.284],
  cylinderHeight: 0.135,
};

export interface SkinnedHairLibrary {
  /** Returns a session-shared geometry for `(styleIdx, headbandOn)` (null when bald). */
  get: (styleIdx: number, headbandOn: boolean) => THREE.BufferGeometry | null;
}

const MAX_HAIR_TRIS = 3500;
const ROUGHNESS_MAP_SIZE = 256;
const SKIN_ROUGHNESS = 0.65;
const HAIR_ROUGHNESS = 0.90;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  if (Math.abs(e1 - e0) < 1e-8) return x >= e1 ? 1 : 0;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const smootherstep = (e0: number, e1: number, x: number): number => {
  if (Math.abs(e1 - e0) < 1e-8) return x >= e1 ? 1 : 0;
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/* ------------------------------------------------------------------ */
/* Monotone cubic Hermite (PCHIP) spline for smooth, overshoot-free   */
/* hairline, sideburn, ear-arch, nape, and beard contours.            */
/* ------------------------------------------------------------------ */

type Knot = readonly [number, number];

interface PchipSpline {
  xs: readonly number[];
  ys: readonly number[];
  ms: readonly number[];
}

const buildPchip = (knots: readonly Knot[], zeroEnds = true): PchipSpline => {
  const n = knots.length;
  const xs = knots.map((k) => k[0]);
  const ys = knots.map((k) => k[1]);
  const ds: number[] = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    ds[i] = (ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]);
  }
  const ms: number[] = new Array<number>(n).fill(0);
  if (!zeroEnds && n >= 2) {
    ms[0] = ds[0];
    ms[n - 1] = ds[n - 2];
  }
  for (let i = 1; i < n - 1; i++) {
    if (ds[i - 1] * ds[i] <= 0) {
      ms[i] = 0;
    } else {
      const h0 = xs[i] - xs[i - 1];
      const h1 = xs[i + 1] - xs[i];
      const w0 = 2 * h1 + h0;
      const w1 = h1 + 2 * h0;
      ms[i] = (w0 + w1) / (w0 / ds[i - 1] + w1 / ds[i]);
    }
  }
  return { xs, ys, ms };
};

const evalPchip = (sp: PchipSpline, x: number): number => {
  const { xs, ys, ms } = sp;
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const h = xs[hi] - xs[lo];
  const t = (x - xs[lo]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * ys[lo] + h10 * h * ms[lo] + h01 * ys[hi] + h11 * h * ms[hi];
};

/* ------------------------------------------------------------------ */
/* Shared ear, hairline, and beard contours in (|phiDeg|, vLoc).      */
/* ------------------------------------------------------------------ */

// Tight oval matching the sculpted ear footprint in make_player_body.py
// (|phi| ~ 90..116 deg, v_loc ~ 0.30..0.55, tilted ~10 deg back at top).
const EAR_CENTER_PHI = 103.0;
const EAR_CENTER_V = 0.422;
const EAR_TILT_PHI = 16.0;
const EAR_R_PHI = 13.0;
const EAR_R_V = 0.125;

export const earNormDistSq = (absPhiDeg: number, vLoc: number): number => {
  const dv = (vLoc - EAR_CENTER_V) / EAR_R_V;
  const phiC = EAR_CENTER_PHI + (vLoc - EAR_CENTER_V) * EAR_TILT_PHI;
  const dp = (absPhiDeg - phiC) / EAR_R_PHI;
  return dp * dp + dv * dv;
};

export const isInEar = (absPhiDeg: number, vLoc: number, padScale = 1.0): boolean =>
  earNormDistSq(absPhiDeg, vLoc) <= padScale * padScale;

export const earOutline = (side: 1 | -1, scale = 1.0, steps = 24): [number, number][] => {
  const coords: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const v = EAR_CENTER_V + Math.sin(a) * EAR_R_V * scale;
    const phiC = EAR_CENTER_PHI + (v - EAR_CENTER_V) * EAR_TILT_PHI;
    const phi = side * (phiC + Math.cos(a) * EAR_R_PHI * scale);
    coords.push([phi, v]);
  }
  return coords;
};

/** Groups hair styles by fade height: 0 = bald, 2 = high-taper (hiTop/curls), 1 = regular. */
export const hairFadeGroup = (styleIdx: number): HairFadeGroup => {
  if (styleIdx <= 0) return 0;
  return styleIdx === 2 || styleIdx === 4 ? 2 : 1;
};

const makeSolidSpline = (f: number): PchipSpline =>
  buildPchip([
    [0, 0.716],
    [22, 0.716],
    [38, 0.710],
    [48, 0.684],
    [57, 0.630 + f],
    [67, 0.576 + f],
    [77, 0.542 + f],
    [85, 0.556 + f * 0.35],
    [93, 0.568],
    [104, 0.572],
    [114, 0.564],
    [120, 0.515 + f * 0.35],
    [128, 0.432 + f * 0.75],
    [140, 0.362 + f * 0.85],
    [158, 0.322 + f * 0.75],
    [180, 0.310 + f * 0.75],
  ]);

const makeFadeOutSpline = (f: number): PchipSpline =>
  buildPchip([
    [0, 0.704],
    [22, 0.704],
    [38, 0.698],
    [48, 0.668],
    [57, 0.572 + f * 0.55],
    [67, 0.468 + f * 0.55],
    [76, 0.418 + f * 0.50],
    [83, 0.436 + f * 0.35],
    [88, 0.538],
    [94, 0.560],
    [104, 0.563],
    [114, 0.556],
    [118, 0.495],
    [124, 0.378 + f * 0.40],
    [135, 0.258 + f * 0.50],
    [150, 0.190 + f * 0.45],
    [166, 0.160 + f * 0.40],
    [180, 0.150 + f * 0.40],
  ]);

const SOLID_SPLINE_REG = makeSolidSpline(0);
const SOLID_SPLINE_HIGH = makeSolidSpline(0.032);
const FADE_SPLINE_REG = makeFadeOutSpline(0);
const FADE_SPLINE_HIGH = makeFadeOutSpline(0.032);

export const hairSolidV = (absPhiDeg: number, group: HairFadeGroup): number =>
  evalPchip(group === 2 ? SOLID_SPLINE_HIGH : SOLID_SPLINE_REG, absPhiDeg);

export const hairFadeOutV = (absPhiDeg: number, group: HairFadeGroup): number =>
  evalPchip(group === 2 ? FADE_SPLINE_HIGH : FADE_SPLINE_REG, absPhiDeg);

/** Samples a smooth symmetric half-contour from phi = 0 to 180 deg. */
export const sampleHairContour = (
  vAtPhi: (absPhiDeg: number) => number,
  steps = 60,
): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const phi = (i / steps) * 180;
    out.push([phi, vAtPhi(phi)]);
  }
  return out;
};

/** Evaluates painted hair coverage in [0, 1] at (absPhiDeg, vLoc), excluding the ear. */
export const hairCoverage = (absPhiDeg: number, vLoc: number, group: HairFadeGroup): number => {
  if (group === 0) return 0;
  if (isInEar(absPhiDeg, vLoc, 1.0)) return 0;
  const vSolid = hairSolidV(absPhiDeg, group);
  if (vLoc >= vSolid) return 1;
  const vOut = hairFadeOutV(absPhiDeg, group);
  if (vLoc <= vOut) return 0;
  const t = clamp01((vLoc - vOut) / Math.max(1e-4, vSolid - vOut));
  return Math.pow(t, 1.35);
};

// Smooth full-beard upper cheek/mustache line (phi in 0..78 deg).
const FULL_BEARD_TOP_SPLINE = buildPchip([
  [0, 0.258],
  [14, 0.252],
  [24, 0.232],
  [38, 0.236],
  [54, 0.278],
  [68, 0.348],
  [78, 0.422],
], false);

// Full-beard natural lower/posterior jawline curve (phi in 0..84 deg): sweeps
// smoothly from under the chin along the jaw angle up to the front of the ear lobe.
const FULL_BEARD_BOT_SPLINE = buildPchip([
  [0, 0.028],
  [20, 0.034],
  [42, 0.062],
  [60, 0.118],
  [73, 0.190],
  [81, 0.270],
  [84, 0.345],
], false);

// Chinstrap spine: [phi, vCenter, halfHeight].
const CHINSTRAP_CENTER_SPLINE = buildPchip([
  [0, 0.088],
  [22, 0.094],
  [44, 0.126],
  [64, 0.198],
  [74, 0.305],
  [78, 0.415],
], false);

const CHINSTRAP_HW_SPLINE = buildPchip([
  [0, 0.028],
  [22, 0.026],
  [44, 0.023],
  [64, 0.021],
  [74, 0.019],
  [78, 0.016],
], false);

/** Builds the +X half-contour polygon for a full-beard density layer (`expand` in [0, 1]). */
export const buildFullBeardHalf = (expand: number): [number, number][] => {
  const dVTop = expand * 0.040;
  const dVBot = expand * 0.034;
  const dPhiBack = expand * 4.2;
  const half: [number, number][] = [];

  // Upper cheek & mustache contour from center (0 deg) to sideburn (78 deg).
  const topSteps = 22;
  for (let i = 0; i <= topSteps; i++) {
    const phi = (i / topSteps) * 78;
    const cheekBoost = smoothstep(14, 58, phi);
    const vBase = evalPchip(FULL_BEARD_TOP_SPLINE, phi);
    const vOff = dVTop * (0.35 + 0.65 * cheekBoost);
    half.push([phi, vBase + vOff]);
  }

  // Smooth transition down the front of the ear from sideburn (78 deg, 0.422) to lobe front (84 deg, 0.345).
  half.push([Math.min(88.5, 81.2 + dPhiBack * 0.65), 0.398 + expand * 0.010]);
  half.push([Math.min(89.0, 84.0 + dPhiBack * 0.90), 0.345 - expand * 0.008]);

  // Diagonal jaw curve sweeping forward and down to a soft under-chin edge (84 -> 0 deg).
  const botSteps = 22;
  for (let i = botSteps - 1; i >= 0; i--) {
    const phi = (i / botSteps) * 84;
    const vBase = evalPchip(FULL_BEARD_BOT_SPLINE, phi);
    const backWeight = smoothstep(32, 78, phi);
    const outPhi = phi === 0 ? 0 : Math.min(89.0, phi + dPhiBack * backWeight);
    const outV = vBase - dVBot * (1 - 0.35 * backWeight);
    half.push([outPhi, outV]);
  }
  return half;
};

/** Builds the +X half-contour polygon for a goatee + mustache layer (`expand` in [0, 1]). */
export const buildGoateeHalf = (expand: number): [number, number][] => {
  const dPhi = expand * 3.2;
  const dV = expand * 0.022;
  const base: readonly Knot[] = [
    [0, 0.258],
    [13, 0.252],
    [20, 0.226],
    [22.5, 0.172],
    [22.5, 0.082],
    [18.5, 0.016],
    [12, -0.04],
    [0, -0.04],
  ];
  return base.map(([phi, v]) => [
    phi === 0 ? 0 : phi + dPhi,
    v <= -0.03 ? v : v + (v > 0.22 ? dV * 0.65 : dV * (v > 0.12 ? 0.35 : -0.25)),
  ]);
};

/** Builds the +X half-contour polygon for a chinstrap layer (`expand` in [0, 1]). */
export const buildChinstrapHalf = (expand: number): [number, number][] => {
  const extraH = expand * 0.018;
  const steps = 16;
  const upper: [number, number][] = [];
  const lower: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const phi = (i / steps) * 78;
    const vc = evalPchip(CHINSTRAP_CENTER_SPLINE, phi);
    const hw = evalPchip(CHINSTRAP_HW_SPLINE, phi) + extraH;
    upper.push([phi, vc + hw]);
    lower.push([phi, vc - hw]);
  }
  const half: [number, number][] = [...upper];
  for (let i = lower.length - 1; i >= 0; i--) half.push(lower[i]);
  return half;
};

const isInLips = (u: number, vBlender: number, face: HeadFaceMouth): boolean => {
  const [mu, mv] = face.mouth;
  const [uPerM, vPerM] = face.uv_per_m;
  const rx = 0.0225 * uPerM;
  const ry = 0.0044 * vPerM;
  const dx = (u - mu) / Math.max(1e-6, rx);
  const dy = (vBlender - mv) / Math.max(1e-6, ry);
  const pinch = 1 - 0.18 * dx * dx;
  return dx * dx + (dy / Math.max(0.4, pinch)) ** 2 <= 1.0;
};

const beardCoverage = (
  absPhiDeg: number,
  vLoc: number,
  u: number,
  vBlender: number,
  face: HeadFaceMouth,
  beardIdx: number,
): number => {
  if (beardIdx <= 0) return 0;
  if (isInEar(absPhiDeg, vLoc, 1.0)) return 0;
  if (beardIdx !== 3 && isInLips(u, vBlender, face)) return 0;

  if (beardIdx === 1) {
    if (absPhiDeg > 89.5) return 0;
    const pTop = Math.min(78, absPhiDeg);
    const vTop = evalPchip(FULL_BEARD_TOP_SPLINE, pTop);
    const cheekBoost = smoothstep(14, 58, absPhiDeg);
    const fadeTop = 0.040 * (0.35 + 0.65 * cheekBoost);
    const topC = 1 - smoothstep(vTop, vTop + fadeTop, vLoc);

    // Lower/back curved jaw + soft under-chin fade matching buildFullBeardHalf.
    const backWeight = smoothstep(32, 78, absPhiDeg);
    const pBot = Math.min(84, Math.max(0, absPhiDeg - 4.2 * backWeight * 0.45));
    const vBot = evalPchip(FULL_BEARD_BOT_SPLINE, pBot);
    const fadeBot = 0.034 * (1 - 0.35 * backWeight);
    const botC = smoothstep(vBot - fadeBot, vBot, vLoc);

    const maxPhi = vLoc <= 0.345 ? 84.0 : lerp(84.0, 79.0, smoothstep(0.345, 0.425, vLoc));
    const backC = 1 - smoothstep(maxPhi, maxPhi + 4.2, absPhiDeg);
    return topC * botC * backC;
  }

  if (beardIdx === 2) {
    const vTop = 0.258 - 0.00014 * absPhiDeg * absPhiDeg;
    const topC = 1 - smoothstep(vTop, vTop + 0.015, vLoc);
    const maxPhi = vLoc > 0.06 ? 22.5 : lerp(12, 22.5, smoothstep(-0.04, 0.06, vLoc));
    const sideC = 1 - smoothstep(maxPhi, maxPhi + 3.2, absPhiDeg);
    return topC * sideC;
  }

  // Chinstrap (3).
  if (absPhiDeg > 82) return 0;
  const vc = evalPchip(CHINSTRAP_CENTER_SPLINE, Math.min(78, absPhiDeg));
  const hw = evalPchip(CHINSTRAP_HW_SPLINE, Math.min(78, absPhiDeg));
  const d = Math.abs(vLoc - vc);
  const bandC = 1 - smoothstep(hw, hw + 0.018, d);
  const endC = 1 - smoothstep(77, 81, absPhiDeg);
  return bandC * endC;
};

/* ------------------------------------------------------------------ */
/* Module-cached shared roughnessMap (linear green channel, flipY=false) */
/* ------------------------------------------------------------------ */

const roughnessMapCache = new Map<string, THREE.DataTexture>();

/**
 * Returns a shared 256x256 linear roughnessMap (flipY = false, same UV as the
 * player atlas): ~0.90 over hair and beard areas, ~0.65 everywhere else.
 * Cached by (hairFadeGroup, beardIdx) across the whole session; never disposed
 * per player.
 */
export const getHeadRoughnessMap = (
  cabecaBox: HeadAtlasBox,
  face: HeadFaceMouth,
  hairStyleIdx: number,
  beardIdx: number,
): THREE.DataTexture => {
  const hGroup = hairFadeGroup(hairStyleIdx);
  const bIdx = beardIdx >= 1 && beardIdx <= 3 ? beardIdx : 0;
  const key = `${hGroup}:${bIdx}`;
  const cached = roughnessMapCache.get(key);
  if (cached) return cached;

  const S = ROUGHNESS_MAP_SIZE;
  const data = new Uint8Array(S * S * 4);
  const baseByte = Math.round(SKIN_ROUGHNESS * 255);

  for (let i = 0; i < data.length; i += 4) {
    data[i] = baseByte;
    data[i + 1] = baseByte;
    data[i + 2] = baseByte;
    data[i + 3] = 255;
  }

  if (hGroup > 0 || bIdx > 0) {
    const [u0, v0, u1, v1] = cabecaBox;
    const uMin = u0 + HEAD_UV_PAD;
    const uSpan = u1 - u0 - 2 * HEAD_UV_PAD;
    const vMin = v0 + HEAD_UV_PAD;
    const vSpan = v1 - v0 - 2 * HEAD_UV_PAD;

    const padPx = 3;
    const xStart = Math.max(0, Math.floor(u0 * S) - padPx);
    const xEnd = Math.min(S - 1, Math.ceil(u1 * S) + padPx);
    const yStart = Math.max(0, Math.floor((1 - v1) * S) - padPx);
    const yEnd = Math.min(S - 1, Math.ceil((1 - v0) * S) + padPx);

    for (let py = yStart; py <= yEnd; py++) {
      const vBlender = 1 - (py + 0.5) / S;
      const vLoc = (vBlender - vMin) / vSpan;
      for (let px = xStart; px <= xEnd; px++) {
        const u = (px + 0.5) / S;
        const uLoc = (u - uMin) / uSpan;
        const phiDeg = (uLoc - 0.5) * 360;
        const absPhi = Math.min(180, Math.abs(phiDeg));

        const hCov = hairCoverage(absPhi, vLoc, hGroup);
        const bCov = beardCoverage(absPhi, vLoc, u, vBlender, face, bIdx);
        const cover = 1 - (1 - hCov) * (1 - bCov);
        if (cover <= 0.002) continue;

        const rVal = SKIN_ROUGHNESS + (HAIR_ROUGHNESS - SKIN_ROUGHNESS) * cover;
        const byte = clamp(Math.round(rVal * 255), 0, 255);
        const idx = (py * S + px) * 4;
        data[idx] = byte;
        data[idx + 1] = byte;
        data[idx + 2] = byte;
      }
    }
  }

  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  roughnessMapCache.set(key, tex);
  return tex;
};

/* ------------------------------------------------------------------ */
/* Deterministic 3D noise & cellular helpers (zero nape seams)        */
/* ------------------------------------------------------------------ */

const hash3 = (ix: number, iy: number, iz: number): [number, number, number] => {
  let h1 = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647)) | 0;
  h1 = Math.imul(h1 ^ (h1 >>> 13), 1274126177);
  h1 ^= h1 >>> 16;
  let h2 = (Math.imul(ix, 668265263) + Math.imul(iy, 2147483647) + Math.imul(iz, 374761393)) | 0;
  h2 = Math.imul(h2 ^ (h2 >>> 13), 1274126177);
  h2 ^= h2 >>> 16;
  let h3 = (Math.imul(ix, 1103515245) + Math.imul(iy, 374761393) + Math.imul(iz, 668265263)) | 0;
  h3 = Math.imul(h3 ^ (h3 >>> 13), 1274126177);
  h3 ^= h3 >>> 16;
  return [(h1 >>> 0) / 4294967296, (h2 >>> 0) / 4294967296, (h3 >>> 0) / 4294967296];
};

/** Smooth deterministic multi-frequency 3D relief in [-1, 1]. */
const afroRelief3D = (x: number, y: number, z: number): number => {
  const s1 =
    Math.sin(x * 185 + y * 97 + 0.7) * Math.cos(z * 173 - y * 113 + 1.4) +
    Math.sin(z * 211 + x * 131 + 2.3) * Math.cos(y * 199 - x * 89 + 0.5);
  const s2 =
    Math.sin(x * 347 - z * 293 + 1.1) * Math.cos(y * 367 + x * 179 + 2.8) +
    Math.sin(y * 389 + z * 311 + 0.3) * Math.cos(x * 331 - y * 227 + 1.9);
  return s1 * 0.32 + s2 * 0.18;
};

/**
 * 3D Worley/cellular hemisphere dome in [0, 1] with rounded tops and crisp
 * valleys between neighboring cells (deterministic, seamless across the nape).
 */
const cellularHemisphere3D = (x: number, y: number, z: number, cellSize: number): number => {
  const qx = x / cellSize;
  const qy = y / cellSize;
  const qz = z / cellSize;
  const ix = Math.floor(qx);
  const iy = Math.floor(qy);
  const iz = Math.floor(qz);
  let minD2 = 10;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const [ox, oy, oz] = hash3(cx, cy, cz);
        const px = cx + 0.18 + ox * 0.64 - qx;
        const py = cy + 0.18 + oy * 0.64 - qy;
        const pz = cz + 0.18 + oz * 0.64 - qz;
        const d2 = px * px + py * py + pz * pz;
        if (d2 < minD2) minD2 = d2;
      }
    }
  }
  const u = clamp01(Math.sqrt(minD2) / 0.54);
  return Math.pow(Math.sqrt(Math.max(0, 1 - u * u)), 0.85);
};

/* ------------------------------------------------------------------ */
/* Sculpted 3D hair geometry generation from the rest-pose GLB head   */
/* ------------------------------------------------------------------ */

interface ScalpVert {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  vLoc: number;
  isBoundary: boolean;
}

interface ScalpPatch {
  verts: ScalpVert[];
  tris: [number, number, number][];
}

interface WeldedHead {
  verts: ScalpVert[];
  tris: [number, number, number][];
  /** Non-ear subset of head triangles for ray-projecting aligned braid grids. */
  nonEarTris: [number, number, number][];
}

/** Extracts the `cabeca` island in rest-pose headMount space and welds UV seams. */
const extractWeldedHead = (
  mesh: THREE.SkinnedMesh,
  cabecaBox: HeadAtlasBox,
  restHeadPos: THREE.Vector3,
): WeldedHead | null => {
  const geo = mesh.geometry;
  const posAttr = geo.getAttribute('position');
  const uvAttr = geo.getAttribute('uv');
  if (!posAttr || !uvAttr) return null;

  const [u0, v0, u1, v1] = cabecaBox;
  const vMin = v0 + HEAD_UV_PAD;
  const vSpan = v1 - v0 - 2 * HEAD_UV_PAD;
  const vCount = posAttr.count;

  const inHead = new Uint8Array(vCount);
  const weldMap = new Map<string, number>();
  const origToWeld = new Int32Array(vCount).fill(-1);
  const verts: ScalpVert[] = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i < vCount; i++) {
    const u = uvAttr.getX(i);
    const vBlender = 1 - uvAttr.getY(i);
    if (u < u0 - 1e-4 || u > u1 + 1e-4 || vBlender < v0 - 1e-4 || vBlender > v1 + 1e-4) {
      continue;
    }
    inHead[i] = 1;
    tmp.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
    const px = tmp.x - restHeadPos.x;
    const py = tmp.y - restHeadPos.y;
    const pz = tmp.z - restHeadPos.z;
    const vLoc = clamp01((vBlender - vMin) / vSpan);

    // 0.05 mm quantization merges UV-split nape seam duplicates cleanly.
    const key = `${Math.round(px * 20000)},${Math.round(py * 20000)},${Math.round(pz * 20000)}`;
    let wIdx = weldMap.get(key);
    if (wIdx === undefined) {
      wIdx = verts.length;
      weldMap.set(key, wIdx);
      verts.push({ px, py, pz, nx: 0, ny: 0, nz: 0, vLoc, isBoundary: false });
    }
    origToWeld[i] = wIdx;
  }

  const index = geo.getIndex();
  const idxCount = index ? index.count : vCount;
  const tris: [number, number, number][] = [];

  for (let k = 0; k + 2 < idxCount; k += 3) {
    const i0 = index ? index.getX(k) : k;
    const i1 = index ? index.getX(k + 1) : k + 1;
    const i2 = index ? index.getX(k + 2) : k + 2;
    if (!inHead[i0] || !inHead[i1] || !inHead[i2]) continue;
    const a = origToWeld[i0];
    const b = origToWeld[i1];
    const c = origToWeld[i2];
    if (a === b || b === c || c === a) continue;
    tris.push([a, b, c]);

    // Accumulate area-weighted face normal onto welded vertices (seamless across nape).
    const va = verts[a];
    const vb = verts[b];
    const vc = verts[c];
    const abx = vb.px - va.px;
    const aby = vb.py - va.py;
    const abz = vb.pz - va.pz;
    const acx = vc.px - va.px;
    const acy = vc.py - va.py;
    const acz = vc.pz - va.pz;
    const fnx = aby * acz - abz * acy;
    const fny = abz * acx - abx * acz;
    const fnz = abx * acy - aby * acx;
    va.nx += fnx; va.ny += fny; va.nz += fnz;
    vb.nx += fnx; vb.ny += fny; vb.nz += fnz;
    vc.nx += fnx; vc.ny += fny; vc.nz += fnz;
  }

  const earFlag = new Uint8Array(verts.length);
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const len = Math.hypot(v.nx, v.ny, v.nz);
    if (len > 1e-8) {
      v.nx /= len;
      v.ny /= len;
      v.nz /= len;
    } else {
      v.ny = 1;
    }
    const absPhi = Math.abs(Math.atan2(v.px + restHeadPos.x, v.pz + restHeadPos.z)) * (180 / Math.PI);
    if (isInEar(absPhi, v.vLoc, 1.04)) earFlag[i] = 1;
  }

  const nonEarTris = tris.filter(([a, b, c]) => !earFlag[a] && !earFlag[b] && !earFlag[c]);
  return tris.length > 0 ? { verts, tris, nonEarTris } : null;
};

/** Clips a mesh cleanly along `vLoc >= hairSolidV(|phi|, group)`, excluding ears. */
const clipMeshToHairline = (
  verts: readonly ScalpVert[],
  tris: readonly [number, number, number][],
  group: HairFadeGroup,
  restHeadPos: THREE.Vector3,
): ScalpPatch => {
  const n = verts.length;
  const sdfs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = verts[i];
    const absPhi = Math.abs(Math.atan2(v.px + restHeadPos.x, v.pz + restHeadPos.z)) * (180 / Math.PI);
    if (isInEar(absPhi, v.vLoc, 1.06)) {
      sdfs[i] = -1;
    } else {
      sdfs[i] = v.vLoc - hairSolidV(absPhi, group);
    }
  }

  const outVerts: ScalpVert[] = [];
  const keptMap = new Int32Array(n).fill(-1);
  const edgeCross = new Map<string, number>();

  const copyVert = (idx: number): number => {
    let dst = keptMap[idx];
    if (dst === -1) {
      const s = verts[idx];
      dst = outVerts.length;
      keptMap[idx] = dst;
      outVerts.push({ ...s, isBoundary: false });
    }
    return dst;
  };

  const crossEdge = (iIn: number, iOut: number): number => {
    const lo = iIn < iOut ? iIn : iOut;
    const hi = iIn < iOut ? iOut : iIn;
    const key = `${lo}_${hi}`;
    const existing = edgeCross.get(key);
    if (existing !== undefined) return existing;

    const va = verts[iIn];
    const vb = verts[iOut];
    const sa = sdfs[iIn];
    const sb = sdfs[iOut];
    const t = clamp(sa / Math.max(1e-6, sa - sb), 0.02, 0.98);
    let nx = lerp(va.nx, vb.nx, t);
    let ny = lerp(va.ny, vb.ny, t);
    let nz = lerp(va.nz, vb.nz, t);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    const idx = outVerts.length;
    outVerts.push({
      px: lerp(va.px, vb.px, t),
      py: lerp(va.py, vb.py, t),
      pz: lerp(va.pz, vb.pz, t),
      nx,
      ny,
      nz,
      vLoc: lerp(va.vLoc, vb.vLoc, t),
      isBoundary: true,
    });
    edgeCross.set(key, idx);
    return idx;
  };

  const EPS = 1e-6;
  const outTris: [number, number, number][] = [];

  for (const [i0, i1, i2] of tris) {
    const in0 = sdfs[i0] > EPS;
    const in1 = sdfs[i1] > EPS;
    const in2 = sdfs[i2] > EPS;
    const cnt = (in0 ? 1 : 0) + (in1 ? 1 : 0) + (in2 ? 1 : 0);
    if (cnt === 0) continue;

    if (cnt === 3) {
      outTris.push([copyVert(i0), copyVert(i1), copyVert(i2)]);
    } else if (cnt === 1) {
      let a = i0; let b = i1; let c = i2;
      if (in1) { a = i1; b = i2; c = i0; }
      else if (in2) { a = i2; b = i0; c = i1; }
      const pA = copyVert(a);
      const pAB = crossEdge(a, b);
      const pAC = crossEdge(a, c);
      outTris.push([pA, pAB, pAC]);
    } else {
      let a = i0; let b = i1; let c = i2;
      if (!in0) { a = i1; b = i2; c = i0; }
      else if (!in1) { a = i2; b = i0; c = i1; }
      const pA = copyVert(a);
      const pB = copyVert(b);
      const pBC = crossEdge(b, c);
      const pAC = crossEdge(a, c);
      outTris.push([pA, pB, pBC], [pA, pBC, pAC]);
    }
  }

  return { verts: outVerts, tris: outTris };
};

/** Creates or retrieves the midpoint vertex of an edge during subdivision. */
const getEdgeMid = (
  verts: ScalpVert[],
  edgeMid: Map<string, number>,
  a: number,
  b: number,
): number => {
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  const key = `${lo}_${hi}`;
  const existing = edgeMid.get(key);
  if (existing !== undefined) return existing;

  const va = verts[a];
  const vb = verts[b];
  let nx = va.nx + vb.nx;
  let ny = va.ny + vb.ny;
  let nz = va.nz + vb.nz;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;

  const idx = verts.length;
  verts.push({
    px: 0.5 * (va.px + vb.px),
    py: 0.5 * (va.py + vb.py),
    pz: 0.5 * (va.pz + vb.pz),
    nx,
    ny,
    nz,
    vLoc: 0.5 * (va.vLoc + vb.vLoc),
    isBoundary: va.isBoundary && vb.isBoundary,
  });
  edgeMid.set(key, idx);
  return idx;
};

/** Uniform 1-to-4 midpoint subdivision (watertight, preserves boundary flags). */
const subdivideUniform = (patch: ScalpPatch): ScalpPatch => {
  const verts = patch.verts.map((v) => ({ ...v }));
  const edgeMid = new Map<string, number>();
  const tris: [number, number, number][] = [];

  for (const [a, b, c] of patch.tris) {
    const ab = getEdgeMid(verts, edgeMid, a, b);
    const bc = getEdgeMid(verts, edgeMid, b, c);
    const ca = getEdgeMid(verts, edgeMid, c, a);
    tris.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  }
  return { verts, tris };
};

/**
 * Conforming red-green refinement on triangles selected by `scoreFn` (> 0) up
 * to `maxTris` (zero T-junctions, strictly respects the triangle budget).
 */
const refineRegion = (
  patch: ScalpPatch,
  scoreFn: (cx: number, cy: number, cz: number) => number,
  maxTris: number,
): ScalpPatch => {
  const baseCount = patch.tris.length;
  const maxMarked = Math.floor((maxTris - baseCount - 160) / 3);
  if (maxMarked <= 0) return patch;

  const candidates: { idx: number; score: number }[] = [];
  for (let i = 0; i < baseCount; i++) {
    const [a, b, c] = patch.tris[i];
    const va = patch.verts[a];
    const vb = patch.verts[b];
    const vc = patch.verts[c];
    const score = scoreFn(
      (va.px + vb.px + vc.px) / 3,
      (va.py + vb.py + vc.py) / 3,
      (va.pz + vb.pz + vc.pz) / 3,
    );
    if (score > 0) candidates.push({ idx: i, score });
  }
  if (candidates.length === 0) return patch;

  candidates.sort((p, q) => q.score - p.score);
  const take = Math.min(candidates.length, maxMarked);
  const verts = patch.verts.map((v) => ({ ...v }));
  const edgeMid = new Map<string, number>();

  for (let k = 0; k < take; k++) {
    const [a, b, c] = patch.tris[candidates[k].idx];
    getEdgeMid(verts, edgeMid, a, b);
    getEdgeMid(verts, edgeMid, b, c);
    getEdgeMid(verts, edgeMid, c, a);
  }

  const lookup = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const m = edgeMid.get(`${lo}_${hi}`);
    return m === undefined ? -1 : m;
  };

  const tris: [number, number, number][] = [];
  for (const [a, b, c] of patch.tris) {
    const ab = lookup(a, b);
    const bc = lookup(b, c);
    const ca = lookup(c, a);
    const splitCnt = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
    if (splitCnt === 0) {
      tris.push([a, b, c]);
    } else if (splitCnt === 3) {
      tris.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    } else if (splitCnt === 1) {
      if (ab >= 0) tris.push([a, ab, c], [ab, b, c]);
      else if (bc >= 0) tris.push([a, b, bc], [a, bc, c]);
      else tris.push([a, b, ca], [ca, b, c]);
    } else {
      let p = a; let q = b; let r = c;
      let pq = ab; let rp = ca;
      if (ab < 0) { p = c; q = a; r = b; pq = ca; rp = bc; }
      else if (ca < 0) { p = b; q = c; r = a; pq = bc; rp = ab; }
      tris.push([p, pq, rp], [pq, q, r], [pq, r, rp]);
    }
  }

  return { verts, tris };
};

/**
 * Computes true multi-source geodesic distance (meters along mesh edges) from
 * every scalp vertex to the hairline boundary via Dijkstra with a binary heap.
 */
const computeGeodesicBoundaryDistances = (patch: ScalpPatch): Float32Array => {
  const n = patch.verts.length;
  const adj: { to: number; len: number }[][] = Array.from({ length: n }, () => []);
  const addEdge = (a: number, b: number) => {
    const va = patch.verts[a];
    const vb = patch.verts[b];
    const len = Math.hypot(va.px - vb.px, va.py - vb.py, va.pz - vb.pz);
    adj[a].push({ to: b, len });
    adj[b].push({ to: a, len });
  };
  for (const [a, b, c] of patch.tris) {
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  const dist = new Float64Array(n).fill(Infinity);
  const heapIdx: number[] = [];
  const heapDist: number[] = [];

  const push = (idx: number, d: number) => {
    let pos = heapIdx.length;
    heapIdx.push(idx);
    heapDist.push(d);
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (heapDist[parent] <= d) break;
      heapIdx[pos] = heapIdx[parent];
      heapDist[pos] = heapDist[parent];
      pos = parent;
    }
    heapIdx[pos] = idx;
    heapDist[pos] = d;
  };

  const pop = (): [number, number] => {
    const topI = heapIdx[0];
    const topD = heapDist[0];
    const lastI = heapIdx.pop()!;
    const lastD = heapDist.pop()!;
    if (heapIdx.length > 0) {
      let pos = 0;
      const len = heapIdx.length;
      while (true) {
        const l = pos * 2 + 1;
        const r = l + 1;
        let smallest = pos;
        if (l < len && heapDist[l] < lastD) smallest = l;
        if (r < len && heapDist[r] < (smallest === pos ? lastD : heapDist[l])) smallest = r;
        if (smallest === pos) break;
        heapIdx[pos] = heapIdx[smallest];
        heapDist[pos] = heapDist[smallest];
        pos = smallest;
      }
      heapIdx[pos] = lastI;
      heapDist[pos] = lastD;
    }
    return [topI, topD];
  };

  for (let i = 0; i < n; i++) {
    if (patch.verts[i].isBoundary) {
      dist[i] = 0;
      push(i, 0);
    }
  }

  while (heapIdx.length > 0) {
    const [u, d] = pop();
    if (d > dist[u]) continue;
    const nbrs = adj[u];
    for (let k = 0; k < nbrs.length; k++) {
      const { to, len } = nbrs[k];
      const nd = d + len;
      if (nd < dist[to] - 1e-9) {
        dist[to] = nd;
        push(to, nd);
      }
    }
  }

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Number.isFinite(dist[i]) ? dist[i] : 0.05;
  }
  return out;
};

const patchToGeometry = (
  verts: readonly ScalpVert[],
  tris: readonly [number, number, number][],
): THREE.BufferGeometry => {
  const pos = new Float32Array(verts.length * 3);
  for (let i = 0; i < verts.length; i++) {
    pos[i * 3] = verts[i].px;
    pos[i * 3 + 1] = verts[i].py;
    pos[i * 3 + 2] = verts[i].pz;
  }
  const idx = verts.length <= 65535
    ? new Uint16Array(tris.length * 3)
    : new Uint32Array(tris.length * 3);
  for (let k = 0; k < tris.length; k++) {
    idx[k * 3] = tris[k][0];
    idx[k * 3 + 1] = tris[k][1];
    idx[k * 3 + 2] = tris[k][2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
};

/* ------------------------------------------------------------------ */
/* Real headband-zone evaluator derived from HEADBAND_TRANSFORM       */
/* ------------------------------------------------------------------ */

const makeHeadbandInvMatrix = (t: HeadbandTransform): THREE.Matrix4 => {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(t.pos[0], t.pos[1], t.pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(t.rotX, 0, 0, 'XYZ')),
    new THREE.Vector3(t.scale[0], t.scale[1], t.scale[2]),
  );
  return m.invert();
};

const HEADBAND_INV = makeHeadbandInvMatrix(HEADBAND_TRANSFORM);
const HEADBAND_HALF_LOCAL_Y = HEADBAND_TRANSFORM.cylinderHeight * 0.5;
const HEADBAND_SCALE_Y = HEADBAND_TRANSFORM.scale[1];
const hbProbe = new THREE.Vector3();

/**
 * Evaluates headband compression weight in [0, 1] at a rest-pose headMount point
 * using the actual tilted headband transform. Equals 1 inside the band and within
 * `marginM` (~4 mm) beyond its edges, then tapers smoothly to 0 over `fadeM`.
 */
const headbandWeightAt = (
  px: number,
  py: number,
  pz: number,
  marginM = 0.0045,
  fadeM = 0.015,
): { weight: number; localY: number } => {
  hbProbe.set(px, py, pz).applyMatrix4(HEADBAND_INV);
  const distM = Math.max(0, Math.abs(hbProbe.y) - HEADBAND_HALF_LOCAL_Y) * HEADBAND_SCALE_Y;
  return {
    weight: 1 - smoothstep(marginM, marginM + fadeM, distM),
    localY: hbProbe.y,
  };
};

/* ------------------------------------------------------------------ */
/* Braid-aligned transverse-meridian grid projected onto the GLB head */
/* ------------------------------------------------------------------ */

interface RayHit {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  vLoc: number;
}

/** Möller-Trumbore ray intersection against a triangle list of the welded GLB head. */
const raycastTris = (
  verts: readonly ScalpVert[],
  tris: readonly [number, number, number][],
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): RayHit | null => {
  let bestT = Infinity;
  let bestU = 0;
  let bestV = 0;
  let bestTri: [number, number, number] | null = null;

  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i];
    const v0 = verts[tri[0]];
    const v1 = verts[tri[1]];
    const v2 = verts[tri[2]];

    const e1x = v1.px - v0.px;
    const e1y = v1.py - v0.py;
    const e1z = v1.pz - v0.pz;
    const e2x = v2.px - v0.px;
    const e2y = v2.py - v0.py;
    const e2z = v2.pz - v0.pz;

    const px = dy * e2z - dz * e2y;
    const py = dz * e2x - dx * e2z;
    const pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-8) continue;

    const invDet = 1 / det;
    const tx = ox - v0.px;
    const ty = oy - v0.py;
    const tz = oz - v0.pz;
    const u = (tx * px + ty * py + tz * pz) * invDet;
    if (u < -1e-5 || u > 1 + 1e-5) continue;

    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * invDet;
    if (v < -1e-5 || u + v > 1 + 1e-5) continue;

    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
    if (t > 0.01 && t < bestT) {
      bestT = t;
      bestU = clamp01(u);
      bestV = clamp01(v);
      bestTri = tri;
    }
  }

  if (!bestTri) return null;
  const w = Math.max(0, 1 - bestU - bestV);
  const v0 = verts[bestTri[0]];
  const v1 = verts[bestTri[1]];
  const v2 = verts[bestTri[2]];
  let nx = w * v0.nx + bestU * v1.nx + bestV * v2.nx;
  let ny = w * v0.ny + bestU * v1.ny + bestV * v2.ny;
  let nz = w * v0.nz + bestU * v1.nz + bestV * v2.nz;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen; ny /= nLen; nz /= nLen;

  return {
    px: ox + dx * bestT,
    py: oy + dy * bestT,
    pz: oz + dz * bestT,
    nx,
    ny,
    nz,
    vLoc: w * v0.vLoc + bestU * v1.vLoc + bestV * v2.vLoc,
  };
};

/** Raycasts non-ear skull first, falling back to full head inside the ear opening so hairline clipping stays watertight. */
const raycastHead = (
  head: WeldedHead,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): RayHit | null =>
  raycastTris(head.verts, head.nonEarTris, ox, oy, oz, dx, dy, dz)
  ?? raycastTris(head.verts, head.tris, ox, oy, oz, dx, dy, dz);

interface BraidColumn {
  lambdaDeg: number;
  /** Physical cord profile height in meters (0 at exact valley floor, ~6.3 mm at dome). */
  cordHeight: number;
  braidIdx: number;
  isCrest: boolean;
}

/** Builds 7 cornrow braids spanning lambda in [-56..+56 deg] with exact valley columns. */
const buildBraidColumns = (): BraidColumn[] => {
  const cols: BraidColumn[] = [];
  // Close-cropped temple strips outside the 7 braids (-84..-62 deg).
  cols.push({ lambdaDeg: -84, cordHeight: 0, braidIdx: -1, isCrest: false });
  cols.push({ lambdaDeg: -74, cordHeight: 0, braidIdx: -1, isCrest: false });
  cols.push({ lambdaDeg: -64, cordHeight: 0, braidIdx: -1, isCrest: false });

  // 7 plump rounded braids (16 deg each -> -56..+56 deg), 5 aligned columns per braid.
  // Valley floor sits at exact sub-offset 0.00 (0 mm), steep rounded walls at 0.15/0.85,
  // and plump rounded crown at 0.37/0.63 (6.3 mm real groove depth).
  const subOffsets = [0.00, 0.15, 0.37, 0.63, 0.85];
  const subHeights = [0.0, 0.0044, 0.0063, 0.0063, 0.0044];
  const subCrest = [false, false, true, true, false];
  const pitch = 16.0;
  for (let b = 0; b < 7; b++) {
    const startDeg = -56.0 + b * pitch;
    for (let s = 0; s < subOffsets.length; s++) {
      cols.push({
        lambdaDeg: startDeg + subOffsets[s] * pitch,
        cordHeight: subHeights[s],
        braidIdx: b,
        isCrest: subCrest[s],
      });
    }
  }
  // Closing outer valley at +56 deg + right close-cropped temple strip.
  cols.push({ lambdaDeg: 56, cordHeight: 0, braidIdx: -1, isCrest: false });
  cols.push({ lambdaDeg: 64, cordHeight: 0, braidIdx: -1, isCrest: false });
  cols.push({ lambdaDeg: 74, cordHeight: 0, braidIdx: -1, isCrest: false });
  cols.push({ lambdaDeg: 84, cordHeight: 0, braidIdx: -1, isCrest: false });
  return cols;
};

const BRAID_COLS = buildBraidColumns();

interface BraidGridData {
  patch: ScalpPatch;
  cordHeights: Float32Array;
  plaitWave: Float32Array;
  dGeo: Float32Array;
}

/**
 * Builds a braid-aligned scalp patch projected directly onto the rest-pose GLB
 * head so all 8 cornrow valleys follow exact mesh vertex lines (real ~6.3 mm depth).
 */
const buildBraidGrid = (head: WeldedHead, restHeadPos: THREE.Vector3): BraidGridData | null => {
  const ox = 0;
  const oy = 0.118;
  const oz = -0.006;
  const nCols = BRAID_COLS.length;
  const nRows = 36;
  const alphaStart = 22;
  const alphaEnd = 214;

  const gridVerts: ScalpVert[] = [];
  const gridCord: number[] = [];
  const gridPlait: number[] = [];
  const gridIdx = new Int32Array(nCols * nRows).fill(-1);

  for (let r = 0; r < nRows; r++) {
    const alphaDeg = lerp(alphaStart, alphaEnd, r / (nRows - 1));
    const aRad = (alphaDeg * Math.PI) / 180;
    const sa = Math.sin(aRad);
    const ca = Math.cos(aRad);

    for (let c = 0; c < nCols; c++) {
      const col = BRAID_COLS[c];
      const lRad = (col.lambdaDeg * Math.PI) / 180;
      const dx = Math.sin(lRad);
      const cl = Math.cos(lRad);
      const dy = cl * sa;
      const dz = cl * ca;

      const hit = raycastHead(head, ox, oy, oz, dx, dy, dz);
      if (!hit) continue;

      const idx = gridVerts.length;
      gridIdx[r * nCols + c] = idx;
      gridVerts.push({
        px: hit.px,
        py: hit.py,
        pz: hit.pz,
        nx: hit.nx,
        ny: hit.ny,
        nz: hit.nz,
        vLoc: hit.vLoc,
        isBoundary: false,
      });
      gridCord.push(col.cordHeight);
      const weave = col.isCrest ? Math.sin(r * 1.9 + col.braidIdx * 1.7) * 0.00045 : 0;
      gridPlait.push(weave);
    }
  }

  const rawTris: [number, number, number][] = [];
  for (let r = 0; r < nRows - 1; r++) {
    for (let c = 0; c < nCols - 1; c++) {
      const i00 = gridIdx[r * nCols + c];
      const i10 = gridIdx[r * nCols + c + 1];
      const i11 = gridIdx[(r + 1) * nCols + c + 1];
      const i01 = gridIdx[(r + 1) * nCols + c];
      if (i00 < 0 || i10 < 0 || i11 < 0 || i01 < 0) continue;
      // Outward CCW winding: (+lambda) x (+alpha) = outward skull normal.
      rawTris.push([i00, i10, i11], [i00, i11, i01]);
    }
  }
  if (rawTris.length === 0) return null;

  // Clip the braid-aligned grid cleanly to hairSolidV while carrying per-vertex cord heights.
  const n = gridVerts.length;
  const sdfs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = gridVerts[i];
    const absPhi = Math.abs(Math.atan2(v.px + restHeadPos.x, v.pz + restHeadPos.z)) * (180 / Math.PI);
    sdfs[i] = isInEar(absPhi, v.vLoc, 1.06) ? -1 : v.vLoc - hairSolidV(absPhi, 1);
  }

  const outVerts: ScalpVert[] = [];
  const outCord: number[] = [];
  const outPlait: number[] = [];
  const keptMap = new Int32Array(n).fill(-1);
  const edgeCross = new Map<string, number>();

  const copyVert = (idx: number): number => {
    let dst = keptMap[idx];
    if (dst === -1) {
      dst = outVerts.length;
      keptMap[idx] = dst;
      outVerts.push({ ...gridVerts[idx], isBoundary: false });
      outCord.push(gridCord[idx]);
      outPlait.push(gridPlait[idx]);
    }
    return dst;
  };

  const crossEdge = (iIn: number, iOut: number): number => {
    const lo = iIn < iOut ? iIn : iOut;
    const hi = iIn < iOut ? iOut : iIn;
    const key = `${lo}_${hi}`;
    const existing = edgeCross.get(key);
    if (existing !== undefined) return existing;

    const va = gridVerts[iIn];
    const vb = gridVerts[iOut];
    const t = clamp(sdfs[iIn] / Math.max(1e-6, sdfs[iIn] - sdfs[iOut]), 0.02, 0.98);
    let nx = lerp(va.nx, vb.nx, t);
    let ny = lerp(va.ny, vb.ny, t);
    let nz = lerp(va.nz, vb.nz, t);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    const idx = outVerts.length;
    outVerts.push({
      px: lerp(va.px, vb.px, t),
      py: lerp(va.py, vb.py, t),
      pz: lerp(va.pz, vb.pz, t),
      nx,
      ny,
      nz,
      vLoc: lerp(va.vLoc, vb.vLoc, t),
      isBoundary: true,
    });
    outCord.push(lerp(gridCord[iIn], gridCord[iOut], t));
    outPlait.push(0);
    edgeCross.set(key, idx);
    return idx;
  };

  const EPS = 1e-6;
  const outTris: [number, number, number][] = [];
  for (const [i0, i1, i2] of rawTris) {
    const in0 = sdfs[i0] > EPS;
    const in1 = sdfs[i1] > EPS;
    const in2 = sdfs[i2] > EPS;
    const cnt = (in0 ? 1 : 0) + (in1 ? 1 : 0) + (in2 ? 1 : 0);
    if (cnt === 0) continue;
    if (cnt === 3) {
      outTris.push([copyVert(i0), copyVert(i1), copyVert(i2)]);
    } else if (cnt === 1) {
      let a = i0; let b = i1; let c = i2;
      if (in1) { a = i1; b = i2; c = i0; }
      else if (in2) { a = i2; b = i0; c = i1; }
      outTris.push([copyVert(a), crossEdge(a, b), crossEdge(a, c)]);
    } else {
      let a = i0; let b = i1; let c = i2;
      if (!in0) { a = i1; b = i2; c = i0; }
      else if (!in1) { a = i2; b = i0; c = i1; }
      const pA = copyVert(a);
      const pB = copyVert(b);
      const pBC = crossEdge(b, c);
      const pAC = crossEdge(a, c);
      outTris.push([pA, pB, pBC], [pA, pBC, pAC]);
    }
  }

  if (outTris.length === 0) return null;
  const patch: ScalpPatch = { verts: outVerts, tris: outTris };
  const dGeo = computeGeodesicBoundaryDistances(patch);
  return {
    patch,
    cordHeights: Float32Array.from(outCord),
    plaitWave: Float32Array.from(outPlait),
    dGeo,
  };
};

/* ------------------------------------------------------------------ */
/* Dreads (22 curved hanging locs)                                    */
/* ------------------------------------------------------------------ */

/** Analytic skull surface point in headMount space matching make_player_body.py. */
const skullSurfacePoint = (phiRad: number, yRel: number): THREE.Vector3 => {
  const zBl = yRel + 1.712;
  const h = clamp01((zBl - 1.710) / 0.250);
  let rx: number;
  let ry: number;
  let cy: number;
  if (h >= 0.60) {
    const t = (h - 0.60) / 0.40;
    const dome = Math.sqrt(Math.max(0, 1 - t * t));
    rx = 0.0785 * dome;
    ry = 0.1025 * dome;
    cy = 0.004;
  } else {
    const u = (0.60 - h) / 0.60;
    rx = 0.0785 * (1 - 0.16 * u * u - 0.15 * u ** 4);
    ry = 0.1025 * (1 - 0.10 * u * u - 0.15 * u ** 4);
    cy = 0.004 - 0.011 * Math.pow(u, 1.6);
  }
  const sx = Math.sin(phiRad);
  const cf = Math.cos(phiRad);
  let yBl = cy - cf * ry;
  if (cf < 0) {
    const cb = -cf;
    const dOcc = (h - 0.48) / 0.22;
    yBl += 0.010 * Math.exp(-dOcc * dOcc) * cb;
  }
  return new THREE.Vector3(sx * rx, yRel, -yBl + 0.002);
};

interface LocSpec {
  phiDeg: number;
  elevY: number;
  length: number;
  radius: number;
  archOut: number;
  swayDeg: number;
}

// 22 hanging locs arranged in 3 layered crown tiers, draping to the sides and
// back without covering the forehead/eyes (all |phi| >= 46 deg).
const DREAD_SPECS: readonly LocSpec[] = [
  // Outer tier (12 locs: temples, sides, and back).
  { phiDeg: -162, elevY: 0.200, length: 0.068, radius: 0.0072, archOut: 0.44, swayDeg: -3 },
  { phiDeg: -138, elevY: 0.202, length: 0.066, radius: 0.0071, archOut: 0.46, swayDeg: 2 },
  { phiDeg: -114, elevY: 0.206, length: 0.063, radius: 0.0070, archOut: 0.48, swayDeg: -2 },
  { phiDeg: -92,  elevY: 0.209, length: 0.060, radius: 0.0070, archOut: 0.48, swayDeg: 3 },
  { phiDeg: -70,  elevY: 0.212, length: 0.056, radius: 0.0069, archOut: 0.46, swayDeg: -4 },
  { phiDeg: -50,  elevY: 0.214, length: 0.052, radius: 0.0068, archOut: 0.44, swayDeg: -8 },
  { phiDeg: 52,   elevY: 0.214, length: 0.052, radius: 0.0068, archOut: 0.44, swayDeg: 8 },
  { phiDeg: 72,   elevY: 0.212, length: 0.056, radius: 0.0069, archOut: 0.46, swayDeg: 4 },
  { phiDeg: 94,   elevY: 0.209, length: 0.060, radius: 0.0070, archOut: 0.48, swayDeg: -3 },
  { phiDeg: 116,  elevY: 0.206, length: 0.063, radius: 0.0070, archOut: 0.48, swayDeg: 2 },
  { phiDeg: 140,  elevY: 0.202, length: 0.066, radius: 0.0071, archOut: 0.46, swayDeg: -2 },
  { phiDeg: 164,  elevY: 0.200, length: 0.068, radius: 0.0072, archOut: 0.44, swayDeg: 3 },
  // Mid-crown tier (7 locs arching over the outer tier).
  { phiDeg: -176, elevY: 0.230, length: 0.066, radius: 0.0073, archOut: 0.64, swayDeg: 2 },
  { phiDeg: -132, elevY: 0.231, length: 0.064, radius: 0.0072, archOut: 0.64, swayDeg: -3 },
  { phiDeg: -88,  elevY: 0.232, length: 0.060, radius: 0.0071, archOut: 0.62, swayDeg: 4 },
  { phiDeg: -48,  elevY: 0.233, length: 0.055, radius: 0.0069, archOut: 0.60, swayDeg: -10 },
  { phiDeg: 46,   elevY: 0.233, length: 0.055, radius: 0.0069, archOut: 0.60, swayDeg: 10 },
  { phiDeg: 90,   elevY: 0.232, length: 0.060, radius: 0.0071, archOut: 0.62, swayDeg: -4 },
  { phiDeg: 134,  elevY: 0.231, length: 0.064, radius: 0.0072, archOut: 0.64, swayDeg: 3 },
  // Upper crown tier (3 locs arching over the dome and draping to sides/back).
  { phiDeg: -65,  elevY: 0.240, length: 0.058, radius: 0.0071, archOut: 0.92, swayDeg: -8 },
  { phiDeg: 62,   elevY: 0.240, length: 0.058, radius: 0.0071, archOut: 0.92, swayDeg: 8 },
  { phiDeg: 178,  elevY: 0.240, length: 0.064, radius: 0.0073, archOut: 1.02, swayDeg: 0 },
];

/**
 * Appends 22 curved hanging loc capsules (54 tris each) onto a base dreads scalp patch.
 * When `withHeadband` is true, locs arch slightly further outward (+6 mm) so they
 * drape cleanly over the outside of the headband without clipping its lower edge.
 */
const appendDreadLocs = (
  verts: ScalpVert[],
  tris: [number, number, number][],
  withHeadband: boolean,
) => {
  const SIDES = 6;
  const ts = [0.0, 0.24, 0.54, 0.84, 1.0];
  const rScales = [0.85, 1.02, 1.0, 0.92, 0.62];

  const outDir = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const sideU = new THREE.Vector3();
  const sideV = new THREE.Vector3();
  const bandClear = withHeadband ? 0.006 : 0;

  for (const spec of DREAD_SPECS) {
    const phiRad = (spec.phiDeg * Math.PI) / 180;
    const fallRad = ((spec.phiDeg + spec.swayDeg) * Math.PI) / 180;
    const surf = skullSurfacePoint(phiRad, spec.elevY);

    outDir.set(Math.sin(fallRad), 0, Math.cos(fallRad)).normalize();
    // Constant horizontal normal to the loc's vertical plane: twist-free for all tangents.
    sideU.set(outDir.z, 0, -outDir.x);

    p0.copy(surf).addScaledVector(outDir, -0.003).add(new THREE.Vector3(0, -0.001, 0));
    const midLift = spec.elevY >= 0.238 ? 0.005 : -spec.length * 0.08;
    p1.copy(surf)
      .addScaledVector(outDir, spec.length * spec.archOut + bandClear)
      .add(new THREE.Vector3(0, midLift, 0));
    p2.copy(p1)
      .addScaledVector(outDir, spec.length * 0.16)
      .add(new THREE.Vector3(0, -spec.length * 0.88, 0));

    const ringStarts: number[] = [];
    for (let r = 0; r < ts.length; r++) {
      const t = ts[r];
      const omt = 1 - t;
      pt.set(
        omt * omt * p0.x + 2 * omt * t * p1.x + t * t * p2.x,
        omt * omt * p0.y + 2 * omt * t * p1.y + t * t * p2.y,
        omt * omt * p0.z + 2 * omt * t * p1.z + t * t * p2.z,
      );
      tan.set(
        2 * omt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
        2 * omt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
        2 * omt * (p1.z - p0.z) + 2 * t * (p2.z - p1.z),
      ).normalize();

      sideV.crossVectors(tan, sideU).normalize();

      const rad = spec.radius * rScales[r];
      ringStarts.push(verts.length);
      for (let s = 0; s < SIDES; s++) {
        const ang = (s / SIDES) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const nx = sideU.x * ca + sideV.x * sa;
        const ny = sideU.y * ca + sideV.y * sa;
        const nz = sideU.z * ca + sideV.z * sa;
        verts.push({
          px: pt.x + nx * rad,
          py: pt.y + ny * rad,
          pz: pt.z + nz * rad,
          nx,
          ny,
          nz,
          vLoc: 0.8,
          isBoundary: false,
        });
      }
    }

    for (let r = 0; r < ringStarts.length - 1; r++) {
      const a0 = ringStarts[r];
      const b0 = ringStarts[r + 1];
      for (let s = 0; s < SIDES; s++) {
        const sn = (s + 1) % SIDES;
        tris.push([a0 + s, a0 + sn, b0 + sn], [a0 + s, b0 + sn, b0 + s]);
      }
    }

    const tipIdx = verts.length;
    verts.push({
      px: p2.x + tan.x * spec.radius * 0.72,
      py: p2.y + tan.y * spec.radius * 0.72,
      pz: p2.z + tan.z * spec.radius * 0.72,
      nx: tan.x,
      ny: tan.y,
      nz: tan.z,
      vLoc: 0.7,
      isBoundary: false,
    });
    const lastRing = ringStarts[ringStarts.length - 1];
    for (let s = 0; s < SIDES; s++) {
      const sn = (s + 1) % SIDES;
      tris.push([lastRing + s, lastRing + sn, tipIdx]);
    }
  }
};

/* ------------------------------------------------------------------ */
/* Style sculpting (regular and headband-compressed variants)         */
/* ------------------------------------------------------------------ */

const BASE_EPS = 0.0004; // 0.4 mm hairline lift avoids depth z-fighting with zero ledge.
const BAND_MAX_THICK = 0.0014; // <= 1.5 mm compressed thickness inside the headband zone.

const sculptBraidsFromGrid = (
  grid: BraidGridData,
  withHeadband: boolean,
): THREE.BufferGeometry => {
  const verts = grid.patch.verts.map((v) => ({ ...v }));
  const { cordHeights, plaitWave, dGeo } = grid;

  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const dEdge = dGeo[i];
    const edgeFade = smoothstep(0.0, 0.014, dEdge);
    const baseThick = BASE_EPS + 0.0024 * edgeFade;
    const cord = (cordHeights[i] + plaitWave[i]) * smoothstep(0.0, 0.015, dEdge);
    let thick = baseThick + cord;

    if (withHeadband) {
      const { weight } = headbandWeightAt(v.px, v.py, v.pz, 0.0045, 0.014);
      const bandThick = BASE_EPS + (BAND_MAX_THICK - BASE_EPS) * edgeFade;
      thick = lerp(thick, Math.min(thick, bandThick), weight);
    }

    v.px += v.nx * thick;
    v.py += v.ny * thick;
    v.pz += v.nz * thick;
  }

  const finalTris = grid.patch.tris.length <= MAX_HAIR_TRIS
    ? grid.patch.tris
    : grid.patch.tris.slice(0, MAX_HAIR_TRIS);
  return patchToGeometry(verts, finalTris);
};

interface PreparedStylePatch {
  patch: ScalpPatch;
  dGeo: Float32Array;
}

const sculptFromPatch = (
  prepared: PreparedStylePatch,
  styleIdx: number,
  withHeadband: boolean,
): THREE.BufferGeometry => {
  const verts = prepared.patch.verts.map((v) => ({ ...v }));
  const tris: [number, number, number][] = [...prepared.patch.tris];
  const dGeo = prepared.dGeo;

  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const basePx = v.px;
    const basePy = v.py;
    const basePz = v.pz;
    const dEdge = dGeo[i];
    const edgeFade = smoothstep(0.0, 0.014, dEdge);

    let fx = basePx;
    let fy = basePy;
    let fz = basePz;

    if (styleIdx === 1) {
      // 1. Buzz: uniform ~3 mm close crop tapering smoothly to the hairline.
      const thick = BASE_EPS + 0.0028 * smoothstep(0.0, 0.012, dEdge);
      fx = basePx + v.nx * thick;
      fy = basePy + v.ny * thick;
      fz = basePz + v.nz * thick;
    } else if (styleIdx === 2) {
      // 2. Discreet high-top / flat-top fade: close 3 mm sides up well above the ear,
      // volume restricted to the upper third (~2.3 cm above crown), walls tracking head
      // width (never wider than skull + 6 mm), ~4.5 mm gently domed top with ~1.2 cm
      // rounded shoulder and 1.5-2 mm irregular micro-relief.
      const buzzT = BASE_EPS + 0.0028 * edgeFade;
      const bx = basePx + v.nx * buzzT;
      const by = basePy + v.ny * buzzT;
      const bz = basePz + v.nz * buzzT;

      const rxTop = 0.062;
      const rzTop = 0.078;
      const zRel = basePz + 0.004;
      const rSup = Math.pow(
        Math.pow(Math.abs(basePx) / rxTop, 2.8) + Math.pow(Math.abs(zRel) / rzTop, 2.8),
        1 / 2.8,
      );
      const heightMask = smoothstep(0.178, 0.212, basePy);
      const planMask = 1 - smoothstep(0.62, 1.04, rSup);
      const topMask = heightMask * planMask * edgeFade;

      const rDome = clamp01(rSup);
      const gentleDome = 0.0045 * rDome * rDome;
      const roundCorner = 0.011 * Math.pow(smoothstep(0.66, 1.0, rSup), 1.6);
      const micro =
        (cellularHemisphere3D(basePx, basePy, basePz, 0.0115) - 0.45) * 0.0022 +
        afroRelief3D(basePx * 1.4, basePy * 1.4, basePz * 1.4) * 0.0005;

      const yTarget = 0.248 + 0.0235 - gentleDome - roundCorner;
      const liftY = Math.max(0, yTarget - by);

      // Keep horizontal profile strictly within skull width + 5.5 mm (no outward flare).
      const maxX = Math.abs(basePx) + 0.0055;
      const maxZ = Math.abs(basePz) + 0.0055;
      const reliefAmt = micro * topMask;
      fx = clamp(bx + v.nx * reliefAmt, -maxX, maxX);
      fy = by + liftY * topMask + v.ny * reliefAmt;
      fz = clamp(bz + v.nz * reliefAmt, -maxZ, maxZ);
    } else if (styleIdx === 3) {
      // 3. Afro: almost-spherical continuous silhouette (~4 cm crown, ~2.5 cm sides/back)
      // with a slow quintic geodesic ramp over ~4.2 cm from the hairline (zero forehead
      // brim and zero nape fold), forehead growth directed up/back, and ~3 mm micro-cells.
      const edgeRamp = smootherstep(0.0, 0.042, dEdge);
      const hTop = smoothstep(0.145, 0.245, basePy);
      const baseVol = 0.0245 + 0.0155 * hTop;
      const cellRelief = (cellularHemisphere3D(basePx, basePy, basePz, 0.012) - 0.45) * 0.0032;
      const fineNoise = afroRelief3D(basePx * 1.15, basePy * 1.15, basePz * 1.15) * 0.0008;
      const thick = BASE_EPS + (baseVol + cellRelief + fineNoise) * edgeRamp;

      // On the forehead, direct growth upward and slightly backward so no brim projects
      // over the brow; transition smoothly to radial skull normals on crown/sides/back.
      const frontZone = smoothstep(0.028, 0.092, basePz);
      let dx = v.nx;
      let dy = v.ny + 0.58 * frontZone;
      let dz = v.nz * (1 - frontZone) - 0.22 * frontZone;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      dx /= dLen; dy /= dLen; dz /= dLen;

      fx = basePx + dx * thick;
      fy = basePy + dy * thick;
      fz = basePz + dz * thick;
    } else if (styleIdx === 4) {
      // 4. Sponge curls: low 3 mm sides, bold ~1.6 cm rounded cellular curl domes with
      // ~6.5-7.0 mm peak-to-valley relief across the entire top and front hairline.
      const latMask = 1 - smoothstep(0.048, 0.074, Math.abs(basePx));
      const backMask = smoothstep(-0.096, -0.038, basePz);
      const heightMask = smoothstep(0.158, 0.184, basePy);
      const curlZone = latMask * backMask * heightMask * smoothstep(0.0, 0.012, dEdge);

      const dome = cellularHemisphere3D(basePx, basePy, basePz, 0.016);
      const thick = BASE_EPS + 0.0028 * edgeFade + curlZone * (0.0125 + 0.0072 * dome);
      fx = basePx + v.nx * thick;
      fy = basePy + v.ny * thick;
      fz = basePz + v.nz * thick;
    } else if (styleIdx === 5) {
      // 5. Fallback braids (used only if braid-aligned grid raycast is unavailable).
      const phase = (2 * Math.PI * basePx) / 0.0185;
      const cord = Math.pow(0.5 + 0.5 * Math.cos(phase), 0.72);
      const latFade = 1 - smoothstep(0.061, 0.077, Math.abs(basePx));
      const thick = BASE_EPS + 0.0028 * edgeFade + 0.0063 * cord * smoothstep(0.0, 0.016, dEdge) * latFade;
      fx = basePx + v.nx * thick;
      fy = basePy + v.ny * thick;
      fz = basePz + v.nz * thick;
    } else if (styleIdx === 6) {
      // 6. Dreads base shell (~5 mm with subtle organic relief); 22 hanging locs added below.
      const micro = afroRelief3D(basePx * 1.4, basePy * 1.4, basePz * 1.4) * 0.0012;
      const thick = BASE_EPS + (0.0048 + micro) * smoothstep(0.0, 0.015, dEdge);
      fx = basePx + v.nx * thick;
      fy = basePy + v.ny * thick;
      fz = basePz + v.nz * thick;
    } else if (styleIdx === 7) {
      // 7. Swept athletic side-part: close sides, continuous side-swept top up to ~2.5 cm in front.
      const partMask = smoothstep(-0.044, -0.022, basePx);
      const rightTuck = 1 - smoothstep(0.046, 0.072, basePx);
      const heightMask = smoothstep(0.166, 0.198, basePy);
      const frontFull = lerp(0.36, 1.0, smoothstep(-0.085, 0.075, basePz));
      const backFade = smoothstep(-0.105, -0.055, basePz);
      const sweepZone = partMask * rightTuck * heightMask * backFade * smoothstep(0.0, 0.018, dEdge);

      const crest = Math.exp(-Math.pow((basePx - 0.008) / 0.046, 2));
      const partDip = 0.0022 * Math.exp(-Math.pow((basePx + 0.036) / 0.007, 2)) * heightMask * backFade;
      const comb = Math.sin(basePz * 145 - basePx * 65) * 0.0007 * sweepZone;
      const lift = (0.009 + 0.0145 * crest) * frontFull * sweepZone;

      const thick = BASE_EPS + 0.0028 * edgeFade + Math.max(0, lift - partDip) + comb;
      fx = basePx + v.nx * thick + 0.0075 * sweepZone * frontFull;
      fy = basePy + v.ny * thick;
      fz = basePz + v.nz * thick - 0.0035 * sweepZone * frontFull;
    }

    if (withHeadband) {
      // Compress hair inside the real tilted headband zone (+4.5 mm margin) to <= 1.4 mm
      // with a smooth transition above and below so hair never pokes through in teeth.
      const fadeM = styleIdx === 3 ? 0.024 : 0.015;
      const { weight, localY } = headbandWeightAt(basePx, basePy, basePz, 0.0045, fadeM);
      // For afro, keep volume tucked cleanly underneath the band on the nape too so
      // all afro volume blooms upward above the headband rather than bulging below it.
      const belowDamp = styleIdx === 3 && localY < -HEADBAND_HALF_LOCAL_Y ? 0.72 : 0;
      const w = Math.max(weight, belowDamp);
      if (w > 1e-4) {
        const bandT = BASE_EPS + (BAND_MAX_THICK - BASE_EPS) * edgeFade;
        const cx = basePx + v.nx * bandT;
        const cy = basePy + v.ny * bandT;
        const cz = basePz + v.nz * bandT;
        fx = lerp(fx, cx, w);
        fy = lerp(fy, cy, w);
        fz = lerp(fz, cz, w);
      }
    }

    v.px = fx;
    v.py = fy;
    v.pz = fz;
  }

  if (styleIdx === 6) {
    appendDreadLocs(verts, tris, withHeadband);
  }

  const finalTris = tris.length <= MAX_HAIR_TRIS ? tris : tris.slice(0, MAX_HAIR_TRIS);
  return patchToGeometry(verts, finalTris);
};

/**
 * Creates a session-scoped library of sculpted 3D hair geometries built directly
 * from the GLB rest-pose head mesh. Regular variants (1..7) are built once up
 * front; headband-compressed variants are generated lazily on first use and cached.
 */
export const createSkinnedHairLibrary = (
  mesh: THREE.SkinnedMesh,
  cabecaBox: HeadAtlasBox,
  restHeadPos: THREE.Vector3,
): SkinnedHairLibrary => {
  const head = extractWeldedHead(mesh, cabecaBox, restHeadPos);
  if (!head) {
    return { get: () => null };
  }

  const baseReg = subdivideUniform(clipMeshToHairline(head.verts, head.tris, 1, restHeadPos));
  const baseHigh = subdivideUniform(clipMeshToHairline(head.verts, head.tris, 2, restHeadPos));

  const prepare = (patch: ScalpPatch): PreparedStylePatch => ({
    patch,
    dGeo: computeGeodesicBoundaryDistances(patch),
  });

  const prepReg = prepare(baseReg);
  const prepHiTop = prepare(
    refineRegion(baseHigh, (_x, cy) => (cy >= 0.172 ? cy : 0), 3250),
  );
  const prepAfro = prepare(
    refineRegion(baseReg, (_x, cy) => (cy >= 0.145 ? cy : 0), 3350),
  );
  // Concentrate extra triangles on the top + front curl zone so 1.6 cm curls stay plump.
  const prepCurls = prepare(
    refineRegion(
      baseHigh,
      (cx, cy, cz) => (cy >= 0.155 && cz >= -0.080 && Math.abs(cx) <= 0.075 ? cy + cz * 0.35 : 0),
      3350,
    ),
  );
  const prepSwept = prepare(
    refineRegion(baseReg, (_x, cy) => (cy >= 0.175 ? cy : 0), 2900),
  );
  const braidGrid = buildBraidGrid(head, restHeadPos);
  const prepBraidsFallback = braidGrid
    ? null
    : prepare(refineRegion(baseReg, (_x, cy) => (cy >= 0.145 ? cy : 0), 3350));

  const buildVariant = (styleIdx: number, withHeadband: boolean): THREE.BufferGeometry | null => {
    if (styleIdx < 1 || styleIdx > 7) return null;
    if (styleIdx === 5) {
      return braidGrid
        ? sculptBraidsFromGrid(braidGrid, withHeadband)
        : sculptFromPatch(prepBraidsFallback!, 5, withHeadband);
    }
    const prep =
      styleIdx === 2 ? prepHiTop
        : styleIdx === 3 ? prepAfro
          : styleIdx === 4 ? prepCurls
            : styleIdx === 7 ? prepSwept
              : prepReg;
    return sculptFromPatch(prep, styleIdx, withHeadband);
  };

  const regularCache: (THREE.BufferGeometry | null)[] = [
    null,
    buildVariant(1, false),
    buildVariant(2, false),
    buildVariant(3, false),
    buildVariant(4, false),
    buildVariant(5, false),
    buildVariant(6, false),
    buildVariant(7, false),
  ];
  const headbandCache = new Map<number, THREE.BufferGeometry | null>();

  const get = (styleIdx: number, headbandOn: boolean): THREE.BufferGeometry | null => {
    if (styleIdx < 1 || styleIdx > 7) return null;
    if (!headbandOn) return regularCache[styleIdx] ?? null;
    if (headbandCache.has(styleIdx)) return headbandCache.get(styleIdx) ?? null;
    const geo = buildVariant(styleIdx, true);
    headbandCache.set(styleIdx, geo);
    return geo;
  };

  return { get };
};
