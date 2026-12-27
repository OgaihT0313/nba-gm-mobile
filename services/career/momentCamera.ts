// Pure over-the-shoulder camera framing & 3D anchor lookup for Minha Carreira
// moments (zero React or three.js imports so check_moments.ts can test edge
// positions, angular separation, and portrait/landscape framing in Node).
import type { CourtState, PlayerState } from '../watchDirector';

export type MomentShotKind = 'ball' | 'offball' | 'defense';

export type MomentAnchorKind =
  | 'ball'      // deny: close ring on the ball
  | 'teammate'  // pass: close ring on the open teammate
  | 'screen'    // screen: close ring on the defender to screen
  | 'defender'  // stay, contest, and side-lean arrows: on your man
  | 'pivot';    // help: close ring on their center / interior big

export interface MomentShotSpec {
  playerId: string;
  /** +1 when the relevant hoop is at +X (attacked on offense, defended on defense), -1 for -X. */
  hoopSide: 1 | -1;
  kind: MomentShotKind;
  /** False while choosing (~15.5 ft back), true while executing (~10-11.5 ft back). */
  tight: boolean;
  /** Which 3D target to project to screen coordinates during execution. */
  anchor?: MomentAnchorKind;
  /** Opponent player ID assigned to guard you. */
  defenderId?: string;
  /** Locked pass receiver ID so the ring, camera, and staged pass always target the same teammate. */
  targetPlayerId?: string;
}

export interface CamVec3 {
  x: number;
  y: number;
  z: number;
}

export interface MomentCameraPose {
  pos: CamVec3;
  target: CamVec3;
  /** Base vertical FOV before aspect adjustment (40..45 deg on landscape). */
  fov: number;
}

export interface ProjectedPoint {
  /** Normalized device X in [-1, 1] (-1 left, +1 right). */
  x: number;
  /** Normalized device Y in [-1, 1] (-1 bottom, +1 top). */
  y: number;
  /** Distance along the camera's forward axis, ft. */
  depth: number;
}

const RIM_X = 41.75;
const RIM_Y = 10.0;
const BOARD_X = 43.0;
const BOWL_INSET_L = 62;
const BOWL_INSET_W = 37;
const BOWL_ROW_DEPTH = 2.7;
const BOWL_ROW_RISE = 1.7;
const BOWL_ROWS = 14;
const CAMERA_CLEARANCE = 4;

// Keep camera well inside the lower stands bowl and clear of court-end stanchions.
const MAX_CAM_X = 56;
const MAX_CAM_Z = 32;
// Half-width of a standing player's shoulders/torso in feet, used for screen-overlap checks.
const BODY_HALF_W = 1.05;
/** Minimum lateral clearance (ft) from any defender to the pass segment for a lane to count as clean. */
export const PASS_LANE_CLEAR_FT = 2.5;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Mirrors Court3D's groundUnder so pure tests enforce the exact same stands floor. */
export const arenaGroundUnder = (x: number, z: number): number => {
  const out = Math.max(Math.abs(x) - BOWL_INSET_L, Math.abs(z) - BOWL_INSET_W);
  if (out <= 0) return 0;
  const row = Math.min(BOWL_ROWS - 1, Math.floor(out / BOWL_ROW_DEPTH));
  return 1 + row * BOWL_ROW_RISE + 3.5;
};

/** True when a point lies inside either hoop's backboard/stanchion structure. */
export const isInsideHoopStructure = (p: CamVec3): boolean => {
  const ax = Math.abs(p.x);
  return ax >= 41.2 && ax <= 55.5 && Math.abs(p.z) <= 4.6 && p.y <= 14.5;
};

/** Effective vertical FOV used by both Court3D and pure framing checks for a given viewport aspect. */
export const momentFovForAspect = (baseFov: number, aspect: number): number =>
  (aspect < 0.85 ? clamp(baseFov / Math.max(0.72, aspect), baseFov, 58) : baseFov);

/** Pure right-handed Y-up perspective projection matching THREE.PerspectiveCamera.lookAt. */
export const projectMomentPoint = (
  p: CamVec3,
  pose: MomentCameraPose,
  aspect: number,
): ProjectedPoint => {
  const { pos, target } = pose;
  const fx = target.x - pos.x;
  const fy = target.y - pos.y;
  const fz = target.z - pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  const fwdX = fx / fl;
  const fwdY = fy / fl;
  const fwdZ = fz / fl;

  // right = normalize(forward x (0, 1, 0))
  const rl = Math.hypot(fwdZ, fwdX) || 1;
  const rX = -fwdZ / rl;
  const rZ = fwdX / rl;
  // camUp = right x forward
  const uX = -rZ * fwdY;
  const uY = rZ * fwdX - rX * fwdZ;
  const uZ = rX * fwdY;

  const vx = p.x - pos.x;
  const vy = p.y - pos.y;
  const vz = p.z - pos.z;
  const depth = vx * fwdX + vy * fwdY + vz * fwdZ;
  if (depth <= 0.1) return { x: 0, y: 0, depth };

  const cx = vx * rX + vz * rZ;
  const cy = vx * uX + vy * uY + vz * uZ;
  const effFov = momentFovForAspect(pose.fov, aspect);
  const tanY = Math.tan((effFov * Math.PI) / 360);
  const tanX = tanY * Math.max(0.35, aspect);
  return {
    x: cx / (depth * tanX),
    y: cy / (depth * tanY),
    depth,
  };
};

/**
 * Fraction [0..1] of `def`'s torso width that sits visibly beside `me`'s torso
 * from `pose` (1 = zero overlap, 0 = defender completely hidden behind you).
 */
export const defenderVisibleFraction = (
  me: PlayerState,
  def: PlayerState,
  pose: MomentCameraPose,
  aspect: number,
): number => {
  const meP = projectMomentPoint({ x: me.x, y: 4.2, z: me.z }, pose, aspect);
  const defP = projectMomentPoint({ x: def.x, y: 4.2, z: def.z }, pose, aspect);
  if (meP.depth <= 0.5 || defP.depth <= 0.5) return 0;
  // If the defender is closer to the camera than you, you cannot occlude him.
  if (defP.depth <= meP.depth) return 1;
  const effFov = momentFovForAspect(pose.fov, aspect);
  const tanX = Math.tan((effFov * Math.PI) / 360) * Math.max(0.35, aspect);
  const wMe = BODY_HALF_W / (meP.depth * tanX);
  const wDef = BODY_HALF_W / (defP.depth * tanX);
  if (wDef <= 1e-6) return 1;
  const overlap = Math.max(0, Math.min(meP.x + wMe, defP.x + wDef) - Math.max(meP.x - wMe, defP.x - wDef));
  return clamp(1 - overlap / (2 * wDef), 0, 1);
};

/**
 * Perpendicular distance (ft) from the closest body in `blockers` that projects
 * strictly between `from` and `to` (excluding endpoints). Returns Infinity when
 * no body sits along the passing segment.
 */
export const passLaneClearance = (
  from: { x: number; z: number },
  to: { x: number; z: number },
  blockers: { x: number; z: number }[],
): number => {
  const sx = to.x - from.x;
  const sz = to.z - from.z;
  const lenSq = sx * sx + sz * sz;
  if (lenSq < 1e-4) return 0;
  let minDist = Infinity;
  for (const b of blockers) {
    const t = ((b.x - from.x) * sx + (b.z - from.z) * sz) / lenSq;
    if (t <= 0.06 || t >= 0.94) continue;
    const cx = from.x + sx * t;
    const cz = from.z + sz * t;
    const d = Math.hypot(b.x - cx, b.z - cz);
    if (d < minDist) minDist = d;
  }
  return minDist;
};

/** True when no opponent stands within PASS_LANE_CLEAR_FT of the passing segment. */
export const isPassLaneClear = (
  from: { x: number; z: number },
  to: { x: number; z: number },
  opps: { x: number; z: number }[],
): boolean => passLaneClearance(from, to, opps) >= PASS_LANE_CLEAR_FT;

/**
 * Fraction [0..1] of `target`'s torso width not covered on screen by any closer
 * player (you, defenders, or other teammates) from `pose`.
 */
export const targetScreenVisibility = (
  target: PlayerState,
  players: PlayerState[],
  pose: MomentCameraPose,
  aspect: number,
): number => {
  const tP = projectMomentPoint({ x: target.x, y: 4.2, z: target.z }, pose, aspect);
  if (tP.depth <= 0.5) return 0;
  const effFov = momentFovForAspect(pose.fov, aspect);
  const tanX = Math.tan((effFov * Math.PI) / 360) * Math.max(0.35, aspect);
  const wT = BODY_HALF_W / (tP.depth * tanX);
  if (wT <= 1e-6) return 1;
  const tLo = tP.x - wT;
  const tHi = tP.x + wT;

  const intervals: [number, number][] = [];
  for (const pl of players) {
    if (pl.playerId === target.playerId) continue;
    const pP = projectMomentPoint({ x: pl.x, y: 4.2, z: pl.z }, pose, aspect);
    if (pP.depth <= 0.2 || pP.depth >= tP.depth - 0.25) continue;
    const wP = BODY_HALF_W / (pP.depth * tanX);
    const lo = Math.max(tLo, pP.x - wP);
    const hi = Math.min(tHi, pP.x + wP);
    if (hi > lo) intervals.push([lo, hi]);
  }
  if (intervals.length === 0) return 1;
  intervals.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let curLo = intervals[0][0];
  let curHi = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i][0] <= curHi) curHi = Math.max(curHi, intervals[i][1]);
    else {
      covered += curHi - curLo;
      curLo = intervals[i][0];
      curHi = intervals[i][1];
    }
  }
  covered += curHi - curLo;
  return clamp(1 - covered / (2 * wT), 0, 1);
};

/** True when the 3D segment a->b passes through either backboard glass plane. */
const crossesBackboard = (a: CamVec3, b: CamVec3): boolean => {
  for (const s of [1, -1] as const) {
    const bx = s * BOARD_X;
    const dx = b.x - a.x;
    if (Math.abs(dx) < 1e-4) continue;
    const t = (bx - a.x) / dx;
    if (t <= 0.02 || t >= 0.98) continue;
    const iy = a.y + (b.y - a.y) * t;
    const iz = a.z + (b.z - a.z) * t;
    if (Math.abs(iz) <= 3.8 && iy >= 8.5 && iy <= 14.5) return true;
  }
  return false;
};

const findDefender = (court: CourtState, me: PlayerState, defenderId?: string): PlayerState | undefined => {
  const opps = court.players.filter((p) => p.side !== me.side);
  if (defenderId) {
    const byId = opps.find((p) => p.playerId === defenderId);
    if (byId) return byId;
  }
  const bySlot = opps.find((p) => p.slot === me.slot);
  if (bySlot) return bySlot;
  return [...opps].sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
};

const baseSightDir = (
  court: CourtState,
  me: PlayerState,
  shot: MomentShotSpec,
): { dirX: number; dirZ: number; distFocus: number; focusX: number; focusZ: number; targetY: number } => {
  const hoopX = shot.hoopSide * RIM_X;
  let focusX = hoopX;
  let focusZ = 0;
  // Aim near chest/waist height so tight shots show knees to head while keeping the rim in frame.
  let targetY = shot.tight ? 3.5 : 4.2;

  if (shot.kind === 'offball') {
    const holder = court.players.find((p) => p.side === me.side && p.hasBall && p.playerId !== me.playerId);
    if (holder) {
      focusX = hoopX * 0.55 + holder.x * 0.45;
      focusZ = holder.z * 0.45;
    }
    targetY = shot.tight ? 3.5 : 4.1;
  } else if (shot.kind === 'defense') {
    const man = findDefender(court, me, shot.defenderId)
      ?? court.players.find((p) => p.side !== me.side && p.hasBall);
    if (man) {
      focusX = man.x * 0.72 + court.ball.x * 0.28;
      focusZ = man.z * 0.72 + court.ball.z * 0.28;
    } else {
      focusX = 0;
      focusZ = 0;
    }
    targetY = shot.tight ? 3.4 : 4.0;
  }

  let dx = focusX - me.x;
  let dz = focusZ - me.z;
  let distFocus = Math.hypot(dx, dz);
  if (distFocus < 4.5) {
    dx = shot.kind === 'defense' ? -shot.hoopSide : shot.hoopSide;
    dz = -me.z * 0.15;
    distFocus = Math.hypot(dx, dz) || 1;
  }
  return { dirX: dx / distFocus, dirZ: dz / distFocus, distFocus, focusX, focusZ, targetY };
};

/**
 * Selects the best open teammate to receive a pass: prioritizes (1) space from
 * defenders, (2) a clean passing lane from `me` to the receiver, and (3) screen
 * visibility (not covered by you or a defender); distance and framing are
 * tie-breakers afterward.
 */
export const selectPassTarget = (
  court: CourtState,
  shot: MomentShotSpec,
  pose?: MomentCameraPose | null,
  aspect = 16 / 9,
): PlayerState | null => {
  const me = court.players.find((p) => p.playerId === shot.playerId);
  if (!me) return null;
  const mates = court.players.filter((p) => p.side === me.side && p.playerId !== me.playerId && !p.hasBall);
  if (!mates.length) {
    return court.players.find((p) => p.side === me.side && p.playerId !== me.playerId) ?? null;
  }
  if (shot.targetPlayerId) {
    const locked = mates.find((m) => m.playerId === shot.targetPlayerId);
    if (locked) return locked;
  }

  const opps = court.players.filter((p) => p.side !== me.side);
  const { dirX, dirZ } = baseSightDir(court, me, shot);
  let best: PlayerState | null = null;
  let bestScore = -Infinity;

  for (const m of mates) {
    const nearestDef = opps.reduce((d, o) => Math.min(d, Math.hypot(o.x - m.x, o.z - m.z)), Infinity);
    const laneDist = passLaneClearance(me, m, opps);
    const blockersInLane = opps.filter((o) => passLaneClearance(me, m, [o]) < PASS_LANE_CLEAR_FT).length;
    const otherMates = mates.filter((o) => o.playerId !== m.playerId);
    const mateInLane = passLaneClearance(me, m, otherMates) < 1.6;

    // 1. Space around the receiver.
    let score = Math.min(10, nearestDef) * 1.6;
    if (nearestDef < 3.2) score -= (3.2 - nearestDef) * 10;

    // 2. Clean passing lane from you to the receiver (dominant over frame/distance).
    if (laneDist >= PASS_LANE_CLEAR_FT) {
      score += 36 + Math.min(6, laneDist - PASS_LANE_CLEAR_FT);
    } else {
      score -= 38 * (1 - laneDist / PASS_LANE_CLEAR_FT) + Math.max(0, blockersInLane - 1) * 12;
    }
    if (mateInLane) score -= 12;

    // 3. Unoccluded screen visibility (not hidden behind you or defenders).
    if (pose) {
      const vis = targetScreenVisibility(m, court.players, pose, aspect);
      score += vis >= 0.7 ? 16 : -(0.7 - vis) * 60;
    } else {
      // Without a settled pose, approximate an over-the-shoulder sightline behind `me`.
      const approxFrom = { x: me.x - dirX * 11, z: me.z - dirZ * 11 };
      const sightOpps = passLaneClearance(approxFrom, m, opps);
      if (sightOpps < 1.8) score -= (1.8 - sightOpps) * 14;
      // Avoid receivers directly behind your own torso along the sightline.
      const meOnSight = passLaneClearance(approxFrom, m, [me]);
      if (meOnSight < 1.5) score -= (1.5 - meOnSight) * 10;
    }

    // 4. Distance comfort and viewing frame only after space, lane, and visibility.
    const mx = m.x - me.x;
    const mz = m.z - me.z;
    const md = Math.hypot(mx, mz) || 1;
    score -= Math.abs(md - 18) * 0.22;
    if (md < 5.5) score -= (5.5 - md) * 3;
    const forwardDot = (mx * dirX + mz * dirZ) / md;
    score += forwardDot * 3.0;
    if (pose) {
      const pr = projectMomentPoint({ x: m.x, y: 4.3, z: m.z }, pose, aspect);
      if (pr.depth > 1.5 && Math.abs(pr.x) <= 0.80 && pr.y >= -0.72 && pr.y <= 0.80) score += 4;
    }

    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
};

/**
 * Resolves the 3D world point that a closing ring or defender-lean arrow should
 * lock onto for the active moment option.
 */
export const momentAnchorWorld = (
  court: CourtState,
  shot: MomentShotSpec,
  pose?: MomentCameraPose | null,
  aspect = 16 / 9,
): CamVec3 | null => {
  if (!shot.anchor) return null;
  const me = court.players.find((p) => p.playerId === shot.playerId);
  if (!me) return null;

  switch (shot.anchor) {
    case 'ball':
      return { x: court.ball.x, y: Math.max(2.6, court.ball.y), z: court.ball.z };

    case 'teammate': {
      const chosen = selectPassTarget(court, shot, pose, aspect);
      return chosen ? { x: chosen.x, y: 4.3, z: chosen.z } : null;
    }

    case 'screen': {
      const holder = court.players.find((p) => p.side === me.side && p.hasBall && p.playerId !== me.playerId);
      const opps = court.players.filter((p) => p.side !== me.side);
      const target = holder
        ? opps.find((o) => o.slot === holder.slot)
          ?? [...opps].sort((a, b) => Math.hypot(a.x - holder.x, a.z - holder.z) - Math.hypot(b.x - holder.x, b.z - holder.z))[0]
        : findDefender(court, me, shot.defenderId);
      return target ? { x: target.x, y: 4.3, z: target.z } : null;
    }

    case 'pivot': {
      const opps = court.players.filter((p) => p.side !== me.side);
      const hoopX = shot.hoopSide * RIM_X;
      const big = opps.find((o) => o.slot === 'C')
        ?? opps.find((o) => o.slot === 'PF')
        ?? [...opps].sort((a, b) => Math.hypot(a.x - hoopX, a.z) - Math.hypot(b.x - hoopX, b.z))[0];
      return big ? { x: big.x, y: 4.5, z: big.z } : null;
    }

    case 'defender': {
      const def = findDefender(court, me, shot.defenderId);
      return def ? { x: def.x, y: 4.6, z: def.z } : null;
    }
  }
};

/**
 * Evaluates a grid of camera candidates (lateral offset, elevation, distance, yaw,
 * and target blend when an execution anchor must stay in frame) and picks the
 * lowest-cost framing that:
 *   - stays clear of stands, backboard/stanchion, and other players;
 *   - separates your body from your defender (>= ~60% of defender visible);
 *   - keeps your knees/hips/head and the attacked basket in frame;
 *   - keeps any active execution anchor (`pass`, `screen`, `deny`, `help`, etc.) inside the viewport.
 */
export const computeMomentCamera = (
  court: CourtState,
  shot: MomentShotSpec,
  aspect = 16 / 9,
): MomentCameraPose | null => {
  const me = court.players.find((p) => p.playerId === shot.playerId);
  if (!me) return null;

  const { dirX, dirZ, distFocus, targetY } = baseSightDir(court, me, shot);
  const perpX = -dirZ;
  const perpZ = dirX;
  const def = findDefender(court, me, shot.defenderId);
  const rimPt: CamVec3 = { x: shot.hoopSide * RIM_X, y: RIM_Y, z: 0 };

  const lookAhead = Math.min(shot.tight ? 6.8 : 10.0, distFocus * (shot.kind === 'ball' ? 0.34 : 0.40));
  const baseTarget: CamVec3 = {
    x: me.x + dirX * lookAhead,
    y: targetY,
    z: me.z + dirZ * lookAhead,
  };

  // Resolve the anchor ahead of time so tight execution shots can turn or pull back to frame it.
  const passTarget = shot.anchor === 'teammate' ? selectPassTarget(court, shot, null, aspect) : null;
  const anchorPt = passTarget
    ? { x: passTarget.x, y: 4.3, z: passTarget.z }
    : (shot.anchor ? momentAnchorWorld(court, shot, null, aspect) : null);
  const targetCandidates: { tgt: CamVec3; pen: number }[] = [{ tgt: baseTarget, pen: 0 }];
  if (anchorPt && shot.tight) {
    targetCandidates.push(
      {
        tgt: {
          x: baseTarget.x * 0.55 + anchorPt.x * 0.45,
          y: baseTarget.y * 0.6 + anchorPt.y * 0.4,
          z: baseTarget.z * 0.55 + anchorPt.z * 0.45,
        },
        pen: 3,
      },
      {
        tgt: {
          x: baseTarget.x * 0.25 + anchorPt.x * 0.75,
          y: baseTarget.y * 0.4 + anchorPt.y * 0.6,
          z: baseTarget.z * 0.25 + anchorPt.z * 0.75,
        },
        pen: 7,
      },
    );
    if (passTarget) {
      // Allow swinging toward a wide-open weak-side receiver so he sits cleanly in frame.
      targetCandidates.push({
        tgt: {
          x: me.x * 0.3 + anchorPt.x * 0.7,
          y: 3.9,
          z: me.z * 0.3 + anchorPt.z * 0.7,
        },
        pen: 10,
      });
    }
  }

  const baseDist = shot.tight ? 11.0 : 15.5;
  const baseY = shot.tight ? 7.0 : 8.2;
  const fov = shot.tight ? 44 : 42;

  // Wider lateral offsets let the camera step far enough aside to uncover the defender behind your torso.
  const sideOffsets = [3.2, -3.2, 5.2, -5.2, 7.2, -7.2];
  const heightOffsets = [0, 2.0, 4.2];
  // When an anchor must also fit in a narrow portrait frame, allow pulling back farther.
  const distScales = anchorPt && shot.tight ? [1.0, 1.25, 1.55, 0.86] : [1.0, 0.86];
  const yawAngles = passTarget && shot.tight
    ? [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35]
    : anchorPt && shot.tight
      ? [0, 0.45, -0.45, 0.85, -0.85]
      : [0, 0.55, -0.55];

  let bestPose: MomentCameraPose | null = null;
  let bestCost = Infinity;

  for (const tc of targetCandidates) {
    for (const yaw of yawAngles) {
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const rDirX = dirX * cy - dirZ * sy;
      const rDirZ = dirX * sy + dirZ * cy;
      const rPerpX = -rDirZ;
      const rPerpZ = rDirX;

      for (const dScale of distScales) {
        const dist = baseDist * dScale;
        for (const sideOff of sideOffsets) {
          for (const hOff of heightOffsets) {
            const px = me.x - rDirX * dist + rPerpX * sideOff;
            const pz = me.z - rDirZ * dist + rPerpZ * sideOff;
            const py = baseY + hOff;
            const cand: CamVec3 = { x: px, y: py, z: pz };
            const pose: MomentCameraPose = { pos: cand, target: tc.tgt, fov };

            let cost = tc.pen
              + Math.abs(Math.abs(sideOff) - 3.2) * 0.75
              + hOff * 0.85
              + Math.abs(dScale - 1) * 14
              + Math.abs(yaw) * 12
              + Math.abs(pz) * 0.04;

            // Hard penalties for stands / arena boundaries.
            const overX = Math.max(0, Math.abs(px) - MAX_CAM_X);
            const overZ = Math.max(0, Math.abs(pz) - MAX_CAM_Z);
            if (overX > 0) cost += 600 + overX * 200;
            if (overZ > 0) cost += 600 + overZ * 200;
            const minFloor = arenaGroundUnder(px, pz) + CAMERA_CLEARANCE;
            if (py < minFloor) cost += 500 + (minFloor - py) * 150;

            // Hard penalties for hoop stanchion / backboard collision or looking through the glass.
            if (isInsideHoopStructure(cand)) cost += 1400;
            if (crossesBackboard(cand, tc.tgt)) cost += 1000;

            // Penalize sitting inside another player or having someone block the line of sight to `me`.
            const segX = me.x - px;
            const segZ = me.z - pz;
            const segLenSq = segX * segX + segZ * segZ || 1;
            for (const pl of court.players) {
              if (pl.playerId === me.playerId) continue;
              const dCam = Math.hypot(px - pl.x, pz - pl.z);
              if (dCam < 4.2 && py < 9.5) {
                cost += 220 + (4.2 - dCam) * 160;
              }
              const tProj = ((pl.x - px) * segX + (pl.z - pz) * segZ) / segLenSq;
              if (tProj > 0.05 && tProj < 0.92) {
                const cx = px + segX * tProj;
                const cz = pz + segZ * tProj;
                const dRay = Math.hypot(pl.x - cx, pl.z - cz);
                const rayY = py + (3.8 - py) * tProj;
                if (dRay < 4.0 && rayY < 7.4) {
                  cost += 180 + (4.0 - dRay) * 140;
                }
              }
            }

            // Keep you cleanly framed from knees to head in the central strip (never cut at waist).
            const meKnees = projectMomentPoint({ x: me.x, y: 1.6, z: me.z }, pose, aspect);
            const meHead = projectMomentPoint({ x: me.x, y: 6.6, z: me.z }, pose, aspect);
            const meTorso = projectMomentPoint({ x: me.x, y: 4.3, z: me.z }, pose, aspect);
            if (meTorso.depth <= 2) {
              cost += 800;
            } else {
              if (meKnees.y < -0.74) cost += (-0.74 - meKnees.y) * 260;
              if (meHead.y > 0.82) cost += (meHead.y - 0.82) * 220;
              const maxMeX = anchorPt && shot.tight ? 0.62 : 0.36;
              if (Math.abs(meTorso.x) > maxMeX) cost += (Math.abs(meTorso.x) - maxMeX) * 180;
            }

            // Angular/body separation so your torso never hides your defender (target >= 60% visible).
            if (def) {
              const vis = defenderVisibleFraction(me, def, pose, aspect);
              if (vis < 0.65) cost += (0.65 - vis) * 420;
              const defP = projectMomentPoint({ x: def.x, y: 4.2, z: def.z }, pose, aspect);
              if (defP.depth <= 1 || Math.abs(defP.x) > 0.82 || Math.abs(defP.y) > 0.82) {
                cost += 120;
              }
            }

            // Keep the attacked basket visible on offense (when not swinging hard to frame a side pass).
            if (shot.kind !== 'defense' && shot.anchor !== 'teammate' && shot.anchor !== 'screen') {
              const rimP = projectMomentPoint(rimPt, pose, aspect);
              if (rimP.depth <= 2) {
                cost += 280;
              } else {
                const exX = Math.max(0, Math.abs(rimP.x) - 0.86);
                const exY = Math.max(0, rimP.y - 0.88, -0.75 - rimP.y);
                if (exX > 0 || exY > 0) cost += (exX + exY) * 240;
              }
            }

            // Execution anchor MUST stay comfortably inside the viewport so the ring never clamps off-target.
            if (anchorPt && shot.tight) {
              const ancP = projectMomentPoint(anchorPt, pose, aspect);
              if (ancP.depth <= 1.5) {
                cost += 900;
              } else {
                const exX = Math.max(0, Math.abs(ancP.x) - 0.72);
                const exY = Math.max(0, ancP.y - 0.72, -0.66 - ancP.y);
                if (exX > 0 || exY > 0) cost += 260 + (exX + exY) * 520;
              }
              // Keep the chosen pass target visually unoccluded (never hidden behind you or a defender).
              if (passTarget) {
                const tVis = targetScreenVisibility(passTarget, court.players, pose, aspect);
                if (tVis < 0.72) cost += (0.72 - tVis) * 480;
              }
            }

            if (cost < bestCost) {
              bestCost = cost;
              bestPose = pose;
            }
          }
        }
      }
    }
  }

  const chosen = bestPose ?? {
    pos: { x: me.x - dirX * baseDist + perpX * 3.2, y: baseY, z: me.z - dirZ * baseDist + perpZ * 3.2 },
    target: baseTarget,
    fov,
  };
  const safeX = clamp(chosen.pos.x, -MAX_CAM_X, MAX_CAM_X);
  const safeZ = clamp(chosen.pos.z, -MAX_CAM_Z, MAX_CAM_Z);
  const safeY = Math.max(chosen.pos.y, arenaGroundUnder(safeX, safeZ) + CAMERA_CLEARANCE);

  return {
    pos: { x: safeX, y: safeY, z: safeZ },
    target: chosen.target,
    fov: chosen.fov,
  };
};
