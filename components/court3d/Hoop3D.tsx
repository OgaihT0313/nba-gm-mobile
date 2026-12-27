import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber/native';
import * as THREE from 'three';

import type { CourtState } from '../../services/watchDirector';
import { ERA_NOW, type EraArena } from './eraArena';
import type { QualityProfile } from './quality';
import { useDisposeOnChange } from './dispose';
import { getCachedHoopModel, loadHoopModel, type HoopModelGeometries } from './hoopModel';
import { buildNetTexture } from './textures';

const HALF_L = 47;
const BOARD_FACE = HALF_L - 4; // 43 ft from center court
export const RIM_X = 41.75;
const RIM_Y = 10;
const NET_SETTLE = 0.78;

/** Merge BufferGeometries into one draw call (disposes inputs). Handles mixed indexed/non-indexed parts. */
function mergeGeos(parts: THREE.BufferGeometry[], includeUv = false): THREE.BufferGeometry {
  const allIndexed = parts.every((g) => g.index !== null);
  const owned: THREE.BufferGeometry[] = [];
  const clean = parts.map((g) => {
    if (allIndexed || !g.index) return g;
    const nonIdx = g.toNonIndexed();
    owned.push(nonIdx);
    return nonIdx;
  });

  const posList: Float32Array[] = [];
  const normList: Float32Array[] = [];
  const uvList: Float32Array[] = [];
  let totalVerts = 0;

  for (const g of clean) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    posList.push(p.array as Float32Array);
    normList.push(n.array as Float32Array);
    if (includeUv) {
      const uv = g.getAttribute('uv');
      uvList.push(uv.array as Float32Array);
    }
    totalVerts += p.count;
  }

  const posOut = new Float32Array(totalVerts * 3);
  const normOut = new Float32Array(totalVerts * 3);
  const uvOut = includeUv ? new Float32Array(totalVerts * 2) : null;
  let off3 = 0;
  let off2 = 0;
  for (let i = 0; i < clean.length; i++) {
    posOut.set(posList[i], off3);
    normOut.set(normList[i], off3);
    off3 += posList[i].length;
    if (uvOut) {
      uvOut.set(uvList[i], off2);
      off2 += uvList[i].length;
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  if (uvOut) {
    merged.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  }

  if (allIndexed) {
    const idx: number[] = [];
    let base = 0;
    for (const g of clean) {
      const gi = g.index;
      if (gi) {
        for (let k = 0; k < gi.count; k++) idx.push(gi.getX(k) + base);
      }
      base += g.getAttribute('position').count;
    }
    merged.setIndex(idx);
  }

  for (const g of owned) g.dispose();
  for (const g of parts) g.dispose();
  return merged;
}

/** Build a cylinder segment connecting two 3D points (used by procedural net and fallback stanchion). */
function strutBetween(a: THREE.Vector3, b: THREE.Vector3, rTop: number, rBot: number, segs = 8): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const g = new THREE.CylinderGeometry(rTop, rBot, len, segs, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}

/**
 * Real 3D woven basketball net: 12 clockwise + 12 counter-clockwise helical
 * braided nylon cords with realistic waist pinch and bottom flare, merged into
 * one single BufferGeometry (1 draw call).
 */
let cachedWovenNetGeo: THREE.BufferGeometry | null = null;
function getWovenNetGeometry(): THREE.BufferGeometry {
  if (cachedWovenNetGeo) return cachedWovenNetGeo;
  const STRANDS = 12;
  const LEVELS = [
    { y: -0.02, r: 0.74 },
    { y: -0.34, r: 0.65 },
    { y: -0.68, r: 0.56 },
    { y: -1.04, r: 0.47 },
    { y: -1.36, r: 0.43 },
    { y: -1.58, r: 0.46 },
  ];
  const parts: THREE.BufferGeometry[] = [];
  const stepA = (Math.PI * 2) / STRANDS;

  for (let i = 0; i < STRANDS; i++) {
    const a0 = i * stepA;
    for (let lv = 0; lv < LEVELS.length - 1; lv++) {
      const cur = LEVELS[lv];
      const nxt = LEVELS[lv + 1];
      const dirSign = lv % 2 === 0 ? 1 : -1;
      const aCur = a0 + (lv % 2 === 0 ? 0 : stepA * 0.5);
      // Right diagonal cord
      const p1 = new THREE.Vector3(Math.cos(aCur) * cur.r, cur.y, Math.sin(aCur) * cur.r);
      const aNextR = aCur + dirSign * stepA * 0.5;
      const p2R = new THREE.Vector3(Math.cos(aNextR) * nxt.r, nxt.y, Math.sin(aNextR) * nxt.r);
      parts.push(strutBetween(p1, p2R, 0.017, 0.017, 5));

      // Left diagonal cord
      const aNextL = aCur - dirSign * stepA * 0.5;
      const p2L = new THREE.Vector3(Math.cos(aNextL) * nxt.r, nxt.y, Math.sin(aNextL) * nxt.r);
      parts.push(strutBetween(p1, p2L, 0.017, 0.017, 5));
    }
  }
  // Small white loop knots at the rim attachment points
  for (let i = 0; i < STRANDS; i++) {
    const a = i * stepA;
    const knot = new THREE.TorusGeometry(0.04, 0.014, 5, 8);
    knot.rotateY(-a);
    knot.translate(Math.cos(a) * 0.74, -0.02, Math.sin(a) * 0.74);
    parts.push(knot);
  }
  cachedWovenNetGeo = mergeGeos(parts);
  return cachedWovenNetGeo;
}

/* ------------------------------------------------------------------ */
/* Code-driven backboard glass, official lines, LEDs & shot screens.   */
/* ------------------------------------------------------------------ */

let cachedGlassGeo: THREE.BufferGeometry | null = null;
function getGlassGeometry(): THREE.BufferGeometry {
  if (cachedGlassGeo) return cachedGlassGeo;
  cachedGlassGeo = new THREE.BoxGeometry(0.11, 3.5, 6.0).translate(BOARD_FACE, 10.75, 0);
  return cachedGlassGeo;
}

/** White inner border + official 24 x 18 in shooter's square painted onto the glass face. */
let cachedBoardLinesGeo: THREE.BufferGeometry | null = null;
function getBoardLinesGeometry(): THREE.BufferGeometry {
  if (cachedBoardLinesGeo) return cachedBoardLinesGeo;
  const bx = BOARD_FACE - 0.08;
  const lines: [number, number, number, number][] = [
    // Outer white frame inset
    [12.42, 0, 0.13, 5.88], [9.08, 0, 0.13, 5.88],
    [10.75, 2.92, 3.38, 0.13], [10.75, -2.92, 3.38, 0.13],
    // Official 24x18 in shooter's square
    [11.50, 0, 0.12, 2.04], [10.00, 0, 0.12, 2.04],
    [10.75, 0.98, 1.54, 0.12], [10.75, -0.98, 1.54, 0.12],
  ];
  cachedBoardLinesGeo = mergeGeos(
    lines.map(([y, z, h, w]) => new THREE.BoxGeometry(0.025, h, w).translate(bx, y, z)),
  );
  return cachedBoardLinesGeo;
}

/** Red perimeter LED strip around the backboard glass. */
let cachedLedEdgeGeo: THREE.BufferGeometry | null = null;
function getLedEdgeGeometry(): THREE.BufferGeometry {
  if (cachedLedEdgeGeo) return cachedLedEdgeGeo;
  const t = 0.085;
  const bx = BOARD_FACE - 0.02;
  cachedLedEdgeGeo = mergeGeos([
    new THREE.BoxGeometry(0.11, t, 6.02).translate(bx, 12.5 + t / 2, 0),
    new THREE.BoxGeometry(0.11, t, 6.02).translate(bx, 9.0 - t / 2, 0),
    new THREE.BoxGeometry(0.11, 3.5 + 2 * t, t).translate(bx, 10.75, 3.0 + t / 2),
    new THREE.BoxGeometry(0.11, 3.5 + 2 * t, t).translate(bx, 10.75, -3.0 - t / 2),
  ]);
  return cachedLedEdgeGeo;
}

/** Top shot-clock LED status bar (turns bright red on violation). */
let cachedClockTopLedGeo: THREE.BufferGeometry | null = null;
function getClockTopLedGeometry(): THREE.BufferGeometry {
  if (cachedClockTopLedGeo) return cachedClockTopLedGeo;
  cachedClockTopLedGeo = new THREE.BoxGeometry(0.26, 0.10, 2.6).translate(BOARD_FACE, 14.38, 0);
  return cachedClockTopLedGeo;
}

/** Front and rear 24-second display faces merged into one draw call with UVs preserved. */
let cachedShotClockScreensGeo: THREE.BufferGeometry | null = null;
function getShotClockScreensGeometry(): THREE.BufferGeometry {
  if (cachedShotClockScreensGeo) return cachedShotClockScreensGeo;
  const front = new THREE.PlaneGeometry(2.55, 0.92)
    .rotateY(-Math.PI / 2)
    .translate(BOARD_FACE - 0.49, 13.65, 0);
  const back = new THREE.PlaneGeometry(2.55, 0.92)
    .rotateY(Math.PI / 2)
    .translate(BOARD_FACE + 0.49, 13.65, 0);
  cachedShotClockScreensGeo = mergeGeos([front, back], true);
  return cachedShotClockScreensGeo;
}

/* ------------------------------------------------------------------ */
/* Procedural fallback geometries (used while hoop.glb loads or fails).*/
/* ------------------------------------------------------------------ */

let cachedFallbackPadGeo: THREE.BufferGeometry | null = null;
function getFallbackPadGeometry(): THREE.BufferGeometry {
  if (cachedFallbackPadGeo) return cachedFallbackPadGeo;
  const baseFront = HALF_L + 2.8;
  const shape = new THREE.Shape();
  // Profile in XY (x = 0 at court-facing front pad, x = 6.2 at rear, y = 0.25..4.8)
  shape.moveTo(0.0, 0.28);
  shape.lineTo(0.0, 3.85);
  shape.quadraticCurveTo(0.02, 4.75, 0.95, 4.85);
  shape.lineTo(4.9, 4.55);
  shape.quadraticCurveTo(5.95, 4.45, 6.15, 3.55);
  shape.lineTo(6.35, 0.28);
  shape.closePath();

  const basePad = new THREE.ExtrudeGeometry(shape, {
    depth: 5.4,
    bevelEnabled: true,
    bevelThickness: 0.28,
    bevelSize: 0.24,
    bevelSegments: 4,
  });
  basePad.translate(baseFront, 0, -2.7);

  const boomPad = new THREE.BoxGeometry(5.4, 1.02, 1.06)
    .rotateZ(0.19)
    .translate(BOARD_FACE + 3.4, 11.88, 0);

  // U-shaped wrap around bottom & lower sides of the 6 ft wide backboard
  const boardBot = new THREE.BoxGeometry(0.36, 0.34, 6.32).translate(BOARD_FACE, 8.83, 0);
  const boardL = new THREE.BoxGeometry(0.36, 1.15, 0.26).translate(BOARD_FACE, 9.40, 3.06);
  const boardR = new THREE.BoxGeometry(0.36, 1.15, 0.26).translate(BOARD_FACE, 9.40, -3.06);

  cachedFallbackPadGeo = mergeGeos([basePad, boomPad, boardBot, boardL, boardR]);
  return cachedFallbackPadGeo;
}

let cachedFallbackTrimGeo: THREE.BufferGeometry | null = null;
function getFallbackTrimGeometry(): THREE.BufferGeometry {
  if (cachedFallbackTrimGeo) return cachedFallbackTrimGeo;
  const baseFront = HALF_L + 2.8;
  cachedFallbackTrimGeo = new THREE.BoxGeometry(0.10, 0.55, 5.45).translate(baseFront - 0.26, 2.35, 0);
  return cachedFallbackTrimGeo;
}

/** Merged structural dark-steel stanchion frame, boom arm, H-spider, and shot clock brackets. */
let cachedSteelFrameGeo: THREE.BufferGeometry | null = null;
function getSteelFrameGeometry(): THREE.BufferGeometry {
  if (cachedSteelFrameGeo) return cachedSteelFrameGeo;
  const bx = BOARD_FACE; // 43
  const baseFront = HALF_L + 2.8; // 49.8
  const parts: THREE.BufferGeometry[] = [
    // Heavy steel floor chassis + recessed wheel skirt under the padded base
    new THREE.BoxGeometry(6.7, 0.30, 5.8).translate(baseFront + 3.2, 0.15, 0),
    // Rear counterweight anchor feet
    new THREE.BoxGeometry(0.9, 0.26, 0.9).translate(baseFront + 5.9, 0.13, 2.5),
    new THREE.BoxGeometry(0.9, 0.26, 0.9).translate(baseFront + 5.9, 0.13, -2.5),
    new THREE.BoxGeometry(0.9, 0.26, 0.9).translate(baseFront + 0.5, 0.13, 2.5),
    new THREE.BoxGeometry(0.9, 0.26, 0.9).translate(baseFront + 0.5, 0.13, -2.5),
    // Main angled structural mast (reaches from inside base up to boom knee)
    strutBetween(new THREE.Vector3(baseFront + 3.2, 3.6, 0), new THREE.Vector3(baseFront - 0.1, 12.6, 0), 0.52, 0.62, 8),
    // Twin diagonal rear tension braces
    strutBetween(new THREE.Vector3(baseFront + 5.2, 3.8, 1.2), new THREE.Vector3(baseFront + 0.5, 11.4, 0.45), 0.14, 0.16, 8),
    strutBetween(new THREE.Vector3(baseFront + 5.2, 3.8, -1.2), new THREE.Vector3(baseFront + 0.5, 11.4, -0.45), 0.14, 0.16, 8),
    // Upper cantilever boom arm reaching cleanly to the backboard spider
    strutBetween(new THREE.Vector3(baseFront - 0.2, 12.5, 0), new THREE.Vector3(bx + 0.75, 11.2, 0), 0.42, 0.48, 8),
    // Heavy pivot elbow joint housing
    new THREE.CylinderGeometry(0.58, 0.58, 1.35, 12).rotateX(Math.PI / 2).translate(baseFront - 0.1, 12.55, 0),
    // Lower horizontal stabilizing strut into backboard mount
    strutBetween(new THREE.Vector3(baseFront + 1.4, 8.8, 0), new THREE.Vector3(bx + 0.85, 9.75, 0), 0.16, 0.18, 8),
    // Backboard H-frame steel mounting spider behind the glass
    new THREE.BoxGeometry(0.22, 3.1, 0.24).translate(bx + 0.35, 10.75, 2.35),
    new THREE.BoxGeometry(0.22, 3.1, 0.24).translate(bx + 0.35, 10.75, -2.35),
    new THREE.BoxGeometry(0.24, 0.26, 4.9).translate(bx + 0.45, 12.15, 0),
    new THREE.BoxGeometry(0.24, 0.26, 4.9).translate(bx + 0.45, 9.35, 0),
    new THREE.BoxGeometry(0.55, 1.5, 1.1).translate(bx + 0.45, 10.55, 0),
    // Shot clock twin gooseneck mounting arms above the backboard
    strutBetween(new THREE.Vector3(bx + 0.35, 12.35, 0.85), new THREE.Vector3(bx, 13.55, 0.85), 0.08, 0.09, 8),
    strutBetween(new THREE.Vector3(bx + 0.35, 12.35, -0.85), new THREE.Vector3(bx, 13.55, -0.85), 0.08, 0.09, 8),
    // Shot clock beveled black aluminum housing
    new THREE.BoxGeometry(0.95, 1.18, 2.85).translate(bx, 13.65, 0),
    new THREE.BoxGeometry(1.06, 0.14, 2.96).translate(bx, 14.28, 0),
    new THREE.BoxGeometry(1.06, 0.12, 2.96).translate(bx, 13.02, 0),
  ];
  cachedSteelFrameGeo = mergeGeos(parts);
  return cachedSteelFrameGeo;
}

/** Twin chrome hydraulic lift cylinders & polished piston rods. */
let cachedChromeGeo: THREE.BufferGeometry | null = null;
function getChromeGeometry(): THREE.BufferGeometry {
  if (cachedChromeGeo) return cachedChromeGeo;
  const baseFront = HALF_L + 2.8;
  const parts: THREE.BufferGeometry[] = [
    // Left & right hydraulic outer sleeves + polished inner piston shafts
    strutBetween(new THREE.Vector3(baseFront + 1.0, 4.1, 0.72), new THREE.Vector3(baseFront + 0.2, 8.6, 0.56), 0.14, 0.14, 10),
    strutBetween(new THREE.Vector3(baseFront + 0.2, 8.6, 0.56), new THREE.Vector3(baseFront - 0.15, 11.7, 0.44), 0.085, 0.085, 10),
    strutBetween(new THREE.Vector3(baseFront + 1.0, 4.1, -0.72), new THREE.Vector3(baseFront + 0.2, 8.6, -0.56), 0.14, 0.14, 10),
    strutBetween(new THREE.Vector3(baseFront + 0.2, 8.6, -0.56), new THREE.Vector3(baseFront - 0.15, 11.7, -0.44), 0.085, 0.085, 10),
    // Pivot hinge bolts
    new THREE.CylinderGeometry(0.14, 0.14, 1.5, 10).rotateX(Math.PI / 2).translate(baseFront - 0.1, 12.55, 0),
  ];
  cachedChromeGeo = mergeGeos(parts);
  return cachedChromeGeo;
}

/** Brushed aluminum outer frame around the 6x3.5 ft tempered glass backboard. */
let cachedAluminumFrameGeo: THREE.BufferGeometry | null = null;
function getAluminumFrameGeometry(): THREE.BufferGeometry {
  if (cachedAluminumFrameGeo) return cachedAluminumFrameGeo;
  const bx = BOARD_FACE;
  const t = 0.14;
  const d = 0.20;
  const parts = [
    new THREE.BoxGeometry(d, t, 6.24).translate(bx, 12.5 + t / 2, 0),
    new THREE.BoxGeometry(d, t, 6.24).translate(bx, 9.0 - t / 2, 0),
    new THREE.BoxGeometry(d, 3.5 + 2 * t, t).translate(bx, 10.75, 3.0 + t / 2),
    new THREE.BoxGeometry(d, 3.5 + 2 * t, t).translate(bx, 10.75, -3.0 - t / 2),
  ];
  cachedAluminumFrameGeo = mergeGeos(parts);
  return cachedAluminumFrameGeo;
}

/** Fallback breakaway rim ring, bracket, spring box, and 12 under-rim wire hooks (rim local space). */
let cachedFallbackRimGeo: THREE.BufferGeometry | null = null;
function getFallbackRimGeometry(): THREE.BufferGeometry {
  if (cachedFallbackRimGeo) return cachedFallbackRimGeo;
  const toBoard = BOARD_FACE - RIM_X; // 1.25 ft
  const arm = toBoard - 0.72;
  const parts: THREE.BufferGeometry[] = [
    // Rim ring
    new THREE.TorusGeometry(0.75, 0.056, 12, 36).rotateX(Math.PI / 2),
    // Heavy steel backboard mounting plate
    new THREE.BoxGeometry(0.11, 0.96, 1.08).translate(toBoard - 0.10, -0.22, 0),
    // Breakaway spring housing box
    new THREE.BoxGeometry(arm + 0.14, 0.24, 0.56).translate(0.70 + arm / 2, -0.06, 0),
    new THREE.CylinderGeometry(0.16, 0.16, 0.48, 10).rotateZ(Math.PI / 2).translate(toBoard - 0.44, -0.28, 0),
    // Side gusset flanges connecting ring to spring box
    new THREE.BoxGeometry(0.32, 0.12, 0.08).translate(0.84, -0.06, 0.24),
    new THREE.BoxGeometry(0.32, 0.12, 0.08).translate(0.84, -0.06, -0.24),
  ];
  // 12 welded wire net hooks under the rim
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    parts.push(
      new THREE.TorusGeometry(0.035, 0.011, 5, 8)
        .rotateY(-a)
        .translate(Math.cos(a) * 0.75, -0.055, Math.sin(a) * 0.75),
    );
  }
  cachedFallbackRimGeo = mergeGeos(parts);
  return cachedFallbackRimGeo;
}

export interface Hoop3DProps {
  side: 1 | -1;
  primary: string;
  secondary: string;
  courtRef?: React.MutableRefObject<CourtState | null>;
  shotClockMat: THREE.Material;
  violation: boolean;
  quality: QualityProfile;
  era?: EraArena;
}

export default function Hoop3D({
  side, primary, secondary, courtRef, shotClockMat, violation, quality, era = ERA_NOW,
}: Hoop3DProps) {
  const { pbr, shadows, wovenNet3D } = quality;
  const { backboardLed, clockTopLed } = era;

  // Shared GLB geometries loaded once per session; stays null on fallback while loading or on error.
  const [glb, setGlb] = useState<HoopModelGeometries | null>(() => getCachedHoopModel());
  useEffect(() => {
    if (glb) return;
    let live = true;
    void loadHoopModel().then((loaded) => {
      if (live && loaded) setGlb(loaded);
    });
    return () => {
      live = false;
    };
  }, [glb]);

  // Materials — PBR with arena envMap on Ultra/High, Lambert on Low (shared by GLB and fallback).
  const mats = useMemo(() => {
    const pad = pbr
      ? new THREE.MeshStandardMaterial({ color: primary, roughness: 0.74, metalness: 0.02, envMapIntensity: 0.42 })
      : new THREE.MeshLambertMaterial({ color: primary });
    const trim = pbr
      ? new THREE.MeshStandardMaterial({ color: secondary, roughness: 0.62, metalness: 0.04, envMapIntensity: 0.52 })
      : new THREE.MeshLambertMaterial({ color: secondary });
    const steel = pbr
      ? new THREE.MeshStandardMaterial({ color: '#2c323e', roughness: 0.42, metalness: 0.58, envMapIntensity: 1.15 })
      : new THREE.MeshLambertMaterial({ color: '#323846' });
    const chrome = pbr
      ? new THREE.MeshStandardMaterial({ color: '#dce2ec', roughness: 0.14, metalness: 0.94, envMapIntensity: 1.55 })
      : new THREE.MeshLambertMaterial({ color: '#bcc4d0' });
    const alum = pbr
      ? new THREE.MeshStandardMaterial({ color: '#b4bcc8', roughness: 0.26, metalness: 0.85, envMapIntensity: 1.3 })
      : new THREE.MeshLambertMaterial({ color: '#a2aab6' });
    const glass = pbr
      ? new THREE.MeshStandardMaterial({
          color: '#dcebf7', roughness: 0.05, metalness: 0.12,
          transparent: true, opacity: 0.24, envMapIntensity: 1.85, depthWrite: false,
        })
      : new THREE.MeshPhongMaterial({ color: '#d8e6f2', transparent: true, opacity: 0.22, shininess: 90, depthWrite: false });
    const white = new THREE.MeshBasicMaterial({ color: '#f6f7fa' });
    const rim = pbr
      ? new THREE.MeshStandardMaterial({ color: '#ff4b12', roughness: 0.28, metalness: 0.58, envMapIntensity: 1.25 })
      : new THREE.MeshLambertMaterial({ color: '#ff4f12' });
    const netMat = wovenNet3D
      ? (pbr
          ? new THREE.MeshStandardMaterial({ color: '#f4f5f7', roughness: 0.78, metalness: 0.0 })
          : new THREE.MeshLambertMaterial({ color: '#f4f5f7' }))
      : new THREE.MeshLambertMaterial({ map: buildNetTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    const ledEdge = backboardLed
      ? new THREE.MeshStandardMaterial({
          color: '#2a0605', emissive: '#ff2414', emissiveIntensity: 0.18, roughness: 0.3,
        })
      : null;
    const clockTopLedMat = clockTopLed
      ? new THREE.MeshStandardMaterial({
          color: '#2a1804', emissive: '#ffaa18', emissiveIntensity: 0.85, roughness: 0.3,
        })
      : null;
    return { pad, trim, steel, chrome, alum, glass, white, rim, netMat, ledEdge, clockTopLed: clockTopLedMat };
  }, [primary, secondary, pbr, wovenNet3D, backboardLed, clockTopLed]);
  useDisposeOnChange(mats);

  useEffect(() => {
    if (mats.ledEdge) mats.ledEdge.emissiveIntensity = violation ? 2.6 : 0.18;
    if (mats.clockTopLed) {
      mats.clockTopLed.emissive.set(violation ? '#ff2414' : '#ffaa18');
      mats.clockTopLed.emissiveIntensity = violation ? 2.4 : 0.85;
    }
  }, [violation, mats]);

  // Net mesh: real 3D woven cords on Ultra/High, classic alpha lathe on Low.
  const netMesh = useMemo(() => {
    if (wovenNet3D) {
      return new THREE.Mesh(getWovenNetGeometry(), mats.netMat);
    }
    const pts = [
      new THREE.Vector2(0.75, 0),
      new THREE.Vector2(0.66, -0.4),
      new THREE.Vector2(0.54, -0.85),
      new THREE.Vector2(0.44, -1.3),
      new THREE.Vector2(0.47, -1.55),
    ];
    return new THREE.Mesh(new THREE.LatheGeometry(pts, 20), mats.netMat);
  }, [wovenNet3D, mats.netMat]);
  // The woven geometry is cached for every hoop; only the lathe is this one's.
  useEffect(() => () => { if (!wovenNet3D) netMesh.geometry.dispose(); }, [netMesh, wovenNet3D]);

  const pivot = useMemo(() => new THREE.Group(), []);
  const ripple = useRef({ t: NET_SETTLE, lastY: 20 });
  const kick = useRef(0);

  useFrame((_, dt) => {
    const court = courtRef?.current;
    const r = ripple.current;
    if (court) {
      const b = court.ball;
      const inRing = Math.hypot(b.x - side * RIM_X, b.z) < 0.82;
      if (inRing && r.lastY > RIM_Y && b.y <= RIM_Y) r.t = 0;
      r.lastY = b.y;
      const dunker = court.players.find(
        (p) => p.action === 'dunk' && (p.actionT ?? 0) > 0.55 && Math.sign(p.x) === side,
      );
      if (dunker && kick.current < 0.2) kick.current = 1;
    }
    if (r.t < NET_SETTLE) {
      r.t += dt;
      const env = Math.max(0, 1 - r.t / NET_SETTLE);
      const k = r.t * 17;
      netMesh.scale.set(1 - 0.17 * env, 1 + 0.30 * env * Math.abs(Math.sin(k)), 1 - 0.17 * env);
      netMesh.rotation.x = 0.11 * env * Math.sin(k * 0.8);
      netMesh.rotation.z = 0.07 * env * Math.cos(k * 0.6);
    } else if (netMesh.scale.y !== 1) {
      netMesh.scale.set(1, 1, 1);
      netMesh.rotation.set(0, 0, 0);
    }
    kick.current = Math.max(0, kick.current - dt * 1.6);
    pivot.rotation.z = 0.16 * kick.current * Math.cos((1 - kick.current) * 18);
  });

  // Select GLB geometries when ready, otherwise procedural fallback (never both visible).
  const padGeo = glb ? glb.pad : getFallbackPadGeometry();
  const trimGeo = glb ? glb.trim : getFallbackTrimGeometry();
  const steelGeo = glb ? glb.steel : getSteelFrameGeometry();
  const chromeGeo = glb ? glb.chrome : getChromeGeometry();
  const alumGeo = glb ? glb.alum : getAluminumFrameGeometry();
  const rimGeo = glb ? glb.rim : getFallbackRimGeometry();

  // Build everything once for +x hoop, then mirror cleanly via rotationY = Math.PI for -x hoop.
  return (
    <group rotation={[0, side > 0 ? 0 : Math.PI, 0]}>
      {/* Team-colored vinyl stanchion base padding, boom sleeve, and bottom backboard U-pad */}
      <mesh geometry={padGeo} material={mats.pad} castShadow={shadows} receiveShadow={shadows} />
      {/* Secondary-color inlaid accent trim band */}
      <mesh geometry={trimGeo} material={mats.trim} castShadow={shadows} />
      {/* Graphite steel chassis, mast, parallelogram boom, H-spider, shot-clock housing & cable */}
      <mesh geometry={steelGeo} material={mats.steel} castShadow={shadows} receiveShadow={shadows} />
      {/* Polished chrome hydraulic lift cylinders, rods, hinge pins, and bolt heads */}
      <mesh geometry={chromeGeo} material={mats.chrome} castShadow={shadows} />
      {/* Brushed aluminum mitered U-channel backboard frame */}
      <mesh geometry={alumGeo} material={mats.alum} castShadow={shadows} />

      {/* Tempered glass backboard (code-driven) */}
      <mesh geometry={getGlassGeometry()} material={mats.glass} renderOrder={2} />
      {/* Official white inner border & 24x18 in shooter's square */}
      <mesh geometry={getBoardLinesGeometry()} material={mats.white} />
      {/* Red perimeter shot-clock violation LED strip (2003+) */}
      {mats.ledEdge ? <mesh geometry={getLedEdgeGeometry()} material={mats.ledEdge} name="shotClockEdge" /> : null}
      {/* Shot clock top LED status bar (2001+) + front & rear live display faces */}
      {mats.clockTopLed ? <mesh geometry={getClockTopLedGeometry()} material={mats.clockTopLed} /> : null}
      <mesh geometry={getShotClockScreensGeometry()} material={shotClockMat} />

      {/* Spring-loaded breakaway rim (pivots on glass face) + 3D woven net */}
      <group position={[BOARD_FACE, RIM_Y, 0]}>
        <primitive object={pivot}>
          <group position={[-(BOARD_FACE - RIM_X), 0, 0]}>
            <mesh geometry={rimGeo} material={mats.rim} castShadow={shadows} />
            <primitive object={netMesh} />
          </group>
        </primitive>
      </group>
    </group>
  );
}
