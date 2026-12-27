import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber/native';
import * as THREE from 'three';

import type { CourtState } from '../../services/watchDirector';
import { normalizeCareerLook, resolveLookForTeam } from '../../services/career/careerLook';
import type { CrowdHype } from './Arena';
import type { BenchModelGeometries } from './benchModel';
import {
  BENCH_ROW_Z,
  coachPersonFor,
  DEFAULT_PLAYER_HEIGHT_CM,
  MAX_BENCH_RESERVES,
  skinToneFor,
  type BenchPerson,
  type BenchRosterData,
} from './benchRoster';
import { withInstancedAttributes } from './crowd';
import type { EraArena } from './eraArena';
import { getHairStyleGeo, getHeadbandGeo } from './PlayerRig';

const HALF_W = 25;
const BENCH_Z = BENCH_ROW_Z;         // -33.6: centered on the 20 team bench chairs
const OFFICIAL_Z = -(HALF_W + 9.9);  // -34.9: centered on the 4 scorer's table chairs
// Head coaches stand on the apron inside the coaching box: |z| = 28.4 >= 26.2,
// 2.2 ft clear of the sideline board (z = -30.6) and 3.4 ft off the sideline.
const COACH_Z = -(HALF_W + 3.4);
const COACH_BASE_X = 16.5;
const COACH_PACE_LIMIT = 2.8;        // strictly within +-3 ft coaching area
const COACH_MAX_YAW_RATE = 2.5;      // rad/s smooth head/body turn cap
const REF_HEIGHT_CM = 198.12;        // 6.50 ft reference model height

const OFFICIAL_XS = [-7.6, -2.7, 2.7, 7.6] as const;

// 7 home reserves + 7 away reserves + 2 home assistants + 2 away assistants + 4 officials.
const SEATED_CAPACITY = MAX_BENCH_RESERVES * 2 + 4 + OFFICIAL_XS.length;
const COACH_COUNT = 2;

// Reaction thresholds across the 7 bench seats: normal baskets (~0.45 hype) stand 1-2
// players while the rest clap; big baskets (~1.0 hype) stand most of the bench.
const RESERVE_REACT_RANKS = [0.14, 0.28, 0.56, 0.68, 0.48, 0.78, 0.88] as const;
const ASSISTANT_REACT_RANKS = [0.84, 0.92] as const;

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const COLOR_TMP = new THREE.Color();
const DARK_BOT_LIN = new THREE.Color('#1b1f29');
const PULLOVER_DARK_TOP = '#1b1e26';
const PULLOVER_DARK_BOT = '#151820';

const nowS = () => Date.now() / 1000;

/** Brighten dark saturated colors by scaling RGB proportionally (preserves hue;
 *  e.g. Bucks #00471B stays green instead of turning grey). Only lifts to charcoal
 *  when the input is near-pure black with no hue to scale. */
const liftDarkColor = (out: THREE.Color, minLum: number, blackFloor: number): THREE.Color => {
  const lum = 0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b;
  if (lum >= minLum) return out;
  if (lum < 0.004) {
    out.setRGB(blackFloor, blackFloor, blackFloor);
    return out;
  }
  const scale = minLum / lum;
  out.setRGB(
    Math.min(1, out.r * scale),
    Math.min(1, out.g * scale),
    Math.min(1, out.b * scale),
  );
  return out;
};

/** Lift dark primaries proportionally so warm-up tops keep hue and shading. */
const warmupTopColor = (hex: string, out: THREE.Color): THREE.Color =>
  liftDarkColor(out.set(hex), 0.072, 0.032);

/** 80s warm-ups use both team colors; later eras pair primary top with dark/accent bottoms. */
const warmupBottomColor = (secondary: string, twoTone: boolean, out: THREE.Color): THREE.Color => {
  out.set(secondary);
  if (twoTone) {
    return liftDarkColor(out, 0.058, 0.025);
  }
  out.copy(DARK_BOT_LIN).lerp(COLOR_TMP.set(secondary), 0.16);
  return out;
};

/** Pack a linear Three.js color as exact 24-bit sRGB integer (lossless in highp float32). */
const packColor24 = (c: THREE.Color): number => c.getHex(THREE.SRGBColorSpace);

/** Resolve [top, bottom/lapel] garment colors for a coach or assistant in the current era. */
const coachGarmentColors = (
  era: EraArena,
  teamPrimary: string,
  slotIndex: number,
  topOut: THREE.Color,
  botOut: THREE.Color,
) => {
  const { coachStyle, coachPalettes } = era.benchAttire;
  if (coachStyle === 'pullover') {
    // 2021+: half-zip pullover in team color (or black on alternating assistants) + dark pants.
    if (slotIndex % 2 === 0) warmupTopColor(teamPrimary, topOut);
    else topOut.set(PULLOVER_DARK_TOP);
    botOut.set(PULLOVER_DARK_BOT);
    return;
  }
  const pair = coachPalettes[slotIndex % coachPalettes.length];
  topOut.set(pair[0]);
  botOut.set(pair[1]);
};

const heightScaleFor = (cm: number | undefined) => {
  const raw = (cm ?? DEFAULT_PLAYER_HEIGHT_CM) / REF_HEIGHT_CM;
  return Math.max(0.88, Math.min(1.13, raw));
};

const phaseFor = (id: string, fallbackIdx: number) => {
  let h = 2166136261 ^ (fallbackIdx * 374761393);
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
  return t * t * (3 - 2 * t);
};

interface HeadAnchor {
  x: number;
  y: number;
  z: number;
  scale: number;
}

/** Measures the head center and scale of one bench morph pose from its top vertices. */
const measurePoseHead = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): HeadAnchor => {
  let maxY = -Infinity;
  for (let i = 0; i < attr.count; i++) {
    const y = attr.getY(i);
    if (y > maxY) maxY = y;
  }
  const cutoff = maxY - 0.84;
  let minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let minY = maxY;
  for (let i = 0; i < attr.count; i++) {
    const y = attr.getY(i);
    if (y < cutoff) continue;
    const x = attr.getX(i);
    const z = attr.getZ(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    if (y < minY) minY = y;
  }
  const headH = Math.max(0.55, maxY - minY);
  return {
    x: Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0,
    y: maxY - headH * 0.5,
    z: Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0,
    // PlayerRig head is 0.40 * 1.06 * 2 ~= 0.848 ft tall, centered at y = 0.66 in neck space.
    scale: (headH / 0.848) * 1.04,
  };
};

// Shared bald skullcap geometry (covers bench.glb's dark painted scalp when hair === 0).
let baldCapGeo: THREE.BufferGeometry | null = null;
const getBaldCapGeo = (): THREE.BufferGeometry => {
  if (!baldCapGeo) {
    const g = new THREE.SphereGeometry(0.425, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48);
    g.scale(0.94, 1.06, 1.01);
    g.translate(0, 0.68, -0.01);
    baldCapGeo = g;
  }
  return baldCapGeo;
};

interface BenchLookOverlay {
  group: THREE.Group;
  x: number;
  z: number;
  side: 0 | 1;
  phase: number;
  h: number;
  rank: number;
  materials: THREE.Material[];
}

/* ------------------------------------------------------------------ */
/* Custom MeshLambert shaders: 3-pose vertex morphing + RGB part mask. */
/*                                                                     */
/* Vertex attribute budget (WebGL guaranteed minimum = 16 locations):  */
/*   position(1) + normal(1) + color(1) + instanceMatrix(4)            */
/*   + aPosB(1) + aNormB(1) + aPosC(1) + aNormC(1)                     */
/*   + aColors(1) + aMeta(1) = 13 locations total on BOTH materials.   */
/*   (No uv/uv1/tangent/instanceColor; 3 RGB colors packed as 24-bit   */
/*    exact ints inside highp vec3 aColors; coach pose wB/wC live in   */
/*    aMeta.y and aMeta.w so no separate aPose attribute is needed.)   */
/* ------------------------------------------------------------------ */

interface SeatedUniforms {
  uTime: { value: number };
  uHomeHype: { value: number };
  uAwayHype: { value: number };
  uHomeAge: { value: number };
  uAwayAge: { value: number };
}

interface CoachUniforms {
  uTime: { value: number };
}

const UNPACK_COLOR_FN_GLSL = `
      vec3 benchUnpackRgb(float packed) {
        float p = packed + 0.5;
        float r = floor(p / 65536.0);
        float rem = p - r * 65536.0;
        float g = floor(rem / 256.0);
        float b = floor(rem - g * 256.0);
        vec3 s = clamp(vec3(r, g, b) / 255.0, 0.0, 1.0);
        return mix(
          s / 12.92,
          pow(max(s, vec3(0.04045)) * (1.0 / 1.055) + (0.055 / 1.055), vec3(2.4)),
          step(vec3(0.04045), s)
        );
      }
`;

const MASK_COLOR_GLSL = `
        #include <color_vertex>
        float bMaskR = color.r;
        float bMaskG = color.g;
        float bMaskB = color.b;
        float bMaskSum = clamp(bMaskR + bMaskG + bMaskB, 0.0, 1.0);
        vec3 bSkinCol = benchUnpackRgb(aColors.x);
        vec3 bTopCol = benchUnpackRgb(aColors.y);
        vec3 bBotCol = benchUnpackRgb(aColors.z);
        vec3 bOwnDark = vec3(0.026, 0.025, 0.028);
        vColor.rgb = bSkinCol * bMaskR + bTopCol * bMaskG + bBotCol * bMaskB + bOwnDark * (1.0 - bMaskSum);
`;

function createSeatedMaterial(uniforms: SeatedUniforms): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uHomeHype = uniforms.uHomeHype;
    shader.uniforms.uAwayHype = uniforms.uAwayHype;
    shader.uniforms.uHomeAge = uniforms.uHomeAge;
    shader.uniforms.uAwayAge = uniforms.uAwayAge;
    shader.vertexShader = `
      attribute vec3 aPosB;
      attribute vec3 aNormB;
      attribute vec3 aPosC;
      attribute vec3 aNormC;
      attribute vec3 aColors;
      attribute vec4 aMeta;
      uniform float uTime;
      uniform float uHomeHype;
      uniform float uAwayHype;
      uniform float uHomeAge;
      uniform float uAwayAge;
    ` + UNPACK_COLOR_FN_GLSL + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', MASK_COLOR_GLSL);
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `
        float bPhase = aMeta.x;
        float bSide = aMeta.y;
        float bH = aMeta.z;
        float bRank = aMeta.w;
        float bIsBench = step(-0.5, bSide);
        float bRawHype = mix(uAwayHype, uHomeHype, clamp(bSide, 0.0, 1.0)) * bIsBench;
        float bAge = mix(uAwayAge, uHomeAge, clamp(bSide, 0.0, 1.0));
        float bDelay = bPhase * 0.35;
        float bGate = smoothstep(bDelay, bDelay + 0.22, bAge);
        float bStand = smoothstep(bRank * 0.80, bRank * 0.80 + 0.16, bRawHype) * bGate;
        float bClap = (1.0 - bStand) * smoothstep(0.18, 0.38, bRawHype) * bGate;
        float bPeriod = 15.0 + bPhase * 25.0;
        float bBackW = smoothstep(0.32, 0.68, 0.5 + 0.5 * sin(uTime * (6.2831853 / bPeriod) + bPhase * 19.3));

        vec3 bN1 = mix(normal, aNormB, bBackW);
        vec3 bN2 = mix(bN1, aNormC, bStand);
        vec3 objectNormal = length(bN2) > 1e-4 ? normalize(bN2) : normal;
      `,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
        vec3 bPosSit = mix(position, aPosB, bBackW);
        vec3 transformed = mix(bPosSit, aPosC, bStand);

        // Keep feet at y=0 and seated hips flush on the y=1.48 cushion while preserving real height.
        float bUpperY = max(0.0, transformed.y - 1.48);
        float bYSeated = min(transformed.y, 1.48) + bUpperY * bH;
        float bYStand = transformed.y * bH;
        transformed.y = mix(bYSeated, bYStand, bStand);
        transformed.xz *= mix(1.0, bH, 0.35);

        float bTorsoW = smoothstep(1.75, 3.60, transformed.y);
        transformed.y += sin(uTime * (1.45 + bPhase * 0.55) + bPhase * 6.2831853) * 0.024 * bTorsoW;
        transformed.x += sin(uTime * (0.42 + bPhase * 0.26) + bPhase * 11.7) * 0.042 * bTorsoW;

        // Short seated claps on regular baskets; upbeat hop when standing on big plays.
        float bClapWave = abs(sin(uTime * 22.0 + bPhase * 6.2831853)) * bClap;
        transformed.y += bClapWave * 0.065 * bTorsoW;
        transformed.z += bClapWave * 0.075 * smoothstep(2.1, 4.1, transformed.y);
        transformed.y += abs(sin(uTime * 10.5 + bPhase * 6.2831853)) * 0.14 * bStand;
      `,
    );
  };
  mat.customProgramCacheKey = () => 'bench-seated-v2';
  return mat;
}

function createCoachMaterial(uniforms: CoachUniforms): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = `
      attribute vec3 aPosB;
      attribute vec3 aNormB;
      attribute vec3 aPosC;
      attribute vec3 aNormC;
      attribute vec3 aColors;
      attribute vec4 aMeta;
      uniform float uTime;
    ` + UNPACK_COLOR_FN_GLSL + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', MASK_COLOR_GLSL);
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `
        float cWb = aMeta.y;
        float cWc = aMeta.w;
        float cWa = max(0.0, 1.0 - cWb - cWc);
        vec3 cN = normal * cWa + aNormB * cWb + aNormC * cWc;
        vec3 objectNormal = length(cN) > 1e-4 ? normalize(cN) : normal;
      `,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
        float cPhase = aMeta.x;
        float cH = aMeta.z;
        vec3 transformed = position * cWa + aPosB * cWb + aPosC * cWc;
        transformed.y *= cH;
        transformed.xz *= mix(1.0, cH, 0.35);

        float cUpper = smoothstep(2.6, 5.2, transformed.y);
        transformed.y += sin(uTime * (1.55 + cPhase * 0.4) + cPhase * 6.2831853) * 0.025 * cUpper;
        transformed.x += sin(uTime * (0.55 + cPhase * 0.2) + cPhase * 9.1) * 0.035 * cUpper;
        // Subtle animated hand emphasis while shouting plays (pose C).
        transformed.y += sin(uTime * 12.0 + cPhase * 6.2831853) * 0.045 * cWc * smoothstep(3.6, 5.4, transformed.y);
      `,
    );
  };
  mat.customProgramCacheKey = () => 'bench-coach-v2';
  return mat;
}

/** Detach session-shared GLB buffers before disposing an instanced wrapper geometry. */
function disposeWrapperGeo(wrapper: THREE.BufferGeometry, sharedBase: THREE.BufferGeometry) {
  for (const name of Object.keys(sharedBase.attributes)) wrapper.deleteAttribute(name);
  wrapper.setIndex(null);
  wrapper.dispose();
}

export interface BenchProps {
  model: BenchModelGeometries;
  primary: string;
  secondary: string;
  awayPrimary?: string;
  awaySecondary?: string;
  era: EraArena;
  benches?: BenchRosterData;
  hype?: React.MutableRefObject<CrowdHype>;
  courtRef?: React.MutableRefObject<CourtState | null>;
  shadows: boolean;
}

interface CoachState {
  baseX: number;
  x: number;
  targetX: number;
  nextWalkAt: number;
  walkCycle: number;
  yaw: number;
  pose: 0 | 1 | 2;
  nextPoseAt: number;
  wB: number;
  wC: number;
  seed: number;
}

const nextRand = (s: { seed: number }) => {
  s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
  return s.seed / 4294967296;
};

export default function Bench({
  model, primary, secondary, awayPrimary, awaySecondary, era, benches, hype, courtRef, shadows,
}: BenchProps) {
  const seatedUniforms = useMemo<SeatedUniforms>(() => ({
    uTime: { value: 0 },
    uHomeHype: { value: 0 },
    uAwayHype: { value: 0 },
    uHomeAge: { value: 0 },
    uAwayAge: { value: 0 },
  }), []);
  const coachUniforms = useMemo<CoachUniforms>(() => ({ uTime: { value: 0 } }), []);

  // Build the 2 InstancedMeshes once per session model; substitutions & era changes update buffers in place.
  const built = useMemo(() => {
    const sColors = new THREE.InstancedBufferAttribute(new Float32Array(SEATED_CAPACITY * 3), 3);
    const sMeta = new THREE.InstancedBufferAttribute(new Float32Array(SEATED_CAPACITY * 4), 4);
    const seatedGeo = withInstancedAttributes(model.playerGeo, {
      aColors: sColors,
      aMeta: sMeta,
    });
    const seatedMat = createSeatedMaterial(seatedUniforms);
    const seatedMesh = new THREE.InstancedMesh(seatedGeo, seatedMat, SEATED_CAPACITY);
    seatedMesh.name = 'bench-seated';
    seatedMesh.frustumCulled = false;

    const cColors = new THREE.InstancedBufferAttribute(new Float32Array(COACH_COUNT * 3), 3);
    const cMeta = new THREE.InstancedBufferAttribute(new Float32Array(COACH_COUNT * 4), 4);
    const coachGeo = withInstancedAttributes(model.coachGeo, {
      aColors: cColors,
      aMeta: cMeta,
    });
    const coachMat = createCoachMaterial(coachUniforms);
    const coachMesh = new THREE.InstancedMesh(coachGeo, coachMat, COACH_COUNT);
    coachMesh.name = 'bench-coaches';
    coachMesh.frustumCulled = false;

    return {
      seatedMesh, seatedGeo, seatedMat, sColors, sMeta,
      coachMesh, coachGeo, coachMat, cColors, cMeta,
      headA: measurePoseHead(model.playerGeo.getAttribute('position')),
      headB: measurePoseHead(model.playerGeo.getAttribute('aPosB')),
      headC: measurePoseHead(model.playerGeo.getAttribute('aPosC')),
    };
  }, [model, seatedUniforms, coachUniforms]);

  useEffect(() => () => {
    disposeWrapperGeo(built.seatedGeo, model.playerGeo);
    built.seatedMat.dispose();
    built.seatedMesh.dispose();
    disposeWrapperGeo(built.coachGeo, model.coachGeo);
    built.coachMat.dispose();
    built.coachMesh.dispose();
  }, [built, model]);

  useEffect(() => {
    built.seatedMesh.castShadow = shadows;
    built.seatedMesh.receiveShadow = shadows;
    built.coachMesh.castShadow = shadows;
    built.coachMesh.receiveShadow = shadows;
  }, [built, shadows]);

  // Pre-allocated frame temporaries (zero per-frame allocations).
  const tmp = useMemo(() => ({
    m: new THREE.Matrix4(),
    p: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    s: new THREE.Vector3(1, 1, 1),
    cTop: new THREE.Color(),
    cBot: new THREE.Color(),
    cSkin: new THREE.Color(),
  }), []);

  // Populate / refresh per-instance attributes on mount, substitutions, team colors, or era change.
  useEffect(() => {
    const awayMain = awayPrimary ?? secondary;
    const awaySec = awaySecondary ?? '#e8eaef';
    const twoTone = era.benchAttire.warmupTwoTone;

    const homeTop = warmupTopColor(primary, new THREE.Color());
    const homeBot = warmupBottomColor(secondary, twoTone, new THREE.Color());
    const awayTop = warmupTopColor(awayMain, new THREE.Color());
    const awayBot = warmupBottomColor(awaySec, twoTone, new THREE.Color());

    const fallbackList = (prefix: string): BenchPerson[] =>
      Array.from({ length: MAX_BENCH_RESERVES }, (_, i) => ({
        id: `${prefix}_${i}`,
        skinTone: skinToneFor(undefined, i + (prefix === 'away' ? 2 : 0)),
        heightCm: DEFAULT_PLAYER_HEIGHT_CM + ((i % 3) - 1) * 5,
      }));
    const homeReserves = benches ? benches.home : fallbackList('home');
    const awayReserves = benches ? benches.away : fallbackList('away');

    const writeSeated = (
      idx: number,
      x: number,
      z: number,
      visible: boolean,
      skinHex: string,
      topCol: THREE.Color,
      botCol: THREE.Color,
      phase: number,
      side: number,
      heightCm: number,
      reactRank: number,
    ) => {
      if (visible) {
        tmp.m.makeTranslation(x, 0, z);
      } else {
        tmp.m.makeScale(0, 0, 0);
      }
      built.seatedMesh.setMatrixAt(idx, tmp.m);

      tmp.cSkin.set(skinHex);
      built.sColors.setXYZ(idx, packColor24(tmp.cSkin), packColor24(topCol), packColor24(botCol));
      built.sMeta.setXYZW(idx, phase, side, heightScaleFor(heightCm), reactRank);
    };

    // Slots 0..6: Home reserves (chairs 2..8: x = -16.7 .. -29.3).
    for (let i = 0; i < MAX_BENCH_RESERVES; i++) {
      const person = homeReserves[i];
      writeSeated(
        i,
        -12.5 - (i + 2) * 2.1,
        BENCH_Z,
        !!person,
        person?.skinTone ?? skinToneFor(undefined, i),
        homeTop,
        homeBot,
        person ? phaseFor(person.id, i) : i / MAX_BENCH_RESERVES,
        1.0,
        person?.heightCm ?? DEFAULT_PLAYER_HEIGHT_CM,
        RESERVE_REACT_RANKS[i],
      );
    }

    // Slots 7..13: Away reserves (chairs 2..8: x = +16.7 .. +29.3).
    for (let i = 0; i < MAX_BENCH_RESERVES; i++) {
      const person = awayReserves[i];
      writeSeated(
        MAX_BENCH_RESERVES + i,
        12.5 + (i + 2) * 2.1,
        BENCH_Z,
        !!person,
        person?.skinTone ?? skinToneFor(undefined, i + 2),
        awayTop,
        awayBot,
        person ? phaseFor(person.id, i + 7) : (i + 0.5) / MAX_BENCH_RESERVES,
        0.0,
        person?.heightCm ?? DEFAULT_PLAYER_HEIGHT_CM,
        RESERVE_REACT_RANKS[i],
      );
    }

    // Slots 14..15: Home seated assistants (chairs 0..1: x = -12.5, -14.6).
    for (let i = 0; i < 2; i++) {
      const slot = MAX_BENCH_RESERVES * 2 + i;
      coachGarmentColors(era, primary, i + 1, tmp.cTop, tmp.cBot);
      writeSeated(
        slot,
        -12.5 - i * 2.1,
        BENCH_Z,
        true,
        skinToneFor(`home_asst_${i}_${primary}`, i + 1),
        tmp.cTop,
        tmp.cBot,
        phaseFor(`home_asst_${i}`, slot),
        1.0,
        186 + i * 4,
        ASSISTANT_REACT_RANKS[i],
      );
    }

    // Slots 16..17: Away seated assistants (chairs 0..1: x = +12.5, +14.6).
    for (let i = 0; i < 2; i++) {
      const slot = MAX_BENCH_RESERVES * 2 + 2 + i;
      coachGarmentColors(era, awayMain, i + 2, tmp.cTop, tmp.cBot);
      writeSeated(
        slot,
        12.5 + i * 2.1,
        BENCH_Z,
        true,
        skinToneFor(`away_asst_${i}_${awayMain}`, i + 3),
        tmp.cTop,
        tmp.cBot,
        phaseFor(`away_asst_${i}`, slot),
        0.0,
        187 + i * 3,
        ASSISTANT_REACT_RANKS[i],
      );
    }

    // Slots 18..21: 4 Scorer's table officials behind the table (side = -1 -> calm, never cheers).
    tmp.cTop.set('#232836');
    tmp.cBot.set('#161922');
    for (let i = 0; i < OFFICIAL_XS.length; i++) {
      const slot = MAX_BENCH_RESERVES * 2 + 4 + i;
      writeSeated(
        slot,
        OFFICIAL_XS[i],
        OFFICIAL_Z,
        true,
        skinToneFor(`official_${i}`, i + 1),
        tmp.cTop,
        tmp.cBot,
        phaseFor(`official_${i}`, slot),
        -1.0,
        184 + (i % 3) * 3,
        1.0,
      );
    }

    built.seatedMesh.instanceMatrix.needsUpdate = true;
    built.sColors.needsUpdate = true;
    built.sMeta.needsUpdate = true;

    // 2 Standing head coaches: home (0) and away (1).
    const homeCoach = benches?.homeCoach ?? coachPersonFor(undefined, 1);
    const awayCoach = benches?.awayCoach ?? coachPersonFor(undefined, 3);
    const coachList: [BenchPerson, string, number][] = [
      [homeCoach, primary, 0],
      [awayCoach, awayMain, 2],
    ];
    for (let i = 0; i < COACH_COUNT; i++) {
      const [person, teamHex, palIdx] = coachList[i];
      tmp.cSkin.set(person.skinTone);
      coachGarmentColors(era, teamHex, palIdx, tmp.cTop, tmp.cBot);
      built.cColors.setXYZ(i, packColor24(tmp.cSkin), packColor24(tmp.cTop), packColor24(tmp.cBot));
      // Preserve live pose weights in aMeta.y (wB) and aMeta.w (wC) while updating phase & height.
      built.cMeta.setX(i, phaseFor(person.id, 100 + i));
      built.cMeta.setZ(i, heightScaleFor(person.heightCm));
    }
    built.cColors.needsUpdate = true;
    built.cMeta.needsUpdate = true;
  }, [built, benches, primary, secondary, awayPrimary, awaySecondary, era, tmp]);

  // Custom hair/headband overlays for seated reserves carrying `BenchPerson.look`
  // (in Career mode, shows the user's chosen hairstyle & headband on the bench;
  // in GM mode, nobody sets `look` so this stays empty with zero overhead).
  const lookOverlays = useMemo<BenchLookOverlay[]>(() => {
    if (!benches) return [];
    const awayMain = awayPrimary ?? secondary;
    const awaySec = awaySecondary ?? '#e8eaef';
    const out: BenchLookOverlay[] = [];

    const addSide = (list: BenchPerson[], side: 0 | 1, teamKit: { primary: string; secondary: string }) => {
      for (let i = 0; i < Math.min(MAX_BENCH_RESERVES, list.length); i++) {
        const person = list[i];
        if (!person?.look) continue;
        const resolved = resolveLookForTeam(normalizeCareerLook(person.look), teamKit);
        const group = new THREE.Group();
        const materials: THREE.Material[] = [];

        if (resolved.hairStyleIdx > 0) {
          const hGeo = getHairStyleGeo(resolved.hairStyleIdx);
          if (hGeo) {
            const hMat = new THREE.MeshLambertMaterial({ color: resolved.hairHex });
            materials.push(hMat);
            const hMesh = new THREE.Mesh(hGeo, hMat);
            hMesh.castShadow = shadows;
            group.add(hMesh);
          }
        } else {
          // Bald player: mask bench.glb's baked dark scalp with his skin tone.
          const capMat = new THREE.MeshLambertMaterial({ color: person.skinTone });
          materials.push(capMat);
          const capMesh = new THREE.Mesh(getBaldCapGeo(), capMat);
          group.add(capMesh);
        }

        if (resolved.headbandOn) {
          const hbMat = new THREE.MeshLambertMaterial({ color: resolved.headbandHex });
          materials.push(hbMat);
          const hbMesh = new THREE.Mesh(getHeadbandGeo(), hbMat);
          hbMesh.position.set(0, 0.79, 0);
          group.add(hbMesh);
        }

        const x = side === 1 ? -12.5 - (i + 2) * 2.1 : 12.5 + (i + 2) * 2.1;
        out.push({
          group,
          x,
          z: BENCH_Z,
          side,
          phase: phaseFor(person.id, side === 1 ? i : i + 7),
          h: heightScaleFor(person.heightCm),
          rank: RESERVE_REACT_RANKS[i],
          materials,
        });
      }
    };

    addSide(benches.home, 1, { primary, secondary });
    addSide(benches.away, 0, { primary: awayMain, secondary: awaySec });
    return out;
  }, [benches, primary, secondary, awayPrimary, awaySecondary, shadows]);

  useEffect(() => () => {
    lookOverlays.forEach((ov) => ov.materials.forEach((m) => m.dispose()));
  }, [lookOverlays]);

  // Mutable animation state for cheer envelopes & 2 pacing head coaches (no per-frame allocations).
  const cheerState = useRef({
    homeLastUntil: 0,
    awayLastUntil: 0,
    homeStart: 0,
    awayStart: 0,
    homeLevel: 0,
    awayLevel: 0,
  });

  const coachesRef = useRef<[CoachState, CoachState]>([
    {
      baseX: -COACH_BASE_X, x: -COACH_BASE_X, targetX: -COACH_BASE_X,
      nextWalkAt: 4.5, walkCycle: 0, yaw: 0.15, pose: 0, nextPoseAt: 7.0,
      wB: 0, wC: 0, seed: 48271,
    },
    {
      baseX: COACH_BASE_X, x: COACH_BASE_X, targetX: COACH_BASE_X,
      nextWalkAt: 6.2, walkCycle: 0, yaw: -0.15, pose: 0, nextPoseAt: 9.5,
      wB: 0, wC: 0, seed: 91733,
    },
  ]);

  useFrame(({ clock }, dt) => {
    const t = clock.getElapsedTime();
    const stepDt = Math.min(0.1, dt);
    seatedUniforms.uTime.value = t;
    coachUniforms.uTime.value = t;

    // Track per-side cheer envelopes from shared CrowdHype (~2 s stand on big baskets, shorter clap on regular).
    const h = hype?.current;
    const cs = cheerState.current;
    const now = nowS();

    if (h) {
      if (h.homeUntil > cs.homeLastUntil + 0.05) {
        cs.homeLastUntil = h.homeUntil;
        cs.homeStart = now;
      }
      if (h.awayUntil > cs.awayLastUntil + 0.05) {
        cs.awayLastUntil = h.awayUntil;
        cs.awayStart = now;
      }
    }

    const homeHold = h && h.home >= 0.7 ? 2.15 : 1.35;
    const awayHold = h && h.away >= 0.7 ? 2.15 : 1.35;
    const homeAge = now - cs.homeStart;
    const awayAge = now - cs.awayStart;
    const homeTarget = h && now < h.homeUntil && homeAge < homeHold ? h.home : 0;
    const awayTarget = h && now < h.awayUntil && awayAge < awayHold ? h.away : 0;

    const easeHype = (cur: number, target: number) => {
      const next = cur + (target - cur) * Math.min(1, stepDt * (target > cur ? 8.0 : 2.8));
      return target === 0 && next < 0.005 ? 0 : next;
    };
    cs.homeLevel = easeHype(cs.homeLevel, homeTarget);
    cs.awayLevel = easeHype(cs.awayLevel, awayTarget);

    seatedUniforms.uHomeHype.value = cs.homeLevel;
    seatedUniforms.uAwayHype.value = cs.awayLevel;
    seatedUniforms.uHomeAge.value = cs.homeLevel > 0 ? Math.max(0, homeAge) : 0;
    seatedUniforms.uAwayAge.value = cs.awayLevel > 0 ? Math.max(0, awayAge) : 0;

    // Mirror the seated shader's exact morph + cheer offsets on any bench hair overlays.
    for (let i = 0; i < lookOverlays.length; i++) {
      const ov = lookOverlays[i];
      const rawHype = ov.side === 1 ? cs.homeLevel : cs.awayLevel;
      const age = ov.side === 1 ? seatedUniforms.uHomeAge.value : seatedUniforms.uAwayAge.value;
      const delay = ov.phase * 0.35;
      const gate = smoothstep(delay, delay + 0.22, age);
      const stand = smoothstep(ov.rank * 0.80, ov.rank * 0.80 + 0.16, rawHype) * gate;
      const clap = (1 - stand) * smoothstep(0.18, 0.38, rawHype) * gate;
      const period = 15.0 + ov.phase * 25.0;
      const backW = smoothstep(0.32, 0.68, 0.5 + 0.5 * Math.sin(t * ((Math.PI * 2) / period) + ov.phase * 19.3));

      const hxSit = built.headA.x + (built.headB.x - built.headA.x) * backW;
      const hySit = built.headA.y + (built.headB.y - built.headA.y) * backW;
      const hzSit = built.headA.z + (built.headB.z - built.headA.z) * backW;
      const hsSit = built.headA.scale + (built.headB.scale - built.headA.scale) * backW;

      let hx = hxSit + (built.headC.x - hxSit) * stand;
      let hy = hySit + (built.headC.y - hySit) * stand;
      let hz = hzSit + (built.headC.z - hzSit) * stand;
      const hs = hsSit + (built.headC.scale - hsSit) * stand;

      const upperY = Math.max(0, hy - 1.48);
      const ySeated = Math.min(hy, 1.48) + upperY * ov.h;
      const yStand = hy * ov.h;
      hy = ySeated + (yStand - ySeated) * stand;
      const xzScale = 1 + (ov.h - 1) * 0.35;
      hx *= xzScale;
      hz *= xzScale;

      const torsoW = smoothstep(1.75, 3.60, hy);
      hy += Math.sin(t * (1.45 + ov.phase * 0.55) + ov.phase * Math.PI * 2) * 0.024 * torsoW;
      hx += Math.sin(t * (0.42 + ov.phase * 0.26) + ov.phase * 11.7) * 0.042 * torsoW;
      const clapWave = Math.abs(Math.sin(t * 22.0 + ov.phase * Math.PI * 2)) * clap;
      hy += clapWave * 0.065 * torsoW;
      hz += clapWave * 0.075 * smoothstep(2.1, 4.1, hy);
      hy += Math.abs(Math.sin(t * 10.5 + ov.phase * Math.PI * 2)) * 0.14 * stand;

      const headScale = hs * xzScale;
      // Place neck-space origin so head center (0, 0.66, 0) lands on (hx, hy, hz).
      ov.group.position.set(ov.x + hx, hy - 0.66 * headScale, ov.z + hz);
      ov.group.scale.setScalar(headScale);
    }

    // Update the 2 head coaches: pace within +-2.8 ft, track the ball (<= 2.5 rad/s), cycle poses every 6-14 s.
    const ball = courtRef?.current?.ball;
    const coaches = coachesRef.current;
    for (let i = 0; i < COACH_COUNT; i++) {
      const c = coaches[i];

      if (t >= c.nextWalkAt) {
        // 1-2 short steps along the coaching box without ever crossing +-3 ft.
        const delta = (nextRand(c) * 2 - 1) * COACH_PACE_LIMIT;
        c.targetX = c.baseX + delta;
        c.nextWalkAt = t + 5.5 + nextRand(c) * 7.5;
      }
      const dx = c.targetX - c.x;
      let walkBob = 0;
      if (Math.abs(dx) > 0.04) {
        const move = Math.sign(dx) * Math.min(Math.abs(dx), 2.1 * stepDt);
        c.x += move;
        c.walkCycle += Math.abs(move) * 2.6;
        walkBob = Math.abs(Math.sin(c.walkCycle)) * 0.07;
      }

      // Look toward the ball with capped angular velocity (~2.5 rad/s) within court-facing arc.
      let targetYaw = 0;
      if (ball) {
        const rawYaw = Math.atan2(ball.x - c.x, Math.max(2.0, ball.z - COACH_Z));
        targetYaw = Math.max(-1.25, Math.min(1.25, rawYaw));
      }
      const dYaw = wrapAngle(targetYaw - c.yaw);
      const maxTurn = COACH_MAX_YAW_RATE * stepDt;
      c.yaw += Math.max(-maxTurn, Math.min(maxTurn, dYaw));

      // Switch between arms crossed (0), pointing (1), and shouting/clapping (2) every 6-14 s.
      const ownCheer = i === 0 ? homeTarget : awayTarget;
      if (ownCheer >= 0.7 && c.pose !== 2) {
        c.pose = 2;
        c.nextPoseAt = t + 3.0 + nextRand(c) * 4.0;
      } else if (t >= c.nextPoseAt) {
        const roll = nextRand(c);
        c.pose = roll < 0.38 ? 0 : roll < 0.70 ? 1 : 2;
        c.nextPoseAt = t + 6.0 + nextRand(c) * 8.0;
      }

      const tgtB = c.pose === 1 ? 1 : 0;
      const tgtC = c.pose === 2 ? 1 : 0;
      const blend = Math.min(1, stepDt * 4.2);
      c.wB += (tgtB - c.wB) * blend;
      c.wC += (tgtC - c.wC) * blend;
      built.cMeta.setY(i, c.wB);
      built.cMeta.setW(i, c.wC);

      tmp.q.setFromAxisAngle(UP_AXIS, c.yaw);
      tmp.p.set(c.x, walkBob, COACH_Z);
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      built.coachMesh.setMatrixAt(i, tmp.m);
    }

    built.cMeta.needsUpdate = true;
    built.coachMesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <primitive object={built.seatedMesh} />
      <primitive object={built.coachMesh} />
      {lookOverlays.map((ov, i) => (
        <primitive key={i} object={ov.group} />
      ))}
    </>
  );
}
