import * as THREE from 'three';

import type { ActionVariant, DribbleHand, PlayerAction } from '../../services/watchDirector';
import {
  lookFromSeed,
  normalizeCareerLook,
  resolveLookForTeam,
  seeded,
  type CareerLook,
} from '../../services/career/careerLook';
import {
  createActionMeta,
  createPose,
  evalActionPose,
  POSE_KEYS,
} from './actionPoses';
import { buildBandTexture, buildJerseyTexture, paintJersey, hexToRgb } from './textures';
import { createJerseyDataTexture, paintRichJersey } from './richTextures';
import { onPainterReady, painterReady } from './painter';
import {
  createSkinnedBody,
  loadPlayerBodyTemplate,
  type AccessoryGeos,
  type SkinnedAppearance,
  type SkinnedBodyInstance,
} from './SkinnedBody';

// One basketball player: a sculpted athletic body with anatomically shaped
// torso, limbs, hands, multi-part high-top sneakers, draped basketball shorts
// with team trim, varied hairstyles & facial hair, adaptive PBR materials, and
// expressive live basketball poses for both on-ball and off-ball players.
//
// Units are feet, like the rest of the court: ~6'5" to the top of the head.

const SKIN_TONES = ['#f1c7a3', '#d9a57c', '#b97a52', '#8d5a3b', '#6b4029', '#4a2c1d'];
const HAIR_TONES = ['#14110f', '#191411', '#261b14', '#382619', '#c8a45c'];
const devFlags = globalThis as { __court3dOldRigs?: boolean };

/** Shared material caches keyed by color + pbr mode. */
const fabricCache = new Map<string, THREE.Material>();
const fabric = (color: string, pbr: boolean): THREE.Material => {
  const key = `${pbr ? 'p' : 'l'}:${color}`;
  let m = fabricCache.get(key);
  if (!m) {
    m = pbr
      ? new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.02, envMapIntensity: 0.36 })
      : new THREE.MeshLambertMaterial({ color });
    fabricCache.set(key, m);
  }
  return m;
};

const hairMatCache = new Map<string, THREE.Material>();
const hairMatFor = (color: string, pbr: boolean): THREE.Material => {
  const key = `${pbr ? 'p' : 'l'}:${color}`;
  let m = hairMatCache.get(key);
  if (!m) {
    m = pbr
      ? new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.22 })
      : new THREE.MeshLambertMaterial({ color });
    hairMatCache.set(key, m);
  }
  return m;
};

const shoePartCache = new Map<string, THREE.Material>();
const shoePartMat = (color: string, kind: 'sole' | 'accent', pbr: boolean): THREE.Material => {
  const key = `${pbr ? 'p' : 'l'}:${kind}:${color}`;
  let m = shoePartCache.get(key);
  if (!m) {
    if (pbr) {
      m = kind === 'sole'
        ? new THREE.MeshStandardMaterial({ color, roughness: 0.56, metalness: 0.03, envMapIntensity: 0.45 })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.24, metalness: 0.22, envMapIntensity: 1.05 });
    } else {
      m = kind === 'sole'
        ? new THREE.MeshLambertMaterial({ color })
        : new THREE.MeshPhongMaterial({ color, shininess: 48, specular: '#444444' });
    }
    shoePartCache.set(key, m);
  }
  return m;
};

const EYES_PBR = new THREE.MeshStandardMaterial({ color: '#140f0c', roughness: 0.16, metalness: 0.06, envMapIntensity: 0.95 });
const EYES_FAST = new THREE.MeshPhongMaterial({ color: '#17110d', shininess: 40, specular: '#333333' });
const BROW_PBR = new THREE.MeshStandardMaterial({ color: '#1a1410', roughness: 0.85, metalness: 0.0, envMapIntensity: 0.2 });
const BROW_FAST = new THREE.MeshLambertMaterial({ color: '#1a1410' });

const WHITE = '#f4f4f4';
const BLACK = '#15161a';

/** Bounces per second of a live dribble -- the ball (Court3D) and the hand share it. */
export const DRIBBLE_HZ = 2.1;
/** Slower open-court push dribble cadence (~1 bounce every 2 sprint strides). */
export const PUSH_DRIBBLE_HZ = 1.45;
/** Where the dribble is: 0 = in the hand, 0.5 = on the floor. */
export const dribblePhase = (time: number) => (time * DRIBBLE_HZ) % 1;
export const pushDribblePhase = (time: number) => (time * PUSH_DRIBBLE_HZ) % 1;

/** v runs 0 (bottom) to 1 (top) up a geometry, preserving existing u. */
const uvByHeight = (geo: THREE.BufferGeometry) => {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  const span = Math.max(1e-5, max.y - min.y);
  for (let i = 0; i < pos.count; i++) uv.setY(i, (pos.getY(i) - min.y) / span);
  uv.needsUpdate = true;
  return geo;
};

/** Deforms vertices in place for organic athletic sculpting without breaking UVs. */
const sculpt = (
  geo: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number) => [number, number, number],
) => {
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const [nx, ny, nz] = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
    pos.setXYZ(i, nx, ny, nz);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
};

/**
 * A limb or a torso turned on a lathe from its profile: [radius, y] pairs,
 * bottom to top, closed at both ends.
 */
const lathe = (profile: [number, number][], segments: number, closed = true, phiStart = 0) => {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  if (closed) {
    pts.unshift(new THREE.Vector2(0, profile[0][1] - 0.02));
    pts.push(new THREE.Vector2(0, profile[profile.length - 1][1] + 0.02));
  }
  return new THREE.LatheGeometry(pts, segments, phiStart);
};

interface MergePart {
  geo: THREE.BufferGeometry;
  at?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

/**
 * Several geometries merged into one draw call. Supports optional position,
 * Euler rotation and scale per part; handles indexed and non-indexed inputs.
 */
const merge = (parts: MergePart[]) => {
  const geos = parts.map(({ geo, at: p, rot, scale }) => {
    const g = geo.clone();
    if (scale) g.scale(scale[0], scale[1], scale[2]);
    if (rot) {
      if (rot[0]) g.rotateX(rot[0]);
      if (rot[1]) g.rotateY(rot[1]);
      if (rot[2]) g.rotateZ(rot[2]);
    }
    if (p) g.translate(p[0], p[1], p[2]);
    return g;
  });
  const out = new THREE.BufferGeometry();
  (['position', 'normal', 'uv'] as const).forEach((name) => {
    const size = geos[0].getAttribute(name).itemSize;
    const total = geos.reduce((n, g) => n + g.getAttribute(name).count * size, 0);
    const arr = new Float32Array(total);
    let o = 0;
    geos.forEach((g) => {
      const attr = g.getAttribute(name);
      if (attr) {
        arr.set(attr.array as Float32Array, o);
        o += attr.count * size;
      } else {
        o += g.getAttribute('position').count * size;
      }
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  });
  const idx: number[] = [];
  let base = 0;
  geos.forEach((g) => {
    const index = g.getIndex();
    const count = g.getAttribute('position').count;
    if (index) {
      for (let k = 0; k < index.count; k++) idx.push(index.getX(k) + base);
    } else {
      for (let k = 0; k < count; k++) idx.push(k + base);
    }
    base += count;
  });
  out.setIndex(idx);
  return out;
};

/** An ellipsoid: a sphere scaled on its axes. */
const ellipsoid = (r: number, sx: number, sy: number, sz: number, w = 16, h = 12) =>
  new THREE.SphereGeometry(r, w, h).scale(sx, sy, sz);

/** Smooth Gaussian bump helper for anatomical sculpting. */
const bump = (v: number, center: number, width: number) => {
  const d = (v - center) / width;
  return Math.exp(-d * d);
};

/* ------------------------------------------------------------------ */
/* Sculpted athletic geometry library (shared across all 10 bodies).   */
/* ------------------------------------------------------------------ */

// Athletic V-taper torso: keeps phiStart = -Math.PI / 2 and uvByHeight so
// u = 0.25 sits dead-center on the chest (+z) and u = 0.75 on the back (-z),
// preserving jersey numbers, player names, collar and side panels perfectly.
const buildTorso = () => {
  const geo = uvByHeight(lathe([
    [0.49, -1.0], [0.53, -0.82], [0.49, -0.52], [0.47, -0.22], [0.51, 0.08],
    [0.57, 0.34], [0.64, 0.58], [0.64, 0.74], [0.56, 0.87], [0.36, 0.96], [0.21, 1.02],
  ], 34, true, -Math.PI / 2));
  return sculpt(geo, (x, y, z) => {
    const chestBand = bump(y, 0.48, 0.28);
    const waistBand = bump(y, -0.24, 0.30);
    const shoulderBand = bump(y, 0.68, 0.20);
    // Broaden deltoid/lat silhouette while tapering the athletic waist.
    let nx = x * (1 + 0.08 * shoulderBand - 0.06 * waistBand);
    let nz = z;
    // Defined pec fullness on chest (+z) with subtle sternum valley.
    if (z > 0) {
      const pec = chestBand * (0.095 - 0.045 * bump(x, 0, 0.14));
      nz += pec * Math.min(1, z / 0.35);
    } else {
      // Sculpted upper back / shoulder blades and lumbar curve.
      const scap = bump(y, 0.52, 0.24) * (0.06 - 0.035 * bump(x, 0, 0.14));
      const lumbar = waistBand * 0.055;
      nz -= scap * Math.min(1, -z / 0.35);
      nz += lumbar * Math.min(1, -z / 0.35);
    }
    return [nx, y, nz];
  });
};

// Sculpted upper arm: rounded deltoid cap + biceps/triceps sweep.
const buildUpperArm = () => {
  const geo = lathe([
    [0.145, -1.16], [0.175, -1.06], [0.19, -0.88], [0.218, -0.60],
    [0.238, -0.34], [0.252, -0.10], [0.23, 0.06],
  ], 18);
  return sculpt(geo, (x, y, z) => {
    const delt = bump(y, -0.06, 0.22);
    const bicep = bump(y, -0.52, 0.26);
    const tricep = bump(y, -0.46, 0.28);
    let nz = z;
    if (z > 0) nz += bicep * 0.036;
    if (z < 0) nz -= tricep * 0.032;
    return [x * (1 + 0.08 * delt), y, nz];
  });
};

// Sculpted forearm: muscular brachioradialis below elbow tapering to slim wrist.
const buildForeArm = () => {
  const geo = lathe([
    [0.108, -1.06], [0.12, -0.92], [0.155, -0.62],
    [0.192, -0.34], [0.198, -0.14], [0.18, 0.02],
  ], 18);
  return sculpt(geo, (x, y, z) => {
    const swell = bump(y, -0.28, 0.24);
    return [x * (1 + 0.05 * swell), y, z * (1 + 0.08 * swell)];
  });
};

// Sculpted athletic hand (palm + thumb + slightly curved fingers), mirrored per side.
const buildHand = (side: -1 | 1) => {
  const palm = ellipsoid(0.14, 0.72, 0.92, 0.44, 14, 10);
  const fingers = ellipsoid(0.13, 0.68, 0.95, 0.36, 12, 8);
  const thumb = ellipsoid(0.062, 0.78, 1.35, 0.72, 10, 8);
  return merge([
    { geo: palm, at: [0, 0.04, 0] },
    { geo: fingers, at: [0, -0.12, 0.022], rot: [0.18, 0, 0] },
    // Thumb angled inward toward body midline (-side) and slightly forward.
    { geo: thumb, at: [-side * 0.095, 0.01, 0.045], rot: [0.22, 0, side * 0.55] },
  ]);
};

// Sculpted thigh: defined quadriceps front sweep + hamstring taper.
const buildThigh = () => {
  const geo = lathe([
    [0.195, -1.60], [0.235, -1.42], [0.275, -1.06],
    [0.328, -0.58], [0.348, -0.24], [0.325, 0.0],
  ], 20);
  return sculpt(geo, (x, y, z) => {
    const quad = bump(y, -0.68, 0.36);
    const ham = bump(y, -0.52, 0.34);
    let nz = z;
    if (z > 0) nz += quad * 0.048;
    if (z < 0) nz -= ham * 0.036;
    return [x, y, nz];
  });
};

// Sculpted lower leg: crisp gastrocnemius calf high on the back, slender Achilles.
const buildShin = () => {
  const geo = lathe([
    [0.122, -1.48], [0.132, -1.26], [0.165, -0.92],
    [0.215, -0.56], [0.238, -0.32], [0.222, -0.05],
  ], 18);
  return sculpt(geo, (x, y, z) => {
    const calf = bump(y, -0.44, 0.24);
    let nz = z;
    if (z < 0) nz -= calf * 0.052;
    return [x * (1 + 0.06 * calf), y, nz];
  });
};

// Sculpted basketball shorts leg: draped athletic cut, slightly wider toward hem.
const buildShortsLeg = () => {
  const geo = lathe([
    [0.445, -0.46], [0.432, -0.22], [0.408, 0.05], [0.382, 0.34], [0.368, 0.46],
  ], 20, false);
  return sculpt(geo, (x, y, z) => {
    // Subtle athletic drape crease near the hem.
    const hem = bump(y, -0.40, 0.18);
    const wave = Math.sin(Math.atan2(z, x) * 4) * 0.014 * hem;
    return [x + (x > 0 ? wave : -wave), y, z * 0.94];
  });
};

// Outer-thigh accent stripe on each shorts leg (team secondary).
const buildShortsStripe = (side: -1 | 1) => {
  const geo = new THREE.BoxGeometry(0.055, 0.88, 0.14);
  geo.rotateZ(side * 0.07);
  geo.translate(side * 0.41, 0.0, 0.0);
  return geo;
};

// Multi-part pro high-top basketball sneaker: sculpted outsole/midsole,
// sleek high-top upper with tongue + collar, and signature side accent.
const buildShoeGeos = () => {
  const soleBase = new THREE.CapsuleGeometry(0.19, 0.56, 6, 14).rotateX(Math.PI / 2).scale(1.06, 0.36, 1.06);
  const heelUnit = new THREE.BoxGeometry(0.36, 0.13, 0.32);
  const toeBumper = ellipsoid(0.18, 1.04, 0.44, 0.72, 12, 8);
  const sole = merge([
    { geo: soleBase, at: [0, -0.10, 0.02] },
    { geo: heelUnit, at: [0, -0.07, -0.22] },
    { geo: toeBumper, at: [0, -0.07, 0.39] },
  ]);

  const vamp = new THREE.CapsuleGeometry(0.18, 0.48, 8, 16).rotateX(Math.PI / 2).scale(1.0, 0.72, 1.02);
  const collar = new THREE.CylinderGeometry(0.185, 0.215, 0.28, 16);
  const tongue = new THREE.BoxGeometry(0.20, 0.24, 0.09);
  const heelCap = ellipsoid(0.185, 0.96, 0.88, 0.82, 12, 8);
  const upper = merge([
    { geo: vamp, at: [0, 0.01, 0.05] },
    { geo: collar, at: [0, 0.17, -0.15] },
    { geo: tongue, at: [0, 0.20, 0.02], rot: [-0.28, 0, 0] },
    { geo: heelCap, at: [0, 0.06, -0.22] },
  ]);

  const sideStripeL = new THREE.BoxGeometry(0.03, 0.075, 0.36);
  const sideStripeR = new THREE.BoxGeometry(0.03, 0.075, 0.36);
  const laceCage = new THREE.BoxGeometry(0.16, 0.05, 0.26);
  const heelTab = new THREE.BoxGeometry(0.07, 0.12, 0.05);
  const accent = merge([
    { geo: sideStripeL, at: [-0.185, 0.03, 0.02], rot: [-0.14, 0, 0] },
    { geo: sideStripeR, at: [0.185, 0.03, 0.02], rot: [-0.14, 0, 0] },
    { geo: laceCage, at: [0, 0.15, 0.11], rot: [0.36, 0, 0] },
    { geo: heelTab, at: [0, 0.27, -0.32], rot: [-0.22, 0, 0] },
  ]);

  return { sole, upper, accent };
};

// 7 sculpted hairstyles (style 0 = bald/shaved). Every geometry is in neck space.
const buildHairStyles = (): (THREE.BufferGeometry | null)[] => {
  // 1. Clean short buzz / taper fade
  const buzz = new THREE.SphereGeometry(0.415, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.45)
    .scale(0.92, 1.04, 0.99);
  buzz.translate(0, 0.68, -0.01);

  // 2. High-top fade
  const hiTop = merge([
    { geo: new THREE.CylinderGeometry(0.32, 0.35, 0.24, 20), at: [0, 1.03, -0.02], scale: [0.95, 1, 1.05] },
    { geo: new THREE.SphereGeometry(0.41, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.38).scale(0.92, 1.02, 0.99), at: [0, 0.70, -0.01] },
  ]);

  // 3. Full curly afro / fro-hawk
  const afroParts: MergePart[] = [
    { geo: ellipsoid(0.46, 0.98, 0.88, 1.02, 20, 14), at: [0, 0.96, -0.03] },
  ];
  const puffCoords: [number, number, number, number][] = [
    [-0.24, 1.08, 0.12, 0.18], [0.24, 1.08, 0.12, 0.18],
    [0, 1.18, 0.05, 0.20], [-0.28, 0.95, -0.18, 0.19],
    [0.28, 0.95, -0.18, 0.19], [0, 1.04, -0.28, 0.20],
  ];
  puffCoords.forEach(([x, y, z, r]) => afroParts.push({ geo: ellipsoid(r, 1, 0.95, 1, 10, 8), at: [x, y, z] }));
  const afro = merge(afroParts);

  // 4. Tapered sponge curls (modern NBA high-crown curls, clean sides)
  const curlParts: MergePart[] = [
    { geo: new THREE.SphereGeometry(0.41, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.36).scale(0.90, 1.0, 0.98), at: [0, 0.70, -0.01] },
  ];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const rad = i < 4 ? 0.12 : 0.23;
    curlParts.push({
      geo: ellipsoid(0.115, 1.05, 1.0, 1.05, 8, 6),
      at: [Math.cos(a) * rad, 1.06 + (i % 2) * 0.04, Math.sin(a) * rad - 0.02],
    });
  }
  const curls = merge(curlParts);

  // 5. Cornrows / braids (front-to-back braided ridges)
  const braidParts: MergePart[] = [
    { geo: new THREE.SphereGeometry(0.405, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.91, 1.02, 0.98), at: [0, 0.68, -0.01] },
  ];
  [-0.22, -0.13, -0.04, 0.04, 0.13, 0.22].forEach((bx) => {
    const arch = Math.cos((bx / 0.26) * 0.9);
    braidParts.push({
      geo: new THREE.TorusGeometry(0.36 * (0.88 + 0.12 * arch), 0.036, 7, 16, Math.PI * 0.88),
      at: [bx, 0.72 - (1 - arch) * 0.08, -0.02],
      rot: [0, Math.PI / 2, 0.06],
    });
  });
  const braids = merge(braidParts);

  // 6. Short dreads / locs draping around the crown
  const dreadParts: MergePart[] = [
    { geo: new THREE.SphereGeometry(0.415, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.92, 1.02, 0.99), at: [0, 0.70, -0.01] },
  ];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const isFront = Math.sin(a) > 0.35;
    const len = isFront ? 0.24 : 0.38;
    const cx = Math.cos(a) * 0.34;
    const cz = Math.sin(a) * 0.36 - 0.02;
    dreadParts.push({
      geo: new THREE.CapsuleGeometry(0.046, len, 4, 8),
      at: [cx, isFront ? 0.92 : 0.76, cz],
      rot: [Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45],
    });
  }
  const dreads = merge(dreadParts);

  // 7. Swept athletic cut / classic side-part
  const swept = merge([
    { geo: new THREE.SphereGeometry(0.42, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.46).scale(0.93, 1.06, 1.01), at: [0, 0.69, -0.02] },
    { geo: ellipsoid(0.24, 1.15, 0.55, 1.35, 14, 10), at: [0.03, 1.02, 0.04], rot: [-0.14, 0.08, -0.08] },
  ]);

  return [null, buzz, hiTop, afro, curls, braids, dreads, swept];
};

// 3 sculpted facial hair styles (0 = clean-shaven). In neck space.
const buildBeardStyles = (): (THREE.BufferGeometry | null)[] => {
  // 1. Full NBA beard
  const fullBeard = merge([
    { geo: ellipsoid(0.285, 1.04, 0.84, 1.04, 18, 12), at: [0, 0.43, 0.11] },
    { geo: ellipsoid(0.14, 1.15, 0.42, 0.65, 10, 8), at: [0, 0.545, 0.35] }, // mustache
    { geo: ellipsoid(0.17, 1.05, 0.85, 0.85, 12, 8), at: [0, 0.33, 0.23] }, // chin volume
  ]);
  // 2. Goatee + mustache
  const goatee = merge([
    { geo: ellipsoid(0.145, 0.92, 0.82, 0.78, 12, 8), at: [0, 0.39, 0.31] },
    { geo: ellipsoid(0.12, 1.15, 0.34, 0.55, 10, 8), at: [0, 0.545, 0.35] },
  ]);
  // 3. Sleek chinstrap / sculpted jawline trim
  const chinstrap = new THREE.TorusGeometry(0.285, 0.048, 8, 18, Math.PI * 1.1)
    .rotateX(Math.PI * 0.54)
    .rotateY(-Math.PI * 0.05)
    .scale(1.02, 0.9, 1.08);
  chinstrap.translate(0, 0.42, 0.09);

  return [null, fullBeard, goatee, chinstrap];
};

const SHOE_GEOS = buildShoeGeos();
const HAIR_STYLES = buildHairStyles();
const BEARD_STYLES = buildBeardStyles();

/** Shared procedural hair geometry for a style index (0 = bald -> null). */
export const getHairStyleGeo = (idx: number): THREE.BufferGeometry | null =>
  HAIR_STYLES[Math.max(0, Math.min(HAIR_STYLES.length - 1, Math.round(idx)))] ?? null;

const GEO = {
  torso: buildTorso(),
  head: ellipsoid(0.40, 0.90, 1.06, 0.98, 28, 20),
  brow: ellipsoid(0.32, 1.04, 0.24, 0.46, 14, 8),
  jaw: ellipsoid(0.27, 0.98, 0.76, 0.98, 20, 12),
  chin: ellipsoid(0.13, 0.95, 0.72, 0.88, 12, 8),
  ear: ellipsoid(0.088, 0.44, 1.02, 0.76, 10, 8),
  eye: ellipsoid(0.044, 1.22, 0.78, 0.58, 10, 8),
  eyebrow: new THREE.BoxGeometry(0.115, 0.028, 0.032),
  nose: ellipsoid(0.062, 0.78, 1.18, 1.02, 10, 8),
  mouth: ellipsoid(0.048, 1.85, 0.30, 0.48, 10, 6),
  headband: new THREE.CylinderGeometry(0.392, 0.392, 0.135, 24, 1, true),
  neck: lathe([[0.27, -0.02], [0.22, 0.10], [0.185, 0.28], [0.175, 0.44]], 16),
  upperArm: buildUpperArm(),
  foreArm: buildForeArm(),
  thigh: buildThigh(),
  shin: buildShin(),
  sleeve: new THREE.CylinderGeometry(0.258, 0.222, 0.72, 18, 1, true),
  foreSleeve: new THREE.CylinderGeometry(0.208, 0.135, 0.95, 18, 1, true),
  wristband: new THREE.CylinderGeometry(0.145, 0.145, 0.21, 16, 1, true),
  legSleeve: new THREE.CylinderGeometry(0.248, 0.148, 1.15, 18, 1, true),
  kneePad: new THREE.CylinderGeometry(0.268, 0.268, 0.42, 18, 1, true),
  shoulderJoint: ellipsoid(0.272, 1.10, 1.02, 1.00, 16, 12),
  elbowJoint: ellipsoid(0.182, 0.96, 1.02, 0.96, 14, 10),
  kneeJoint: ellipsoid(0.232, 0.96, 1.06, 1.04, 14, 10),
  shorts: uvByHeight(lathe([[0.71, -0.26], [0.73, 0.0], [0.71, 0.30], [0.66, 0.56]], 30, false)),
  shortsLeg: buildShortsLeg(),
  shortsStripeL: buildShortsStripe(-1),
  shortsStripeR: buildShortsStripe(1),
  sock: uvByHeight(new THREE.CylinderGeometry(0.178, 0.158, 0.56, 16)),
  shadow: new THREE.PlaneGeometry(1, 1),
};

/** Shared headband cylinder geometry (used by PlayerRig and bench overlays). */
export const getHeadbandGeo = (): THREE.BufferGeometry => GEO.headband;

const ACCESSORY_GEOS: AccessoryGeos = {
  hairStyles: HAIR_STYLES,
  beardStyles: BEARD_STYLES,
  headband: GEO.headband,
  sleeve: GEO.sleeve,
  foreSleeve: GEO.foreSleeve,
  wristband: GEO.wristband,
  legSleeve: GEO.legSleeve,
  kneePad: GEO.kneePad,
};

const ARM_UPPER = merge([{ geo: GEO.shoulderJoint, at: [0, 0, 0] }, { geo: GEO.upperArm, at: [0, 0, 0] }]);
/** Where the palm sits under the elbow pivot (Court3D reads this for the ball). */
const HAND_AT: [number, number, number] = [0, -1.18, 0];
const ARM_LOWER_L = merge([
  { geo: GEO.elbowJoint, at: [0, 0, 0] },
  { geo: GEO.foreArm, at: [0, 0, 0] },
  { geo: buildHand(-1), at: HAND_AT },
]);
const ARM_LOWER_R = merge([
  { geo: GEO.elbowJoint, at: [0, 0, 0] },
  { geo: GEO.foreArm, at: [0, 0, 0] },
  { geo: buildHand(1), at: HAND_AT },
]);
const LEG_LOWER = merge([{ geo: GEO.kneeJoint, at: [0, 0, 0] }, { geo: GEO.shin, at: [0, 0, 0] }]);

// Head skin in one merged draw call (cranium, brow ridge, jaw, chin, ears, nose, tapered neck).
const HEAD_SKIN = merge([
  { geo: GEO.head, at: [0, 0.66, 0] },
  { geo: GEO.brow, at: [0, 0.77, 0.25] },
  { geo: GEO.jaw, at: [0, 0.47, 0.07] },
  { geo: GEO.chin, at: [0, 0.34, 0.22] },
  { geo: GEO.ear, at: [-0.355, 0.62, -0.02] },
  { geo: GEO.ear, at: [0.355, 0.62, -0.02] },
  { geo: GEO.nose, at: [0, 0.62, 0.39] },
  { geo: GEO.neck, at: [0, -0.02, 0] },
]);
const HEAD_EYES = merge([
  { geo: GEO.eye, at: [-0.13, 0.70, 0.355] },
  { geo: GEO.eye, at: [0.13, 0.70, 0.355] },
  { geo: GEO.mouth, at: [0, 0.49, 0.338] },
]);
const HEAD_BROWS = merge([
  { geo: GEO.eyebrow, at: [-0.13, 0.77, 0.365], rot: [0, 0.12, -0.10] },
  { geo: GEO.eyebrow, at: [0.13, 0.77, 0.365], rot: [0, -0.12, 0.10] },
]);

const bandCache = new Map<string, THREE.DataTexture>();
const sharedBand = (base: string, bands: { from: number; to: number; color: string }[]) => {
  const key = base + JSON.stringify(bands);
  let tex = bandCache.get(key);
  if (!tex) { tex = buildBandTexture(base, bands); bandCache.set(key, tex); }
  return tex;
};

/** A light shoe gets a dark sole, any other a crisp off-white sole. */
const soleFor = (shoe: string) => {
  const c = new THREE.Color(shoe);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.6 ? '#1c1d22' : '#f2f2ee';
};

/** What the body needs to know about the man wearing it. */
export interface RigPlayer {
  number: number | null;
  name?: string;
  /** Real height and weight (pipeline/sync_physical.py); absent = average build. */
  heightCm?: number;
  weightKg?: number;
  /** Sampled from his official photo; absent = a stable tone from his id. */
  skinTone?: string;
  /** Optional Minha Carreira visual; absent falls back to lookFromSeed(playerId). */
  look?: CareerLook;
  /** Minha Carreira: you. A ring on the floor under him, to find him fast. */
  marked?: boolean;
}

const BASE_HEIGHT_CM = 196;
const BASE_BMI = 24.5;

export interface Rig {
  root: THREE.Group;
  setPlayer: (playerId: string, info: RigPlayer) => void;
  update: (input: PoseInput) => boolean;
  hands: (right: THREE.Vector3, left: THREE.Vector3) => void;
  yaw: () => number;
  /** Frees what this body made for itself (jersey textures, its own materials,
   * the marker ring). Shared geometry and the cached fabrics stay. */
  dispose: () => void;
}

export interface PoseInput {
  x: number;
  z: number;
  rotY: number;
  dt: number;
  time: number;
  hasBall: boolean;
  onOffense: boolean;
  ball: { x: number; y: number; z: number; inFlight: boolean };
  snap?: boolean;
  action?: PlayerAction;
  actionT?: number;
  variant?: ActionVariant;
  hand?: DribbleHand;
  /** Horizontal distance in world feet from this player's root to the attacked rim center. */
  rimDist?: number;
  /** Preview-only relaxed standing posture (arms at sides, natural breathing; never used in games). */
  previewRelaxed?: boolean;
}

interface Joints {
  body: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  neck: THREE.Group;
  shoulderL: THREE.Group; shoulderR: THREE.Group;
  elbowL: THREE.Group; elbowR: THREE.Group;
  wristL: THREE.Group; wristR: THREE.Group;
  hipL: THREE.Group; hipR: THREE.Group;
  kneeL: THREE.Group; kneeR: THREE.Group;
}

const PROCEDURAL_REACH_FT = 7.52;

const at = (parent: THREE.Object3D, x: number, y: number, z = 0) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

const mesh = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const NECK_LIMIT = 1.22;
const TURN_RATE = 9.5;
const SQUEAK_GAP = 0.9;

export interface CreateRigOptions {
  /** Preview-only: keep the legacy procedural doll hidden while player-body.glb loads,
   *  falling back to it only if the GLB model actually fails to load. */
  waitForSkinned?: boolean;
  /** Preview-only callback fired once the skinned model is visible or falls back on error. */
  onModelStatus?: (status: 'ready' | 'failed') => void;
}

export const createRig = (
  team: { primary: string; secondary: string },
  shadowMat: THREE.Material,
  pbr = true,
  castShadow = false,
  options?: CreateRigOptions,
): Rig => {
  const root = new THREE.Group();
  const waitForSkinned = !!options?.waitForSkinned;
  let statusReported = false;
  const reportModelStatus = (status: 'ready' | 'failed') => {
    if (statusReported) return;
    statusReported = true;
    options?.onModelStatus?.(status);
  };

  // Jersey: per-body DataTexture repainted in place on substitutions.
  const jerseyTex = buildJerseyTexture(team.primary, team.secondary, null);
  const richTex = createJerseyDataTexture();
  const jersey: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial = pbr
    ? new THREE.MeshStandardMaterial({ map: jerseyTex, roughness: 0.74, metalness: 0.02, envMapIntensity: 0.42 })
    : new THREE.MeshPhongMaterial({ map: jerseyTex, shininess: 12, specular: '#1c1c1c' });

  let shirt: { number: number | null; name?: string } = { number: null };
  let waitingForFont = false;
  let disposed = false;
  let skinned: SkinnedBodyInstance | null = null;
  let skinnedReady = false;
  let lastAppearance: SkinnedAppearance | null = null;

  const shortsBand = sharedBand(team.primary, [
    { from: 0.84, to: 1.01, color: team.secondary },
  ]);
  const shortsMat: THREE.Material = pbr
    ? new THREE.MeshStandardMaterial({ map: shortsBand, roughness: 0.72, metalness: 0.02, envMapIntensity: 0.40, side: THREE.DoubleSide })
    : new THREE.MeshLambertMaterial({ map: shortsBand, side: THREE.DoubleSide });
  const shortsLegMat: THREE.Material = pbr
    ? new THREE.MeshStandardMaterial({ color: team.primary, roughness: 0.74, metalness: 0.02, envMapIntensity: 0.38, side: THREE.DoubleSide })
    : new THREE.MeshLambertMaterial({ color: team.primary, side: THREE.DoubleSide });
  const shortsTrimMat = fabric(team.secondary, pbr);

  // Per-player sneaker upper material (color updated in setPlayer).
  const shoeUpperMat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial = pbr
    ? new THREE.MeshStandardMaterial({ color: team.secondary, roughness: 0.34, metalness: 0.10, envMapIntensity: 0.86 })
    : new THREE.MeshPhongMaterial({ color: team.secondary, shininess: 28, specular: '#2c2c2c' });

  // Skin: athletic sheen under arena spotlights when PBR is active.
  const skin: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial = pbr
    ? new THREE.MeshStandardMaterial({ color: SKIN_TONES[0], roughness: 0.48, metalness: 0.02, envMapIntensity: 0.64 })
    : new THREE.MeshPhongMaterial({ color: SKIN_TONES[0], shininess: 18, specular: '#2a2a2a' });

  const shadow = new THREE.Mesh(GEO.shadow, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  shadow.renderOrder = 1;
  if (waitForSkinned) shadow.visible = false;
  root.add(shadow);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 2.05, 40),
    new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.renderOrder = 2;
  ring.visible = false;
  root.add(ring);

  const body = at(root, 0, 0);
  if (waitForSkinned) body.visible = false;
  const hips = at(body, 0, 3.45);

  const spine = at(hips, 0, 0);
  const torso = mesh(spine, GEO.torso, jersey, 0, 1.05);
  torso.scale.set(1.14, 1, 0.74);

  const bulky: THREE.Mesh[] = [];

  // Head + facial features + switchable hairstyles & facial hair.
  const neck = at(spine, 0, 1.95);
  mesh(neck, HEAD_SKIN, skin);
  mesh(neck, HEAD_EYES, pbr ? EYES_PBR : EYES_FAST);
  mesh(neck, HEAD_BROWS, pbr ? BROW_PBR : BROW_FAST);

  const defaultHairMat = hairMatFor(HAIR_TONES[0], pbr);
  const hairMesh = mesh(neck, HAIR_STYLES[1]!, defaultHairMat, 0, 0, 0);
  const beardMesh = mesh(neck, BEARD_STYLES[1]!, defaultHairMat, 0, 0, 0);
  beardMesh.visible = false;
  const headband = mesh(neck, GEO.headband, fabric(WHITE, pbr), 0, 0.79);

  // Arms & accessories
  const shoulderL = at(spine, -0.78, 1.82);
  const shoulderR = at(spine, 0.78, 1.82);
  const elbowL = at(shoulderL, 0, -1.1);
  const elbowR = at(shoulderR, 0, -1.1);
  // Driver wrist joints (propagated to SkinnedBody's hand_L/hand_R; procedural fallback ignores them).
  const wristL = at(elbowL, 0, -1.06);
  const wristR = at(elbowR, 0, -1.06);
  [shoulderL, shoulderR].forEach((s) => {
    bulky.push(mesh(s, ARM_UPPER, skin));
  });
  const sleeveUp = [
    mesh(shoulderL, GEO.sleeve, fabric(BLACK, pbr), 0, -0.62),
    mesh(shoulderR, GEO.sleeve, fabric(BLACK, pbr), 0, -0.62),
  ];
  const sleeveFore = [
    mesh(elbowL, GEO.foreSleeve, fabric(BLACK, pbr), 0, -0.5),
    mesh(elbowR, GEO.foreSleeve, fabric(BLACK, pbr), 0, -0.5),
  ];
  const wrist = [
    mesh(elbowL, GEO.wristband, fabric(WHITE, pbr), 0, -0.98),
    mesh(elbowR, GEO.wristband, fabric(WHITE, pbr), 0, -0.98),
  ];
  const hand = new THREE.Vector3();
  bulky.push(mesh(elbowL, ARM_LOWER_L, skin));
  bulky.push(mesh(elbowR, ARM_LOWER_R, skin));

  // Shorts waist + draped legs with team-secondary outer stripe.
  const shorts = mesh(hips, GEO.shorts, shortsMat, 0, -0.32);
  shorts.scale.set(1, 1, 0.78);

  const hipL = at(hips, -0.32, -0.22);
  const hipR = at(hips, 0.32, -0.22);
  const kneeL = at(hipL, 0, -1.55);
  const kneeR = at(hipR, 0, -1.55);
  const hipEntries: [THREE.Group, THREE.BufferGeometry][] = [
    [hipL, GEO.shortsStripeL],
    [hipR, GEO.shortsStripeR],
  ];
  hipEntries.forEach(([h, stripeGeo]) => {
    bulky.push(mesh(h, GEO.thigh, skin));
    bulky.push(mesh(h, GEO.shortsLeg, shortsLegMat, 0, -0.40));
    bulky.push(mesh(h, stripeGeo, shortsTrimMat, 0, -0.40));
  });

  // Lower legs, crew socks, and 3-part sculpted high-top sneakers.
  const socks: THREE.Mesh[] = [];
  const shoeSoles: THREE.Mesh[] = [];
  const shoeAccents: THREE.Mesh[] = [];
  const defaultSoleMat = shoePartMat(soleFor(team.secondary), 'sole', pbr);
  const defaultAccentMat = shoePartMat(team.primary, 'accent', pbr);
  [kneeL, kneeR].forEach((k) => {
    bulky.push(mesh(k, LEG_LOWER, skin));
    socks.push(mesh(k, GEO.sock, fabric(WHITE, pbr), 0, -1.2));
    const shoeGroup = at(k, 0, -1.58, 0.15);
    shoeSoles.push(mesh(shoeGroup, SHOE_GEOS.sole, defaultSoleMat));
    mesh(shoeGroup, SHOE_GEOS.upper, shoeUpperMat);
    shoeAccents.push(mesh(shoeGroup, SHOE_GEOS.accent, defaultAccentMat));
  });
  const legSleeve = [
    mesh(kneeL, GEO.legSleeve, fabric(BLACK, pbr), 0, -0.45),
    mesh(kneeR, GEO.legSleeve, fabric(BLACK, pbr), 0, -0.45),
  ];
  const kneePad = [
    mesh(kneeL, GEO.kneePad, fabric(BLACK, pbr), 0, 0),
    mesh(kneeR, GEO.kneePad, fabric(BLACK, pbr), 0, 0),
  ];

  const j: Joints = { body, hips, spine, neck, shoulderL, shoulderR, elbowL, elbowR, wristL, wristR, hipL, hipR, kneeL, kneeR };

  // Animation state
  let phase = Math.random() * Math.PI * 2;
  let idleSeed = Math.random() * 10;
  let speedSmooth = 0;
  let vx = 0;
  let vz = 0;
  let lastX = 0;
  let lastZ = 0;
  let yaw = 0;
  let first = true;
  let jump = 0;
  let actWeight = 0;
  let legWeight = 0;
  let neckYaw = 0;
  let neckPitch = 0;
  let shuffle = 0;
  let squeakWait = 0;
  let lastHeading = 0;
  let bank = 0;
  let land = 0;
  let prevJump = 0;
  let bodyScale = 1;
  let gatherCur = 0;
  let twistCur = 0;
  let bodyYawCur = 0;
  let bodyXCur = 0;
  let bodyZCur = 0;
  let headOverrideCur = 0;
  let tiptoeCur = 0;
  let prevBig = false;
  let exitCap = 0;
  const pose = {
    crouch: 0, lean: 0, armsUp: 0, stance: 0, dribble: 0, ready: 0, callForBall: 0,
  };
  // Pre-allocated poses & action metadata reused every frame (zero allocations).
  const base = createPose();
  const act = createPose();
  const targetPose = createPose();
  const curPose = createPose();
  const actMeta = createActionMeta();
  const approach = (cur: number, target: number, k: number) => cur + (target - cur) * k;

  const revealProceduralFallback = () => {
    skinnedReady = false;
    if (skinned) skinned.root.visible = false;
    body.visible = true;
    shadow.visible = true;
    reportModelStatus('failed');
  };

  const applySkinnedAppearance = (appearance: SkinnedAppearance) => {
    if (!skinned) return;
    const ok = skinned.setAppearance(appearance);
    if (!ok) {
      skinnedReady = false;
      skinned.root.visible = false;
      // In preview mode, if the painter font is still loading, stay hidden until
      // onPainterReady triggers a repaint instead of flashing the old doll.
      if (waitForSkinned && !painterReady()) {
        body.visible = false;
        shadow.visible = false;
      } else {
        body.visible = true;
        shadow.visible = true;
        if (waitForSkinned) reportModelStatus('failed');
      }
      return;
    }
    skinnedReady = true;
    shadow.visible = true;
    const showSkinned = !devFlags.__court3dOldRigs;
    if (showSkinned) {
      skinned.applyPose(j, jump, 1 / 60, true);
      skinned.root.visible = true;
      body.visible = false;
    } else {
      skinned.root.visible = false;
      body.visible = true;
    }
    reportModelStatus('ready');
  };

  const paintShirt = (repaintSkinned = false) => {
    if (disposed) return;
    if (repaintSkinned && skinned && lastAppearance) {
      if (!skinnedReady) {
        applySkinnedAppearance(lastAppearance);
      } else {
        skinned.repaintAtlas(lastAppearance);
      }
    }
    if (painterReady() && paintRichJersey(richTex, team.primary, team.secondary, shirt.number, shirt.name)) {
      if (jersey.map !== richTex) { jersey.map = richTex; jersey.needsUpdate = true; }
      return;
    }
    paintJersey(jerseyTex.image.data as Uint8Array, jerseyTex.image.width, jerseyTex.image.height,
      hexToRgb(team.primary), hexToRgb(team.secondary), shirt.number);
    jerseyTex.needsUpdate = true;
    if (!painterReady() && !waitingForFont) {
      waitingForFont = true;
      onPainterReady(() => { waitingForFont = false; paintShirt(true); });
    }
  };

  // Load the shared GLB body asynchronously; in-game keeps the procedural doll
  // until ready, while preview waits cleanly and falls back only on real failure.
  loadPlayerBodyTemplate().then((tpl) => {
    if (disposed) return;
    if (!tpl) {
      if (waitForSkinned) revealProceduralFallback();
      return;
    }
    const inst = createSkinnedBody(tpl, team, pbr, ACCESSORY_GEOS, castShadow || torso.castShadow);
    if (!inst) {
      if (waitForSkinned) revealProceduralFallback();
      return;
    }
    inst.root.visible = false;
    root.add(inst.root);
    skinned = inst;
    if (lastAppearance) applySkinnedAppearance(lastAppearance);
  });

  const setPlayer = (playerId: string, info: RigPlayer) => {
    const { number } = info;
    ring.visible = !!info.marked;
    const r = seeded(playerId);
    idleSeed = seeded(playerId + 'idle') * Math.PI * 2;
    const skinTone = info.skinTone ?? SKIN_TONES[Math.floor(r * SKIN_TONES.length)];
    skin.color.set(skinTone);

    // One path for both custom career visuals and legacy seeded players:
    // absent `info.look` falls back bit-for-bit to `lookFromSeed(playerId)`.
    const seedLook = lookFromSeed(playerId);
    const activeLook = info.look ? normalizeCareerLook(info.look, seedLook) : seedLook;
    const resolved = resolveLookForTeam(activeLook, team);

    const styleIdx = resolved.hairStyleIdx;
    const hMat = hairMatFor(resolved.hairHex, pbr);
    const chosenHair = HAIR_STYLES[Math.min(HAIR_STYLES.length - 1, styleIdx)];
    if (chosenHair) {
      hairMesh.geometry = chosenHair;
      hairMesh.material = hMat;
      hairMesh.visible = true;
    } else {
      hairMesh.visible = false;
    }

    const beardIdx = resolved.beardIdx;
    const chosenBeard = BEARD_STYLES[beardIdx];
    const beardColor = resolved.beardHex;
    const bMat = beardColor === resolved.hairHex ? hMat : hairMatFor(beardColor, pbr);
    if (chosenBeard) {
      beardMesh.geometry = chosenBeard;
      beardMesh.material = bMat;
      beardMesh.visible = true;
    } else {
      beardMesh.visible = false;
    }

    const headbandOn = resolved.headbandOn;
    const headbandMat = fabric(resolved.headbandHex, pbr);
    headband.visible = headbandOn;
    headband.material = headbandMat;

    const sleeveColor = fabric(resolved.sleeveHex, pbr);
    const sleeveUpOn = resolved.sleeveUpOn;
    const sleeveForeOn = resolved.sleeveForeOn;
    [0, 1].forEach((k) => {
      sleeveUp[k].visible = sleeveUpOn[k];
      sleeveFore[k].visible = sleeveForeOn[k];
      sleeveUp[k].material = sleeveColor;
      sleeveFore[k].material = sleeveColor;
    });

    const bandColor = fabric(resolved.wristHex, pbr);
    const wristOn = resolved.wristOn;
    wrist[0].visible = wristOn[0];
    wrist[1].visible = wristOn[1];
    wrist.forEach((m) => { m.material = bandColor; });

    const legColor = fabric(resolved.legHex, pbr);
    const legSleeveOn = resolved.legSleeveOn;
    const kneePadOn = resolved.kneePadOn;
    legSleeve[0].visible = legSleeveOn[0];
    legSleeve[1].visible = legSleeveOn[1];
    kneePad[0].visible = kneePadOn[0];
    kneePad[1].visible = kneePadOn[1];
    [...legSleeve, ...kneePad].forEach((m) => { m.material = legColor; });

    const sockHex = resolved.sockHex;
    const sockColor = fabric(sockHex, pbr);
    socks.forEach((m) => { m.material = sockColor; });

    const shoeColor = resolved.shoeHex;
    const soleColor = resolved.soleHex;
    const accentColor = resolved.accentHex;
    shoeUpperMat.color.set(shoeColor);
    const soleM = shoePartMat(soleColor, 'sole', pbr);
    const accentM = shoePartMat(accentColor, 'accent', pbr);
    shoeSoles.forEach((m) => { m.material = soleM; });
    shoeAccents.forEach((m) => { m.material = accentM; });

    const h = info.heightCm ? info.heightCm / BASE_HEIGHT_CM : 0.94 + seeded(playerId + 'h') * 0.12;
    bodyScale = Math.max(0.85, Math.min(1.16, h));
    root.scale.setScalar(bodyScale);
    const bmi = info.heightCm && info.weightKg ? info.weightKg / (info.heightCm / 100) ** 2 : BASE_BMI;
    const bulk = Math.max(0.86, Math.min(1.2, 1 + (bmi / BASE_BMI - 1) * 0.8));
    torso.scale.set(1.14 * bulk, 1, 0.74 * bulk);
    shorts.scale.set(bulk, 1, 0.78 * bulk);
    bulky.forEach((m) => m.scale.set(bulk, 1, bulk));

    lastAppearance = {
      number,
      name: info.name,
      skinTone,
      eyeColor: resolved.eyeHex,
      hairStyleIdx: styleIdx,
      hairMat: hMat,
      beardIdx,
      beardColor,
      beardMat: bMat,
      headbandOn,
      headbandMat,
      sleeveUpOn,
      sleeveForeOn,
      sleeveMat: sleeveColor,
      wristOn,
      wristMat: bandColor,
      legSleeveOn,
      kneePadOn,
      legMat: legColor,
      sockColor: sockHex,
      shoeColor,
      soleColor,
      accentColor,
      bulk,
    };

    shirt = { number, name: info.name };
    paintShirt(false);
    if (skinned) applySkinnedAppearance(lastAppearance);
  };

  const update = (p: PoseInput): boolean => {
    const dt = Math.max(1 / 240, Math.min(0.1, p.dt));
    const snapNow = first || !!p.snap;
    if (snapNow) {
      lastX = p.x; lastZ = p.z; vx = 0; vz = 0; speedSmooth = 0; yaw = p.rotY; first = false;
      prevBig = false; exitCap = 0;
    }
    vx = approach(vx, (p.x - lastX) / dt, 0.2);
    vz = approach(vz, (p.z - lastZ) / dt, 0.2);
    lastX = p.x;
    lastZ = p.z;
    const prevSpeed = speedSmooth;
    speedSmooth = Math.min(40, Math.hypot(vx, vz));
    const speed = speedSmooth;

    const action: PlayerAction = p.action ?? 'idle';
    const t = p.actionT ?? 0;
    const dribP = p.variant === 'push' ? pushDribblePhase(p.time) : dribblePhase(p.time);
    const reachFt = skinned ? skinned.overheadReachFt : PROCEDURAL_REACH_FT;
    evalActionPose(action, t, p.variant, bodyScale, reachFt, p.ball.y, p.rimDist, act, actMeta, p.hand, dribP, p.time);
    const big = actMeta.active;

    // --- facing ---------------------------------------------------------
    const heading = Math.atan2(vx, vz);
    const runFacing = !big && speed > 7 && (p.onOffense || speed > 16);
    const want = runFacing ? heading : p.rotY;
    const turn = wrapAngle(want - yaw);
    const turnRate = action === 'post' || action === 'shot' || action === 'layup' || action === 'dunk' || action === 'block'
      ? 13.5
      : TURN_RATE;
    yaw += Math.max(-turnRate * dt, Math.min(turnRate * dt, turn * Math.min(1, dt * 12)));
    yaw = wrapAngle(yaw);

    const fwd = speed > 0.5 ? (vx * Math.sin(yaw) + vz * Math.cos(yaw)) / speed : 1;
    const lat = speed > 0.5 ? Math.abs(vx * Math.cos(yaw) - vz * Math.sin(yaw)) / speed : 0;
    const backpedal = fwd < -0.3;

    const run = Math.min(1, speed / 18);
    // Above 18 ft/s (fast-break sprint): elongate stride and arm drive without affecting half-court runs.
    const sprint = clamp01((speed - 18) / 14);
    phase += dt * speed * (0.74 + shuffle * 0.7) * (backpedal ? -1 : 1);

    // Sneaker squeak on sharp cuts or hard braking
    squeakWait = Math.max(0, squeakWait - dt);
    let squeak = false;
    if (!p.snap && squeakWait === 0) {
      const turnRate = Math.abs(wrapAngle(heading - lastHeading)) / dt;
      const braking = (prevSpeed - speed) / dt;
      if ((speed > 9 && turnRate > 3.2) || (prevSpeed > 11 && braking > 30)) {
        squeakWait = SQUEAK_GAP;
        squeak = Math.random() < 0.6;
      }
    }
    const turnRateSigned = wrapAngle(heading - lastHeading) / dt;
    const wantBank = speed > 6 && !big ? Math.max(-0.28, Math.min(0.28, -turnRateSigned * speed * 0.006)) : 0;
    bank = approach(bank, wantBank, 0.12);
    lastHeading = heading;

    const dxb = p.ball.x - p.x;
    const dzb = p.ball.z - p.z;
    const nearBall = Math.hypot(dxb, dzb);
    const rising = p.action === undefined && p.ball.inFlight && p.ball.y > 7 && p.ball.y < 13 && nearBall < 5;

    const relaxed = !!p.previewRelaxed;
    const defending = !relaxed && !p.onOffense && run < 0.58 && !big;
    const offBallReady = !relaxed && p.onOffense && !p.hasBall && !big && run < 0.48;
    // Open perimeter players occasionally lift their hands into a catch-target window.
    const wantCall = offBallReady && nearBall > 9 && nearBall < 34 && Math.sin(p.time * 1.15 + idleSeed) > 0.35;

    pose.stance = approach(pose.stance, defending ? 1 : 0, 0.10);
    pose.ready = approach(pose.ready, offBallReady ? clamp01(1 - run * 1.7) : 0, 0.10);
    pose.callForBall = approach(pose.callForBall, wantCall ? 1 : 0, 0.08);
    shuffle = approach(shuffle, defending && speed > 2 && lat > 0.55 ? 1 : 0, 0.15);
    pose.armsUp = approach(pose.armsUp, !relaxed && rising ? 1 : 0, 0.25);
    pose.dribble = approach(pose.dribble, !relaxed && (action === 'dribble' || (p.action === undefined && p.hasBall && !rising)) ? 1 : 0, 0.22);
    pose.lean = approach(
      pose.lean,
      relaxed
        ? 0
        : run * (backpedal ? -0.1 : 0.24 + sprint * 0.08) * (1 - shuffle) + pose.stance * 0.22 + pose.ready * 0.12 + pose.dribble * 0.14,
      0.12,
    );

    // --- base pose: running, defensive stance, off-ball ready, dribble ---
    const stride = run * (1 - shuffle);
    const swing = Math.sin(phase) * stride;
    const strideAmp = 0.86 + sprint * 0.22;
    const armSwingAmp = 0.78 + sprint * 0.24;
    const bob = Math.abs(Math.cos(phase)) * run * (0.22 + sprint * 0.05);
    const dribbleBeat = Math.cos(2 * Math.PI * dribP);
    const leftDrib = p.hand === 'left';
    const dribbleDip = pose.dribble * (0.18 + (1 - dribbleBeat) * 0.05);
    const breathe = Math.sin(p.time * (relaxed ? 1.8 : 2.4) + idleSeed);
    const crouch = relaxed ? 0 : pose.stance * 0.58 + pose.ready * (0.20 + breathe * 0.025) + dribbleDip;
    const kneeFold = (s: number) => Math.max(0, s) * (1.32 + sprint * 0.18) * stride + 0.14;
    const armUp = pose.armsUp * -2.9;
    const spread = shuffle * (0.16 + 0.22 * (0.5 + 0.5 * Math.sin(phase)));
    const chop = relaxed
      ? breathe * 0.014
      : (pose.stance * (1 - run) * Math.sin(p.time * 11 + phase) * 0.045)
        + (pose.ready * Math.sin(p.time * 2.4 + idleSeed) * 0.025);

    if (relaxed) {
      // Relaxed studio stance: upright, shoulders low, arms hanging naturally at sides, soft breathing.
      base.lean = 0.015 + breathe * 0.008;
      base.hipLx = -0.025;
      base.hipRx = -0.025;
      base.kneeL = 0.06;
      base.kneeR = 0.06;
      base.hipLz = -0.055;
      base.hipRz = 0.055;
      base.shLx = 0.04 + breathe * 0.015;
      base.shRx = 0.04 + breathe * 0.015;
      base.shLy = 0;
      base.shRy = 0;
      base.shLz = -0.14 - breathe * 0.012;
      base.shRz = 0.14 + breathe * 0.012;
      base.elL = -0.15 - breathe * 0.015;
      base.elR = -0.15 - breathe * 0.015;
      base.wrL = 0;
      base.wrR = 0;
      base.headPitch = 0;
    } else {
      // Defenders reach one hand high (ball-side) and one hand low (dribble/pass disruptor)
      const ballSide = Math.sin(wrapAngle(Math.atan2(dxb, dzb) - yaw));
      const highLeft = ballSide >= 0 ? 1 : 0;
      const highRight = 1 - highLeft;

      base.lean = pose.lean;
      // Athletic knee bend & wide stance for defenders AND off-ball offensive players
      base.hipLx = -swing * strideAmp - pose.stance * 0.58 - pose.ready * 0.24 - pose.dribble * 0.22 - pose.lean * 0.55;
      base.hipRx = swing * strideAmp - pose.stance * 0.58 - pose.ready * 0.24 - pose.dribble * 0.22 - pose.lean * 0.55;
      base.kneeL = kneeFold(Math.sin(phase + Math.PI / 2)) + pose.stance * 0.98 + pose.ready * 0.36 + pose.dribble * 0.32;
      base.kneeR = kneeFold(-Math.sin(phase + Math.PI / 2)) + pose.stance * 0.98 + pose.ready * 0.36 + pose.dribble * 0.32;
      base.hipLz = -pose.stance * 0.24 - pose.ready * 0.11 - pose.dribble * 0.10 - spread;
      base.hipRz = pose.stance * 0.24 + pose.ready * 0.11 + pose.dribble * 0.10 + spread;

      // Arms (canonical pose space: R = anatomical right, L = anatomical left):
      // - Running: athletic 90-deg counter-swing
      // - Off-ball ready: hands poised around waist/chest ready to catch (or lifted calling for pass!)
      // - Dribble: active hand tucked beside hip (<= 1.3 ft forward, 1.1..1.6 ft side);
      //   free arm bent ~90 deg across chest (< 1.3 ft forward, elbow close to torso)
      // - Defense: active asymmetric hands (high contest + low dig)
      const freeArm = (1 - pose.armsUp) * (1 - pose.dribble);
      const readyLift = pose.ready * (0.48 + pose.callForBall * 0.42 + breathe * 0.04);
      const defArmL = pose.stance * (0.62 + highLeft * 0.65);
      const defArmR = pose.stance * (0.62 + highRight * 0.65);
      const dribArmSh = 0.26 - dribbleBeat * 0.08;
      const shieldArmSh = 0.28;
      const dribPushEl = 1.14 + dribbleBeat * 0.24;
      const dribPushWr = 0.14 - dribbleBeat * 0.24;

      base.shLx = swing * armSwingAmp * freeArm + armUp - defArmL - readyLift
        + pose.dribble * (leftDrib ? dribArmSh : shieldArmSh);
      base.shRx = -swing * armSwingAmp * freeArm + armUp - defArmR - readyLift
        + pose.dribble * (leftDrib ? shieldArmSh : dribArmSh);
      base.shLy = leftDrib ? 0 : pose.dribble * 0.58;
      base.shRy = leftDrib ? -pose.dribble * 0.58 : 0;
      base.shLz = -0.14 * (1 - pose.dribble) - pose.stance * (0.46 + highLeft * 0.14) * (1 - pose.armsUp)
        - pose.ready * (0.16 + pose.callForBall * 0.08) - pose.dribble * (leftDrib ? 0.34 : 0.20);
      base.shRz = 0.14 * (1 - pose.dribble) + pose.stance * (0.46 + highRight * 0.14) * (1 - pose.armsUp)
        + pose.ready * (0.16 + pose.callForBall * 0.08) + pose.dribble * (leftDrib ? 0.20 : 0.34);
      base.elL = (-0.42 - run * 0.95) * (1 - pose.dribble) - pose.stance * (0.38 + (1 - highLeft) * 0.35)
        - pose.ready * (0.98 - pose.callForBall * 0.22) + pose.armsUp * 0.25
        - pose.dribble * (leftDrib ? dribPushEl : 1.74);
      base.elR = (-0.42 - run * 0.95) * (1 - pose.dribble) - pose.stance * (0.38 + (1 - highRight) * 0.35)
        - pose.ready * (0.98 - pose.callForBall * 0.22) + pose.armsUp * 0.25
        - pose.dribble * (leftDrib ? 1.74 : dribPushEl);
      base.wrL = (leftDrib ? pose.dribble * dribPushWr : 0) - pose.ready * pose.callForBall * 0.35;
      base.wrR = (leftDrib ? 0 : pose.dribble * dribPushWr) - pose.ready * pose.callForBall * 0.35;
      base.headPitch = 0;
    }

    // Smoothly blend base <-> action and smooth the final joint pose so direct
    // action switches (e.g. shot->celebrate, contest->idle, post_d->contest, box_out->rebound)
    // never pop. Rate caps keep wrist travel <= 0.8 ft/frame at 1x speed without slowing normal running.
    if (prevBig && !big) exitCap = 0.42;
    else exitCap = Math.max(0, exitCap - dt);
    prevBig = big;

    const isStuffed = action === 'dejected' && p.variant === 'stuffed';
    const isReaction = action === 'celebrate' || (action === 'dejected' && !isStuffed);
    const isExiting = !big && exitCap > 0;
    const isCappedAction = action === 'dribble' || action === 'post' || action === 'post_d'
      || action === 'pass' || action === 'closeout' || action === 'on_ball'
      || action === 'help' || action === 'box_out'
      || action === 'contest' || action === 'rebound'
      || (action === 'catch' && p.variant !== undefined);
    const actAlpha = snapNow ? 1 : 1 - Math.exp(-(big ? (isReaction ? 12 : 22) : 10) * dt);
    actWeight += ((big ? 1 : 0) - actWeight) * actAlpha;
    legWeight += ((big ? actMeta.legBlend : 0) - legWeight) * actAlpha;
    for (let i = 0; i < POSE_KEYS.length; i++) {
      const k = POSE_KEYS[i];
      const w = (k === 'hipLx' || k === 'hipRx' || k === 'hipLz' || k === 'hipRz' || k === 'kneeL' || k === 'kneeR')
        ? legWeight
        : actWeight;
      targetPose[k] = base[k] + (act[k] - base[k]) * w;
    }

    const poseAlpha = snapNow ? 1 : 1 - Math.exp(-(isReaction ? 9 : 22) * dt);
    const capped = !snapNow && (isReaction || isStuffed || isExiting || isCappedAction);
    const maxArmStep = isStuffed ? 15.0 * dt : isReaction ? 8.5 * dt : isExiting ? 8.0 * dt : 9.0 * dt;
    const maxElbowStep = isStuffed ? 16.0 * dt : isReaction ? 10.0 * dt : isExiting ? 9.5 * dt : 11.0 * dt;
    const maxLeanStep = isStuffed ? 9.0 * dt : isReaction ? 4.5 * dt : isExiting ? 5.0 * dt : 6.0 * dt;
    for (let i = 0; i < POSE_KEYS.length; i++) {
      const k = POSE_KEYS[i];
      let step = (targetPose[k] - curPose[k]) * poseAlpha;
      if (capped) {
        const cap = (k === 'shLx' || k === 'shRx' || k === 'shLy' || k === 'shRy' || k === 'shLz' || k === 'shRz')
          ? maxArmStep
          : (k === 'elL' || k === 'elR')
            ? maxElbowStep
            : k === 'lean'
              ? maxLeanStep
              : Infinity;
        if (step > cap) step = cap;
        else if (step < -cap) step = -cap;
      }
      curPose[k] += step;
    }

    const targetJump = big ? actMeta.leap : rising && nearBall < 3.5 ? 1.6 : 0;
    const jumpAlpha = snapNow ? 1 : 1 - Math.exp(-(big ? 28 : 12) * dt);
    jump += (targetJump - jump) * jumpAlpha;
    const metaAlpha = snapNow ? 1 : 1 - Math.exp(-(isReaction ? 10 : 22) * dt);
    gatherCur += ((big ? actMeta.gather : 0) - gatherCur) * metaAlpha;
    twistCur += ((big ? actMeta.spineTwist : 0) - twistCur) * metaAlpha;
    bodyYawCur += ((big ? actMeta.bodyYaw : 0) - bodyYawCur) * metaAlpha;
    bodyXCur += ((big ? actMeta.bodyX : 0) - bodyXCur) * metaAlpha;
    bodyZCur += ((big ? actMeta.bodyZ : 0) - bodyZCur) * metaAlpha;
    headOverrideCur += ((big ? actMeta.headOverride : 0) - headOverrideCur) * metaAlpha;
    tiptoeCur += ((big ? actMeta.tiptoe : 0) - tiptoeCur) * metaAlpha;

    if (prevJump > 0.45 && jump < 0.08 && !big) land = 1;
    prevJump = jump;
    land = Math.max(0, land - dt * 3.5);
    const absorb = Math.sin(Math.PI * Math.min(1, land * 1.2)) * land;

    // Single canonical-to-rig X mirror: in right-handed Y-up space facing +Z,
    // anatomical right = forward x up = -X (driver L / GLB _R), left = +X (driver R / GLB _L).
    const facingYaw = wrapAngle(yaw - bodyYawCur);
    root.position.set(p.x, 0, p.z);
    root.rotation.y = facingYaw;

    j.body.position.set(-bodyXCur, bob * (1 - legWeight) - crouch * 0.58 * (1 - actWeight) - gatherCur * 0.5 + jump + chop * (1 - legWeight) - absorb * 0.35, bodyZCur);
    j.body.rotation.z = bank;

    // Expressive spine counter-rotation: running stride, dribble rhythm, finish twist.
    const idle = (1 - run) * (1 - pose.stance) * (big ? 0 : 1);
    const dribbleTwist = pose.dribble * (leftDrib ? 1 : -1) * (0.14 - dribbleBeat * 0.09);
    const idleSway = relaxed ? 0.022 : 0.07;
    j.spine.rotation.y = swing * 0.22 * (1 - actWeight)
      + dribbleTwist * (1 - actWeight)
      + Math.sin(p.time * 1.3 + idleSeed) * idleSway * idle
      - twistCur;
    j.hips.position.x = Math.sin(p.time * 1.1 + idleSeed) * (relaxed ? 0.025 : 0.07) * idle;
    j.hips.rotation.x = curPose.lean;
    j.hipL.rotation.x = curPose.hipRx;
    j.hipR.rotation.x = curPose.hipLx;
    j.hipL.rotation.z = -curPose.hipRz;
    j.hipR.rotation.z = -curPose.hipLz;
    j.kneeL.rotation.x = curPose.kneeR + (big ? 0 : jump * 0.2) + absorb * 0.6;
    j.kneeR.rotation.x = curPose.kneeL + (big ? 0 : jump * 0.2) + absorb * 0.6;
    j.shoulderL.rotation.set(curPose.shRx, -curPose.shRy, -curPose.shRz);
    j.shoulderR.rotation.set(curPose.shLx, -curPose.shLy, -curPose.shLz);
    j.elbowL.rotation.x = curPose.elR;
    j.elbowR.rotation.x = curPose.elL;
    j.wristL.rotation.x = curPose.wrR;
    j.wristR.rotation.x = curPose.wrL;

    // Head tracks the ball unless the active pose overrides pitch/focus (e.g. dejected, FT, point).
    const look = wrapAngle(Math.atan2(dxb, dzb) - facingYaw);
    const wantNeck = Math.max(-NECK_LIMIT, Math.min(NECK_LIMIT, look)) * (1 - headOverrideCur);
    const neckAlpha = snapNow ? 1 : 1 - Math.exp(-12 * dt);
    neckYaw += (wantNeck - neckYaw) * neckAlpha;
    const ballElev = Math.atan2(Math.max(0, p.ball.y - 6.0), Math.max(4, nearBall));
    const ballPitch = -Math.min(0.42, ballElev * 0.65);
    const wantPitch = ballPitch * (1 - headOverrideCur) + curPose.headPitch * headOverrideCur;
    neckPitch += (wantPitch - neckPitch) * neckAlpha;
    j.neck.rotation.y = neckYaw;
    j.neck.rotation.x = neckPitch;

    const s = Math.max(0.8, 2.45 - jump * 0.35);
    shadow.scale.set(s, s, 1);
    shadow.position.set(-bodyXCur, 0.04 - root.position.y, bodyZCur);

    if (skinned && skinnedReady) {
      const showSkinned = !devFlags.__court3dOldRigs;
      const toggledOn = showSkinned && !skinned.root.visible;
      if (skinned.root.visible !== showSkinned) {
        skinned.root.visible = showSkinned;
        body.visible = !showSkinned;
      }
      if (showSkinned) {
        skinned.applyPose(j, jump, dt, snapNow || toggledOn, tiptoeCur);
      }
    }

    return squeak;
  };

  const hands = (right: THREE.Vector3, left: THREE.Vector3) => {
    root.updateMatrixWorld(true);
    if (skinned && skinned.root.visible) {
      // SkinnedBody outputs +X (hand_L) first and -X (hand_R) second; anatomical right is -X (hand_R).
      skinned.hands(left, right);
      return;
    }
    // Procedural fallback: elbowL sits at -X (anatomical right), elbowR sits at +X (anatomical left).
    right.copy(elbowL.localToWorld(hand.set(...HAND_AT)));
    left.copy(elbowR.localToWorld(hand.set(...HAND_AT)));
  };

  const dispose = () => {
    disposed = true;
    if (skinned) {
      root.remove(skinned.root);
      skinned.dispose();
      skinned = null;
    }
    [jerseyTex, richTex].forEach((t) => t.dispose());
    [jersey, shortsMat, shortsLegMat, shoeUpperMat, skin].forEach((m) => m.dispose());
    ring.geometry.dispose();
    (ring.material as THREE.Material).dispose();
  };

  return { root, setPlayer, update, hands, yaw: () => wrapAngle(yaw - bodyYawCur), dispose };
};
