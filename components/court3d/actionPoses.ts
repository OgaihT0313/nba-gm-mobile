import type { ActionVariant, DribbleHand, PlayerAction } from '../../services/watchDirector';

// Pure procedural action poses for basketball finishes, catches, rim hangs,
// and post-play reactions. Everything is a deterministic function of
// (action, actionT, variant, bodyScale, reachFt, ballY) — no timers and no
// per-frame allocations — so slow-motion and scrubbing backwards in replays
// stay exact.
//
// Coordinate & sign conventions (canonical pose space; PlayerRig mirrors X once
// when writing driver joints so anatomical right = -X = forward x up):
//   +Z = forward (facing), +Y = up; R = anatomical right, L = anatomical left.
//   X rotations: negative swings downward limbs forward/up (-PI = straight up),
//                positive swings backward (knees bend +X; wrists flex forward +X).
//   Z rotations: +Z abducts R arm/leg outward, -Z abducts L arm/leg outward.
//   Y rotations: positive rotates a bent forearm toward canonical +X (inward for L, outward for R).
//   Neck X: negative tilts head up, positive drops chin down.

export interface Pose {
  lean: number;
  hipLx: number; hipRx: number; hipLz: number; hipRz: number;
  kneeL: number; kneeR: number;
  shLx: number; shRx: number; shLy: number; shRy: number; shLz: number; shRz: number;
  elL: number; elR: number;
  wrL: number; wrR: number;
  headPitch: number;
}

export const POSE_KEYS: readonly (keyof Pose)[] = [
  'lean',
  'hipLx', 'hipRx', 'hipLz', 'hipRz',
  'kneeL', 'kneeR',
  'shLx', 'shRx', 'shLy', 'shRy', 'shLz', 'shRz',
  'elL', 'elR',
  'wrL', 'wrR',
  'headPitch',
];

export const createPose = (): Pose => ({
  lean: 0,
  hipLx: 0, hipRx: 0, hipLz: 0, hipRz: 0,
  kneeL: 0, kneeR: 0,
  shLx: 0, shRx: 0, shLy: 0, shRy: 0, shLz: 0, shRz: 0,
  elL: 0, elR: 0,
  wrL: 0, wrR: 0,
  headPitch: 0,
});

export interface ActionMeta {
  /** True when the action overrides the locomotion/idle base pose. */
  active: boolean;
  /** Jump height in unscaled body feet (world jump = leap * bodyScale). */
  leap: number;
  /** Crouch/gather dip in unscaled feet (subtracted from hips height). */
  gather: number;
  /** Extra spine twist around Y (rad). */
  spineTwist: number;
  /** Extra whole-body yaw offset around Y (rad), e.g. reverse layup turn. */
  bodyYaw: number;
  /** Local X lateral shift in unscaled feet (crossover weight shift, on-ball sway). */
  bodyX: number;
  /** Local Z body shift in unscaled feet (e.g. rim hang reach, step-back, post bumps). */
  bodyZ: number;
  /** Weight [0,1] of action leg joints overriding base locomotion (1 = full override). */
  legBlend: number;
  /** Weight [0,1] of pose.headPitch overriding default ball-elevation pitch. */
  headOverride: number;
  /** Free-throw tiptoe rise [0,1]: plantar-flexes feet without jumping. */
  tiptoe: number;
}

export const createActionMeta = (): ActionMeta => ({
  active: false,
  leap: 0,
  gather: 0,
  spineTwist: 0,
  bodyYaw: 0,
  bodyX: 0,
  bodyZ: 0,
  legBlend: 1,
  headOverride: 0,
  tiptoe: 0,
});

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (v: number) => {
  const c = clamp01(v);
  return c * c * (3 - 2 * c);
};
const hump = (t: number, from: number, to: number) => Math.sin(Math.PI * clamp01((t - from) / (to - from)));

/* ------------------------------------------------------------------ */
/* Free-throw routine ball phase (shared between pose and Court3D).    */
/* ------------------------------------------------------------------ */
// Within gather [0..0.4]: two bounces in [0..0.176], gather to two hands in
// [0.176..0.22], breathe + dip + tiptoe release in [0.22..0.40].
const FT_BOUNCE_1_END = 0.088;
const FT_BOUNCE_2_END = 0.176;
const FT_GATHER_END = 0.224;

export interface FreeThrowBallOut {
  mode: 'bounce' | 'gather' | 'two_hands';
  /** 0 = on the floor, 1 = in the right hand (parabolic bounce). */
  bounceH: number;
  /** 0 = right hand, 1 = midpoint of both hands. */
  twoHandBlend: number;
}

export const freeThrowBallState = (t: number, out: FreeThrowBallOut): void => {
  if (t < FT_BOUNCE_2_END) {
    const p = t < FT_BOUNCE_1_END
      ? t / FT_BOUNCE_1_END
      : (t - FT_BOUNCE_1_END) / (FT_BOUNCE_2_END - FT_BOUNCE_1_END);
    const k = 2 * clamp01(p) - 1;
    out.mode = 'bounce';
    out.bounceH = k * k;
    out.twoHandBlend = 0;
  } else if (t < FT_GATHER_END) {
    out.mode = 'gather';
    out.bounceH = 1;
    out.twoHandBlend = smooth((t - FT_BOUNCE_2_END) / (FT_GATHER_END - FT_BOUNCE_2_END));
  } else {
    out.mode = 'two_hands';
    out.bounceH = 1;
    out.twoHandBlend = 1;
  }
};

/* ------------------------------------------------------------------ */
/* Reach & leap helpers.                                               */
/* ------------------------------------------------------------------ */
const LEAP_CONTEST = 1.0;
const LEAP_REBOUND = 2.15;
const TARGET_DUNK_PALM_Y = 10.68;  // feet (lands cleanly in [10.3, 11.0] for any height)
const TARGET_HANG_WRIST_Y = 10.0;  // feet (places hand_L/hand_R right on rim height)
const WRIST_TO_PALM_FT = 0.28;     // 0.085 m palm offset past hand_L/hand_R
const DEFAULT_RIM_DIST = 2.2;
const HANG_ARM_Z = 0.77;           // unscaled local Z from torso to wrist at shX=-2.62, el=-0.22
const DUNK_ARM_Z = 0.97;           // unscaled local Z from torso to wrist at shX=-2.52, el=-0.18

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

const resetPose = (p: Pose, m: ActionMeta) => {
  p.lean = 0;
  p.hipLx = 0; p.hipRx = 0; p.hipLz = -0.06; p.hipRz = 0.06;
  p.kneeL = 0.22; p.kneeR = 0.22;
  p.shLx = -0.2; p.shRx = -0.2;
  p.shLy = 0; p.shRy = 0;
  p.shLz = -0.14; p.shRz = 0.14;
  p.elL = -0.35; p.elR = -0.35;
  p.wrL = 0; p.wrR = 0;
  p.headPitch = 0;
  m.active = false;
  m.leap = 0;
  m.gather = 0;
  m.spineTwist = 0;
  m.bodyYaw = 0;
  m.bodyX = 0;
  m.bodyZ = 0;
  m.legBlend = 1;
  m.headOverride = 0;
  m.tiptoe = 0;
};

/** Mirror a right-handed canonical pose across the sagittal plane (+X <-> -X) in place. */
const mirrorPose = (p: Pose, m: ActionMeta) => {
  let tmp = p.hipLx; p.hipLx = p.hipRx; p.hipRx = tmp;
  tmp = p.kneeL; p.kneeL = p.kneeR; p.kneeR = tmp;
  tmp = p.hipLz; p.hipLz = -p.hipRz; p.hipRz = -tmp;
  tmp = p.shLx; p.shLx = p.shRx; p.shRx = tmp;
  tmp = p.shLz; p.shLz = -p.shRz; p.shRz = -tmp;
  tmp = p.shLy; p.shLy = -p.shRy; p.shRy = -tmp;
  tmp = p.elL; p.elL = p.elR; p.elR = tmp;
  tmp = p.wrL; p.wrL = p.wrR; p.wrR = tmp;
  m.spineTwist = -m.spineTwist;
  m.bodyYaw = -m.bodyYaw;
  m.bodyX = -m.bodyX;
};

/* ------------------------------------------------------------------ */
/* Action evaluators (all zero-allocation).                            */
/* ------------------------------------------------------------------ */

const evalFreeThrow = (t: number, p: Pose, m: ActionMeta) => {
  // u runs 0..1 across the 1.45s routine [0..0.4]; t in [0.4..1] holds follow-through.
  const u = clamp01(t / 0.4);
  const inBounce = smooth((0.46 - u) / 0.06);
  const bouncePhase = u < 0.22
    ? clamp01(u / 0.22)
    : u < 0.44
      ? clamp01((u - 0.22) / 0.22)
      : 1;
  const pushDown = u < 0.44 ? Math.sin(Math.PI * bouncePhase) : 0;

  const collect = smooth((u - 0.42) / 0.10);
  const breath = hump(u, 0.46, 0.66);
  const dip = hump(u, 0.58, 0.88);
  const rise = smooth((u - 0.70) / 0.26);
  const rel = smooth((t - 0.36) / 0.10);
  const tiptoeUp = smooth((u - 0.82) / 0.16);
  const heelDown = smooth((t - 0.58) / 0.22);

  m.leap = 0; // never jumps on a free throw
  m.tiptoe = tiptoeUp * (1 - heelDown);
  m.gather = dip * 0.32;
  m.spineTwist = -0.10 * rise;
  m.headOverride = 1;

  // Knees: mild athletic flex during bounces, deeper dip before release,
  // straight on tiptoes at release, soft settle afterward.
  const kneeBounce = 0.26;
  const kneeDip = 0.22 + dip * 0.58;
  const kneeExt = lerp(kneeDip, 0.04, tiptoeUp);
  const knee = lerp(kneeBounce, kneeExt, collect) + heelDown * 0.12;
  p.kneeL = knee;
  p.kneeR = knee;
  p.hipLx = -0.16 - dip * 0.32 + tiptoeUp * 0.12 * (1 - heelDown);
  p.hipRx = p.hipLx;
  p.hipLz = -0.09;
  p.hipRz = 0.09;
  p.lean = 0.06 * inBounce + (0.04 - breath * 0.08 + dip * 0.06 - tiptoeUp * 0.06) * (1 - inBounce);

  // Shooting arm (R): two bounces -> chest hold -> rise past face -> 60-65 deg forward follow-through.
  const bShRx = -0.68 + pushDown * 0.24;
  const bElR = -1.16 + pushDown * 0.56;
  const bWrR = -0.22 + pushDown * 0.64;

  const holdShRx = -1.04 - dip * 0.12;
  const holdElR = -1.42;
  const holdWrR = -0.58;

  // Release extends forward toward the rim (elbow at eye height, forearm ~61 deg above horizontal).
  const loadShRx = lerp(holdShRx, -2.06, rise);
  const loadElR = lerp(holdElR, -0.96, rise);
  const upShRx = lerp(loadShRx, -2.44, rel);
  const upElR = lerp(loadElR, -0.16, rel);
  const upWrR = lerp(holdWrR, -0.78, rise * (1 - rel)) + rel * 1.76;

  p.shRx = lerp(bShRx, upShRx, collect);
  p.elR = lerp(bElR, upElR, collect);
  p.wrR = lerp(bWrR, upWrR, collect);
  // Keep both hands close around the ball (wrist->ball ~0.6 ft); brief breath lift before dip.
  p.shRz = lerp(0.12, -0.10 + breath * 0.12, collect);
  p.shRy = lerp(0, lerp(-0.18, -0.06, rel), collect);

  // Guide arm (L): sits beside the ball at matching Z at t=0.40, then peels gently to the side.
  const bShLx = -0.44;
  const bElL = -1.02;
  const loadShLx = lerp(-1.02, -2.12, rise);
  const loadElL = lerp(-1.42, -0.62, rise);
  const upShLx = lerp(loadShLx, -1.96, rel);
  const upElL = lerp(loadElL, -0.70, rel);
  p.shLx = lerp(bShLx, upShLx, collect);
  p.elL = lerp(bElL, upElL, collect);
  p.shLz = lerp(-0.14, lerp(0.10 - breath * 0.12, -0.26, rel), collect);
  p.shLy = lerp(0, 0.18 * (1 - rel), collect);
  p.wrL = -0.25 * collect * (1 - rel);

  // Looks down at bounces, then locks eyes up on the rim.
  p.headPitch = lerp(0.24, -0.18, smooth((u - 0.42) / 0.16)) - rel * 0.04;
};

const evalHook = (t: number, p: Pose, m: ActionMeta) => {
  // Side-on skyhook: body stays sideways (left shoulder to rim via rotY), right arm
  // sweeps high overhead while the left arm shields the defender.
  const gather = hump(t, 0, 0.20) * 0.30;
  const air = hump(t, 0.14, 0.78);
  const land = hump(t, 0.74, 0.98);
  const lift = smooth((t - 0.08) / 0.28);
  const rel = smooth((t - 0.34) / 0.12);

  m.leap = air * 1.24;
  m.gather = gather + land * 0.16;
  m.spineTwist = lerp(0.18, -0.32, lift);
  m.headOverride = 0.65;

  p.lean = lerp(0.08, -0.06, lift);
  p.hipRx = -0.22 - 0.68 * air;
  p.hipLx = -0.16 + 0.18 * air;
  p.hipLz = -0.10;
  p.hipRz = 0.10;
  p.kneeR = 0.28 + 0.88 * air + land * 0.42;
  p.kneeL = 0.24 + gather * 0.95 + land * 0.46;

  // Shooting arm (R): sweeps out wide then arcs overhead for a soft wrist flick.
  const sweepOut = hump(t, 0.08, 0.36);
  p.shRx = lerp(-0.98, -2.86, lift);
  p.shRz = lerp(0.18, 0.56 * sweepOut - 0.22 * rel, lift);
  p.shRy = lerp(-0.16, -0.26, rel);
  p.elR = lerp(-1.42, -0.14, lift);
  p.wrR = lerp(-0.52, 0.96, rel);

  // Off arm (L): low protective bar toward the rim/defender.
  p.shLx = lerp(-0.92, -0.78, lift);
  p.shLz = lerp(0.08, -0.78, lift);
  p.shLy = 0.18 * (1 - rel);
  p.elL = lerp(-1.38, -0.92, lift);
  p.wrL = 0;
  p.headPitch = -0.14;
};

const evalJumpShot = (t: number, variant: ActionVariant | undefined, p: Pose, m: ActionMeta) => {
  if (variant === 'free_throw') {
    evalFreeThrow(t, p, m);
    return;
  }
  if (variant === 'hook') {
    evalHook(t, p, m);
    return;
  }

  const isCatch = variant === 'catch_shoot';
  const isStepBack = variant === 'step_back';
  const isTurnaround = variant === 'turnaround';
  const isPullUp = variant === 'pull_up';

  const gatherEnd = isCatch ? 0.18 : isStepBack || isTurnaround ? 0.24 : 0.22;
  const gatherDepth = isCatch ? 0.18 : isStepBack ? 0.38 : isTurnaround ? 0.32 : 0.36;
  const jumpStart = isCatch ? 0.12 : isStepBack || isTurnaround ? 0.16 : 0.14;
  const jumpEnd = isCatch ? 0.74 : isStepBack || isTurnaround ? 0.80 : 0.78;
  const peakLeap = isCatch ? 1.28 : isTurnaround ? 1.32 : isStepBack ? 1.38 : 1.46;

  const gather = hump(t, 0, gatherEnd) * gatherDepth;
  const air = hump(t, jumpStart, jumpEnd);
  const land = hump(t, jumpEnd - 0.04, Math.min(1, jumpEnd + 0.20));
  const lift = smooth((t - (isCatch ? 0.06 : 0.12)) / (isCatch ? 0.24 : 0.22));
  const rel = smooth((t - 0.36) / 0.10);

  m.leap = air * peakLeap;
  m.gather = gather + land * 0.16;
  m.spineTwist = -0.10;

  if (isStepBack || isTurnaround) {
    const fade = hump(t, 0.14, 0.82);
    m.bodyZ = (isTurnaround ? -0.20 : -0.26) * fade;
    p.lean = 0.06 * (1 - fade) - (isTurnaround ? 0.18 : 0.20) * fade;
    // Slight fadeaway drift with balanced lead-leg kick.
    p.hipRx = -0.18 - fade * (isTurnaround ? 0.34 : 0.46);
    p.hipLx = -0.18 + fade * 0.08;
    p.kneeR = 0.24 + gather * 1.15 - fade * 0.06 + land * 0.46;
    p.kneeL = 0.24 + gather * 1.15 + fade * 0.16 + land * 0.46;
  } else if (isPullUp) {
    // Braking gather step on the lead leg while keeping the torso upright.
    const brake = hump(t, 0, 0.22);
    p.lean = 0.02;
    p.hipRx = -0.18 - brake * 0.32 - air * 0.08;
    p.hipLx = -0.18 + brake * 0.14 - air * 0.08;
    p.kneeL = 0.24 + gather * 1.25 + land * 0.48;
    p.kneeR = 0.24 + gather * 1.25 + land * 0.48;
  } else {
    // Catch-and-shoot: compact quick dip, squared legs.
    p.lean = -0.04;
    p.hipLx = -0.18 - air * 0.08;
    p.hipRx = -0.18 - air * 0.08;
    p.kneeL = 0.24 + gather * 1.10 + land * 0.44;
    p.kneeR = 0.24 + gather * 1.10 + land * 0.44;
  }
  p.hipLz = -0.07;
  p.hipRz = 0.07;

  // Shooting hand (R): behind & under ball at load, then extends forward toward
  // the rim (~61 deg above horizontal, elbow at eye height, gooseneck wrist).
  const startShRx = isCatch ? -1.42 : -1.12;
  const startElR = isCatch ? -1.42 : -1.56;
  const loadShRx = lerp(startShRx, -2.06, lift);
  const loadElR = lerp(startElR, -0.96, lift);
  const followShRx = isStepBack ? -2.52 : -2.44;

  p.shRx = lerp(loadShRx, followShRx, rel);
  p.shRz = lerp(-0.10, -0.08, rel);
  p.shRy = lerp(-0.18, -0.06, rel);
  p.elR = lerp(loadElR, -0.16, rel);
  p.wrR = lerp(-0.62, -0.80, lift * (1 - rel)) + rel * 1.76;

  // Guide hand (L): closed inward on the side of the ball at matching Z at t=0.40, then peels aside.
  const startShLx = isCatch ? -1.36 : -1.08;
  const loadShLx = lerp(startShLx, -2.12, lift);
  const loadElL = lerp(-1.42, -0.62, lift);
  p.shLx = lerp(loadShLx, -1.96, rel);
  p.shLz = lerp(0.10, -0.26, rel);
  p.shLy = 0.18 * (1 - rel);
  p.elL = lerp(loadElL, -0.70, rel);
  p.wrL = -0.28 * (1 - rel);
};

const evalLayup = (t: number, variant: ActionVariant | undefined, p: Pose, m: ActionMeta) => {
  if (variant === 'floater') {
    // Two-foot earlier takeoff and a high soft palm push.
    const gather = hump(t, 0, 0.14) * 0.30;
    const air = hump(t, 0.10, 0.76);
    const land = hump(t, 0.72, 0.96);
    const push = smooth((t - 0.10) / 0.28);
    const rel = smooth((t - 0.34) / 0.14);

    m.gather = gather + land * 0.18;
    m.leap = air * 1.62;
    m.spineTwist = -0.14 * air;

    p.lean = 0.06 * (1 - air) - 0.04 * air;
    p.hipLx = -0.22 - 0.24 * air;
    p.hipRx = -0.22 - 0.28 * air;
    p.hipLz = -0.08;
    p.hipRz = 0.08;
    p.kneeL = 0.28 + gather * 1.15 + 0.32 * air + land * 0.48;
    p.kneeR = 0.28 + gather * 1.15 + 0.28 * air + land * 0.48;

    p.shRx = lerp(-1.02, -2.68, push);
    p.shRz = lerp(-0.08, 0.12, push);
    p.shRy = -0.18 * (1 - push);
    p.elR = lerp(-1.48, -0.14, push);
    // Open palm pushing high upward (wrist stays extended back, not snapped down).
    p.wrR = lerp(-0.78, -0.16, rel);

    p.shLx = lerp(-1.00, -0.70, push);
    p.shLz = lerp(0.08, -0.64, push);
    p.shLy = 0.18 * (1 - push);
    p.elL = lerp(-1.42, -0.82, push);
    p.wrL = -0.20 * (1 - push);
    return;
  }

  if (variant === 'reverse') {
    // Glides underneath and turns back-to-rim to scoop it off the far side.
    const gather = hump(t, 0, 0.20) * 0.36;
    const air = hump(t, 0.16, 0.86);
    const land = hump(t, 0.80, 1.0);
    const up = smooth((t - 0.12) / 0.28);
    const rel = smooth((t - 0.34) / 0.14);

    m.gather = gather + land * 0.20;
    m.leap = air * 1.85;
    m.bodyYaw = 1.85 * air;
    m.spineTwist = 0.45 * air;

    p.lean = 0.12 - 0.18 * air;
    p.hipLx = -0.24 - 0.96 * air;
    p.hipRx = -0.24 - 0.34 * air;
    p.hipLz = -0.06;
    p.hipRz = 0.06;
    p.kneeL = 0.28 + gather * 1.1 + 1.16 * air + land * 0.45;
    p.kneeR = 0.28 + gather * 1.1 + 0.56 * air + land * 0.45;

    p.shRx = lerp(-0.96, -3.06, up);
    p.shRz = lerp(-0.08, 0.26, up);
    p.shRy = lerp(-0.18, 0.34, up);
    p.elR = lerp(-1.46, -0.24, up);
    p.wrR = lerp(-0.52, 0.62, rel);

    p.shLx = lerp(-0.96, -0.68, up);
    p.shLz = lerp(0.08, -0.68, up);
    p.shLy = 0.18 * (1 - up);
    p.elL = lerp(-1.40, -0.84, up);
    p.wrL = 0;
    return;
  }

  // Standard right or mirrored left layup: opposite leg plants/pushes off (left leg on right layup),
  // while the same-side knee drives up with the finishing hand.
  const isLeft = variant === 'left';
  const gather = hump(t, 0, 0.22) * 0.34;
  const air = hump(t, 0.16, 0.86);
  const land = hump(t, 0.80, 1.0);
  const up = smooth((t - 0.10) / 0.30);
  const rel = smooth((t - 0.34) / 0.14);

  m.gather = gather + land * 0.18;
  m.leap = air * 1.92;
  m.spineTwist = (isLeft ? 0.26 : -0.26) * air;

  p.lean = 0.14 * (1 - land * 0.5);
  const driveHip = -0.22 - 1.24 * air;
  const plantHip = -0.22 + 0.46 * air;
  const driveKnee = 0.28 + 1.42 * air + land * 0.42;
  const plantKnee = 0.28 - 0.10 * air + gather * 0.9 + land * 0.48;

  const finShX = lerp(-0.98, -2.98, up);
  const finShZ = lerp(-0.08, 0.08, up);
  const finShY = -0.18 * (1 - up);
  const finEl = lerp(-1.46, -0.18, up);
  const finWr = lerp(-0.48, 0.56, rel);

  const offShX = lerp(-0.96, -0.76, up);
  const offShZ = lerp(0.08, -0.74, up);
  const offShY = 0.18 * (1 - up);
  const offEl = lerp(-1.42, -0.78, up);

  if (isLeft) {
    p.hipLx = driveHip; p.hipRx = plantHip;
    p.kneeL = driveKnee; p.kneeR = plantKnee;
    p.shLx = finShX; p.shLz = -finShZ; p.shLy = -finShY; p.elL = finEl; p.wrL = finWr;
    p.shRx = offShX; p.shRz = -offShZ; p.shRy = -offShY; p.elR = offEl; p.wrR = 0;
  } else {
    p.hipRx = driveHip; p.hipLx = plantHip;
    p.kneeR = driveKnee; p.kneeL = plantKnee;
    p.shRx = finShX; p.shRz = finShZ; p.shRy = finShY; p.elR = finEl; p.wrR = finWr;
    p.shLx = offShX; p.shLz = offShZ; p.shLy = offShY; p.elL = offEl; p.wrL = 0;
  }
  p.hipLz = -0.05;
  p.hipRz = 0.05;
};

const evalDunk = (
  t: number,
  variant: ActionVariant | undefined,
  hand: DribbleHand | undefined,
  bodyScale: number,
  reachFt: number,
  ballY: number,
  rimDist: number,
  p: Pose,
  m: ActionMeta,
) => {
  if (variant === 'alley_oop') {
    // Runs in, plants, leaps with both arms stretched high to catch the lob at t=0.40
    // above the rim, then cocks and slams mid-air (one-hand if hand !== 'left', two-hand if 'left')
    // without touching the ground between catch and slam.
    const oneHand = hand !== 'left';
    const dunkPeakLeap = Math.max(0.5, TARGET_DUNK_PALM_Y / bodyScale - (reachFt - 0.28));
    const gather = hump(t, 0, 0.18) * 0.56;
    const rise = t < 0.12
      ? 0
      : t <= 0.40
        ? smooth((t - 0.12) / 0.28) * 0.96
        : 0.96 + 0.04 * Math.sin(Math.PI * clamp01((t - 0.40) / 0.55)) - 0.04 * smooth((t - 0.90) / 0.10);
    const reachUp = smooth((t - 0.08) / 0.28);
    const cock = smooth((t - 0.42) / 0.24);
    const slam = smooth((t - 0.68) / 0.22);
    const postDrop = t >= 0.999 ? clamp01((10.0 - ballY) / 3.5) : 0;
    const landAbsorb = postDrop > 0 ? hump(postDrop, 0.70, 1.0) : 0;

    const air = rise * (1 - postDrop * postDrop);
    const maxBodyZ = Math.max(0, (rimDist - 0.95) / bodyScale);
    const dunkTargetZ = clamp((rimDist - 0.42) / bodyScale - DUNK_ARM_Z, 0, maxBodyZ);
    const approachRim = smooth((t - 0.36) / 0.50);

    m.gather = gather + landAbsorb * 0.30;
    m.leap = air * dunkPeakLeap;
    m.bodyZ = dunkTargetZ * approachRim * (1 - postDrop);
    // Keep headOverride = 0 before catch so PlayerRig tracks the incoming lob in the air.
    m.headOverride = 0;

    const airTuck = rise * (1 - postDrop);
    p.hipLz = -0.08;
    p.hipRz = 0.08;

    if (oneHand) {
      m.spineTwist = lerp(0, lerp(-0.26, 0.12, slam), cock) * (1 - postDrop);
      p.lean = lerp(0.06 * (1 - reachUp), lerp(-0.10, 0.10, slam), cock) * (1 - postDrop * 0.6);
      p.hipLx = -0.24 - 0.48 * airTuck;
      p.hipRx = -0.24 - 0.18 * airTuck;
      p.kneeL = 0.28 + gather * 1.40 + 0.90 * airTuck + landAbsorb * 0.65;
      p.kneeR = 0.28 + gather * 1.40 + 0.54 * airTuck + landAbsorb * 0.65;

      const catchSh = lerp(-0.95, -2.92, reachUp);
      const cockShR = lerp(catchSh, -3.32, cock);
      const slamShR = lerp(cockShR, -2.52, slam);
      p.shRx = lerp(slamShR, -0.55, postDrop);
      p.shRz = lerp(-0.06, lerp(0.16, -0.06, slam), cock);
      p.shRy = -0.14 * (1 - cock);
      p.elR = lerp(lerp(lerp(-1.35, -0.16, reachUp), -0.68, cock), -0.18, slam) - postDrop * 0.45;
      p.wrR = lerp(lerp(-0.35, -0.58, cock), 0.86, slam) * (1 - postDrop * 0.7);

      // Left arm reaches up to help secure the catch, then drops for mid-air balance on the one-hand slam.
      p.shLx = lerp(catchSh, -0.38, cock);
      p.shLz = lerp(0.06, -0.68, cock) * (1 - postDrop * 0.5);
      p.shLy = 0.14 * (1 - cock);
      p.elL = lerp(lerp(-1.35, -0.16, reachUp), -0.54, cock);
      p.wrL = -0.30 * (1 - cock);
    } else {
      m.spineTwist = 0;
      p.lean = lerp(0.06 * (1 - reachUp), lerp(-0.10, 0.08, slam), cock) * (1 - postDrop * 0.6);
      p.hipLx = -0.26 - 0.36 * airTuck;
      p.hipRx = p.hipLx;
      p.kneeL = 0.28 + gather * 1.45 + 0.82 * airTuck + landAbsorb * 0.65;
      p.kneeR = p.kneeL;

      const catchSh = lerp(-0.95, -2.92, reachUp);
      const cockSh = lerp(catchSh, -3.22, cock);
      const slamSh = lerp(cockSh, -2.52, slam);
      p.shRx = lerp(slamSh, -0.55, postDrop);
      p.shLx = p.shRx;
      p.shRz = -0.08;
      p.shLz = 0.08;
      p.shRy = lerp(-0.14, -0.06, slam);
      p.shLy = -p.shRy;
      const el = lerp(lerp(lerp(-1.35, -0.16, reachUp), -0.68, cock), -0.18, slam) - postDrop * 0.45;
      p.elR = el;
      p.elL = el;
      const wr = lerp(lerp(-0.35, -0.52, cock), 0.84, slam) * (1 - postDrop * 0.7);
      p.wrR = wr;
      p.wrL = wr;
    }
    return;
  }

  const isOneHand = variant === 'one_hand';
  const isHang = variant === 'hang';

  // Compute unscaled leap from this player's actual reach so palms clear 10 ft
  // (10.3..11.0 ft at t ~= 0.9) and hang wrists land right on 10.0 ft for any height.
  const wristReachFt = reachFt - WRIST_TO_PALM_FT;
  const dunkPeakLeap = Math.max(0.5, TARGET_DUNK_PALM_Y / bodyScale - (reachFt - 0.28));
  const hangLeap = Math.max(0.2, TARGET_HANG_WRIST_Y / bodyScale - (wristReachFt - 0.19));

  const gather = hump(t, 0, 0.22) * 0.58;
  // Peaks cleanly at t = 0.88 (value 0.999 at t = 0.90, 0.967 at t = 1.00).
  const rise = Math.sin(Math.PI * clamp01((t - 0.14) / 1.48));
  const cock = smooth((t - 0.16) / 0.44);
  const slam = smooth((t - 0.64) / 0.24);

  // During the 35% post-shot hold (t === 1 after shotAt), non-hang dunks use
  // the falling ball height (10 -> 6.5 ft) to descend smoothly without timers.
  const postDrop = !isHang && t >= 0.999 ? clamp01((10.0 - ballY) / 3.5) : 0;
  const landAbsorb = postDrop > 0 ? hump(postDrop, 0.70, 1.0) : 0;

  let leap = rise * dunkPeakLeap;
  if (isHang && t > 0.88) {
    leap = lerp(dunkPeakLeap, hangLeap, smooth((t - 0.88) / 0.12));
  } else if (postDrop > 0) {
    leap *= 1 - postDrop * postDrop;
  }

  // Reach forward from actual rimDist so the ball is over the rim on release
  // (t ~= 0.95) and hang hands land on the front rim edge (0.75 ft from center),
  // while keeping the torso clear of the rim and glass.
  const maxBodyZ = Math.max(0, (rimDist - 0.95) / bodyScale);
  const dunkTargetZ = clamp((rimDist - 0.42) / bodyScale - DUNK_ARM_Z, 0, maxBodyZ);
  const hangTargetZ = clamp((rimDist - 0.75) / bodyScale - HANG_ARM_Z, 0, maxBodyZ);
  const approachRim = smooth((t - 0.45) / 0.45);
  let targetZ = dunkTargetZ * approachRim * (1 - postDrop);
  if (isHang && t > 0.86) {
    targetZ = lerp(dunkTargetZ * approachRim, hangTargetZ, smooth((t - 0.86) / 0.14));
  }

  m.gather = gather + landAbsorb * 0.30;
  m.leap = leap;
  m.bodyZ = targetZ;

  if (isOneHand) {
    // Right arm cocks high behind the head and tomahawks down; left arm stays low.
    m.spineTwist = lerp(-0.26 * cock, 0.10, slam) * (1 - postDrop);
    p.lean = lerp(-0.10 * cock, 0.08, slam) * (1 - postDrop * 0.6);

    p.hipLx = -0.24 - 0.46 * rise * (1 - postDrop);
    p.hipRx = -0.24 - 0.14 * rise * (1 - postDrop);
    p.kneeL = 0.28 + gather * 1.45 + 0.86 * rise * (1 - postDrop) + landAbsorb * 0.65;
    p.kneeR = 0.28 + gather * 1.45 + 0.48 * rise * (1 - postDrop) + landAbsorb * 0.65;

    const cockShRx = lerp(-1.05, -3.40, cock);
    const slamShRx = lerp(cockShRx, -2.52, slam);
    p.shRx = lerp(slamShRx, -0.55, postDrop);
    p.shRz = lerp(-0.08, lerp(0.16 * cock, -0.06, slam), cock);
    p.shRy = -0.16 * (1 - cock);
    p.elR = lerp(lerp(-1.45, -0.78, cock), -0.18, slam) - postDrop * 0.45;
    p.wrR = lerp(lerp(-0.45, -0.68, cock), 0.88, slam) * (1 - postDrop * 0.7);

    // Off arm drops low and outward for balance.
    p.shLx = lerp(-1.00, -0.32, cock);
    p.shLz = lerp(0.08, -0.68, cock) * (1 - postDrop * 0.5);
    p.shLy = 0.16 * (1 - cock);
    p.elL = lerp(-1.40, -0.52, cock);
    p.wrL = 0;
  } else {
    // Two-hand power dunk (and entry into rim hang): arms closed inward so wrists
    // stay ~1.15-1.25 ft apart on the ball and square onto the rim edge.
    m.spineTwist = 0;
    p.lean = lerp(-0.10 * cock, isHang ? 0.02 : 0.08, slam) * (1 - postDrop * 0.6);

    const airTuck = rise * (1 - postDrop);
    p.hipLx = -0.26 - 0.34 * airTuck;
    p.hipRx = -0.26 - 0.34 * airTuck;
    p.kneeL = 0.28 + gather * 1.50 + 0.78 * airTuck + landAbsorb * 0.65;
    p.kneeR = 0.28 + gather * 1.50 + 0.78 * airTuck + landAbsorb * 0.65;

    const cockSh = lerp(-1.05, -3.32, cock);
    const targetSlamSh = isHang ? -2.62 : -2.52;
    const slamSh = lerp(cockSh, targetSlamSh, slam);
    p.shRx = lerp(slamSh, -0.55, postDrop);
    p.shLx = p.shRx;
    // Adduct shoulders inward so wrists stay ~1.18 ft apart around the ball and rim.
    p.shRz = -0.10;
    p.shLz = 0.10;
    p.shRy = lerp(-0.18, -0.06, slam);
    p.shLy = -p.shRy;
    const el = lerp(lerp(-1.45, -0.82, cock), isHang ? -0.22 : -0.18, slam) - postDrop * 0.45;
    p.elR = el;
    p.elL = el;
    const wr = lerp(lerp(-0.45, -0.58, cock), isHang ? 0.55 : 0.84, slam) * (1 - postDrop * 0.7);
    p.wrR = wr;
    p.wrL = wr;
  }
  p.hipLz = -0.08;
  p.hipRz = 0.08;
};

const evalHang = (
  t: number,
  bodyScale: number,
  reachFt: number,
  rimDist: number,
  p: Pose,
  m: ActionMeta,
) => {
  // 0..0.34: hands locked on front rim edge (0.75 ft from center, y = 10.0) with leg swing.
  // 0.34..0.94: smooth drop (>= 0.32 s screen time so wrist speed stays natural);
  // 0.84..1.00: landing knee absorption.
  const wristReachFt = reachFt - WRIST_TO_PALM_FT;
  const hangLeap = Math.max(0.2, TARGET_HANG_WRIST_Y / bodyScale - (wristReachFt - 0.19));
  const maxBodyZ = Math.max(0, (rimDist - 0.90) / bodyScale);
  const hangZ = clamp((rimDist - 0.75) / bodyScale - HANG_ARM_Z, 0, maxBodyZ);

  const drop = smooth((t - 0.34) / 0.58);
  const armDrop = smooth((t - 0.34) / 0.62);
  const land = hump(t, 0.82, 1.0);
  const sw = Math.sin(clamp01(t / 0.34) * Math.PI * 1.25) * 0.22 * (1 - drop);

  // Keep torso tilt minimal while hanging so shoulders and wrists stay pinned on the rim;
  // legs provide the visible pendulum swing from the hips.
  const hangLean = -sw * 0.10;

  m.leap = hangLeap * (1 - drop);
  m.gather = land * 0.32;
  m.bodyZ = hangZ * (1 - drop);
  m.spineTwist = 0;
  m.headOverride = 0.6 * (1 - drop);

  p.lean = lerp(hangLean, 0.04, drop) + land * 0.10;
  p.hipLx = lerp(-0.32 - sw * 0.70, -0.22, drop);
  p.hipRx = p.hipLx;
  p.hipLz = -0.08;
  p.hipRz = 0.08;
  p.kneeL = lerp(0.54 + Math.abs(sw) * 0.32, 0.38, drop) + land * 0.62;
  p.kneeR = p.kneeL;

  // Counter-compensate tiny lean so wrists stay fixed at y = 10.0, d = 0.75 while hanging.
  p.shRx = lerp(-2.62 - hangLean, -1.05, armDrop);
  p.shLx = p.shRx;
  p.shRz = lerp(-0.10, 0.16, armDrop);
  p.shLz = -p.shRz;
  p.shRy = -0.06 * (1 - armDrop);
  p.shLy = -p.shRy;
  p.elR = lerp(-0.22, -0.82, armDrop);
  p.elL = p.elR;
  p.wrR = lerp(0.55, 0, armDrop);
  p.wrL = p.wrR;
  p.headPitch = -0.18 * (1 - drop);
};

const evalCatch = (t: number, variant: ActionVariant | undefined, p: Pose, m: ActionMeta) => {
  // 0..0.65: hands reach out toward the pass; 0.65..1: elbows absorb the catch.
  const reach = smooth(t / 0.35);
  const cushion = smooth((t - 0.62) / 0.38);

  if (variant === 'post') {
    // Low-block entry reception: wide seal stance, inside arm sealing back, target hand high.
    m.gather = 0.26 + cushion * 0.06;
    m.spineTwist = 0.26;
    p.lean = 0.12;
    p.hipLx = -0.44 - cushion * 0.08;
    p.hipRx = p.hipLx;
    p.hipLz = -0.24;
    p.hipRz = 0.24;
    p.kneeL = 0.72 + cushion * 0.12;
    p.kneeR = p.kneeL;

    p.shLx = 0.16;
    p.shLz = -0.58;
    p.shLy = 0.28;
    p.elL = -1.28;
    p.wrL = 0;

    p.shRx = lerp(-1.86, -2.02, reach) + cushion * 0.76;
    p.shRz = lerp(0.24, 0.18, reach);
    p.elR = lerp(-0.32, -0.18, reach) - cushion * 1.06;
    p.wrR = lerp(-0.62, -0.78, reach) + cushion * 0.44;
    return;
  }

  if (variant === 'low') {
    // Receiving a bounce pass at waist/knee height.
    m.gather = 0.30 + cushion * 0.08;
    p.lean = 0.26;
    p.hipLx = -0.46 - cushion * 0.08;
    p.hipRx = p.hipLx;
    p.hipLz = -0.18;
    p.hipRz = 0.18;
    p.kneeL = 0.72 + cushion * 0.14;
    p.kneeR = p.kneeL;

    p.shRx = lerp(-0.90, -1.10, reach) + cushion * 0.32;
    p.shLx = p.shRx;
    p.shRz = lerp(0.18, 0.14, reach);
    p.shLz = -p.shRz;
    p.elR = lerp(-0.56, -0.22, reach) - cushion * 1.02;
    p.elL = p.elR;
    p.wrR = lerp(-0.34, -0.48, reach) + cushion * 0.42;
    p.wrL = p.wrR;
    return;
  }

  if (variant === 'high') {
    // Plucking an overhead/skip pass above the shoulders.
    m.gather = 0.06 + cushion * 0.10;
    p.lean = -0.06 + cushion * 0.10;
    p.hipLx = -0.16 - cushion * 0.08;
    p.hipRx = p.hipLx;
    p.hipLz = -0.12;
    p.hipRz = 0.12;
    p.kneeL = 0.24 + cushion * 0.18;
    p.kneeR = p.kneeL;

    p.shRx = lerp(-1.98, -2.36, reach) + cushion * 0.78;
    p.shLx = p.shRx;
    p.shRz = lerp(0.14, 0.10, reach);
    p.shLz = -p.shRz;
    p.elR = lerp(-0.46, -0.18, reach) - cushion * 1.02;
    p.elL = p.elR;
    p.wrR = lerp(-0.68, -0.82, reach) + cushion * 0.44;
    p.wrL = p.wrR;
    return;
  }

  m.gather = 0.16 + cushion * 0.08;
  p.lean = 0.14;
  p.hipLx = -0.26 - cushion * 0.08;
  p.hipRx = p.hipLx;
  p.hipLz = -0.14;
  p.hipRz = 0.14;
  p.kneeL = 0.44 + cushion * 0.14;
  p.kneeR = p.kneeL;

  p.shRx = lerp(-1.18, -1.48, reach) + cushion * 0.48;
  p.shLx = p.shRx;
  p.shRz = lerp(0.16, 0.12, reach);
  p.shLz = -p.shRz;
  p.elR = lerp(-0.78, -0.26, reach) - cushion * 1.08;
  p.elL = p.elR;
  // Wrists cocked back so fingers point upward toward the incoming ball.
  p.wrR = lerp(-0.62, -0.82, reach) + cushion * 0.46;
  p.wrL = p.wrR;
  // headOverride = 0 so PlayerRig keeps tracking the incoming ball.
};

const evalDribble = (
  t: number,
  variant: ActionVariant | undefined,
  hand: DribbleHand | undefined,
  dribPhase: number,
  p: Pose,
  m: ActionMeta,
): boolean => {
  if (!variant || variant === 'normal') return false;
  const isLeft = hand === 'left';
  const dribBeat = Math.cos(2 * Math.PI * dribPhase);

  if (variant === 'protect') {
    // Sideways body shielding the ball: +bodyYaw puts the left shield shoulder toward the defender
    // and keeps the right-hand dribble beside/behind the hip (-0.6..0.3 ft forward in hoop frame).
    m.active = true;
    m.legBlend = 0.45;
    m.gather = 0.24;
    m.bodyYaw = 0.72;
    m.spineTwist = 0.16;
    p.lean = 0.16;
    p.hipLx = -0.44; p.hipRx = -0.40;
    p.hipLz = -0.22; p.hipRz = 0.22;
    p.kneeL = 0.76; p.kneeR = 0.72;
    // Dribbling arm tucked at the side/hip so palm stays close to body.
    p.shRx = 0.28 - dribBeat * 0.08;
    p.shRz = 0.34;
    p.elR = -1.10 - dribBeat * 0.24;
    p.wrR = 0.14 - dribBeat * 0.24;
    // Free arm bent ~90 deg at chest height with elbow close to torso (<1.3 ft forward).
    p.shLx = 0.26;
    p.shLz = -0.20;
    p.shLy = 0.68;
    p.elL = -1.74;
    p.wrL = -0.15;
    if (isLeft) mirrorPose(p, m);
    return true;
  }

  if (variant === 'cross') {
    // Canonical: crosses low in front from left hand -> right hand (mirrored for hand === 'left').
    // Upper arms stay beside the ribs so palms and ball remain <= 1.35 ft in front of the body.
    const dip = hump(t, 0.10, 0.88);
    const shift = smooth((t - 0.18) / 0.62);
    const pushL = hump(t, 0.10, 0.56);
    const catchR = hump(t, 0.44, 0.90);

    m.active = true;
    m.legBlend = 0.75;
    m.gather = 0.18 + dip * 0.20;
    m.bodyX = lerp(-0.18, 0.22, shift) * dip;
    m.spineTwist = lerp(0.24, -0.24, shift);
    p.lean = 0.16 + dip * 0.06;
    p.hipLx = -0.40 - dip * 0.18;
    p.hipRx = -0.40 - dip * 0.18;
    p.hipLz = -0.24; p.hipRz = 0.24;
    p.kneeL = 0.66 + dip * 0.32;
    p.kneeR = 0.66 + dip * 0.32;

    p.shLx = lerp(0.32, 0.28, shift) - pushL * 0.08;
    p.shLz = lerp(-0.34, -0.20, shift) + pushL * 0.38;
    p.shLy = lerp(0.10, 0.58, shift) + pushL * 0.38;
    p.elL = lerp(-1.05, -1.68, shift) + pushL * 0.22;
    p.wrL = pushL * 0.45;

    p.shRx = lerp(0.28, 0.28, shift) - catchR * 0.08;
    p.shRz = lerp(0.20, 0.34, shift) - catchR * 0.28;
    p.shRy = lerp(-0.58, 0, shift) - catchR * 0.36;
    p.elR = lerp(-1.68, -1.12, shift) + catchR * 0.26;
    p.wrR = -catchR * 0.28;
    if (isLeft) mirrorPose(p, m);
    return true;
  }

  if (variant === 'between') {
    // Canonical: grounded split stance (both feet flat on floor) with right leg stepped forward,
    // elbows tucked beside hips so the ball bounces between the two feet (0..0.3 ft forward).
    const split = hump(t, 0.08, 0.92);
    const shift = smooth((t - 0.20) / 0.60);
    const pushL = hump(t, 0.10, 0.56);
    const catchR = hump(t, 0.44, 0.90);

    m.active = true;
    m.legBlend = 1.0;
    m.gather = 0.18 + split * 0.14;
    m.bodyX = lerp(-0.12, 0.18, shift) * split;
    m.spineTwist = lerp(0.28, -0.22, shift);
    p.lean = 0.16 + split * 0.08;
    // Matched leg vertical heights (front -0.58/0.68 vs back +0.40/0.08) keep both soles on the floor.
    p.hipRx = lerp(-0.22, -0.58, split);
    p.hipLx = lerp(-0.22, 0.40, split);
    p.hipLz = -0.22; p.hipRz = 0.20;
    p.kneeR = lerp(0.44, 0.68, split);
    p.kneeL = lerp(0.44, 0.08, split);

    p.shLx = lerp(0.32, 0.28, shift) + pushL * 0.04;
    p.shLz = lerp(-0.34, -0.20, shift) + pushL * 0.32;
    p.shLy = lerp(0.10, 0.58, shift) + pushL * 0.44;
    p.elL = lerp(-1.05, -1.68, shift) + pushL * 0.36;
    p.wrL = pushL * 0.48;

    p.shRx = lerp(0.28, 0.28, shift) + catchR * 0.04;
    p.shRz = lerp(0.20, 0.34, shift) - catchR * 0.26;
    p.shRy = lerp(-0.58, 0, shift) - catchR * 0.38;
    p.elR = lerp(-1.68, -1.08, shift) + catchR * 0.34;
    p.wrR = -catchR * 0.30;
    if (isLeft) mirrorPose(p, m);
    return true;
  }

  if (variant === 'hesi') {
    // Rises upright and floats the ball beside the hip to sell a pull-up, then drops low and explodes.
    const rise = hump(t, 0.14, 0.62);
    const burst = smooth((t - 0.64) / 0.26);

    m.active = true;
    m.legBlend = 0.85;
    m.gather = lerp(0.16, 0.02, rise) + burst * 0.24;
    m.bodyZ = burst * 0.12;
    m.spineTwist = lerp(-0.14, -0.06, rise) - burst * 0.10;
    m.headOverride = rise * 0.70;
    p.lean = lerp(0.14, -0.02, rise) + burst * 0.12;
    p.hipLx = lerp(-0.28, -0.10, rise) - burst * 0.34;
    p.hipRx = lerp(-0.28, -0.10, rise) - burst * 0.14;
    p.hipLz = -0.14; p.hipRz = 0.14;
    p.kneeL = lerp(0.46, 0.16, rise) + burst * 0.52;
    p.kneeR = lerp(0.46, 0.16, rise) + burst * 0.42;

    p.shRx = lerp(0.26 - dribBeat * 0.08, -0.04, rise) + burst * 0.06;
    p.shRz = lerp(0.34, 0.30, rise);
    p.elR = lerp(-1.14 - dribBeat * 0.24, -1.48, rise) + burst * 0.10;
    p.wrR = lerp(0.14 - dribBeat * 0.24, -0.40, rise) + burst * 0.24;

    p.shLx = lerp(0.28, 0.06, rise);
    p.shLz = -0.20;
    p.shLy = 0.58;
    p.elL = lerp(-1.74, -1.60, rise);
    p.headPitch = -0.16 * rise;
    if (isLeft) mirrorPose(p, m);
    return true;
  }

  if (variant === 'push') {
    // Open-court fast-break speed dribble: forward sprint lean, arm pushing the ball ahead,
    // off-arm pumping, while PlayerRig's full running stride drives the legs (legBlend = 0).
    m.active = true;
    m.legBlend = 0;
    m.gather = 0.14;
    m.spineTwist = -0.14 + 0.16 * (0.5 - 0.5 * dribBeat);
    p.lean = 0.26;

    // Pushing arm (R) reaches forward to drive the ball ahead on each bounce.
    p.shRx = -0.84 - dribBeat * 0.22;
    p.shRz = 0.20;
    p.shRy = -0.10;
    p.elR = -0.58 - dribBeat * 0.36;
    p.wrR = 0.28 - dribBeat * 0.34;

    // Off arm (L) pumps athletically in counter-rhythm.
    p.shLx = -0.34 + dribBeat * 0.46;
    p.shLz = -0.22;
    p.shLy = 0;
    p.elL = -1.42;
    p.wrL = 0;
    if (isLeft) mirrorPose(p, m);
    return true;
  }

  return false;
};

const evalPost = (t: number, hand: DribbleHand | undefined, dribPhase: number, p: Pose, m: ActionMeta) => {
  // Back-to-rim low-post backdown: deep wide base, two timed hip bumps, outside low dribble, inside bar arm.
  const dribBeat = Math.cos(2 * Math.PI * dribPhase);
  const bumpPulse = hump(t, 0.14, 0.34) + hump(t, 0.54, 0.74);
  const prep = smooth((t - 0.82) / 0.18);

  m.active = true;
  m.gather = 0.36 - prep * 0.08;
  m.bodyZ = (-0.34 - 0.22 * bumpPulse) * (1 - prep * 0.6);
  m.spineTwist = lerp(-0.16, 0, prep);
  p.lean = lerp(-0.08 - 0.10 * bumpPulse, 0.02, prep);
  p.hipLx = -0.58; p.hipRx = -0.58;
  p.hipLz = -0.28; p.hipRz = 0.28;
  p.kneeL = 0.92; p.kneeR = 0.92;

  p.shRx = lerp(-0.46 - dribBeat * 0.12, -1.05, prep);
  p.shRz = lerp(0.32, -0.06, prep);
  p.elR = lerp(-0.92 - dribBeat * 0.28, -1.42, prep);
  p.wrR = lerp(0.14 - dribBeat * 0.24, -0.45, prep);

  p.shLx = lerp(0.20, -1.02, prep);
  p.shLz = lerp(-0.66, 0.06, prep);
  p.shLy = lerp(0.32, 0.14, prep);
  p.elL = lerp(-1.38, -1.40, prep);
  p.wrL = 0;

  if (hand === 'left') mirrorPose(p, m);
};

const evalPostD = (t: number, hand: DribbleHand | undefined, p: Pose, m: ActionMeta) => {
  // Post defender: chest on the attacker's back, forearm bar + high hand, yielding half a step on each bump.
  const yieldShift = 0.36 * smooth((t - 0.20) / 0.14) + 0.36 * smooth((t - 0.60) / 0.14);
  const recoil = hump(t, 0.18, 0.36) + hump(t, 0.58, 0.76);

  m.active = true;
  m.gather = 0.30;
  m.bodyZ = 0.62 - yieldShift;
  p.lean = 0.24 - 0.06 * recoil;
  p.hipLx = -0.52; p.hipRx = -0.52;
  p.hipLz = -0.24; p.hipRz = 0.24;
  p.kneeL = 0.84; p.kneeR = 0.84;

  // High active hand on L (matches contest's high L arm to avoid arm-swap jerk), forearm bar on R.
  p.shLx = -2.38; p.shLz = -0.24; p.elL = -0.30; p.wrL = -0.18;
  p.shRx = -0.88; p.shRz = 0.18; p.shRy = -0.36; p.elR = -1.38; p.wrR = 0;

  if (hand === 'left') mirrorPose(p, m);
};

const evalPass = (t: number, variant: ActionVariant | undefined, hand: DribbleHand | undefined, p: Pose, m: ActionMeta) => {
  // Load [0..0.14], push [0.14..0.42], hold follow-through [0.42..0.82], ease [0.82..1].
  const ext = smooth((t - 0.12) / 0.28) * (1 - 0.30 * smooth((t - 0.82) / 0.18));
  const snap = smooth((t - 0.26) / 0.18) * (1 - 0.32 * smooth((t - 0.82) / 0.18));

  m.active = true;
  m.headOverride = variant === 'lob' ? 0 : 0.90;

  if (variant === 'lob') {
    // Alley-oop lob: overhead high loft ('right') or underhand two-hand scoop ('left'),
    // keeping headOverride = 0 so the passer follows the ball up to the rim with his eyes.
    const scoop = hand === 'left';
    m.gather = scoop ? 0.22 * (1 - ext * 0.8) : 0.08;
    m.bodyZ = 0.18 * ext;
    p.lean = scoop ? lerp(0.18, -0.10, ext) : lerp(-0.04, -0.12, ext);
    p.hipRx = -0.22 - 0.30 * ext;
    p.hipLx = -0.16 + 0.18 * ext;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeR = (scoop ? 0.50 : 0.28) - 0.14 * ext;
    p.kneeL = scoop ? 0.46 - 0.16 * ext : 0.24;
    if (scoop) {
      p.shRx = lerp(-0.56, -2.28, ext);
      p.shLx = p.shRx;
      p.shRz = lerp(0.14, 0.10, ext);
      p.shLz = -p.shRz;
      p.elR = lerp(-0.78, -0.18, ext);
      p.elL = p.elR;
      p.wrR = lerp(-0.32, 0.48, snap);
      p.wrL = p.wrR;
    } else {
      p.shRx = lerp(-2.84, -2.50, ext);
      p.shLx = p.shRx;
      p.shRz = lerp(-0.04, 0.08, ext);
      p.shLz = -p.shRz;
      p.elR = lerp(-1.08, -0.14, ext);
      p.elL = p.elR;
      p.wrR = lerp(-0.55, 0.82, snap);
      p.wrL = p.wrR;
    }
    return;
  }

  if (variant === 'bounce') {
    m.gather = 0.18 + 0.24 * ext;
    m.bodyZ = 0.22 * ext;
    p.lean = 0.16 + 0.18 * ext;
    p.hipRx = -0.34 - 0.44 * ext;
    p.hipLx = -0.26 + 0.22 * ext;
    p.hipLz = -0.16; p.hipRz = 0.16;
    p.kneeR = 0.56 + 0.36 * ext;
    p.kneeL = 0.52 + 0.24 * ext;
    p.shRx = lerp(-0.88, -1.04, ext);
    p.shLx = p.shRx;
    p.shRz = lerp(0.14, 0.26, ext);
    p.shLz = -p.shRz;
    p.elR = lerp(-1.66, -0.16, ext);
    p.elL = p.elR;
    p.wrR = lerp(-0.30, 0.96, snap);
    p.wrL = p.wrR;
    p.headPitch = 0.16;
    return;
  }

  if (variant === 'overhead') {
    m.gather = 0.08;
    m.bodyZ = 0.16 * ext;
    p.lean = lerp(-0.08, 0.12, ext);
    p.hipRx = -0.18 - 0.32 * ext;
    p.hipLx = -0.14 + 0.18 * ext;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeR = 0.26 + 0.20 * ext;
    p.kneeL = 0.24;
    p.shRx = lerp(-2.92, -2.14, ext);
    p.shLx = p.shRx;
    p.shRz = lerp(-0.04, 0.08, ext);
    p.shLz = -p.shRz;
    p.elR = lerp(-1.18, -0.16, ext);
    p.elL = p.elR;
    p.wrR = lerp(-0.58, 1.18, snap);
    p.wrL = p.wrR;
    p.headPitch = -0.10;
    return;
  }

  // 'chest' pass: crisp step forward and horizontal two-hand push.
  m.gather = 0.14 + 0.08 * ext;
  m.bodyZ = 0.26 * ext;
  p.lean = 0.08 + 0.12 * ext;
  p.hipRx = -0.24 - 0.46 * ext;
  p.hipLx = -0.16 + 0.32 * ext;
  p.hipLz = -0.14; p.hipRz = 0.14;
  p.kneeR = 0.38 + 0.28 * ext;
  p.kneeL = 0.34;
  p.shRx = lerp(-1.04, -1.56, ext);
  p.shLx = p.shRx;
  p.shRz = lerp(0.14, 0.26, ext);
  p.shLz = -p.shRz;
  p.elR = lerp(-1.74, -0.14, ext);
  p.elL = p.elR;
  p.wrR = lerp(-0.32, 0.88, snap);
  p.wrL = p.wrR;
  p.headPitch = -0.04;
};

const evalCloseout = (t: number, p: Pose, m: ActionMeta) => {
  // Short run-out early, then choppy stutter steps with contest hand rising cleanly into `contest`.
  const chopW = smooth((t - 0.52) / 0.24);
  const armUp = smooth((t - 0.25) / 0.65);
  const chop = Math.sin(t * Math.PI * 14) * chopW;

  m.active = true;
  m.legBlend = 0.40 + 0.48 * chopW;
  m.gather = 0.16 + 0.18 * chopW;
  m.spineTwist = 0.14 * armUp;

  p.lean = lerp(0.18, 0.06, chopW);
  p.hipLx = -0.34 - chop * 0.18;
  p.hipRx = -0.34 + chop * 0.18;
  p.hipLz = -0.16 - 0.06 * chopW;
  p.hipRz = 0.16 + 0.06 * chopW;
  p.kneeL = 0.56 + Math.max(0, chop) * 0.24 + 0.16 * chopW;
  p.kneeR = 0.56 + Math.max(0, -chop) * 0.24 + 0.16 * chopW;

  // Ends at shLx=-2.88, elL=-0.14 so the transition to contest(0.4) at release is seamless.
  p.shLx = lerp(-0.78, -2.88, armUp);
  p.shLz = -0.14;
  p.elL = lerp(-0.84, -0.14, armUp);
  p.shRx = -0.58;
  p.shRz = 0.56;
  p.elR = -0.58;
};

const evalOnBall = (
  t: number,
  variant: ActionVariant | undefined,
  hand: DribbleHand | undefined,
  time: number,
  p: Pose,
  m: ActionMeta,
) => {
  // Low lateral slide stance: one hand digging on the ball line, the other in the passing lane.
  // Canonical: handler ends with ball in 'right' (which sits on the defender's LEFT -X side).
  const isSwitch = variant === 'cross' || variant === 'between';
  const bite = isSwitch ? hump(t, 0.28, 0.72) * (variant === 'cross' ? 1.0 : 0.65) : 0;
  const recover = isSwitch ? smooth((t - 0.62) / 0.32) : 1;
  const slide = Math.sin(time * 9) * 0.06;

  m.active = true;
  m.legBlend = 0.50;
  m.gather = 0.34;
  // On a crossover, defender reacts with ~0.15s delay and sways to the wrong (+X) side before recovering.
  m.bodyX = isSwitch ? 0.44 * bite - 0.18 * recover : slide;
  m.spineTwist = isSwitch ? lerp(-0.20, 0.20, recover) - 0.18 * bite : 0.16;

  p.lean = 0.24;
  p.hipLx = -0.54; p.hipRx = -0.54;
  p.hipLz = -0.26; p.hipRz = 0.26;
  p.kneeL = 0.86; p.kneeR = 0.86;

  // Dig hand (on ball line) vs passing-lane hand, switching after the delayed reaction.
  p.shLx = lerp(-1.42, -0.82, recover);
  p.shLz = lerp(-0.82, -0.44, recover);
  p.elL = lerp(-0.36, -0.78, recover);
  p.shRx = lerp(-0.82, -1.42, recover);
  p.shRz = lerp(0.44, 0.82, recover);
  p.elR = lerp(-0.78, -0.36, recover);

  if (hand === 'left') mirrorPose(p, m);
};

const evalHelp = (hand: DribbleHand | undefined, p: Pose, m: ActionMeta) => {
  // Open sideways "pistol" stance: one arm pointing at the ball, the other pointing at his man.
  // Canonical: ball on defender's RIGHT (+X), man on defender's LEFT (-X).
  m.active = true;
  m.legBlend = 0.45;
  m.gather = 0.24;
  m.spineTwist = -0.18;
  p.lean = 0.16;
  p.hipLx = -0.40; p.hipRx = -0.40;
  p.hipLz = -0.22; p.hipRz = 0.22;
  p.kneeL = 0.68; p.kneeR = 0.68;

  p.shRx = -1.36; p.shRz = 0.66; p.elR = -0.20;
  p.shLx = -0.84; p.shLz = -1.04; p.elL = -0.22;

  if (hand === 'left') mirrorPose(p, m);
};

const evalBoxOut = (t: number, variant: ActionVariant | undefined, time: number, p: Pose, m: ActionMeta) => {
  // Lively low seal: choppy footwork, two backward hip bumps, wide ~100 deg bent arms, eyes on ball.
  const w = variant === 'relax' ? 1 - smooth(t) : smooth(t / 0.22);
  const active = variant === 'relax' ? 0 : w;
  const step = active * (t >= 0.999 ? Math.sin(time * 8) * 0.55 : Math.sin(t * Math.PI * 6));
  const bump = active * (hump(t, 0.12, 0.42) + hump(t, 0.52, 0.84));

  m.active = true;
  m.gather = 0.30 * w;
  m.bodyX = step * 0.09;
  m.bodyZ = (-0.16 - 0.18 * bump) * w;
  p.lean = (0.20 + 0.08 * bump) * w;
  p.hipLx = lerp(-0.14, -0.50, w) - step * 0.14;
  p.hipRx = lerp(-0.14, -0.50, w) + step * 0.14;
  p.hipLz = lerp(-0.08, -0.28, w);
  p.hipRz = -p.hipLz;
  p.kneeL = lerp(0.24, 0.80, w) + Math.max(0, step) * 0.20;
  p.kneeR = lerp(0.24, 0.80, w) + Math.max(0, -step) * 0.20;
  p.shLx = lerp(-0.22, -0.58, w);
  p.shRx = p.shLx;
  p.shLz = lerp(-0.14, -0.96, w) - 0.08 * bump;
  p.shRz = -p.shLz;
  // Elbows bent ~100 deg instead of stiff straight arms.
  p.elL = lerp(-0.35, -1.72, w);
  p.elR = p.elL;
  p.wrL = -0.20 * w;
  p.wrR = p.wrL;
  // headOverride stays 0 so PlayerRig tracks the ball in the air.
};

const evalCelebrate = (t: number, variant: ActionVariant | undefined, p: Pose, m: ActionMeta) => {
  // Target the gesture directly (never snap arms down to 0 at t=0) so PlayerRig's
  // rate-limited smoothing carries the arms smoothly from whatever pose they were in.
  const easeOut = 1 - smooth((t - 0.86) / 0.14) * 0.25;
  const oscRamp = smooth(t / 0.22);

  if (variant === 'ft_calm') {
    // Made free throw: calmly lower arms from follow-through and pull head gently back.
    const drop = smooth(t / 0.68);
    m.headOverride = 1;
    p.lean = -0.03 * hump(t, 0.15, 0.85);
    p.hipLx = -0.10; p.hipRx = -0.10;
    p.kneeL = 0.16; p.kneeR = 0.16;
    p.shRx = lerp(-2.40, -0.22, drop);
    p.shLx = lerp(-1.85, -0.18, drop);
    p.shRz = lerp(-0.08, 0.18, drop);
    p.shLz = lerp(-0.24, -0.18, drop);
    p.elR = lerp(-0.18, -0.32, drop);
    p.elL = lerp(-0.68, -0.28, drop);
    p.wrR = lerp(0.85, 0, drop);
    p.wrL = 0;
    p.headPitch = -0.10 + hump(t, 0.20, 0.78) * 0.16;
    return;
  }

  if (variant === 'three') {
    // Raised shooting arm wide & high (three-finger salute), off-arm flared out.
    m.headOverride = 0.85;
    m.spineTwist = -0.16 * easeOut;
    p.lean = -0.08 * easeOut;
    p.hipLx = -0.14; p.hipRx = -0.18;
    p.hipLz = -0.14; p.hipRz = 0.14;
    p.kneeL = 0.22; p.kneeR = 0.22;
    p.shRx = -2.62 * easeOut - 0.4 * (1 - easeOut);
    p.shRz = 0.48 * easeOut;
    p.elR = -0.22;
    p.wrR = -0.35 * easeOut;
    p.shLx = -0.52 * easeOut;
    p.shLz = -0.76 * easeOut;
    p.elL = -0.58;
    p.headPitch = -0.16 * easeOut;
    return;
  }

  if (variant === 'flex') {
    // Wide double-biceps flex, unmistakable from 60-100 ft TV camera.
    const pulse = Math.sin(t * Math.PI * 3) * 0.10 * oscRamp;
    m.headOverride = 0.9;
    p.lean = -0.10 * easeOut - pulse * 0.4;
    p.hipLx = -0.24; p.hipRx = -0.24;
    p.hipLz = -0.24; p.hipRz = 0.24;
    p.kneeL = 0.44; p.kneeR = 0.44;
    p.shRx = -1.25; p.shLx = -1.25;
    p.shRz = 1.34 * easeOut; p.shLz = -1.34 * easeOut;
    p.elR = -1.84 - pulse; p.elL = p.elR;
    p.wrR = 0.42; p.wrL = 0.42;
    p.headPitch = -0.20 * easeOut;
    return;
  }

  if (variant === 'point') {
    // Extended arm pointing straight at the assist partner (body turned via rotY).
    const tap = Math.sin(t * Math.PI * 4) * 0.10 * oscRamp;
    m.headOverride = 1;
    m.spineTwist = -0.16;
    p.lean = 0.08;
    p.hipLx = -0.18; p.hipRx = -0.14;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeL = 0.26; p.kneeR = 0.22;
    p.shRx = -1.58 + tap;
    p.shRz = 0.20;
    p.elR = -0.12;
    p.wrR = 0;
    p.shLx = -0.30;
    p.shLz = -0.42;
    p.elL = -0.45;
    p.headPitch = -0.05;
    return;
  }

  if (variant === 'clap') {
    // Wide chest-high claps (3 beats) so the motion reads clearly from TV distance.
    const c = 0.5 + 0.5 * Math.sin(t * Math.PI * 6) * oscRamp;
    p.lean = 0.04;
    p.hipLx = -0.16; p.hipRx = -0.16;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeL = 0.24 + 0.10 * c; p.kneeR = p.kneeL;
    p.shRx = -1.36; p.shLx = -1.36;
    p.shRz = lerp(-0.18, 0.60, c);
    p.shLz = -p.shRz;
    p.shRy = -0.28 * (1 - c);
    p.shLy = -p.shRy;
    p.elR = -1.32; p.elL = -1.32;
    p.wrR = -0.18; p.wrL = -0.18;
    return;
  }

  // 'fist': clear 90-deg bent-arm fist pump at head height pulling sharply down,
  // while the off arm stays relaxed close to the torso for a crisp side silhouette.
  const pull = hump(t, 0.26, 0.88);
  m.headOverride = 0.8;
  m.spineTwist = lerp(-0.14, 0.06, pull);
  p.lean = lerp(-0.06, 0.05, pull);
  p.hipLx = -0.18; p.hipRx = -0.18;
  p.hipLz = -0.14; p.hipRz = 0.14;
  p.kneeL = 0.28 + 0.12 * pull; p.kneeR = p.kneeL;
  p.shRx = lerp(-1.75, -0.55, pull);
  p.shRz = lerp(0.28, 0.36, pull);
  p.elR = lerp(-1.55, -1.85, pull);
  p.wrR = 0.35;
  p.shLx = -0.10;
  p.shLz = -0.10;
  p.elL = -0.28;
  p.wrL = 0;
  p.headPitch = -0.12;
};

const evalDejected = (t: number, variant: ActionVariant | undefined, p: Pose, m: ActionMeta) => {
  // Target the final posture directly so PlayerRig blends smoothly from the prior arm pose.
  m.headOverride = 1;

  if (variant === 'hips') {
    // Defender on a made basket: elbows flared wide, hands resting on hips, head dropped.
    p.lean = 0.14;
    p.hipLx = -0.14; p.hipRx = -0.14;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeL = 0.24; p.kneeR = 0.24;
    p.shRx = 0.75; p.shLx = 0.75;
    p.shRz = 0.75; p.shLz = -0.75;
    p.shRy = -0.95; p.shLy = 0.95;
    p.elR = -1.40; p.elL = -1.40;
    p.wrR = 0.25; p.wrL = 0.25;
    p.headPitch = 0.46;
    return;
  }

  if (variant === 'head') {
    // Missed shot: both hands up on top of the head with elbows flared wide out.
    p.lean = 0.08;
    p.hipLx = -0.16; p.hipRx = -0.16;
    p.hipLz = -0.12; p.hipRz = 0.12;
    p.kneeL = 0.28; p.kneeR = 0.28;
    p.shRx = -2.10; p.shLx = -2.10;
    p.shRz = 0.78; p.shLz = -0.78;
    p.shRy = -0.85; p.shLy = 0.85;
    p.elR = -1.95; p.elL = -1.95;
    p.wrR = 0.35; p.wrL = 0.35;
    p.headPitch = 0.34;
    return;
  }

  if (variant === 'stuffed') {
    // Blocked shooter: arm knocked back on contact (t<=0.15) -> two-foot landing (t~0.24) ->
    // short grounded step back (t 0.30..0.50, <=0.42 rad thigh split, matched leg heights) ->
    // continuous recovery to a slumped standing stance by t=0.86.
    const dropAir = 1 - smooth(t / 0.24);
    const knock = smooth(t / 0.14) * (1 - smooth((t - 0.14) / 0.16));
    const dropArm = smooth((t - 0.15) / 0.30);
    const stepIn = smooth((t - 0.20) / 0.18);
    const recover = smooth((t - 0.48) / 0.38);
    const step = stepIn * (1 - recover);
    const settleArm = smooth((t - 0.45) / 0.41);
    const balanceL = hump(t, 0.10, 0.45);

    m.leap = dropAir * 0.90;
    // Matched to leg vertical height (~1.90 L at peak step, ~1.98 L standing) so both soles stay on the floor.
    m.gather = 0.28 * step + 0.14 * hump(t, 0.18, 0.40) + 0.06 * recover;
    m.bodyZ = -0.75 * smooth((t - 0.04) / 0.38) + 0.10 * recover;
    m.bodyYaw = -0.22 * step;
    m.spineTwist = -0.34 * knock + 0.14 * step;
    p.lean = -0.24 * knock + 0.20 * step + 0.12 * recover;

    // Short grounded step back (L front -0.34/0.66, R back +0.08/0.34 -> 0.42 rad split, matched vertical reach),
    // pulling smoothly back into a shoulder-width standing stance from t=0.48 to 0.86.
    const baseHip = lerp(-0.18, -0.14, recover);
    const baseKnee = lerp(0.30, 0.26, recover);
    p.hipLx = lerp(baseHip, -0.34, step);
    p.hipRx = lerp(baseHip, 0.08, step);
    p.hipLz = lerp(-0.12, -0.16, step);
    p.hipRz = lerp(0.12, 0.16, step);
    p.kneeL = lerp(baseKnee, 0.66, step);
    p.kneeR = lerp(baseKnee, 0.34, step);

    // Shooting arm (R): knocked back at contact, lowered by t=0.45, then relaxes to the side through t=0.86.
    const knockedShR = lerp(-2.45, -3.42, knock);
    const midShR = lerp(knockedShR, -0.45, dropArm);
    p.shRx = lerp(midShR, -0.12, settleArm);
    p.shRz = lerp(lerp(0.10, 0.34, dropArm), 0.14, settleArm);
    p.elR = lerp(lerp(-0.18, -0.68, dropArm), -0.30, settleArm);
    p.wrR = lerp(lerp(0.55, -0.10, dropArm), 0, settleArm);

    // Off arm (L): opens up to ~0.76 rad strictly between t=0.10 and 0.45, then lowers beside the torso.
    p.shLx = lerp(lerp(-1.10, -0.48, dropArm), -0.12, settleArm);
    p.shLz = -0.14 - 0.62 * balanceL;
    p.elL = lerp(-0.62, -0.30, settleArm) + 0.16 * balanceL;
    p.wrL = 0;
    p.headPitch = -0.22 * knock + 0.42 * smooth((t - 0.20) / 0.65);
    return;
  }

  // 'drop': arm falls heavily down and wide from the follow-through, shoulders slumped.
  const drop = smooth(t / 0.65);
  p.lean = 0.18 * smooth(t / 0.35);
  p.hipLx = -0.18; p.hipRx = -0.18;
  p.hipLz = -0.12; p.hipRz = 0.12;
  p.kneeL = 0.32; p.kneeR = 0.32;
  p.shRx = lerp(-2.25, -0.20, drop);
  p.shRz = lerp(-0.08, 0.44, drop);
  p.elR = lerp(-0.20, -0.36, drop);
  p.wrR = 0.28;
  p.shLx = lerp(-1.60, -0.18, drop);
  p.shLz = lerp(-0.22, -0.40, drop);
  p.elL = lerp(-0.65, -0.32, drop);
  p.headPitch = 0.48 * smooth(t / 0.35);
};

const evalBlock = (
  t: number,
  variant: ActionVariant | undefined,
  bodyScale: number,
  reachFt: number,
  ballY: number,
  p: Pose,
  m: ActionMeta,
) => {
  // Loads [0..0.18], jumps BEFORE shooter release (t=0.35), peaks at contact (t=0.55),
  // follows through and lands by t=0.96. Palm height tracks ballY around contact so the
  // hand visibly meets the ball (<0.6 ft) regardless of player height.
  const isPin = variant === 'pin';
  const load = hump(t, 0, 0.20) * 0.42;
  const air = t < 0.14
    ? 0
    : t <= 0.55
      ? Math.sin((Math.PI / 2) * clamp01((t - 0.14) / 0.41))
      : Math.cos((Math.PI / 2) * clamp01((t - 0.55) / 0.41));
  const land = hump(t, 0.86, 1.0);
  const reach = smooth((t - 0.10) / 0.34);
  // Start the swat follow-through snap right at contact (t=0.52) so the hand meets the ball at full height.
  const strike = smooth((t - (isPin ? 0.46 : 0.52)) / 0.16);
  const easeDown = smooth((t - 0.72) / 0.26);

  const contactBlend = hump(t, 0.36, 0.74);
  const targetPalmY = lerp(isPin ? 10.0 : 10.1, clamp(ballY, 8.6, 10.85), contactBlend);
  const peakLeap = clamp(targetPalmY / bodyScale - (reachFt - 0.34), 0.5, 2.95);

  m.active = true;
  m.gather = load + land * 0.28;
  m.leap = air * peakLeap;
  m.bodyZ = 0.34 * hump(t, 0.20, 0.88);
  m.headOverride = 0; // eyes locked on the ball

  p.hipLx = -0.22 - 0.30 * air;
  p.hipRx = -0.22 - 0.22 * air;
  p.hipLz = -0.10; p.hipRz = 0.10;
  p.kneeL = 0.32 + load * 1.15 + 0.56 * air + land * 0.55;
  p.kneeR = 0.32 + load * 1.15 + 0.42 * air + land * 0.55;

  if (isPin) {
    // Two-hand backboard pin: both hands high and flat pressing the ball onto the glass.
    m.spineTwist = 0;
    p.lean = lerp(0.10, -0.04, reach) + strike * 0.08;
    const upSh = lerp(-0.90, -2.78, reach);
    const pinSh = lerp(upSh, -2.44, strike);
    p.shRx = lerp(pinSh, -0.82, easeDown);
    p.shLx = p.shRx;
    p.shRz = lerp(-0.08, 0.14, easeDown);
    p.shLz = -p.shRz;
    p.elR = lerp(lerp(-1.25, -0.14, reach), -0.68, easeDown);
    p.elL = p.elR;
    p.wrR = lerp(-0.20, 0.46, strike) * (1 - easeDown);
    p.wrL = p.wrR;
  } else {
    // Open-hand swat: right arm rises straight up and snaps forcefully across the ball.
    m.spineTwist = lerp(0.18 * reach, -0.26, strike) * (1 - easeDown);
    p.lean = lerp(0.08, -0.06, reach) + strike * 0.10;
    const upShR = lerp(-0.90, -2.92, reach);
    const swatShR = lerp(upShR, -2.20, strike);
    p.shRx = lerp(swatShR, -0.78, easeDown);
    p.shRz = lerp(-0.18, 0.18, easeDown);
    p.shRy = lerp(-0.10, 0.28, strike) * (1 - easeDown);
    p.elR = lerp(lerp(-1.20, -0.12, reach), -0.66, easeDown);
    p.wrR = lerp(-0.35, 0.72, strike) * (1 - easeDown);

    // Off arm tucked outward for mid-air balance.
    p.shLx = -0.58;
    p.shLz = -0.68 * (1 - easeDown * 0.4);
    p.elL = -0.85;
    p.wrL = 0;
  }
};

export const evalActionPose = (
  action: PlayerAction,
  t: number,
  variant: ActionVariant | undefined,
  bodyScale: number,
  reachFt: number,
  ballY: number,
  rimDist: number | undefined,
  out: Pose,
  meta: ActionMeta,
  hand?: DribbleHand,
  dribPhase = 0,
  time = 0,
): void => {
  resetPose(out, meta);
  const ct = clamp01(t);
  const dRim = rimDist ?? DEFAULT_RIM_DIST;

  switch (action) {
    case 'shot':
      meta.active = true;
      evalJumpShot(ct, variant, out, meta);
      return;
    case 'layup':
      meta.active = true;
      evalLayup(ct, variant, out, meta);
      return;
    case 'dunk':
      meta.active = true;
      evalDunk(ct, variant, hand, bodyScale, reachFt, ballY, dRim, out, meta);
      return;
    case 'hang':
      meta.active = true;
      evalHang(ct, bodyScale, reachFt, dRim, out, meta);
      return;
    case 'dribble':
      evalDribble(ct, variant, hand, dribPhase, out, meta);
      return;
    case 'post':
      evalPost(ct, hand, dribPhase, out, meta);
      return;
    case 'post_d':
      evalPostD(ct, hand, out, meta);
      return;
    case 'pass':
      evalPass(ct, variant, hand, out, meta);
      return;
    case 'catch':
      meta.active = true;
      evalCatch(ct, variant, out, meta);
      return;
    case 'closeout':
      evalCloseout(ct, out, meta);
      return;
    case 'on_ball':
      evalOnBall(ct, variant, hand, time, out, meta);
      return;
    case 'help':
      evalHelp(hand, out, meta);
      return;
    case 'box_out':
      evalBoxOut(ct, variant, time, out, meta);
      return;
    case 'celebrate':
      meta.active = true;
      evalCelebrate(ct, variant, out, meta);
      return;
    case 'dejected':
      meta.active = true;
      evalDejected(ct, variant, out, meta);
      return;
    case 'block':
      evalBlock(ct, variant, bodyScale, reachFt, ballY, out, meta);
      return;
    case 'contest': {
      meta.active = true;
      meta.leap = hump(ct, 0.3, 0.72) * LEAP_CONTEST;
      meta.spineTwist = 0.16;
      out.lean = 0.02;
      out.hipLx = -0.22; out.hipRx = -0.22; out.hipLz = -0.14; out.hipRz = 0.14;
      out.kneeL = 0.36 + (1 - hump(ct, 0.3, 0.72)) * 0.42; out.kneeR = out.kneeL;
      // Start already raised with a bent elbow so post_d -> contest never sweeps horizontally
      // through the shooter's face; reaches the exact same ct >= 0.34 pose (closeout splice at 0.4).
      const up = clamp01(ct / 0.34);
      out.shLx = lerp(-2.22, -3.02, up); out.shLz = -0.12; out.elL = lerp(-0.82, -0.10, up);
      out.shRx = -0.55; out.shRz = 0.58; out.elR = -0.55;
      return;
    }
    case 'screen':
      meta.active = true;
      out.lean = 0.12;
      out.hipLx = -0.24; out.hipRx = -0.24; out.hipLz = -0.32; out.hipRz = 0.32;
      out.kneeL = 0.54; out.kneeR = 0.54;
      out.shLx = -0.78; out.shRx = -0.78; out.shLz = 0.56; out.shRz = -0.56;
      out.elL = -1.78; out.elR = -1.78;
      return;
    case 'rebound': {
      // Starts from the box-out crouch and bent wide arms so box_out -> rebound stays smooth.
      meta.active = true;
      const load = smooth(ct / 0.22) * (1 - smooth((ct - 0.22) / 0.22));
      const gather = 0.30 * (1 - smooth((ct - 0.14) / 0.24)) + load * 0.42;
      const reach = smooth((ct - 0.06) / 0.40);
      meta.gather = gather;
      meta.leap = hump(ct, 0.2, 1) * LEAP_REBOUND;
      out.lean = lerp(0.18, -0.05, reach);
      out.hipLx = lerp(-0.50, -0.32, reach); out.hipRx = out.hipLx;
      out.hipLz = lerp(-0.24, -0.12, reach); out.hipRz = -out.hipLz;
      out.kneeL = lerp(0.80, 0.58, reach) + load * 0.52; out.kneeR = out.kneeL;
      out.shLx = lerp(-0.62, -2.96, reach); out.shRx = out.shLx;
      out.shLz = lerp(-0.76, -0.18, reach); out.shRz = -out.shLz;
      out.elL = lerp(-1.10, -0.14, reach); out.elR = out.elL;
      out.wrL = -0.30 * reach; out.wrR = -0.30 * reach;
      return;
    }
    default:
      return;
  }
};
