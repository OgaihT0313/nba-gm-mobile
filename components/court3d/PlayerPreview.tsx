import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  GestureResponderEvent,
  PanResponder,
  Platform,
  Text,
  View,
  type AppStateStatus,
} from 'react-native';
import { Canvas, useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';

import type { CareerLook } from '../../services/career/careerLook';
import { COLORS, FONT } from '../../src/theme/tokens';
import { buildArenaEnvMap } from './arenaEnv';
import { useDisposeOnChange } from './dispose';
import { ERA_NOW } from './eraArena';
import { onPacedFrame } from './framePacer';
import { loadPainterFont } from './painter';
import { createRig, type Rig, type RigPlayer } from './PlayerRig';
import { defaultQuality3D, QUALITY_PROFILES, type QualityProfile } from './quality';
import { buildFloorPbrMaps, buildShadowTexture, hexToRgb } from './textures';

export type PreviewFocus = 'face' | 'body' | 'uniform' | 'shoes' | 'card';

export interface PlayerPreviewProps {
  name: string;
  number: number;
  heightCm: number;
  weightKg: number;
  skinTone: string;
  look: CareerLook;
  focus: PreviewFocus;
  /** Real team uniform colors (defaults to neutral PREVIEW_KIT). */
  kit?: { primary: string; secondary: string };
  /** Pauses the 3D frame pacer when false. Defaults to true. */
  active?: boolean;
  /** Optional HUD overlay rendered over the preview (e.g. player label badge). */
  children?: React.ReactNode;
}

/** Neutral white/green kit used before the player is drafted by a franchise. */
export const PREVIEW_KIT = { primary: '#F3F1EC', secondary: '#147A42' } as const;

const PREVIEW_FOV = 32;
const BASE_HEIGHT_CM = 196;
const CAM_GLIDE_S = 0.4;
const RETURN_DELAY_MS = 2000;
const CM_PER_FT = 30.48;

// Oversized studio backdrop so no aspect ratio (portrait, landscape, ultrawide PC)
// ever exposes a background plane edge.
const BACKDROP_W_FT = 44;
const BACKDROP_H_FT = 28;
const BACKDROP_CENTER_Y = 7.5;
const BACKDROP_Z = -5.8;

const RULER_W_FT = 6.2;
const RULER_H_FT = 8.6;
const RULER_Z = -0.85;
const FULL_CAM_Y = 2.75;
const FULL_CAM_TARGET_Y = 2.45;
const FULL_CAM_DIST = 19.6;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smoothstep = (t: number) => t * t * (3 - 2 * t);

const hash2 = (x: number, y: number) => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

/** Fast 256x256 maple studio floor blending smoothly into the studio backdrop. */
const buildPreviewFloorTexture = (): THREE.DataTexture => {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const wood = hexToRgb('#d4aa75');
  const outer = hexToRgb('#232e2c');
  const STRIPS = 16;
  const STRIP_H = S / STRIPS;
  const BOARD_W = 64;

  for (let y = 0; y < S; y++) {
    const strip = Math.floor(y / STRIP_H);
    const dy = y - strip * STRIP_H;
    const stripSeam = dy === 0;
    const stagger = Math.floor(hash2(strip, 17) * BOARD_W);
    const ny = (y / S) * 2 - 1;
    for (let x = 0; x < S; x++) {
      const nx = (x / S) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const bx = (x + stagger) % BOARD_W;
      const board = Math.floor((x + stagger) / BOARD_W);
      const tone = 0.90 + hash2(strip, board) * 0.18;
      const grain = Math.sin(x * 0.12 + hash2(board, strip) * 20) * 0.03;
      const seam = stripSeam || bx === 0 ? 0.85 : 1;
      const lit = (tone + grain) * seam;

      const lineGlow = Math.abs(dist - 0.36) < 0.012 ? 0.24 : 0;
      const spot = Math.max(0, 1 - Math.pow(dist / 0.95, 2.0));
      const pool = 0.92 + 0.22 * Math.exp(-dist * dist * 2.4);

      const wr = Math.min(255, (wood[0] * lit + 245 * lineGlow) * pool);
      const wg = Math.min(255, (wood[1] * lit + 242 * lineGlow) * pool);
      const wb = Math.min(255, (wood[2] * lit + 235 * lineGlow) * pool);

      const i = (y * S + x) * 4;
      data[i] = Math.round(outer[0] + (wr - outer[0]) * spot);
      data[i + 1] = Math.round(outer[1] + (wg - outer[1]) * spot);
      data[i + 2] = Math.round(outer[2] + (wb - outer[2]) * spot);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
};

/** Bright studio backdrop behind head and shoulders (#7d948c center fading to slate corners). */
const buildBackdropTexture = (): THREE.DataTexture => {
  const W = 256;
  const H = 256;
  const data = new Uint8Array(W * H * 4);
  const edge = hexToRgb('#1c2428');
  const mid = hexToRgb('#586d66');
  const core = hexToRgb('#7d948c');

  const yBottom = BACKDROP_CENTER_Y - BACKDROP_H_FT / 2;

  for (let row = 0; row < H; row++) {
    const v = (row + 0.5) / H;
    const yFt = yBottom + v * BACKDROP_H_FT;
    for (let col = 0; col < W; col++) {
      const u = (col + 0.5) / W;
      const xFt = (u - 0.5) * BACKDROP_W_FT;

      // Wide studio halo centered right behind the player's head and shoulders
      // so black hair on dark skin always holds a crisp silhouette.
      const dxCore = xFt / 6.2;
      const dyCore = (yFt - 4.6) / 4.8;
      const gCore = Math.exp(-(dxCore * dxCore + dyCore * dyCore) * 0.65);

      const dxMid = xFt / 11.5;
      const dyMid = (yFt - 4.0) / 8.8;
      const gMid = Math.exp(-(dxMid * dxMid + dyMid * dyMid) * 0.58);

      const rMid = edge[0] + (mid[0] - edge[0]) * gMid;
      const gMidC = edge[1] + (mid[1] - edge[1]) * gMid;
      const bMid = edge[2] + (mid[2] - edge[2]) * gMid;

      const r = rMid + (core[0] - rMid) * gCore;
      const gr = gMidC + (core[1] - gMidC) * gCore;
      const b = bMid + (core[2] - bMid) * gCore;

      const idx = (row * W + col) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(gr)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

/** 5x7 crisp bitmap glyphs for readable height ruler labels on the left side. */
const RULER_GLYPHS: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  'm': ['00000', '00000', '11010', '10101', '10101', '10101', '10001'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

const stampRulerText = (
  data: Uint8Array,
  W: number,
  H: number,
  text: string,
  x0: number,
  bottomRow: number,
  scale: number,
) => {
  const chH = 7 * scale;
  const topRow = bottomRow + chH - 1;
  const drawPass = (ox: number, oy: number, r: number, gC: number, b: number, a: number) => {
    let cx = x0 + ox;
    for (const ch of text) {
      const g = RULER_GLYPHS[ch];
      if (g) {
        for (let gy = 0; gy < 7; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            if (g[gy][gx] !== '1') continue;
            for (let sy = 0; sy < scale; sy++) {
              const row = topRow + oy - (gy * scale + sy);
              if (row < 0 || row >= H) continue;
              for (let sx = 0; sx < scale; sx++) {
                const col = cx + gx * scale + sx;
                if (col < 0 || col >= W) continue;
                const idx = (row * W + col) * 4;
                data[idx] = r;
                data[idx + 1] = gC;
                data[idx + 2] = b;
                data[idx + 3] = a;
              }
            }
          }
        }
        cx += (ch === ',' || ch === ' ' ? 4 : 6) * scale;
      }
    }
  };
  // Soft dark drop-shadow behind bright crisp glyphs so numbers pop cleanly over any backdrop tone.
  drawPass(2, -2, 16, 22, 24, 175);
  drawPass(0, 0, 248, 247, 242, 245);
};

/** Transparent height ruler texture shown ONLY on the Corpo tab: large clean labels ABOVE each line. */
const buildHeightRulerTexture = (): THREE.DataTexture => {
  const W = 512;
  const H = 512;
  const data = new Uint8Array(W * H * 4);

  const marks: { cm: number; major: boolean; label?: string }[] = [
    { cm: 180, major: true, label: '1,80m' },
    { cm: 190, major: false },
    { cm: 200, major: true, label: '2,00m' },
    { cm: 210, major: false },
    { cm: 220, major: true, label: '2,20m' },
  ];

  for (const m of marks) {
    // Compensate perspective parallax between player (z = 0) and ruler (z = RULER_Z)
    // from the Corpo camera so each mark aligns cleanly with the player's height.
    const yPlayerFt = m.cm / CM_PER_FT;
    const yFt = FULL_CAM_Y + (yPlayerFt - FULL_CAM_Y) * ((FULL_CAM_DIST - RULER_Z) / FULL_CAM_DIST);
    const row = Math.round((yFt / RULER_H_FT) * H);
    if (row < 2 || row >= H - 30) continue;
    const lineAlpha = m.major ? 125 : 48;
    const thick = m.major ? 2 : 1;
    // Stops well before the right edge so no line passes behind the "Sortear" button.
    const xStart = 14;
    const xEnd = Math.round(W * 0.78);
    for (let dy = 0; dy < thick; dy++) {
      const r = row + dy;
      for (let col = xStart; col < xEnd; col++) {
        const fadeRight = Math.min(1, (xEnd - col) / 48);
        const idx = (r * W + col) * 4;
        data[idx] = 243;
        data[idx + 1] = 241;
        data[idx + 2] = 236;
        data[idx + 3] = Math.round(lineAlpha * fadeRight);
      }
    }
    if (m.label) {
      // Positioned strictly ABOVE the line (row + 7) so the line never strikes through the digits.
      stampRulerText(data, W, H, m.label, 14, row + 7, 3);
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
};

/** Drives the preview canvas from the shared 60 Hz pacer, pausing when backgrounded. */
function PreviewFrameDriver({ active }: { active: boolean }) {
  const advance = useThree((s) => s.advance);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    if (!active) return;
    clock.autoStart = false;
    let started = false;
    return onPacedFrame((t) => {
      const now = t / 1000;
      if (!started || now - clock.elapsedTime > 0.25) {
        clock.elapsedTime = now - 1 / 60;
        started = true;
      }
      advance(now);
    }, 1);
  }, [active, advance, clock]);
  return null;
}

function PreviewEnvironment({
  profile,
  kit,
}: {
  profile: QualityProfile;
  kit: { primary: string; secondary: string };
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    gl.toneMapping = profile.pbr ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    gl.toneMappingExposure = profile.pbr ? 1.08 : 1.04;
  }, [gl, profile.pbr]);

  useEffect(() => {
    if (!profile.envMap) {
      scene.environment = null;
      return;
    }
    const rt = buildArenaEnvMap(gl, kit.primary, kit.secondary, ERA_NOW.env);
    const env = rt?.texture ?? null;
    scene.environment = env;
    return () => {
      if (env && scene.environment === env) scene.environment = null;
      rt?.dispose();
    };
  }, [gl, scene, profile.envMap, kit.primary, kit.secondary]);

  return null;
}

interface CamGoal {
  pos: [number, number, number];
  target: [number, number, number];
}

const goalForFocus = (focus: PreviewFocus, bodyScale: number, aspect: number): CamGoal => {
  const narrowScale = aspect < 0.68 ? 0.68 / Math.max(0.42, aspect) : 1;
  if (focus === 'face') {
    // Chest up: head occupies ~35% of frame height, clearly below the top buttons.
    const d = 5.0 * bodyScale * Math.min(1.22, narrowScale);
    return { pos: [0, 5.82 * bodyScale, d], target: [0, 5.72 * bodyScale, 0] };
  }
  if (focus === 'card') {
    // Mid-thigh up for Hoje and Story cards: head close to the top, jersey number
    // centered well above the bottom Fôlego bar across 188x318, 164x294, 388x384 and 352x238.
    const cardNarrow = aspect < 0.64 ? 0.64 / Math.max(0.48, aspect) : 1;
    const d = 8.0 * bodyScale * Math.min(1.18, cardNarrow);
    return { pos: [0, 4.72 * bodyScale, d], target: [0, 4.62 * bodyScale, 0] };
  }
  if (focus === 'shoes') {
    // Knees down: large, centered, slight 3/4 angle to show sneaker profile & sole.
    const d = 4.65 * bodyScale * Math.min(1.22, narrowScale);
    return { pos: [1.45 * bodyScale, 1.05 * bodyScale, d], target: [0, 0.82 * bodyScale, 0.1] };
  }
  // Both 'body' and 'uniform' share the exact same full-body camera: raised in the frame
  // so feet stay cleanly above the bottom-left name badge in portrait, landscape and PC,
  // and fixed world scale so 1,83 m vs 2,20 m reads clearly against the left ruler.
  const d = FULL_CAM_DIST * narrowScale;
  return { pos: [0, FULL_CAM_Y, d], target: [0, FULL_CAM_TARGET_Y, 0] };
};

interface InteractionRef {
  yaw: number;
  dragging: boolean;
  lastInteractAt: number;
}

function PreviewScene({
  playerInfo,
  focus,
  heightCm,
  kit,
  profile,
  interactionRef,
  onModelReady,
}: {
  playerInfo: RigPlayer;
  focus: PreviewFocus;
  heightCm: number;
  kit: { primary: string; secondary: string };
  profile: QualityProfile;
  interactionRef: React.MutableRefObject<InteractionRef>;
  onModelReady: () => void;
}) {
  const gl = useThree((s) => s.gl);
  const bodyScale = Math.max(0.85, Math.min(1.16, heightCm / BASE_HEIGHT_CM));

  useEffect(() => {
    void loadPainterFont();
  }, []);

  const shadowMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: buildShadowTexture(),
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    [],
  );
  useDisposeOnChange(shadowMat);

  const floorAsset = useMemo(() => {
    const map = buildPreviewFloorTexture();
    map.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
    if (!profile.pbr) return { map, mat: new THREE.MeshLambertMaterial({ map }) };
    const maps = profile.floorMaps ? buildFloorPbrMaps() : null;
    const mat = new THREE.MeshStandardMaterial({
      map,
      normalMap: maps?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.14, 0.14),
      roughnessMap: maps?.roughnessMap ?? null,
      roughness: maps ? 0.92 : 0.36,
      metalness: 0.03,
      envMapIntensity: 0.6,
    });
    return { map, mat };
  }, [gl, profile.pbr, profile.floorMaps]);
  // Dispose only our own floor texture and material, never the module-cached PBR maps.
  useEffect(() => () => {
    floorAsset.map.dispose();
    floorAsset.mat.dispose();
  }, [floorAsset]);

  const backdropMat = useMemo(() => {
    const map = buildBackdropTexture();
    return new THREE.MeshBasicMaterial({ map, toneMapped: false });
  }, []);
  useDisposeOnChange(backdropMat);

  const rulerMat = useMemo(() => {
    const map = buildHeightRulerTexture();
    return new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
  }, []);
  useDisposeOnChange(rulerMat);

  const onModelReadyRef = useRef(onModelReady);
  onModelReadyRef.current = onModelReady;

  const rig = useMemo<Rig>(
    () =>
      createRig(kit, shadowMat, profile.pbr, false, {
        waitForSkinned: true,
        onModelStatus: () => onModelReadyRef.current(),
      }),
    [kit, shadowMat, profile.pbr],
  );
  useEffect(() => () => rig.dispose(), [rig]);

  const turnGroup = useMemo(() => {
    const g = new THREE.Group();
    g.add(rig.root);
    return g;
  }, [rig]);

  // Update the existing rig in place whenever any look/body/jersey choice changes.
  useEffect(() => {
    rig.setPlayer('career_preview', playerInfo);
  }, [rig, playerInfo]);

  const camAnim = useRef({
    inited: false,
    key: '',
    t: 1,
    fromPos: new THREE.Vector3(0, FULL_CAM_Y, FULL_CAM_DIST),
    fromTarget: new THREE.Vector3(0, FULL_CAM_TARGET_Y, 0),
    toPos: new THREE.Vector3(0, FULL_CAM_Y, FULL_CAM_DIST),
    toTarget: new THREE.Vector3(0, FULL_CAM_TARGET_Y, 0),
    curPos: new THREE.Vector3(0, FULL_CAM_Y, FULL_CAM_DIST),
    curTarget: new THREE.Vector3(0, FULL_CAM_TARGET_Y, 0),
  });
  const simTime = useRef(0);
  const firstPose = useRef(true);
  const idleBall = useMemo(() => ({ x: 0, y: 5.8, z: 40, inFlight: false }), []);

  useFrame(({ camera, size }, rawDt) => {
    const dt = Math.min(0.08, Math.max(1 / 240, rawDt));
    simTime.current += dt;

    // Gentle auto-return to front ~2 s after drag or arrow-key rotation.
    const inter = interactionRef.current;
    if (!inter.dragging && Date.now() - inter.lastInteractAt >= RETURN_DELAY_MS) {
      inter.yaw = wrapAngle(inter.yaw);
      if (Math.abs(inter.yaw) > 0.002) {
        inter.yaw *= Math.exp(-2.8 * dt);
        if (Math.abs(inter.yaw) < 0.002) inter.yaw = 0;
      }
    }
    turnGroup.rotation.y = inter.yaw;

    idleBall.y = 5.85 * bodyScale;
    rig.update({
      x: 0,
      z: 0,
      rotY: 0,
      dt,
      time: simTime.current,
      hasBall: false,
      onOffense: true,
      ball: idleBall,
      snap: firstPose.current,
      action: 'idle',
      previewRelaxed: true,
    });
    firstPose.current = false;

    // Camera transition (~400 ms smooth glide on tab changes).
    const aspect = size.width / Math.max(1, size.height);
    const goal = goalForFocus(focus, bodyScale, aspect);
    const goalKey = `${focus}:${focus === 'face' || focus === 'shoes' || focus === 'card' ? bodyScale.toFixed(3) : '0'}:${Math.round(aspect * 20)}`;
    const ca = camAnim.current;
    if (!ca.inited) {
      ca.inited = true;
      ca.key = goalKey;
      ca.t = 1;
      ca.curPos.set(...goal.pos);
      ca.curTarget.set(...goal.target);
      ca.toPos.copy(ca.curPos);
      ca.toTarget.copy(ca.curTarget);
    } else if (goalKey !== ca.key) {
      ca.key = goalKey;
      ca.fromPos.copy(ca.curPos);
      ca.fromTarget.copy(ca.curTarget);
      ca.toPos.set(...goal.pos);
      ca.toTarget.set(...goal.target);
      ca.t = 0;
    }

    if (ca.t < 1) {
      ca.t = Math.min(1, ca.t + dt / CAM_GLIDE_S);
      const e = smoothstep(ca.t);
      ca.curPos.lerpVectors(ca.fromPos, ca.toPos, e);
      ca.curTarget.lerpVectors(ca.fromTarget, ca.toTarget, e);
    }

    camera.position.copy(ca.curPos);
    camera.lookAt(ca.curTarget);
  });

  return (
    <>
      <PreviewEnvironment profile={profile} kit={kit} />
      {/* Bright studio lighting: strong frontal key, soft fill, and dual rim lights to outline dark hair and shoulders. */}
      <hemisphereLight args={['#f2f7ff', '#705a46', profile.pbr ? 0.96 : 0.86]} />
      <ambientLight intensity={profile.pbr ? 0.42 : 0.46} color="#dce6f5" />
      <directionalLight position={[4, 9, 18]} intensity={profile.pbr ? 1.55 : 2.25} color="#fff9f0" />
      <directionalLight position={[-10, 7, 14]} intensity={profile.pbr ? 0.6 : 0.95} color="#eaf2ff" />
      <directionalLight position={[-7, 10, -10]} intensity={profile.pbr ? 2.35 : 1.7} color="#e8f3ff" />
      <directionalLight position={[7, 10, -10]} intensity={profile.pbr ? 2.1 : 1.5} color="#fff1dc" />

      {/* Simple court floor extending comfortably beyond the view */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} material={floorAsset.mat}>
        <planeGeometry args={[28, 28]} />
      </mesh>
      {/* Oversized studio backdrop covering 100% of every viewport ratio */}
      <mesh position={[0, BACKDROP_CENTER_Y, BACKDROP_Z]} material={backdropMat}>
        <planeGeometry args={[BACKDROP_W_FT, BACKDROP_H_FT]} />
      </mesh>
      {/* Height reference lines shown only on the Corpo tab */}
      <mesh position={[0, RULER_H_FT / 2, RULER_Z]} material={rulerMat} visible={focus === 'body'}>
        <planeGeometry args={[RULER_W_FT, RULER_H_FT]} />
      </mesh>
      <primitive object={turnGroup} />
    </>
  );
}

class PreviewErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.warn('[PlayerPreview] 3D preview error', err);
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

const detectWebGL = (): boolean => {
  if (Platform.OS !== 'web') return true;
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
};

const PlayerPreview: React.FC<PlayerPreviewProps> = ({
  name,
  number,
  heightCm,
  weightKg,
  skinTone,
  look,
  focus,
  kit,
  active = true,
  children,
}) => {
  const profile = QUALITY_PROFILES[defaultQuality3D()];
  const renderScale = Platform.OS === 'web' ? 1 : profile.nativeRenderScale;
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [webglLost, setWebglLost] = useState(() => !detectWebGL());
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [docVisible, setDocVisible] = useState(() => (
    Platform.OS !== 'web' || typeof document === 'undefined' ? true : !document.hidden
  ));
  const [modelReady, setModelReady] = useState(false);
  const [showLoading, setShowLoading] = useState(false);

  const kitPrimary = kit?.primary ?? PREVIEW_KIT.primary;
  const kitSecondary = kit?.secondary ?? PREVIEW_KIT.secondary;
  const resolvedKit = useMemo(
    () => ({ primary: kitPrimary, secondary: kitSecondary }),
    [kitPrimary, kitSecondary],
  );

  // Only show "Carregando" if the 3D body takes longer than ~1 s to become ready.
  useEffect(() => {
    if (modelReady || webglLost) {
      setShowLoading(false);
      return;
    }
    const t = setTimeout(() => setShowLoading(true), 1000);
    return () => clearTimeout(t);
  }, [modelReady, webglLost]);

  useEffect(() => {
    const onChange = (state: AppStateStatus) => setAppActive(state === 'active');
    const sub = AppState.addEventListener('change', onChange);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onVis = () => setDocVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const interactionRef = useRef<InteractionRef>({ yaw: 0, dragging: false, lastInteractAt: 0 });
  const lastX = useRef(0);

  // PC keyboard rotation (ArrowLeft / ArrowRight), ignored while typing in an input.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') {
        interactionRef.current.yaw -= 0.35;
        interactionRef.current.lastInteractAt = Date.now();
      } else if (e.key === 'ArrowRight') {
        interactionRef.current.yaw += 0.35;
        interactionRef.current.lastInteractAt = Date.now();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, gs) => Math.abs(gs.dx) > 4 && Math.abs(gs.dx) > Math.abs(gs.dy) * 0.75,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          interactionRef.current.dragging = true;
          interactionRef.current.lastInteractAt = Date.now();
          lastX.current = e.nativeEvent.pageX;
        },
        onPanResponderMove: (e: GestureResponderEvent) => {
          const x = e.nativeEvent.pageX;
          const dx = x - lastX.current;
          lastX.current = x;
          interactionRef.current.yaw += dx * 0.012;
          interactionRef.current.lastInteractAt = Date.now();
        },
        onPanResponderRelease: () => {
          interactionRef.current.dragging = false;
          interactionRef.current.lastInteractAt = Date.now();
        },
        onPanResponderTerminate: () => {
          interactionRef.current.dragging = false;
          interactionRef.current.lastInteractAt = Date.now();
        },
      }),
    [],
  );

  const playerInfo = useMemo<RigPlayer>(
    () => ({
      number,
      name: name.trim() || undefined,
      heightCm,
      weightKg,
      skinTone,
      look,
    }),
    [number, name, heightCm, weightKg, skinTone, look],
  );

  const fallback = (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: COLORS.lineStrong,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        gap: 6,
      }}
    >
      <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text, textTransform: 'uppercase', textAlign: 'center' }}>
        Prévia 3D indisponível
      </Text>
      <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.muted, textAlign: 'center' }}>
        Não foi possível iniciar o WebGL aqui. Você pode montar seu jogador normalmente.
      </Text>
    </View>
  );

  return (
    <View
      style={{ flex: 1, overflow: 'hidden', backgroundColor: '#1c2428' }}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        const h = Math.round(e.nativeEvent.layout.height);
        setBox((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
      }}
      {...responder.panHandlers}
    >
      {webglLost ? (
        fallback
      ) : box && box.w > 0 && box.h > 0 ? (
        <PreviewErrorBoundary fallback={fallback}>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              width: box.w * renderScale,
              height: box.h * renderScale,
              left: (box.w * (1 - renderScale)) / 2,
              top: (box.h * (1 - renderScale)) / 2,
              transform: [{ scale: 1 / renderScale }],
            }}
          >
            <Canvas
              frameloop="never"
              pointerEvents="none"
              camera={{ fov: PREVIEW_FOV, near: 0.2, far: 120 }}
              style={{ flex: 1 }}
              onCreated={({ gl }) => {
                const canvas = (gl as unknown as { domElement?: HTMLCanvasElement }).domElement;
                canvas?.addEventListener?.('webglcontextlost', () => setWebglLost(true), { once: true });
              }}
            >
              <PreviewFrameDriver active={active && appActive && docVisible} />
              <color attach="background" args={['#1c2428']} />
              <PreviewScene
                playerInfo={playerInfo}
                focus={focus}
                heightCm={heightCm}
                kit={resolvedKit}
                profile={profile}
                interactionRef={interactionRef}
                onModelReady={() => setModelReady(true)}
              />
            </Canvas>
          </View>
        </PreviewErrorBoundary>
      ) : null}
      {showLoading && !modelReady && !webglLost ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: 'rgba(11,11,13,0.72)',
            }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 1, color: '#F3F1EC', textTransform: 'uppercase' }}>
              Carregando
            </Text>
          </View>
        </View>
      ) : null}
      {children}
    </View>
  );
};

export default PlayerPreview;
