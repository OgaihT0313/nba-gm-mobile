import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GestureResponderEvent, PanResponder, Platform, View } from 'react-native';
import { Canvas, useFrame, useThree } from '@react-three/fiber/native';
import * as THREE from 'three';

import type { CourtState } from '../../services/watchDirector';
import {
  computeMomentCamera,
  momentAnchorWorld,
  momentFovForAspect,
  type MomentShotSpec,
} from '../../services/career/momentCamera';
import EraTVPass from './EraTVFilter';
import Arena, { RIM_X, type CrowdHype, type JumboData, type ScoreboardData } from './Arena';
import { buildArenaEnvMap } from './arenaEnv';
import type { BenchPerson, BenchRosterData } from './benchRoster';
import { useDisposeOnChange } from './dispose';
import { eraArenaFor, type EraArena } from './eraArena';
import { onPacedFrame } from './framePacer';
import { freeThrowBallState, type FreeThrowBallOut } from './actionPoses';
import { createRig, dribblePhase, pushDribblePhase, type Rig, type RigPlayer } from './PlayerRig';
import { loadPainterFont, painterReady } from './painter';
import SkinnedSpike, { SPIKE_ENABLED, SpikeOverlay } from './SkinnedSpike';
import { defaultQuality3D, QUALITY_PROFILES, type Quality3D, type QualityProfile } from './quality';
import { buildApronDecal, buildCenterDecal } from './richTextures';
import { buildBallTexture, buildFloorPbrMaps, buildFloorTexture, buildShadowTexture, hexToRgb, FLOOR_L, FLOOR_W } from './textures';

export type { ScoreboardData, CrowdHype, JumboData, Quality3D, BenchPerson, BenchRosterData, MomentShotSpec };

/** What the court hears: the ball off the floor, a sneaker on it. */
export type CourtSound = 'bounce' | 'squeak';

// The 3D "Assistir ao Jogo" court, rendered natively through expo-gl by React
// Three Fiber.
//
// Rebuilt from the original prototype (a port of quadra-3d.html: cylinder
// dolls, one-pixel GL lines, flat brown floor, grey boxes for stands). What it
// draws now:
//   - hardwood with the court PAINTED into it (textures.ts): strips, two-inch
//     lines, the lane and apron in the home colors, the tricode at center;
//   - an arena around it (Arena.tsx): a full bowl of seated fans, courtside LED
//     ribbons, the scorer's table and benches, a center-hung scoreboard, real
//     baskets with glass, a net and a shot clock;
//   - ten jointed players (PlayerRig.ts) who run, defend, dribble and go up for
//     shots, in their team's jersey with their own number;
//   - a pebbled ball with seams, and a soft contact shadow under every body.
//
// Budget is a mid-range Android phone: every texture is computed once, repeated
// things are instanced, and there are no real-time shadow maps or
// post-processing -- contact shadows and lighting carry the depth instead.
//
// WHAT THE COMPONENT DOES NOT DO: decide anything. Where the ten players are
// and where the ball is comes entirely from services/watchDirector.ts. This
// file is a renderer.

export interface TeamVisual {
  primary: string;
  secondary: string;
}

/** Per-Era-Group visual touch (see src/theme/eraVisuals.ts): the wood tone. */
export interface Court3DVisual {
  floorColor?: string;
}

/** Fixed broadcast-style framings. `iso` free-orbits; the others hold an
 * angle the way a broadcast camera does, easing back after a drag. */
export type CameraView = 'iso' | 'tv' | 'close' | 'overhead' | 'behind_basket';

interface CameraPreset {
  angle: number;
  elev: number;
  dist: number;
  autoRotate: boolean;
  /** How hard this framing tracks the ball, 0 = locked on center court. */
  follow: number;
  /** Look-at height. The close camera aims at chest height, not the floor. */
  targetY?: number;
  /** Cut to this framing (and away from it) instead of easing: the replay. */
  instant?: boolean;
  /** For the riding framings (lag set): feet of court the lens keeps on each
   *  side of the action across the screen, widening the lens on a narrow
   *  (upright) screen. Absent: the base lens. */
  halfWidth?: number;
  /** Fraction of the gap to the ball the camera still has left after one
   * second -- small is snappy. The wide shots drift; the close one has to
   * stay on the play or it films an empty floor. */
  lag?: number;
  /** Lock onto ball handler and shooter/rim (close & replay) rather than the
   * ten-body centroid. Kept separate from `lag` so broadcast presets can tune
   * smoothing without twitching on passes. */
  actionTrack?: boolean;
  /** Explicit z-axis follow factor; overrides the default portrait/action curve. */
  zFollow?: number;
  /** Smoothly biases x toward the rim in the ball's half so the attacked basket
   * is already framed as play enters the frontcourt, with zero turnover snap. */
  leadRim?: number;
  /** Optional vertical FOV clamp overriding [BASE_FOV, 60] (used by landscape TV). */
  minFov?: number;
  maxFov?: number;
}

const CAMERA_PRESETS: Record<CameraView, CameraPreset> = {
  iso: { angle: 0.62, elev: 0.46, dist: 108, autoRotate: true, follow: 0.35 },
  // From up in the near stands, above the back row: the bowl's last row sits
  // ~27 ft up and ~75 ft out, so the camera clears it rather than filming the
  // back of the crowd's heads (seen at 0.3 elev: fans covered half the court).
  tv: { angle: Math.PI / 2, elev: 0.45, dist: 98, autoRotate: false, follow: 0.62 },
  // High, but not straight down: the scoreboard hangs over center court at
  // ~62 ft, and a vertical camera looks at the court through it. At 54° the
  // line of sight passes the scoreboard ~40 ft off its edge.
  overhead: { angle: Math.PI / 2, elev: 0.95, dist: 105, autoRotate: false, follow: 0.15 },
  // The tight sideline camera that rides the ball -- the one that shows the
  // players as players rather than as a formation.
  // On a phone held upright the base lens at 46 ft showed ~7 ft either side
  // of the ball: one player and a half (seen 2026-10-13, "MUITO perto"). It
  // sits further back now and keeps ~11 ft either side in frame.
  // Still too close (2026-10-17, "a câmera perto é muito perto"): ~17 ft
  // either side now, the ball handler and the two men nearest him, between
  // the old close shot and the TV's 24.
  close: { angle: Math.PI / 2 - 0.2, elev: 0.33, dist: 70, autoRotate: false, follow: 1, targetY: 4, lag: 0.02, halfWidth: 17, actionTrack: true },
  // A touch off the axis, like the broadcast baseline camera: dead-on, the
  // near stanchion's arm runs straight up the middle of the frame.
  behind_basket: { angle: Math.PI - 0.16, elev: 0.3, dist: 118, autoRotate: false, follow: 0.75 },
};

// Phone landscape TV framing (height < 500, width > height): closer sideline
// broadcast at ~27° vfov on 832x384 (25°-30° across landscape aspects), staying
// above the bowl rows (groundUnder) with the attacked basket framed on entry.
const TV_LANDSCAPE_PRESET: CameraPreset = {
  angle: Math.PI / 2,
  elev: 0.32,
  dist: 54,
  autoRotate: false,
  follow: 1,
  zFollow: 0.32,
  targetY: 4,
  lag: 0.14,
  halfWidth: 28.1,
  minFov: 25,
  maxFov: 30,
  leadRim: 0.22,
};

// Phone landscape close framing: ~20 ft either side against the TV's 28. The
// shared `close` preset is sized for an upright phone, and on a wide screen it
// showed more court than the TV did (Galaxy A57, 2026-12-27).
const CLOSE_LANDSCAPE_PRESET: CameraPreset = {
  angle: Math.PI / 2 - 0.2,
  elev: 0.3,
  dist: 42,
  autoRotate: false,
  follow: 1,
  targetY: 5,
  lag: 0.02,
  halfWidth: 20,
  minFov: 23,
  maxFov: 30,
  actionTrack: true,
};

interface Court3DProps {
  /** The season (end year) for the old-broadcast look; null: modern. */
  tvYear?: number | null;
  home: TeamVisual;
  away: TeamVisual;
  /** Live court state, read every frame (a ref, never props -- the director
   * produces a new state 60x a second). */
  courtRef: React.MutableRefObject<CourtState | null>;
  visual?: Court3DVisual;
  cameraView?: CameraView;
  /** Painted at center court -- the home tricode. */
  homeLabel?: string;
  /** Jersey number by player id. */
  bodies?: { [playerId: string]: RigPlayer };
  /** The home team's title years, hung in the rafters. */
  banners?: number[];
  /** The live score, period, game clock and shot clock for the arena's
   *  scoreboard and shot clocks (PLANO-3D Etapa 5). Absent: the boards idle. */
  scoreboard?: ScoreboardData;
  /** Layout pixels the screen's own overlays cover on each edge; the camera
   *  centers the action in the free rectangle between them (PLANO-3D Etapa 7). */
  insets?: { top: number; bottom: number; left?: number; right?: number };
  /** The home team's nickname and city, painted on its floor. */
  homeNickname?: string;
  homeCity?: string;
  /** How worked up the crowd is (Arena's cheer). */
  crowd?: React.MutableRefObject<CrowdHype>;
  /** Called when the ball hits the floor or a shoe squeaks, for the sound. */
  onSound?: (kind: CourtSound) => void;
  /** Quick tap on the court (< 250 ms, < 8 px drift); drags do not fire it. */
  onTap?: () => void;
  /** A replay is on: the low camera at the hoop being attacked (+1 = the +x
   *  hoop), and the bodies' own motion slowed to match the playback. */
  replay?: { hoopSide: 1 | -1; slow: number } | null;
  /** The far-wall jumbotron. */
  jumbo?: JumboData;
  /** Real bench reserves and head coaches (memoized by rotation, never per scoreboard tick). */
  benches?: BenchRosterData;
  /** Adaptive 3D quality tier ('ultra' | 'high' | 'low'). Defaults to Ultra on web, High on mobile. */
  quality?: Quality3D;
  /** Minha Carreira over-the-shoulder framing for active moments (memoized by caller). */
  momentShot?: MomentShotSpec | null;
  /** Screen-space projection of `momentShot.anchor` once the moment camera settles (or on resize). */
  onMomentAnchor?: (pt: { x: number; y: number } | null) => void;
}

const DEFAULT_FLOOR_COLOR = '#caa271'; // light maple
/** Longest the floor waits for the brush's font, ms. */
const FONT_WAIT = 1500;
/** Vertical field of view on a wide screen; portrait phones get more (CameraRig). */
const BASE_FOV = 38;

/** The visitors' kit. Two blue teams (Orlando at the Knicks) read as one team
 * of ten on a phone, so when the primaries are close the road side wears the
 * white alternate with its own color as trim -- what the NBA does too. */
const roadKit = (home: TeamVisual, away: TeamVisual): TeamVisual => {
  const [r1, g1, b1] = hexToRgb(home.primary);
  const [r2, g2, b2] = hexToRgb(away.primary);
  const dist = Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
  return dist < 120 ? { primary: '#eeeeea', secondary: away.primary } : away;
};

/* ------------------------------------------------------------------ */
/* Camera rig -- drag to orbit, presets ease in.                       */
/* ------------------------------------------------------------------ */
export interface CameraDragState {
  angle: number;
  elev: number;
  dist: number;
  dragging: boolean;
}

/** Seconds a switch between camera modes takes, eased in and out. */
const MODE_BLEND = 0.9;
/** Moment camera transition timings, seconds. */
const MOMENT_ENTER_DUR = 0.45;
const MOMENT_TIGHT_DUR = 0.35;
const MOMENT_HOLD_DUR = 0.5;
const MOMENT_EXIT_DUR = 0.55;
/** The bowl, for keeping the camera out of it (see Arena.tsx's Bowl). */
const BOWL = { insetL: 62, insetW: 37, rowDepth: 2.7, rowRise: 1.7, rows: 14 };
/** Feet the camera keeps above whatever is under it: floor or stands. */
const CAMERA_CLEARANCE = 4;

/** Height of the stands (or the floor) under a point -- the bowl rises in
 *  steps from its first row behind the court's edge. */
const groundUnder = (x: number, z: number) => {
  const out = Math.max(Math.abs(x) - BOWL.insetL, Math.abs(z) - BOWL.insetW);
  if (out <= 0) return 0;
  const row = Math.min(BOWL.rows - 1, Math.floor(out / BOWL.rowDepth));
  return 1 + row * BOWL.rowRise + 3.5; // the row's step plus a seated fan
};

const smoothstep = (t: number) => t * t * (3 - 2 * t);

function CameraRig({
  stateRef, preset, courtRef, insets, momentShot, onAnchorRef, renderScale,
}: {
  stateRef: React.MutableRefObject<CameraDragState>;
  preset: CameraPreset;
  courtRef: React.MutableRefObject<CourtState | null>;
  insets?: { top: number; bottom: number; left?: number; right?: number };
  momentShot?: MomentShotSpec | null;
  onAnchorRef: React.MutableRefObject<((pt: { x: number; y: number } | null) => void) | undefined>;
  renderScale: number;
}) {
  const target = useMemo(() => new THREE.Vector3(0, 5, 0), []);
  const lastCut = useRef<number | undefined>(undefined);
  // A mode switch: where the orbit started and when, so it travels to the new
  // framing along an eased curve of fixed length instead of covering a share
  // of the remaining gap every frame (which crawled the last stretch).
  const blend = useRef<{ preset: CameraPreset; from: { angle: number; elev: number; dist: number; fov: number }; t: number } | null>(null);
  const lastPreset = useRef(preset);
  const fovInit = useRef(false);
  const probe = useMemo(() => new THREE.Vector3(), []);
  const viewShift = useRef('');
  const lastShotKey = useRef('');
  const normalPos = useMemo(() => new THREE.Vector3(), []);
  const mc = useRef({
    mode: 'off' as 'off' | 'active' | 'hold' | 'exit',
    fromPos: new THREE.Vector3(),
    fromTarget: new THREE.Vector3(),
    fromFov: BASE_FOV,
    toPos: new THREE.Vector3(),
    toTarget: new THREE.Vector3(),
    toFov: BASE_FOV,
    curPos: new THREE.Vector3(),
    curTarget: new THREE.Vector3(),
    curFov: BASE_FOV,
    t: 0,
    dur: MOMENT_ENTER_DUR,
    anchorKey: '',
    holdPlayerId: '',
    lastAspect: 0,
  });

  useFrame(({ camera, size }, dt) => {
    const s = stateRef.current;
    const k = 1 - Math.pow(0.02, dt); // frame-rate independent easing
    const court = courtRef.current;

    // Keep view offset synchronized with current HUD insets in every mode so projection matches layout.
    let shiftKey = '';
    if (camera instanceof THREE.PerspectiveCamera) {
      const shiftX = insets ? Math.round(((insets.left ?? 0) - (insets.right ?? 0)) / 2) : 0;
      const shiftY = insets ? Math.round((insets.top - insets.bottom) / 2) : 0;
      shiftKey = `${shiftX},${shiftY}:${size.width}x${size.height}`;
      if (shiftKey !== viewShift.current) {
        viewShift.current = shiftKey;
        if (shiftX === 0 && shiftY === 0) camera.clearViewOffset();
        else camera.setViewOffset(size.width, size.height, -shiftX, -shiftY, size.width, size.height);
      }
    }

    // Moment over-the-shoulder camera state transitions (enter -> tight -> hold -> smooth exit).
    const mState = mc.current;
    const aspect = size.width / Math.max(1, size.height);
    const shotKey = momentShot
      ? `${momentShot.playerId}|${momentShot.hoopSide}|${momentShot.kind}|${momentShot.tight ? 1 : 0}|${momentShot.anchor ?? ''}|${momentShot.defenderId ?? ''}|${momentShot.targetPlayerId ?? ''}`
      : '';
    const aspectChanged = mState.mode === 'active' && Math.abs(aspect - mState.lastAspect) > 0.05;
    if (preset.instant && mState.mode !== 'off') {
      mState.mode = 'off';
      lastShotKey.current = '';
      onAnchorRef.current?.(null);
    } else if (shotKey !== lastShotKey.current || aspectChanged) {
      const wasActive = lastShotKey.current !== '';
      lastShotKey.current = shotKey;
      if (momentShot && court) {
        const pose = computeMomentCamera(court, momentShot, aspect);
        if (pose) {
          mState.fromPos.copy(camera.position);
          mState.fromTarget.copy(mState.mode === 'off' ? target : mState.curTarget);
          mState.fromFov = camera instanceof THREE.PerspectiveCamera ? camera.fov : BASE_FOV;
          mState.toPos.set(pose.pos.x, pose.pos.y, pose.pos.z);
          mState.toTarget.set(pose.target.x, pose.target.y, pose.target.z);
          mState.toFov = pose.fov;
          mState.t = aspectChanged ? 1 : 0;
          mState.dur = wasActive ? MOMENT_TIGHT_DUR : MOMENT_ENTER_DUR;
          mState.mode = 'active';
          mState.anchorKey = '';
          mState.holdPlayerId = momentShot.playerId;
          mState.lastAspect = aspect;
          if (!momentShot.anchor) onAnchorRef.current?.(null);
        }
      } else if (!momentShot && wasActive && mState.mode === 'active') {
        mState.mode = 'hold';
        mState.t = 0;
        mState.dur = MOMENT_HOLD_DUR;
        mState.anchorKey = '';
        onAnchorRef.current?.(null);
      }
    }

    if (mState.mode === 'active') {
      if (court) lastCut.current = court.cut;
      mState.t = Math.min(1, mState.t + dt / Math.max(0.01, mState.dur));
      const e = smoothstep(mState.t);
      mState.curPos.lerpVectors(mState.fromPos, mState.toPos, e);
      mState.curTarget.lerpVectors(mState.fromTarget, mState.toTarget, e);
      const desiredFov = momentFovForAspect(mState.toFov, aspect);
      mState.curFov = mState.fromFov + (desiredFov - mState.fromFov) * e;
      if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - mState.curFov) > 1e-3) {
        camera.fov = mState.curFov;
        camera.updateProjectionMatrix();
      }
      const floor = groundUnder(mState.curPos.x, mState.curPos.z) + CAMERA_CLEARANCE;
      if (mState.curPos.y < floor) mState.curPos.y = floor;
      camera.position.copy(mState.curPos);
      camera.lookAt(mState.curTarget);
      camera.updateMatrixWorld();

      if (mState.t >= 1 && momentShot?.anchor && court) {
        const projKey = `${shotKey}|${shiftKey}`;
        if (projKey !== mState.anchorKey) {
          mState.anchorKey = projKey;
          const settledPose = {
            pos: { x: mState.curPos.x, y: mState.curPos.y, z: mState.curPos.z },
            target: { x: mState.curTarget.x, y: mState.curTarget.y, z: mState.curTarget.z },
            fov: mState.toFov,
          };
          const worldPt = momentAnchorWorld(court, momentShot, settledPose, aspect);
          if (worldPt) {
            probe.set(worldPt.x, worldPt.y, worldPt.z).project(camera);
            if (probe.z <= 1) {
              const scale = renderScale || 1;
              onAnchorRef.current?.({
                x: ((probe.x + 1) * 0.5) * (size.width / scale),
                y: ((1 - probe.y) * 0.5) * (size.height / scale),
              });
            } else {
              onAnchorRef.current?.(null);
            }
          } else {
            onAnchorRef.current?.(null);
          }
        }
      }
      return;
    }

    if (mState.mode === 'hold') {
      if (court && court.cut !== lastCut.current) {
        // Explicit skip/cut while holding: return straight to broadcast framing.
        mState.mode = 'off';
      } else {
        mState.t = Math.min(1, mState.t + dt / MOMENT_HOLD_DUR);
        if (court) {
          // Keep both the player and the ball framed during the 0.5 s hold (especially on narrow portrait).
          const mePl = court.players.find((pl) => pl.playerId === mState.holdPlayerId);
          const wantX = mePl ? mePl.x * 0.55 + court.ball.x * 0.45 : court.ball.x;
          const wantZ = mePl ? mePl.z * 0.55 + court.ball.z * 0.45 : court.ball.z;
          const wantY = Math.max(4.0, Math.min(7.5, court.ball.y * 0.5 + 2.4));
          const track = 1 - Math.pow(0.08, dt);
          mState.curTarget.x = THREE.MathUtils.lerp(mState.curTarget.x, wantX, track);
          mState.curTarget.y = THREE.MathUtils.lerp(mState.curTarget.y, wantY, track);
          mState.curTarget.z = THREE.MathUtils.lerp(mState.curTarget.z, wantZ, track);
        }
        camera.position.copy(mState.curPos);
        camera.lookAt(mState.curTarget);
        if (mState.t >= 1) {
          mState.fromPos.copy(mState.curPos);
          mState.fromTarget.copy(mState.curTarget);
          mState.fromFov = camera instanceof THREE.PerspectiveCamera ? camera.fov : BASE_FOV;
          mState.t = 0;
          mState.dur = MOMENT_EXIT_DUR;
          mState.mode = 'exit';
        }
        return;
      }
    }

    const exitingMoment = mState.mode === 'exit';
    let instantSwitch = false;
    if (lastPreset.current !== preset) {
      if (preset.instant || lastPreset.current.instant) {
        // A replay cuts in and out, like a broadcast's.
        s.angle = preset.angle;
        s.elev = preset.elev;
        s.dist = preset.dist;
        blend.current = null;
        instantSwitch = true;
      } else {
        const fromFov = camera instanceof THREE.PerspectiveCamera ? camera.fov : BASE_FOV;
        blend.current = { preset, from: { angle: s.angle, elev: s.elev, dist: s.dist, fov: fromFov }, t: 0 };
      }
      lastPreset.current = preset;
    }
    let activeBlend: typeof blend.current = null;
    let blendE = 1;
    if (!s.dragging) {
      const b = blend.current;
      if (b) {
        activeBlend = b;
        b.t += dt / MODE_BLEND;
        blendE = smoothstep(Math.min(1, b.t));
        // The auto-rotating overview keeps turning; only its height and
        // distance blend. Every other framing blends all three.
        if (!preset.autoRotate) s.angle = b.from.angle + (preset.angle - b.from.angle) * blendE;
        s.elev = b.from.elev + (preset.elev - b.from.elev) * blendE;
        s.dist = b.from.dist + (preset.dist - b.from.dist) * blendE;
        if (b.t >= 1) blend.current = null;
      }
      if (preset.autoRotate) {
        s.angle += dt * 0.05;
      } else if (!blend.current) {
        s.angle = THREE.MathUtils.lerp(s.angle, preset.angle, k);
        s.elev = THREE.MathUtils.lerp(s.elev, preset.elev, k);
        s.dist = THREE.MathUtils.lerp(s.dist, preset.dist, k);
      }
    } else {
      blend.current = null;
    }

    let cut = false;
    if (court) {
      const portrait = THREE.MathUtils.clamp((1.1 - size.width / Math.max(1, size.height)) / 0.6, 0, 1);
      // Possessions turn over every few seconds of screen time; a lazy
      // wide-shot follow (30% of the gap left after a second) never caught the
      // play and parked at center court. A tall screen, which can't see both
      // ends at once, pans like a broadcast camera: 8% left after a second.
      let lag = preset.lag ?? THREE.MathUtils.lerp(0.3, 0.08, portrait);
      // Aim at the action, not just the ball: half the ball, half the ten
      // bodies' centroid, so a skip pass or a fast break doesn't leave the
      // players out of frame while the ball is centered.
      let px = 0, pz = 0;
      court.players.forEach((pl) => { px += pl.x; pz += pl.z; });
      const n = court.players.length || 1;
      let ax = court.ball.x * 0.5 + (px / n) * 0.5;
      let az = court.ball.z * 0.5 + (pz / n) * 0.5;
      // The close camera is the action camera (PLANO-3D Etapa 7): it rides
      // whoever has the ball, and once a shot is released it swings to frame
      // the shooter and the rim together.
      if (preset.actionTrack) {
        const holder = court.players.find((pl) => pl.hasBall);
        if (holder) {
          ax = holder.x * 0.7 + (px / n) * 0.3;
          az = holder.z * 0.7 + (pz / n) * 0.3;
        }
        const shooter = court.players.find((pl) =>
          (pl.action === 'shot' || pl.action === 'layup' || pl.action === 'dunk' || pl.action === 'hang')
          && (pl.action === 'hang' || (pl.actionT ?? 0) >= 0.4),
        );
        if (shooter) {
          const rimX = (shooter.side === 'home' ? 1 : -1) * RIM_X;
          ax = shooter.x * 0.45 + rimX * 0.55;
          az = shooter.z * 0.45;
          lag = Math.min(lag, 0.005);
        }
      }
      if (preset.leadRim) {
        // Pull gently toward the rim of the half the ball is in; zero at midcourt so turnovers never jolt.
        const front = smoothstep(Math.min(1, Math.abs(court.ball.x) / 14));
        const rimX = Math.sign(court.ball.x) * RIM_X;
        ax += (rimX - ax) * preset.leadRim * front;
      }
      // A phone held upright sees a sliver of the court horizontally (vertical
      // fov 38° at a 0.46 aspect is ~18° across): a wide shot that only
      // half-follows the play films an empty floor. The taller the screen,
      // the closer every framing gets to tracking the action fully.
      const follow = preset.follow + (1 - preset.follow) * portrait;
      const zFollow = preset.zFollow ?? (preset.actionTrack ? 0.8 : 0.5 + 0.4 * portrait);
      const f = 1 - Math.pow(lag, dt);
      // Playback cuts past the trip up the floor (watchDirector advanceClock):
      // every framing, the close one included, cuts with it.
      cut = court.cut !== lastCut.current;
      lastCut.current = court.cut;
      // And when the action has left the picture altogether -- outside the
      // middle 90% of the frame -- a broadcast cuts rather than chase it:
      // waiting for a 30 ft jump (the old rule) filmed empty floor meanwhile.
      probe.set(ax * follow, 4, az * zFollow);
      probe.project(camera);
      const outOfFrame = Math.abs(probe.x) > 0.9 || Math.abs(probe.y) > 0.9;
      if (cut || (outOfFrame && !blend.current && !exitingMoment)) {
        target.x = ax * follow;
        target.z = az * zFollow;
      }
      target.x = THREE.MathUtils.lerp(target.x, ax * follow, f);
      target.z = THREE.MathUtils.lerp(target.z, az * zFollow, f);
      target.y = THREE.MathUtils.lerp(target.y, preset.targetY ?? 5, f);
    }
    // Field of view sized to the screen. At the base 38° a phone held upright
    // (aspect ~0.46) sees +-15 ft across at broadcast distance -- less than
    // a half-court set spans, so the play kept sliding out of frame even with
    // the camera centered on it. Wide shots open up until they cover +-24 ft;
    // the close camera (which rides the ball) keeps the tight lens, and phone
    // landscape TV uses its own [minFov, maxFov] range (~27° on 832x384).
    let nextFov = camera instanceof THREE.PerspectiveCamera ? camera.fov : BASE_FOV;
    if (camera instanceof THREE.PerspectiveCamera) {
      const aspect = size.width / Math.max(1, size.height);
      const refDist = activeBlend ? preset.dist : s.dist;
      const wantHalf = (preset.halfWidth ?? (preset.actionTrack ? 0 : 24)) / Math.max(1, refDist);
      const vfov = wantHalf > 0 ? THREE.MathUtils.radToDeg(2 * Math.atan(wantHalf / aspect)) : BASE_FOV;
      const fov = THREE.MathUtils.clamp(vfov, preset.minFov ?? BASE_FOV, preset.maxFov ?? 60);
      if (!fovInit.current || instantSwitch || (cut && !activeBlend && !exitingMoment)) {
        fovInit.current = true;
        nextFov = fov;
      } else if (activeBlend) {
        nextFov = activeBlend.from.fov + (fov - activeBlend.from.fov) * blendE;
      } else if (exitingMoment) {
        nextFov = fov;
      } else if (Math.abs(camera.fov - fov) > 0.05) {
        nextFov = THREE.MathUtils.lerp(camera.fov, fov, k);
      }
    }
    normalPos.set(
      target.x + Math.cos(s.angle) * s.dist * Math.cos(s.elev),
      target.y + Math.sin(s.elev) * s.dist,
      target.z + Math.sin(s.angle) * s.dist * Math.cos(s.elev),
    );
    const normalFloor = groundUnder(normalPos.x, normalPos.z) + CAMERA_CLEARANCE;
    if (normalPos.y < normalFloor) normalPos.y = normalFloor;

    if (exitingMoment) {
      if (cut) {
        mState.mode = 'off';
      } else {
        mState.t = Math.min(1, mState.t + dt / MOMENT_EXIT_DUR);
        const e = smoothstep(mState.t);
        mState.curPos.lerpVectors(mState.fromPos, normalPos, e);
        mState.curTarget.lerpVectors(mState.fromTarget, target, e);
        const exitFloor = groundUnder(mState.curPos.x, mState.curPos.z) + CAMERA_CLEARANCE;
        if (mState.curPos.y < exitFloor) mState.curPos.y = exitFloor;
        const blendedFov = mState.fromFov + (nextFov - mState.fromFov) * e;
        if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - blendedFov) > 1e-3) {
          camera.fov = blendedFov;
          camera.updateProjectionMatrix();
        }
        camera.position.copy(mState.curPos);
        camera.lookAt(mState.curTarget);
        if (mState.t >= 1) mState.mode = 'off';
        return;
      }
    }

    if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - nextFov) > 1e-3) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
    camera.position.copy(normalPos);
    camera.lookAt(target);
  });
  return null;
}

/* ------------------------------------------------------------------ */
/* The floor.                                                          */
/* ------------------------------------------------------------------ */
// Dev builds only: the renderer's counters (draw calls, triangles, live
// geometries/textures), the last 240 frame times, and the scene, camera and
// renderer themselves (to toggle a light or a mesh, or time a forced render,
// from the console while tuning), on globalThis.__court3d, so each stage of
// PLANO-3D can be measured.
// useFrame runs before the render, so the counters describe the previous frame.

// Drives the canvas (frameloop "never") from the shared 60 Hz pacer, right
// after the screen's playback tick has written courtRef for this frame.
function FrameDriver() {
  const advance = useThree((s) => s.advance);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    // R3F stops the clock in "never" mode and sets its time from advance();
    // with autoStart on, the first clock.getElapsedTime() in a useFrame (the
    // crowd's) restarted it from zero and kept adding real time to it, so the
    // next frame's dt came out near zero -- the camera crawled.
    clock.autoStart = false;
    let started = false;
    return onPacedFrame((t) => {
      const now = t / 1000;
      // advance() measures dt from the clock's last timestamp: seed it so the
      // first frame (and one after a long pause) steps a frame, not minutes.
      if (!started || now - clock.elapsedTime > 0.25) { clock.elapsedTime = now - 1 / 60; started = true; }
      advance(now);
    }, 1);
  }, [advance, clock]);
  return null;
}

function RenderProbe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const frames = useRef<number[]>([]);
  useFrame((_, dt) => {
    const f = frames.current;
    f.push(dt * 1000);
    if (f.length > 240) f.shift();
    (globalThis as any).__court3d = {
      calls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      frameMs: f.slice(),
      scene,
      camera,
      gl,
    };
  });
  return null;
}

function ArenaEnvironment({ primary, secondary, profile, era }: {
  primary: string;
  secondary: string;
  profile: QualityProfile;
  era: EraArena;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    gl.toneMapping = profile.pbr ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    gl.toneMappingExposure = profile.pbr ? 1.06 : 1.0;
    gl.shadowMap.enabled = profile.shadows;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.shadowMap.needsUpdate = true;
  }, [gl, profile.pbr, profile.shadows]);

  useEffect(() => {
    if (!profile.envMap) {
      scene.environment = null;
      return;
    }
    const rt = buildArenaEnvMap(gl, primary, secondary, era.env);
    const env = rt?.texture ?? null;
    scene.environment = env;
    return () => {
      if (env && scene.environment === env) scene.environment = null;
      rt?.dispose();
    };
  }, [gl, scene, primary, secondary, profile.envMap, era.env]);

  return null;
}

function Floor({ wood, primary, secondary, label, pixelText, profile, era, year }: {
  wood: string;
  primary: string;
  secondary: string;
  label: string;
  pixelText: boolean;
  profile: QualityProfile;
  era: EraArena;
  year: number | null;
}) {
  const gl = useThree((s) => s.gl);
  const material = useMemo(() => {
    const map = buildFloorTexture({ wood, primary, secondary, label, flipRows: true, pixelText, year });
    map.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    if (!profile.pbr) {
      return new THREE.MeshLambertMaterial({ map });
    }
    const maps = profile.floorMaps ? buildFloorPbrMaps() : null;
    if (maps) {
      const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
      maps.normalMap.anisotropy = aniso;
      maps.roughnessMap.anisotropy = aniso;
    }
    return new THREE.MeshStandardMaterial({
      map,
      normalMap: maps?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: maps?.roughnessMap ?? null,
      roughness: maps ? era.floorVarnish.roughnessMapScale : era.floorVarnish.roughnessFlat,
      metalness: 0.03,
      envMapIntensity: era.floorVarnish.envMapIntensity,
    });
  }, [wood, primary, secondary, label, pixelText, gl, profile.pbr, profile.floorMaps, year, era.floorVarnish]);
  useDisposeOnChange(material);

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} material={material} receiveShadow={profile.shadows}>
      <planeGeometry args={[FLOOR_L, FLOOR_W]} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ */
/* The home team's type on its floor.                                  */
/* ------------------------------------------------------------------ */
interface Decal { mat: THREE.Material; geo: THREE.PlaneGeometry; x: number; z: number; rz: number }
function CourtDecals({ primary, secondary, nickname, city, profile, era }: {
  primary: string;
  secondary: string;
  nickname: string;
  city?: string;
  profile: QualityProfile;
  era: EraArena;
}) {
  const gl = useThree((s) => s.gl);
  const decals = useMemo<Decal[]>(() => {
    const out: Decal[] = [];
    const add = (tex: THREE.DataTexture | null, w: number, h: number, x: number, z: number, rz: number) => {
      if (!tex) return;
      tex.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      const mat = profile.pbr
        ? new THREE.MeshStandardMaterial({
            map: tex, transparent: true, depthWrite: false,
            roughness: era.floorVarnish.decalRoughness, metalness: 0.03, envMapIntensity: era.floorVarnish.decalEnvMapIntensity,
            polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
          })
        : new THREE.MeshLambertMaterial({
            map: tex, transparent: true, depthWrite: false,
            polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
          });
      out.push({ mat, geo: new THREE.PlaneGeometry(w, h), x, z, rz });
    };
    add(buildCenterDecal(nickname, primary, secondary), 16, 8, 0, 0, 0);
    const base = buildApronDecal(nickname, primary, secondary);
    add(base, 26, 3.25, 50.2, 0, -Math.PI / 2);
    add(base, 26, 3.25, -50.2, 0, Math.PI / 2);
    if (city) add(buildApronDecal(city, primary, secondary, 2048, 160), 52, 4.06, 0, -28.1, 0);
    return out;
  }, [primary, secondary, nickname, city, gl, profile.pbr, era.floorVarnish]);
  useDisposeOnChange(decals);
  return (
    <>
      {decals.map((d, i) => (
        <mesh
          key={i}
          geometry={d.geo}
          material={d.mat}
          rotation={[-Math.PI / 2, 0, d.rz]}
          position={[d.x, 0.02, d.z]}
          renderOrder={1}
          receiveShadow={profile.shadows}
        />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Players and ball.                                                   */
/* ------------------------------------------------------------------ */
const HOME_COUNT = 5;
const BALL_R = 0.39; // 9.4-inch ball, in feet

/** Backspin on a shot or a lob, radians per real second (~2 turns). */
const BACKSPIN = Math.PI * 4;

/** Seconds the ball takes to settle from one owner to the next (a catch, a release). */
const BALL_HANDOFF = 0.12;
/** Closest two bodies' centers come on screen, ft (about shoulder to shoulder). */
const MIN_GAP = 2.1;
/** Extra clearance between a shooter and his contester so raised arms never clip. */
const CONTEST_GAP = 2.45;
/** Intentional body-to-body contact (post-up backdown, box-out seal). */
const CONTACT_GAP = 2.0;
/** Minimum clearance in a crowded paint (>2 bodies) for non-contact pairs. */
const PAINT_CROWD_GAP = 2.65;
/** Hard floor between any two player centers so crossing bodies never clip. */
const HARD_MIN_GAP = 1.66;
/** Max per-frame separation adjustment (ft) to avoid visible lateral snaps. */
const MAX_SEP_STEP = 0.24;
/** Look-ahead window (s) to start steering crossing pairs aside smoothly. */
const AVOID_HORIZON = 0.45;
/** Minimum horizontal clearance (ft) from a dribbled ball to any opponent's center. */
const BALL_DEF_CLEAR = 1.36;
/** A shoe squeak at most this often, anywhere on the floor. */
const SQUEAK_EVERY = 0.35;

/** Target separation gap (ft) for a pair of players, hoisted out of useFrame to avoid closures. */
const pairGapFor = (
  a: CourtState['players'][number],
  b: CourtState['players'][number],
  paintHome: number,
  paintAway: number,
): number => {
  const aFinish = a.action === 'shot' || a.action === 'layup' || a.action === 'dunk' || a.action === 'hang';
  const bFinish = b.action === 'shot' || b.action === 'layup' || b.action === 'dunk' || b.action === 'hang';
  const contestPair = (aFinish && b.action === 'contest') || (bFinish && a.action === 'contest');
  const postContact = a.side !== b.side
    && ((a.action === 'post' && b.action === 'post_d') || (b.action === 'post' && a.action === 'post_d'));
  const boxOutContact = a.side !== b.side && !aFinish && !bFinish
    && (a.action === 'box_out' || b.action === 'box_out');
  const inCrowdedPaint = (paintHome > 2 && a.x >= 27.5 && b.x >= 27.5 && Math.abs(a.z) <= 9.5 && Math.abs(b.z) <= 9.5)
    || (paintAway > 2 && a.x <= -27.5 && b.x <= -27.5 && Math.abs(a.z) <= 9.5 && Math.abs(b.z) <= 9.5);
  return contestPair
    ? (inCrowdedPaint ? Math.max(CONTEST_GAP, PAINT_CROWD_GAP) : CONTEST_GAP)
    : (postContact || boxOutContact)
      ? CONTACT_GAP
      : inCrowdedPaint
        ? PAINT_CROWD_GAP
        : MIN_GAP;
};

function PlayersAndBall({
  home, away, courtRef, bodies, onSound, slow = 1, profile,
}: {
  home: TeamVisual;
  away: TeamVisual;
  courtRef: React.MutableRefObject<CourtState | null>;
  bodies?: { [playerId: string]: RigPlayer };
  onSound?: React.MutableRefObject<((kind: CourtSound) => void) | undefined>;
  slow?: number;
  profile: QualityProfile;
}) {
  const simTime = useRef(0);
  const sep = useMemo(() => Array.from({ length: 10 }, () => ({ x: 0, z: 0 })), []);
  const blkAdj = useMemo(() => Array.from({ length: 10 }, () => ({ x: 0, z: 0 })), []);
  const push = useMemo(() => Array.from({ length: 10 }, () => ({ x: 0, z: 0 })), []);
  const prevRaw = useMemo(() => Array.from({ length: 10 }, () => ({ x: 0, z: 0 })), []);
  const velRaw = useMemo(() => Array.from({ length: 10 }, () => ({ x: 0, z: 0 })), []);
  // Locked world-space lateral normal per (i,k) pair so crossing bodies never flip sides mid-pass.
  const pairNx = useMemo(() => new Float32Array(100), []);
  const pairNz = useMemo(() => new Float32Array(100), []);
  const rawInit = useRef(false);
  const shadowMat = useMemo(() => new THREE.MeshBasicMaterial({
    map: buildShadowTexture(),
    transparent: true,
    opacity: profile.shadows ? 0.42 : 0.85,
    depthWrite: false,
  }), [profile.shadows]);
  useDisposeOnChange(shadowMat);

  const rigs = useMemo<Rig[]>(
    () => {
      const kit = roadKit(home, away);
      return Array.from({ length: 10 }, (_, i) => createRig(i < HOME_COUNT ? home : kit, shadowMat, profile.pbr, profile.shadows));
    },
    [home, away, shadowMat, profile.pbr, profile.shadows],
  );
  // A new tier or kit rebuilds all ten; free the old ones' own textures and
  // materials (each carries two jersey textures).
  useEffect(() => () => rigs.forEach((r) => r.dispose()), [rigs]);
  const bound = useRef<string[]>([]);
  useEffect(() => { bound.current = []; }, [rigs]);
  const group = useMemo(() => {
    const g = new THREE.Group();
    rigs.forEach((r) => g.add(r.root));
    return g;
  }, [rigs]);

  // Toggle real shadow casting on all player body parts (never the flat contact shadow plane).
  useEffect(() => {
    rigs.forEach((r) => {
      r.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material !== shadowMat) {
          obj.castShadow = profile.shadows;
          obj.receiveShadow = false;
        }
      });
    });
  }, [rigs, profile.shadows, shadowMat]);

  const ball = useMemo(() => {
    const mat = profile.pbr
      ? new THREE.MeshStandardMaterial({ map: buildBallTexture(), roughness: 0.56, metalness: 0.04, envMapIntensity: 0.8 })
      : new THREE.MeshPhongMaterial({ map: buildBallTexture(), shininess: 14, specular: '#222222' });
    const m = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 28, 20), mat);
    m.castShadow = profile.shadows;
    return m;
  }, [profile.pbr, profile.shadows]);
  useDisposeOnChange(ball);
  const ballShadow = useMemo(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.05;
    return m;
  }, [shadowMat]);
  // Only its own plane: the material is shadowMat, freed above.
  useEffect(() => () => ballShadow.geometry.dispose(), [ballShadow]);
  const lastBall = useRef(new THREE.Vector3());
  const lastCut = useRef<number | undefined>(undefined);
  const spin = useMemo(() => ({ axis: new THREE.Vector3(), q: new THREE.Quaternion(), move: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }), []);
  // The ball in a player's hands: where it is, who has it, hold mode, and the
  // blend from its last place when owner or hold mode changes (all pre-allocated).
  const hold = useMemo(() => ({
    right: new THREE.Vector3(), left: new THREE.Vector3(), target: new THREE.Vector3(), from: new THREE.Vector3(),
    handBall: new THREE.Vector3(), dirBall: new THREE.Vector3(), lobOff: new THREE.Vector3(),
    ftBall: { mode: 'two_hands', bounceH: 1, twoHandBlend: 1 } as FreeThrowBallOut,
    owner: -2, mode: 'loose' as string, blend: 1, blendDur: BALL_HANDOFF, blendArc: 0, blendChestY: 0,
    lobDecay: false,
    lastY: 0, lastVy: 0, lastSqueak: 0,
  }), []);

  useFrame((_, realDt) => {
    const court = courtRef.current;
    if (!court) return;
    const dt = realDt * slow;
    simTime.current += dt;
    const t = simTime.current;
    const snap = court.cut !== lastCut.current;
    lastCut.current = court.cut;

    let squeaked = false;
    const n = court.players.length;
    let paintHome = 0;
    let paintAway = 0;
    const invRealDt = 1 / Math.max(1 / 120, realDt);
    if (snap || !rawInit.current) {
      pairNx.fill(0);
      pairNz.fill(0);
      for (let i = 0; i < n; i++) {
        prevRaw[i].x = court.players[i].x;
        prevRaw[i].z = court.players[i].z;
        velRaw[i].x = 0;
        velRaw[i].z = 0;
      }
      rawInit.current = true;
    } else {
      for (let i = 0; i < n; i++) {
        const vxNow = (court.players[i].x - prevRaw[i].x) * invRealDt;
        const vzNow = (court.players[i].z - prevRaw[i].z) * invRealDt;
        velRaw[i].x += (vxNow - velRaw[i].x) * 0.5;
        velRaw[i].z += (vzNow - velRaw[i].z) * 0.5;
        prevRaw[i].x = court.players[i].x;
        prevRaw[i].z = court.players[i].z;
      }
    }
    for (let i = 0; i < n; i++) {
      push[i].x = 0; push[i].z = 0;
      const pl = court.players[i];
      if (Math.abs(pl.z) <= 9.5) {
        if (pl.x >= 27.5) paintHome++;
        else if (pl.x <= -27.5) paintAway++;
      }
    }

    // Pass 0: predictive lateral steering so crossing players open room early on a locked side.
    if (!snap) {
      for (let i = 0; i < n; i++) {
        for (let k = i + 1; k < n; k++) {
          const a = court.players[i];
          const b = court.players[k];
          const rawDx = a.x - b.x;
          const rawDz = a.z - b.z;
          const rawD = Math.hypot(rawDx, rawDz);
          const pidx = i * 10 + k;
          if (rawD > 7.5) {
            pairNx[pidx] = 0;
            pairNz[pidx] = 0;
            continue;
          }
          const gap = pairGapFor(a, b, paintHome, paintAway);
          const rvx = velRaw[i].x - velRaw[k].x;
          const rvz = velRaw[i].z - velRaw[k].z;
          const v2 = rvx * rvx + rvz * rvz;
          if (v2 > 1.0) {
            const tc = -(rawDx * rvx + rawDz * rvz) / v2;
            if (tc > 0 && tc < AVOID_HORIZON) {
              const cx = rawDx + rvx * tc;
              const cz = rawDz + rvz * tc;
              const cDist = Math.hypot(cx, cz);
              if (cDist < gap + 0.35) {
                if (pairNx[pidx] === 0 && pairNz[pidx] === 0) {
                  const vLen = Math.sqrt(v2);
                  let nx = -rvz / vLen;
                  let nz = rvx / vLen;
                  const side = cDist > 0.05 ? (cx * nx + cz * nz >= 0 ? 1 : -1) : ((i + k) % 2 ? 1 : -1);
                  nx *= side;
                  nz *= side;
                  pairNx[pidx] = nx;
                  pairNz[pidx] = nz;
                }
                const lead = smoothstep(1 - tc / AVOID_HORIZON);
                const want = Math.max(0, (gap + 0.20) - cDist) * lead;
                const aFinish = a.action === 'shot' || a.action === 'layup' || a.action === 'dunk' || a.action === 'hang' || a.action === 'block';
                const bFinish = b.action === 'shot' || b.action === 'layup' || b.action === 'dunk' || b.action === 'hang' || b.action === 'block';
                const shareA = aFinish && !bFinish ? 0 : bFinish && !aFinish ? 1 : 0.5;
                const shareB = 1 - shareA;
                push[i].x += pairNx[pidx] * want * shareA;
                push[i].z += pairNz[pidx] * want * shareA;
                push[k].x -= pairNx[pidx] * want * shareB;
                push[k].z -= pairNz[pidx] * want * shareB;
              }
            }
          }
        }
      }
    }

    // Two static passes so 3+ bodies crowded in the paint settle to their target gaps without moving finishers.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        for (let k = i + 1; k < n; k++) {
          const a = court.players[i];
          const b = court.players[k];
          const dx = (a.x + push[i].x) - (b.x + push[k].x);
          const dz = (a.z + push[i].z) - (b.z + push[k].z);
          const d = Math.hypot(dx, dz);
          const gap = pairGapFor(a, b, paintHome, paintAway);
          if (d >= gap) continue;
          const pidx = i * 10 + k;
          let ux: number;
          let uz: number;
          if (d < 0.45 && (pairNx[pidx] !== 0 || pairNz[pidx] !== 0)) {
            ux = pairNx[pidx];
            uz = pairNz[pidx];
          } else if (d > 1e-3) {
            ux = dx / d;
            uz = dz / d;
            if (pairNx[pidx] === 0 && pairNz[pidx] === 0) {
              pairNx[pidx] = ux;
              pairNz[pidx] = uz;
            }
          } else {
            ux = (i + k) % 2 ? 1 : -1;
            uz = 0;
          }
          const total = gap - d;
          const aFinish = a.action === 'shot' || a.action === 'layup' || a.action === 'dunk' || a.action === 'hang' || a.action === 'block';
          const bFinish = b.action === 'shot' || b.action === 'layup' || b.action === 'dunk' || b.action === 'hang' || b.action === 'block';
          // Keep shooters/dunkers/blockers anchored to their rim/ball alignment; push non-finishers clear instead.
          const shareA = aFinish && !bFinish ? 0 : bFinish && !aFinish ? 1 : 0.5;
          const shareB = 1 - shareA;
          push[i].x += ux * total * shareA; push[i].z += uz * total * shareA;
          push[k].x -= ux * total * shareB; push[k].z -= uz * total * shareB;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (snap) {
        sep[i].x = push[i].x;
        sep[i].z = push[i].z;
      } else {
        const dpx = push[i].x - sep[i].x;
        const dpz = push[i].z - sep[i].z;
        const dp = Math.hypot(dpx, dpz);
        if (dp > 1e-5) {
          const step = Math.min(MAX_SEP_STEP, dp * Math.min(1, realDt * 24));
          sep[i].x += (dpx / dp) * step;
          sep[i].z += (dpz / dp) * step;
        }
      }
    }
    // Hard floor guard (>= 1.66 ft) so no pair ever clips even on sudden sharp cuts.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        for (let k = i + 1; k < n; k++) {
          const a = court.players[i];
          const b = court.players[k];
          const dx = (a.x + sep[i].x) - (b.x + sep[k].x);
          const dz = (a.z + sep[i].z) - (b.z + sep[k].z);
          const d = Math.hypot(dx, dz);
          if (d >= HARD_MIN_GAP) continue;
          const pidx = i * 10 + k;
          let ux: number;
          let uz: number;
          if (d < 0.35 && (pairNx[pidx] !== 0 || pairNz[pidx] !== 0)) {
            ux = pairNx[pidx];
            uz = pairNz[pidx];
          } else if (d > 1e-3) {
            ux = dx / d;
            uz = dz / d;
          } else {
            ux = (i + k) % 2 ? 1 : -1;
            uz = 0;
          }
          const total = HARD_MIN_GAP - d;
          const aFinish = a.action === 'shot' || a.action === 'layup' || a.action === 'dunk' || a.action === 'hang' || a.action === 'block';
          const bFinish = b.action === 'shot' || b.action === 'layup' || b.action === 'dunk' || b.action === 'hang' || b.action === 'block';
          const shareA = aFinish && !bFinish ? 0 : bFinish && !aFinish ? 1 : 0.5;
          const shareB = 1 - shareA;
          sep[i].x += ux * total * shareA; sep[i].z += uz * total * shareA;
          sep[k].x -= ux * total * shareB; sep[k].z -= uz * total * shareB;
        }
      }
    }
    court.players.forEach((p, i) => {
      const rig = rigs[i];
      if (!rig) return;
      if (bound.current[i] !== p.playerId) {
        bound.current[i] = p.playerId;
        rig.setPlayer(p.playerId, bodies?.[p.playerId] ?? { number: null });
      }
      if (snap) {
        blkAdj[i].x = 0;
        blkAdj[i].z = 0;
      }
      const basePx = p.x + sep[i].x;
      const basePz = p.z + sep[i].z;
      const px = basePx + blkAdj[i].x;
      const pz = basePz + blkAdj[i].z;
      const rimX = (p.side === 'home' ? 1 : -1) * RIM_X;
      const rimDist = p.action === 'dunk' || p.action === 'hang' ? Math.hypot(rimX - px, -pz) : undefined;
      if (rig.update({
        x: px, z: pz, rotY: p.rotY, dt, time: t,
        hasBall: p.hasBall,
        onOffense: p.side === court.possession,
        ball: court.ball,
        snap,
        action: p.action,
        actionT: p.actionT,
        variant: p.variant,
        hand: p.hand,
        rimDist,
      })) squeaked = true;

      // Smoothly guide the blocker's real hand bone onto the ball at contact (entering before t=0.35,
      // releasing after t=0.75) without crossing any player center or exceeding 0.30 ft/frame.
      if (p.action === 'block') {
        const tAct = p.actionT ?? 0;
        let wantX = blkAdj[i].x;
        let wantZ = blkAdj[i].z;
        if (tAct <= 0.56) {
          const envIn = smoothstep(Math.max(0, Math.min(1, (tAct - 0.06) / 0.28)));
          rig.hands(hold.right, hold.left);
          const palmX = p.variant === 'pin' ? (hold.right.x + hold.left.x) * 0.5 : hold.right.x;
          const palmZ = p.variant === 'pin' ? (hold.right.z + hold.left.z) * 0.5 : hold.right.z;
          // Before shooter release, aim ~1.3 ft ahead of the ball toward the rim (near contact) so
          // the blocker pre-aligns smoothly instead of pulling toward the shooter's hip first.
          let tgtX = court.ball.x;
          let tgtZ = court.ball.z;
          if (!court.ball.inFlight) {
            const hoopX = (court.possession === 'home' ? 1 : -1) * RIM_X;
            const toHx = hoopX - tgtX;
            const toHz = -tgtZ;
            const toHl = Math.hypot(toHx, toHz) || 1;
            const lead = Math.min(1.3, toHl * 0.35);
            tgtX += (toHx / toHl) * lead;
            tgtZ += (toHz / toHl) * lead;
          }
          let needX = blkAdj[i].x + (tgtX - palmX);
          let needZ = blkAdj[i].z + (tgtZ - palmZ);
          const needL = Math.hypot(needX, needZ);
          if (needL > 1.65) {
            needX = (needX / needL) * 1.65;
            needZ = (needZ / needL) * 1.65;
          }
          wantX = needX * envIn;
          wantZ = needZ * envIn;
        } else if (tAct > 0.75) {
          const envOut = 1 - smoothstep(Math.max(0, Math.min(1, (tAct - 0.75) / 0.22)));
          wantX = blkAdj[i].x * envOut;
          wantZ = blkAdj[i].z * envOut;
        }
        // Keep blocker center >= HARD_MIN_GAP (1.66 ft) clear of every other body.
        for (let k = 0; k < n; k++) {
          if (k === i) continue;
          const ox = court.players[k].x + sep[k].x + blkAdj[k].x;
          const oz = court.players[k].z + sep[k].z + blkAdj[k].z;
          const dx = (basePx + wantX) - ox;
          const dz = (basePz + wantZ) - oz;
          const d = Math.hypot(dx, dz);
          if (d < HARD_MIN_GAP + 0.02) {
            const ux = d > 1e-3 ? dx / d : 1;
            const uz = d > 1e-3 ? dz / d : 0;
            wantX = (ox + ux * (HARD_MIN_GAP + 0.02)) - basePx;
            wantZ = (oz + uz * (HARD_MIN_GAP + 0.02)) - basePz;
          }
        }
        const dAx = wantX - blkAdj[i].x;
        const dAz = wantZ - blkAdj[i].z;
        const dAl = Math.hypot(dAx, dAz);
        if (dAl > 1e-5) {
          const step = snap ? dAl : Math.min(0.30, dAl);
          blkAdj[i].x += (dAx / dAl) * step;
          blkAdj[i].z += (dAz / dAl) * step;
          rig.root.position.set(basePx + blkAdj[i].x, 0, basePz + blkAdj[i].z);
        }
      } else if (blkAdj[i].x !== 0 || blkAdj[i].z !== 0) {
        const dAl = Math.hypot(blkAdj[i].x, blkAdj[i].z);
        const step = Math.min(0.24, dAl);
        blkAdj[i].x -= (blkAdj[i].x / dAl) * step;
        blkAdj[i].z -= (blkAdj[i].z / dAl) * step;
        if (Math.hypot(blkAdj[i].x, blkAdj[i].z) < 1e-4) { blkAdj[i].x = 0; blkAdj[i].z = 0; }
        rig.root.position.set(basePx + blkAdj[i].x, 0, basePz + blkAdj[i].z);
      }
    });
    if (squeaked && t - hold.lastSqueak > SQUEAK_EVERY) {
      hold.lastSqueak = t;
      onSound?.current?.('squeak');
    }

    // Where the ball is. In someone's hands it's in HIS hands: dribbled off
    // the floor from his right hand (live dribble or free-throw bounces),
    // carried in the finishing hand on layups/one-hand dunks, pinned to the
    // dunker until the rim (blending smoothly into CourtState.ball by t = 1),
    // or held in both for a jumper or pass. Loose, it follows the director.
    const b = court.ball;
    const owner = court.players.findIndex((p) => p.hasBall);
    // An alley-oop dunker only takes ball control at the mid-air catch (actionT >= 0.40).
    const dunker = owner >= 0 && court.players[owner].action === 'dunk'
      ? owner
      : owner < 0
        ? court.players.findIndex((p) => p.action === 'dunk' && (p.actionT ?? 0) < 0.999
          && (p.variant !== 'alley_oop' || (p.actionT ?? 0) >= 0.40))
        : -1;
    const effectiveOwner = dunker >= 0 ? dunker : owner;
    let holdMode = 'loose';

    if (dunker >= 0) {
      holdMode = 'dunk';
      const rig = rigs[dunker];
      rig.hands(hold.right, hold.left);
      const pl = court.players[dunker];
      const tAct = pl.actionT ?? 0;
      const yaw = rig.yaw();
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      if (pl.variant === 'one_hand' || (pl.variant === 'alley_oop' && pl.hand !== 'left')) {
        const startT = pl.variant === 'alley_oop' ? 0.48 : 0.18;
        const spanT = pl.variant === 'alley_oop' ? 0.10 : 0.12;
        const oneHand = tAct <= startT ? 0 : smoothstep(Math.min(1, (tAct - startT) / spanT));
        hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
        hold.handBall.x += fx * 0.18;
        hold.handBall.z += fz * 0.18;
        hold.dirBall.set(hold.right.x + fx * 0.16, hold.right.y + 0.14, hold.right.z + fz * 0.16);
        hold.handBall.lerp(hold.dirBall, oneHand);
      } else {
        hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
        hold.handBall.x += fx * 0.15;
        hold.handBall.z += fz * 0.15;
      }
      // Keep the ball in the dunker's hand(s) until ~t = 0.9, then converge
      // cleanly to CourtState.ball at t = 1.0 with zero jump into the rim drop.
      hold.dirBall.set(b.x, Math.max(BALL_R, b.y), b.z);
      const rimBlend = tAct <= 0.88 ? 0 : smoothstep(Math.min(1, (tAct - 0.88) / 0.12));
      hold.target.lerpVectors(hold.handBall, hold.dirBall, rimBlend);
    } else if (owner >= 0) {
      const rig = rigs[owner];
      rig.hands(hold.right, hold.left);
      const pl = court.players[owner];
      const yaw = rig.yaw();
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      if (pl.action === 'shot' && pl.variant === 'free_throw') {
        // Free-throw routine: two real bounces off the floor, smooth gather into two hands.
        holdMode = 'free_throw';
        freeThrowBallState(pl.actionT ?? 0, hold.ftBall);
        if (hold.ftBall.mode === 'bounce') {
          const handY = Math.max(BALL_R, hold.right.y - BALL_R);
          hold.target.set(
            hold.right.x + fx * 0.22,
            BALL_R + (handY - BALL_R) * hold.ftBall.bounceH,
            hold.right.z + fz * 0.22,
          );
        } else if (hold.ftBall.mode === 'gather') {
          hold.dirBall.set(hold.right.x + fx * 0.22, Math.max(BALL_R, hold.right.y - BALL_R), hold.right.z + fz * 0.22);
          hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
          hold.handBall.x += fx * 0.18;
          hold.handBall.z += fz * 0.18;
          hold.target.lerpVectors(hold.dirBall, hold.handBall, hold.ftBall.twoHandBlend);
        } else {
          const liftY = 0.20 * smoothstep(Math.max(0, Math.min(1, ((pl.actionT ?? 0) - 0.28) / 0.12)));
          hold.target.addVectors(hold.right, hold.left).multiplyScalar(0.5);
          hold.target.x += fx * 0.18;
          hold.target.y += liftY;
          hold.target.z += fz * 0.18;
        }
      } else if (pl.action === 'shot' && pl.variant === 'hook') {
        // Skyhook: gathers in both hands, then rides up in the sweeping right hand.
        holdMode = 'hook';
        const tAct = pl.actionT ?? 0;
        const oneHand = tAct <= 0.14 ? 0 : smoothstep(Math.min(1, (tAct - 0.14) / 0.12));
        hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
        hold.handBall.x += fx * 0.16;
        hold.handBall.z += fz * 0.16;
        hold.dirBall.set(hold.right.x + fx * 0.12, hold.right.y + 0.16, hold.right.z + fz * 0.12);
        hold.target.lerpVectors(hold.handBall, hold.dirBall, oneHand);
      } else if (pl.action === 'layup') {
        // Transfer from two-hand gather into the finishing hand from mid-rise onward.
        holdMode = 'layup';
        const tAct = pl.actionT ?? 0;
        const finHand = pl.variant === 'left' ? hold.left : hold.right;
        const oneHand = tAct <= 0.16 ? 0 : smoothstep(Math.min(1, (tAct - 0.16) / 0.08));
        hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
        hold.handBall.x += fx * 0.18;
        hold.handBall.z += fz * 0.18;
        hold.dirBall.set(finHand.x + fx * 0.16, finHand.y + 0.16, finHand.z + fz * 0.16);
        hold.target.lerpVectors(hold.handBall, hold.dirBall, oneHand);
      } else if (pl.action === 'shot' || pl.action === 'pass' || pl.action === 'screen' || pl.action === 'catch') {
        holdMode = 'two_hands';
        const liftY = pl.action === 'shot'
          ? 0.20 * smoothstep(Math.max(0, Math.min(1, ((pl.actionT ?? 0) - 0.22) / 0.16)))
          : 0;
        hold.target.addVectors(hold.right, hold.left).multiplyScalar(0.5);
        hold.target.x += fx * 0.18;
        hold.target.y += liftY;
        hold.target.z += fz * 0.18;
      } else if (pl.action === 'post') {
        // Low-post outside-hand dribble, gathering into two hands as the spin begins.
        holdMode = 'dribble';
        const tAct = pl.actionT ?? 0;
        const f = dribblePhase(t);
        const dHand = pl.hand === 'left' ? hold.left : hold.right;
        const handY = Math.max(BALL_R, dHand.y - BALL_R);
        hold.dirBall.set(
          dHand.x + fx * 0.18,
          BALL_R + (handY - BALL_R) * (2 * f - 1) ** 2,
          dHand.z + fz * 0.18,
        );
        if (tAct > 0.82) {
          const gatherW = smoothstep(Math.min(1, (tAct - 0.82) / 0.18));
          hold.handBall.addVectors(hold.right, hold.left).multiplyScalar(0.5);
          hold.handBall.x += fx * 0.16;
          hold.handBall.z += fz * 0.16;
          hold.target.lerpVectors(hold.dirBall, hold.handBall, gatherW);
        } else {
          hold.target.copy(hold.dirBall);
        }
      } else {
        holdMode = 'dribble';
        const f = dribblePhase(t);
        const fBounce = (2 * f - 1) ** 2;
        const px = pl.x + sep[owner].x;
        const pz = pl.z + sep[owner].z;
        const fpx = Math.sin(pl.rotY);
        const fpz = Math.cos(pl.rotY);
        if (pl.variant === 'cross' || pl.variant === 'between') {
          // Continuous crossover/between-the-legs bounce spliced to dribblePhase at both ends.
          const toLeft = pl.hand === 'left';
          const fromHand = toLeft ? hold.right : hold.left;
          const toHand = toLeft ? hold.left : hold.right;
          const tAct = pl.actionT ?? 0;
          const fromY = Math.max(BALL_R, fromHand.y - BALL_R);
          const toY = Math.max(BALL_R, toHand.y - BALL_R);
          let bx: number;
          let bz: number;
          if (pl.variant === 'between') {
            // Bounce directly between the two planted feet (body center, 0.15 ft forward).
            bx = px + fpx * 0.15;
            bz = pz + fpz * 0.15;
          } else {
            // Crossover bounces under the hands' midpoint, capped <= 1.35 ft ahead of body center.
            bx = (fromHand.x + toHand.x) * 0.5;
            bz = (fromHand.z + toHand.z) * 0.5;
            const fwdProj = (bx - px) * fpx + (bz - pz) * fpz;
            if (fwdProj > 1.35) {
              const pull = fwdProj - 1.35;
              bx -= fpx * pull;
              bz -= fpz * pull;
            }
          }

          if (tAct < 0.12) {
            const wIn = smoothstep(tAct / 0.12);
            const yDrib = BALL_R + (fromY - BALL_R) * fBounce;
            hold.target.set(fromHand.x, yDrib + (fromY - yDrib) * wIn, fromHand.z);
          } else if (tAct <= 0.88) {
            const s = (tAct - 0.12) / 0.76;
            const u2 = Math.abs(2 * s - 1);
            // Crisp V-bounce at s = 0.5 so downward->upward reversal fires the bounce sound.
            const bh = 1 - (1 - u2) * (1 - u2);
            if (s <= 0.5) {
              const q = s * 2;
              hold.target.set(
                fromHand.x + (bx - fromHand.x) * q,
                BALL_R + (fromY - BALL_R) * bh,
                fromHand.z + (bz - fromHand.z) * q,
              );
            } else {
              const q = (s - 0.5) * 2;
              hold.target.set(
                bx + (toHand.x - bx) * q,
                BALL_R + (toY - BALL_R) * bh,
                bz + (toHand.z - bz) * q,
              );
            }
          } else {
            const wOut = smoothstep((tAct - 0.88) / 0.12);
            const yDrib = BALL_R + (toY - BALL_R) * fBounce;
            hold.target.set(toHand.x, toY + (yDrib - toY) * wOut, toHand.z);
          }
        } else if (pl.variant === 'push') {
          // Open-court push dribble: smooth body-anchored forward lead + gentler bounce curve so
          // per-frame ball travel stays <= 1.15 ft even at 33 ft/s sprint speed.
          holdMode = 'push';
          const fPush = pushDribblePhase(t);
          const fPushBounce = Math.abs(Math.cos(Math.PI * fPush));
          const dHand = pl.hand === 'left' ? hold.left : hold.right;
          const handY = Math.max(BALL_R, Math.min(3.3, dHand.y - BALL_R));
          // Anatomical right in world space is (-fz, fx); left is (fz, -fx).
          const sideSign = pl.hand === 'left' ? 1 : -1;
          const latX = fz * sideSign * 0.72;
          const latZ = -fx * sideSign * 0.72;
          const lead = 0.85 + 0.95 * Math.sin(Math.PI * fPush);
          const bx = px + fx * lead + latX;
          const bz = pz + fz * lead + latZ;
          const handMix = fPushBounce * 0.45;
          hold.target.set(
            bx + (dHand.x - bx) * handMix,
            BALL_R + (handY - BALL_R) * fPushBounce,
            bz + (dHand.z - bz) * handMix,
          );
        } else {
          // Keep the dribbled ball directly under the active palm (no extra forward offset) so
          // palm stays within 0.39 ft of the ball at the top and never enters the defender.
          const dHand = pl.hand === 'left' ? hold.left : hold.right;
          const handY = Math.max(BALL_R, dHand.y - BALL_R);
          let h = fBounce;
          if (pl.variant === 'hesi') {
            const hesiHold = Math.sin(Math.PI * Math.max(0, Math.min(1, ((pl.actionT ?? 0) - 0.18) / 0.46)));
            h += (0.86 - h) * hesiHold * 0.65;
          }
          hold.target.set(dHand.x, BALL_R + (handY - BALL_R) * h, dHand.z);
        }
        // Keep the dribbled ball at least 1.36 ft clear of every opposing defender's center.
        for (let k = 0; k < n; k++) {
          const opp = court.players[k];
          if (opp.side === pl.side) continue;
          const ox = opp.x + sep[k].x;
          const oz = opp.z + sep[k].z;
          const ddx = hold.target.x - ox;
          const ddz = hold.target.z - oz;
          const dd = Math.hypot(ddx, ddz);
          if (dd < BALL_DEF_CLEAR) {
            let ux: number;
            let uz: number;
            if (dd > 1e-3) {
              ux = ddx / dd;
              uz = ddz / dd;
            } else {
              const tx = px - ox;
              const tz = pz - oz;
              const tl = Math.hypot(tx, tz) || 1;
              ux = tx / tl;
              uz = tz / tl;
            }
            hold.target.x = ox + ux * BALL_DEF_CLEAR;
            hold.target.z = oz + uz * BALL_DEF_CLEAR;
          }
        }
      }
    } else {
      // Lift the ball by its radius so it rests on the floor instead of in it.
      hold.target.set(b.x, Math.max(BALL_R, b.y), b.z);
    }
    if (effectiveOwner !== hold.owner || holdMode !== hold.mode) {
      hold.from.copy(ball.position);
      const gap = hold.from.distanceTo(hold.target);
      const directTransfer = !snap && hold.owner >= 0 && effectiveOwner >= 0
        && effectiveOwner !== hold.owner && !b.inFlight && gap > 3;
      const passerPl = hold.owner >= 0 ? court.players[hold.owner] : undefined;
      const isLobRelease = !snap && effectiveOwner < 0 && hold.owner >= 0 && b.inFlight
        && passerPl?.action === 'pass' && passerPl.variant === 'lob';
      hold.blendArc = 0;
      hold.blendChestY = 0;
      hold.lobDecay = false;
      // Scale handoff duration when switching hold modes (e.g. floor dribble -> gather/FT/push),
      // releasing a lob (decay hand->arc offset smoothly), or on direct ref transfers.
      if (isLobRelease) {
        hold.lobOff.subVectors(hold.from, hold.target);
        hold.lobDecay = true;
        hold.blendDur = Math.max(0.28, Math.min(0.46, gap / 10));
      } else if (directTransfer) {
        hold.blendDur = Math.min(0.7, Math.max(0.12, gap / 24));
        hold.blendArc = Math.min(2.0, 0.7 + gap * 0.06);
        hold.blendChestY = 4.2;
      } else if (holdMode === 'push') {
        hold.blendDur = Math.min(0.28, Math.max(0.14, gap / 18));
      } else if (effectiveOwner === hold.owner && holdMode !== hold.mode) {
        hold.blendDur = holdMode === 'free_throw'
          ? Math.min(0.12, Math.max(0.09, gap / 20))
          : Math.min(0.18, Math.max(0.14, gap / 24));
      } else if (holdMode === 'dunk' && hold.owner < 0 && court.players[effectiveOwner]?.variant === 'alley_oop') {
        hold.blendDur = 0.06;
      } else {
        hold.blendDur = BALL_HANDOFF;
      }
      hold.blend = snap || hold.owner === -2 ? 1 : 0;
      hold.owner = effectiveOwner;
      hold.mode = holdMode;
    }
    if (hold.blend < 1) {
      // If the free-throw shot gather begins before a ref-toss transfer finishes, end the blend early.
      const ftGathering = hold.blendChestY > 0 && holdMode === 'free_throw'
        && (court.players[effectiveOwner]?.actionT ?? 0) >= 0.20;
      hold.blend = ftGathering ? 1 : Math.min(1, hold.blend + dt / hold.blendDur);
      const e = hold.blend * hold.blend * (3 - 2 * hold.blend);
      if (hold.lobDecay) {
        // Leave from the passer's actual hand position and decay the offset onto the lob arc.
        ball.position.copy(hold.target).addScaledVector(hold.lobOff, 1 - e);
      } else {
        ball.position.lerpVectors(hold.from, hold.target, e);
        if (hold.blendChestY > 0 && hold.blend < 1) {
          const lift = Math.sin(Math.PI * e);
          const baseY = ball.position.y;
          const chestY = Math.max(baseY, hold.blendChestY);
          ball.position.y = baseY + (chestY - baseY) * Math.min(1, lift * 1.6) + lift * hold.blendArc;
        }
      }
      if (hold.blend >= 1) {
        hold.blendArc = 0;
        hold.blendChestY = 0;
        hold.lobDecay = false;
      }
    } else {
      ball.position.copy(hold.target);
    }
    // Cap per-frame ball displacement during open-court push dribble (including pickup) to <= 1.12 ft at 1x.
    if (!snap && holdMode === 'push') {
      const maxPushStep = 1.12 * Math.max(0.25, dt * 60);
      const stepD = ball.position.distanceTo(lastBall.current);
      if (stepD > maxPushStep) {
        ball.position.lerpVectors(lastBall.current, ball.position, maxPushStep / stepD);
      }
    }
    // The bounce: the ball turning from down to up near the floor.
    const vy = (ball.position.y - hold.lastY) / Math.max(1e-3, dt);
    if (!snap && hold.lastVy < -2 && vy >= 0 && ball.position.y < BALL_R + 0.6) onSound?.current?.('bounce');
    hold.lastVy = snap ? 0 : vy;
    hold.lastY = ball.position.y;
    // Spin about the axis across the direction of travel (PLANO-3D Etapa 6):
    // in the air that's backspin -- the top turning back toward the shooter,
    // about two turns a second -- and on the floor or the bounce it rolls
    // the way it moves.
    spin.move.subVectors(ball.position, lastBall.current);
    spin.move.y = 0;
    const moved = snap ? 0 : spin.move.length();
    if (moved > 1e-4) {
      spin.axis.crossVectors(spin.up, spin.move).normalize();
      const angle = b.inFlight ? -BACKSPIN * dt : moved / BALL_R;
      spin.q.setFromAxisAngle(spin.axis, angle);
      ball.quaternion.premultiply(spin.q);
    }
    lastBall.current.copy(ball.position);
    // Contact shadow: tight and dark with the ball on the floor, spread out
    // and faint when it's up in the air.
    ballShadow.position.set(ball.position.x, 0.05, ball.position.z);
    const lift = Math.min(1, ball.position.y / 14);
    ballShadow.scale.setScalar(0.9 + lift * 1.6);
    (ballShadow.material as THREE.MeshBasicMaterial).opacity = 1 - lift * 0.72;
  });

  return (
    <>
      <primitive object={group} />
      <primitive object={ball} />
      <primitive object={ballShadow} />
    </>
  );
}

// Held behind memo: the screen re-renders the scene five times a second for
// the scoreboard, and none of these read it.
const FloorM = React.memo(Floor);
const CourtDecalsM = React.memo(CourtDecals);
const PlayersAndBallM = React.memo(PlayersAndBall);

/* ------------------------------------------------------------------ */
/* Scene root.                                                         */
/* ------------------------------------------------------------------ */
function Scene({
  home, away, courtRef, visual, homeLabel, bodies, scoreboard, banners, homeNickname, homeCity, crowd, soundRef, replay, jumbo, benches, profile, era, tvYear = null,
}: Omit<Court3DProps, 'cameraView' | 'onSound' | 'quality'> & {
  soundRef: React.MutableRefObject<((kind: CourtSound) => void) | undefined>;
  profile: QualityProfile;
  era: EraArena;
}) {
  const [fontSettled, setFontSettled] = useState(false);
  useEffect(() => {
    let live = true;
    const settle = () => { if (live) setFontSettled(true); };
    loadPainterFont().finally(settle);
    const t = setTimeout(settle, FONT_WAIT);
    return () => { live = false; clearTimeout(t); };
  }, []);
  const rich = fontSettled && painterReady();
  const { lights } = era;
  return (
    <>
      <ArenaEnvironment primary={home.primary} secondary={home.secondary} profile={profile} era={era} />
      {/* Arena lighting: warm overhead key casting soft real-time shadows onto the
          glossy PBR hardwood, opposite soft fill, and far-side rim light. */}
      <hemisphereLight args={[lights.hemiSky, '#2e2012', profile.pbr ? 0.58 : 0.5]} />
      <ambientLight intensity={profile.pbr ? 0.22 : 0.3} color={lights.ambientColor} />
      <directionalLight
        position={[24, 96, 36]}
        intensity={(profile.pbr ? 2.15 : 1.9) * lights.keyScale}
        color={lights.keyColor}
        castShadow={profile.shadows}
        shadow-mapSize-width={profile.shadowMapSize}
        shadow-mapSize-height={profile.shadowMapSize}
        shadow-camera-left={-62}
        shadow-camera-right={62}
        shadow-camera-top={42}
        shadow-camera-bottom={-42}
        shadow-camera-near={30}
        shadow-camera-far={175}
        shadow-bias={-0.0005}
        shadow-normalBias={0.05}
      />
      {profile.pbr ? (
        <directionalLight position={[-32, 82, -26]} intensity={0.75} color={lights.fillColor} />
      ) : null}
      <directionalLight position={[-18, 42, -98]} intensity={profile.pbr ? 1.0 : 1.25} color={lights.rimColor} />

      {fontSettled ? (
        <FloorM
          wood={visual?.floorColor ?? DEFAULT_FLOOR_COLOR}
          primary={home.primary}
          secondary={home.secondary}
          label={homeLabel ?? 'NBA'}
          pixelText={!rich || !homeNickname}
          profile={profile}
          era={era}
          year={tvYear}
        />
      ) : null}
      {rich && homeNickname ? (
        <CourtDecalsM primary={home.primary} secondary={home.secondary} nickname={homeNickname} city={homeCity} profile={profile} era={era} />
      ) : null}
      <Arena
        primary={home.primary}
        secondary={home.secondary}
        courtRef={courtRef}
        board={scoreboard}
        awayPrimary={away.primary}
        awaySecondary={away.secondary}
        homeLabel={homeLabel}
        homeNickname={homeNickname}
        homeCity={homeCity}
        banners={banners}
        hype={crowd}
        jumbo={jumbo}
        benches={benches}
        quality={profile}
        era={era}
      />
      <PlayersAndBallM
        home={home}
        away={away}
        courtRef={courtRef}
        bodies={bodies}
        onSound={soundRef}
        slow={replay?.slow ?? 1}
        profile={profile}
      />
    </>
  );
}

export default function Court3D({
  home, away, courtRef, visual, cameraView = 'iso', homeLabel, bodies, scoreboard, insets, banners,
  homeNickname, homeCity, crowd, onSound, onTap, replay, jumbo, benches, tvYear = null, quality,
  momentShot = null, onMomentAnchor,
}: Court3DProps) {
  const profile = QUALITY_PROFILES[quality ?? defaultQuality3D()];
  const era = eraArenaFor(tvYear);
  // The share of the screen's pixels the 3D view draws, scaled back up to fill
  // it. expo-gl always renders at the view's native resolution (R3F pins dpr
  // there), so the only way to draw fewer pixels is a smaller GLView,
  // stretched. Each quality tier sets its share (quality.ts nativeRenderScale);
  // the web build renders full size (its canvas has its own dpr).
  const renderScale = Platform.OS === 'web' ? 1 : profile.nativeRenderScale;
  const soundRef = useRef(onSound);
  soundRef.current = onSound;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  const onAnchorRef = useRef(onMomentAnchor);
  onAnchorRef.current = onMomentAnchor;
  const momentActiveRef = useRef(!!momentShot);
  momentActiveRef.current = !!momentShot;
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const landscapePhone = !!box && box.h < 500 && box.w > box.h;
  const replaySide = replay?.hoopSide ?? 0;
  const replayPreset = useMemo<CameraPreset | null>(() => (replaySide === 0 ? null : {
    angle: replaySide > 0 ? -0.5 : Math.PI + 0.5,
    elev: 0.2, dist: 42, autoRotate: false, follow: 1, targetY: 6, lag: 0.02, instant: true, halfWidth: 9, actionTrack: true,
  }), [replaySide]);
  const landscapePreset = !landscapePhone ? null
    : cameraView === 'tv' ? TV_LANDSCAPE_PRESET
      : cameraView === 'close' ? CLOSE_LANDSCAPE_PRESET : null;
  const preset = replayPreset ?? landscapePreset ?? CAMERA_PRESETS[cameraView];
  const camState = useRef<CameraDragState>({
    angle: CAMERA_PRESETS.iso.angle, elev: CAMERA_PRESETS.iso.elev, dist: CAMERA_PRESETS.iso.dist, dragging: false,
  });
  // Snap the initial framing once layout arrives (before Canvas mounts) so opening
  // in landscape TV doesn't visibly swing in from the iso overview.
  const camInit = useRef(false);
  if (box && !camInit.current) {
    camInit.current = true;
    camState.current.angle = preset.angle;
    camState.current.elev = preset.elev;
    camState.current.dist = preset.dist;
  }
  const last = useRef({ x: 0, y: 0 });
  const tapStart = useRef({ x: 0, y: 0, t: 0, moved: false });

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          if (!momentActiveRef.current) camState.current.dragging = true;
          const x = e.nativeEvent.pageX;
          const y = e.nativeEvent.pageY;
          last.current = { x, y };
          tapStart.current = { x, y, t: Date.now(), moved: false };
        },
        onPanResponderMove: (e: GestureResponderEvent) => {
          if (momentActiveRef.current) return;
          const x = e.nativeEvent.pageX;
          const y = e.nativeEvent.pageY;
          const dx = x - last.current.x;
          const dy = y - last.current.y;
          if (!tapStart.current.moved && Math.hypot(x - tapStart.current.x, y - tapStart.current.y) >= 8) {
            tapStart.current.moved = true;
          }
          camState.current.angle += dx * 0.005;
          camState.current.elev = Math.max(0.1, Math.min(1.4, camState.current.elev - dy * 0.004));
          last.current = { x, y };
        },
        onPanResponderRelease: (e: GestureResponderEvent) => {
          camState.current.dragging = false;
          const drift = Math.hypot(e.nativeEvent.pageX - tapStart.current.x, e.nativeEvent.pageY - tapStart.current.y);
          if (!tapStart.current.moved && drift < 8 && Date.now() - tapStart.current.t < 250) {
            onTapRef.current?.();
          }
        },
        onPanResponderTerminate: () => { camState.current.dragging = false; },
      }),
    [],
  );

  const scaledInsets = useMemo(
    () => (insets ? {
      top: insets.top * renderScale,
      bottom: insets.bottom * renderScale,
      left: (insets.left ?? 0) * renderScale,
      right: (insets.right ?? 0) * renderScale,
    } : undefined),
    [insets?.top, insets?.bottom, insets?.left, insets?.right, renderScale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <View
      style={{ flex: 1, overflow: 'hidden' }}
      onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      {...responder.panHandlers}
    >
      {box ? (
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
            shadows={profile.shadows ? 'percentage' : false}
            pointerEvents="none"
            camera={{ fov: BASE_FOV, near: 0.5, far: 1200 }}
            style={{ flex: 1 }}
          >
            <FrameDriver />
            <color attach="background" args={['#06080f']} />
            <fog attach="fog" args={['#06080f', 175, 540]} />
            <CameraRig
              stateRef={camState}
              preset={preset}
              courtRef={courtRef}
              insets={scaledInsets}
              momentShot={momentShot}
              onAnchorRef={onAnchorRef}
              renderScale={renderScale}
            />
            {__DEV__ ? <RenderProbe /> : null}
            {SPIKE_ENABLED ? <SkinnedSpike pbr={profile.pbr} /> : null}
            <Scene
              home={home} away={away} courtRef={courtRef} visual={visual} homeLabel={homeLabel} bodies={bodies}
              scoreboard={scoreboard} banners={banners} homeNickname={homeNickname} homeCity={homeCity} crowd={crowd} soundRef={soundRef}
              replay={replay} jumbo={jumbo} benches={benches} profile={profile} era={era} tvYear={tvYear}
            />
            <EraTVPass year={tvYear} renderScale={renderScale} />
          </Canvas>
        </View>
      ) : null}
      {SPIKE_ENABLED ? <SpikeOverlay top={(insets?.top ?? 0) + 6} /> : null}
    </View>
  );
}
