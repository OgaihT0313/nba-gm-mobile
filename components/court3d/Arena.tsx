import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber/native';
import * as THREE from 'three';

import type { CourtState } from '../../services/watchDirector';
import { getCachedCourtsideModel, loadCourtsideModel, type CourtsideModelGeometries } from './courtsideModel';
import {
  buildArmGeo,
  buildFanGeo,
  buildRiserGeo,
  CROWD_LIFT_PAD_FT,
  CROWD_LOD_NEAR_IN_FT,
  CROWD_LOD_NEAR_OUT_FT,
  CROWD_SECTORS,
  CROWD_UPPER_SECTORS,
  crowdSectorOf,
  finalizeCrowdMesh,
  withInstancedAttributes,
} from './crowd';
import { useDisposeOnChange } from './dispose';
import Hoop3D, { RIM_X } from './Hoop3D';
import { QUALITY_PROFILES, type QualityProfile } from './quality';
import { buildBannerTexture, createJumboTexture, paintJumbo, JUMBO_W, JUMBO_H, type JumboFace } from './richTextures';
import { onPainterReady } from './painter';
import { buildLedTexture, LIGHT_POOLS, buildScoreboardTexture, paintScoreboard, buildShotClockTexture, paintShotClock } from './textures';

export { RIM_X };

const HALF_L = 47;
const HALF_W = 25;

interface ArenaProps {
  primary: string;
  secondary: string;
}

export interface ScoreboardData {
  home: number;
  away: number;
  quarter: number;
  clock: number;
  shotClock?: number;
  homeLabel?: string;
  awayLabel?: string;
}

const periodLabel = (q: number) => (q <= 4 ? `Q${q}` : q === 5 ? 'OT' : `OT${q - 4}`);
const clockLabel = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Merge BufferGeometries carrying identical attributes into one draw call. */
const mergeParts = (parts: THREE.BufferGeometry[], names: string[]): THREE.BufferGeometry => {
  const merged = new THREE.BufferGeometry();
  names.forEach((name) => {
    const size = parts[0].getAttribute(name).itemSize;
    const total = parts.reduce((n, g) => n + g.getAttribute(name).count, 0);
    const out = new Float32Array(total * size);
    let o = 0;
    parts.forEach((g) => {
      const a = g.getAttribute(name).array as Float32Array;
      out.set(a, o);
      o += a.length;
    });
    merged.setAttribute(name, new THREE.BufferAttribute(out, size));
  });
  const indices: number[] = [];
  let base = 0;
  parts.forEach((g) => {
    const idx = g.index!;
    for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + base);
    base += g.getAttribute('position').count;
    g.dispose();
  });
  merged.setIndex(indices);
  return merged;
};

/* ------------------------------------------------------------------ */
/* Geometry helpers for stadium rings & radial aisles.                 */
/* ------------------------------------------------------------------ */
const LOWER_ROWS = 14;
const ROW_DEPTH = 2.75;
const ROW_RISE = 1.72;
const SEAT_PITCH = 2.1;
const BOWL_INSET_L = HALF_L + 15.5; // first lower row behind baselines
const BOWL_INSET_W = HALF_W + 13.0; // first lower row behind sidelines
const CORNER_R = 11;

const UPPER_ROWS = 8;
const UPPER_START_Y = LOWER_ROWS * ROW_RISE + 8.5; // mezzanine + suite height gap
const UPPER_START_OFFSET = LOWER_ROWS * ROW_DEPTH + 1.5;

interface RingPt {
  x: number;
  z: number;
  nx: number;
  nz: number;
  /** Fraction [0,1) around the entire stadium perimeter (for radial aisles). */
  perimT: number;
  /** Which segment: 0=+x, 1=c0, 2=+z, 3=c1, 4=-x, 5=c2, 6=-z, 7=c3. */
  seg: number;
}

/** Points spaced `pitch` apart around a rounded stadium rectangle, with inward normal. */
const ringPoints = (hx: number, hz: number, r: number, pitch: number): RingPt[] => {
  const out: RingPt[] = [];
  const straightX = hx - r;
  const straightZ = hz - r;
  const segs: ((t: number) => { x: number; z: number; nx: number; nz: number })[] = [];
  const lens: number[] = [];
  const corners: [number, number, number][] = [[1, 1, 0], [-1, 1, Math.PI / 2], [-1, -1, Math.PI], [1, -1, Math.PI * 1.5]];
  const straights: [number, number, number, number, number, number][] = [
    [hx, -straightZ, hx, straightZ, -1, 0],
    [straightX, hz, -straightX, hz, 0, -1],
    [-hx, straightZ, -hx, -straightZ, 1, 0],
    [-straightX, -hz, straightX, -hz, 0, 1],
  ];
  for (let i = 0; i < 4; i++) {
    const [x0, z0, x1, z1, nx, nz] = straights[i];
    segs.push((t) => ({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, nx, nz }));
    lens.push(Math.hypot(x1 - x0, z1 - z0));
    const [cx, cz, a0] = corners[i];
    segs.push((t) => {
      const a = a0 + (Math.PI / 2) * t;
      return { x: cx * straightX + Math.cos(a) * r, z: cz * straightZ + Math.sin(a) * r, nx: -Math.cos(a), nz: -Math.sin(a) };
    });
    lens.push((Math.PI / 2) * r);
  }
  const totalLen = lens.reduce((a, b) => a + b, 0);
  let acc = 0;
  segs.forEach((seg, si) => {
    const n = Math.max(1, Math.floor(lens[si] / pitch));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const p = seg(t);
      out.push({ ...p, perimT: (acc + t * lens[si]) / totalLen, seg: si });
    }
    acc += lens[si];
  });
  return out;
};

/** Continuous ribbon band following a rounded stadium perimeter (for mezzanine fascia, LED rings, walls, glass railings). */
function buildPerimeterBandGeo(
  hx: number,
  hz: number,
  r: number,
  yBot: number,
  yTop: number,
  inward = true,
  uvRepeatX = 16,
): THREE.BufferGeometry {
  const pts = ringPoints(hx, hz, r, 3.2);
  const n = pts.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const p = pts[i % n];
    const u = (i / n) * uvRepeatX;
    const sign = inward ? 1 : -1;
    // Bottom vertex
    const b = i * 2;
    positions[b * 3] = p.x;
    positions[b * 3 + 1] = yBot;
    positions[b * 3 + 2] = p.z;
    normals[b * 3] = p.nx * sign;
    normals[b * 3 + 1] = 0;
    normals[b * 3 + 2] = p.nz * sign;
    uvs[b * 2] = u;
    uvs[b * 2 + 1] = 0;
    // Top vertex
    const t = b + 1;
    positions[t * 3] = p.x;
    positions[t * 3 + 1] = yTop;
    positions[t * 3 + 2] = p.z;
    normals[t * 3] = p.nx * sign;
    normals[t * 3 + 1] = 0;
    normals[t * 3 + 2] = p.nz * sign;
    uvs[t * 2] = u;
    uvs[t * 2 + 1] = 1;

    if (i < n) {
      const b0 = i * 2;
      const t0 = b0 + 1;
      const b1 = (i + 1) * 2;
      const t1 = b1 + 1;
      if (inward) {
        indices.push(b0, b1, t0, t0, b1, t1);
      } else {
        indices.push(b0, t0, b1, t0, t1, b1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Check if a seat lies on one of the 8 illuminated radial aisle stairways. */
const isAisleSlot = (x: number, z: number, seg: number): boolean => {
  // Sidelines (+z / -z): 3 aisles at x = -28, 0, +28
  if (seg === 2 || seg === 6) {
    return Math.abs(x) < 2.2 || Math.abs(Math.abs(x) - 30) < 2.2;
  }
  // Baselines (+x / -x): 2 aisles at z = -12, +12
  if (seg === 0 || seg === 4) {
    return Math.abs(Math.abs(z) - 13) < 2.2;
  }
  return false;
};

/* ------------------------------------------------------------------ */
/* Crowd hype shader (fans stand, bounce, and raise arms on cheers).   */
/* ------------------------------------------------------------------ */
export interface CrowdHype {
  home: number;
  away: number;
  homeUntil: number;
  awayUntil: number;
}
export const newCrowdHype = (): CrowdHype => ({ home: 0, away: 0, homeUntil: 0, awayUntil: 0 });
const nowS = () => Date.now() / 1000;
export const cheer = (hype: CrowdHype, side: 'home' | 'away', level: number, holdS: number) => {
  const now = nowS();
  const until = now + holdS;
  if (side === 'home') {
    hype.home = Math.max(level, now < hype.homeUntil ? hype.home : 0);
    hype.homeUntil = Math.max(until, hype.homeUntil);
  } else {
    hype.away = Math.max(level, now < hype.awayUntil ? hype.away : 0);
    hype.awayUntil = Math.max(until, hype.awayUntil);
  }
};

const crowdUniforms = {
  uHome: { value: 0 },
  uAway: { value: 0 },
  uTime: { value: 0 },
  uCam: { value: new THREE.Vector3(0, 1e4, 0) },
};
const LENS_CLEAR_FT = 48;

const STAND_GLSL = `
        float hype = mix(uAway, uHome, aFan.y);
        float up = smoothstep(1.0 - aFan.z, 1.0, hype);
        float hop = abs(sin(uTime * (6.0 + aFan.x * 4.5) + aFan.x * 6.2831)) * up;
        float lift = up * (0.95 + 0.55 * hop);
`;
const CLEAR_GLSL = `
        vec3 instPos = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        if (distance(instPos, uCam) < ${LENS_CLEAR_FT.toFixed(1)}) transformed *= 0.0;
`;

function crowdMaterial(kind: 'body' | 'arms' | 'seat'): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHome = crowdUniforms.uHome;
    shader.uniforms.uAway = crowdUniforms.uAway;
    shader.uniforms.uTime = crowdUniforms.uTime;
    shader.uniforms.uCam = crowdUniforms.uCam;
    shader.vertexShader =
      (kind === 'seat' ? '' : 'attribute vec3 aFan;\n')
      + (kind === 'body' ? 'attribute vec3 aSkin;\nattribute float aSkinMask;\n' : '')
      + 'uniform float uHome;\nuniform float uAway;\nuniform float uTime;\nuniform vec3 uCam;\n'
      + shader.vertexShader;
    if (kind === 'body') {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
        vColor.rgb = mix(vColor.rgb, aSkin, aSkinMask);
#endif`,
      );
    }
    const motion =
      kind === 'seat'
        ? ''
        : kind === 'arms'
          ? `${STAND_GLSL}
        transformed.y *= up;
        transformed.x *= mix(0.2, 1.0, up);
        transformed.z *= mix(0.2, 1.0, up);
        transformed.y += lift;`
          : `${STAND_GLSL}
        transformed.y += lift;`;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
${motion}
${CLEAR_GLSL}`,
    );
  };
  mat.customProgramCacheKey = () => `crowd-${kind}-c${LENS_CLEAR_FT}-v3`;
  return mat;
}

/* ------------------------------------------------------------------ */
/* Full 2-tier 360° Bowl: lower bowl, illuminated aisles, vomitories,  */
/* mezzanine + glass suites + upper LED ribbon, upper bowl, shell wall */
/* ------------------------------------------------------------------ */
function Bowl({ primary, secondary, awayPrimary, hype, quality, upperLedMat }: ArenaProps & {
  awayPrimary?: string;
  hype?: React.MutableRefObject<CrowdHype>;
  quality: QualityProfile;
  upperLedMat: THREE.Material;
}) {
  const { upperBowl, pbr } = quality;

  const built = useMemo(() => {
    const seats: { x: number; y: number; z: number; nx: number; nz: number; row: number; upper: boolean }[] = [];
    const aisleSteps: { x: number; y: number; z: number; nx: number; nz: number }[] = [];

    // Lower bowl rows (with radial aisle stairways cut cleanly through!)
    for (let r = 0; r < LOWER_ROWS; r++) {
      const off = r * ROW_DEPTH;
      const hx = BOWL_INSET_L + off;
      const hz = BOWL_INSET_W + off;
      const y = r * ROW_RISE;
      const pts = ringPoints(hx, hz, CORNER_R + off * 0.65, SEAT_PITCH);
      pts.forEach((p) => {
        if (isAisleSlot(p.x, p.z, p.seg)) {
          aisleSteps.push({ x: p.x, y, z: p.z, nx: p.nx, nz: p.nz });
        } else {
          seats.push({ x: p.x, y, z: p.z, nx: p.nx, nz: p.nz, row: r, upper: false });
        }
      });
    }

    // Upper bowl rows (when enabled on Ultra/High)
    if (upperBowl) {
      for (let r = 0; r < UPPER_ROWS; r++) {
        const off = UPPER_START_OFFSET + r * (ROW_DEPTH * 1.05);
        const hx = BOWL_INSET_L + off;
        const hz = BOWL_INSET_W + off;
        const y = UPPER_START_Y + r * (ROW_RISE * 1.15);
        const pts = ringPoints(hx, hz, CORNER_R + off * 0.65, SEAT_PITCH * 1.35);
        pts.forEach((p) => {
          if (!isAisleSlot(p.x, p.z, p.seg)) {
            seats.push({ x: p.x, y, z: p.z, nx: p.nx, nz: p.nz, row: LOWER_ROWS + r, upper: true });
          }
        });
      }
    }

    const riserGeo = buildRiserGeo(SEAT_PITCH, ROW_RISE, ROW_DEPTH);
    const lowerNearFanGeo = buildFanGeo('high');
    const lowerFarFanGeo = buildFanGeo('mid');
    const upperFanGeo = upperBowl ? buildFanGeo('low') : null;
    const armGeo = buildArmGeo();

    const seatMat = crowdMaterial('seat');
    const bodyMat = crowdMaterial('body');
    const armMat = crowdMaterial('arms');

    // Illuminated stepped aisles (concrete stairs + warm amber LED riser lip)
    const stepGeo = new THREE.BoxGeometry(SEAT_PITCH + 0.12, ROW_RISE, ROW_DEPTH);
    const stepMat = new THREE.MeshLambertMaterial({ color: '#1b1f29' });
    const stairs = new THREE.InstancedMesh(stepGeo, stepMat, Math.max(1, aisleSteps.length));

    const stripGeo = new THREE.BoxGeometry(SEAT_PITCH * 0.72, 0.12, 0.12);
    const stripMat = new THREE.MeshBasicMaterial({ color: '#ffae42' });
    const stepLights = new THREE.InstancedMesh(stripGeo, stripMat, Math.max(1, aisleSteps.length));

    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    const neutrals = ['#222733', '#343b4a', '#1b202b', '#495264', '#2e2b33', '#d0d3db'];
    const skins = ['#f1c7a3', '#d9a57c', '#b97a52', '#8d5a3b', '#6b4029', '#4a2c1d'];
    const shirtFor = (): [string, boolean] => {
      const k = rnd();
      if (k < 0.36) return [primary, false];
      if (k < 0.50) return [secondary, false];
      if (awayPrimary && k < 0.58) return [awayPrimary, true];
      return [neutrals[Math.floor(rnd() * neutrals.length)], false];
    };

    interface SeatEntry {
      x: number;
      y: number;
      z: number;
      yaw: number;
      r: number;
      g: number;
      b: number;
    }
    interface FanEntry {
      x: number;
      top: number;
      z: number;
      yaw: number;
      h: number;
      sr: number;
      sg: number;
      sb: number;
      kr: number;
      kg: number;
      kb: number;
      ar: number;
      ag: number;
      ab: number;
      phase: number;
      isHome: number;
      thresh: number;
    }
    interface SectorBucket {
      upper: boolean;
      seats: SeatEntry[];
      fans: FanEntry[];
    }

    const bucketCount = upperBowl ? CROWD_SECTORS + CROWD_UPPER_SECTORS : CROWD_SECTORS;
    const buckets: SectorBucket[] = Array.from({ length: bucketCount }, (_, bi) => ({
      upper: bi >= CROWD_SECTORS,
      seats: [],
      fans: [],
    }));

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    const seatBaseColor = new THREE.Color(primary).multiplyScalar(0.18).add(new THREE.Color('#131722'));
    const flashSpots: THREE.Vector3[] = [];
    const maxRow = upperBowl ? LOWER_ROWS + UPPER_ROWS - 1 : LOWER_ROWS - 1;

    seats.forEach((s) => {
      const yaw = Math.atan2(s.nx, s.nz);
      const top = s.y + ROW_RISE;
      const dusk = s.upper
        ? 0.34 - ((s.row - LOWER_ROWS) / Math.max(1, UPPER_ROWS)) * 0.14
        : 1.0 - (s.row / Math.max(1, LOWER_ROWS - 1)) * 0.52;
      const sector = crowdSectorOf(s.x, s.z);
      const bucket = buckets[s.upper ? CROWD_SECTORS + (sector >> 1) : sector];

      c.copy(seatBaseColor).multiplyScalar(0.75 + 0.35 * dusk);
      bucket.seats.push({ x: s.x, y: s.y + ROW_RISE / 2, z: s.z, yaw, r: c.r, g: c.g, b: c.b });

      // Keep the exact rnd() call count and order per seat so visual layout matches bit-for-bit.
      const empty = rnd() < (s.upper ? 0.14 : 0.06);
      const h = empty ? 0.001 : 0.88 + rnd() * 0.24;
      const [shirt, visitor] = shirtFor();
      const shirtShade = (0.40 + rnd() * 0.22) * dusk;
      const skinHex = skins[Math.floor(rnd() * skins.length)];
      const phase = rnd();
      const thresh = 0.55 + rnd() * 0.45;

      if (!empty && flashSpots.length < FLASH_SPOTS && rnd() < (s.upper ? 0.008 : 0.012)) {
        flashSpots.push(new THREE.Vector3(s.x, top + 1.9 * h + 0.9, s.z));
      }

      if (empty) return;

      c.set(shirt).multiplyScalar(shirtShade);
      const sr = c.r;
      const sg = c.g;
      const sb = c.b;
      c.set(skinHex).multiplyScalar(0.56 * dusk);
      const kr = c.r;
      const kg = c.g;
      const kb = c.b;
      c.multiplyScalar(1.4);

      bucket.fans.push({
        x: s.x,
        top,
        z: s.z,
        yaw,
        h,
        sr,
        sg,
        sb,
        kr,
        kg,
        kb,
        ar: c.r,
        ag: c.g,
        ab: c.b,
        phase,
        isHome: visitor ? 0 : 1,
        thresh,
      });
    });

    const crowdGroup = new THREE.Group();
    const armMeshes: THREE.InstancedMesh[] = [];
    const lowerFanLods: {
      mesh: THREE.InstancedMesh;
      nearGeo: THREE.BufferGeometry;
      farGeo: THREE.BufferGeometry;
      near: boolean;
    }[] = [];
    // Keep both LOD geometries directly on `built` so disposeAll frees the inactive one too.
    const lowerFanLodGeos: THREE.BufferGeometry[] = [];

    for (const bucket of buckets) {
      if (bucket.seats.length > 0) {
        const seatMesh = new THREE.InstancedMesh(riserGeo, seatMat, bucket.seats.length);
        scale.set(1, 1, 1);
        for (let i = 0; i < bucket.seats.length; i++) {
          const st = bucket.seats[i];
          q.setFromAxisAngle(up, st.yaw);
          m.compose(pos.set(st.x, st.y, st.z), q, scale);
          seatMesh.setMatrixAt(i, m);
          seatMesh.setColorAt(i, c.setRGB(st.r, st.g, st.b));
        }
        crowdGroup.add(finalizeCrowdMesh(seatMesh, 'crowd-seats', 0));
      }

      const fanCount = bucket.fans.length;
      if (fanCount > 0) {
        const fanAttr = new Float32Array(fanCount * 3);
        const skinAttr = new Float32Array(fanCount * 3);
        const sharedFanAttr = new THREE.InstancedBufferAttribute(fanAttr, 3);
        const sharedSkinAttr = new THREE.InstancedBufferAttribute(skinAttr, 3);

        let initialFanGeo: THREE.BufferGeometry;
        let nearFanGeo: THREE.BufferGeometry | null = null;
        let farFanGeo: THREE.BufferGeometry | null = null;

        if (bucket.upper && upperFanGeo) {
          initialFanGeo = withInstancedAttributes(upperFanGeo, { aFan: sharedFanAttr, aSkin: sharedSkinAttr });
        } else {
          nearFanGeo = withInstancedAttributes(lowerNearFanGeo, { aFan: sharedFanAttr, aSkin: sharedSkinAttr });
          farFanGeo = withInstancedAttributes(lowerFarFanGeo, { aFan: sharedFanAttr, aSkin: sharedSkinAttr });
          initialFanGeo = nearFanGeo;
          lowerFanLodGeos.push(nearFanGeo, farFanGeo);
        }
        const sectorArmGeo = withInstancedAttributes(armGeo, { aFan: sharedFanAttr });

        const fanMesh = new THREE.InstancedMesh(initialFanGeo, bodyMat, fanCount);
        const armMesh = new THREE.InstancedMesh(sectorArmGeo, armMat, fanCount);

        for (let i = 0; i < fanCount; i++) {
          const f = bucket.fans[i];
          q.setFromAxisAngle(up, f.yaw);

          m.compose(pos.set(f.x, f.top + 0.88 * f.h, f.z), q, scale.set(1, f.h, 1));
          fanMesh.setMatrixAt(i, m);
          fanMesh.setColorAt(i, c.setRGB(f.sr, f.sg, f.sb));

          m.compose(pos.set(f.x, f.top + 1.65 * f.h, f.z), q, scale.set(f.h, f.h, f.h));
          armMesh.setMatrixAt(i, m);
          armMesh.setColorAt(i, c.setRGB(f.ar, f.ag, f.ab));

          const i3 = i * 3;
          fanAttr[i3] = f.phase;
          fanAttr[i3 + 1] = f.isHome;
          fanAttr[i3 + 2] = f.thresh;
          skinAttr[i3] = f.kr;
          skinAttr[i3 + 1] = f.kg;
          skinAttr[i3 + 2] = f.kb;
        }

        finalizeCrowdMesh(fanMesh, 'crowd-fans', CROWD_LIFT_PAD_FT);
        if (nearFanGeo && farFanGeo) {
          // Default to far LOD after boundingSphere is computed from the high-detail mesh.
          fanMesh.geometry = farFanGeo;
          lowerFanLods.push({ mesh: fanMesh, nearGeo: nearFanGeo, farGeo: farFanGeo, near: false });
        }
        crowdGroup.add(fanMesh);
        finalizeCrowdMesh(armMesh, 'crowd-arms', CROWD_LIFT_PAD_FT, false);
        crowdGroup.add(armMesh);
        armMeshes.push(armMesh);
      }
    }

    aisleSteps.forEach((st, i) => {
      const yaw = Math.atan2(st.nx, st.nz);
      q.setFromAxisAngle(up, yaw);
      m.compose(pos.set(st.x, st.y + ROW_RISE / 2, st.z), q, scale.set(1, 1, 1));
      stairs.setMatrixAt(i, m);
      // Warm amber strip along the front edge of every aisle step
      m.compose(
        pos.set(st.x + st.nx * (ROW_DEPTH * 0.48), st.y + ROW_RISE - 0.10, st.z + st.nz * (ROW_DEPTH * 0.48)),
        q,
        scale,
      );
      stepLights.setMatrixAt(i, m);
    });

    [stairs, stepLights].forEach((im) => {
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
    });

    // Architectural perimeter structures (glass front safety rail, mezzanine concrete fascia,
    // 360° upper LED ribbon, luxury suite glass windows, and enclosed dark arena outer shell).
    const railX = BOWL_INSET_L - 1.55;
    const railZ = BOWL_INSET_W - 1.55;
    const railR = CORNER_R - 0.5;
    const glassRailGeo = buildPerimeterBandGeo(railX, railZ, railR, 0.7, 3.0, true, 24);
    const railTopBarGeo = buildPerimeterBandGeo(railX, railZ, railR, 2.95, 3.18, true, 24);
    const railBaseWallGeo = buildPerimeterBandGeo(railX, railZ, railR, 0, 0.75, true, 24);

    const mezOff = LOWER_ROWS * ROW_DEPTH;
    const mezX = BOWL_INSET_L + mezOff;
    const mezZ = BOWL_INSET_W + mezOff;
    const mezR = CORNER_R + mezOff * 0.65;
    const mezY = LOWER_ROWS * ROW_RISE;
    const mezConcreteGeo = buildPerimeterBandGeo(mezX, mezZ, mezR, mezY - 0.5, mezY + 2.4, true, 20);
    const upperLedGeo = buildPerimeterBandGeo(mezX - 0.35, mezZ - 0.35, mezR - 0.2, mezY + 2.4, mezY + 5.0, true, 22);
    const suiteGlassGeo = buildPerimeterBandGeo(mezX + 1.2, mezZ + 1.2, mezR + 0.6, mezY + 5.0, UPPER_START_Y, true, 30);

    // Outer enclosed dark arena shell wall (eliminates the pitch-black void!)
    const shellOff = upperBowl ? UPPER_START_OFFSET + UPPER_ROWS * (ROW_DEPTH * 1.05) + 4 : mezOff + 6;
    const shellGeo = buildPerimeterBandGeo(
      BOWL_INSET_L + shellOff,
      BOWL_INSET_W + shellOff,
      CORNER_R + shellOff * 0.65,
      0,
      118,
      true,
      16,
    );

    const concreteMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#181c26', roughness: 0.85, metalness: 0.08 })
      : new THREE.MeshLambertMaterial({ color: '#181c26' });
    const shellMat = new THREE.MeshLambertMaterial({ color: '#0c0f17' });
    const alumMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#8f98a8', roughness: 0.28, metalness: 0.85 })
      : new THREE.MeshLambertMaterial({ color: '#7d8594' });
    const glassRailMat = pbr
      ? new THREE.MeshStandardMaterial({
          color: '#cfe3f5', roughness: 0.08, metalness: 0.1,
          transparent: true, opacity: 0.18, envMapIntensity: 1.4, depthWrite: false, side: THREE.DoubleSide,
        })
      : new THREE.MeshBasicMaterial({ color: '#9bb5cc', transparent: true, opacity: 0.15, depthWrite: false, side: THREE.DoubleSide });
    const suiteMat = new THREE.MeshStandardMaterial({
      color: '#1b1d24',
      emissive: '#ffb86c',
      emissiveIntensity: 0.16,
      roughness: 0.18,
      metalness: 0.4,
    });

    return {
      crowdGroup, armMeshes, lowerFanLods, lowerFanLodGeos, crowdMats: [seatMat, bodyMat, armMat],
      stairs, stepLights, flashSpots,
      glassRailGeo, railTopBarGeo, railBaseWallGeo,
      mezConcreteGeo, upperLedGeo, suiteGlassGeo, shellGeo,
      concreteMat, shellMat, alumMat, glassRailMat, suiteMat,
      maxRow,
    };
  }, [primary, secondary, awayPrimary, upperBowl, pbr]);
  useDisposeOnChange(built);

  const level = useRef({ home: 0, away: 0 });
  useFrame(({ clock, camera }, dt) => {
    crowdUniforms.uCam.value.copy(camera.position);
    const h = hype?.current;
    const now = nowS();
    const lv = level.current;
    const homeTarget = h && now < h.homeUntil ? h.home : 0;
    const awayTarget = h && now < h.awayUntil ? h.away : 0;
    // Exponential decay never hits 0 on its own; snap below 0.01 so arms can hide again.
    const ease = (cur: number, target: number) => {
      const next = cur + (target - cur) * Math.min(1, dt * (target > cur ? 6 : 1.1));
      return target === 0 && next < 0.01 ? 0 : next;
    };
    lv.home = ease(lv.home, homeTarget);
    lv.away = ease(lv.away, awayTarget);
    crowdUniforms.uHome.value = lv.home;
    crowdUniforms.uAway.value = lv.away;
    crowdUniforms.uTime.value = clock.getElapsedTime();

    const cheering = lv.home > 0 || lv.away > 0 || homeTarget > 0 || awayTarget > 0;
    const firstArm = built.armMeshes[0];
    if (firstArm && firstArm.visible !== cheering) {
      for (let i = 0; i < built.armMeshes.length; i++) built.armMeshes[i].visible = cheering;
    }

    // Per-sector lower-bowl LOD switch with hysteresis (at most 8 distance checks).
    const camPos = camera.position;
    for (let i = 0; i < built.lowerFanLods.length; i++) {
      const lod = built.lowerFanLods[i];
      const sphere = lod.mesh.boundingSphere;
      if (!sphere) continue;
      const surfDist = camPos.distanceTo(sphere.center) - sphere.radius;
      if (lod.near ? surfDist > CROWD_LOD_NEAR_OUT_FT : surfDist < CROWD_LOD_NEAR_IN_FT) {
        lod.near = !lod.near;
        lod.mesh.geometry = lod.near ? lod.nearGeo : lod.farGeo;
      }
    }
  });

  // 4 corner vomitory tunnel portals cut into the lower concourse perimeter
  const tunnels: [number, number, number][] = [
    [BOWL_INSET_L + 4, 4.5, BOWL_INSET_W + 4],
    [-BOWL_INSET_L - 4, 4.5, BOWL_INSET_W + 4],
    [BOWL_INSET_L + 4, 4.5, -BOWL_INSET_W - 4],
    [-BOWL_INSET_L - 4, 4.5, -BOWL_INSET_W - 4],
  ];

  return (
    <>
      <primitive object={built.crowdGroup} />
      <primitive object={built.stairs} />
      <primitive object={built.stepLights} />
      {/* Front safety concourse knee-wall + glass railing + aluminum top bar */}
      <mesh geometry={built.railBaseWallGeo} material={built.concreteMat} />
      <mesh geometry={built.glassRailGeo} material={built.glassRailMat} />
      <mesh geometry={built.railTopBarGeo} material={built.alumMat} />
      {/* Mid-level mezzanine, 360° upper LED ribbon, and luxury suite boxes */}
      <mesh geometry={built.mezConcreteGeo} material={built.concreteMat} />
      {upperBowl ? (
        <>
          <mesh geometry={built.upperLedGeo} material={upperLedMat} />
          <mesh geometry={built.suiteGlassGeo} material={built.suiteMat} />
        </>
      ) : null}
      {/* Full enclosed stadium perimeter wall */}
      <mesh geometry={built.shellGeo} material={built.shellMat} />
      {/* 4 corner vomitory tunnel portals */}
      {tunnels.map(([tx, ty, tz], i) => {
        const yaw = Math.atan2(-tx, -tz);
        return (
          <group key={i} position={[tx, ty, tz]} rotation={[0, yaw, 0]}>
            <mesh material={built.concreteMat}>
              <boxGeometry args={[9.5, 9.2, 2.2]} />
            </mesh>
            <mesh position={[0, -0.5, 0.9]}>
              <boxGeometry args={[7.0, 7.6, 0.8]} />
              <meshBasicMaterial color="#05060a" />
            </mesh>
            <mesh position={[0, 3.85, 1.15]}>
              <boxGeometry args={[6.4, 0.32, 0.16]} />
              <meshBasicMaterial color="#5eead4" />
            </mesh>
          </group>
        );
      })}
      <Flashes spots={built.flashSpots} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Phone flashes in the crowd.                                         */
/* ------------------------------------------------------------------ */
const FLASH_SPOTS = 42;
const FLASH_LIFE = 0.09;
const FLASH_RATE = 2.4;

function Flashes({ spots }: { spots: THREE.Vector3[] }) {
  const mesh = useMemo(() => {
    const geo = new THREE.PlaneGeometry(1.1, 1.1);
    const mat = new THREE.MeshBasicMaterial({
      color: '#fffaf0', transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < im.count; i++) im.setMatrixAt(i, hidden);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    return im;
  }, [spots]);
  useDisposeOnChange(mesh);
  const until = useMemo(() => new Float32Array(spots.length), [spots]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3() }), []);

  useFrame(({ clock, camera }, dt) => {
    if (spots.length === 0) return;
    const now = clock.getElapsedTime();
    let dirty = false;
    if (Math.random() < FLASH_RATE * dt) {
      const i = Math.floor(Math.random() * spots.length);
      if (spots[i].distanceTo(camera.position) >= LENS_CLEAR_FT) until[i] = now + FLASH_LIFE;
    }
    for (let i = 0; i < spots.length; i++) {
      const on = until[i] > now;
      const was = until[i] > 0;
      if (on) {
        tmp.q.copy(camera.quaternion);
        tmp.s.setScalar(0.8 + Math.random() * 0.5);
        tmp.m.compose(spots[i], tmp.q, tmp.s);
        mesh.setMatrixAt(i, tmp.m);
        dirty = true;
      } else if (was) {
        until[i] = 0;
        tmp.m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, tmp.m);
        dirty = true;
      }
    }
    if (dirty) mesh.instanceMatrix.needsUpdate = true;
  });

  return <primitive object={mesh} />;
}

/* ------------------------------------------------------------------ */
/* Courtside: LED ribbons with hardware cabinet, pro scorer's table,   */
/* VIP armchairs, team benches with seated reserves & standing coaches,*/
/* and baseline broadcast cameras.                                     */
/* ------------------------------------------------------------------ */
const LED_BASE = 1.05;
const LED_PEAK = 1.9;
const LED_HOLD = 2.0;

function Courtside({ primary, secondary, awayPrimary, label, scored, quality, sharedLedTex, sharedLedMat }: ArenaProps & {
  awayPrimary?: string;
  label?: string;
  scored?: number;
  quality: QualityProfile;
  sharedLedTex: THREE.DataTexture;
  sharedLedMat: THREE.MeshLambertMaterial;
}) {
  const { pbr, shadows, courtsideDetail } = quality;

  // Session-cached courtside GLB; stays null while loading or after failure (procedural fallback).
  const [glb, setGlb] = useState<CourtsideModelGeometries | null>(() => getCachedCourtsideModel());
  useEffect(() => {
    if (glb) return;
    let live = true;
    void loadCourtsideModel().then((loaded) => {
      if (live && loaded) setGlb(loaded);
    });
    return () => {
      live = false;
    };
  }, [glb]);

  const flare = useRef({ until: 0, last: scored ?? 0 });
  useEffect(() => {
    if (scored !== undefined && scored > flare.current.last) flare.current.until = nowS() + LED_HOLD;
    flare.current.last = scored ?? 0;
  }, [scored]);

  useFrame((_, dt) => {
    const lit = nowS() < flare.current.until;
    const target = lit ? LED_PEAK : LED_BASE;
    sharedLedMat.emissiveIntensity += (target - sharedLedMat.emissiveIntensity) * Math.min(1, dt * (lit ? 12 : 2.5));
    sharedLedTex.offset.x = (sharedLedTex.offset.x + dt * (lit ? 0.24 : 0.065)) % 1;
  });

  // Materials depend only on PBR tier, never on team colors, so match color changes never rebuild them.
  const mats = useMemo(() => {
    const darkMetal = pbr
      ? new THREE.MeshStandardMaterial({ color: '#161922', roughness: 0.42, metalness: 0.65 })
      : new THREE.MeshLambertMaterial({ color: '#161922' });
    const leather = pbr
      ? new THREE.MeshStandardMaterial({ color: '#1c1f28', roughness: 0.58, metalness: 0.05 })
      : new THREE.MeshLambertMaterial({ color: '#1c1f28' });
    const chairMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.62, metalness: 0.08, envMapIntensity: 0.6 })
      : new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const tableMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.56, metalness: 0.16, envMapIntensity: 0.72 })
      : new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const cameraMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.40, metalness: 0.45, envMapIntensity: 0.95 })
      : new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
    const fallbackChairMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    const seatedMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
    const screenGlow = new THREE.MeshBasicMaterial({ color: '#7dd3fc' });
    const tallyRed = new THREE.MeshBasicMaterial({ color: '#ff2b20' });
    const coolerMat = pbr
      ? new THREE.MeshStandardMaterial({ color: '#ff6a14', roughness: 0.35, metalness: 0.05 })
      : new THREE.MeshLambertMaterial({ color: '#ff6a14' });
    const coachSuit = pbr
      ? new THREE.MeshStandardMaterial({ color: '#1e222c', roughness: 0.72, metalness: 0.04 })
      : new THREE.MeshLambertMaterial({ color: '#1e222c' });
    return {
      darkMetal, leather, chairMat, tableMat, cameraMat, fallbackChairMat,
      seatedMat, screenGlow, tallyRed, coolerMat, coachSuit,
    };
  }, [pbr]);
  useDisposeOnChange(mats);

  // Team-independent GLB InstancedMeshes (VIP chairs + 4 baseline TV cameras & tally lights).
  // Disposed explicitly via InstancedMesh.dispose() so shared GLB geometries are never disposed.
  const staticGlb = useMemo(() => {
    if (!glb || !courtsideDetail) return null;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const col = new THREE.Color('#3a4152');

    const vipChairs = new THREE.InstancedMesh(glb.vip_chair, mats.chairMat, 29);
    q.setFromAxisAngle(up, Math.PI);
    for (let i = 0; i < 29; i++) {
      m.compose(new THREE.Vector3((i - 14) * 2.4, 0, HALF_W + 7.6), q, one);
      vipChairs.setMatrixAt(i, m);
      vipChairs.setColorAt(i, col);
    }
    vipChairs.instanceMatrix.needsUpdate = true;
    if (vipChairs.instanceColor) vipChairs.instanceColor.needsUpdate = true;
    vipChairs.castShadow = shadows;
    vipChairs.receiveShadow = shadows;
    vipChairs.frustumCulled = false;

    const camPlacements: readonly [number, number, number][] = [
      [HALF_L + 6.5, 11.5, -Math.PI / 2 - 0.2],
      [HALF_L + 6.5, -11.5, -Math.PI / 2 + 0.2],
      [-(HALF_L + 6.5), 11.5, Math.PI / 2 + 0.2],
      [-(HALF_L + 6.5), -11.5, Math.PI / 2 - 0.2],
    ];
    const tvCameras = new THREE.InstancedMesh(glb.tv_camera, mats.cameraMat, camPlacements.length);
    const tvTallies = new THREE.InstancedMesh(glb.tv_tally, mats.tallyRed, camPlacements.length);
    camPlacements.forEach(([bx, bz, ry], i) => {
      q.setFromAxisAngle(up, ry);
      m.compose(new THREE.Vector3(bx, 0, bz), q, one);
      tvCameras.setMatrixAt(i, m);
      tvTallies.setMatrixAt(i, m);
    });
    tvCameras.instanceMatrix.needsUpdate = true;
    tvTallies.instanceMatrix.needsUpdate = true;
    tvCameras.castShadow = shadows;
    tvCameras.receiveShadow = shadows;
    tvCameras.frustumCulled = false;
    tvTallies.frustumCulled = false;

    return { vipChairs, tvCameras, tvTallies };
  }, [glb, mats.chairMat, mats.cameraMat, mats.tallyRed, shadows, courtsideDetail]);
  useEffect(() => () => {
    staticGlb?.vipChairs.dispose();
    staticGlb?.tvCameras.dispose();
    staticGlb?.tvTallies.dispose();
  }, [staticGlb]);

  // Color-dependent GLB bench chairs (20 team seats + 4 dark scorer's table official seats).
  const glbBenchChairs = useMemo(() => {
    if (!glb) return null;
    const officialXs = [-7.6, -2.7, 2.7, 7.6];
    const officialZ = -(HALF_W + 9.9);
    const count = courtsideDetail ? 20 + officialXs.length : 20;
    const benchChairs = new THREE.InstancedMesh(glb.bench_chair, mats.chairMat, count);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    const awayColor = awayPrimary ?? secondary;
    let idx = 0;

    for (let i = 0; i < 10; i++) {
      m.makeTranslation(-12.5 - i * 2.1, 0, -(HALF_W + 7.5));
      benchChairs.setMatrixAt(idx, m);
      col.set(primary);
      benchChairs.setColorAt(idx, col);
      idx++;

      m.makeTranslation(12.5 + i * 2.1, 0, -(HALF_W + 7.5));
      benchChairs.setMatrixAt(idx, m);
      col.set(awayColor);
      benchChairs.setColorAt(idx, col);
      idx++;
    }

    if (courtsideDetail) {
      col.set('#2b3140');
      for (const ox of officialXs) {
        m.makeTranslation(ox, 0, officialZ);
        benchChairs.setMatrixAt(idx, m);
        benchChairs.setColorAt(idx, col);
        idx++;
      }
    }

    benchChairs.instanceMatrix.needsUpdate = true;
    if (benchChairs.instanceColor) benchChairs.instanceColor.needsUpdate = true;
    benchChairs.castShadow = shadows;
    benchChairs.receiveShadow = shadows;
    benchChairs.frustumCulled = false;
    return benchChairs;
  }, [glb, mats.chairMat, primary, secondary, awayPrimary, shadows, courtsideDetail]);
  useEffect(() => () => {
    glbBenchChairs?.dispose();
  }, [glbBenchChairs]);

  // Procedural fallback instanced chairs (used only while courtside.glb loads or on error).
  const fallbackChairs = useMemo(() => {
    if (glb) return null;
    const officialXs = [-7.6, -2.7, 2.7, 7.6];
    const officialZ = -(HALF_W + 9.9);
    const chairGeo = mergeParts([
      new THREE.BoxGeometry(1.75, 0.28, 1.55).translate(0, 1.35, 0),
      new THREE.BoxGeometry(1.75, 1.75, 0.26).translate(0, 2.25, -0.66),
      new THREE.BoxGeometry(0.18, 0.75, 1.45).translate(-0.82, 1.75, -0.05),
      new THREE.BoxGeometry(0.18, 0.75, 1.45).translate(0.82, 1.75, -0.05),
      new THREE.BoxGeometry(0.16, 1.35, 0.16).translate(-0.72, 0.67, 0.58),
      new THREE.BoxGeometry(0.16, 1.35, 0.16).translate(0.72, 0.67, 0.58),
      new THREE.BoxGeometry(0.16, 1.35, 0.16).translate(-0.72, 0.67, -0.58),
      new THREE.BoxGeometry(0.16, 1.35, 0.16).translate(0.72, 0.67, -0.58),
    ], ['position', 'normal', 'uv']);

    const chairPlacements: { x: number; z: number; ry: number; color: string }[] = [];
    for (let i = 0; i < 10; i++) {
      chairPlacements.push({ x: -12.5 - i * 2.1, z: -(HALF_W + 7.5), ry: 0, color: primary });
      chairPlacements.push({ x: 12.5 + i * 2.1, z: -(HALF_W + 7.5), ry: 0, color: awayPrimary ?? secondary });
    }
    if (courtsideDetail) {
      for (const ox of officialXs) {
        chairPlacements.push({ x: ox, z: officialZ, ry: 0, color: '#2b3140' });
      }
      for (let i = -14; i <= 14; i++) {
        chairPlacements.push({ x: i * 2.4, z: HALF_W + 7.6, ry: Math.PI, color: '#3a4152' });
      }
    }

    const chairs = new THREE.InstancedMesh(chairGeo, mats.fallbackChairMat, chairPlacements.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const col = new THREE.Color();
    chairPlacements.forEach((cp, i) => {
      q.setFromAxisAngle(up, cp.ry);
      m.compose(new THREE.Vector3(cp.x, 0, cp.z), q, one);
      chairs.setMatrixAt(i, m);
      col.set(cp.color);
      chairs.setColorAt(i, col);
    });
    chairs.instanceMatrix.needsUpdate = true;
    if (chairs.instanceColor) chairs.instanceColor.needsUpdate = true;
    chairs.castShadow = shadows;
    chairs.receiveShadow = shadows;
    chairs.frustumCulled = false;
    return chairs;
  }, [glb, mats.fallbackChairMat, primary, secondary, awayPrimary, shadows, courtsideDetail]);
  useEffect(() => () => {
    if (!fallbackChairs) return;
    fallbackChairs.geometry.dispose();
    fallbackChairs.dispose();
  }, [fallbackChairs]);

  // Seated reserve players on both benches (7 home + 7 away) + 4 officials behind scorer's table.
  const seated = useMemo(() => {
    if (!courtsideDetail) return null;
    const officialXs = [-7.6, -2.7, 2.7, 7.6];
    const officialZ = -(HALF_W + 9.9);
    const seatedTorsoGeo = mergeParts([
      new THREE.CylinderGeometry(0.46, 0.38, 1.75, 8).translate(0, 2.35, -0.15),
      new THREE.CylinderGeometry(0.20, 0.16, 1.25, 6).rotateX(Math.PI / 2).translate(-0.24, 1.55, 0.45),
      new THREE.CylinderGeometry(0.20, 0.16, 1.25, 6).rotateX(Math.PI / 2).translate(0.24, 1.55, 0.45),
      new THREE.CylinderGeometry(0.14, 0.12, 1.35, 6).translate(-0.24, 0.72, 0.98),
      new THREE.CylinderGeometry(0.14, 0.12, 1.35, 6).translate(0.24, 0.72, 0.98),
    ], ['position', 'normal', 'uv']);
    const seatedHeadGeo = new THREE.SphereGeometry(0.35, 8, 6);

    const seatedList: { x: number; z: number; shirt: string; skin: string }[] = [];
    const skins = ['#f1c7a3', '#c88b62', '#8d5a3b', '#6b4029', '#b97a52', '#4a2c1d'];
    for (let i = 0; i < 7; i++) {
      seatedList.push({ x: -14.6 - i * 2.1, z: -(HALF_W + 7.5), shirt: primary, skin: skins[i % skins.length] });
      seatedList.push({ x: 14.6 + i * 2.1, z: -(HALF_W + 7.5), shirt: awayPrimary ?? '#eaeaea', skin: skins[(i + 2) % skins.length] });
    }
    officialXs.forEach((ox, i) => {
      seatedList.push({ x: ox, z: officialZ, shirt: '#232836', skin: skins[(i + 1) % skins.length] });
    });

    const bodies = new THREE.InstancedMesh(seatedTorsoGeo, mats.seatedMat, seatedList.length);
    const heads = new THREE.InstancedMesh(seatedHeadGeo, mats.seatedMat, seatedList.length);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    // Slight forward/upward offset so seated torsos clear the reclined backrest and thighs rest on the y~1.48 cushion.
    const seatDy = 0.05;
    const seatDz = 0.10;
    seatedList.forEach((sp, i) => {
      m.makeTranslation(sp.x, seatDy, sp.z + seatDz);
      bodies.setMatrixAt(i, m);
      col.set(sp.shirt);
      bodies.setColorAt(i, col);
      m.makeTranslation(sp.x, 3.55 + seatDy, sp.z - 0.15 + seatDz);
      heads.setMatrixAt(i, m);
      col.set(sp.skin);
      heads.setColorAt(i, col);
    });
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    bodies.frustumCulled = false;
    heads.frustumCulled = false;

    return { bodies, heads };
  }, [mats.seatedMat, primary, awayPrimary, courtsideDetail]);
  useEffect(() => () => {
    if (!seated) return;
    seated.bodies.geometry.dispose();
    seated.bodies.dispose();
    seated.heads.geometry.dispose();
    seated.heads.dispose();
  }, [seated]);

  const sideLedZ = -(HALF_W + 5.6);
  const endLedX = HALF_L + 11.4;
  const fallbackCamPlacements: readonly [number, number, number][] = [
    [HALF_L + 6.5, 11.5, -Math.PI / 2 - 0.2],
    [HALF_L + 6.5, -11.5, -Math.PI / 2 + 0.2],
    [-(HALF_L + 6.5), 11.5, Math.PI / 2 + 0.2],
    [-(HALF_L + 6.5), -11.5, Math.PI / 2 - 0.2],
  ];

  return (
    <group>
      {/* Far sideline LED board with beveled matte-black hardware frame */}
      <group position={[0, 1.35, sideLedZ]}>
        <mesh position={[0, 0, -0.35]} material={mats.darkMetal}>
          <boxGeometry args={[100.8, 2.86, 0.65]} />
        </mesh>
        <mesh material={sharedLedMat}>
          <planeGeometry args={[100, 2.55]} />
        </mesh>
      </group>

      {/* Baseline LED boards behind both hoops */}
      {[1, -1].map((s) => (
        <group key={s} position={[s * endLedX, 1.35, 0]} rotation={[0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0]}>
          <mesh position={[0, 0, -0.35]} material={mats.darkMetal}>
            <boxGeometry args={[52.8, 2.86, 0.65]} />
          </mesh>
          <mesh material={sharedLedMat}>
            <planeGeometry args={[52, 2.55]} />
          </mesh>
        </group>
      ))}

      {/* Pro Scorer's Table at midcourt behind the LED fascia (GLB when loaded, procedural fallback otherwise) */}
      <group position={[0, 0, -(HALF_W + 7.6)]}>
        {glb ? (
          <>
            <mesh geometry={glb.table_body} material={mats.tableMat} castShadow={shadows} receiveShadow={shadows} />
            <mesh geometry={glb.table_screens} material={mats.screenGlow} />
          </>
        ) : (
          <>
            <mesh position={[0, 1.45, 0]} material={mats.darkMetal} castShadow={shadows} receiveShadow={shadows}>
              <boxGeometry args={[20.5, 2.9, 3.0]} />
            </mesh>
            <mesh position={[0, 2.95, 0]} material={mats.leather}>
              <boxGeometry args={[21.0, 0.16, 3.4]} />
            </mesh>
            {courtsideDetail ? (
              <>
                {[-5.5, 0, 5.5].map((mx, i) => (
                  <group key={i} position={[mx, 3.05, -0.2]}>
                    <mesh position={[0, 0.45, -0.25]} rotation={[-0.25, 0, 0]} material={mats.darkMetal}>
                      <boxGeometry args={[1.6, 1.0, 0.1]} />
                    </mesh>
                    <mesh position={[0, 0.45, -0.19]} rotation={[-0.25, 0, 0]} material={mats.screenGlow}>
                      <planeGeometry args={[1.45, 0.85]} />
                    </mesh>
                  </group>
                ))}
              </>
            ) : null}
          </>
        )}
      </group>

      {/* Team bench chairs + official chairs + VIP courtside armchairs + seated reserves */}
      {glb ? (
        <>
          {glbBenchChairs ? <primitive object={glbBenchChairs} /> : null}
          {staticGlb ? <primitive object={staticGlb.vipChairs} /> : null}
        </>
      ) : (
        fallbackChairs ? <primitive object={fallbackChairs} /> : null
      )}
      {seated ? (
        <>
          <primitive object={seated.bodies} />
          <primitive object={seated.heads} />
        </>
      ) : null}

      {/* Standing Head Coaches & Gatorade Coolers on each team sideline */}
      {courtsideDetail ? (
        <>
          {[-12.2, 12.2].map((cx, i) => (
            <group key={i} position={[cx, 0, -(HALF_W + 5.8)]}>
              {/* Standing Head Coach in dark blazer */}
              <mesh position={[0, 1.4, 0]} material={mats.coachSuit} castShadow={shadows}>
                <cylinderGeometry args={[0.38, 0.34, 2.8, 8]} />
              </mesh>
              <mesh position={[0, 3.9, 0]} material={mats.coachSuit} castShadow={shadows}>
                <cylinderGeometry args={[0.50, 0.42, 2.1, 8]} />
              </mesh>
              <mesh position={[0, 5.3, 0]}>
                <sphereGeometry args={[0.36, 8, 6]} />
                <meshLambertMaterial color={i === 0 ? '#d9a57c' : '#8d5a3b'} />
              </mesh>
            </group>
          ))}
          {/* Sideline Gatorade coolers beside each bench */}
          {[-34.5, 34.5].map((gx, i) => (
            <group key={i} position={[gx, 0, -(HALF_W + 7.2)]}>
              <mesh position={[0, 1.2, 0]} material={mats.darkMetal}>
                <boxGeometry args={[1.8, 2.4, 1.8]} />
              </mesh>
              <mesh position={[0, 3.1, 0]} material={mats.coolerMat}>
                <cylinderGeometry args={[0.72, 0.68, 1.7, 12]} />
              </mesh>
            </group>
          ))}
          {/* 4 Baseline Broadcast TV Cameras with tally lights (GLB instanced or procedural fallback) */}
          {glb && staticGlb ? (
            <>
              <primitive object={staticGlb.tvCameras} />
              <primitive object={staticGlb.tvTallies} />
            </>
          ) : (
            fallbackCamPlacements.map(([bx, bz, ry], i) => (
              <group key={i} position={[bx, 0, bz]} rotation={[0, ry, 0]}>
                <mesh position={[0, 1.6, 0]} material={mats.darkMetal}>
                  <cylinderGeometry args={[0.12, 0.55, 3.2, 6]} />
                </mesh>
                <mesh position={[0, 3.4, 0.2]} material={mats.darkMetal}>
                  <boxGeometry args={[0.9, 0.85, 1.9]} />
                </mesh>
                <mesh position={[0, 3.4, 1.35]} rotation={[Math.PI / 2, 0, 0]} material={mats.darkMetal}>
                  <cylinderGeometry args={[0.34, 0.24, 0.75, 10]} />
                </mesh>
                <mesh position={[0, 3.92, 0.85]} material={mats.tallyRed}>
                  <sphereGeometry args={[0.09, 6, 6]} />
                </mesh>
              </group>
            ))
          )}
        </>
      ) : null}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Center-hung 4-sided pro Jumbotron with steel crown & corner LEDs.   */
/* ------------------------------------------------------------------ */
function Scoreboard({ primary, secondary, board, awayPrimary, pbr }: ArenaProps & {
  board: ScoreboardData;
  awayPrimary: string;
  pbr: boolean;
}) {
  const tex = useMemo(() => buildScoreboardTexture(), []);
  const screen = useMemo(
    () => new THREE.MeshLambertMaterial({ color: '#05060a', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 1.0 }),
    [tex],
  );
  const face = {
    homeLabel: board.homeLabel ?? '',
    awayLabel: board.awayLabel ?? '',
    home: board.home,
    away: board.away,
    period: periodLabel(board.quarter),
    clock: clockLabel(board.clock),
    homeColor: primary,
    awayColor: awayPrimary,
  };
  const key = JSON.stringify(face);
  useEffect(() => { paintScoreboard(tex, face); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const trim = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#080a10', emissive: secondary, emissiveIntensity: 0.75, roughness: 0.3 }),
    [secondary],
  );
  const accentRing = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#080a10', emissive: primary, emissiveIntensity: 0.65, roughness: 0.3 }),
    [primary],
  );
  const chassis = useMemo(
    () => (pbr
      ? new THREE.MeshStandardMaterial({ color: '#141720', roughness: 0.35, metalness: 0.75 })
      : new THREE.MeshLambertMaterial({ color: '#141720' })),
    [pbr],
  );

  return (
    <group position={[0, 62, 0]}>
      <mesh material={chassis}><boxGeometry args={[23.5, 13.5, 17.5]} /></mesh>
      {/* Four live HD faces */}
      <mesh position={[0, 0, 8.82]} material={screen}><planeGeometry args={[21, 11]} /></mesh>
      <mesh position={[0, 0, -8.82]} rotation={[0, Math.PI, 0]} material={screen}><planeGeometry args={[21, 11]} /></mesh>
      <mesh position={[11.82, 0, 0]} rotation={[0, Math.PI / 2, 0]} material={screen}><planeGeometry args={[15, 11]} /></mesh>
      <mesh position={[-11.82, 0, 0]} rotation={[0, -Math.PI / 2, 0]} material={screen}><planeGeometry args={[15, 11]} /></mesh>
      {/* Chamfered corner accent pillars */}
      {[[-11.7, -8.7], [11.7, -8.7], [-11.7, 8.7], [11.7, 8.7]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0, z]} material={trim}>
          <boxGeometry args={[0.9, 13.6, 0.9]} />
        </mesh>
      ))}
      {/* Twin glowing crown rings top & bottom */}
      <mesh position={[0, -7.2, 0]} material={trim}><boxGeometry args={[24.4, 0.75, 18.4]} /></mesh>
      <mesh position={[0, -8.0, 0]} material={accentRing}><boxGeometry args={[21.5, 0.45, 15.5]} /></mesh>
      <mesh position={[0, 7.2, 0]} material={accentRing}><boxGeometry args={[24.4, 0.75, 18.4]} /></mesh>
      <mesh position={[0, 8.4, 0]} material={chassis}><boxGeometry args={[18, 1.8, 13]} /></mesh>
      {/* Heavy steel suspension truss cables up to roof rafters */}
      {[[-8.5, -6.2], [8.5, -6.2], [-8.5, 6.2], [8.5, 6.2]].map(([x, z], i) => (
        <mesh key={i} position={[x, 26, z]} material={chassis}>
          <cylinderGeometry args={[0.16, 0.16, 38, 6]} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Championship banners in the rafters.                                */
/* ------------------------------------------------------------------ */
const BANNER_W_FT = 6;
const BANNER_H_FT = 12;
const BANNER_GAP = 1.6;
const BANNERS_PER_ROW = 14;

function Banners({ years, primary, secondary }: { years: number[]; primary: string; secondary: string }) {
  const tex = useMemo(() => buildBannerTexture(years, primary, secondary), [years, primary, secondary]);
  const mat = useMemo(() => (tex ? new THREE.MeshBasicMaterial({ map: tex, color: '#d0d0d0' }) : null), [tex]);
  useDisposeOnChange(mat);
  const quads = useMemo(() => years.map((_, i) => {
    const g = new THREE.PlaneGeometry(BANNER_W_FT, BANNER_H_FT);
    const uv = g.getAttribute('uv');
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / years.length);
    const row = Math.floor(i / BANNERS_PER_ROW);
    const inRow = Math.min(BANNERS_PER_ROW, years.length - row * BANNERS_PER_ROW);
    const col = i % BANNERS_PER_ROW;
    const x = (col - (inRow - 1) / 2) * (BANNER_W_FT + BANNER_GAP);
    return { g, x, y: 46 + row * (BANNER_H_FT + 2) };
  }), [years]);
  if (!mat) return null;
  const z = -(BOWL_INSET_W + LOWER_ROWS * ROW_DEPTH - 2);
  return (
    <group position={[0, 0, z]}>
      {quads.map((q, i) => <mesh key={i} geometry={q.g} material={mat} position={[q.x, q.y, 0]} />)}
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Far-wall broadcast Jumbotron with architectural bezel.              */
/* ------------------------------------------------------------------ */
const JUMBO_FT_W = 45;
const JUMBO_FT_H = (JUMBO_FT_W * JUMBO_H) / JUMBO_W;
const JUMBO_Y = 33;
const JUMBO_Z = -(BOWL_INSET_W + LOWER_ROWS * ROW_DEPTH + 0.5);

export type JumboData = Omit<JumboFace, 'homeColor' | 'awayColor' | 'accent'>;

function Jumbotron({ face, primary, secondary, awayPrimary }: {
  face: JumboData;
  primary: string;
  secondary: string;
  awayPrimary: string;
}) {
  const tex = useMemo(() => createJumboTexture(), []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), [tex]);
  const accent = useMemo(() => {
    const c = new THREE.Color(secondary);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.18 ? secondary : '#f5f5f5';
  }, [secondary]);
  const full: JumboFace = { ...face, homeColor: primary, awayColor: awayPrimary, accent };
  const key = JSON.stringify(full);
  const [fontTick, setFontTick] = React.useState(0);
  useEffect(() => { onPainterReady(() => setFontTick((n) => n + 1)); }, []);
  useEffect(() => { paintJumbo(tex, full); }, [key, fontTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const defense = !!face.defense && !face.message;
  useFrame(({ clock }) => {
    const k = defense ? 0.72 + 0.28 * Math.abs(Math.sin(clock.getElapsedTime() * 4.5)) : 1;
    if (mat.color.r !== k) mat.color.setScalar(k);
  });
  return (
    <group position={[0, JUMBO_Y, JUMBO_Z]}>
      <mesh position={[0, 0, -0.75]}>
        <boxGeometry args={[JUMBO_FT_W + 2.4, JUMBO_FT_H + 2.4, 1.3]} />
        <meshStandardMaterial color="#0e1118" roughness={0.4} metalness={0.7} />
      </mesh>
      <mesh position={[0, JUMBO_FT_H / 2 + 1.15, -0.05]}>
        <boxGeometry args={[JUMBO_FT_W + 2.4, 0.3, 0.25]} />
        <meshStandardMaterial color={primary} emissive={primary} emissiveIntensity={0.65} />
      </mesh>
      <mesh material={mat}>
        <planeGeometry args={[JUMBO_FT_W, JUMBO_FT_H]} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Arena Roof Trusses, Catwalks & Detailed Spotlight Banks.            */
/* ------------------------------------------------------------------ */
function ArenaRoof({ showTrusses }: { showTrusses: boolean }) {
  const built = useMemo(() => {
    // Detailed LED spotlight bank fixtures (metal housing + bright warm emitting face)
    const pts: [number, number][] = [];
    for (let x = -54; x <= 54; x += 18) for (let z = -34; z <= 34; z += 17) pts.push([x, z]);
    const houseGeo = new THREE.BoxGeometry(5.6, 1.1, 3.2);
    const lampGeo = new THREE.PlaneGeometry(4.8, 2.4);
    lampGeo.rotateX(Math.PI / 2);

    const housings = new THREE.InstancedMesh(houseGeo, new THREE.MeshLambertMaterial({ color: '#1b1f29' }), pts.length);
    const lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ color: '#fff6e4' }), pts.length);
    const m = new THREE.Matrix4();
    pts.forEach(([x, z], i) => {
      m.makeTranslation(x, 106, z);
      housings.setMatrixAt(i, m);
      m.makeTranslation(x, 105.4, z);
      lamps.setMatrixAt(i, m);
    });
    housings.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;

    // Industrial crisscrossed roof steel trusses & perimeter catwalk
    let trussMesh: THREE.Mesh | null = null;
    if (showTrusses) {
      const parts: THREE.BufferGeometry[] = [];
      // 7 main transverse steel box girders spanning the stadium width
      for (let x = -90; x <= 90; x += 30) {
        parts.push(new THREE.BoxGeometry(1.4, 3.2, 165).translate(x, 110, 0));
      }
      // 4 longitudinal purlins / catwalk rails spanning the stadium length
      for (const z of [-62, -26, 26, 62]) {
        parts.push(new THREE.BoxGeometry(200, 2.2, 1.4).translate(0, 108.5, z));
      }
      trussMesh = new THREE.Mesh(
        mergeParts(parts, ['position', 'normal', 'uv']),
        new THREE.MeshLambertMaterial({ color: '#13161f' }),
      );
    }

    return { housings, lamps, trussMesh };
  }, [showTrusses]);
  useDisposeOnChange(built);

  return (
    <>
      <primitive object={built.housings} />
      <primitive object={built.lamps} />
      {built.trussMesh ? <primitive object={built.trussMesh} /> : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Subtle volumetric spotlight beams (additive shader cones).          */
/* ------------------------------------------------------------------ */
const BEAM_TOP = 104;
const BEAM_UNDER_SCOREBOARD = 54;

const beamVertex = `
  varying vec3 vN;
  varying vec3 vV;
  varying float vH;
  varying float vDist;
  attribute float height01;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    vH = height01;
    vDist = length(mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const beamFragment = `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vN;
  varying vec3 vV;
  varying float vH;
  varying float vDist;
  void main() {
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float body = facing * facing;
    float fade = smoothstep(0.08, 0.48, vH) * (0.2 + 0.8 * vH);
    float near = smoothstep(42.0, 96.0, vDist);
    gl_FragColor = vec4(uColor * (uStrength * body * fade * near), 1.0);
  }
`;

function SpotBeams() {
  const mesh = useMemo(() => {
    const parts = LIGHT_POOLS.map(([x, z]) => {
      const top = x === 0 && z === 0 ? BEAM_UNDER_SCOREBOARD : BEAM_TOP;
      const g = new THREE.CylinderGeometry(1.8, 12, top, 24, 1, true);
      g.translate(x, top / 2, z);
      const pos = g.getAttribute('position');
      const h = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) h[i] = pos.getY(i) / top;
      g.setAttribute('height01', new THREE.BufferAttribute(h, 1));
      return g;
    });
    const merged = mergeParts(parts, ['position', 'normal', 'height01']);
    const mat = new THREE.ShaderMaterial({
      vertexShader: beamVertex,
      fragmentShader: beamFragment,
      uniforms: { uColor: { value: new THREE.Color('#fff1d6') }, uStrength: { value: 0.09 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(merged, mat);
    m.frustumCulled = false;
    m.name = 'spotBeams';
    return m;
  }, []);
  return <primitive object={mesh} />;
}

const BowlM = React.memo(Bowl);
const CourtsideM = React.memo(Courtside);
const ArenaRoofM = React.memo(ArenaRoof);
const SpotBeamsM = React.memo(SpotBeams);
const BannersM = React.memo(Banners);
const HoopM = React.memo(Hoop3D);

const IDLE_BOARD: ScoreboardData = { home: 0, away: 0, quarter: 1, clock: 12 * 60 };

export default function Arena({
  primary, secondary, courtRef, board = IDLE_BOARD, awayPrimary, homeLabel, banners, hype, jumbo,
  quality = QUALITY_PROFILES.high,
}: ArenaProps & {
  jumbo?: JumboData;
  hype?: React.MutableRefObject<CrowdHype>;
  banners?: number[];
  courtRef?: React.MutableRefObject<CourtState | null>;
  board?: ScoreboardData;
  awayPrimary?: string;
  homeLabel?: string;
  quality?: QualityProfile;
}) {
  const shotTex = useMemo(() => buildShotClockTexture(), []);
  const shotClockMat = useMemo(() => new THREE.MeshBasicMaterial({ map: shotTex }), [shotTex]);
  const shot = board.shotClock === undefined ? null : Math.max(0, Math.ceil(board.shotClock));
  useEffect(() => { paintShotClock(shotTex, shot); }, [shot, shotTex]);
  const violation = shot === 0;

  // Shared scrolling pixel-grid LED texture/material for both courtside & upper-tier ribbon!
  const sharedLedTex = useMemo(() => {
    const t = buildLedTexture(primary, secondary, homeLabel);
    t.repeat.set(6, 1);
    return t;
  }, [primary, secondary, homeLabel]);
  const sharedLedMat = useMemo(
    () => new THREE.MeshLambertMaterial({ color: '#080a10', emissive: '#ffffff', emissiveMap: sharedLedTex, emissiveIntensity: LED_BASE }),
    [sharedLedTex],
  );
  const upperLedMat = useMemo(
    () => new THREE.MeshLambertMaterial({ color: '#080a10', emissive: '#ffffff', emissiveMap: sharedLedTex, emissiveIntensity: 0.72 }),
    [sharedLedTex],
  );

  // Outer concourse floor around the hardwood
  const concourseMat = useMemo(
    () => (quality.pbr
      ? new THREE.MeshStandardMaterial({ color: '#11141d', roughness: 0.72, metalness: 0.12 })
      : new THREE.MeshLambertMaterial({ color: '#101219' })),
    [quality.pbr],
  );

  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]} material={concourseMat} receiveShadow={quality.shadows}>
        <planeGeometry args={[420, 320]} />
      </mesh>
      <BowlM
        primary={primary}
        secondary={secondary}
        awayPrimary={awayPrimary}
        hype={hype}
        quality={quality}
        upperLedMat={upperLedMat}
      />
      <CourtsideM
        primary={primary}
        secondary={secondary}
        awayPrimary={awayPrimary}
        label={homeLabel}
        scored={board.home + board.away}
        quality={quality}
        sharedLedTex={sharedLedTex}
        sharedLedMat={sharedLedMat}
      />
      <Scoreboard
        primary={primary}
        secondary={secondary}
        board={board}
        awayPrimary={awayPrimary ?? secondary}
        pbr={quality.pbr}
      />
      <ArenaRoofM showTrusses={quality.roofTrusses} />
      <SpotBeamsM />
      {banners && banners.length ? <BannersM years={banners} primary={primary} secondary={secondary} /> : null}
      {jumbo ? <Jumbotron face={jumbo} primary={primary} secondary={secondary} awayPrimary={awayPrimary ?? secondary} /> : null}
      <HoopM side={1} primary={primary} secondary={secondary} courtRef={courtRef} shotClockMat={shotClockMat} violation={violation} quality={quality} />
      <HoopM side={-1} primary={primary} secondary={secondary} courtRef={courtRef} shotClockMat={shotClockMat} violation={violation} quality={quality} />
    </>
  );
}
