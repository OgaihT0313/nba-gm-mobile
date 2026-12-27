import * as THREE from 'three';

export const CROWD_SECTORS = 8;
/** Upper bowl merges adjacent sectors in pairs to cut 8 seated / 12 cheering draw calls. */
export const CROWD_UPPER_SECTORS = 4;
/** Approximate bowl hz/hx aspect so the 8 angular sectors span similar arc lengths. */
const BOWL_ASPECT = 0.74;
/** Extra bounding-sphere radius (ft) to cover fans standing, hopping, and raising arms. */
export const CROWD_LIFT_PAD_FT = 3;
/** Lower-bowl LOD hysteresis distances (ft) from camera to sector bounding-sphere surface. */
export const CROWD_LOD_NEAR_IN_FT = 25;
export const CROWD_LOD_NEAR_OUT_FT = 40;

/** Angular sector 0..7 around the court, centered on the 4 axes and 4 diagonals. */
export const crowdSectorOf = (x: number, z: number): number => {
  const a = Math.atan2(z / BOWL_ASPECT, x) + Math.PI + Math.PI / CROWD_SECTORS;
  return Math.floor((a / (Math.PI * 2)) * CROWD_SECTORS) % CROWD_SECTORS;
};

/** Merge indexed BufferGeometries carrying the same attribute list (disposes inputs). */
function mergeIndexed(parts: THREE.BufferGeometry[], names: string[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  for (const name of names) {
    const size = parts[0].getAttribute(name).itemSize;
    const total = parts.reduce((n, g) => n + g.getAttribute(name).count, 0);
    const out = new Float32Array(total * size);
    let o = 0;
    for (const g of parts) {
      const a = g.getAttribute(name).array as Float32Array;
      out.set(a, o);
      o += a.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  const indices: number[] = [];
  let base = 0;
  for (const g of parts) {
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + base);
    }
    base += g.getAttribute('position').count;
    g.dispose();
  }
  merged.setIndex(indices);
  return merged;
}

/** Axis-aligned box omitting only the -Y underside (10 tris). */
function boxWithoutBottom(w: number, h: number, d: number): THREE.BufferGeometry {
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  const positions = new Float32Array([
    // +X
    x, -y, z, x, -y, -z, x, y, -z, x, y, z,
    // -X
    -x, -y, -z, -x, -y, z, -x, y, z, -x, y, -z,
    // +Y
    -x, y, z, x, y, z, x, y, -z, -x, y, -z,
    // +Z
    -x, -y, z, x, -y, z, x, y, z, -x, y, z,
    // -Z
    x, -y, -z, -x, -y, -z, -x, y, -z, x, y, -z,
  ]);
  const normals = new Float32Array([
    1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
    -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
  ]);
  const indices: number[] = [];
  for (let f = 0; f < 5; f++) {
    const b = f * 4;
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Concrete riser + seatback without undersides (20 tris). Keeps backs for lens-clear cutouts
 *  (both lower and upper bowls are entered/passed behind by tv, iso, behind_basket, and low drag)
 *  and keeps step sides for upper spacing/curves. */
export function buildRiserGeo(seatPitch: number, rowRise: number, rowDepth: number): THREE.BufferGeometry {
  const geo = mergeIndexed([
    boxWithoutBottom(seatPitch + 0.14, rowRise, rowDepth),
    boxWithoutBottom(seatPitch * 0.78, 1.35, 0.24).translate(0, rowRise * 0.5 + 0.65, -0.58),
  ], ['position', 'normal']);
  geo.computeBoundingSphere();
  return geo;
}

/** Tapered torso cylinder with top shoulder cap and no bottom cap (3*segs - 2 tris). */
function buildTorsoGeo(rTop: number, rBot: number, height: number, segs: number): THREE.BufferGeometry {
  const halfH = height / 2;
  const slope = (rBot - rTop) / height;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // Side wall: top ring (0..segs-1), bottom ring (segs..2*segs-1).
  for (let ring = 0; ring < 2; ring++) {
    const r = ring === 0 ? rTop : rBot;
    const y = ring === 0 ? halfH : -halfH;
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      const sx = Math.sin(a);
      const cz = Math.cos(a);
      const invLen = 1 / Math.hypot(sx, slope, cz);
      positions.push(r * sx, y, r * cz);
      normals.push(sx * invLen, slope * invLen, cz * invLen);
    }
  }
  for (let k = 0; k < segs; k++) {
    const next = (k + 1) % segs;
    const a = k;
    const b = segs + k;
    const c = segs + next;
    const d = next;
    indices.push(a, b, d, b, c, d);
  }

  // Flat top cap fan (no center vertex needed since normal is uniform +Y).
  const capBase = segs * 2;
  for (let k = 0; k < segs; k++) {
    const a = (k / segs) * Math.PI * 2;
    positions.push(rTop * Math.sin(a), halfH, rTop * Math.cos(a));
    normals.push(0, 1, 0);
  }
  for (let k = 1; k < segs - 1; k++) {
    indices.push(capBase, capBase + k, capBase + k + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  geo.setIndex(indices);
  return geo;
}

const OCTA_VERTS: readonly number[] = [
  1, 0, 0, -1, 0, 0,
  0, 1, 0, 0, -1, 0,
  0, 0, 1, 0, 0, -1,
];
const OCTA_FACES: readonly [number, number, number][] = [
  [2, 4, 0], [2, 0, 5], [2, 5, 1], [2, 1, 4],
  [3, 0, 4], [3, 5, 0], [3, 1, 5], [3, 4, 1],
];

/** Indexed octahedron with smooth spherical normals (8 tris, 6 verts) for distant upper-bowl heads. */
function buildOctaHeadGeo(radius: number): THREE.BufferGeometry {
  const normals = new Float32Array(OCTA_VERTS);
  const positions = new Float32Array(OCTA_VERTS.length);
  for (let i = 0; i < OCTA_VERTS.length; i++) positions[i] = OCTA_VERTS[i] * radius;
  const indices: number[] = [];
  for (const [a, b, c] of OCTA_FACES) indices.push(a, b, c);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** 1-subdivided octahedron with smooth spherical normals (32 tris, 8-gon silhouette on every axis). */
function buildGeodesicHeadGeo(radius: number): THREE.BufferGeometry {
  const unitVerts = OCTA_VERTS.slice();
  const midCache = new Map<number, number>();
  const midpoint = (a: number, b: number): number => {
    const key = a < b ? (a << 4) | b : (b << 4) | a;
    const cached = midCache.get(key);
    if (cached !== undefined) return cached;
    const mx = unitVerts[a * 3] + unitVerts[b * 3];
    const my = unitVerts[a * 3 + 1] + unitVerts[b * 3 + 1];
    const mz = unitVerts[a * 3 + 2] + unitVerts[b * 3 + 2];
    const inv = 1 / Math.hypot(mx, my, mz);
    const idx = unitVerts.length / 3;
    unitVerts.push(mx * inv, my * inv, mz * inv);
    midCache.set(key, idx);
    return idx;
  };

  const indices: number[] = [];
  for (const [a, b, c] of OCTA_FACES) {
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    indices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }

  const normals = new Float32Array(unitVerts);
  const positions = new Float32Array(unitVerts.length);
  for (let i = 0; i < unitVerts.length; i++) positions[i] = unitVerts[i] * radius;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Single-mesh fan (torso + head) with per-vertex aSkinMask (0 = shirt, 1 = skin).
 *  - high (lower near):  48 tris (16 torso + 32 geodesic head)
 *  - mid  (lower far):   26 tris (10 torso + 16 sphere head)
 *  - low  (upper bowl):  18 tris (10 torso + 8 smooth octahedron head) */
export function buildFanGeo(detail: 'high' | 'mid' | 'low'): THREE.BufferGeometry {
  const torso = buildTorsoGeo(0.46, 0.36, 1.72, detail === 'high' ? 6 : 4);
  const head = (
    detail === 'high'
      ? buildGeodesicHeadGeo(0.35)
      : detail === 'mid'
        ? new THREE.SphereGeometry(0.35, 4, 3)
        : buildOctaHeadGeo(0.35)
  ).translate(0, 1.30, 0);

  torso.setAttribute('aSkinMask', new THREE.BufferAttribute(new Float32Array(torso.getAttribute('position').count), 1));
  head.setAttribute('aSkinMask', new THREE.BufferAttribute(new Float32Array(head.getAttribute('position').count).fill(1), 1));

  const geo = mergeIndexed([torso, head], ['position', 'normal', 'aSkinMask']);
  geo.computeBoundingSphere();
  return geo;
}

/** Open-ended 3-sided cheering arms (12 tris total). */
export function buildArmGeo(): THREE.BufferGeometry {
  const geo = mergeIndexed([
    new THREE.CylinderGeometry(0.08, 0.11, 1.15, 3, 1, true).rotateZ(0.24).translate(-0.46, 0.58, 0.05),
    new THREE.CylinderGeometry(0.08, 0.11, 1.15, 3, 1, true).rotateZ(-0.24).translate(0.46, 0.58, 0.05),
  ], ['position', 'normal']);
  geo.computeBoundingSphere();
  return geo;
}

/** Lightweight BufferGeometry sharing base vertex buffers while holding per-sector instanced attributes. */
export function withInstancedAttributes(
  base: THREE.BufferGeometry,
  attrs: Record<string, THREE.InstancedBufferAttribute>,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(base.getIndex());
  for (const name of Object.keys(base.attributes)) {
    geo.setAttribute(name, base.getAttribute(name));
  }
  for (const [name, attr] of Object.entries(attrs)) {
    geo.setAttribute(name, attr);
  }
  if (base.boundingSphere) geo.boundingSphere = base.boundingSphere.clone();
  if (base.boundingBox) geo.boundingBox = base.boundingBox.clone();
  return geo;
}

/** Finalize an instanced crowd sector mesh for frustum culling with optional vertical lift padding. */
export function finalizeCrowdMesh(
  mesh: THREE.InstancedMesh,
  name: 'crowd-seats' | 'crowd-fans' | 'crowd-arms',
  liftPadFt: number,
  visible = true,
): THREE.InstancedMesh {
  mesh.name = name;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  if (liftPadFt > 0 && mesh.boundingSphere) mesh.boundingSphere.radius += liftPadFt;
  mesh.frustumCulled = true;
  mesh.visible = visible;
  return mesh;
}
