import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { loadGlb } from './glb';
import { createPainter } from './painter';
import type { Painter } from './painterTypes';
import { drawJersey, type JerseyRect } from './richTextures';
import {
  HEADBAND_TRANSFORM,
  HEAD_UV_PAD,
  buildChinstrapHalf,
  buildFullBeardHalf,
  createSkinnedHairLibrary,
  earOutline,
  getHeadRoughnessMap,
  hairFadeGroup,
  hairFadeOutV,
  hairSolidV,
  sampleHairContour,
  type SkinnedHairLibrary,
} from './skinnedHair';
import { hexToRgb } from './textures';

// Skinned basketball player body backed by assets/models/player-body.glb.
//
// The GLB is loaded once per session and cloned per player via SkeletonUtils
// (shared geometry, own skeleton, own 1024x1024 atlas texture and material).
// Poses are retargeted each frame from PlayerRig's invisible driver joints
// without per-frame allocations.

const M_TO_FT = 3.2808;
const DRIVER_HIPS_Y = 3.45;
const DRIVER_HIP_Y = 3.23;
const ATLAS_SIZE = 1024;
const BLEED = 6;

const DOWN = new THREE.Vector3(0, -1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const BONE_NAMES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'clavicle_L', 'upperarm_L', 'forearm_L', 'hand_L',
  'clavicle_R', 'upperarm_R', 'forearm_R', 'hand_R',
  'thigh_L', 'shin_L', 'foot_L',
  'thigh_R', 'shin_R', 'foot_R',
] as const;

type BoneName = (typeof BONE_NAMES)[number];
type BoneMap = Record<BoneName, THREE.Bone>;

type AtlasBox = [number, number, number, number];
type Vec2Tuple = [number, number];

interface UvAtlas {
  camisa: AtlasBox;
  bermuda: AtlasBox;
  pele: AtlasBox;
  cabeca: AtlasBox;
  meia: AtlasBox;
  tenis: AtlasBox;
  sola: AtlasBox;
}

interface FaceUv {
  eye_L: Vec2Tuple;
  eye_R: Vec2Tuple;
  brow_L: Vec2Tuple;
  brow_R: Vec2Tuple;
  mouth: Vec2Tuple;
  uv_per_m: Vec2Tuple;
}

// Fallback measurements matching assets/models/player-body.glb if extras are absent.
const DEFAULT_UV_ATLAS: UvAtlas = {
  camisa: [0.0, 0.5, 1.0, 1.0],
  bermuda: [0.01, 0.26, 0.32, 0.48],
  pele: [0.34, 0.26, 0.66, 0.48],
  cabeca: [0.68, 0.26, 0.99, 0.48],
  meia: [0.01, 0.01, 0.32, 0.23],
  tenis: [0.34, 0.01, 0.66, 0.23],
  sola: [0.68, 0.01, 0.99, 0.23],
};

const DEFAULT_FACE_UV: FaceUv = {
  eye_L: [0.85288, 0.36406],
  eye_R: [0.81712, 0.36406],
  brow_L: [0.85104, 0.38526],
  brow_R: [0.81896, 0.38526],
  mouth: [0.835, 0.3047],
  uv_per_m: [0.5413, 0.848],
};

export interface DriverJoints {
  body: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  neck: THREE.Group;
  shoulderL: THREE.Group;
  shoulderR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  wristL?: THREE.Group;
  wristR?: THREE.Group;
  hipL: THREE.Group;
  hipR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
}

export interface AccessoryGeos {
  hairStyles: (THREE.BufferGeometry | null)[];
  beardStyles: (THREE.BufferGeometry | null)[];
  headband: THREE.BufferGeometry;
  sleeve: THREE.BufferGeometry;
  foreSleeve: THREE.BufferGeometry;
  wristband: THREE.BufferGeometry;
  legSleeve: THREE.BufferGeometry;
  kneePad: THREE.BufferGeometry;
}

export interface SkinnedAppearance {
  number: number | null;
  name?: string;
  skinTone: string;
  eyeColor: string;
  hairStyleIdx: number;
  hairMat: THREE.Material;
  beardIdx: number;
  beardColor: string;
  beardMat: THREE.Material;
  headbandOn: boolean;
  headbandMat: THREE.Material;
  /** Indexed by driver side: 0 = driver L (-X -> _R), 1 = driver R (+X -> _L). */
  sleeveUpOn: [boolean, boolean];
  sleeveForeOn: [boolean, boolean];
  sleeveMat: THREE.Material;
  wristOn: [boolean, boolean];
  wristMat: THREE.Material;
  legSleeveOn: [boolean, boolean];
  kneePadOn: [boolean, boolean];
  legMat: THREE.Material;
  sockColor: string;
  shoeColor: string;
  soleColor: string;
  accentColor: string;
  bulk: number;
}

export interface SkinnedBodyInstance {
  root: THREE.Group;
  /** Standing overhead palm reach in unscaled feet (scale = 1.0), used to size dunk leaps. */
  overheadReachFt: number;
  /** Applies appearance, accessories, bulk and paints the atlas.
   *  Returns false when createPainter is unavailable (caller keeps the old rig). */
  setAppearance: (a: SkinnedAppearance) => boolean;
  /** Repaints only the atlas (used once the jersey font finishes loading). */
  repaintAtlas: (a: SkinnedAppearance) => boolean;
  /** Transfers the driver's joint rotations & hips offset onto the skeleton. */
  applyPose: (j: DriverJoints, jump: number, dt: number, snap?: boolean, tiptoe?: number) => void;
  /** World-space palm centers: right = +X (hand_L), left = -X (hand_R). */
  hands: (right: THREE.Vector3, left: THREE.Vector3) => void;
  /** Sets castShadow on the skinned mesh and all attached accessories. */
  setCastShadow: (cast: boolean) => void;
  /** Frees skeleton, atlas texture and body material; never shared geometry. */
  dispose: () => void;
}

interface PlayerBodyTemplate {
  scene: THREE.Object3D;
  uvAtlas: UvAtlas;
  faceUv: FaceUv;
  restPos: Record<BoneName, THREE.Vector3>;
  restWorldQ: Record<BoneName, THREE.Quaternion>;
  alignQ: Record<BoneName, THREE.Quaternion>;
  alignTimesRest: Record<BoneName, THREE.Quaternion>;
  hipsParentRestQ: THREE.Quaternion;
  hipsParentRestMatrix: THREE.Matrix4;
  hipsParentRestMatrixInv: THREE.Matrix4;
  restHipsYFt: number;
  legRatio: number;
  overheadReachFt: number;
  headUpAxis: 'x' | 'y' | 'z';
  heelLocalL: THREE.Vector3;
  toeLocalL: THREE.Vector3;
  heelLocalR: THREE.Vector3;
  toeLocalR: THREE.Vector3;
  palmLocalL: THREE.Vector3;
  palmLocalR: THREE.Vector3;
  /** Session-shared sculpted 3D hair library (regular + lazy headband variants). */
  hairLib: SkinnedHairLibrary;
}

/* ------------------------------------------------------------------ */
/* Extras validation helpers                                           */
/* ------------------------------------------------------------------ */

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

const asTuple4 = (v: unknown, fallback: AtlasBox): AtlasBox => {
  if (!Array.isArray(v) || v.length !== 4) return fallback;
  const [a, b, c, d] = v as unknown[];
  if (
    typeof a === 'number' && Number.isFinite(a)
    && typeof b === 'number' && Number.isFinite(b)
    && typeof c === 'number' && Number.isFinite(c)
    && typeof d === 'number' && Number.isFinite(d)
  ) {
    return [a, b, c, d];
  }
  return fallback;
};

const asTuple2 = (v: unknown, fallback: Vec2Tuple): Vec2Tuple => {
  if (!Array.isArray(v) || v.length !== 2) return fallback;
  const [a, b] = v as unknown[];
  if (typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b)) {
    return [a, b];
  }
  return fallback;
};

const readExtras = (mesh: THREE.SkinnedMesh): { uvAtlas: UvAtlas; faceUv: FaceUv } => {
  const nodeData = asRecord(mesh.userData);
  const geoData = asRecord(mesh.geometry?.userData);
  const rawAtlas = asRecord(nodeData?.uv_atlas) ?? asRecord(geoData?.uv_atlas);
  const rawFace = asRecord(nodeData?.face_uv) ?? asRecord(geoData?.face_uv);

  const uvAtlas: UvAtlas = {
    camisa: asTuple4(rawAtlas?.camisa, DEFAULT_UV_ATLAS.camisa),
    bermuda: asTuple4(rawAtlas?.bermuda, DEFAULT_UV_ATLAS.bermuda),
    pele: asTuple4(rawAtlas?.pele, DEFAULT_UV_ATLAS.pele),
    cabeca: asTuple4(rawAtlas?.cabeca, DEFAULT_UV_ATLAS.cabeca),
    meia: asTuple4(rawAtlas?.meia, DEFAULT_UV_ATLAS.meia),
    tenis: asTuple4(rawAtlas?.tenis, DEFAULT_UV_ATLAS.tenis),
    sola: asTuple4(rawAtlas?.sola, DEFAULT_UV_ATLAS.sola),
  };

  const faceUv: FaceUv = {
    eye_L: asTuple2(rawFace?.eye_L, DEFAULT_FACE_UV.eye_L),
    eye_R: asTuple2(rawFace?.eye_R, DEFAULT_FACE_UV.eye_R),
    brow_L: asTuple2(rawFace?.brow_L, DEFAULT_FACE_UV.brow_L),
    brow_R: asTuple2(rawFace?.brow_R, DEFAULT_FACE_UV.brow_R),
    mouth: asTuple2(rawFace?.mouth, DEFAULT_FACE_UV.mouth),
    uv_per_m: asTuple2(rawFace?.uv_per_m, DEFAULT_FACE_UV.uv_per_m),
  };

  return { uvAtlas, faceUv };
};

/* ------------------------------------------------------------------ */
/* Session-scoped GLB loader (retries after failure on next mount)     */
/* ------------------------------------------------------------------ */

const findSkinnedAndBones = (root: THREE.Object3D): { mesh: THREE.SkinnedMesh; bones: BoneMap } | null => {
  const meshes: THREE.SkinnedMesh[] = [];
  const found = new Map<string, THREE.Bone>();

  root.traverse((obj) => {
    if (meshes.length === 0 && (obj as THREE.SkinnedMesh).isSkinnedMesh) {
      meshes.push(obj as THREE.SkinnedMesh);
    }
    if ((obj as THREE.Bone).isBone) {
      found.set(obj.name, obj as THREE.Bone);
    }
  });

  const mesh = meshes[0];
  if (!mesh) return null;
  const bones = {} as BoneMap;
  for (const name of BONE_NAMES) {
    const b = found.get(name);
    if (!b) return null;
    bones[name] = b;
  }
  return { mesh, bones };
};

const buildTemplate = (scene: THREE.Object3D): PlayerBodyTemplate | null => {
  scene.updateMatrixWorld(true);
  const extracted = findSkinnedAndBones(scene);
  if (!extracted) return null;
  const { mesh, bones } = extracted;
  const { uvAtlas, faceUv } = readExtras(mesh);

  const restPos = {} as Record<BoneName, THREE.Vector3>;
  const restWorldQ = {} as Record<BoneName, THREE.Quaternion>;
  const alignQ = {} as Record<BoneName, THREE.Quaternion>;
  const alignTimesRest = {} as Record<BoneName, THREE.Quaternion>;

  for (const name of BONE_NAMES) {
    restPos[name] = bones[name].getWorldPosition(new THREE.Vector3());
    restWorldQ[name] = bones[name].getWorldQuaternion(new THREE.Quaternion());
    alignQ[name] = new THREE.Quaternion();
  }

  // R_align maps each limb segment's rest direction onto (0, -1, 0).
  const limbPairs: [BoneName, BoneName][] = [
    ['upperarm_L', 'forearm_L'],
    ['forearm_L', 'hand_L'],
    ['upperarm_R', 'forearm_R'],
    ['forearm_R', 'hand_R'],
    ['thigh_L', 'shin_L'],
    ['shin_L', 'foot_L'],
    ['thigh_R', 'shin_R'],
    ['shin_R', 'foot_R'],
  ];
  const dir = new THREE.Vector3();
  for (const [parentName, childName] of limbPairs) {
    dir.subVectors(restPos[childName], restPos[parentName]).normalize();
    alignQ[parentName].setFromUnitVectors(dir, DOWN);
  }
  // Hands inherit their forearm's alignment.
  alignQ.hand_L.copy(alignQ.forearm_L);
  alignQ.hand_R.copy(alignQ.forearm_R);

  for (const name of BONE_NAMES) {
    alignTimesRest[name] = alignQ[name].clone().multiply(restWorldQ[name]);
  }

  const hipsParent = bones.hips.parent;
  const hipsParentRestMatrix = hipsParent ? hipsParent.matrixWorld.clone() : new THREE.Matrix4();
  const hipsParentRestMatrixInv = hipsParentRestMatrix.clone().invert();
  const hipsParentRestQ = hipsParent
    ? hipsParent.getWorldQuaternion(new THREE.Quaternion())
    : new THREE.Quaternion();

  const restHipsYFt = restPos.hips.y * M_TO_FT;
  const restThighYFt = restPos.thigh_L.y * M_TO_FT;
  const legRatio = restThighYFt / DRIVER_HIP_Y;
  // Standing overhead reach to palm center (includes +0.35 rad clavicle lift).
  const clavLen = restPos.upperarm_L.distanceTo(restPos.clavicle_L);
  const upperLen = restPos.forearm_L.distanceTo(restPos.upperarm_L);
  const foreLen = restPos.hand_L.distanceTo(restPos.forearm_L);
  const overheadReachFt = (restPos.upperarm_L.y + clavLen * 0.30 + upperLen + foreLen + 0.085) * M_TO_FT;

  // Determine which local axis of the head bone points upward in rest pose so
  // counter-scaling body bulk leaves head height untouched.
  const headUpLocal = new THREE.Vector3(0, 1, 0).applyQuaternion(restWorldQ.head.clone().invert());
  const ax = Math.abs(headUpLocal.x);
  const ay = Math.abs(headUpLocal.y);
  const az = Math.abs(headUpLocal.z);
  const headUpAxis: 'x' | 'y' | 'z' = ay >= ax && ay >= az ? 'y' : az >= ax ? 'z' : 'x';

  // Sole contact points (heel and toe at y = 0 in rest pose) in each foot bone's local space.
  const footLocalPt = (bone: THREE.Bone, wx: number, wz: number) =>
    new THREE.Vector3(wx, 0, wz).applyMatrix4(bone.matrixWorld.clone().invert());

  const ankleL = restPos.foot_L;
  const ankleR = restPos.foot_R;
  const heelLocalL = footLocalPt(bones.foot_L, ankleL.x, ankleL.z - 0.06);
  const toeLocalL = footLocalPt(bones.foot_L, ankleL.x + 0.012, ankleL.z + 0.235);
  const heelLocalR = footLocalPt(bones.foot_R, ankleR.x, ankleR.z - 0.06);
  const toeLocalR = footLocalPt(bones.foot_R, ankleR.x - 0.012, ankleR.z + 0.235);

  // Palm centers (~8.5 cm past the wrist along the forearm axis) in hand-bone local space.
  const palmLocalFor = (forearmName: BoneName, handName: BoneName) => {
    const wrist = restPos[handName];
    const axis = wrist.clone().sub(restPos[forearmName]).normalize();
    return wrist.clone().addScaledVector(axis, 0.085).applyMatrix4(bones[handName].matrixWorld.clone().invert());
  };
  const palmLocalL = palmLocalFor('forearm_L', 'hand_L');
  const palmLocalR = palmLocalFor('forearm_R', 'hand_R');
  const hairLib = createSkinnedHairLibrary(mesh, uvAtlas.cabeca, restPos.head);

  return {
    scene,
    uvAtlas,
    faceUv,
    restPos,
    restWorldQ,
    alignQ,
    alignTimesRest,
    hipsParentRestQ,
    hipsParentRestMatrix,
    hipsParentRestMatrixInv,
    restHipsYFt,
    legRatio,
    overheadReachFt,
    headUpAxis,
    heelLocalL,
    toeLocalL,
    heelLocalR,
    toeLocalR,
    palmLocalL,
    palmLocalR,
    hairLib,
  };
};

let cachedTemplate: PlayerBodyTemplate | null = null;
let inflight: Promise<PlayerBodyTemplate | null> | null = null;
let loadWarned = false;

/**
 * Loads assets/models/player-body.glb once per session. Concurrent callers
 * share the in-flight promise. A failure logs once and clears the cache so a
 * later mount retries.
 */
export const loadPlayerBodyTemplate = (): Promise<PlayerBodyTemplate | null> => {
  if (cachedTemplate) return Promise.resolve(cachedTemplate);
  if (!inflight) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../assets/models/player-body.glb') as number;
    inflight = loadGlb(mod)
      .then((gltf) => {
        const tpl = buildTemplate(gltf.scene);
        if (!tpl) throw new Error('player-body.glb missing required bones or SkinnedMesh');
        cachedTemplate = tpl;
        return tpl;
      })
      .catch((err: unknown) => {
        inflight = null;
        if (!loadWarned) {
          loadWarned = true;
          console.warn('[SkinnedBody] failed to load player-body.glb', err);
        }
        return null;
      });
  }
  return inflight;
};

/* ------------------------------------------------------------------ */
/* 1024x1024 per-player atlas painting (top-down, flipY = false)       */
/* ------------------------------------------------------------------ */

const islandRect = (box: AtlasBox): JerseyRect => ({
  x: box[0] * ATLAS_SIZE,
  y: (1 - box[3]) * ATLAS_SIZE,
  w: (box[2] - box[0]) * ATLAS_SIZE,
  h: (box[3] - box[1]) * ATLAS_SIZE,
});

const rgbMixRgba = (hexA: string, rB: number, gB: number, bB: number, t: number, alpha = 1) => {
  const [rA, gA, bA] = hexToRgb(hexA);
  const r = Math.round(rA + (rB - rA) * t);
  const g = Math.round(gA + (gB - gA) * t);
  const b = Math.round(bA + (bB - bA) * t);
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
};

const fillPadded = (p: Painter, r: JerseyRect, color: string) => {
  p.rect(r.x - BLEED, r.y - BLEED, r.w + BLEED * 2, r.h + BLEED * 2, color);
};

const materialHex = (mat: THREE.Material, fallback: string): string => {
  if ('color' in mat && mat.color instanceof THREE.Color) {
    return `#${mat.color.getHexString(THREE.SRGBColorSpace)}`;
  }
  return fallback;
};

const hexRgba = (hex: string, alpha: number): string => {
  const [r, g, b] = hexToRgb(hex);
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
};

/**
 * Coordinate mapper for the `cabeca` island: converts (phi in degrees, v_loc)
 * into 1024x1024 canvas pixels, accounting for the 0.004 inner UV margin.
 * phi = 0 is the nose, +phi is +X, and ±180 is the nape seam.
 */
interface HeadUvMapper {
  pt: (phiDeg: number, vLoc: number) => [number, number];
  poly: (p: Painter, coords: [number, number][], color: string) => void;
  /** Draws a symmetric polygon spanning [-188..188] across the forehead (phi = 0). */
  capSymmetric: (p: Painter, lowerHalf: [number, number][], vTop: number, color: string) => void;
  /** Draws a closed symmetric polygon centered on phi = 0 from its +X half-contour. */
  frontSymmetric: (p: Painter, halfContour: [number, number][], color: string) => void;
}

const NAPE_BLEED_DEG = 188;

const makeHeadUvMapper = (box: AtlasBox): HeadUvMapper => {
  const uMin = box[0] + HEAD_UV_PAD;
  const uMax = box[2] - HEAD_UV_PAD;
  const vMin = box[1] + HEAD_UV_PAD;
  const vMax = box[3] - HEAD_UV_PAD;
  const xMin = uMin * ATLAS_SIZE;
  const xSpan = (uMax - uMin) * ATLAS_SIZE;
  const yTop = (1 - vMax) * ATLAS_SIZE;
  const yBot = (1 - vMin) * ATLAS_SIZE;
  const ySpan = yBot - yTop;

  const pt = (phiDeg: number, vLoc: number): [number, number] => [
    xMin + (0.5 + phiDeg / 360) * xSpan,
    yBot - vLoc * ySpan,
  ];

  const poly = (p: Painter, coords: [number, number][], color: string) => {
    const pts: number[] = [];
    for (const [phi, v] of coords) {
      const [x, y] = pt(phi, v);
      pts.push(x, y);
    }
    p.poly(pts, color);
  };

  const capSymmetric = (p: Painter, lowerHalf: [number, number][], vTop: number, color: string) => {
    const coords: [number, number][] = [];
    const last = lowerHalf[lowerHalf.length - 1];
    const endPhi = last[0] >= 179.9 ? NAPE_BLEED_DEG : last[0];
    // Top edge from -X nape seam to +X nape seam.
    coords.push([-endPhi, vTop], [endPhi, vTop]);
    // +X lower contour from nape back to forehead center (phi = 0).
    if (last[0] >= 179.9) coords.push([NAPE_BLEED_DEG, last[1]]);
    for (let i = lowerHalf.length - 1; i >= 0; i--) coords.push([lowerHalf[i][0], lowerHalf[i][1]]);
    // -X lower contour mirrored from forehead center out to -X nape seam.
    for (let i = 0; i < lowerHalf.length; i++) {
      if (lowerHalf[i][0] === 0) continue;
      coords.push([-lowerHalf[i][0], lowerHalf[i][1]]);
    }
    if (last[0] >= 179.9) coords.push([-NAPE_BLEED_DEG, last[1]]);
    poly(p, coords, color);
  };

  const frontSymmetric = (p: Painter, halfContour: [number, number][], color: string) => {
    const coords: [number, number][] = [];
    for (let i = 0; i < halfContour.length; i++) coords.push(halfContour[i]);
    for (let i = halfContour.length - 1; i >= 0; i--) {
      if (halfContour[i][0] === 0) continue;
      coords.push([-halfContour[i][0], halfContour[i][1]]);
    }
    poly(p, coords, color);
  };

  return { pt, poly, capSymmetric, frontSymmetric };
};

/**
 * Paints the scalp base with a continuous 16-step taper fade across forehead,
 * natural mid-ear sideburns, close ~5 mm ear arch, and rounded nape.
 * Matches the 3D hair boundary and roughnessMap contours exactly.
 */
const drawHairBase = (p: Painter, head: HeadUvMapper, hairColor: string, styleIdx: number) => {
  const group = hairFadeGroup(styleIdx);
  if (group === 0) return;

  const FADE_STEPS = 16;
  const solidPts = sampleHairContour((phi) => hairSolidV(phi, group), 60);
  const fadeOutPts = sampleHairContour((phi) => hairFadeOutV(phi, group), 60);

  let prevCum = 0;
  for (let k = 0; k < FADE_STEPS; k++) {
    const t = k / FADE_STEPS;
    const targetCum = Math.pow((k + 1) / (FADE_STEPS + 1), 1.35);
    const stepAlpha = (targetCum - prevCum) / Math.max(1e-4, 1 - prevCum);
    prevCum = targetCum;

    const layerPts: [number, number][] = solidPts.map(([phi, vSolid], idx) => [
      phi,
      fadeOutPts[idx][1] + (vSolid - fadeOutPts[idx][1]) * t,
    ]);
    head.capSymmetric(p, layerPts, 1.04, hexRgba(hairColor, stepAlpha));
  }

  // Solid crown cap over the exact 3D hair mesh footprint.
  head.capSymmetric(p, solidPts, 1.04, hairColor);
};

// Deterministic subtle hair-grain dabs strictly inside the curved full-beard contour
// so dark facial hair has natural tonal variation instead of reading as a flat solid fill.
const BEARD_GRAIN: readonly [number, number, number, number, boolean][] = [
  // [phiDeg, vLoc, rPhi, rV, lighter]
  [6, 0.09, 7, 0.020, false],   [-8, 0.11, 8, 0.022, true],
  [18, 0.09, 8, 0.020, true],   [-20, 0.10, 7, 0.018, false],
  [30, 0.13, 9, 0.024, true],   [-32, 0.14, 9, 0.024, false],
  [44, 0.18, 9, 0.026, false],  [-45, 0.19, 9, 0.024, true],
  [58, 0.23, 8, 0.026, true],   [-56, 0.24, 9, 0.026, false],
  [70, 0.29, 7, 0.026, false],  [-68, 0.30, 7, 0.026, true],
  [12, 0.24, 6, 0.012, true],   [-11, 0.24, 6, 0.012, false],
  [36, 0.20, 8, 0.022, true],   [-38, 0.21, 8, 0.022, true],
  [52, 0.16, 8, 0.022, false],  [-54, 0.17, 8, 0.022, false],
  [22, 0.075, 8, 0.016, false], [-22, 0.08, 8, 0.016, false],
  [0, 0.075, 9, 0.018, false],  [64, 0.22, 7, 0.022, true],
  [-63, 0.22, 7, 0.022, true],  [40, 0.115, 8, 0.020, false],
];

/**
 * Paints facial hair directly onto the sculpted head UV with smooth feathered
 * edges and subtle tonal depth. No oval mouth cutout is painted; lips are drawn
 * directly on top in drawFace in the same muted tone as a clean-shaven mouth.
 */
const drawBeard = (p: Painter, head: HeadUvMapper, beardColor: string, skinTone: string, beardIdx: number) => {
  const paintFeathered = (
    steps: number,
    maxOpacity: number,
    power: number,
    halfAt: (expand: number) => [number, number][],
  ) => {
    let prevCum = 0;
    for (let k = 0; k < steps; k++) {
      const expand = 1 - k / Math.max(1, steps - 1);
      const targetCum = maxOpacity * Math.pow((k + 1) / steps, power);
      const stepAlpha = (targetCum - prevCum) / Math.max(1e-4, 1 - prevCum);
      prevCum = targetCum;
      head.frontSymmetric(p, halfAt(expand), hexRgba(beardColor, stepAlpha));
    }
  };

  if (beardIdx === 1) {
    // Full NBA beard: 10-step soft fade on cheek, diagonal jaw curve, and under-chin.
    paintFeathered(10, 0.90, 1.35, buildFullBeardHalf);

    // Subtle under-chin / lower-jaw shadow kept strictly inside the curved jaw contour.
    const shadowHalfs: [number, number][][] = [
      [[0, 0.12], [26, 0.115], [48, 0.135], [64, 0.175], [70, 0.195], [60, 0.125], [42, 0.068], [20, 0.038], [0, 0.032]],
      [[0, 0.085], [24, 0.082], [44, 0.10], [56, 0.128], [42, 0.068], [20, 0.038], [0, 0.032]],
      [[0, 0.06], [22, 0.058], [36, 0.072], [20, 0.038], [0, 0.032]],
    ];
    for (const sh of shadowHalfs) {
      head.frontSymmetric(p, sh, 'rgba(0,0,0,0.055)');
    }

    // Fine low-alpha deterministic tonal grain to break up flat paint look.
    const lightTint = rgbMixRgba(skinTone, 255, 255, 255, 0.12, 0.055);
    const darkTint = 'rgba(0,0,0,0.06)';
    for (const [gPhi, gV, rPhi, rV, isLight] of BEARD_GRAIN) {
      const pts: [number, number][] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        pts.push([gPhi + Math.cos(a) * rPhi, gV + Math.sin(a) * rV]);
      }
      head.poly(p, pts, isLight ? lightTint : darkTint);
    }
  } else if (beardIdx === 2) {
    // Goatee + mustache framing the mouth (lips at |phi| <= 14.5 deg, vLoc ~ 0.176..0.208 stay clear):
    // thin mustache above the upper lip, narrow side connectors outside the mouth corners, and a rounded chin patch.
    const paintMustache = (expand: number): [number, number][] => {
      const dV = expand * 0.012;
      const dP = expand * 2.2;
      return [
        [0, 0.252 + dV],
        [8 + dP * 0.3, 0.250 + dV],
        [15 + dP * 0.7, 0.242 + dV * 0.85],
        [21.5 + dP, 0.222 + dV * 0.6],
        [21.5 + dP, 0.198 - dV * 0.45],
        [15 + dP * 0.5, 0.214 - dV * 0.35],
        [8, 0.220 - dV * 0.25],
        [0, 0.221 - dV * 0.25],
      ];
    };
    const paintChin = (expand: number): [number, number][] => {
      const dV = expand * 0.014;
      const dP = expand * 2.6;
      return [
        [0, 0.132 + dV * 0.45],
        [9 + dP * 0.3, 0.129 + dV * 0.45],
        [16.5 + dP * 0.7, 0.120 + dV * 0.45],
        [20.8 + dP, 0.104 + dV * 0.35],
        [20.2 + dP, 0.062 - dV * 0.25],
        [17.0 + dP * 0.8, 0.022 - dV * 0.55],
        [10.5 + dP * 0.5, -0.012 - dV * 0.6],
        [0, -0.022 - dV * 0.6],
      ];
    };
    const paintSideConnector = (side: 1 | -1, expand: number): [number, number][] => {
      const dIn = expand * 1.4;
      const dOut = expand * 2.2;
      const dV = expand * 0.010;
      return [
        [side * (16.4 - dIn), 0.208 + dV],
        [side * (21.6 + dOut), 0.218 + dV],
        [side * (22.0 + dOut), 0.164],
        [side * (21.2 + dOut), 0.108 - dV],
        [side * (19.6 + dOut), 0.074 - dV],
        [side * (15.4 - dIn), 0.092 - dV],
        [side * (16.8 - dIn), 0.145],
        [side * (16.6 - dIn), 0.184],
      ];
    };

    paintFeathered(8, 0.88, 1.35, paintMustache);
    paintFeathered(8, 0.90, 1.35, paintChin);
    for (const side of [1, -1] as const) {
      let prevCum = 0;
      for (let k = 0; k < 7; k++) {
        const expand = 1 - k / 6;
        const targetCum = 0.86 * Math.pow((k + 1) / 7, 1.35);
        const stepAlpha = (targetCum - prevCum) / Math.max(1e-4, 1 - prevCum);
        prevCum = targetCum;
        head.poly(p, paintSideConnector(side, expand), hexRgba(beardColor, stepAlpha));
      }
    }
    head.frontSymmetric(
      p,
      [[0, 0.068], [15, 0.056], [17.5, 0.016], [10.5, -0.018], [0, -0.022]],
      'rgba(0,0,0,0.065)',
    );
  } else if (beardIdx === 3) {
    // Chinstrap: sleek 8-step feathered jawline strip meeting the mid-ear sideburn.
    paintFeathered(8, 0.92, 1.3, buildChinstrapHalf);
  }
};

/** Keeps both ears strictly skin-colored, trimmed tightly to the actual ear mesh. */
const drawEarGuard = (p: Painter, head: HeadUvMapper, skinTone: string) => {
  for (const side of [1, -1] as const) {
    head.poly(p, earOutline(side, 1.0, 24), skinTone);
  }
};

const drawOval = (p: Painter, cx: number, cy: number, rx: number, ry: number, color: string, steps = 14) => {
  const pts: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  p.poly(pts, color);
};

const drawAlmond = (p: Painter, cx: number, cy: number, rx: number, ry: number, color: string) => {
  const pts: number[] = [];
  const steps = 14;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // Slight almond taper toward the corners for a natural eye opening.
    const pinch = 1 - 0.18 * ca * ca;
    pts.push(cx + ca * rx, cy + sa * ry * pinch);
  }
  p.poly(pts, color);
};

const drawFace = (p: Painter, face: FaceUv, a: SkinnedAppearance) => {
  const [uPerM, vPerM] = face.uv_per_m;
  const pxPerMU = uPerM * ATLAS_SIZE;
  const pxPerMV = vPerM * ATLAS_SIZE;

  const lidColor = rgbMixRgba(a.skinTone, 24, 16, 12, 0.68, 0.85);
  const browColor = rgbMixRgba(a.beardColor, 20, 14, 10, 0.12, 0.78);
  const socketShade = 'rgba(0,0,0,0.05)';

  // Eyes: ~3.0 cm wide x 1.2 cm tall, sclera + iris + pupil + subtle upper lid line.
  const eyeRx = 0.015 * pxPerMU;
  const eyeRy = 0.006 * pxPerMV;
  const irisRx = 0.0052 * pxPerMU;
  const irisRy = Math.min(eyeRy * 0.88, 0.0052 * pxPerMV);
  const pupilRx = 0.0023 * pxPerMU;
  const pupilRy = Math.min(irisRy * 0.55, 0.0023 * pxPerMV);

  const eyeCenters: Vec2Tuple[] = [face.eye_L, face.eye_R];
  for (const [eu, ev] of eyeCenters) {
    const cx = eu * ATLAS_SIZE;
    const cy = (1 - ev) * ATLAS_SIZE;
    drawOval(p, cx, cy - eyeRy * 0.25, eyeRx * 1.28, eyeRy * 1.45, socketShade, 12);
    drawAlmond(p, cx, cy, eyeRx, eyeRy, '#e6e2dc');
    drawOval(p, cx, cy, irisRx, irisRy, a.eyeColor, 12);
    drawOval(p, cx, cy, pupilRx, pupilRy, '#120e0c', 10);
    // Subtle upper lash line along the top contour of the eye.
    const lidPts = [
      cx - eyeRx * 0.96, cy - eyeRy * 0.08,
      cx - eyeRx * 0.52, cy - eyeRy * 0.88,
      cx, cy - eyeRy * 1.06,
      cx + eyeRx * 0.52, cy - eyeRy * 0.88,
      cx + eyeRx * 0.96, cy - eyeRy * 0.08,
      cx + eyeRx * 0.50, cy - eyeRy * 0.56,
      cx, cy - eyeRy * 0.72,
      cx - eyeRx * 0.50, cy - eyeRy * 0.56,
    ];
    p.poly(lidPts, lidColor);
  }

  // Eyebrows: ~3.8 cm wide x 0.58 cm tall, gently arched and slightly tapered outward.
  const browHalfW = 0.019 * pxPerMU;
  const browHalfH = 0.0029 * pxPerMV;
  const brows: [Vec2Tuple, 1 | -1][] = [
    [face.brow_L, 1],
    [face.brow_R, -1],
  ];
  for (const [[bu, bv], outerDir] of brows) {
    const cx = bu * ATLAS_SIZE;
    const cy = (1 - bv) * ATLAS_SIZE;
    const innerX = cx - outerDir * browHalfW;
    const midX = cx + outerDir * browHalfW * 0.15;
    const outerX = cx + outerDir * browHalfW;
    const archLift = browHalfH * 0.55;
    p.poly([
      innerX, cy - browHalfH * 0.75,
      midX, cy - browHalfH - archLift,
      outerX, cy - browHalfH * 0.25,
      outerX, cy + browHalfH * 0.45,
      midX, cy + browHalfH * 0.55 - archLift * 0.5,
      innerX, cy + browHalfH * 0.95,
    ], browColor);
  }

  // Mouth: discrete natural lip tone (skin darkened ~12%, no red tint) + neutral
  // parting crease (~4.5 cm wide). Painted opaque so bearded and clean-shaven mouths match.
  const mx = face.mouth[0] * ATLAS_SIZE;
  const my = (1 - face.mouth[1]) * ATLAS_SIZE;
  const mHalfW = 0.0225 * pxPerMU;
  const lipHalfH = 0.0040 * pxPerMV;
  const lipSoftEdge = rgbMixRgba(a.skinTone, 0, 0, 0, 0.12, 0.48);
  const lipTone = rgbMixRgba(a.skinTone, 0, 0, 0, 0.12, 1.0);
  const creaseColor = rgbMixRgba(a.skinTone, 0, 0, 0, 0.44, 0.62);
  const creaseH = Math.max(1.2, 0.0010 * pxPerMV);

  const lipPoly = (w: number, h: number): number[] => [
    mx - w, my,
    mx - w * 0.45, my - h * 0.85,
    mx, my - h * 0.65,
    mx + w * 0.45, my - h * 0.85,
    mx + w, my,
    mx + w * 0.50, my + h,
    mx, my + h * 1.1,
    mx - w * 0.50, my + h,
  ];
  p.poly(lipPoly(mHalfW + 1.4, lipHalfH + 1.1), lipSoftEdge);
  p.poly(lipPoly(mHalfW, lipHalfH), lipTone);

  p.poly([
    mx - mHalfW * 0.95, my,
    mx - mHalfW * 0.35, my - creaseH * 0.6,
    mx + mHalfW * 0.35, my - creaseH * 0.6,
    mx + mHalfW * 0.95, my,
    mx + mHalfW * 0.35, my + creaseH,
    mx - mHalfW * 0.35, my + creaseH,
  ], creaseColor);
};

const paintPlayerAtlas = (
  tex: THREE.DataTexture,
  tpl: PlayerBodyTemplate,
  team: { primary: string; secondary: string },
  a: SkinnedAppearance,
): boolean => {
  const p = createPainter(ATLAS_SIZE, ATLAS_SIZE);
  if (!p) return false;

  const { uvAtlas, faceUv } = tpl;

  // 1. Jersey (top half: 1024x512). Bleed hem color slightly below to avoid mip seams.
  // Back surname capped at 0.28 of jersey width so long names clear the sculpted armholes.
  const rJersey = islandRect(uvAtlas.camisa);
  p.rect(rJersey.x, rJersey.y + rJersey.h, rJersey.w, BLEED, team.secondary);
  drawJersey(p, team.primary, team.secondary, a.number, a.name, rJersey, 0.28);

  // 2. Shorts: team primary, lateral stripe at local u = 0.5, secondary hem.
  const rShorts = islandRect(uvAtlas.bermuda);
  fillPadded(p, rShorts, team.primary);
  for (let y = rShorts.y; y < rShorts.y + rShorts.h; y += 8) {
    p.rect(rShorts.x - BLEED, y, rShorts.w + BLEED * 2, 1, 'rgba(0,0,0,0.04)');
  }
  // Waistband accent (top of shorts island) and bottom hem trim.
  p.rect(rShorts.x - BLEED, rShorts.y - BLEED, rShorts.w + BLEED * 2, rShorts.h * 0.08 + BLEED, team.secondary);
  p.rect(rShorts.x - BLEED, rShorts.y + rShorts.h * 0.90, rShorts.w + BLEED * 2, rShorts.h * 0.10 + BLEED, team.secondary);
  // Outer-thigh stripe centered at u_loc = 0.5 with subtle piping.
  const stripeW = rShorts.w * 0.095;
  const stripeX = rShorts.x + rShorts.w * 0.5 - stripeW * 0.5;
  p.rect(stripeX, rShorts.y - BLEED, stripeW, rShorts.h + BLEED * 2, team.secondary);
  p.rect(stripeX - 2, rShorts.y - BLEED, 2, rShorts.h + BLEED * 2, 'rgba(255,255,255,0.68)');
  p.rect(stripeX + stripeW, rShorts.y - BLEED, 2, rShorts.h + BLEED * 2, 'rgba(255,255,255,0.68)');

  // 3. Skin (limbs & neck): flat tone with very subtle broad shading.
  const rSkin = islandRect(uvAtlas.pele);
  fillPadded(p, rSkin, a.skinTone);
  p.rect(rSkin.x - BLEED, rSkin.y - BLEED, rSkin.w + BLEED * 2, rSkin.h * 0.35 + BLEED, 'rgba(255,255,255,0.018)');
  p.rect(rSkin.x - BLEED, rSkin.y + rSkin.h * 0.65, rSkin.w + BLEED * 2, rSkin.h * 0.35 + BLEED, 'rgba(0,0,0,0.022)');

  // 4. Head: skin base, painted hair base + taper fade, painted beard, ear guard, and face.
  const rHead = islandRect(uvAtlas.cabeca);
  fillPadded(p, rHead, a.skinTone);
  p.rect(rHead.x - BLEED, rHead.y + rHead.h * 0.72, rHead.w + BLEED * 2, rHead.h * 0.28 + BLEED, 'rgba(0,0,0,0.025)');
  const headMap = makeHeadUvMapper(uvAtlas.cabeca);
  if (a.hairStyleIdx > 0) {
    const hairHex = materialHex(a.hairMat, a.beardColor);
    drawHairBase(p, headMap, hairHex, a.hairStyleIdx);
  }
  if (a.beardIdx > 0) {
    drawBeard(p, headMap, a.beardColor, a.skinTone, a.beardIdx);
  }
  drawEarGuard(p, headMap, a.skinTone);
  drawFace(p, faceUv, a);

  // 5. Socks: same rolled color with subtle athletic cuff stripes near the top.
  const rSock = islandRect(uvAtlas.meia);
  fillPadded(p, rSock, a.sockColor);
  const sockTrim = a.sockColor === '#15161a' ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.12)';
  p.rect(rSock.x - BLEED, rSock.y + rSock.h * 0.08, rSock.w + BLEED * 2, rSock.h * 0.04, sockTrim);
  p.rect(rSock.x - BLEED, rSock.y + rSock.h * 0.16, rSock.w + BLEED * 2, rSock.h * 0.05, team.primary);

  // 6. Sneakers: rolled upper color + contrasting mid-panel accent & collar lining.
  const rShoe = islandRect(uvAtlas.tenis);
  fillPadded(p, rShoe, a.shoeColor);
  p.rect(rShoe.x - BLEED, rShoe.y - BLEED, rShoe.w + BLEED * 2, rShoe.h * 0.11 + BLEED, a.accentColor);
  p.rect(rShoe.x - BLEED, rShoe.y + rShoe.h * 0.44, rShoe.w + BLEED * 2, rShoe.h * 0.14, a.accentColor);
  p.rect(rShoe.x - BLEED, rShoe.y + rShoe.h * 0.84, rShoe.w + BLEED * 2, rShoe.h * 0.16 + BLEED, 'rgba(0,0,0,0.08)');

  // 7. Sole: contrasting outsole color.
  const rSole = islandRect(uvAtlas.sola);
  fillPadded(p, rSole, a.soleColor);
  p.rect(rSole.x - BLEED, rSole.y + rSole.h * 0.70, rSole.w + BLEED * 2, rSole.h * 0.30 + BLEED, 'rgba(0,0,0,0.07)');

  const px = p.pixels();
  if (!px) return false;
  // glTF exports v_gltf = 1 - v_blender; with flipY = false, canvas row 0 (top)
  // already lands on v_gltf = 0 (jersey collar), so copy without flipping.
  (tex.image.data as Uint8Array).set(px);
  tex.needsUpdate = true;
  return true;
};

/* ------------------------------------------------------------------ */
/* Per-player skinned body instance                                    */
/* ------------------------------------------------------------------ */

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep01 = (v: number) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

// Shared scratch objects for zero-allocation retargeting inside applyPose.
const qBody = new THREE.Quaternion();
const qHips = new THREE.Quaternion();
const qSpine = new THREE.Quaternion();
const qNeck = new THREE.Quaternion();
const qSpineHalf = new THREE.Quaternion();
const qNeckHalf = new THREE.Quaternion();
const qShoulderL = new THREE.Quaternion();
const qElbowL = new THREE.Quaternion();
const qWristL = new THREE.Quaternion();
const qShoulderR = new THREE.Quaternion();
const qElbowR = new THREE.Quaternion();
const qWristR = new THREE.Quaternion();
const qHipL = new THREE.Quaternion();
const qKneeL = new THREE.Quaternion();
const qHipR = new THREE.Quaternion();
const qKneeR = new THREE.Quaternion();
const qClavLift = new THREE.Quaternion();
const qClavDriver = new THREE.Quaternion();
const qParentInv = new THREE.Quaternion();
const qTemp = new THREE.Quaternion();
const qFootShin = new THREE.Quaternion();
const qFootTarget = new THREE.Quaternion();
const qTiptoe = new THREE.Quaternion();

const wHips = new THREE.Quaternion();
const wSpine = new THREE.Quaternion();
const wChest = new THREE.Quaternion();
const wNeck = new THREE.Quaternion();
const wHead = new THREE.Quaternion();
const wClavL = new THREE.Quaternion();
const wUpperL = new THREE.Quaternion();
const wForeL = new THREE.Quaternion();
const wHandL = new THREE.Quaternion();
const wClavR = new THREE.Quaternion();
const wUpperR = new THREE.Quaternion();
const wForeR = new THREE.Quaternion();
const wHandR = new THREE.Quaternion();
const wThighL = new THREE.Quaternion();
const wShinL = new THREE.Quaternion();
const wThighR = new THREE.Quaternion();
const wShinR = new THREE.Quaternion();

const vTemp = new THREE.Vector3();
const vArmDir = new THREE.Vector3();
const vHipsPos = new THREE.Vector3();
const vSole = new THREE.Vector3();

const mHips = new THREE.Matrix4();
const mThighL = new THREE.Matrix4();
const mShinL = new THREE.Matrix4();
const mFootL = new THREE.Matrix4();
const mThighR = new THREE.Matrix4();
const mShinR = new THREE.Matrix4();
const mFootR = new THREE.Matrix4();

const setBoneFromDriver = (
  bone: THREE.Bone,
  parentWorldQ: THREE.Quaternion,
  driverQ: THREE.Quaternion,
  alignTimesRest: THREE.Quaternion,
  outWorldQ: THREE.Quaternion,
) => {
  outWorldQ.multiplyQuaternions(driverQ, alignTimesRest);
  qParentInv.copy(parentWorldQ).invert();
  bone.quaternion.multiplyQuaternions(qParentInv, outWorldQ);
};

export const createSkinnedBody = (
  tpl: PlayerBodyTemplate,
  team: { primary: string; secondary: string },
  pbr: boolean,
  geos: AccessoryGeos,
  initialCastShadow = false,
): SkinnedBodyInstance | null => {
  const clone = cloneSkinned(tpl.scene);
  const extracted = findSkinnedAndBones(clone);
  if (!extracted) return null;
  const { mesh: skinnedMesh, bones } = extracted;

  // Per-player 1024x1024 atlas DataTexture (buffer reused across substitutions).
  const atlasData = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  const atlasTex = new THREE.DataTexture(atlasData, ATLAS_SIZE, ATLAS_SIZE, THREE.RGBAFormat);
  atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.flipY = false;
  atlasTex.wrapS = THREE.ClampToEdgeWrapping;
  atlasTex.wrapT = THREE.ClampToEdgeWrapping;
  atlasTex.generateMipmaps = true;
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  atlasTex.magFilter = THREE.LinearFilter;
  atlasTex.anisotropy = 4;

  // Shared module-cached roughnessMap (1.0 * map.g -> ~0.90 on hair/beard, ~0.65 elsewhere).
  const initRoughnessMap = pbr ? getHeadRoughnessMap(tpl.uvAtlas.cabeca, tpl.faceUv, 0, 0) : null;
  const bodyMat: THREE.Material = pbr
    ? new THREE.MeshStandardMaterial({
      map: atlasTex,
      roughnessMap: initRoughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.45,
    })
    : new THREE.MeshLambertMaterial({ map: atlasTex });

  skinnedMesh.material = bodyMat;
  skinnedMesh.frustumCulled = false;

  const root = new THREE.Group();
  root.scale.setScalar(M_TO_FT);
  root.add(clone);

  // Helper to attach an accessory group aligned to model space (head) or to
  // the limb's rest axis (where local -Y points down the segment).
  const makeMount = (boneName: BoneName, alignToLimb: boolean) => {
    const g = new THREE.Group();
    g.quaternion.copy(tpl.restWorldQ[boneName]).invert();
    if (alignToLimb) {
      g.quaternion.multiply(tpl.alignQ[boneName].clone().invert());
    }
    bones[boneName].add(g);
    return g;
  };

  const headMount = makeMount('head', false);
  const upperMountR = makeMount('upperarm_R', true); // driver L (-X)
  const upperMountL = makeMount('upperarm_L', true); // driver R (+X)
  const foreMountR = makeMount('forearm_R', true);   // driver L (-X)
  const foreMountL = makeMount('forearm_L', true);   // driver R (+X)
  const shinMountR = makeMount('shin_R', true);      // driver L (-X)
  const shinMountL = makeMount('shin_L', true);      // driver R (+X)

  const accessoryMeshes: THREE.Mesh[] = [];
  const attachMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    pos: [number, number, number],
    scale: [number, number, number],
  ) => {
    const m = new THREE.Mesh(geo, bodyMat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(scale[0], scale[1], scale[2]);
    m.visible = false;
    parent.add(m);
    accessoryMeshes.push(m);
    return m;
  };

  // Head accessories: sculpted hair geometries are already in rest headMount coordinates
  // (identity transform); headband uses the exact snug HEADBAND_TRANSFORM shared with
  // headband-compressed hair variants. All 3 beard styles are painted into the head UV.
  const defaultHairGeo = tpl.hairLib.get(1, false) ?? geos.headband;
  const hairMesh = attachMesh(headMount, defaultHairGeo, [0, 0, 0], [1, 1, 1]);
  const headbandMesh = attachMesh(
    headMount,
    geos.headband,
    [HEADBAND_TRANSFORM.pos[0], HEADBAND_TRANSFORM.pos[1], HEADBAND_TRANSFORM.pos[2]],
    [HEADBAND_TRANSFORM.scale[0], HEADBAND_TRANSFORM.scale[1], HEADBAND_TRANSFORM.scale[2]],
  );
  headbandMesh.rotation.x = HEADBAND_TRANSFORM.rotX;

  // Arm accessories (index 0 = driver L / -X / _R, index 1 = driver R / +X / _L).
  const sleeveUpMeshes: [THREE.Mesh, THREE.Mesh] = [
    attachMesh(upperMountR, geos.sleeve, [0, -0.20, 0], [0.275, 0.306, 0.305]),
    attachMesh(upperMountL, geos.sleeve, [0, -0.20, 0], [0.275, 0.306, 0.305]),
  ];
  const sleeveForeMeshes: [THREE.Mesh, THREE.Mesh] = [
    attachMesh(foreMountR, geos.foreSleeve, [0, -0.125, 0], [0.290, 0.263, 0.290]),
    attachMesh(foreMountL, geos.foreSleeve, [0, -0.125, 0], [0.290, 0.263, 0.290]),
  ];
  const wristMeshes: [THREE.Mesh, THREE.Mesh] = [
    attachMesh(foreMountR, geos.wristband, [0, -0.245, 0], [0.269, 0.262, 0.269]),
    attachMesh(foreMountL, geos.wristband, [0, -0.245, 0], [0.269, 0.262, 0.269]),
  ];

  // Leg accessories (index 0 = driver L / -X / _R, index 1 = driver R / +X / _L).
  const legSleeveMeshes: [THREE.Mesh, THREE.Mesh] = [
    attachMesh(shinMountR, geos.legSleeve, [0, -0.14, -0.006], [0.372, 0.244, 0.405]),
    attachMesh(shinMountL, geos.legSleeve, [0, -0.14, -0.006], [0.372, 0.244, 0.405]),
  ];
  const kneePadMeshes: [THREE.Mesh, THREE.Mesh] = [
    attachMesh(shinMountR, geos.kneePad, [0, 0, 0.005], [0.276, 0.262, 0.291]),
    attachMesh(shinMountL, geos.kneePad, [0, 0, 0.005], [0.276, 0.262, 0.291]),
  ];

  const setCastShadow = (cast: boolean) => {
    skinnedMesh.castShadow = cast;
    skinnedMesh.receiveShadow = false;
    for (const m of accessoryMeshes) {
      m.castShadow = cast;
      m.receiveShadow = false;
    }
  };
  setCastShadow(initialCastShadow);

  // Animation smoothing state (per instance).
  let bodyBulk = 1;
  let flatWeightL = 1;
  let flatWeightR = 1;
  let groundShift = 0;
  let firstPose = true;

  const setAppearance = (a: SkinnedAppearance): boolean => {
    const painted = paintPlayerAtlas(atlasTex, tpl, team, a);
    if (!painted) return false;

    const clampedStyle = Math.max(0, Math.min(7, a.hairStyleIdx));

    // Match painted hair/beard roughness (~0.90) to the 3D hair material while
    // keeping skin/uniform roughness at ~0.65 via the module-cached roughnessMap.
    if (bodyMat instanceof THREE.MeshStandardMaterial) {
      const rMap = getHeadRoughnessMap(tpl.uvAtlas.cabeca, tpl.faceUv, clampedStyle, a.beardIdx);
      if (bodyMat.roughnessMap !== rMap) {
        bodyMat.roughnessMap = rMap;
      }
      bodyMat.roughness = 1.0;
    }

    // Sculpted hair mesh built from the rest-pose GLB head (uses lazy headband-compressed
    // variant when headbandOn is true so hair never pokes through the band).
    const hairGeo = tpl.hairLib.get(clampedStyle, a.headbandOn);
    if (hairGeo) {
      hairMesh.geometry = hairGeo;
      hairMesh.material = a.hairMat;
      hairMesh.visible = true;
    } else {
      hairMesh.visible = false;
    }

    headbandMesh.visible = a.headbandOn;
    headbandMesh.material = a.headbandMat;

    for (let k = 0; k < 2; k++) {
      sleeveUpMeshes[k].visible = a.sleeveUpOn[k];
      sleeveUpMeshes[k].material = a.sleeveMat;
      sleeveForeMeshes[k].visible = a.sleeveForeOn[k];
      sleeveForeMeshes[k].material = a.sleeveMat;
      wristMeshes[k].visible = a.wristOn[k];
      wristMeshes[k].material = a.wristMat;
      legSleeveMeshes[k].visible = a.legSleeveOn[k];
      legSleeveMeshes[k].material = a.legMat;
      kneePadMeshes[k].visible = a.kneePadOn[k];
      kneePadMeshes[k].material = a.legMat;
    }

    // Damped bulk in X/Z (half the procedural rig's effect), counter-scaled on the head.
    bodyBulk = 1 + (a.bulk - 1) * 0.5;
    root.scale.set(M_TO_FT * bodyBulk, M_TO_FT, M_TO_FT * bodyBulk);
    const invBulk = 1 / bodyBulk;
    if (tpl.headUpAxis === 'y') bones.head.scale.set(invBulk, 1, invBulk);
    else if (tpl.headUpAxis === 'z') bones.head.scale.set(invBulk, invBulk, 1);
    else bones.head.scale.set(1, invBulk, invBulk);

    return true;
  };

  const repaintAtlas = (a: SkinnedAppearance): boolean => paintPlayerAtlas(atlasTex, tpl, team, a);

  const applyPose = (j: DriverJoints, jump: number, dt: number, snap = false, tiptoe = 0) => {
    // 1. Driver orientations in root space (pure quaternion chain, zero allocations).
    qBody.copy(j.body.quaternion);
    qHips.multiplyQuaternions(qBody, j.hips.quaternion);
    qSpine.multiplyQuaternions(qHips, j.spine.quaternion);
    qNeck.multiplyQuaternions(qSpine, j.neck.quaternion);
    qSpineHalf.copy(qHips).slerp(qSpine, 0.5);
    qNeckHalf.copy(qSpine).slerp(qNeck, 0.5);

    // Geometric side mapping: driver L (-X) -> GLB _R; driver R (+X) -> GLB _L.
    qShoulderL.multiplyQuaternions(qSpine, j.shoulderL.quaternion);
    qElbowL.multiplyQuaternions(qShoulderL, j.elbowL.quaternion);
    if (j.wristL) qWristL.multiplyQuaternions(qElbowL, j.wristL.quaternion);
    else qWristL.copy(qElbowL);
    qShoulderR.multiplyQuaternions(qSpine, j.shoulderR.quaternion);
    qElbowR.multiplyQuaternions(qShoulderR, j.elbowR.quaternion);
    if (j.wristR) qWristR.multiplyQuaternions(qElbowR, j.wristR.quaternion);
    else qWristR.copy(qElbowR);
    qHipL.multiplyQuaternions(qHips, j.hipL.quaternion);
    qKneeL.multiplyQuaternions(qHipL, j.kneeL.quaternion);
    qHipR.multiplyQuaternions(qHips, j.hipR.quaternion);
    qKneeR.multiplyQuaternions(qHipR, j.kneeR.quaternion);

    // 2. Spine & head chain (parent -> child).
    setBoneFromDriver(bones.hips, tpl.hipsParentRestQ, qHips, tpl.alignTimesRest.hips, wHips);
    setBoneFromDriver(bones.spine, wHips, qSpineHalf, tpl.alignTimesRest.spine, wSpine);
    setBoneFromDriver(bones.chest, wSpine, qSpine, tpl.alignTimesRest.chest, wChest);
    setBoneFromDriver(bones.neck, wChest, qNeckHalf, tpl.alignTimesRest.neck, wNeck);
    setBoneFromDriver(bones.head, wNeck, qNeck, tpl.alignTimesRest.head, wHead);

    // 3. Arms + clavicle lift (up to 0.35 rad as the upper arm rises past horizontal).
    qTemp.copy(qSpine).invert().multiply(qShoulderR);
    vArmDir.set(0, -1, 0).applyQuaternion(qTemp);
    qClavLift.setFromAxisAngle(AXIS_Z, 0.35 * smoothstep01(vArmDir.y));
    qClavDriver.multiplyQuaternions(qSpine, qClavLift);
    setBoneFromDriver(bones.clavicle_L, wChest, qClavDriver, tpl.alignTimesRest.clavicle_L, wClavL);
    setBoneFromDriver(bones.upperarm_L, wClavL, qShoulderR, tpl.alignTimesRest.upperarm_L, wUpperL);
    setBoneFromDriver(bones.forearm_L, wUpperL, qElbowR, tpl.alignTimesRest.forearm_L, wForeL);
    setBoneFromDriver(bones.hand_L, wForeL, qWristR, tpl.alignTimesRest.hand_L, wHandL);

    qTemp.copy(qSpine).invert().multiply(qShoulderL);
    vArmDir.set(0, -1, 0).applyQuaternion(qTemp);
    qClavLift.setFromAxisAngle(AXIS_Z, -0.35 * smoothstep01(vArmDir.y));
    qClavDriver.multiplyQuaternions(qSpine, qClavLift);
    setBoneFromDriver(bones.clavicle_R, wChest, qClavDriver, tpl.alignTimesRest.clavicle_R, wClavR);
    setBoneFromDriver(bones.upperarm_R, wClavR, qShoulderL, tpl.alignTimesRest.upperarm_R, wUpperR);
    setBoneFromDriver(bones.forearm_R, wUpperR, qElbowL, tpl.alignTimesRest.forearm_R, wForeR);
    setBoneFromDriver(bones.hand_R, wForeR, qWristL, tpl.alignTimesRest.hand_R, wHandR);

    // 4. Thighs & shins.
    setBoneFromDriver(bones.thigh_L, wHips, qHipR, tpl.alignTimesRest.thigh_L, wThighL);
    setBoneFromDriver(bones.shin_L, wThighL, qKneeR, tpl.alignTimesRest.shin_L, wShinL);
    setBoneFromDriver(bones.thigh_R, wHips, qHipL, tpl.alignTimesRest.thigh_R, wThighR);
    setBoneFromDriver(bones.shin_R, wThighR, qKneeL, tpl.alignTimesRest.shin_R, wShinR);

    // 5. Hips position from driver (bodyY, bodyZ, bank, lateral sway). Keep bodyZ in
    // unscaled local feet (like jump) so rim-hang / dunk reach lands on the exact rim edge.
    vHipsPos.copy(j.hips.position).applyQuaternion(qBody).add(j.body.position);
    const dxFt = vHipsPos.x * tpl.legRatio;
    const dzFt = vHipsPos.z;
    const dyNonJump = vHipsPos.y - DRIVER_HIPS_Y - jump;
    const hipsYFt = tpl.restHipsYFt + dyNonJump * tpl.legRatio + jump;
    vHipsPos
      .set(dxFt / (M_TO_FT * bodyBulk), hipsYFt / M_TO_FT, tpl.restPos.hips.z + dzFt / (M_TO_FT * bodyBulk))
      .applyMatrix4(tpl.hipsParentRestMatrixInv);
    bones.hips.position.copy(vHipsPos);

    // 6. Leg forward kinematics to measure ankle heights and smoothly level planted feet.
    bones.hips.updateMatrix();
    mHips.multiplyMatrices(tpl.hipsParentRestMatrix, bones.hips.matrix);

    bones.thigh_L.updateMatrix();
    mThighL.multiplyMatrices(mHips, bones.thigh_L.matrix);
    bones.shin_L.updateMatrix();
    mShinL.multiplyMatrices(mThighL, bones.shin_L.matrix);
    const ankleYL = vTemp.copy(bones.foot_L.position).applyMatrix4(mShinL).y * M_TO_FT;

    bones.thigh_R.updateMatrix();
    mThighR.multiplyMatrices(mHips, bones.thigh_R.matrix);
    bones.shin_R.updateMatrix();
    mShinR.multiplyMatrices(mThighR, bones.shin_R.matrix);
    const ankleYR = vTemp.copy(bones.foot_R.position).applyMatrix4(mShinR).y * M_TO_FT;

    const minAnkleY = Math.min(ankleYL, ankleYR);
    const airFactor = smoothstep01(jump / 0.45);
    const tip = clamp01(tiptoe);
    const targetFlatL = (1 - airFactor) * (1 - tip) * (1 - smoothstep01((ankleYL - minAnkleY - 0.08) / 0.42));
    const targetFlatR = (1 - airFactor) * (1 - tip) * (1 - smoothstep01((ankleYR - minAnkleY - 0.08) / 0.42));
    const footAlpha = snap || firstPose ? 1 : 1 - Math.exp(-16 * dt);
    flatWeightL += (targetFlatL - flatWeightL) * footAlpha;
    flatWeightR += (targetFlatR - flatWeightR) * footAlpha;

    // Plantar-flex feet slightly when rising on tiptoes (free throw, jump === 0):
    // grounding then anchors the toes at y = 0 and lifts the heels cleanly.
    qTiptoe.setFromAxisAngle(AXIS_X, 0.38 * tip);

    qFootShin.multiplyQuaternions(qKneeR, qTiptoe).multiply(tpl.alignTimesRest.foot_L);
    qFootTarget.copy(qFootShin).slerp(tpl.restWorldQ.foot_L, flatWeightL);
    qParentInv.copy(wShinL).invert();
    bones.foot_L.quaternion.multiplyQuaternions(qParentInv, qFootTarget);

    qFootShin.multiplyQuaternions(qKneeL, qTiptoe).multiply(tpl.alignTimesRest.foot_R);
    qFootTarget.copy(qFootShin).slerp(tpl.restWorldQ.foot_R, flatWeightR);
    qParentInv.copy(wShinR).invert();
    bones.foot_R.quaternion.multiplyQuaternions(qParentInv, qFootTarget);

    // 7. Floor grounding: on the ground anchor lowest sole to y = 0; in the air
    // preserve hip/hand height so tucked knees during a dunk or rim hang do not
    // pull the hands down below the rim.
    bones.foot_L.updateMatrix();
    mFootL.multiplyMatrices(mShinL, bones.foot_L.matrix);
    bones.foot_R.updateMatrix();
    mFootR.multiplyMatrices(mShinR, bones.foot_R.matrix);

    const yHL = vSole.copy(tpl.heelLocalL).applyMatrix4(mFootL).y * M_TO_FT;
    const yTL = vSole.copy(tpl.toeLocalL).applyMatrix4(mFootL).y * M_TO_FT;
    const yHR = vSole.copy(tpl.heelLocalR).applyMatrix4(mFootR).y * M_TO_FT;
    const yTR = vSole.copy(tpl.toeLocalR).applyMatrix4(mFootR).y * M_TO_FT;
    const minSoleY = Math.min(yHL, yTL, yHR, yTR);

    const neededShift = (1 - airFactor) * (jump - minSoleY) + airFactor * Math.max(0, -minSoleY);
    const floorMin = (1 - airFactor) * jump;
    if (snap || firstPose) {
      groundShift = neededShift;
    } else {
      const rate = neededShift > groundShift ? 34 : 20;
      groundShift += (neededShift - groundShift) * (1 - Math.exp(-rate * dt));
      // Prevent soles from dipping below the floor on sudden knee extensions.
      if (minSoleY + groundShift < floorMin - 0.03) {
        groundShift = floorMin - minSoleY - 0.03;
      }
    }
    root.position.y = groundShift;
    firstPose = false;
  };

  const hands = (right: THREE.Vector3, left: THREE.Vector3) => {
    // Caller calls root.updateMatrixWorld(true) before reading; right = +X (hand_L).
    right.copy(tpl.palmLocalL).applyMatrix4(bones.hand_L.matrixWorld);
    left.copy(tpl.palmLocalR).applyMatrix4(bones.hand_R.matrixWorld);
  };

  const dispose = () => {
    skinnedMesh.skeleton.dispose();
    atlasTex.dispose();
    bodyMat.dispose();
  };

  return {
    root,
    overheadReachFt: tpl.overheadReachFt,
    setAppearance,
    repaintAtlas,
    applyPose,
    hands,
    setCastShadow,
    dispose,
  };
};
