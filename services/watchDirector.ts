import type { Team, Player, Coach, WatchPlay, LiveTactic, StaffTrait } from '../types';
import { getPlayerPositions, getPlayerAttributes } from '../constants';
import { fatigueFactor } from './personalityService';
import { ratingOf, traitOf, analystAccuracy, analystBonus, analystShift } from './staffService';
import {
    computeExpectedPoints,
    generateScoringPlays,
    getRotationWeights,
    simulationEngine,
    WATCH_PLAY_META,
    LIVE_QUARTER_VARIANCE,
    QUARTER_FLOOR,
    TIMEOUT_BONUS,
    TIMEOUT_RUN,
    TIMEOUT_RUN_WINDOW,
    PLAY_MATCHUP_PTS,
    PLAY_MATCHUP_CAP,
    TACTIC_META,
    threeRate,
    type GameEvent,
} from './simulationService';

// The director for the 3D "Assistir ao Jogo" screen. Pure TypeScript — it
// never imports three.js and never touches React. It answers exactly one
// question: at second T of this quarter, where is every player and where is
// the ball. Court3D just draws whatever comes back.
//
// Two things it is NOT:
//
// 1. A second basketball engine. Every point it produces comes from
//    computeExpectedPoints — the same figure simulateGame uses for every other
//    game on the calendar — sliced per quarter, and attributed to players by
//    generateScoringPlays. The choreography is a *reading* of that result, not
//    a competing simulation of it.
//
// 2. Pre-resolved. Unlike the old simulateGameEvents (removed with this
//    change), the final score does not exist when the screen opens. A quarter
//    is resolved when it starts, with the play the user called folded in, so
//    calling a play actually moves the scoreboard instead of decorating a
//    result that was already decided.

type CoachMap = { [key: string]: Coach };

export type CourtSide = 'home' | 'away';

/* ------------------------------------------------------------------ */
/* Court geometry — feet, matching Court3D's own constants.            */
/* ------------------------------------------------------------------ */
const HOOP_AX = 41.75; // a hoop's distance from center, along the length
const RIM_Y = 10;
const CARRY_Y = 3.4; // ball height while a player is holding/dribbling it

export const REGULATION_QUARTERS = 4;
const REGULATION_SECONDS = 12 * 60;
const OVERTIME_SECONDS = 5 * 60;
// Mirrors the `Math.max(80, ...)` clamp simulateGame applies to every other
// game in the season.
// Mirrors simulateGame's own score floor — a watched game is the same game,
// so it gets the same guarantee. Both were 80 back when the league averaged
// 96 a night; at a modern ~114 that floor sat close enough to the mean to
// stack scores on a visible plateau.
const MIN_GAME_SCORE = 50;

export const quarterSeconds = (quarter: number) =>
    (quarter <= REGULATION_QUARTERS ? REGULATION_SECONDS : OVERTIME_SECONDS);

// A possession runs 13-18 game-seconds. At the screen's default playback that
// is under two real seconds, which is why a called play gets slowed down —
// see SLOW_MO_SCALE in WatchGameScreen.
const POSSESSION_MIN = 13;
const POSSESSION_MAX = 18;

interface Spot { ax: number; az: number } // "attack frame": ax grows toward the hoop being attacked
interface Vec2 { x: number; z: number }
interface Vec3 { x: number; y: number; z: number }

// Home attacks +X, away attacks -X (same convention Court3D always used). The
// away frame is the home frame rotated 180 degrees rather than mirrored, so a
// play's strong side stays the strong side for both teams instead of flipping
// handedness.
const dirOf = (side: CourtSide) => (side === 'home' ? 1 : -1);

/* ------------------------------------------------------------------ */
/* Formations. Indices are always 0=PG 1=SG 2=SF 3=PF 4=C — the same   */
/* court order getLineup emits and StartersCourt's SLOT_LAYOUT draws.  */
/* ------------------------------------------------------------------ */
const TRANSITION_SET: Spot[] = [
    { ax: -8, az: 0 },
    { ax: 4, az: -20 },
    { ax: 4, az: 20 },
    { ax: 13, az: 9 },
    { ax: 15, az: -6 },
];

const BASE_SET: Spot[] = [
    { ax: 17, az: 0 },    // PG at the top of the key
    { ax: 25, az: -18 },  // SG on the strong-side wing
    { ax: 25, az: 18 },   // SF on the weak-side wing
    { ax: 33, az: 10 },   // PF at the weak-side elbow
    { ax: 35, az: -6 },   // C on the strong-side block
];

const FT_SPOT: Spot = { ax: 28, az: 0 };

// Where each spot shoots from. Threes are all beyond the arc (23.75 ft, 22 in
// the corners); twos at the rim are inside RIM_RANGE so they finish as layups
// or dunks; the rest of the twos are a step inside -- an elbow or short-corner
// jumper.
const THREE_SPOT: Spot[] = [
    { ax: 18, az: -6 },   // PG, pull-up from the slot
    { ax: 26, az: -21 },  // SG, strong wing
    { ax: 25.5, az: 20 }, // SF, weak wing
    { ax: 22, az: 15 },   // PF, popping to the weak slot
    { ax: 17.5, az: -3 }, // C, pick-and-pop up top
];
const CORNER: Spot[] = [{ ax: 40.5, az: -22.4 }, { ax: 40.5, az: 22.4 }];
const RIM_SPOT: Spot[] = [
    { ax: 37, az: -3.5 },
    { ax: 38, az: -5 },
    { ax: 38, az: 5 },
    { ax: 37.5, az: 4 },
    { ax: 38.5, az: -3 },
];
const MID_SPOT: Spot[] = [
    { ax: 28, az: -9 },
    { ax: 33, az: -14 },
    { ax: 33, az: 14 },
    { ax: 29, az: 9 },
    { ax: 34, az: -9 },
];

/* ------------------------------------------------------------------ */
/* Defense.                                                            */
/* ------------------------------------------------------------------ */
// Each defender takes his own man, index for index. The man with the ball is
// pressured close; everyone else sits between his man and the rim and sags
// toward the ball the farther from it he is -- the help a real defense shows,
// and what makes a drive or a skip pass read as one. (It was one fixed 3.8 ft
// gap for all five: ten bodies in pairs, nobody helping.)
const ON_BALL_GAP = 3.2;
const OFF_BALL_GAP = 4.6;
const guard = (off: Spot[], ballIdx: number): Spot[] => {
    const ball = off[ballIdx];
    const helpAx = ball.ax + (HOOP_AX - ball.ax) * 0.55;
    const helpAz = ball.az * 0.45;
    return off.map((man, i) => {
        const dx = HOOP_AX - man.ax;
        const dz = -man.az;
        const len = Math.hypot(dx, dz) || 1;
        const onBall = i === ballIdx;
        // Never past the rim: a man on the block is guarded from the side.
        const gap = Math.min(len * 0.6, onBall ? ON_BALL_GAP : OFF_BALL_GAP);
        let ax = man.ax + (dx / len) * gap;
        let az = man.az + (dz / len) * gap;
        if (!onBall) {
            const sag = Math.max(0, Math.min(0.38, (Math.hypot(man.ax - ball.ax, man.az - ball.az) - 12) / 40));
            ax += (helpAx - ax) * sag;
            az += (helpAz - az) * sag;
        }
        return { ax: Math.min(45.5, ax), az };
    });
};

/** The shooter's man closing out: a step and a half off him, toward the rim. */
const closeout = (shooter: Spot, rimFinish = false): Spot => {
    const dx = HOOP_AX - shooter.ax;
    const dz = -shooter.az;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const gap = Math.min(len * 0.5, 2.4);
    let ax = shooter.ax + ux * gap;
    let az = shooter.az + uz * gap;
    if (rimFinish) {
        // Step beside the drive lane (toward center) so the contester challenges
        // from the hip instead of standing inside the shooter's glide path.
        let px = -uz;
        let pz = ux;
        if (shooter.az * pz > 0) { px = -px; pz = -pz; }
        ax = Math.min(45.5, ax + px * 1.9);
        az += pz * 1.9;
    }
    return { ax, az };
};

/* ------------------------------------------------------------------ */
/* Who is on the floor.                                                */
/* ------------------------------------------------------------------ */
export interface CourtPlayer {
    playerId: string;
    name: string;
    slot: string; // 'PG' | 'SG' | 'SF' | 'PF' | 'C'
}

export interface FiveOnCourt {
    side: CourtSide;
    teamId: string;
    players: CourtPlayer[]; // exactly 5, in PG..C court order
}

// The starting five, with any unfilled lineup slot backfilled from the top of
// the rotation so the court is never short a body. Who replaces them as the
// game goes on is the rotation's job (see "Energy and the bench" below).
export const buildFive = (team: Team, players: { [key: string]: Player }, side: CourtSide): FiveOnCourt => {
    const { slots } = simulationEngine.getLineup(team, players);
    const rotation = getRotationWeights(team, players).ids;
    const taken = new Set(slots.map((s) => s.playerId).filter((id): id is string => !!id));

    const five: CourtPlayer[] = slots.slice(0, 5).map((slot) => {
        let pId = slot.playerId;
        if (!pId) {
            pId = rotation.find((id) => !taken.has(id)) ?? null;
            if (pId) taken.add(pId);
        }
        const player = pId ? players[pId] : undefined;
        return {
            playerId: pId ?? `${team.id}-empty-${slot.pos}`,
            name: player?.name ?? '—',
            slot: slot.pos,
        };
    });

    return { side, teamId: team.id, players: five };
};

/* ------------------------------------------------------------------ */
/* Energy and the bench.                                               */
/* ------------------------------------------------------------------ */
// Before this the five starters played all 48 minutes on screen. Now every
// player carries energy (0-100) that drains on the floor and comes back on the
// bench, and the coach rotates on it. Tuned so the automatic rotation lands
// starters in the mid-30s in minutes -- what the season's box score already
// gives them -- which keeps a watched game the same game as an unwatched one.
// See docs/PLANO-BANCO.md.

export type Energy = { [playerId: string]: number };

/** Per game-second on the floor. A fresh starter hits the sub line ~8 minutes in. */
const DRAIN_PER_SECOND = 0.1;
/** Per game-second on the bench. ~4 minutes brings a tired player back. */
const REST_PER_SECOND = 0.15;
/** Below this the coach takes him out. */
const SUB_OUT = 52;
/** A reserve has to be at least this fresh to go in. */
const SUB_IN = 75;
/** A higher-priority player this rested takes his spot back from a reserve. */
const SUB_BACK = 90;
/**
 * At most this many changes per side at one dead ball. Five starters drain at
 * the same rate, so without a cap they all hit SUB_OUT together and the coach
 * changed the whole five at once -- seen live, a hockey line change with
 * guards at PF and C. Staggered, the starters' energies spread apart and stay
 * apart, which is how a real rotation looks.
 */
const MAX_SUBS_PER_STOP = 2;
/** Only this spent is a player pulled for someone who doesn't play his spot. */
const OUT_OF_POSITION_FLOOR = 35;
/** Where tiredness starts to cost him on the floor. */
const FATIGUE_FREE = 60;
/** OVR lost per point of energy under FATIGUE_FREE (at 20 energy, -8 OVR). */
const FATIGUE_COST = 0.2;
/**
 * How much of a rating gap becomes points per game. computeExpectedPoints'
 * own `matchupStrength`, mirrored so the lineup adjustment speaks the same
 * currency as the rest of the score.
 */
const MATCHUP_STRENGTH = 1.15;

/** Energy a player brings into the game: the season's fatigue comes with him. */
export const initialEnergy = (teams: Team[], players: { [key: string]: Player }): Energy => {
    const e: Energy = {};
    teams.forEach((t) => t.roster.forEach((id) => {
        const p = players[id];
        if (p) e[id] = Math.max(40, 100 - (p.load ?? 0) * 0.3);
    }));
    return e;
};

/** Between periods everyone gets a breather; halftime is a real one. */
export const breakRecovery = (energy: Energy, endedQuarter: number): Energy => {
    const gain = endedQuarter === 2 ? 25 : 10;
    const out: Energy = {};
    for (const id in energy) out[id] = Math.min(100, energy[id] + gain);
    return out;
};

const effectiveOvr = (p: Player | undefined, energy: number): number =>
    (p?.ovr ?? 60) - Math.max(0, FATIGUE_FREE - energy) * FATIGUE_COST;

/** The rating the season engine plays this team at: its rotation, minutes-weighted. */
const rotationOvr = (team: Team, players: { [key: string]: Player }): number => {
    const { ids, weights } = getRotationWeights(team, players);
    let sum = 0;
    let w = 0;
    ids.forEach((id, i) => {
        if (!players[id]) return;
        sum += players[id].ovr * weights[i];
        w += weights[i];
    });
    return w > 0 ? sum / w : 70;
};

const playsSlot = (p: Player | undefined, slot: string) => !!p && getPlayerPositions(p).includes(slot);

/**
 * The coach's call at a dead ball: anyone under SUB_OUT comes out for the
 * freshest-ranked reserve who plays the spot, and a rested regular takes his
 * minutes back from a reserve. Priority is the rotation order (starters
 * first), so rotationSize decides who is even eligible -- the same setting
 * that shapes the season's minutes.
 */
export const autoSubstitute = (
    five: FiveOnCourt, team: Team, players: { [key: string]: Player }, energy: Energy,
    /** Who the coach treats as his starters, in order. Defaults to the
     * rotation; the screen passes the GM's own five first once he has picked
     * one, so the coach rests them and brings THEM back instead of undoing
     * the change at the next dead ball. */
    priorityOverride?: string[],
): FiveOnCourt => {
    const priority = priorityOverride ?? getRotationWeights(team, players).ids;
    const rank = (id: string) => {
        const i = priority.indexOf(id);
        return i >= 0 ? i : 99;
    };
    const lineup = five.players.map((p) => ({ ...p }));
    const onCourt = () => new Set(lineup.map((p) => p.playerId));

    let changes = 0;
    // The most tired come out first, so the cap spends itself where it matters.
    const order = lineup.map((_, i) => i).sort((a, b) => (energy[lineup[a].playerId] ?? 100) - (energy[lineup[b].playerId] ?? 100));
    order.forEach((i) => {
        if (changes >= MAX_SUBS_PER_STOP) return;
        const slot = lineup[i];
        const occupant = slot.playerId;
        const e = energy[occupant] ?? 100;
        const taken = onCourt();
        const pick = (minEnergy: number, betterThan: number) => {
            const ok = (id: string) => !taken.has(id) && !!players[id] && (energy[id] ?? 100) >= minEnergy && rank(id) < betterThan;
            return priority.find((id) => ok(id) && playsSlot(players[id], slot.slot))
                ?? (minEnergy === SUB_IN && e < OUT_OF_POSITION_FLOOR ? priority.find(ok) : undefined);
        };
        let incoming: string | undefined;
        if (e < SUB_OUT) incoming = pick(SUB_IN, 99);
        else if (rank(occupant) >= 5) incoming = pick(SUB_BACK, rank(occupant));
        if (incoming) {
            lineup[i] = { playerId: incoming, name: players[incoming].name, slot: slot.slot };
            changes++;
        }
    });
    return { ...five, players: lineup };
};

const drainAndRest = (
    energy: Energy, seconds: number, onCourt: Set<string>, players: { [key: string]: Player },
): Energy => {
    const out: Energy = {};
    for (const id in energy) {
        if (onCourt.has(id)) {
            // The workhorse burns slower -- the same archetype that already
            // shrugs off load in the season sim, at a gentler ratio here.
            const rate = DRAIN_PER_SECOND * (0.5 + 0.5 * fatigueFactor(players[id] ?? ({} as Player)));
            out[id] = Math.max(0, energy[id] - rate * seconds);
        } else {
            out[id] = Math.min(100, energy[id] + REST_PER_SECOND * seconds);
        }
    }
    return out;
};

/* ------------------------------------------------------------------ */
/* Scoring attribution, biased by the play that's being run.           */
/* ------------------------------------------------------------------ */
// Each play tilts WHO scores, not just where from — that's what makes calling
// one feel different rather than reskinning the same possession. The tilt is a
// weight multiplier fed into generateScoringPlays' existing off-rating
// formula, so a bad shooter running pindowns still doesn't suddenly lead the
// game.
const playBias = (play: WatchPlay, five: CourtPlayer[], players: { [key: string]: Player }): number[] => {
    const at = (i: number) => players[five[i].playerId];
    switch (play) {
        case 'pick_roll':
            return five.map((_, i) => (i === 0 ? 1.6 : i === 4 ? 1.4 : 0.7));
        case 'pindown':
            return five.map((_, i) => {
                const shooting = at(i)?.attributes?.shooting ?? 70;
                return (i === 1 ? 1.45 : 0.95) * (1 + (shooting - 72) / 90);
            });
        case 'post_up':
            return five.map((_, i) => (i === 4 ? 2.2 : i === 3 ? 1.3 : 0.6));
        case 'iso': {
            let star = 0;
            five.forEach((_, i) => { if ((at(i)?.off ?? 0) > (at(star)?.off ?? 0)) star = i; });
            // Calibrated, not maxed: at 1.9-to-0.8 the star takes roughly a
            // third of the team's points, which over a full game is a big
            // night (high 30s) rather than an 70-point fantasy. Running a set
            // for someone doesn't hand them every possession.
            return five.map((_, i) => (i === star ? 1.9 : 0.8));
        }
    }
};

// Who gets the side's baskets this span: everyone who was on the floor for its
// offensive trips, weighted by how long, by the rotation taper, and by what
// the called play asks of his spot (read off the five he spent most of the
// span in).
const scoringPool = (
    team: Team, players: { [key: string]: Player }, fives: FiveOnCourt[], durations: number[], play: WatchPlay,
): { ids: string[]; weights: number[] } => {
    const rotation = getRotationWeights(team, players);
    const seconds = new Map<string, number>();
    const biasOf = new Map<string, number>();
    fives.forEach((five, k) => {
        const bias = playBias(play, five.players, players);
        five.players.forEach((p, i) => {
            if (!players[p.playerId]) return; // backfilled empty slot — nobody there to score
            seconds.set(p.playerId, (seconds.get(p.playerId) ?? 0) + durations[k]);
            if (!biasOf.has(p.playerId) || durations[k] > 0) biasOf.set(p.playerId, bias[i]);
        });
    });
    const total = [...seconds.values()].reduce((a, b) => a + b, 0) || 1;
    const ids: string[] = [];
    const weights: number[] = [];
    seconds.forEach((secs, id) => {
        const rotIdx = rotation.ids.indexOf(id);
        // Rotation weights taper starters 1st -> 5th; keep that taper so a
        // span played by the starters still spreads the way the box score does.
        const base = rotIdx >= 0 ? rotation.weights[rotIdx] : 0.6;
        ids.push(id);
        weights.push(base * (biasOf.get(id) ?? 1) * (secs / total) * 5);
    });
    return { ids, weights };
};

/* ------------------------------------------------------------------ */
/* Possessions and beats.                                              */
/* ------------------------------------------------------------------ */
interface Beat {
    t: number; // absolute seconds into the quarter
    off: Vec2[]; // the five in possession
    def: Vec2[]; // the five defending
    ball: Vec3;
    /** Index into `off` of who has the ball at this beat; null while it's loose
     * (a shot, the carom, through the net). */
    handler: number | null;
    arc: number; // extra height added over the segment that STARTS at this beat
    /** The segment starting here is a pass from `handler` to the next beat's handler. */
    pass?: boolean;
    /** Offensive index setting a screen over the segment starting here. */
    screener?: number;
    /** This beat is the release: the ball leaves the shooter's hands. */
    release?: boolean;
    /** This beat is the block contact: the defender meets the ball in mid-air. */
    block?: boolean;
    /** Defensive index going up for the rebound over the segment starting here. */
    rebounder?: number;
    /** Real seconds the segment starting here should last on screen: a ball in
     * the air flies at its own speed, whatever the playback is doing. */
    real?: number;
    /** Dribble move & ending hand for the segment starting here (keeps hand continuity across beats). */
    dribbleVariant?: DribbleVariant;
    dribbleHand?: DribbleHand;
    /** Pass style for the segment starting here when `pass` is true. */
    passVariant?: PassVariant;
    /** True when the handler is backing down in the low post over this segment. */
    isPost?: boolean;
}

export interface Possession {
    side: CourtSide;
    start: number;
    end: number;
    play: WatchPlay;
    made: boolean;
    /** Usually 0-3. Can exceed 3 when a lopsided quarter produces more baskets
     * than possessions and two land on the same trip — the screen reads it as
     * an and-1 rather than quietly dropping the points. */
    points: number;
    shooter: number; // index into the five in possession
    /** Who made the last pass to the shooter, if anyone did. */
    passer: number | null;
    scorerName: string;
    assistName: string | null;
    shotAt: number; // absolute second the ball reaches the rim
    beats: Beat[];
    /** How the shooter finishes: a jumper (threes, free throws, anything
     * outside ~8 ft), a layup, or a dunk. Absent on plans from before this
     * field existed -- read as 'shot'. */
    finish?: Finish;
    /** Style sub-variant for the finish (chosen deterministically in buildPossession). */
    style?: ShotStyle;
    /** A trip that is a free throw: nobody contests it. */
    freeThrow?: boolean;
    /** Shot value attempted (1 = FT, 2 = two, 3 = three); recorded for highlight staging. */
    shotKind?: 1 | 2 | 3;
    /** Full-court fast break shown from the previous miss's rebound without a cut. */
    fastBreak?: true;
    /** Defensive index (0..4) who blocks this missed two-point attempt. */
    blockedBy?: number;
    /** Swat or backboard pin when `blockedBy` is set. */
    blockVariant?: BlockVariant;
    /** Absolute quarter second when the blocker's hand meets the ball. */
    blockAt?: number;
    /** Pre-highlight beats/metadata so restagePossession can undo and re-stage cleanly. */
    orig?: { beats: Beat[]; passer: number | null; style?: ShotStyle };
    /** Who was on the floor for this trip, both sides, and how fresh. */
    fiveHome?: FiveOnCourt;
    fiveAway?: FiveOnCourt;
    energy?: Energy;
}

export interface QuarterPlan {
    quarter: number;
    from: number; // second of the quarter this plan starts covering
    pointsHome: number; // points scored WITHIN this plan's span, not the running total
    pointsAway: number;
    possessions: Possession[];
    /** Where the rotation stands at the buzzer -- the next period starts here. */
    endFiveHome: FiveOnCourt;
    endFiveAway: FiveOnCourt;
    endEnergy: Energy;
}

export type Finish = 'shot' | 'layup' | 'dunk';

export type ShotStyle =
    | 'catch_shoot' | 'pull_up' | 'step_back' | 'free_throw'
    | 'turnaround' | 'hook'
    | 'right' | 'left' | 'reverse' | 'floater'
    | 'one_hand' | 'two_hand' | 'hang' | 'alley_oop';

export type DribbleHand = 'right' | 'left';
export type DribbleVariant = 'normal' | 'protect' | 'cross' | 'between' | 'hesi' | 'push';
export type PassVariant = 'chest' | 'bounce' | 'overhead' | 'lob';
export type CatchVariant = 'low' | 'high' | 'post';
export type BlockVariant = 'swat' | 'pin';
export type CelebrateVariant = 'three' | 'flex' | 'fist' | 'point' | 'clap' | 'ft_calm';
export type DejectedVariant = 'hips' | 'head' | 'drop' | 'stuffed';
export type ActionVariant =
    | ShotStyle | CelebrateVariant | DejectedVariant
    | DribbleVariant | PassVariant | CatchVariant | BlockVariant | 'relax';

const flipHand = (h: DribbleHand): DribbleHand => (h === 'right' ? 'left' : 'right');
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Hand on the side opposite the defender relative to the facing vector (attack-frame fallback when centered). */
const oppHandFrom = (off: Vec2, def: Vec2, face: Vec2, fallback: DribbleHand): DribbleHand => {
    const fx = face.x - off.x;
    const fz = face.z - off.z;
    const fl = Math.hypot(fx, fz) || 1;
    // Anatomical right is f x up = (-fz, 0, fx) / fl in right-handed Y-up space.
    const rx = -fz / fl;
    const rz = fx / fl;
    const sideDot = (def.x - off.x) * rx + (def.z - off.z) * rz;
    if (Math.abs(sideDot) < 0.15) return fallback;
    return sideDot > 0 ? 'left' : 'right';
};

/** True when any defender sits close enough to the passer->receiver lane to warrant a bounce pass. */
const defenderInPassLane = (from: Vec2, to: Vec2, defs: Vec2[]): boolean => {
    const vx = to.x - from.x;
    const vz = to.z - from.z;
    const lenSq = vx * vx + vz * vz;
    if (lenSq < 1e-4) return false;
    const len = Math.sqrt(lenSq);
    for (let k = 0; k < defs.length; k++) {
        const dx = defs[k].x - from.x;
        const dz = defs[k].z - from.z;
        const proj = (dx * vx + dz * vz) / lenSq;
        if (proj <= 0.08 || proj >= 0.92) continue;
        const perp = Math.abs(dx * vz - dz * vx) / len;
        if (perp < 3.6) return true;
    }
    return false;
};

/** Deterministic float in [0, 1) keyed by trip/player identity — avoids extra Math.random calls. */
const detUnit = (start: number, side: CourtSide, shooter: number, id: string, salt = ''): number => {
    const key = `${Math.round(start * 100)}|${side}|${shooter}|${id}|${salt}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return (h >>> 0) / 4294967296;
};

/** Closer than this to the rim, a two is finished at the rim, not as a jumper. */
const RIM_RANGE = 8;

// The release beat's ball height and arc for each finish. A jumper leaves the
// hand over the head at the top of the jump and arcs high; a layup is laid up
// off the glass from ~9 ft; a dunk is carried to the rim and barely leaves the
// hand.
//
// A jumper's arc grows with the distance (PLANO-3D Etapa 6). Launched at ~50
// degrees, the apex sits about 0.3 x the distance above the line from hand to
// rim: ~8 ft over it from the corner three, ~5 on a free throw, ~4 from 10 ft.
const jumperArc = (distance: number) => 1 + 0.3 * distance;
const RELEASE: Record<Finish, { y: number; arc: (distance: number) => number }> = {
    shot: { y: 8.4, arc: jumperArc },
    layup: { y: 9.2, arc: () => 1.6 },
    dunk: { y: 10.6, arc: () => 0.3 },
};

// How long the ball is really in the air, in seconds of screen time. Before,
// the flight played at the beat's rate like everything else: a three reached
// the rim in a third of a second. A real one hangs about a second.
const flightReal = (finish: Finish, distance: number) =>
    (finish === 'dunk' ? 0.28 : finish === 'layup' ? 0.45 : 0.5 + 0.024 * distance);
/** The gather before the release, real seconds. A free throw takes time for its routine. */
const gatherReal = (finish: Finish, freeThrow: boolean) => (freeThrow ? 1.45 : finish === 'shot' ? 0.34 : 0.3);
/** A pass: ~42 ft/s, plus the windup. */
const passReal = (distance: number) => 0.15 + distance / 42;

/**
 * The chance a made shot at the rim is a dunk, from the shooter's athleticism
 * and size: a springy big dunks most of his makes inside, a guard rarely.
 */
export const dunkChance = (p: Player | undefined): number => {
    if (!p) return 0.1;
    const athletic = ((p.attributes?.athleticism ?? 70) - 70) / 28;
    const big = getPlayerPositions(p).some((s) => s === 'C' || s === 'PF') ? 0.25 : 0;
    return Math.max(0.05, Math.min(0.75, 0.12 + athletic * 0.45 + big));
};

/* ------------------------------------------------------------------ */
/* Plays, step by step.                                                */
/* ------------------------------------------------------------------ */
// A play is a few steps between the half-court set and the shot. Each step is
// where the five stand and who has the ball; a step can hand the ball on (a
// pass), set a screen, or leave a defender caught on one. The defense is
// worked out from the offense (guard), so every play gets help defense and
// closeouts for free.
interface Step {
    f: number; // fraction of the possession
    off: Spot[];
    handler: number;
    /** Passes the ball, arriving with the next step's handler. */
    pass?: boolean;
    lob?: boolean;
    screener?: number;
    /** Defenders caught on a screen over the leg INTO this step. */
    screened?: number[];
    /** Fixed defense (the free-throw line-up), instead of guard(). */
    def?: Spot[];
}

const place = (spots: Spot[], changes: { [i: number]: Spot }): Spot[] => spots.map((s, i) => changes[i] ?? s);
const nudge = (s: Spot, r: number): Spot => ({ ax: s.ax + (Math.random() * 2 - 1) * r, az: s.az + (Math.random() * 2 - 1) * r });

/** Where this shot goes up from, for this shooter in this play. */
const shotSpotFor = (play: WatchPlay, shooter: number, kind: 1 | 2 | 3): Spot => {
    if (kind === 1) return FT_SPOT;
    if (play === 'iso') {
        // The star works one side: a step-back, a pull-up, or all the way in.
        const m = isoSide(shooter);
        if (kind === 3) return nudge({ ax: 19.5, az: 14 * m }, 0.8);
        return Math.random() < 0.7 ? nudge({ ax: 37, az: 4.5 * m }, 0.6) : nudge({ ax: 29, az: 10 * m }, 1);
    }
    if (kind === 3) {
        // Wings take a share of their threes from the corner.
        if ((shooter === 1 || shooter === 2) && Math.random() < 0.3) return CORNER[shooter - 1];
        return nudge(THREE_SPOT[shooter], 0.8);
    }
    return Math.random() < 0.7 ? nudge(RIM_SPOT[shooter], 0.5) : nudge(MID_SPOT[shooter], 1);
};

/**
 * The steps of `play` after the half-court set, up to (not including) the
 * gather, plus whether a pass into the shooter counts for an assist.
 */
const playSteps = (play: WatchPlay, shooter: number, kind: 1 | 2 | 3): { steps: Step[]; assistable: boolean } => {
    if (kind === 1) {
        // A free throw: the shooter on the line, two of his on the second
        // lane spaces, two back behind the arc; the defense on the blocks and
        // the third spaces, his own man up top.
        const others = [0, 1, 2, 3, 4].filter((i) => i !== shooter);
        const offSpots: { [i: number]: Spot } = { [shooter]: FT_SPOT };
        const defSpots: Spot[] = [];
        const lane: Spot[] = [{ ax: 36.3, az: 8.9 }, { ax: 36.3, az: -8.9 }, { ax: 21, az: 14 }, { ax: 21, az: -14 }];
        const laneDef: Spot[] = [{ ax: 39.5, az: 8.9 }, { ax: 39.5, az: -8.9 }, { ax: 33.2, az: 8.9 }, { ax: 33.2, az: -8.9 }];
        others.forEach((i, k) => { offSpots[i] = lane[k]; defSpots[i] = laneDef[k]; });
        defSpots[shooter] = { ax: 17.5, az: 0 };
        return { steps: [{ f: 0.5, off: place(BASE_SET, offSpots), handler: shooter, def: defSpots }], assistable: false };
    }
    switch (play) {
        case 'pick_roll': {
            // The big comes up and sets it on the guard's man; the guard comes
            // off it going downhill while the big rolls (or pops, when he's the
            // one shooting the three) and the guard's man is left behind.
            const s2 = place(BASE_SET, { 0: { ax: 17, az: 1.5 }, 3: { ax: 29, az: 15 }, 4: { ax: 20.6, az: -3.2 } });
            const pullUp = shooter === 0 && kind === 3;
            const pop = shooter === 4 && kind === 3;
            const s3 = place(s2, {
                0: pullUp ? { ax: 19.5, az: -6 } : { ax: 24, az: -7 },
                4: pop ? { ax: 19, az: -2.5 } : { ax: 31, az: -2 },
            });
            return {
                steps: [
                    { f: 0.48, off: s2, handler: 0, screener: 4 },
                    { f: 0.62, off: s3, handler: 0, screened: [0] },
                ],
                assistable: true,
            };
        }
        case 'pindown': {
            // The shooting guard goes down to the block, the four sets a
            // pin-down on his man, and he curls up off it to the wing.
            const s2 = place(BASE_SET, { 0: { ax: 20, az: 2 }, 1: { ax: 38.5, az: -12 }, 3: { ax: 34.5, az: -15 }, 4: { ax: 36, az: 7 } });
            const s3 = place(s2, { 1: { ax: 30, az: -18.5 }, 3: { ax: 35.5, az: -14.5 } });
            return {
                steps: [
                    { f: 0.46, off: s2, handler: 0, screener: 3 },
                    { f: 0.6, off: s3, handler: 0, screened: [1] },
                ],
                assistable: true,
            };
        }
        case 'post_up': {
            // The big seals on the block, the guard feeds him from the wing,
            // and he backs his man down toward the rim.
            const s2 = place(BASE_SET, { 0: { ax: 26, az: -15 }, 1: CORNER[0], 3: { ax: 24, az: 9 }, 4: { ax: 37.5, az: -7 } });
            const s3 = place(s2, { 4: { ax: 37.5, az: -6.5 } });
            const s4 = place(s3, { 4: { ax: 39, az: -4.5 } });
            return {
                steps: [
                    { f: 0.46, off: s2, handler: 0, pass: true },
                    { f: 0.58, off: s3, handler: 4 },
                    { f: 0.7, off: s4, handler: 4 },
                ],
                assistable: true,
            };
        }
        case 'iso': {
            // Clear-out: the ball goes to the star on his own wing, the other
            // four empty that side (each to the nearest open spot), and he
            // sizes his man up before going.
            const star = shooter;
            const m = isoSide(star);
            const wing: Spot = { ax: 25, az: 14 * m };
            const weak: Spot[] = [{ ax: 19, az: -12 * m }, { ax: 35, az: -21.5 * m }, { ax: 40.5, az: -22.4 * m }, { ax: 36, az: -11 * m }];
            const clear: { [i: number]: Spot } = { [star]: wing };
            const left = [0, 1, 2, 3, 4].filter((i) => i !== star);
            // The guard who makes the entry pass hangs on to it until then.
            const entry = star !== 0;
            // The pairing with the least running (squared, so nobody gets the
            // cross-court trip): four men, four spots, 24 ways to pair them.
            const entrySpot: Spot = { ax: 19.5, az: -3 * m };
            const startOf = (i: number) => (entry && i === 0 ? entrySpot : BASE_SET[i]);
            let best: number[] = left;
            let bestCost = Infinity;
            const permute = (rest: number[], picked: number[]) => {
                if (rest.length === 0) {
                    const cost = picked.reduce((c, i, k) => c + (startOf(i).ax - weak[k].ax) ** 2 + (startOf(i).az - weak[k].az) ** 2, 0);
                    if (cost < bestCost) { bestCost = cost; best = picked; }
                    return;
                }
                rest.forEach((i) => permute(rest.filter((x) => x !== i), [...picked, i]));
            };
            permute(left, []);
            best.forEach((i, k) => { clear[i] = weak[k]; });
            const s2 = place(BASE_SET, entry ? { ...clear, 0: entrySpot } : clear);
            const s3 = place(BASE_SET, clear);
            const s4 = place(s3, { [star]: { ax: 25, az: 10 * m } });
            return {
                steps: [
                    { f: 0.48, off: s2, handler: 0, pass: entry },
                    { f: 0.58, off: s3, handler: star },
                    { f: 0.67, off: s4, handler: star },
                ],
                assistable: false,
            };
        }
    }
};

/** The side of the floor a star isolates on: his own (+1 = the +z side). */
const isoSide = (star: number) => (BASE_SET[star].az > 0 ? 1 : -1);

/** The farthest a shooter goes from the play's last step to his spot, ft. */
const MAX_CUT = 14;

/** Real-feet position of a spot in the world for the side attacking. */
const toWorld = (side: CourtSide, s: Spot): Vec2 => ({ x: dirOf(side) * s.ax, z: dirOf(side) * s.az });

interface BuildArgs {
    side: CourtSide;
    play: WatchPlay;
    start: number;
    duration: number;
    made: boolean;
    points: number;
    shotKind: 1 | 2 | 3;
    shooter: number;
    shooterId?: string;
    scorerName: string;
    /** A made finish at the rim is a dunk (dunkChance, rolled by the caller). */
    dunk: boolean;
}

const buildPossession = (args: BuildArgs): Possession & { assistable: boolean } => {
    const { side, play, start, duration, made, points, shotKind, shooter, scorerName } = args;
    const shooterKey = args.shooterId ?? scorerName;
    const freeThrow = shotKind === 1;
    const w = (s: Spot) => toWorld(side, s);
    const at = (frac: number) => start + duration * frac;

    // --- the steps: bring it up, set up, run the play, get to the spot ---
    const { steps, assistable } = playSteps(play, shooter, shotKind);
    let spot = shotSpotFor(play, shooter, shotKind);
    // From where the play left him. A shooter already spotted up behind the
    // arc shoots from there; one who'd have to cross the floor to his spot
    // gets as far as a hard cut takes him (and settles for that shot).
    const from = steps[steps.length - 1].off[shooter];
    const fromRim = Math.hypot(HOOP_AX - from.ax, from.az);
    const travel = Math.hypot(spot.ax - from.ax, spot.az - from.az);
    if (shotKind === 3 && (fromRim >= 23.9 || (Math.abs(from.az) >= 22.2 && from.ax >= 33))) spot = from;
    else if (shotKind !== 1 && travel > MAX_CUT) {
        spot = { ax: from.ax + ((spot.ax - from.ax) * MAX_CUT) / travel, az: from.az + ((spot.az - from.az) * MAX_CUT) / travel };
    }
    const rimDist = Math.hypot(HOOP_AX - spot.ax, spot.az);
    let finish: Finish = shotKind === 2 && rimDist < RIM_RANGE ? 'layup' : 'shot';
    if (finish === 'layup' && made && args.dunk) finish = 'dunk';

    steps.unshift(
        { f: 0, off: TRANSITION_SET, handler: 0 },
        // The half-court set. This leg is generous (a third of the trip)
        // because it also carries everyone back from the other end after a
        // change of possession -- squeeze it and the full-court run comes out
        // at a sprint no human runs.
        { f: 0.34, off: BASE_SET, handler: 0 },
    );
    const last = steps[steps.length - 1];
    const lastIsPassToShooter = last.handler !== shooter;
    let passer: number | null = null;
    if (lastIsPassToShooter) {
        // Whoever has it hits the shooter on his spot.
        last.pass = true;
        passer = last.handler;
    } else {
        for (let k = steps.length - 2; k >= 0; k--) {
            if (steps[k].pass && steps[k + 1].handler === shooter) { passer = steps[k].handler; break; }
        }
    }

    // Choose finish style deterministically from geometry and trip identity.
    let style: ShotStyle;
    if (finish === 'shot') {
        if (freeThrow) style = 'free_throw';
        else if (play === 'post_up' && shooter === 4 && shotKind === 2) {
            const hPost = detUnit(start, side, shooter, shooterKey, 'postStyle');
            style = rimDist < 11.7 || (rimDist < 12.4 && hPost < 0.65) ? 'hook' : 'turnaround';
        } else if ((play === 'iso' && shotKind === 3) || (!lastIsPassToShooter && spot.ax < from.ax - 1.2)) style = 'step_back';
        else if (lastIsPassToShooter) style = 'catch_shoot';
        else style = 'pull_up';
    } else if (finish === 'layup') {
        const hRev = detUnit(start, side, shooter, shooterKey, 'rev');
        if (spot.ax >= 38.0 && Math.abs(spot.az) >= 2.8 && (spot.ax >= 38.5 || hRev < 0.5)) {
            style = 'reverse';
        } else if (rimDist >= 6.3) {
            style = 'floater';
        } else {
            // Keep deterministic right/left layup split keyed to attack-frame sideAz.
            const sideAz = Math.abs(spot.az) >= 0.5 ? spot.az : from.az;
            style = sideAz <= 0 ? 'right' : 'left';
        }
    } else {
        const hDunk = detUnit(start, side, shooter, shooterKey, 'dunk');
        const isBig = shooter >= 3;
        const hangCut = isBig ? 0.28 : 0.15;
        const twoCut = isBig ? 0.65 : 0.45;
        style = hDunk < hangCut ? 'hang' : hDunk < twoCut ? 'two_hand' : 'one_hand';
    }

    steps.push({ f: 0.78, off: place(last.off, { [shooter]: spot }), handler: shooter, def: last.def });

    // --- the beats: the steps with their defense ---
    const beats: Beat[] = [];
    const hoopWorld: Vec2 = { x: dirOf(side) * HOOP_AX, z: 0 };
    const releaseBeatIdx = steps.length; // gather is steps.length - 1, release follows it
    let prevDef: Spot[] | null = null;
    steps.forEach((st, k) => {
        let def = st.def ?? guard(st.off, st.handler);
        if (st.screened && prevDef) {
            // Caught on the screen: a quarter of the way to where he wants to be.
            const pd = prevDef;
            def = def.map((d, i) => (st.screened!.includes(i)
                ? { ax: pd[i].ax + (d.ax - pd[i].ax) * 0.25, az: pd[i].az + (d.az - pd[i].az) * 0.25 }
                : d));
        }
        const isGather = k === steps.length - 1;
        if (isGather && !freeThrow) def = place(def, { [shooter]: closeout(spot, finish !== 'shot') });
        prevDef = def;
        const offW = st.off.map(w);
        const defW = def.map(w);
        const holder = offW[st.handler];
        const next = steps[k + 1];
        const passDist = st.pass && next ? Math.hypot(next.off[next.handler].ax - st.off[st.handler].ax, next.off[next.handler].az - st.off[st.handler].az) : 0;

        let passVariant: PassVariant | undefined;
        let arc = 0;
        if (st.pass && next) {
            const recvW = w(next.off[next.handler]);
            if (passDist > 22) {
                passVariant = 'overhead';
            } else if (play === 'post_up' && k === 2 && !freeThrow) {
                // Post entry feed: predominantly a bounce pass into the sealing big.
                passVariant = detUnit(start, side, shooter, shooterKey, 'postPass') < 0.80 ? 'bounce' : 'chest';
            } else if (play === 'pick_roll' && st.handler === 0 && next.handler === 4 && shotKind !== 3) {
                passVariant = 'bounce';
            } else if (passDist < 14 && defenderInPassLane(holder, recvW, defW)) {
                passVariant = 'bounce';
            } else {
                passVariant = 'chest';
            }
            arc = st.lob ? 3 : passVariant === 'overhead' ? 2.4 : 1.2;
        }

        // Low-post backdown beats: C on the block during post_up (-3, and -2 when staying inside).
        const isPost = !freeThrow && play === 'post_up' && !st.pass && !isGather
            && st.handler === 4 && (k === releaseBeatIdx - 3 || (k === releaseBeatIdx - 2 && shotKind !== 3));

        let dribbleVariant: DribbleVariant | undefined;
        let dribbleHand: DribbleHand | undefined;
        if (isPost) {
            // Outside hand (facing away from rim on the az <= 0 block, anatomical right is toward the sideline).
            dribbleHand = st.off[st.handler].az <= 0 ? 'right' : 'left';
        } else if (!st.pass && !isGather && !freeThrow) {
            const prevBeat = k > 0 ? beats[k - 1] : undefined;
            const chained = !!prevBeat && !prevBeat.pass && !prevBeat.isPost && prevBeat.handler === st.handler;
            // Facing the hoop in attack frame, az >= 0 is the attacker's anatomical right side.
            const fallbackHand: DribbleHand = st.off[st.handler].az >= 0 ? 'right' : 'left';
            let startHand: DribbleHand = chained
                ? (prevBeat.dribbleHand ?? 'right')
                : k === 0
                    ? 'right'
                    : oppHandFrom(holder, defW[st.handler], hoopWorld, fallbackHand);
            const wantsLeftLayup = k === releaseBeatIdx - 2 && st.handler === shooter && finish === 'layup' && style === 'left';
            if (!chained && wantsLeftLayup) startHand = 'left';

            const defDist = Math.hypot(defW[st.handler].x - holder.x, defW[st.handler].z - holder.z);
            const r = detUnit(start, side, shooter, shooterKey, `drib_${k}`);
            if (play === 'iso' && (k === releaseBeatIdx - 3 || k === releaseBeatIdx - 2) && st.handler === shooter) {
                if (k === releaseBeatIdx - 3) {
                    dribbleVariant = r < 0.30 ? 'hesi' : r < 0.58 ? 'between' : r < 0.80 ? 'cross' : 'protect';
                } else if (wantsLeftLayup && startHand === 'right') {
                    dribbleVariant = r < 0.5 ? 'cross' : 'between';
                } else {
                    const prevFancy = prevBeat?.dribbleVariant === 'cross' || prevBeat?.dribbleVariant === 'between' || prevBeat?.dribbleVariant === 'hesi';
                    if (prevFancy) {
                        dribbleVariant = r < 0.24 ? 'cross' : r < 0.44 ? 'between' : r < 0.58 ? 'hesi' : r < 0.80 ? 'protect' : 'normal';
                    } else {
                        dribbleVariant = r < 0.38 ? 'cross' : r < 0.72 ? 'between' : 'hesi';
                    }
                }
            } else if (play === 'pick_roll' && (st.screener !== undefined || (k > 0 && steps[k - 1].screener !== undefined))) {
                if (wantsLeftLayup && startHand === 'right') {
                    dribbleVariant = 'cross';
                } else if (r < 0.22) {
                    dribbleVariant = 'cross';
                } else if (r < 0.40) {
                    dribbleVariant = 'hesi';
                } else if (defDist < 3.6 && r < 0.70) {
                    dribbleVariant = 'protect';
                } else {
                    dribbleVariant = 'normal';
                }
            } else if (wantsLeftLayup && startHand === 'right') {
                dribbleVariant = 'cross';
            } else if (k > 0 && defDist < 3.5 && r < 0.40) {
                dribbleVariant = 'protect';
            } else {
                dribbleVariant = 'normal';
            }
            dribbleHand = dribbleVariant === 'cross' || dribbleVariant === 'between'
                ? flipHand(startHand)
                : startHand;
        }

        beats.push({
            t: at(st.f),
            off: offW,
            def: defW,
            ball: { x: holder.x, y: CARRY_Y, z: holder.z },
            handler: st.handler,
            arc,
            pass: st.pass,
            screener: st.screener,
            real: st.pass ? passReal(passDist) : isGather ? gatherReal(finish, freeThrow) : undefined,
            dribbleVariant,
            dribbleHand,
            passVariant,
            isPost: isPost || undefined,
        });
    });

    // --- the shot ---
    const gather = beats[beats.length - 1];
    const hoop: Vec3 = { x: dirOf(side) * HOOP_AX, y: RIM_Y, z: 0 };
    const shooterAt = gather.off[shooter];
    const flightDist = Math.hypot(hoop.x - shooterAt.x, hoop.z - shooterAt.z);
    beats.push({
        t: at(0.86),
        off: gather.off,
        def: gather.def,
        ball: { x: shooterAt.x, y: RELEASE[finish].y, z: shooterAt.z },
        handler: null,
        arc: RELEASE[finish].arc(flightDist),
        release: true,
        real: flightReal(finish, flightDist),
    });

    // A layup or a dunk carries the shooter in under the rim with the ball.
    let rimOff = gather.off;
    if (finish !== 'shot') {
        const dx = HOOP_AX - spot.ax;
        const dz = -spot.az;
        const len = Math.hypot(dx, dz) || 1;
        const under = Math.max(0, len - 2.2);
        const glide = w({ ax: spot.ax + (dx / len) * under, az: spot.az + (dz / len) * under });
        rimOff = gather.off.map((p, i) => (i === shooter ? glide : p));
    }
    // A miss hits the iron: the front of the rim (short) or the back (long).
    let rimBall: Vec3 = hoop;
    if (!made) {
        const dx = shooterAt.x - hoop.x;
        const dz = shooterAt.z - hoop.z;
        const len = Math.hypot(dx, dz) || 1;
        const front = Math.random() < 0.55 ? 0.62 : -0.62;
        rimBall = { x: hoop.x + (dx / len) * front, y: RIM_Y + 0.25, z: hoop.z + (dz / len) * front + (Math.random() - 0.5) * 0.5 };
    }
    const shotAt = at(0.95);

    if (made) {
        beats.push({ t: shotAt, off: rimOff, def: gather.def, ball: hoop, handler: null, arc: 0 });
        // The aftermath. Bodies stay where the shot left them -- getting back
        // down the floor is the next trip's opening beat (see stitch). The ball
        // through the net is worked out in courtStateAt (madeDrop); this is
        // where it ends up.
        const endBall = madeDrop(side, (duration * 0.05) / NET_RATE);
        beats.push({ t: start + duration, off: rimOff, def: gather.def, ball: endBall, handler: null, arc: 0 });
    } else {
        // The carom: off the rim and out, five to eleven feet, and a defender
        // goes up and takes it -- the big most often -- while the offense's
        // big crashes. Before, the ball just rolled to a spot and the next trip
        // started with nobody having touched it.
        const rebounder = freeThrow
            ? (Math.random() < 0.5 ? [0, 1, 2, 3, 4].filter((i) => i !== shooter)[0] : [0, 1, 2, 3, 4].filter((i) => i !== shooter)[1])
            : (() => { const r = Math.random(); return r < 0.5 ? 4 : r < 0.8 ? 3 : Math.floor(Math.random() * 3); })();
        const angle = (Math.random() - 0.5) * 2.2;
        const out = 4.5 + Math.random() * 6;
        const carom: Spot = { ax: HOOP_AX - Math.cos(angle) * out, az: Math.sin(angle) * out };
        const defW = gather.def.map((p) => p);
        const boxOut = (p: Vec2, frac: number): Vec2 => {
            const c = w(carom);
            return { x: p.x + (c.x - p.x) * frac, z: p.z + (c.z - p.z) * frac };
        };
        const defRim = defW.map((p, i) => (i === rebounder ? boxOut(p, 0.6) : p));
        const defEnd = defW.map((p, i) => (i === rebounder ? w(carom) : p));
        const crasher = shooter === 4 ? 3 : 4;
        const crashSpot = w({ ax: carom.ax + 2, az: carom.az + (carom.az >= 0 ? -2 : 2) });
        // He crashes most of the way; the defender has the position.
        const crash = (p: Vec2, frac: number): Vec2 => ({ x: p.x + (crashSpot.x - p.x) * frac, z: p.z + (crashSpot.z - p.z) * frac });
        const offRim = rimOff.map((p, i) => (i === crasher ? crash(p, 0.5) : p));
        const offEnd = rimOff.map((p, i) => (i === crasher ? crash(p, 0.75) : p));
        beats.push({ t: shotAt, off: offRim, def: defRim, ball: rimBall, handler: null, arc: 2.8, rebounder });
        const c = w(carom);
        beats.push({ t: start + duration, off: offEnd, def: defEnd, ball: { x: c.x, y: 8.6, z: c.z }, handler: null, arc: 0 });
    }

    return {
        side, play, start, end: start + duration, made, points,
        shooter, passer, scorerName, assistName: null, shotAt, beats, finish, style,
        shotKind,
        freeThrow: freeThrow || undefined,
        assistable: assistable && passer !== null && passer !== shooter,
    };
};

const GRAVITY = 32; // ft/s^2
const BALL_REST = 0.39;

/**
 * The ball after it drops through: caught by the net for an instant, then
 * free fall to the floor and a couple of bounces, drifting back out toward
 * the court. `real` is screen seconds since it reached the rim.
 */
const madeDrop = (side: CourtSide, real: number): Vec3 => {
    const d = dirOf(side);
    const x = d * (HOOP_AX - Math.min(2.4, real * 1.4));
    // The net holds it for its first ~0.15 s.
    const NET = 0.15;
    if (real < NET) return { x, y: RIM_Y - (real / NET) * 1.3, z: 0 };
    let y = RIM_Y - 1.3;
    let v = -7;
    let t = real - NET;
    for (let bounce = 0; bounce < 4; bounce++) {
        // Time to the floor from y at speed v (negative is down).
        const hit = (v + Math.sqrt(v * v + 2 * GRAVITY * (y - BALL_REST))) / GRAVITY;
        if (t < hit) return { x, y: y + v * t - 0.5 * GRAVITY * t * t, z: 0 };
        t -= hit;
        const impact = v - GRAVITY * hit;
        y = BALL_REST;
        v = -impact * 0.55;
    }
    return { x, y: BALL_REST, z: 0 };
};

/* ------------------------------------------------------------------ */
/* The analyst's report (docs/PLANO-STAFF.md, phase 2).                */
/* ------------------------------------------------------------------ */
// Before each period the analista reads the five the opponent has out there
// and names the set that hurts it most. Each set attacks one thing a defense
// can be bad at; the weakness is how far that number sits below the league's
// usual for the same spot (WEAK_BASELINE, the mean across every team's opening
// five, measured by check_staff). A right report followed adds analystBonus to
// the quarter; a wrong one (1 - analystAccuracy of the time) points at another
// set and adds nothing. Only the user's side ever has one, so it changes the
// game he watches and nothing the season simulates.
export interface ScoutingReport {
    play: WatchPlay;
    /** Hidden from the screen: whether the play is the real weakness. */
    correct: boolean;
    bonus: number;
    rating: number;
    /** The rating this read ran at after his trait (rating ± 1 when he has one). */
    effective: number;
    trait?: StaffTrait;
    reason: string;
}

const WEAK_BASELINE: Record<WatchPlay, number> = { pindown: 76.2, post_up: 79.2, pick_roll: 80.4, iso: 70.7 };

/** How exposed the five is to each set — higher is weaker. */
export const defenseWeakness = (five: FiveOnCourt, players: { [key: string]: Player }): { weak: Record<WatchPlay, number>; value: Record<WatchPlay, number> } => {
    const attr = (i: number) => {
        const p = players[five.players[i]?.playerId];
        return p ? getPlayerAttributes(p) : { perimeterD: 70, interiorD: 70 };
    };
    const a = [0, 1, 2, 3, 4].map(attr);
    const value: Record<WatchPlay, number> = {
        // The wings chasing shooters around the pin-down.
        pindown: (a[1].perimeterD + a[2].perimeterD) / 2,
        // The bigs on the block.
        post_up: (a[3].interiorD + a[4].interiorD) / 2,
        // The two men in the action: the guard over the screen, the big dropping.
        pick_roll: (a[0].perimeterD + a[4].interiorD) / 2,
        // The weakest perimeter defender, whom the star goes and finds.
        iso: Math.min(...a.map((x) => x.perimeterD)),
    };
    const weak = {} as Record<WatchPlay, number>;
    (Object.keys(value) as WatchPlay[]).forEach((k) => { weak[k] = WEAK_BASELINE[k] - value[k]; });
    return { weak, value };
};

/**
 * What calling `play` against this five is worth in a full quarter, before the
 * analyst: PLAY_MATCHUP_PTS per point its weakness to the play sits above its
 * own average weakness across the four, capped. The four average to zero
 * against any five, so a blind call gains nothing on average.
 */
export const playMatchup = (play: WatchPlay, oppFive: FiveOnCourt, players: { [key: string]: Player }): number => {
    const { weak } = defenseWeakness(oppFive, players);
    const plays = Object.keys(weak) as WatchPlay[];
    const mean = plays.reduce((s, k) => s + weak[k], 0) / plays.length;
    return Math.max(-PLAY_MATCHUP_CAP, Math.min(PLAY_MATCHUP_CAP, (weak[play] - mean) * PLAY_MATCHUP_PTS));
};

/**
 * How many points the other side has outscored `side` by over the last
 * TIMEOUT_RUN_WINDOW seconds of this plan, up to `seconds`: the run a timeout
 * stops (TIMEOUT_RUN). Never negative.
 */
export const runAgainst = (plan: QuarterPlan, seconds: number, side: CourtSide): number => {
    let diff = 0;
    for (const p of plan.possessions) {
        if (!p.made || p.shotAt > seconds || p.shotAt <= seconds - TIMEOUT_RUN_WINDOW) continue;
        diff += p.side === side ? -p.points : p.points;
    }
    return Math.max(0, diff);
};

const REASON: Record<WatchPlay, (v: number) => string> = {
    pindown: (v) => `os alas deles sofrem para perseguir arremessador (Def. perímetro ${Math.round(v)})`,
    post_up: (v) => `o garrafão deles é frágil de costas para a cesta (Def. interior ${Math.round(v)})`,
    pick_roll: (v) => `a dupla armador-pivô deles defende mal o bloqueio (${Math.round(v)} na média)`,
    iso: (v) => `há um elo fraco no quinteto deles para a sua estrela caçar (Def. perímetro ${Math.round(v)})`,
};

/** The report for the user's next period, or null when his team has no staff (a save from before it). */
export const scoutingReport = (userTeam: Team, oppFive: FiveOnCourt, players: { [key: string]: Player }): ScoutingReport | null => {
    if (!userTeam.staff) return null;
    const rating = ratingOf(userTeam, 'analyst');
    const { weak, value } = defenseWeakness(oppFive, players);
    const order = (Object.keys(weak) as WatchPlay[]).sort((x, y) => weak[y] - weak[x]);
    // His trait: a step better when the real weakness is on his side of the
    // floor, a step worse when it isn't. The bonus stays the rating's.
    const trait = traitOf(userTeam, 'analyst');
    const effective = rating + analystShift(trait, order[0]);
    const correct = Math.random() < analystAccuracy(effective);
    const play = correct ? order[0] : order[1 + Math.floor(Math.random() * (order.length - 1))];
    return { play, correct, bonus: analystBonus(rating), rating, effective, trait, reason: REASON[play](value[play]) };
};

/* ------------------------------------------------------------------ */
/* Planning a quarter (or the remainder of one, after a timeout).      */
/* ------------------------------------------------------------------ */
export interface PlanQuarterArgs {
    home: Team;
    away: Team;
    players: { [key: string]: Player };
    coaches: CoachMap;
    fiveHome: FiveOnCourt;
    fiveAway: FiveOnCourt;
    /** Which side the user coaches — only that side's play affects the score,
     * the CPU plays it straight. */
    userSide: CourtSide;
    play: WatchPlay;
    /** A timeout re-opened this span. Its bonus pays only with `runAgainst` at TIMEOUT_RUN or more. */
    timeout: boolean;
    /** The run the user's side was suffering when he called it (see runAgainst). Omitted: none. */
    runAgainst?: number;
    /** Game 7 only: the user's emphasis for this quarter (TACTIC_META). */
    tactic?: LiveTactic | null;
    /** The analyst's report for this period; pays only if `play` follows a right one. */
    report?: ScoutingReport | null;
    /** False in Minha Carreira: you are a player, not the coach, so the set
     * your side runs is only choreography -- no point delta from calling it. */
    coached?: boolean;
    quarter: number;
    /** Second of the quarter to start planning from — 0 for a fresh quarter,
     * or wherever the clock was when a timeout re-opened the remainder. */
    from: number;
    /** Everyone's energy at `from`. Omitted: both rosters fresh from the season. */
    energy?: Energy;
    /** Whether the coach rotates each side on his own. The user can switch his
     * off and run the bench by hand. Omitted: both on. */
    autoSubs?: { home: boolean; away: boolean };
    /** The user's own pecking order once he has edited his five (see
     * autoSubstitute). Applies to his side only. */
    userPriority?: string[];
    /** Skip the post-sort highlight staging pass (used by tests to verify result invariance). */
    skipHighlights?: boolean;
}

// The CPU opponent picks a set too, so its possessions don't all look the
// same. It has no scoreboard effect (see userSide above) — purely what the
// user watches the other team run.
const CPU_PLAYS: WatchPlay[] = ['pick_roll', 'pindown', 'post_up', 'iso'];
const cpuPlay = (): WatchPlay => CPU_PLAYS[Math.floor(Math.random() * CPU_PLAYS.length)];

export const planQuarter = (args: PlanQuarterArgs): QuarterPlan => {
    const { home, away, players, coaches, userSide, play, timeout, quarter, from } = args;
    const autoSubs = args.autoSubs ?? { home: true, away: true };

    const total = quarterSeconds(quarter);
    const span = Math.max(0, total - from) / total;
    const meta = WATCH_PLAY_META[play];

    // Lay possessions end to end across the span, alternating sides. The tail
    // is absorbed by the last possession rather than left as a stub: a
    // four-second trip has to fit a full-court sprint plus a whole set into
    // its beats, and the players end up moving at impossible speeds.
    const slots: { side: CourtSide; start: number; duration: number }[] = [];
    let t = from;
    let side: CourtSide = Math.random() < 0.5 ? 'home' : 'away';
    while (total - t >= POSSESSION_MIN) {
        const duration = POSSESSION_MIN + Math.random() * (POSSESSION_MAX - POSSESSION_MIN);
        slots.push({ side, start: t, duration });
        t += duration;
        side = side === 'home' ? 'away' : 'home';
    }
    if (slots.length === 0) {
        // A timeout called with only a few seconds left still needs one trip.
        if (total - from > 1) slots.push({ side, start: from, duration: total - from });
    } else {
        slots[slots.length - 1].duration = total - slots[slots.length - 1].start;
    }

    // Walk the span once to settle who is on the floor for every trip. It
    // depends only on the clock, never on the score, so it can be decided
    // before a single point is.
    let energy: Energy = args.energy ?? initialEnergy([home, away], players);
    let fh = args.fiveHome;
    let fa = args.fiveAway;
    const lineups: { fiveHome: FiveOnCourt; fiveAway: FiveOnCourt; energy: Energy }[] = [];
    for (const slot of slots) {
        if (autoSubs.home) fh = autoSubstitute(fh, home, players, energy, userSide === 'home' ? args.userPriority : undefined);
        if (autoSubs.away) fa = autoSubstitute(fa, away, players, energy, userSide === 'away' ? args.userPriority : undefined);
        lineups.push({ fiveHome: fh, fiveAway: fa, energy });
        const onCourt = new Set([...fh.players, ...fa.players].map((p) => p.playerId));
        energy = drainAndRest(energy, slot.duration, onCourt, players);
    }

    // Who was out there, against who the season engine assumes plays these
    // minutes. Both ends: a better five scores more AND gives up less.
    const lineupEdge = (team: Team, which: 'fiveHome' | 'fiveAway'): number => {
        if (slots.length === 0) return 0;
        let sum = 0;
        let secs = 0;
        slots.forEach((slot, k) => {
            const five = lineups[k][which];
            const avg = five.players.reduce((acc, p) => acc + effectiveOvr(players[p.playerId], lineups[k].energy[p.playerId] ?? 100), 0) / 5;
            sum += avg * slot.duration;
            secs += slot.duration;
        });
        return sum / secs - rotationOvr(team, players);
    };

    // The whole-game expectation split by period, nudged by what the user
    // called, floored so no quarter collapses.
    const { expectedPointsA, expectedPointsB } = computeExpectedPoints(home, away, players, coaches, true);
    const periodShare = quarter <= REGULATION_QUARTERS
        ? 1 / REGULATION_QUARTERS
        : OVERTIME_SECONDS / (REGULATION_SECONDS * REGULATION_QUARTERS);

    const coached = args.coached ?? true;
    let selfDelta = coached ? meta.selfDelta : 0;
    let oppDelta = coached ? meta.oppDelta : 0;
    let tacticVariance = 0;
    // The set against the five it runs into (WATCH_PLAY_META's header): zero
    // on average over the four, the weakness pays, their strength costs.
    if (coached) selfDelta += playMatchup(play, userSide === 'home' ? args.fiveAway : args.fiveHome, players)
        * (quarterSeconds(quarter) / REGULATION_SECONDS);
    // Only a timeout that stops a run gets the bump (TIMEOUT_RUN).
    if (timeout && (args.runAgainst ?? 0) >= TIMEOUT_RUN) selfDelta += TIMEOUT_BONUS;
    // Scaled by the span like everything else here: a report followed after a
    // late timeout pays for the minutes left, not the whole quarter.
    if (args.report?.correct && args.report.play === play) selfDelta += args.report.bonus;
    if (args.tactic) {
        const t = TACTIC_META[args.tactic];
        selfDelta += t.selfDelta;
        oppDelta += t.oppDelta;
        tacticVariance = t.variance;
    }

    const edge = (lineupEdge(home, 'fiveHome') - lineupEdge(away, 'fiveAway')) * MATCHUP_STRENGTH * periodShare;
    const deltaHome = (userSide === 'home' ? selfDelta : oppDelta) + edge;
    const deltaAway = (userSide === 'home' ? oppDelta : selfDelta) - edge;
    const variance = Math.max(4, LIVE_QUARTER_VARIANCE + (coached ? meta.variance : 0) + tacticVariance);
    const swing = () => Math.random() * variance - variance / 2;

    // simulateGame clamps every other game on the calendar to at least
    // MIN_GAME_SCORE points a side. A watched game is the same game, so it gets the same
    // guarantee, spread over the four regulation periods — otherwise the one
    // game the user actually sits through is the only one that can end 73-91.
    // An overtime period keeps the narrower Game 7 floor, scaled to length.
    const floorPerPeriod = quarter <= REGULATION_QUARTERS
        ? Math.max(QUARTER_FLOOR, MIN_GAME_SCORE / REGULATION_QUARTERS)
        : QUARTER_FLOOR * (OVERTIME_SECONDS / REGULATION_SECONDS);
    const floor = Math.round(floorPerPeriod * span);
    const pointsHome = Math.max(floor, Math.round((expectedPointsA * periodShare + deltaHome + swing()) * span));
    const pointsAway = Math.max(floor, Math.round((expectedPointsB * periodShare + deltaAway + swing()) * span));

    // Split each side's points into real baskets attributed to whoever was on
    // the floor for its trips, then drop each basket onto a trip its scorer
    // actually played. Everything left over is a miss — which is what makes it
    // read as a basketball game and not a highlight reel.
    const possessions: Possession[] = [];
    for (const s of (['home', 'away'] as CourtSide[])) {
        const team = s === 'home' ? home : away;
        const which = s === 'home' ? 'fiveHome' : 'fiveAway';
        const sidePlay = s === userSide ? play : cpuPlay();
        const points = s === 'home' ? pointsHome : pointsAway;
        const mine = slots.map((slot, k) => ({ slot, k })).filter(({ slot }) => slot.side === s);
        if (mine.length === 0) continue;

        const baskets: GameEvent[] = generateScoringPlays(
            team, players, points, s === 'home' ? 'A' : 'B',
            scoringPool(team, players, mine.map(({ k }) => lineups[k][which]), mine.map(({ slot }) => slot.duration), sidePlay),
        );

        // A blowout quarter can produce more baskets than possessions; the
        // extras pile onto a trip that is already scoring rather than being
        // dropped, so the points that go up on the board are always exactly
        // the points that were attributed.
        interface Scored { points: number; shotKind: 1 | 2 | 3; playerId: string; playerName: string }
        const scoring = new Map<number, Scored>();
        baskets.forEach((b) => {
            const played = mine.map((_, i) => i).filter((i) => lineups[mine[i].k][which].players.some((p) => p.playerId === b.playerId));
            const pool = played.length ? played : mine.map((_, i) => i);
            const free = pool.filter((i) => !scoring.has(i));
            const idx = (free.length ? free : pool)[Math.floor(Math.random() * (free.length ? free.length : pool.length))];
            const existing = scoring.get(idx);
            if (existing) existing.points += b.points;
            else scoring.set(idx, { points: b.points, shotKind: b.points, playerId: b.playerId, playerName: b.playerName });
        });

        mine.forEach(({ slot, k }, i) => {
            const five = lineups[k][which];
            const basket = scoring.get(i);
            const made = !!basket;
            const found = basket ? five.players.findIndex((p) => p.playerId === basket.playerId) : -1;
            const shooter = found >= 0 ? found : Math.floor(Math.random() * 5);
            // A missed shot picks its spot the same way a made one does, so
            // the bigs aren't the only players who never brick from the arc.
            const shotKind: 1 | 2 | 3 = basket
                ? basket.shotKind
                : (Math.random() < threeRate(players[five.players[shooter]?.playerId]) ? 3 : 2);
            // Who passes to whom is the play's own (playSteps): the guard
            // hitting the roll man, the curl off the pin-down, the kick-out
            // from the post. A pass into the shooter is an assist most of the
            // time; an iso is his alone, and a free throw is never assisted.
            const { assistable, ...poss } = buildPossession({
                side: s, play: sidePlay, start: slot.start, duration: slot.duration, made,
                points: basket ? basket.points : 0, shotKind, shooter,
                shooterId: five.players[shooter]?.playerId,
                scorerName: basket?.playerName ?? five.players[shooter]?.name ?? '',
                // A make at the rim is a dunk as often as the shooter's legs allow.
                dunk: made && Math.random() < dunkChance(players[five.players[shooter]?.playerId]),
            });
            if (made && assistable && poss.passer !== null && Math.random() < 0.62) {
                poss.assistName = five.players[poss.passer]?.name ?? null;
            }
            poss.fiveHome = lineups[k].fiveHome;
            poss.fiveAway = lineups[k].fiveAway;
            poss.energy = lineups[k].energy;
            possessions.push(poss);
        });
    }

    possessions.sort((a, b) => a.start - b.start);
    if (!args.skipHighlights) stageHighlights(possessions);
    stitch(possessions);
    return {
        quarter, from, pointsHome, pointsAway, possessions,
        endFiveHome: fh, endFiveAway: fa, endEnergy: energy,
    };
};

/**
 * The rotation as it stood at `seconds` into a plan -- what a timeout reopens
 * the quarter from. Read off the trip in progress (its fives and the energy
 * they started it with).
 */
export const rotationAt = (
    plan: QuarterPlan, seconds: number,
): { fiveHome: FiveOnCourt; fiveAway: FiveOnCourt; energy: Energy } | null => {
    const poss = possessionAt(plan, seconds);
    if (!poss || !poss.fiveHome || !poss.fiveAway || !poss.energy) return null;
    return { fiveHome: poss.fiveHome, fiveAway: poss.fiveAway, energy: poss.energy };
};

// Each possession is authored independently, in its own attacking frame, so
// its opening beat starts from a canned transition set. Played back as-is that
// means all ten players snap to new spots at every change of possession —
// forty-odd teleports a quarter. So the opening beat of each possession is
// rewritten to be exactly where the previous one left everybody, and the
// interpolation carries them from there into the new set.
//
// When possession changes hands the two arrays swap: the team that was
// defending is now the offense. Index order survives the swap (a five's player
// i is always at off[i] when attacking and def[i] when guarding), so PG stays
// PG through the handoff.
export const stitch = (possessions: Possession[]) => {
    for (let i = 1; i < possessions.length; i++) {
        const prev = possessions[i - 1];
        const cur = possessions[i];
        const last = prev.beats[prev.beats.length - 1];
        const first = cur.beats[0];
        if (prev.side === cur.side) {
            first.off = last.off;
            first.def = last.def;
        } else {
            first.off = last.def;
            first.def = last.off;
        }
        // The ball travels from wherever the last trip ended — out of the net,
        // or off the rim — into the new handler's hands over the first beat,
        // which is what an outlet actually looks like.
        first.ball = last.ball;
    }
};

/* ------------------------------------------------------------------ */
/* Stage 3 highlights: fast breaks, alley-oops, and blocked shots.     */
/* Pure deterministic pass after possessions.sort and before stitch:   */
/* zero Math.random calls, never alters score/result/shotAt/rebounder. */
/* ------------------------------------------------------------------ */
const toAttack = (side: CourtSide, v: Vec2): Spot => ({ ax: dirOf(side) * v.x, az: dirOf(side) * v.z });
const clampNum = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

const cloneBeats = (beats: Beat[]): Beat[] => beats.map((bt) => ({
    ...bt,
    off: bt.off.map((v) => ({ x: v.x, z: v.z })),
    def: bt.def.map((v) => ({ x: v.x, z: v.z })),
    ball: { x: bt.ball.x, y: bt.ball.y, z: bt.ball.z },
}));

const ensureOrig = (p: Possession) => {
    if (!p.orig) {
        p.orig = { beats: cloneBeats(p.beats), passer: p.passer, style: p.style };
    }
};

const shooterKeyOf = (p: Possession): string => {
    const five = p.side === 'home' ? p.fiveHome : p.fiveAway;
    return five?.players[p.shooter]?.playerId ?? p.scorerName;
};

const assistIdxOf = (p: Possession): number => {
    if (!p.assistName) return -1;
    const five = p.side === 'home' ? p.fiveHome : p.fiveAway;
    if (five) {
        const idx = five.players.findIndex((pl, k) => k !== p.shooter && pl.name === p.assistName);
        if (idx >= 0) return idx;
    }
    return p.passer !== null && p.passer !== p.shooter ? p.passer : -1;
};

/** Rewrites the pre-gather beats of `cur` into a full-court fast break off `prev`'s rebound. */
const stageFastBreak = (prev: Possession, cur: Possession) => {
    const prevRebBeat = prev.beats.find((bt) => bt.rebounder !== undefined);
    if (prevRebBeat?.rebounder === undefined) return;
    const reb = prevRebBeat.rebounder;
    const ri = cur.beats.findIndex((bt) => bt.release);
    if (ri < 1) return;

    ensureOrig(cur);

    const side = cur.side;
    const w = (s: Spot) => toWorld(side, s);
    const dur = cur.end - cur.start;
    const at = (frac: number) => cur.start + dur * frac;
    const lastPrev = prev.beats[prev.beats.length - 1];
    // Ownership flipped: prev's defense is now cur's offense and vice versa.
    const startOff = lastPrev.def.map((v) => toAttack(side, v));
    const startDef = lastPrev.off.map((v) => toAttack(side, v));

    const origGather = cur.beats[ri - 1];
    const origRelease = cur.beats[ri];
    const origShotAt = cur.beats[ri + 1];
    const origEnd = cur.beats[cur.beats.length - 1];
    const origSpot = toAttack(side, origGather.off[cur.shooter]);
    const origChaserSpot = toAttack(side, origGather.def[cur.shooter]);
    const finish: Finish = cur.finish ?? 'layup';

    const assistIdx = assistIdxOf(cur);
    const hasAssist = assistIdx >= 0;
    const shooter = cur.shooter;

    // Who pushes the ball through the middle and whether an outlet pass is thrown.
    const pusher = hasAssist
        ? assistIdx
        : reb === shooter
            ? shooter
            : reb === 0
                ? 0
                : shooter;
    const needsOutlet = reb !== pusher;
    const pgEarlyPass = !hasAssist && reb === 0 && shooter !== 0;

    // Assign offensive lanes: wings at ~18 ft from the axis, rebounder/big trails behind.
    const offTarget: Spot[] = startOff.map(() => ({ ax: 18, az: 0 }));
    offTarget[shooter] = origSpot;
    const laneSign = (i: number) => (startOff[i].az <= 0 ? -1 : 1);
    const shooterLane = Math.abs(origSpot.az) >= 0.8 ? (origSpot.az <= 0 ? -1 : 1) : laneSign(shooter);
    if (pusher !== shooter) {
        // Assister or early-passing PG finishes at the top/slot opposite the shooter's side.
        offTarget[pusher] = { ax: 24, az: -shooterLane * 4.5 };
    }
    const trailer = reb !== shooter && reb !== pusher
        ? reb
        : [4, 3, 2, 1, 0].find((i) => i !== shooter && i !== pusher) ?? 4;
    offTarget[trailer] = { ax: 17, az: shooterLane * 2.5 };

    const wings = [0, 1, 2, 3, 4].filter((i) => i !== shooter && i !== pusher && i !== trailer);
    wings.sort((a, b) => startOff[a].az - startOff[b].az);
    const laneAzs = wings.length === 1
        ? [-shooterLane * 18]
        : [-18.5, 18.5];
    wings.forEach((idx, k) => {
        offTarget[idx] = { ax: 30, az: laneAzs[k] ?? (k === 0 ? -18.5 : 18.5) };
    });

    // Assign defensive transition roles: two back in time (ball-stopper + rim protector),
    // shooter's man chasing from behind, two trailing late.
    const chaser = shooter;
    const curReb = !cur.made ? origShotAt.rebounder : undefined;
    const otherDefs = [0, 1, 2, 3, 4].filter((i) => i !== chaser);
    otherDefs.sort((a, b) => startDef[b].ax - startDef[a].ax);
    // Keep a missed fast break's rebounder among the two defenders who got back to the paint.
    let protector = otherDefs[0];
    let stopper = otherDefs[1];
    if (curReb !== undefined && curReb !== chaser && curReb !== protector && curReb !== stopper) {
        protector = curReb;
        const rest = otherDefs.filter((i) => i !== protector);
        stopper = rest[0];
    }
    const lates = otherDefs.filter((i) => i !== protector && i !== stopper);

    const defTarget: Spot[] = startDef.map(() => ({ ax: 10, az: 0 }));
    defTarget[chaser] = origChaserSpot;
    defTarget[protector] = { ax: 35.5, az: -shooterLane * 3.2 };
    defTarget[stopper] = { ax: 26.5, az: shooterLane * 2.0 };
    if (lates[0] !== undefined) defTarget[lates[0]] = { ax: 12, az: -11 };
    if (lates[1] !== undefined) defTarget[lates[1]] = { ax: 8, az: 11 };

    // Helper: interpolate each player smoothly from start to target along lane curves.
    const offAt = (p: number, pushAx: number): Spot[] => startOff.map((st, i) => {
        const tgt = offTarget[i];
        if (i === trailer) {
            // Rebounder/big starts slightly slower, then trails up the middle.
            const q = p * p * 0.45 + p * 0.55;
            return { ax: lerp(st.ax, tgt.ax, q), az: lerp(st.az, tgt.az, q) };
        }
        if (i === pusher && pusher !== shooter) {
            return { ax: Math.max(st.ax, lerp(st.ax, pushAx, p > 0.01 ? 1 : 0)), az: lerp(st.az, tgt.az, Math.min(1, p * 1.2)) };
        }
        if (i === shooter && pusher !== shooter) {
            // Runs wide in his lane (~17 ft from axis) through midcourt, then cuts to the rim.
            const ax = lerp(st.ax, tgt.ax, p);
            const laneCurve = Math.sin(Math.PI * Math.min(1, p * 1.05));
            const az = lerp(st.az, tgt.az, p) + (shooterLane * 16.5 - lerp(st.az, tgt.az, p)) * laneCurve * 0.72;
            return { ax, az: clampNum(az, -22, 22) };
        }
        if (wings.includes(i)) {
            const ax = lerp(st.ax, tgt.ax, p);
            const az = lerp(st.az, tgt.az, Math.min(1, p * 1.45));
            return { ax, az: clampNum(az, -22.5, 22.5) };
        }
        // Pusher === shooter: pushes straight down the middle toward the rim.
        const ax = lerp(st.ax, tgt.ax, p);
        const midPull = Math.sin(Math.PI * p) * 0.45;
        const az = lerp(st.az, tgt.az, p) * (1 - midPull);
        return { ax, az };
    });

    const defAt = (p: number, offS: Spot[]): Spot[] => startDef.map((st, i) => {
        const tgt = defTarget[i];
        if (i === chaser) {
            // Pursue behind-beside the shooter at >= 2.8 ft so separation never spikes during the sprint.
            const q = Math.pow(p, 1.15);
            let ax = lerp(st.ax, tgt.ax, q);
            let az = lerp(st.az, tgt.az, q);
            const sh = offS[shooter];
            const dx = ax - sh.ax;
            const dz = az - sh.az;
            const d = Math.hypot(dx, dz);
            const minChaseGap = 2.85;
            if (d < minChaseGap) {
                // Trail slightly behind and toward center lane relative to shooter.
                const sideZ = sh.az >= 0 ? -1 : 1;
                ax = sh.ax - 2.35;
                az = clampNum(sh.az + sideZ * 1.75, -22, 22);
            }
            return { ax, az };
        }
        if (i === protector || i === stopper) {
            // Ease out of the rebound slowly on beat 1 (p <= 0.1), then accelerate back into the paint.
            const q = p <= 0.10 ? p * 1.05 : Math.min(1, Math.pow(p, 0.85));
            return { ax: lerp(st.ax, tgt.ax, q), az: lerp(st.az, tgt.az, q) };
        }
        const q = p <= 0.10 ? p * 0.9 : Math.pow(p, 1.18);
        return { ax: lerp(st.ax, tgt.ax, q), az: lerp(st.az, tgt.az, q) };
    });

    // Keep all 10 bodies >= minGap apart on intermediate fast-break beats so Court3D's
    // separation never has to shove sprinting players sideways above 37 ft/s.
    const spreadFastBreak = (offS: Spot[], defS: Spot[], minGap: number) => {
        const all = [...offS, ...defS];
        const anchor = (k: number) => k === shooter || k === pusher;
        for (let pass = 0; pass < 3; pass++) {
            for (let i = 0; i < 10; i++) {
                for (let k = i + 1; k < 10; k++) {
                    const dx = all[i].ax - all[k].ax;
                    const dz = all[i].az - all[k].az;
                    const d = Math.hypot(dx, dz);
                    if (d >= minGap) continue;
                    const ux = d > 1e-3 ? dx / d : ((i + k) % 2 ? 1 : -1);
                    const uz = d > 1e-3 ? dz / d : 0;
                    const push = minGap - d;
                    const aI = anchor(i);
                    const aK = anchor(k);
                    const sI = aI && !aK ? 0 : aK && !aI ? 1 : 0.5;
                    const sK = 1 - sI;
                    all[i].ax = clampNum(all[i].ax + ux * push * sI, -44, 44);
                    all[i].az = clampNum(all[i].az + uz * push * sI, -23, 23);
                    all[k].ax = clampNum(all[k].ax - ux * push * sK, -44, 44);
                    all[k].az = clampNum(all[k].az - uz * push * sK, -23, 23);
                }
            }
        }
    };

    const makeFrame = (p: number, pushAx: number, minGap = 2.75): { offS: Spot[]; defS: Spot[] } => {
        const offS = offAt(p, pushAx);
        const defS = defAt(p, offS);
        spreadFastBreak(offS, defS, minGap);
        return { offS, defS };
    };

    const pushHand: DribbleHand = finish === 'layup' && cur.style === 'left' ? 'left' : 'right';
    const newBeats: Beat[] = [];
    const pushBeat = (
        frac: number,
        offS: Spot[],
        defS: Spot[],
        handler: number,
        opts: Partial<Beat> = {},
    ) => {
        const offW = offS.map(w);
        const defW = defS.map(w);
        const hPos = offW[handler];
        newBeats.push({
            t: at(frac),
            off: offW,
            def: defW,
            ball: opts.ball ?? { x: hPos.x, y: CARRY_Y, z: hPos.z },
            handler,
            arc: opts.arc ?? 0,
            pass: opts.pass,
            passVariant: opts.passVariant,
            dribbleVariant: opts.dribbleVariant,
            dribbleHand: opts.dribbleHand,
            real: opts.real,
        });
    };

    // Beat 0: rebounder lands and secures the ball (exact match to prev's end ball & bodies).
    pushBeat(0, startOff, startDef, reb, {
        ball: { ...lastPrev.ball },
        real: 0.34,
    });

    if (hasAssist) {
        // Assisted fast break: optional outlet to assistIdx -> push up middle -> final pass to shooter.
        cur.passer = assistIdx;
        if (needsOutlet) {
            const { offS: o1, defS: d1 } = makeFrame(0.06, Math.min(-14, startOff[pusher].ax + 5), 2.65);
            const { offS: o2, defS: d2 } = makeFrame(0.28, clampNum(startOff[pusher].ax + 20, -16, -4));
            const outletDist = Math.hypot(o2[pusher].ax - o1[reb].ax, o2[pusher].az - o1[reb].az);
            const rebW1 = w(o1[reb]);
            pushBeat(0.06, o1, d1, reb, {
                ball: { x: rebW1.x, y: 6.3, z: rebW1.z },
                pass: true,
                passVariant: 'overhead',
                arc: 2.2,
                real: passReal(outletDist),
            });
            pushBeat(0.18, o2, d2, pusher, { dribbleVariant: 'push', dribbleHand: 'right' });
            const { offS: o3, defS: d3 } = makeFrame(0.58, 12);
            pushBeat(0.44, o3, d3, pusher, { dribbleVariant: 'push', dribbleHand: 'right' });
            const { offS: o4, defS: d4 } = makeFrame(0.80, 23);
            const finalDist = Math.hypot(origSpot.ax - o4[pusher].ax, origSpot.az - o4[pusher].az);
            const finPassVar: PassVariant = defenderInPassLane(w(o4[pusher]), w(origSpot), d4.map(w)) ? 'bounce' : 'chest';
            pushBeat(0.64, o4, d4, pusher, {
                pass: true,
                passVariant: finPassVar,
                arc: 1.1,
                real: passReal(finalDist),
            });
        } else {
            // Rebounder IS the assister: pushes up the middle himself, then feeds the shooter.
            const { offS: o1, defS: d1 } = makeFrame(0.06, Math.max(startOff[reb].ax + 4, -30), 2.65);
            pushBeat(0.06, o1, d1, reb, { dribbleVariant: 'push', dribbleHand: 'right' });
            const { offS: o2, defS: d2 } = makeFrame(0.42, 0);
            pushBeat(0.34, o2, d2, reb, { dribbleVariant: 'push', dribbleHand: 'right' });
            const { offS: o3, defS: d3 } = makeFrame(0.76, 22);
            const finalDist = Math.hypot(origSpot.ax - o3[reb].ax, origSpot.az - o3[reb].az);
            const finPassVar: PassVariant = defenderInPassLane(w(o3[reb]), w(origSpot), d3.map(w)) ? 'bounce' : 'chest';
            pushBeat(0.62, o3, d3, reb, {
                pass: true,
                passVariant: finPassVar,
                arc: 1.1,
                real: passReal(finalDist),
            });
        }
    } else if (pgEarlyPass) {
        // PG grabs the board, pushes past backcourt, feeds shooter early so shooter drives alone.
        cur.passer = reb;
        const { offS: o1, defS: d1 } = makeFrame(0.06, Math.max(startOff[reb].ax + 4, -30), 2.65);
        pushBeat(0.06, o1, d1, reb, { dribbleVariant: 'push', dribbleHand: 'right' });
        const { offS: o2, defS: d2 } = makeFrame(0.38, -4);
        const { offS: o3, defS: d3 } = makeFrame(0.56, 10);
        const midDist = Math.hypot(o3[shooter].ax - o2[reb].ax, o3[shooter].az - o2[reb].az);
        pushBeat(0.30, o2, d2, reb, {
            pass: true,
            passVariant: 'chest',
            arc: 1.1,
            real: passReal(midDist),
        });
        pushBeat(0.44, o3, d3, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
    } else if (needsOutlet) {
        // Big grabs the board, fires overhead outlet to shooter, who pushes all the way alone.
        cur.passer = reb;
        const { offS: o1, defS: d1 } = makeFrame(0.06, Math.min(-14, startOff[shooter].ax + 5), 2.65);
        const { offS: o2, defS: d2 } = makeFrame(0.28, clampNum(startOff[shooter].ax + 20, -16, -4));
        const outletDist = Math.hypot(o2[shooter].ax - o1[reb].ax, o2[shooter].az - o1[reb].az);
        const rebW1 = w(o1[reb]);
        pushBeat(0.06, o1, d1, reb, {
            ball: { x: rebW1.x, y: 6.3, z: rebW1.z },
            pass: true,
            passVariant: 'overhead',
            arc: 2.2,
            real: passReal(outletDist),
        });
        pushBeat(0.18, o2, d2, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
        const { offS: o3, defS: d3 } = makeFrame(0.62, 14);
        pushBeat(0.48, o3, d3, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
    } else {
        // Rebounder IS the shooter: coast-to-coast push dribble.
        cur.passer = null;
        const { offS: o1, defS: d1 } = makeFrame(0.06, Math.max(startOff[shooter].ax + 4, -30), 2.65);
        pushBeat(0.06, o1, d1, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
        const { offS: o2, defS: d2 } = makeFrame(0.38, -6);
        pushBeat(0.28, o2, d2, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
        const { offS: o3, defS: d3 } = makeFrame(0.68, 16);
        pushBeat(0.54, o3, d3, shooter, { dribbleVariant: 'push', dribbleHand: pushHand });
    }

    // Spread non-shooter/non-chaser gather targets too so no pair crowds into separation on arrival.
    const gatherOffS = offTarget.map((s) => ({ ...s }));
    const gatherDefS = defTarget.map((s) => ({ ...s }));
    const gatherAll = [...gatherOffS, ...gatherDefS];
    for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < 10; i++) {
            for (let k = i + 1; k < 10; k++) {
                const aFixed = i === shooter || i === 5 + chaser;
                const bFixed = k === shooter || k === 5 + chaser;
                if (aFixed && bFixed) continue;
                const dx = gatherAll[i].ax - gatherAll[k].ax;
                const dz = gatherAll[i].az - gatherAll[k].az;
                const d = Math.hypot(dx, dz);
                if (d >= 2.75) continue;
                const ux = d > 1e-3 ? dx / d : ((i + k) % 2 ? 1 : -1);
                const uz = d > 1e-3 ? dz / d : 0;
                const push = 2.75 - d;
                const sI = aFixed ? 0 : bFixed ? 1 : 0.5;
                const sK = 1 - sI;
                gatherAll[i].ax = clampNum(gatherAll[i].ax + ux * push * sI, -44, 44);
                gatherAll[i].az = clampNum(gatherAll[i].az + uz * push * sI, -23, 23);
                gatherAll[k].ax = clampNum(gatherAll[k].ax - ux * push * sK, -44, 44);
                gatherAll[k].az = clampNum(gatherAll[k].az - uz * push * sK, -23, 23);
            }
        }
    }

    // Gather, release, shotAt and aftermath: preserve shooter, chaser, shotAt and rebounder,
    // adjusting only the other bodies to their fast-break arrival spots with zero jumps.
    const gatherOffW = gatherOffS.map(w);
    const gatherDefW = gatherDefS.map(w);
    gatherOffW[shooter] = { ...origGather.off[shooter] };
    gatherDefW[chaser] = { ...origGather.def[chaser] };

    const gatherBeat: Beat = {
        ...origGather,
        off: gatherOffW,
        def: gatherDefW,
        ball: { x: gatherOffW[shooter].x, y: CARRY_Y, z: gatherOffW[shooter].z },
        handler: shooter,
    };
    const releaseBeat: Beat = {
        ...origRelease,
        off: gatherOffW.map((v) => ({ ...v })),
        def: gatherDefW.map((v) => ({ ...v })),
        ball: { ...origRelease.ball },
    };

    // ShotAt and End beats.
    const rimOffW = gatherOffW.map((v, i) => (i === shooter ? { ...origShotAt.off[shooter] } : { ...v }));
    const endOffW = rimOffW.map((v) => ({ ...v }));
    let rimDefW = gatherDefW.map((v) => ({ ...v }));
    let endDefW = gatherDefW.map((v) => ({ ...v }));

    if (!cur.made && curReb !== undefined) {
        const caromW = origEnd.def[curReb];
        rimDefW = gatherDefW.map((p, i) => (i === curReb
            ? { x: p.x + (caromW.x - p.x) * 0.6, z: p.z + (caromW.z - p.z) * 0.6 }
            : { ...p }));
        endDefW = gatherDefW.map((p, i) => (i === curReb ? { ...caromW } : { ...p }));
        // Trailer steps slightly toward the rim as the shot goes up (short, smooth crash).
        const crashIdx = trailer;
        if (crashIdx !== shooter) {
            const p0 = gatherOffW[crashIdx];
            const dx = origShotAt.ball.x - p0.x;
            const dz = origShotAt.ball.z - p0.z;
            const dl = Math.hypot(dx, dz) || 1;
            const step = Math.min(5.5, dl * 0.35);
            rimOffW[crashIdx] = { x: p0.x + (dx / dl) * step * 0.6, z: p0.z + (dz / dl) * step * 0.6 };
            endOffW[crashIdx] = { x: p0.x + (dx / dl) * step, z: p0.z + (dz / dl) * step };
        }
    }

    const shotAtBeat: Beat = {
        ...origShotAt,
        off: rimOffW,
        def: rimDefW,
        ball: { ...origShotAt.ball },
    };
    const endBeat: Beat = {
        ...origEnd,
        off: endOffW,
        def: endDefW,
        ball: { ...origEnd.ball },
    };

    newBeats.push(gatherBeat, releaseBeat, shotAtBeat, endBeat);
    cur.beats = newBeats;
    cur.fastBreak = true;
};

/** Upgrades an eligible assisted dunk with a direct final pass into a mid-air alley-oop lob. */
const stageAlleyOop = (cur: Possession) => {
    const ri = cur.beats.findIndex((bt) => bt.release);
    if (ri < 2) return;
    const lobBeat = cur.beats[ri - 2];
    const gatherBeat = cur.beats[ri - 1];
    const releaseBeat = cur.beats[ri];
    const shotAtBeat = cur.beats[ri + 1];
    if (!lobBeat.pass || lobBeat.handler === null || lobBeat.handler === cur.shooter) return;
    if (gatherBeat.handler !== cur.shooter) return;

    const assistIdx = assistIdxOf(cur);
    if (assistIdx < 0 || lobBeat.handler !== assistIdx) return;

    ensureOrig(cur);

    const side = cur.side;
    const hoopX = dirOf(side) * HOOP_AX;
    const shooter = cur.shooter;
    const shooterKey = shooterKeyOf(cur);

    // Finisher's takeoff (gather) and mid-air catch (release) along the rim approach.
    const gatherPos = gatherBeat.off[shooter];
    const rimPos = shotAtBeat.off[shooter];
    const catchBody: Vec2 = {
        x: lerp(gatherPos.x, rimPos.x, 0.58),
        z: lerp(gatherPos.z, rimPos.z, 0.58),
    };
    // Ball catch point sits ~1 ft ahead of the dunker's chest toward the rim, 9.6..10.2 ft high.
    const toRimX = hoopX - catchBody.x;
    const toRimZ = -catchBody.z;
    const toRimL = Math.hypot(toRimX, toRimZ) || 1;
    const catchY = 9.65 + detUnit(cur.start, side, shooter, shooterKey, 'oopY') * 0.55;
    const catchBall: Vec3 = {
        x: catchBody.x + (toRimX / toRimL) * Math.min(1.05, toRimL * 0.45),
        y: catchY,
        z: catchBody.z + (toRimZ / toRimL) * Math.min(1.05, toRimL * 0.45),
    };

    const passerPos = lobBeat.off[lobBeat.handler];
    const lobStart: Vec3 = { x: passerPos.x, y: 4.6, z: passerPos.z };
    const lobDist = Math.hypot(catchBall.x - lobStart.x, catchBall.z - lobStart.z);
    // Lob flight spans lobBeat -> gatherBeat -> releaseBeat (~0.82 to 1.08 s real total).
    const lobReal = clampNum(0.72 + lobDist * 0.014, 0.82, 1.08);
    const lobArc = 3.8 + Math.min(3.2, lobDist * 0.11);

    // Match the real-time split to the game-time split so the lob flies at uniform horizontal speed.
    const seg1Frac = clampNum((gatherBeat.t - lobBeat.t) / Math.max(1e-6, releaseBeat.t - lobBeat.t), 0.35, 0.75);
    lobBeat.ball = lobStart;
    lobBeat.passVariant = 'lob';
    // Reuse dribbleHand on the lob pass beat to pick overhead ('right') vs underhand scoop ('left').
    lobBeat.dribbleHand = detUnit(cur.start, side, shooter, shooterKey, 'lobStyle') < 0.5 ? 'right' : 'left';
    lobBeat.arc = lobArc;
    lobBeat.real = lobReal * seg1Frac;

    gatherBeat.real = lobReal * (1 - seg1Frac);
    releaseBeat.off = releaseBeat.off.map((v, i) => (i === shooter ? catchBody : v));
    releaseBeat.ball = catchBall;
    releaseBeat.arc = 0.25;
    releaseBeat.real = 0.38;
    // Reuse dribbleHand on the release beat for deterministic one-hand ('right') vs two-hand ('left') finish.
    releaseBeat.dribbleHand = detUnit(cur.start, side, shooter, shooterKey, 'oopHand') < 0.5 ? 'right' : 'left';

    cur.style = 'alley_oop';
};

/** Converts an eligible missed two-pointer into a blocked shot with mid-air deflection. */
const stageBlock = (cur: Possession) => {
    const ri = cur.beats.findIndex((bt) => bt.release);
    if (ri < 2) return;
    const preBeat = cur.beats[ri - 2];
    const gatherBeat = cur.beats[ri - 1];
    const releaseBeat = cur.beats[ri];
    const shotAtBeat = cur.beats[ri + 1];
    const endBeat = cur.beats[cur.beats.length - 1];
    if (!shotAtBeat || !endBeat) return;

    const side = cur.side;
    const hoopX = dirOf(side) * HOOP_AX;
    const shooter = cur.shooter;
    const shooterKey = shooterKeyOf(cur);
    const shooterSpot = toAttack(side, gatherBeat.off[shooter]);
    const rimDist = Math.hypot(HOOP_AX - shooterSpot.ax, shooterSpot.az);
    const finish: Finish = cur.finish ?? 'shot';

    if (finish === 'dunk') return;
    if (finish !== 'layup' && rimDist >= 14) return;

    // Pick candidate blocker: chase-down defender on fast breaks, otherwise primary defender
    // or a nearby help big (PF/C) who can arrive without exceeding the sprint cap.
    let blocker = shooter;
    if (!cur.fastBreak) {
        let bestHelp = -1;
        let bestScore = Infinity;
        for (let k = 0; k < 5; k++) {
            if (k === shooter) continue;
            const dPre = preBeat.def[k];
            const distToShooter = Math.hypot(dPre.x - gatherBeat.off[shooter].x, dPre.z - gatherBeat.off[shooter].z);
            const distToHoop = Math.hypot(hoopX - dPre.x, dPre.z);
            if (distToShooter <= 11.5 && distToHoop <= 13.5) {
                const bigBonus = k >= 3 ? -4 : 0;
                const score = distToShooter + bigBonus;
                if (score < bestScore) { bestScore = score; bestHelp = k; }
            }
        }
        if (bestHelp >= 0 && (bestHelp >= 3 || finish === 'layup')
            && detUnit(cur.start, side, shooter, shooterKey, 'blkHelp') < (bestHelp >= 3 ? 0.68 : 0.35)) {
            blocker = bestHelp;
        }
    }

    const baseRate = finish === 'layup' ? 0.24 : 0.06;
    const isBigBlocker = blocker === 3 || blocker === 4;
    const prob = isBigBlocker ? baseRate * 1.28 : baseRate * 0.82;
    if (detUnit(cur.start, side, shooter, shooterKey, 'block') >= prob) return;

    ensureOrig(cur);

    const blockVariant: BlockVariant = finish === 'layup' && rimDist <= 5.5
        && detUnit(cur.start, side, shooter, shooterKey, 'blkVar') < 0.36
        ? 'pin'
        : 'swat';

    // Contact happens 15..32% into the flight, 8.8..10.5 ft high, clearly outside the rim ring.
    const rFrac = detUnit(cur.start, side, shooter, shooterKey, 'blkFrac');
    const blockFrac = finish === 'layup' ? 0.18 + rFrac * 0.14 : 0.14 + rFrac * 0.12;
    const origStart = releaseBeat.ball;
    const origEnd = shotAtBeat.ball;
    let bx = lerp(origStart.x, origEnd.x, blockFrac);
    let bz = lerp(origStart.z, origEnd.z, blockFrac);
    if (blockVariant === 'pin') {
        // Pin close to the glass, offset to the shooter's side of the rim so the net never ripples.
        const sideZ = Math.abs(shooterSpot.az) >= 0.4 ? Math.sign(shooterSpot.az) : 1;
        const pinSpot = toWorld(side, { ax: clampNum(shooterSpot.ax + 2.6, 40.4, 42.1), az: sideZ * clampNum(Math.abs(shooterSpot.az) * 0.55, 1.4, 2.5) });
        bx = pinSpot.x;
        bz = pinSpot.z;
    }
    // Guarantee the block point sits well clear of the 0.82 ft rim cylinder.
    const toHoopDx = bx - hoopX;
    const toHoopDz = bz;
    const toHoopD = Math.hypot(toHoopDx, toHoopDz);
    if (toHoopD < 1.45) {
        const sdx = origStart.x - hoopX;
        const sdz = origStart.z;
        const sdl = Math.hypot(sdx, sdz) || 1;
        bx = hoopX + (sdx / sdl) * 1.5;
        bz = (sdz / sdl) * 1.5;
    }
    const rawBy = lerp(origStart.y, origEnd.y, blockFrac) + Math.sin(Math.PI * blockFrac) * releaseBeat.arc;
    const by = clampNum(rawBy, 8.9, 10.45);
    const blockBall: Vec3 = { x: bx, y: by, z: bz };

    // Position the blocker ~1.15 ft from the block point (and >= 1.95 ft from shooter) so the
    // right swat arm aligns naturally with the ball instead of trailing behind the shooter.
    const shPos = gatherBeat.off[shooter];
    const shAtBlock: Vec2 = {
        x: lerp(gatherBeat.off[shooter].x, shotAtBeat.off[shooter].x, blockFrac),
        z: lerp(gatherBeat.off[shooter].z, shotAtBeat.off[shooter].z, blockFrac),
    };
    let dirX: number;
    let dirZ: number;
    if (cur.fastBreak && blocker === shooter) {
        // Chase-down block: close alongside the ball's hip (perpendicular to drive) so clearance from
        // the shooter never shoves the blocker out of reach of the ball.
        const sx = hoopX - shPos.x;
        const sz = -shPos.z;
        const sl = Math.hypot(sx, sz) || 1;
        const sideSign = shPos.z >= 0 ? -1 : 1;
        dirX = -(sx / sl) * 0.22 + (-sz / sl) * sideSign * 0.97;
        dirZ = -(sz / sl) * 0.22 + (sx / sl) * sideSign * 0.97;
    } else {
        const preDef = gatherBeat.def[blocker];
        const dx = preDef.x - bx;
        const dz = preDef.z - bz;
        const dl = Math.hypot(dx, dz);
        if (dl > 0.2) {
            dirX = dx / dl;
            dirZ = dz / dl;
        } else {
            const hx = hoopX - shPos.x;
            const hz = -shPos.z;
            const hl = Math.hypot(hx, hz) || 1;
            dirX = hx / hl;
            dirZ = hz / hl;
        }
    }
    // For a right-hand swat, shift root slightly toward anatomical left (+X local = (dirZ, -dirX))
    // so the right shoulder (-X local) aligns over the ball.
    const latOff = blockVariant === 'swat' ? 0.48 : 0;
    let blkPos: Vec2 = {
        x: bx + dirX * 1.10 + dirZ * latOff,
        z: bz + dirZ * 1.10 - dirX * latOff,
    };
    // Keep at least 1.95 ft from the shooter's body without moving far from the ball.
    const sbDx = blkPos.x - shAtBlock.x;
    const sbDz = blkPos.z - shAtBlock.z;
    const sbD = Math.hypot(sbDx, sbDz);
    if (sbD < 1.95) {
        // Push tangentially away from shooter around the ball when possible.
        const awayX = bx - shAtBlock.x;
        const awayZ = bz - shAtBlock.z;
        const awayL = Math.hypot(awayX, awayZ);
        if (awayL > 0.4) {
            const ux = sbD > 1e-3 ? sbDx / sbD : awayX / awayL;
            const uz = sbD > 1e-3 ? sbDz / sbD : awayZ / awayL;
            blkPos = { x: shAtBlock.x + ux * 1.95, z: shAtBlock.z + uz * 1.95 };
        } else {
            const ux = sbD > 1e-3 ? sbDx / sbD : dirX;
            const uz = sbD > 1e-3 ? sbDz / sbD : dirZ;
            blkPos = { x: shAtBlock.x + ux * 1.95, z: shAtBlock.z + uz * 1.95 };
        }
    }

    // Move blocker smoothly into takeoff by gather/release so release -> blockAt has minimal travel.
    const takeoffPos: Vec2 = {
        x: lerp(gatherBeat.def[blocker].x, blkPos.x, 0.70),
        z: lerp(gatherBeat.def[blocker].z, blkPos.z, 0.70),
    };
    const relDefPos: Vec2 = {
        x: lerp(takeoffPos.x, blkPos.x, 0.72),
        z: lerp(takeoffPos.z, blkPos.z, 0.72),
    };
    gatherBeat.def = gatherBeat.def.map((v, i) => (i === blocker ? takeoffPos : v));
    releaseBeat.def = releaseBeat.def.map((v, i) => (i === blocker ? relDefPos : v));

    // Deflected ball path: either one bounce on the hardwood or air deflection to existing carom.
    const reb = shotAtBeat.rebounder;
    const caromW: Vec2 = reb !== undefined ? endBeat.def[reb] : { x: endBeat.ball.x, z: endBeat.ball.z };
    const doesBounce = blockVariant === 'swat'
        ? detUnit(cur.start, side, shooter, shooterKey, 'blkBnc') < 0.72
        : detUnit(cur.start, side, shooter, shooterKey, 'blkBnc') < 0.45;

    let midX = lerp(bx, caromW.x, doesBounce ? 0.58 : 0.52);
    let midZ = lerp(bz, caromW.z, doesBounce ? 0.58 : 0.52);
    // Keep deflected path clear of the rim cylinder so Hoop3D net never ripples.
    const mHoopD = Math.hypot(midX - hoopX, midZ);
    if (mHoopD < 1.6) {
        const pushZ = midZ >= 0 ? 1 : -1;
        midX -= dirOf(side) * 1.2;
        midZ += pushZ * 1.4;
    }
    const midBall: Vec3 = doesBounce
        ? { x: midX, y: BALL_REST, z: midZ }
        : { x: midX, y: lerp(by, 7.4, 0.52) + 0.6, z: midZ };

    const blockAt = lerp(releaseBeat.t, cur.shotAt, blockFrac);
    const origFlightReal = releaseBeat.real ?? flightReal(finish, rimDist);
    releaseBeat.arc = Math.min(0.6, releaseBeat.arc * blockFrac * 0.5);
    releaseBeat.real = clampNum(origFlightReal * blockFrac + 0.08, 0.14, 0.24);

    // Build the block contact beat inserted between release and shotAt.
    const blockOff = releaseBeat.off.map((v, i) => (i === shooter ? shAtBlock : { ...v }));
    const blockDef = releaseBeat.def.map((v, i) => (i === blocker ? blkPos : { ...v }));
    const deflectDist = Math.hypot(midBall.x - bx, midBall.z - bz);
    const blockBeat: Beat = {
        t: blockAt,
        off: blockOff,
        def: blockDef,
        ball: blockBall,
        handler: null,
        arc: doesBounce ? (blockVariant === 'swat' ? 0.65 : 0.25) : 0.45,
        block: true,
        real: clampNum(0.28 + deflectDist * 0.018, 0.34, 0.48),
    };

    // Keep blocker landing in place through shotAt/end unless he is also the rebounder.
    const landDef: Vec2 = { x: blkPos.x + dirX * 0.45, z: blkPos.z + dirZ * 0.45 };
    shotAtBeat.ball = midBall;
    shotAtBeat.arc = doesBounce ? 1.65 : 1.1;
    shotAtBeat.def = shotAtBeat.def.map((v, i) => (i === blocker && i !== reb ? landDef : v));
    endBeat.ball = { x: caromW.x, y: doesBounce ? 6.4 : 7.4, z: caromW.z };
    endBeat.def = endBeat.def.map((v, i) => (i === blocker && i !== reb ? landDef : v));

    // Splice blockBeat right after releaseBeat (before shotAtBeat).
    cur.beats.splice(ri + 1, 0, blockBeat);
    cur.blockedBy = blocker;
    cur.blockVariant = blockVariant;
    cur.blockAt = blockAt;
};

/** Stages fast breaks, alley-oops, and blocks on one possession (index `i` in `possessions`). */
const stagePossessionHighlights = (possessions: Possession[], i: number, allowFastBreak = true) => {
    const cur = possessions[i];
    if (cur.freeThrow) return;
    const shooterKey = shooterKeyOf(cur);

    // 1. Fast break: only after an opponent's non-FT miss with a rebounder, finishing at the rim.
    if (allowFastBreak && i > 0) {
        const prev = possessions[i - 1];
        const prevHasReb = !prev.made && !prev.freeThrow && prev.beats.some((bt) => bt.rebounder !== undefined);
        const rimFinish = cur.finish === 'layup' || cur.finish === 'dunk';
        if (prev.side !== cur.side && prevHasReb && rimFinish) {
            const fbProb = cur.made ? 0.45 : 0.25;
            if (detUnit(cur.start, cur.side, cur.shooter, shooterKey, 'fastBreak') < fbProb) {
                stageFastBreak(prev, cur);
            }
        }
    }

    // 2. Alley-oop: made assisted dunk with direct final pass (also allowed inside a fast break).
    if (cur.made && cur.finish === 'dunk' && cur.assistName) {
        if (detUnit(cur.start, cur.side, cur.shooter, shooterKey, 'alleyOop') < 0.35) {
            stageAlleyOop(cur);
        }
    }

    // 3. Block: missed 2-pointer inside 14 ft (never FT, never 3, never made).
    if (!cur.made && (cur.shotKind === undefined || cur.shotKind === 2)) {
        stageBlock(cur);
    }
};

/**
 * Single deterministic post-sort pass that stages fast breaks, alley-oops,
 * and blocked shots without touching scores, results, or Math.random.
 */
export const stageHighlights = (possessions: Possession[]) => {
    for (let i = 0; i < possessions.length; i++) {
        stagePossessionHighlights(possessions, i, true);
    }
};

/* ------------------------------------------------------------------ */
/* Minha Carreira: staging the trip you just decided.                  */
/* ------------------------------------------------------------------ */
export interface Restage {
    /** Whose trip: yours (offense) or theirs (you on defense). */
    side: CourtSide;
    /** The player who must be on the floor for it (you). */
    mustHave: string;
    /** Who takes the shot, by id; absent = keep the trip's own shooter. */
    shooterId?: string;
    play: WatchPlay;
    made: boolean;
    points: number;
    shotKind: 2 | 3;
    /** Credited with the assist when it falls. */
    assistId?: string;
    /** Prefer existing dunk finish when geometry puts the shooter at the rim (Minha Carreira). */
    preferDunk?: boolean;
    /** Earliest second it may start (the clock now): a trip already under way is left alone. */
    after: number;
}

/** Undoes highlight staging on the trip after `idx` and re-stages it against the updated trip `idx`. */
const refreshFollowingTrip = (possessions: Possession[], idx: number) => {
    if (idx + 1 >= possessions.length) return;
    const next = possessions[idx + 1];
    if (next.fastBreak || next.orig) {
        const restored: Possession = {
            ...next,
            beats: next.orig ? cloneBeats(next.orig.beats) : cloneBeats(next.beats),
            passer: next.orig ? next.orig.passer : next.passer,
            style: next.orig ? next.orig.style : next.style,
            fastBreak: undefined,
            blockedBy: undefined,
            blockVariant: undefined,
            blockAt: undefined,
            orig: undefined,
        };
        possessions[idx + 1] = restored;
        stagePossessionHighlights(possessions, idx + 1, true);
    }
};

/**
 * Rebuild the next trip of `side` that starts after `after` with `mustHave`
 * on the floor, so the court plays out the choice the user just made: his
 * three from the corner, his drive, his pass to the open man, the stop he
 * made on his man. Same start, length and lineups; only the choreography and
 * the result change. Returns the new plan and how many points the trip's
 * result changed by (the caller squares the score with it), or null when no
 * such trip is left in the quarter.
 */
export const restagePossession = (
    plan: QuarterPlan, players: { [key: string]: Player }, r: Restage,
): { plan: QuarterPlan; delta: number; shotAt: number } | null => {
    const list = plan.possessions;
    const idx = list.findIndex((p) => {
        if (p.side !== r.side || p.start < r.after || p.freeThrow) return false;
        const fives = [p.fiveHome, p.fiveAway];
        return fives.some((f) => f?.players.some((pl) => pl.playerId === r.mustHave));
    });
    if (idx < 0) return null;
    const old = list[idx];
    const five = r.side === 'home' ? old.fiveHome : old.fiveAway;
    if (!five) return null;
    const found = r.shooterId ? five.players.findIndex((pl) => pl.playerId === r.shooterId) : -1;
    const shooter = found >= 0 ? found : old.shooter;
    const scorer = five.players[shooter];
    const built = buildPossession({
        side: r.side, play: r.play, start: old.start, duration: old.end - old.start,
        made: r.made, points: r.made ? r.points : 0, shotKind: r.shotKind, shooter,
        shooterId: scorer?.playerId,
        scorerName: scorer?.name ?? old.scorerName,
        dunk: r.made && r.shotKind === 2 && (!!r.preferDunk || Math.random() < dunkChance(players[scorer?.playerId ?? ''])),
    });
    const { assistable, ...poss } = built;
    void assistable;
    const assist = r.made && r.assistId ? five.players.find((pl) => pl.playerId === r.assistId) : undefined;
    poss.assistName = assist && assist.playerId !== scorer?.playerId ? assist.name : null;
    poss.fiveHome = old.fiveHome;
    poss.fiveAway = old.fiveAway;
    poss.energy = old.energy;
    const possessions = [...list];
    possessions[idx] = poss;
    refreshFollowingTrip(possessions, idx);
    stitch(possessions);
    const before = old.made ? old.points : 0;
    const after = poss.made ? poss.points : 0;
    return { plan: { ...plan, possessions }, delta: after - before, shotAt: poss.shotAt };
};

/**
 * Re-stages one possession into a half-court iso for `shooterId` so a career
 * moment freezes on a matching scene (handler in half-court before the shot),
 * without altering the possession's pre-decision outcome or points.
 */
export const prepareMomentPossession = (
    plan: QuarterPlan, players: { [key: string]: Player }, idx: number, shooterId: string,
): QuarterPlan => {
    const old = plan.possessions[idx];
    if (!old || old.freeThrow) return plan;
    const five = old.side === 'home' ? old.fiveHome : old.fiveAway;
    if (!five) return plan;
    const found = five.players.findIndex((pl) => pl.playerId === shooterId);
    const shooter = found >= 0 ? found : old.shooter;
    const scorer = five.players[shooter];
    const shotKind: 2 | 3 = old.shotKind === 3 || old.points >= 3 ? 3 : 2;
    const built = buildPossession({
        side: old.side,
        play: 'iso',
        start: old.start,
        duration: old.end - old.start,
        made: old.made,
        points: old.made ? old.points : 0,
        shotKind,
        shooter,
        shooterId: scorer?.playerId,
        scorerName: scorer?.name ?? old.scorerName,
        dunk: old.made && shotKind === 2 && Math.random() < dunkChance(players[scorer?.playerId ?? '']),
    });
    const { assistable, ...poss } = built;
    void assistable;
    poss.fiveHome = old.fiveHome;
    poss.fiveAway = old.fiveAway;
    poss.energy = old.energy;
    const possessions = [...plan.possessions];
    possessions[idx] = poss;
    refreshFollowingTrip(possessions, idx);
    stitch(possessions);
    return { ...plan, possessions };
};

/* ------------------------------------------------------------------ */
/* Reading the plan at a point in time.                                */
/* ------------------------------------------------------------------ */
/** What a body is doing this instant -- the 3D picks the animation from it. */
export type PlayerAction =
    | 'dribble' | 'post' | 'pass' | 'catch' | 'shot' | 'layup' | 'dunk' | 'hang'
    | 'contest' | 'closeout' | 'on_ball' | 'help' | 'box_out' | 'post_d' | 'block'
    | 'screen' | 'rebound' | 'celebrate' | 'dejected' | 'idle';

export interface PlayerState {
    playerId: string;
    name: string;
    slot: string;
    side: CourtSide;
    x: number;
    z: number;
    rotY: number;
    hasBall: boolean;
    /** Optional (PLANO-3D Etapa 4): the action, and how far into it (0-1). */
    action?: PlayerAction;
    actionT?: number;
    /** Optional sub-style for the current action (shot, dribble, pass, catch, or reaction). */
    variant?: ActionVariant;
    /** Active hand at the END of a dribble/post move (or ball side for on_ball/help). */
    hand?: DribbleHand;
}

export interface BallState {
    x: number;
    y: number;
    z: number;
    inFlight: boolean;
}

export interface CourtState {
    /** Always 10, ALWAYS home's five first then away's five — the order never
     * changes with possession, so Court3D can hold one doll per index for the
     * life of the game instead of re-binding bodies to teams every trip up the
     * floor. */
    players: PlayerState[];
    ball: BallState;
    possession: CourtSide;
    handlerName: string | null;
    play: WatchPlay;
    /** Bumped every time playback cuts past a stretch of the game (see
     * advanceClock). Bodies jump on a cut, so the camera snaps to the new spot
     * and the rigs don't read the jump as a sprint. Absent = never cuts. */
    cut?: number;
}

/* ------------------------------------------------------------------ */
/* Paths between beats.                                                */
/* ------------------------------------------------------------------ */
// Players used to ease in and out of every beat (smoothstep), so all ten
// stopped dead at each one and started again together: a formation changing
// shape, not people moving. Now each path is a curve through the beats with
// its speed carried across them (cubic Hermite, Catmull-Rom tangents), and a
// player only stops where he really stops: at either end of the trip, where a
// leg barely moves, or where he cuts back sharply (a plant, then go).
const segmentAt = (beats: Beat[], seconds: number) => {
    let i = 0;
    while (i < beats.length - 2 && beats[i + 1].t <= seconds) i++;
    return i;
};

type Pick = (b: Beat) => Vec2;
const ZERO: Vec2 = { x: 0, z: 0 };

/** Velocity through beat i, ft per game-second. */
const tangentAt = (beats: Beat[], i: number, pick: Pick): Vec2 => {
    if (i <= 0 || i >= beats.length - 1) return ZERO;
    const p0 = pick(beats[i - 1]);
    const p1 = pick(beats[i]);
    const p2 = pick(beats[i + 1]);
    const h0 = beats[i].t - beats[i - 1].t;
    const h1 = beats[i + 1].t - beats[i].t;
    if (h0 <= 1e-6 || h1 <= 1e-6) return ZERO;
    const d0x = (p1.x - p0.x) / h0;
    const d0z = (p1.z - p0.z) / h0;
    const d1x = (p2.x - p1.x) / h1;
    const d1z = (p2.z - p1.z) / h1;
    const s0 = Math.hypot(d0x, d0z);
    const s1 = Math.hypot(d1x, d1z);
    if (s0 < 0.4 || s1 < 0.4) return ZERO;
    // A cut of more than ~70 degrees is a plant: he stops and goes.
    if ((d0x * d1x + d0z * d1z) / (s0 * s1) < 0.35) return ZERO;
    let mx = (d0x + d1x) / 2;
    let mz = (d0z + d1z) / 2;
    // Never faster through the beat than the slower leg (no overshoot).
    const lim = Math.min(s0, s1);
    const m = Math.hypot(mx, mz);
    if (m > lim) { mx *= lim / m; mz *= lim / m; }
    return { x: mx, z: mz };
};

const pathAt = (beats: Beat[], i: number, u: number, pick: Pick): Vec2 => {
    const a = beats[i];
    const b = beats[Math.min(i + 1, beats.length - 1)];
    const pa = pick(a);
    const pb = pick(b);
    const h = b.t - a.t;
    if (h <= 1e-6) return pb;
    const ma = tangentAt(beats, i, pick);
    const mb = tangentAt(beats, i + 1, pick);
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    return {
        x: h00 * pa.x + h10 * h * ma.x + h01 * pb.x + h11 * h * mb.x,
        z: h00 * pa.z + h10 * h * ma.z + h01 * pb.z + h11 * h * mb.z,
    };
};

const offPick = (k: number): Pick => (b) => b.off[k];
const defPick = (k: number): Pick => (b) => b.def[k];

/* ------------------------------------------------------------------ */
/* Screen pacing -- the TV "compacto".                                 */
/* ------------------------------------------------------------------ */
// Played back at one fixed rate (9.6 game-seconds per real second), a trip up
// the floor -- 80 ft in ~5 game-seconds, a realistic ~26 ft/s sprint -- came
// out at ~250 ft/s on screen: ten bodies teleporting and a camera filming an
// empty floor (measured on the phone, 2026-10-07). No rate makes the WHOLE
// game both watchable and short: real speed is 48 minutes a game.
//
// So playback edits it like a broadcast package. Each trip is picked up as
// the offense arrives and is settling into its set (the tail of the run, at a
// plausible speed), plays at a readable rate through the shot, and holds a
// beat on the ball through the net. The run up the floor before that is a CUT.
// The opponent's trips are picked up later, as their play starts: the user's
// own offense is what he called and wants to see. Score, clock and results
// are untouched -- this only decides how fast the plan's own seconds go by.
//
// The rate is set per beat, not fixed: a beat where the shooter sprints 40 ft
// to his spot plays slower than one where the set just shifts, so no body ever
// moves faster on screen than SCREEN_SPRINT, and the quiet beats go by quickly.
// A ball in the air plays at its own real speed (Beat.real).
/** Top on-screen speed of any player, ft per real second (a real sprint is
 * ~25-30; a broadcast package tolerates a little more). */
export const SCREEN_SPRINT = 34;
/** Game-seconds per real second when little is moving -- the ceiling. */
const SHOW_RATE_MAX = 3.6;
/** Higher game-clock ceiling during a fast-break sprint so leaders run near SCREEN_SPRINT (~4-5.5 s total). */
const FAST_BREAK_RATE_MAX = 6.2;
/** Fraction of a trip where the screen picks it up: the user's offense... */
const SHOW_FROM_OWN = 0.3;
/** ...and the opponent's, as their play starts (the first screen or entry). */
const SHOW_FROM_THEIRS = 0.42;
/** After a make, the ball dropping through the net: ~1 real second. */
const NET_RATE = 0.75;
/** After a miss, the carom and the rebound: ~half a real second. */
const MISS_RATE = 1.5;

// Fastest any of the ten moves over a leg, in game ft/s, sampled along the
// curves.
const SAMPLES = 10;
const beatPeakSpeed = (beats: Beat[], i: number): number => {
    const a = beats[i];
    const b = beats[i + 1];
    const span = b.t - a.t;
    if (span <= 0) return 0;
    let peak = 0;
    for (let k = 0; k < a.off.length; k++) {
        for (const pick of [offPick(k), defPick(k)]) {
            let prev = pathAt(beats, i, 0, pick);
            for (let s = 1; s <= SAMPLES; s++) {
                const cur = pathAt(beats, i, s / SAMPLES, pick);
                peak = Math.max(peak, Math.hypot(cur.x - prev.x, cur.z - prev.z));
                prev = cur;
            }
        }
    }
    return (peak * SAMPLES * 1.04) / span;
};

// Game-seconds per real second for the stretch of `p` containing `t`, and
// where that stretch ends.
const showRate = (p: Possession, t: number): [number, number] => {
    const beats = p.beats;
    const i = segmentAt(beats, t);
    if (t >= p.shotAt) {
        // The carom: the rebounder still can't outrun the sprint limit.
        const peak = beatPeakSpeed(beats, i);
        const base = p.made ? NET_RATE : MISS_RATE;
        return [peak > 0 ? Math.min(base, SCREEN_SPRINT / peak) : base, p.end];
    }
    const a = beats[i];
    const b = beats[i + 1];
    const until = Math.min(b.t, p.shotAt);
    const peak = beatPeakSpeed(beats, i);
    const releaseIdx = p.fastBreak ? beats.findIndex((bt) => bt.release) : -1;
    const maxRate = p.fastBreak && i < releaseIdx - 1 ? FAST_BREAK_RATE_MAX : SHOW_RATE_MAX;
    let rate = peak > 0 ? Math.min(maxRate, SCREEN_SPRINT / peak) : maxRate;
    if (a.real) rate = Math.min(rate, (b.t - a.t) / a.real);
    return [rate, until > t ? until : p.shotAt];
};

/**
 * The playback rate (game-seconds per real second) at `t` -- what a replay
 * slows down from.
 */
export const playbackRate = (plan: QuarterPlan, t: number): number => {
    const p = possessionAt(plan, t);
    if (!p || t >= p.end) return SHOW_RATE_MAX;
    return showRate(p, t)[0];
};

/**
 * The stretch of a trip worth replaying: from partway into the leg before
 * the gather (the pass or the drive that set it up) to the ball through the
 * net. Seconds into the quarter.
 */
export const replayWindow = (p: Possession): { from: number; to: number } => {
    const ri = p.beats.findIndex((b) => b.release);
    const gather = p.beats[Math.max(0, ri - 1)];
    const before = p.beats[Math.max(0, ri - 2)];
    if (p.style === 'alley_oop' && ri >= 2) {
        // Include the lob release from the passer so the entire alley-oop arc plays in replay.
        const preLob = p.beats[Math.max(0, ri - 3)];
        const lead = Math.min(0.4, (before.t - preLob.t) * 0.25);
        return {
            from: Math.max(p.start, before.t - lead),
            to: p.shotAt + (p.end - p.shotAt) * 0.8,
        };
    }
    return {
        from: Math.max(p.start, gather.t - (gather.t - before.t) * 0.6),
        to: p.shotAt + (p.end - p.shotAt) * 0.8,
    };
};

export interface ClockStep {
    seconds: number;
    /** True when this step jumped over part of the game. */
    cut: boolean;
}

export const advanceClock = (
    plan: QuarterPlan, seconds: number, realDt: number,
    opts: { speed: number; userSide: CourtSide },
): ClockStep => {
    let t = seconds;
    let budget = realDt;
    let cut = false;
    // A frame can cross a boundary (shot, end of trip, a cut) -- a handful of
    // passes covers any frame time the screen allows (dt is capped at 0.1 s).
    for (let pass = 0; pass < 8 && budget > 1e-9; pass++) {
        const p = possessionAt(plan, t);
        if (!p || t >= p.end) {
            // Past the last planned trip (the quarter's tail): plain playback.
            return { seconds: t + budget * SHOW_RATE_MAX * opts.speed, cut };
        }
        // Fast breaks are never cut: show the entire break from the rebound onward.
        const from = p.fastBreak
            ? p.start
            : p.start + (p.end - p.start) * (p.side === opts.userSide ? SHOW_FROM_OWN : SHOW_FROM_THEIRS);
        if (t < from) {
            t = from;
            cut = true;
            continue;
        }
        const [rate, until] = showRate(p, t);
        const r = rate * opts.speed;
        const need = (until - t) / r;
        if (need > budget) {
            t += budget * r;
            budget = 0;
        } else {
            t = until;
            budget -= need;
        }
    }
    return { seconds: t, cut };
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// What the court looks like before anyone has planned a quarter: the two
// centers squared up at the circle, everyone else ringed around it, ball in
// the air. Without this the screen would open with ten bodies stacked on the
// center spot while the user is still in the huddle picking a play.
const TIP_OFF_SET: Spot[] = [
    { ax: 14, az: -11 },
    { ax: 15, az: 11 },
    { ax: 9, az: 19 },
    { ax: 10, az: -19 },
    { ax: 3.2, az: -1 }, // the center, toeing the circle
];

export const tipOffState = (fiveHome: FiveOnCourt, fiveAway: FiveOnCourt): CourtState => {
    const build = (five: FiveOnCourt): PlayerState[] => {
        const d = dirOf(five.side);
        return five.players.map((p, i) => {
            const x = d * TIP_OFF_SET[i].ax;
            const z = d * TIP_OFF_SET[i].az;
            return {
                playerId: p.playerId,
                name: p.name,
                slot: p.slot,
                side: five.side,
                x,
                z,
                // Everyone turns in to watch the toss.
                rotY: Math.atan2(-x, -z),
                hasBall: false,
            };
        });
    };
    return {
        players: [...build(fiveHome), ...build(fiveAway)],
        ball: { x: 0, y: 14, z: 0, inFlight: true },
        possession: 'home',
        handlerName: null,
        play: 'pick_roll',
    };
};

export const possessionAt = (plan: QuarterPlan, seconds: number): Possession | null => {
    const list = plan.possessions;
    if (list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    let found = list[0];
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].start <= seconds) { found = list[mid]; lo = mid + 1; } else { hi = mid - 1; }
    }
    return found;
};

export const courtStateAt = (
    plan: QuarterPlan, seconds: number, fiveHome: FiveOnCourt, fiveAway: FiveOnCourt,
): CourtState | null => {
    const poss = possessionAt(plan, seconds);
    if (!poss) return null;

    const beats = poss.beats;
    const i = segmentAt(beats, seconds);
    const a = beats[i];
    const b = beats[Math.min(i + 1, beats.length - 1)];
    const raw = b.t > a.t ? (seconds - a.t) / (b.t - a.t) : 1;
    const u = Math.max(0, Math.min(1, raw));

    const offPos = a.off.map((_, k) => pathAt(beats, i, u, offPick(k)));
    const defPos = a.def.map((_, k) => pathAt(beats, i, u, defPick(k)));

    const releaseIdx = beats.findIndex((bt) => bt.release);
    const lobIdx = releaseIdx - 2;
    const isAlleyOop = poss.style === 'alley_oop' && lobIdx >= 0;
    const inAlleyLob = isAlleyOop && (i === lobIdx || i === releaseIdx - 1);

    // Who has it right now: nobody while a pass, an alley-oop lob, or a shot is in the air.
    const holder = a.pass || inAlleyLob ? null : a.handler;
    let ball: BallState;
    if (inAlleyLob) {
        // Single unbroken parabolic lob across pass + gather until mid-air catch at releaseIdx.
        const lobBeat = beats[lobIdx];
        const catchBeat = beats[releaseIdx];
        const tau = clampNum((seconds - lobBeat.t) / Math.max(1e-6, catchBeat.t - lobBeat.t), 0, 1);
        ball = {
            x: lerp(lobBeat.ball.x, catchBeat.ball.x, tau),
            y: lerp(lobBeat.ball.y, catchBeat.ball.y, tau) + Math.sin(Math.PI * tau) * lobBeat.arc,
            z: lerp(lobBeat.ball.z, catchBeat.ball.z, tau),
            inFlight: true,
        };
    } else if (holder !== null) {
        // Lower smoothly from the rebound apex on a fast break's opening beat, and lift smoothly
        // to the release height during gather so ball height never jumps across segment boundaries.
        let carryY = CARRY_Y;
        if (i === 0 && poss.fastBreak && a.ball.y > CARRY_Y + 0.5) {
            carryY = lerp(a.ball.y, b.ball.y, u);
        } else if (i === releaseIdx - 1 && b.release) {
            const liftU = poss.freeThrow ? clampNum((u - 0.55) / 0.45, 0, 1) : u;
            carryY = lerp(CARRY_Y, b.ball.y, liftU);
        }
        ball = { x: offPos[holder].x, y: carryY, z: offPos[holder].z, inFlight: false };
    } else if (poss.made && seconds >= poss.shotAt) {
        ball = { ...madeDrop(poss.side, (seconds - poss.shotAt) / NET_RATE), inFlight: true };
    } else if (a.pass && a.passVariant === 'bounce') {
        // Bounce pass: touches the floor once at ~60% of the flight and arrives at waist height.
        const y = u <= 0.6
            ? lerp(a.ball.y, BALL_REST, (u / 0.6) * (0.7 + 0.3 * (u / 0.6)))
            : lerp(BALL_REST, b.ball.y, ((u - 0.6) / 0.4) * (1.3 - 0.3 * ((u - 0.6) / 0.4)));
        ball = {
            x: lerp(a.ball.x, b.ball.x, u),
            y,
            z: lerp(a.ball.z, b.ball.z, u),
            inFlight: true,
        };
    } else if (a.pass && a.passVariant === 'overhead') {
        // Overhead pass leaves above the forehead with a higher arc into a high catch.
        ball = {
            x: lerp(a.ball.x, b.ball.x, u),
            y: lerp(6.3, 5.2, u) + Math.sin(Math.PI * u) * a.arc,
            z: lerp(a.ball.z, b.ball.z, u),
            inFlight: true,
        };
    } else {
        ball = {
            x: lerp(a.ball.x, b.ball.x, u),
            y: lerp(a.ball.y, b.ball.y, u) + Math.sin(Math.PI * u) * a.arc,
            z: lerp(a.ball.z, b.ball.z, u),
            inFlight: true,
        };
    }

    // The trip's own fives when the plan recorded them (it always does now);
    // the caller's are the fallback for a plan built before substitutions.
    const fh = poss.fiveHome ?? fiveHome;
    const fa = poss.fiveAway ?? fiveAway;
    const offFive = poss.side === 'home' ? fh : fa;
    const defFive = poss.side === 'home' ? fa : fh;

    // Actions, read off the beat in progress:
    //  - the shot spans the gather (the beat before release) and the flight:
    //    0-0.4 gathering and rising, 0.4 the release, 0.4-1 the ball to the rim;
    //  - blocked shots splice a block beat between release and shotAt: the blocker
    //    jumps before release and meets the ball at blockAt, while the shooter
    //    recoils into `dejected` ('stuffed');
    //  - the man guarding the shooter closes out on pass-to-shooter from -2 to
    //    release and contests through flight (never on a free throw);
    //  - a pass, a catch (last 65% of pass flight), post backdown, screen, help,
    //    on-ball defense, box-out and rebound cover the remaining court roles;
    //  - after shotAt: follow-through hold / rim hang, then celebrations and
    //    dejected reactions keyed deterministically off the trip.
    const blockIdx = poss.blockedBy !== undefined ? beats.findIndex((bt) => bt.block) : -1;
    const hasBlock = poss.blockedBy !== undefined && blockIdx > releaseIdx;
    const blockFrac = hasBlock
        ? (beats[blockIdx].t - beats[releaseIdx].t) / Math.max(1e-6, poss.shotAt - beats[releaseIdx].t)
        : 1;
    const shotT = i === releaseIdx - 1
        ? 0.4 * u
        : i === releaseIdx
            ? 0.4 + 0.6 * blockFrac * u
            : hasBlock && i === blockIdx
                ? 0.4 + 0.6 * (blockFrac + (1 - blockFrac) * u)
                : -1;
    const afterBlock = hasBlock && seconds >= beats[blockIdx].t;
    const finish: Finish = poss.finish ?? 'shot';
    const style: ShotStyle | undefined = poss.style;
    const afterShot = seconds >= poss.shotAt;
    const afterT = afterShot ? u : -1;
    const hoopX = dirOf(poss.side) * HOOP_AX;

    // Closeout window: beat -2 is a pass to the shooter, running through gather until release.
    const preGatherIdx = releaseIdx - 2;
    const hasCloseout = !poss.freeThrow && preGatherIdx >= 0
        && !!beats[preGatherIdx].pass && beats[releaseIdx - 1]?.handler === poss.shooter;

    // Post-up progress across the 1 or 2 backdown beats so both bumps and the spin stay synced.
    const postT = !a.isPost ? 0
        : beats[i + 1]?.isPost ? u * 0.5
            : beats[i - 1]?.isPost ? 0.5 + u * 0.5
                : u;
    const postSpinningEnd = !!a.isPost && !!beats[i - 1]?.isPost && i === preGatherIdx;
    const cameFromPost = preGatherIdx >= 0 && !!beats[preGatherIdx].isPost;

    // Help defense: the big's defender on pick_roll, or the defender nearest the paint on a drive.
    let helpIdx = -1;
    if (!poss.freeThrow && !afterShot && i >= 1 && i < releaseIdx) {
        const pnrActive = poss.play === 'pick_roll' && (a.screener === 4 || (i > 0 && beats[i - 1].screener === 4));
        if (pnrActive && holder !== 4 && !(hasCloseout && poss.shooter === 4 && i >= preGatherIdx)) {
            helpIdx = 4;
        } else if (holder !== null && i >= 2 && !a.isPost) {
            const dFrom = Math.hypot(hoopX - a.off[holder].x, a.off[holder].z);
            const dTo = Math.hypot(hoopX - b.off[holder].x, b.off[holder].z);
            if (dFrom - dTo >= 2.5 || dFrom < 14) {
                const paintX = dirOf(poss.side) * 35;
                let bestD = Infinity;
                for (let k = 0; k < 5; k++) {
                    if (k === holder) continue;
                    if (hasCloseout && k === poss.shooter && i >= preGatherIdx) continue;
                    const pd = Math.hypot(defPos[k].x - paintX, defPos[k].z);
                    if (pd < bestD) { bestD = pd; helpIdx = k; }
                }
            }
        }
    }

    // Box-out defenders: 2-3 defenders closest to the hoop from release through the rebound
    // (on makes too, relaxing after shotAt because defenders don't know if the shot will fall).
    const boxOutSet = [false, false, false, false, false];
    const shotAtBeatIdx = hasBlock ? blockIdx + 1 : releaseIdx + 1;
    if (i === releaseIdx || (hasBlock && i === blockIdx) || (afterShot && (!poss.made || afterT < 0.35))) {
        const missReb = !poss.made ? beats[shotAtBeatIdx]?.rebounder : undefined;
        const cands: { k: number; d: number }[] = [];
        for (let k = 0; k < 5; k++) {
            if (!poss.freeThrow && k === poss.shooter) continue;
            if (hasBlock && k === poss.blockedBy) continue;
            cands.push({ k, d: Math.hypot(hoopX - defPos[k].x, defPos[k].z) });
        }
        cands.sort((x, y) => x.d - y.d);
        const pickN = cands.length >= 3 && (poss.freeThrow || cands[2].d < 22) ? 3 : Math.min(2, cands.length);
        for (let m = 0; m < pickN; m++) boxOutSet[cands[m].k] = true;
        if (missReb !== undefined && (poss.freeThrow || missReb !== poss.shooter) && (!hasBlock || missReb !== poss.blockedBy)) {
            boxOutSet[missReb] = true;
        }
    }

    // Resolve assist partner and clapping teammates once per courtStateAt call (for made field goals).
    let assistIdx = -1;
    let clapA = -1;
    let clapB = -1;
    if (afterShot && poss.made && !poss.freeThrow) {
        if (poss.assistName) {
            if (poss.passer !== null && poss.passer !== poss.shooter && offFive.players[poss.passer]?.name === poss.assistName) {
                assistIdx = poss.passer;
            } else {
                assistIdx = offFive.players.findIndex((pl, k) => k !== poss.shooter && pl.name === poss.assistName);
            }
        }
        const others: number[] = [];
        for (let k = 0; k < 5; k++) if (k !== poss.shooter && k !== assistIdx) others.push(k);
        if (others.length > 0) {
            const shooterPid = offFive.players[poss.shooter]?.playerId ?? '';
            const nClap = detUnit(poss.start, poss.side, poss.shooter, shooterPid, 'clapN') < 0.55 ? 2 : 1;
            const i1 = Math.floor(detUnit(poss.start, poss.side, poss.shooter, shooterPid, 'clap1') * others.length);
            clapA = others[i1];
            if (nClap >= 2 && others.length > 1) {
                const step = 1 + Math.floor(detUnit(poss.start, poss.side, poss.shooter, shooterPid, 'clap2') * (others.length - 1));
                clapB = others[(i1 + step) % others.length];
            }
        }
    }

    const actionOf = (
        idx: number, isOffense: boolean, hasBall: boolean, playerId: string,
    ): [PlayerAction, number, ActionVariant | undefined, DribbleHand | undefined] => {
        // Blocked shot: blocker jumps before release, meets ball at blockAt (t=0.55), lands by shotAt.
        if (hasBlock && !isOffense && idx === poss.blockedBy) {
            if (i === releaseIdx - 1) return ['block', 0.35 * u, poss.blockVariant ?? 'swat', undefined];
            if (i === releaseIdx) return ['block', 0.35 + 0.20 * u, poss.blockVariant ?? 'swat', undefined];
            if (i === blockIdx) return ['block', 0.55 + 0.45 * u, poss.blockVariant ?? 'swat', undefined];
            if (afterShot) {
                if (a.rebounder === idx) return ['rebound', u, undefined, undefined];
                const celVar: CelebrateVariant = detUnit(poss.start, poss.side, poss.shooter, playerId, 'blkCel') < 0.5 ? 'flex' : 'fist';
                return ['celebrate', afterT, celVar, undefined];
            }
        }
        // Blocked shooter: immediately knocked off-balance into 'stuffed' from blockAt onward.
        if (afterBlock && isOffense && idx === poss.shooter) {
            const stuffedT = clampNum((seconds - beats[blockIdx].t) / Math.max(1e-6, poss.end - beats[blockIdx].t), 0, 1);
            return ['dejected', stuffedT, 'stuffed', undefined];
        }
        if (shotT >= 0 && idx === poss.shooter) {
            if (isOffense) {
                const finHand = style === 'alley_oop' ? (beats[releaseIdx]?.dribbleHand ?? 'right') : undefined;
                return [finish, shotT, style, finHand];
            }
            if (!poss.freeThrow) {
                // Closeout runs from beat -2 up to release, then splices cleanly into contest.
                if (hasCloseout && i === releaseIdx - 1) return ['closeout', 0.65 + 0.35 * u, undefined, undefined];
                return ['contest', shotT, undefined, undefined];
            }
        }
        if (afterShot) {
            if (poss.made) {
                if (poss.freeThrow) {
                    if (isOffense && idx === poss.shooter) {
                        if (afterT < 0.35) return ['shot', 1, style ?? 'free_throw', undefined];
                        return ['celebrate', (afterT - 0.35) / 0.65, 'ft_calm', undefined];
                    }
                    if (!isOffense && boxOutSet[idx] && afterT < 0.35) {
                        return ['box_out', afterT / 0.35, 'relax', undefined];
                    }
                } else {
                    if (isOffense && idx === poss.shooter) {
                        if (style === 'hang') {
                            // Longer hang window so the release-to-floor drop lasts >= 0.3 s on screen.
                            if (afterT < 0.62) return ['hang', afterT / 0.62, 'hang', undefined];
                            const v: CelebrateVariant = assistIdx >= 0 ? 'point' : 'flex';
                            return ['celebrate', (afterT - 0.62) / 0.38, v, undefined];
                        }
                        if (afterT < 0.35) {
                            const finHand = style === 'alley_oop' ? (beats[releaseIdx]?.dribbleHand ?? 'right') : undefined;
                            return [finish, 1, style, finHand];
                        }
                        const v: CelebrateVariant = assistIdx >= 0
                            ? 'point'
                            : finish === 'dunk' ? 'flex' : poss.points >= 3 ? 'three' : 'fist';
                        return ['celebrate', (afterT - 0.35) / 0.65, v, undefined];
                    }
                    if (isOffense && idx === assistIdx && afterT >= 0.25) {
                        return ['celebrate', (afterT - 0.25) / 0.75, 'point', undefined];
                    }
                    if (isOffense && (idx === clapA || idx === clapB) && afterT >= 0.20) {
                        return ['celebrate', (afterT - 0.20) / 0.80, 'clap', undefined];
                    }
                    if (!isOffense && idx === poss.shooter && afterT >= 0.20) {
                        return ['dejected', (afterT - 0.20) / 0.80, 'hips', undefined];
                    }
                    if (!isOffense && boxOutSet[idx] && afterT < 0.35) {
                        return ['box_out', afterT / 0.35, 'relax', undefined];
                    }
                }
            } else {
                if (!isOffense && a.rebounder === idx) return ['rebound', u, undefined, undefined];
                if (!isOffense && boxOutSet[idx]) return ['box_out', 1, undefined, undefined];
                if (isOffense && idx === poss.shooter) {
                    if (afterT < 0.15) return [finish, 1, style, undefined];
                    const v: DejectedVariant = poss.freeThrow
                        ? 'drop'
                        : detUnit(poss.start, poss.side, poss.shooter, playerId, 'miss') < 0.5 ? 'head' : 'drop';
                    return ['dejected', (afterT - 0.15) / 0.85, v, undefined];
                }
            }
        }
        if (!isOffense && (i === releaseIdx || (hasBlock && i === blockIdx)) && boxOutSet[idx]) {
            return ['box_out', i === releaseIdx ? u : 1, undefined, undefined];
        }
        if (!isOffense && hasCloseout && i === preGatherIdx && idx === poss.shooter) {
            return ['closeout', 0.65 * u, undefined, undefined];
        }
        if (isOffense && a.pass) {
            if (idx === a.handler) return ['pass', u, a.passVariant ?? 'chest', a.passVariant === 'lob' ? (a.dribbleHand ?? 'right') : undefined];
            if (b.handler !== null && b.handler !== a.handler && idx === b.handler && u >= 0.35) {
                const catchVar: CatchVariant | undefined = poss.play === 'post_up' && i === 2 && b.handler === 4
                    ? 'post'
                    : a.passVariant === 'bounce' ? 'low'
                        : a.passVariant === 'overhead' || a.passVariant === 'lob' ? 'high'
                            : undefined;
                return ['catch', (u - 0.35) / 0.65, catchVar, undefined];
            }
        }
        if (isOffense && a.screener === idx) return ['screen', u, undefined, undefined];
        if (!isOffense && a.rebounder === idx) return ['rebound', u, undefined, undefined];
        // Fast break beat 0: rebounder secures and lowers the ball in two hands before outlet/push.
        if (isOffense && hasBall && i === 0 && poss.fastBreak) {
            return ['catch', 0.55 + 0.45 * u, 'high', undefined];
        }
        if (a.isPost && idx === a.handler) {
            if (isOffense && hasBall) return ['post', postT, undefined, a.dribbleHand ?? 'right'];
            if (!isOffense) return ['post_d', postT, undefined, a.dribbleHand ?? 'right'];
        }
        if (isOffense && hasBall) {
            return ['dribble', u, a.dribbleVariant ?? 'normal', a.dribbleHand ?? 'right'];
        }
        // Fast break transition defenders ahead of the ball backpedal in help stance facing the break.
        if (!isOffense && poss.fastBreak && i < releaseIdx - 1 && idx !== poss.shooter) {
            const defAx = dirOf(poss.side) * defPos[idx].x;
            const ballAx = dirOf(poss.side) * ball.x;
            if (defAx > ballAx - 3) {
                const d = defPos[idx];
                const m = offPos[idx];
                const mx = m.x - d.x; const mz = m.z - d.z; const ml = Math.hypot(mx, mz) || 1;
                const bx = ball.x - d.x; const bz = ball.z - d.z; const bl = Math.hypot(bx, bz) || 1;
                const fx = mx / ml + bx / bl; const fz = mz / ml + bz / bl;
                const fl = Math.hypot(fx, fz) || 1;
                const ballSide = (bz * fx - bx * fz) / (bl * fl);
                return ['help', u, undefined, ballSide >= 0 ? 'right' : 'left'];
            }
        }
        if (!isOffense && !poss.freeThrow && i >= 1 && i < releaseIdx) {
            if (holder !== null && idx === holder) {
                const dd = Math.hypot(defPos[idx].x - offPos[holder].x, defPos[idx].z - offPos[holder].z);
                if (dd < 9) {
                    const reactVar = a.dribbleVariant === 'cross' || a.dribbleVariant === 'between' ? a.dribbleVariant : undefined;
                    return ['on_ball', u, reactVar, a.dribbleHand ?? 'right'];
                }
            }
            if (idx === helpIdx) {
                const d = defPos[idx];
                const m = offPos[idx];
                // Determine which side the ball sits on relative to the bisector's anatomical right (-fz, fx).
                const mx = m.x - d.x; const mz = m.z - d.z; const ml = Math.hypot(mx, mz) || 1;
                const bx = ball.x - d.x; const bz = ball.z - d.z; const bl = Math.hypot(bx, bz) || 1;
                const fx = mx / ml + bx / bl; const fz = mz / ml + bz / bl;
                const fl = Math.hypot(fx, fz) || 1;
                const ballSide = (bz * fx - bx * fz) / (bl * fl);
                return ['help', u, undefined, ballSide >= 0 ? 'right' : 'left'];
            }
        }
        return ['idle', 0, undefined, undefined];
    };

    const build = (five: FiveOnCourt, pos: Vec2[], isOffense: boolean): PlayerState[] =>
        five.players.map((p, idx) => {
            const { x, z } = pos[idx];
            const hasBall = isOffense && holder === idx;
            const [action, actionT, variant, hand] = actionOf(idx, isOffense, hasBall, p.playerId);
            const rimAngle = Math.atan2(hoopX - x, -z);
            let rotY: number;

            if (action === 'post') {
                // Back to rim (>110 deg throughout post); start left-shoulder spin in the final 35% of beat -2.
                if (postSpinningEnd && u > 0.65) {
                    const spin1 = (u - 0.65) / 0.35;
                    rotY = wrapAngle(rimAngle - lerp(Math.PI, 2.01, spin1));
                } else {
                    rotY = wrapAngle(rimAngle - Math.PI);
                }
            } else if (
                isOffense && idx === poss.shooter && cameFromPost
                && (action === 'shot' || action === 'layup' || action === 'dunk')
            ) {
                // Finish the post spin by mid-gather (shotT = 0.2); right-hand hook points left shoulder to rim (-76 deg).
                const targetOff = style === 'hook' ? -1.32 : 0;
                if (i === releaseIdx - 1 && u < 0.5) {
                    rotY = wrapAngle(rimAngle + lerp(-2.01, targetOff, u / 0.5));
                } else {
                    rotY = wrapAngle(rimAngle + targetOff);
                }
            } else if (action === 'shot' && variant === 'hook') {
                rotY = wrapAngle(rimAngle - 1.32);
            } else if (action === 'pass' && b.handler !== null) {
                // Passer squares his torso and eyes to the receiver instead of tracking the ball.
                const recv = offPos[b.handler];
                rotY = Math.atan2(recv.x - x, recv.z - z);
            } else if (action === 'catch' && variant === 'post' && a.handler !== null) {
                // Sealing receiver on the block faces out toward the entry passer (back/side to rim).
                const passerPos = offPos[a.handler];
                rotY = Math.atan2(passerPos.x - x, passerPos.z - z);
            } else if (action === 'post_d' && a.handler !== null) {
                const postMan = offPos[a.handler];
                rotY = Math.atan2(postMan.x - x, postMan.z - z);
            } else if (action === 'block') {
                // Aim squarely at the block contact point throughout the jump so the torso finishes turning before contact.
                const tgt = hasBlock ? beats[blockIdx].ball : ball;
                rotY = Math.atan2(tgt.x - x, tgt.z - z);
            } else if (action === 'dejected' && variant === 'stuffed') {
                rotY = rimAngle;
            } else if (action === 'closeout') {
                const sh = offPos[poss.shooter];
                rotY = Math.atan2(sh.x - x, sh.z - z);
            } else if (action === 'on_ball' && holder !== null) {
                const hm = offPos[holder];
                rotY = Math.atan2(hm.x - x, hm.z - z);
            } else if (action === 'help') {
                // Open sideways stance splitting the angle between his man and the ball.
                const m = offPos[idx];
                const mx = m.x - x; const mz = m.z - z; const ml = Math.hypot(mx, mz) || 1;
                const bx = ball.x - x; const bz = ball.z - z; const bl = Math.hypot(bx, bz) || 1;
                const fx = mx / ml + bx / bl; const fz = mz / ml + bz / bl;
                rotY = Math.hypot(fx, fz) > 1e-3 ? Math.atan2(fx, fz) : Math.atan2(bx, bz);
            } else if (action === 'box_out') {
                // Back to his offensive assignment, facing out toward the glass/rim.
                const m = offPos[idx];
                const dx = x - m.x; const dz = z - m.z;
                const dl = Math.hypot(dx, dz);
                if (dl > 0.2) {
                    const hx = hoopX - x; const hz = -z; const hl = Math.hypot(hx, hz) || 1;
                    rotY = Math.atan2((dx / dl) * 0.72 + (hx / hl) * 0.28, (dz / dl) * 0.72 + (hz / hl) * 0.28);
                } else {
                    rotY = rimAngle;
                }
            } else {
                // Facing: shooters and rim-hangers stay squared to the hoop, assisted
                // point-gestures face each other, handlers face the hoop, others watch the ball.
                let face: Vec2;
                if (action === 'celebrate' && variant === 'point' && assistIdx >= 0) {
                    face = idx === poss.shooter ? offPos[assistIdx] : offPos[poss.shooter];
                } else if (
                    hasBall
                    || (isOffense && idx === poss.shooter && (action === 'shot' || action === 'layup' || action === 'dunk' || action === 'hang'))
                ) {
                    face = { x: hoopX, z: 0 };
                } else {
                    face = { x: ball.x, z: ball.z };
                }
                rotY = Math.atan2(face.x - x, face.z - z);
            }

            const state: PlayerState = {
                playerId: p.playerId,
                name: p.name,
                slot: p.slot,
                side: five.side,
                x,
                z,
                rotY,
                hasBall,
                action,
                actionT,
            };
            if (variant !== undefined) state.variant = variant;
            if (hand !== undefined) state.hand = hand;
            return state;
        });

    const offense = build(offFive, offPos, true);
    const defense = build(defFive, defPos, false);

    return {
        players: poss.side === 'home' ? [...offense, ...defense] : [...defense, ...offense],
        ball,
        possession: poss.side,
        handlerName: holder !== null ? offFive.players[holder]?.name ?? null : null,
        play: poss.play,
    };
};

export interface ContinuePossession {
    /** Exact quarter-second where the moment froze the active possession. */
    at: number;
    side: CourtSide;
    mustHave: string;
    shooterId?: string;
    play: WatchPlay;
    made: boolean;
    points: number;
    shotKind: 2 | 3;
    /** True for rim attacks (drive/cut/post/crash), false for mid-range jumpers (pullup). */
    rim?: boolean;
    /** Prefer existing dunk finish when geometry puts the shooter at the rim (Minha Carreira). */
    preferDunk?: boolean;
    assistId?: string;
}

/**
 * Continues the currently frozen possession from `r.at` into the player's
 * chosen play so the action unfolds immediately from the paused scene instead
 * of waiting for the next trip. Preserves exact player/ball coordinates at `r.at`.
 */
export const continuePossession = (
    plan: QuarterPlan, players: { [key: string]: Player }, r: ContinuePossession,
): { plan: QuarterPlan; delta: number; shotAt: number } | null => {
    const list = plan.possessions;
    const idx = list.findIndex((p) => p.start <= r.at && r.at < p.end);
    if (idx < 0) return null;
    const old = list[idx];
    if (old.side !== r.side || old.freeThrow) return null;
    if (r.at >= old.shotAt - 0.2 || old.end - r.at < 2.0) return null;
    const fives = [old.fiveHome, old.fiveAway];
    if (!fives.some((f) => f?.players.some((pl) => pl.playerId === r.mustHave))) return null;

    const five = r.side === 'home' ? old.fiveHome : old.fiveAway;
    if (!five) return null;
    const found = r.shooterId ? five.players.findIndex((pl) => pl.playerId === r.shooterId) : -1;
    const shooter = found >= 0 ? found : old.shooter;
    const scorer = five.players[shooter];

    // Snapshot the exact frozen pose at r.at so resuming never snaps any body.
    const seg = segmentAt(old.beats, r.at);
    const a = old.beats[seg];
    const b = old.beats[Math.min(seg + 1, old.beats.length - 1)];
    const u = b.t > a.t ? clampNum((r.at - a.t) / (b.t - a.t), 0, 1) : 1;
    const curOff = a.off.map((_, k) => pathAt(old.beats, seg, u, offPick(k)));
    const curDef = a.def.map((_, k) => pathAt(old.beats, seg, u, defPick(k)));
    const curHandler = a.pass ? null : a.handler;
    const curBall: Vec3 = curHandler !== null
        ? { x: curOff[curHandler].x, y: CARRY_Y, z: curOff[curHandler].z }
        : {
            x: lerp(a.ball.x, b.ball.x, u),
            y: lerp(a.ball.y, b.ball.y, u) + Math.sin(Math.PI * u) * a.arc,
            z: lerp(a.ball.z, b.ball.z, u),
        };

    const curOffA = curOff.map((v) => toAttack(r.side, v));
    const fromSpot = curOffA[shooter];
    const w = (s: Spot) => toWorld(r.side, s);

    // Choose a realistic shot spot reachable from the frozen position.
    let spot: Spot;
    if (r.shotKind === 3) {
        const fromRim = Math.hypot(HOOP_AX - fromSpot.ax, fromSpot.az);
        if (fromRim >= 23.9 || (Math.abs(fromSpot.az) >= 22.2 && fromSpot.ax >= 33)) {
            spot = fromSpot;
        } else {
            const target = THREE_SPOT[shooter];
            const travel = Math.hypot(target.ax - fromSpot.ax, target.az - fromSpot.az);
            spot = travel > MAX_CUT
                ? { ax: fromSpot.ax + ((target.ax - fromSpot.ax) * MAX_CUT) / travel, az: fromSpot.az + ((target.az - fromSpot.az) * MAX_CUT) / travel }
                : target;
            const spotRim = Math.hypot(HOOP_AX - spot.ax, spot.az);
            if (spotRim < 23.9) {
                const dx = spot.ax - HOOP_AX;
                const dz = spot.az;
                const len = Math.hypot(dx, dz) || 1;
                spot = {
                    ax: clampNum(HOOP_AX + (dx / len) * 24.4, 12, 40.5),
                    az: clampNum((dz / len) * 24.4, -22.5, 22.5),
                };
            }
        }
    } else {
        const target = r.rim === true
            ? nudge(RIM_SPOT[shooter], 0.4)
            : r.rim === false
                ? nudge(MID_SPOT[shooter], 0.8)
                : shotSpotFor(r.play, shooter, 2);
        const travel = Math.hypot(target.ax - fromSpot.ax, target.az - fromSpot.az);
        spot = travel > MAX_CUT
            ? { ax: fromSpot.ax + ((target.ax - fromSpot.ax) * MAX_CUT) / travel, az: fromSpot.az + ((target.az - fromSpot.az) * MAX_CUT) / travel }
            : target;
    }

    const rimDist = Math.hypot(HOOP_AX - spot.ax, spot.az);
    let finish: Finish = r.shotKind === 2 && rimDist < RIM_RANGE ? 'layup' : 'shot';
    if (finish === 'layup' && r.made && (r.preferDunk || Math.random() < dunkChance(players[scorer?.playerId ?? '']))) finish = 'dunk';

    const needsPass = curHandler !== null && curHandler !== shooter;
    const shooterKey = scorer?.playerId ?? old.scorerName;
    let style: ShotStyle;
    if (finish === 'shot') {
        if (r.play === 'post_up' && r.shotKind === 2) style = rimDist < 12 ? 'hook' : 'turnaround';
        else if (!needsPass && spot.ax < fromSpot.ax - 1.2) style = 'step_back';
        else style = needsPass ? 'catch_shoot' : 'pull_up';
    } else if (finish === 'layup') {
        if (rimDist >= 6.3) style = 'floater';
        else style = (Math.abs(spot.az) >= 0.5 ? spot.az : fromSpot.az) <= 0 ? 'right' : 'left';
    } else {
        style = detUnit(old.start, r.side, shooter, shooterKey, 'contDunk') < 0.5 ? 'two_hand' : 'one_hand';
    }

    const rem = old.end - r.at;
    const gatherT = r.at + rem * (needsPass ? 0.30 : 0.36);
    const releaseT = r.at + rem * 0.56;
    const shotAt = r.at + rem * 0.80;

    const gatherOffA = place(curOffA, { [shooter]: spot });
    const gatherDefA = place(guard(gatherOffA, shooter), { [shooter]: closeout(spot, finish !== 'shot') });
    const gatherOffW = gatherOffA.map(w);
    const gatherDefW = gatherDefA.map(w);

    const prefix = old.beats.filter((bt) => bt.t < r.at - 0.02);
    const resumeBeat: Beat = {
        t: r.at,
        off: curOff,
        def: curDef,
        ball: curBall,
        handler: curHandler,
        arc: 0,
    };
    if (needsPass && curHandler !== null) {
        const passDist = Math.hypot(gatherOffW[shooter].x - curOff[curHandler].x, gatherOffW[shooter].z - curOff[curHandler].z);
        resumeBeat.pass = true;
        resumeBeat.passVariant = passDist > 22
            ? 'overhead'
            : defenderInPassLane(curOff[curHandler], gatherOffW[shooter], curDef) ? 'bounce' : 'chest';
        resumeBeat.arc = resumeBeat.passVariant === 'overhead' ? 2.4 : 1.2;
        resumeBeat.real = passReal(passDist);
    } else if (curHandler === shooter) {
        resumeBeat.dribbleVariant = r.play === 'iso' ? 'cross' : 'normal';
        resumeBeat.dribbleHand = 'right';
    }

    const gatherBeat: Beat = {
        t: gatherT,
        off: gatherOffW,
        def: gatherDefW,
        ball: { x: gatherOffW[shooter].x, y: CARRY_Y, z: gatherOffW[shooter].z },
        handler: shooter,
        arc: 0,
        real: gatherReal(finish, false),
    };

    const hoop: Vec3 = { x: dirOf(r.side) * HOOP_AX, y: RIM_Y, z: 0 };
    const shooterAt = gatherOffW[shooter];
    const flightDist = Math.hypot(hoop.x - shooterAt.x, hoop.z - shooterAt.z);
    const releaseBeat: Beat = {
        t: releaseT,
        off: gatherOffW,
        def: gatherDefW,
        ball: { x: shooterAt.x, y: RELEASE[finish].y, z: shooterAt.z },
        handler: null,
        arc: RELEASE[finish].arc(flightDist),
        release: true,
        real: flightReal(finish, flightDist),
    };

    let rimOff = gatherOffW;
    if (finish !== 'shot') {
        const dx = HOOP_AX - spot.ax;
        const dz = -spot.az;
        const len = Math.hypot(dx, dz) || 1;
        const under = Math.max(0, len - 2.2);
        const glide = w({ ax: spot.ax + (dx / len) * under, az: spot.az + (dz / len) * under });
        rimOff = gatherOffW.map((p, i) => (i === shooter ? glide : p));
    }

    const tailBeats: Beat[] = [];
    if (r.made) {
        tailBeats.push({ t: shotAt, off: rimOff, def: gatherDefW, ball: hoop, handler: null, arc: 0 });
        const endBall = madeDrop(r.side, (old.end - shotAt) / NET_RATE);
        tailBeats.push({ t: old.end, off: rimOff, def: gatherDefW, ball: endBall, handler: null, arc: 0 });
    } else {
        const dx = shooterAt.x - hoop.x;
        const dz = shooterAt.z - hoop.z;
        const len = Math.hypot(dx, dz) || 1;
        const front = Math.random() < 0.55 ? 0.62 : -0.62;
        const rimBall: Vec3 = {
            x: hoop.x + (dx / len) * front,
            y: RIM_Y + 0.25,
            z: hoop.z + (dz / len) * front + (Math.random() - 0.5) * 0.5,
        };
        const rv = Math.random();
        const rebounder = rv < 0.5 ? 4 : rv < 0.8 ? 3 : Math.floor(Math.random() * 3);
        const angle = (Math.random() - 0.5) * 2.2;
        const out = 4.5 + Math.random() * 6;
        const carom: Spot = { ax: HOOP_AX - Math.cos(angle) * out, az: Math.sin(angle) * out };
        const c = w(carom);
        const boxOut = (p: Vec2, frac: number): Vec2 => ({ x: p.x + (c.x - p.x) * frac, z: p.z + (c.z - p.z) * frac });
        const defRim = gatherDefW.map((p, i) => (i === rebounder ? boxOut(p, 0.6) : p));
        const defEnd = gatherDefW.map((p, i) => (i === rebounder ? c : p));
        const crasher = shooter === 4 ? 3 : 4;
        const crashSpot = w({ ax: carom.ax + 2, az: carom.az + (carom.az >= 0 ? -2 : 2) });
        const crash = (p: Vec2, frac: number): Vec2 => ({ x: p.x + (crashSpot.x - p.x) * frac, z: p.z + (crashSpot.z - p.z) * frac });
        const offRim = rimOff.map((p, i) => (i === crasher ? crash(p, 0.5) : p));
        const offEnd = rimOff.map((p, i) => (i === crasher ? crash(p, 0.75) : p));
        tailBeats.push({ t: shotAt, off: offRim, def: defRim, ball: rimBall, handler: null, arc: 2.8, rebounder });
        tailBeats.push({ t: old.end, off: offEnd, def: defEnd, ball: { x: c.x, y: 8.6, z: c.z }, handler: null, arc: 0 });
    }

    const assist = r.made && r.assistId ? five.players.find((pl) => pl.playerId === r.assistId) : undefined;
    const poss: Possession = {
        side: old.side,
        start: old.start,
        end: old.end,
        play: r.play,
        made: r.made,
        points: r.made ? r.points : 0,
        shooter,
        passer: needsPass ? curHandler : null,
        scorerName: scorer?.name ?? old.scorerName,
        assistName: assist && assist.playerId !== scorer?.playerId ? assist.name : null,
        shotAt,
        beats: [...prefix, resumeBeat, gatherBeat, releaseBeat, ...tailBeats],
        finish,
        style,
        shotKind: r.shotKind,
        fiveHome: old.fiveHome,
        fiveAway: old.fiveAway,
        energy: old.energy,
    };

    const possessions = [...list];
    possessions[idx] = poss;
    refreshFollowingTrip(possessions, idx);
    stitch(possessions);
    const before = old.made ? old.points : 0;
    const after = poss.made ? poss.points : 0;
    return { plan: { ...plan, possessions }, delta: after - before, shotAt };
};
