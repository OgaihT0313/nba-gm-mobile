
import { getPlayerPositions, getPlayerAttributes, LINEUP_POSITIONS } from '../constants';
import type { Team, Player, Coach, Event, PlayoffState, PlayoffSeries, PlayoffConference, PlayInBracket, PlayoffFormat, AllStarResult, CupState, ScheduleGame, LiveTactic, WatchPlay } from '../types';
import { evaluateTradeLegality, playerValue, tradeDeadlineGame } from './tradeService';
import { onSeasonScale, sortStandings, compareStandings } from './scheduleService';
import { coachOffenseMod, coachDefenseMod } from './coachService';
import { trainerInjuryMult, trainerDurationMult, trainerLoadMult, lockerMoraleShift, lockerTraitShift } from './staffService';
import { fitForPlayoffs, settleHealth } from './healthService';
import { personalityOf, moraleTargetShift, moraleSpeed, fatigueFactor, developmentFactor, LEADER_LIFT } from './personalityService';

type CoachMap = { [key: string]: Coach };

// A starting five is one player per real position. The data carries genuine
// PG/SG/SF/PF/C (see pipeline/positions.py), so a slot's id and its eligibility
// bucket are now the same thing — `slot` keys `Team.starters` and the court
// layout (StartersCourt.tsx), `bucket` is tested against getPlayerPositions.
// They're kept as separate fields because they were distinct back when
// positions were coarse G/F/C and two slots shared one bucket.
const STARTING_SLOTS: { slot: string; bucket: Player['pos'] }[] =
    LINEUP_POSITIONS.map(pos => ({ slot: pos, bucket: pos }));

// A player's OVR adjusted for a temporary hot/slump status effect, used to
// decide whether a bench player has actually overtaken a starter right now.
const effectiveOvr = (team: Team, pId: string, players: { [key: string]: Player }): number => {
    const effect = team.playerStatusEffects?.[pId];
    // Team.favor: a career player's standing with his coach (services/career).
    return players[pId].ovr + (effect ? effect.ovrChange : 0) + (team.favor?.[pId] ?? 0);
};

export interface LineupSlot {
    pos: string; // slot id, e.g. 'PG' — unique, used to key Team.starters / court layout
    bucket: string; // eligibility position, e.g. 'PG' — used for display + candidate filtering
    playerId: string | null;
    designatedId?: string;
    isSubstitute: boolean;
}

// A slumping starter only gets benched once a same-position player is
// clearly better, not on a coin-flip, so the lineup doesn't flip-flop over a
// single point of random fluctuation.
const SLUMP_OVERRIDE_MARGIN = 3;

// Resolves who actually plays each starting slot right now. `team.starters`
// is the GM's fixed pick per position and the sim RESPECTS IT: a designated
// starter always plays their assigned slot when available. Two things —
// and only two — can bench them: (1) they're injured/suspended/traded away,
// or (2) they're in a real slump (an active negative status effect) AND a
// same-position bench player's effective OVR has clearly overtaken them.
//
// Crucially, designated starters are RESERVED to their slot up front (pass 1)
// before any slot is filled, so a higher-OVR multi-position player the GM
// pinned elsewhere (e.g. Luka at SF) can't be sucked into an earlier slot
// (PG) just because he's eligible and better there. Without this reservation,
// the position loop would greedily grab him at the first slot he qualifies
// for and leave his real assigned slot to someone else — the exact reason the
// GM's lineup used to not "stick".
//
// Recomputed fresh every call (nothing is mutated), so a slump/injury sub
// reverts automatically once the starter is healthy/hot again. A position with
// no eligible player at all (thin roster) resolves to `playerId: null` and is
// simply skipped upstream.
// --- TANKING ---
// How many players a tanking team sits. Two is deliberately small: the point is
// to remove the players who actually win games, not to forfeit. A bad team's
// third-best player is already replacement level, so sitting more would flatten
// every tanking team onto the same floor instead of leaving the bottom of the
// league ordered by how much talent each one still has.
const TANK_SHUTDOWN_COUNT = 2;

/**
 * The players a tanking team has shut down for the rest of the season — its
 * best ones, by definition. Real tanking is not "try less"; it is resting the
 * veterans who win you games you would rather lose, and handing their minutes
 * to whoever is behind them.
 *
 * Nothing else has to change for that to have a real payoff: minutes are what
 * `runPlayerProgression` reads as development opportunity, so the young players
 * absorbing these minutes genuinely improve over the offseason. Tanking costs
 * wins and buys both draft position and development, the way it should.
 *
 * Returns an empty set for any team that is not tanking, so every caller can
 * ask unconditionally.
 */
const shutDownIds = (team: Team, players: { [key: string]: Player }): Set<string> => {
    if (!team.tanking) return new Set();
    const healthy = team.roster.filter(pId => !team.playerAbsences?.[pId] && !!players[pId]);
    // Never shut down so many that the rotation cannot be filled — a tanking
    // team still has to put five players on the floor.
    const budget = Math.min(TANK_SHUTDOWN_COUNT, Math.max(0, healthy.length - ROTATION_MIN));
    if (budget <= 0) return new Set();
    return new Set(
        [...healthy]
            .sort((a, b) => (players[b]?.ovr ?? 0) - (players[a]?.ovr ?? 0))
            .slice(0, budget),
    );
};

/**
 * Conference position at which a CPU team stops trying, evaluated once at the
 * trade deadline. 13th of 15 leaves the three teams per conference that are
 * genuinely out of it — the play-in already reaches down to 10th, so 11th and
 * 12th still have something to play for and keep playing for it.
 */
const TANK_RANK_CUTOFF = 13;

/**
 * Decide, once, which CPU teams are playing for draft position. Called at the
 * trade deadline (see seasonRunner) — the same moment a real front office
 * either buys or sells, and late enough that the standings mean something.
 *
 * This exists because the league's bottom would not sink on its own. Measured
 * over 30 seasons, the sim produced 0.3 teams a year under 20 wins against a
 * real NBA figure of 1-3, and the worst record averaged 22 where real tankers
 * reach 14. That gap was never a variance problem — it was a missing decision.
 * Real teams are that bad because they CHOOSE to be, and nothing in the engine
 * chose anything.
 *
 * Mutates in place: sortStandings returns the same team objects in a new array,
 * and the caller has already deep-cloned the league for this tick.
 */
export const decideTanking = (teams: Team[], schedule: ScheduleGame[], userTeamId: string): void => {
    (['East', 'West'] as const).forEach(conf => {
        const ranked = sortStandings(teams.filter(t => t.conference === conf), schedule);
        ranked.forEach((team, i) => {
            // SKIP the user's team, never assign false to it. Tanking is a GM
            // decision and the user is the GM; since the deadline-stance
            // decision fires three games BEFORE this runs, writing `false` here
            // would silently undo a teardown the player had just chosen.
            if (team.id === userTeamId) return;
            team.tanking = i + 1 >= TANK_RANK_CUTOFF;
        });
    });
};

const getLineup = (team: Team, players: { [key: string]: Player }): { slots: LineupSlot[]; usedIds: Set<string> } => {
    const resting = shutDownIds(team, players);
    const available = team.roster.filter(pId => !team.playerAbsences?.[pId] && !!players[pId] && !resting.has(pId));
    const availableSet = new Set(available);

    // Pass 1: reserve each available designated starter to its own slot so the
    // fill logic below can never steal a GM-pinned player into another slot.
    const reservedByPos = new Map<string, string>();
    const reservedIds = new Set<string>();
    STARTING_SLOTS.forEach(({ slot: pos, bucket }) => {
        const designatedId = team.starters?.[pos];
        if (
            designatedId &&
            availableSet.has(designatedId) &&
            !reservedIds.has(designatedId) &&
            getPlayerPositions(players[designatedId]).includes(bucket)
        ) {
            reservedByPos.set(pos, designatedId);
            reservedIds.add(designatedId);
        }
    });

    // Bench pool for filling non-reserved slots — excludes every reserved
    // starter so they stay locked to their assigned position.
    const remaining = new Set(available.filter(pId => !reservedIds.has(pId)));
    const resolved = new Map<string, LineupSlot>();

    // Pass 2 fills the remaining slots SCARCEST FIRST, re-measured after every
    // assignment, rather than in court order. With real positions a roster can
    // have exactly one player eligible somewhere — Boston's only PF-eligible
    // player is Tatum, who is PF/SF — and filling in court order would spend
    // him at SF and leave PF empty, i.e. a four-man starting five. Taking the
    // most-constrained slot first hands him to PF and lets a deeper position
    // absorb the loss. Verified across all 30 rosters: court order leaves one
    // hole, scarcest-first leaves none. Reserved slots are resolved first since
    // they're already decided and shrink nobody's candidate pool.
    const eligibleFor = (bucket: string) =>
        [...remaining].filter(pId => getPlayerPositions(players[pId]).includes(bucket));

    const pending = [...STARTING_SLOTS];
    while (pending.length) {
        const next = pending.reduce((scarcest, candidate) => {
            const rank = ({ slot, bucket }: typeof candidate) =>
                reservedByPos.has(slot) ? -1 : eligibleFor(bucket).length;
            return rank(candidate) < rank(scarcest) ? candidate : scarcest;
        });
        pending.splice(pending.indexOf(next), 1);
        const { slot: pos, bucket } = next;

        const designatedId = team.starters?.[pos];
        const reservedId = reservedByPos.get(pos);

        const eligible = eligibleFor(bucket);
        const bestEligible = eligible.length
            ? eligible.reduce((best, pId) =>
                  effectiveOvr(team, pId, players) > effectiveOvr(team, best, players) ? pId : best)
            : null;

        if (reservedId) {
            // GM's pick is here and available. Keep them unless they're in a
            // real slump (active negative status effect) and a same-position
            // bench player has clearly overtaken their effective OVR.
            const effect = team.playerStatusEffects?.[reservedId];
            const isSlumping = !!effect && effect.ovrChange < 0;
            if (
                isSlumping &&
                bestEligible &&
                effectiveOvr(team, bestEligible, players) - effectiveOvr(team, reservedId, players) >= SLUMP_OVERRIDE_MARGIN
            ) {
                resolved.set(pos, { pos, bucket, playerId: bestEligible, designatedId, isSubstitute: true });
                remaining.delete(bestEligible); // reservedId falls to the bench (via usedIds in getTeamRotation)
            } else {
                resolved.set(pos, { pos, bucket, playerId: reservedId, designatedId, isSubstitute: false });
            }
            continue;
        }

        // No available GM pick for this slot: either none was set, or the
        // designated starter is injured/suspended/traded/off-position. Fill by
        // best available; flag as a substitute only if the GM did pick someone.
        if (!bestEligible) {
            resolved.set(pos, { pos, bucket, playerId: null, designatedId, isSubstitute: false });
            continue;
        }
        resolved.set(pos, { pos, bucket, playerId: bestEligible, designatedId, isSubstitute: !!designatedId });
        remaining.delete(bestEligible);
    }

    // Emitted in court order regardless of the fill order above, since the
    // court layout and the rotation both read this array positionally.
    const slots = STARTING_SLOTS.map(({ slot }) => resolved.get(slot)!).filter(Boolean);
    const usedIds = new Set(slots.map(s => s.playerId).filter((id): id is string => !!id));
    return { slots, usedIds };
};

// Picks the rotation (default 8) a team actually plays: the resolved
// starting five (see getLineup) plus the best remaining players by OVR
// regardless of position filling any bench spots left.
const getTeamRotation = (team: Team, players: { [key: string]: Player }, size: number = DEFAULT_ROTATION_SIZE): string[] => {
    const { slots, usedIds } = getLineup(team, players);
    const starters = slots.map(s => s.playerId).filter((id): id is string => !!id);

    // The shut-down filter has to be repeated here: getLineup excluded them from
    // the STARTERS, which leaves them out of usedIds, so without this they would
    // walk straight back in as the first names off the bench.
    const resting = shutDownIds(team, players);
    const bench = team.roster
        .filter(pId => !team.playerAbsences?.[pId] && !!players[pId] && !usedIds.has(pId) && !resting.has(pId))
        .sort((a, b) => effectiveOvr(team, b, players) - effectiveOvr(team, a, players));

    return [...starters, ...bench].slice(0, size);
};

// How deep a team's real rotation runs — user-tunable via Team.rotationSize
// (a single stepper in MyTeamHub, not a per-player minutes slider — mobile
// scope, same call as the draft-pick protection toggle in Fase C). Bounded so
// it never drops below the 8 that keep a bench functional or climbs past what
// the minutes curve below can sensibly spread across.
export const ROTATION_MIN = 8;
export const ROTATION_MAX = 12;
export const DEFAULT_ROTATION_SIZE = 10;
const rotationSize = (team: Team): number =>
    Math.round(clampMod(team.rotationSize ?? DEFAULT_ROTATION_SIZE, ROTATION_MIN, ROTATION_MAX));

// Minutes weighting by rotation slot: starters play the most, bench tapers
// off. Shared by getGameRatings (a team's rating should reflect who actually
// plays the most, not a flat average across the rotation) and recordGameStats
// (box-score minutes) — both read the same weights so "who plays" and "who
// the sim thinks is good" never disagree.
//
// The numbers ARE a real NBA minutes distribution, divided by 6:
// 36/34/32/30/28 for the starters, then 24/20/16/12/8 off the bench. That
// matters because TEAM_MINUTES (240) is split proportionally to them — the
// old curve was steep enough that an 8-man rotation handed its best player
// 43.8 mpg, which nobody in the modern NBA plays (measured; see
// scripts/diagnose_season.ts). A 10-man rotation on this curve lands the
// leader at ~36.
const ROTATION_WEIGHTS = [6.0, 5.67, 5.33, 5.0, 4.67, 4.0, 3.33, 2.67, 2.0, 1.33, 0.9, 0.6];

// A player flagged for load management (Team.loadManagedIds) gets a lighter
// share of his slot's minutes — that's the whole point of flagging him — and
// since injury risk and load buildup below both read off actual minutes
// weight, the reduced exposure and slower fatigue accrual fall out for free.
const LOAD_MANAGED_FACTOR = 0.6;

export const getRotationWeights = (team: Team, players: { [key: string]: Player }): { ids: string[]; weights: number[] } => {
    const rotation = getTeamRotation(team, players, rotationSize(team));
    // The starters arrive in court order (PG..C). Handing out the curve in
    // that order gave every center the fifth share, 28 minutes: Jokić 28.2
    // (real 34.8), Embiid and Wembanyama 28. Minutes follow quality instead;
    // only the starters are re-sorted, the bench already is.
    const starters = rotation.slice(0, 5)
        .sort((a, b) => effectiveOvr(team, b, players) - effectiveOvr(team, a, players));
    const ids = [...starters, ...rotation.slice(5)];
    const weights = ids.map((pId, i) => {
        const base = ROTATION_WEIGHTS[i] ?? 0.5;
        return team.loadManagedIds?.includes(pId) ? base * LOAD_MANAGED_FACTOR : base;
    });
    return { ids, weights };
};

const getGameRatings = (team: Team, players: { [key: string]: Player }) => {
    const { ids, weights } = getRotationWeights(team, players);
    let offense = 0;
    let defense = 0;
    let totalWeight = 0;

    ids.forEach((pId, i) => {
        const player = players[pId];
        if (!player) return;
        const w = weights[i];

        let tempOff = player.off;
        let tempDef = player.def;

        if (team.playerStatusEffects && team.playerStatusEffects[pId]) {
            const effect = team.playerStatusEffects[pId];
            const ovrChange = effect.ovrChange;
            // Apply the change proportionally to off and def
            tempOff += Math.round(ovrChange * (player.off / player.ovr));
            tempDef += Math.round(ovrChange * (player.def / player.ovr));
        }

        // Rolled twice, not once: a player can have a hot shooting night while
        // still getting cooked defensively. Sharing one draw made every good
        // night a two-way night, which is not how a basketball game reads.
        offense += (tempOff + (Math.random() * 6 - 3)) * w;
        defense += (tempDef + (Math.random() * 6 - 3)) * w;
        totalWeight += w;
    });

    if (totalWeight === 0) return { offense: 70, defense: 70 };

    return {
        offense: offense / totalWeight,
        defense: defense / totalWeight,
    };
};

// Aggregate attribute signals for a team's actual rotation, used to layer
// realistic team-construction effects on top of the raw off/def averages:
// spacing (avg shooting), on-ball creation (the single best playmaker — a
// team with no real creator generates less), rim protection (the best interior
// defender suppresses opponent scoring), and rebounding (a possession edge).
interface TeamProfile {
    shooting: number;
    playmaking: number; // best creator on the floor
    interiorD: number;  // best rim protector on the floor
    rebounding: number;
}

const getTeamProfile = (team: Team, players: { [key: string]: Player }): TeamProfile => {
    const rotation = getTeamRotation(team, players, rotationSize(team)).map(pId => players[pId]).filter(Boolean);
    if (rotation.length === 0) return { shooting: 72, playmaking: 72, interiorD: 72, rebounding: 72 };

    let shootingSum = 0;
    let reboundingSum = 0;
    let bestPlaymaking = 0;
    let bestInteriorD = 0;
    rotation.forEach(p => {
        const a = getPlayerAttributes(p);
        shootingSum += a.shooting;
        reboundingSum += a.rebounding;
        if (a.playmaking > bestPlaymaking) bestPlaymaking = a.playmaking;
        if (a.interiorD > bestInteriorD) bestInteriorD = a.interiorD;
    });

    return {
        shooting: shootingSum / rotation.length,
        playmaking: bestPlaymaking,
        interiorD: bestInteriorD,
        rebounding: reboundingSum / rotation.length,
    };
};

const clampMod = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));

/**
 * A standard normal draw (mean 0, sd 1), by the Irwin-Hall route: three
 * uniforms sum to a distribution with sd 0.5, so doubling it lands on 1.
 *
 * Cheaper than Box-Muller and, unlike a true normal, naturally bounded at ±3sd
 * — which is what we want for a basketball score. Every score in the sim is
 * shaped by this rather than by `Math.random()` directly: a uniform gives a
 * flat-topped distribution where a 30-point night is exactly as likely as an
 * average one, right up to a hard edge where it becomes impossible.
 */
const gauss = (): number => (Math.random() + Math.random() + Math.random() - 1.5) * 2;

// --- MORALE / CHEMISTRY ---
// What an unset morale reads as. It is undefined until the sim first touches
// it -- every player of a new save, a fresh draft pick or signing -- and this
// is where he starts, NOT where a content player lives: measured over full
// seasons (2026-10-25), the league settles at ~50 within ten days and stays
// there (a starter on a .500 team targets ~58). So a new save opens
// euphoric for a week, and a newcomer arrives above the room.
const DEFAULT_MORALE = 70;
/**
 * Morale at which a good player stops putting up with his situation and asks
 * out. Read by decisionService, which raises the decision when a player crosses
 * it — one threshold, one place.
 */
export const TRADE_REQUEST_MORALE = 25;
const getMorale = (p: Player): number => p.morale ?? DEFAULT_MORALE;

// A fresh player sits at 0 (no accumulated fatigue); load is undefined until
// recordGameStats first touches it.
const getLoad = (p: Player): number => p.load ?? 0;

// Injury risk rises with age, minutes load (roster is OVR-sorted, so a low
// index is a rotation regular logging heavy minutes → more exposure — the
// thresholds scale with the team's own rotationSize so a tighter rotation
// correctly reads its 6th man as a bigger workload than a 10-deep one would),
// and now also with *accumulated* fatigue (up to +60% at max load) — this is
// what makes load management a real lever: keeping a player's load down
// measurably lowers his odds of getting hurt, not just his minutes. Used to
// weight which player gets hurt, so it's usually a key piece or an aging vet —
// that's what gives an injury real narrative weight instead of hitting a random
// end-of-bench name.
const injuryRisk = (p: Player, idx: number, rotSize: number): number => {
    const ageFactor = 1 + Math.max(0, p.age - 28) * 0.12;
    const loadFactor = idx < 5 ? 1.5 : idx < rotSize ? 1.2 : idx < rotSize + 2 ? 0.8 : 0.4;
    // The workhorse carries load without it turning into a hamstring; see
    // personalityService.fatigueFactor. This is the one archetype that touches
    // availability, which is the scarcest resource in the game now that
    // injuries land at a realistic rate.
    const fatigue = 1 + (clampMod(getLoad(p), 0, 100) / 100) * 0.6 * fatigueFactor(p);
    return ageFactor * loadFactor * fatigue;
};

// Odds that a given team picks up a new injury on a given night.
//
// Lowered from 0.15 after play-testing on device: one user season had the same
// starter go down three separate times. Measured, that was not bad luck -- at
// 0.15, 4.7% of a team's top five got hurt 3+ times in a season, which is a
// one-in-four chance of it happening to SOMEBODY on your roster every year, and
// rotation players averaged 60.9 games played against the real NBA's ~68. The
// rate was simply too high and the diagnostic band's floor had been hiding it.
// At 0.11 the 3+ case falls to 1.7% and games played rise to ~64.
//
// Still deliberately high enough that depth, load management and "who is
// healthy in May" decide seasons -- it used to be ~1.6 injuries a year for the
// entire league, which made all three of those decorative.
const INJURY_CHANCE_PER_TEAM = 0.11;

// What makes an injury NEWS rather than just roster bookkeeping.
//
// rollInjury has three tiers of its own -- 2-5 games (minor), 6-14, 18-35 --
// and these thresholds are read off them rather than invented. A two-game tweak
// to your eleventh man changes nothing you would act on, and at a realistic
// injury rate those tweaks alone were enough to crowd the feed: a full measured
// season left the 27-slot buffer holding 19 injuries against 4 trades and 4
// everything-else. The absences all still apply; the roster screens are where
// you read them.
const NEWSWORTHY_ABSENCE = 6;  // "estiramento" or worse, on your own roster
const STAR_OVR = 88;           // top ~5% of the league, for injuries elsewhere

// Severity tier for a new injury: most are minor, a rare few are season-altering,
// and older players skew slightly more severe. Returns games missed + a label.
const rollInjury = (age: number): { duration: number; label: string } => {
    const r = Math.random() - Math.max(0, age - 30) * 0.015;
    if (r < 0.55) return { duration: 2 + Math.floor(Math.random() * 4), label: 'uma lesão leve' };          // 2-5
    if (r < 0.88) return { duration: 6 + Math.floor(Math.random() * 9), label: 'um estiramento muscular' }; // 6-14
    return { duration: 18 + Math.floor(Math.random() * 18), label: 'uma lesão grave' };                     // 18-35
};

// Weighted random index into a weights array (higher weight = likelier).
const weightedIndex = (weights: number[]): number => {
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return Math.floor(Math.random() * weights.length);
    let r = Math.random() * total;
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return i; }
    return weights.length - 1;
};

// Team chemistry = average morale of the available top-8 rotation. Drives a
// small game modifier (a happy locker room overperforms its raw talent a little,
// a fractured one underperforms), on the same modest scale as momentum.
const teamChemistry = (team: Team, players: { [key: string]: Player }): number => {
    const rotation = team.roster
        .filter(id => !team.playerAbsences?.[id] && players[id])
        .slice(0, rotationSize(team));
    if (rotation.length === 0) return DEFAULT_MORALE;
    return rotation.reduce((s, id) => s + getMorale(players[id]), 0) / rotation.length;
};

// Nudge every player's morale a step toward the target their situation implies,
// once per simulated day. Targets are set by: team record, role (starters happy,
// buried players unhappy — read off the real lineup and rotation, below), a
// penalty for a good player benched or a star stuck on a losing team,
// and the current hot/slump mood. Mutates `players` in place. The trade request
// a player makes when it drops too far is raised by decisionService.
const updateMorale = (
    teams: Team[],
    players: { [key: string]: Player },
): void => {
    teams.forEach(team => {
        const gp = (team.wins || 0) + (team.losses || 0);
        const winPct = gp ? (team.wins || 0) / gp : 0.5;
        const size = rotationSize(team);
        // A leader steadies the room. Counted once for the whole team rather
        // than per pair, and capped at two, because three captains is not three
        // times the effect -- it is a coincidence of the roster.
        const leaderIds = getTeamRotation(team, players, size)
            .filter(id => players[id] && personalityOf(players[id]).id === 'lider');
        const lockerShift = lockerMoraleShift(team);
        // His role is where the coach actually plays him -- the starting five
        // the GM pinned, then the rotation -- not his rank by OVR. Reading the
        // OVR rank meant a promise of minutes or a promoted kid changed nothing
        // for anybody's mood, and the starter who lost his job never minded.
        // Read as if nobody were out: an injury is not a demotion, and neither
        // is being shut down for the lottery (a front-office call, not his).
        const roleOrder = getTeamRotation({ ...team, playerAbsences: {}, tanking: false }, players, size);
        const inRotation = new Set(roleOrder);
        const roleIdx = new Map([
            ...roleOrder,
            ...team.roster.filter(id => !inRotation.has(id))
                .sort((a, b) => (players[b]?.ovr ?? 0) - (players[a]?.ovr ?? 0)),
        ].map((id, i) => [id, i] as const));
        team.roster.forEach(id => {
            const p = players[id];
            if (!p) return;
            const idx = roleIdx.get(id) ?? team.roster.length;
            let target = 50 + (winPct - 0.5) * 60; // ~20 (winless) .. ~80 (undefeated)
            if (idx < 5) target += 8;             // starter
            else if (idx < size) target += 3;     // rotation
            else if (idx >= size + 2) target -= 15; // deep bench / out of the rotation
            if (p.ovr >= 80 && idx >= size) target -= 12; // a good player buried
            // A star wasting his prime. Scaled by HOW bad it is rather than a
            // flat step at .400, because a flat -10 could never take anyone
            // below the give-up line: measured across 10 seasons, the lowest
            // morale any 78+ player reached was 32, and the unhappiest were
            // always a bad team's two BEST players -- index 0 and 1 on a 23-59
            // roster, sitting at 34. Which is the right story (the trade demand
            // in real basketball is a star on a loser, not a buried reserve);
            // the penalty just was not strong enough to tell it. At .25 this
            // takes a star to ~21 and the demand finally lands.
            if (p.ovr >= 82 && winPct < 0.45) target -= (0.45 - winPct) * 110;
            const eff = team.playerStatusEffects?.[id];
            if (eff?.type === 'hot') target += 6;
            if (eff?.type === 'slump') target -= 6;
            // Personality, last: what he is unhappy ABOUT (the star cares about
            // the record, not the role) and who is in the room with him.
            target += moraleTargetShift(p, winPct);
            // Every leader in the room but himself. Excluding him from his own
            // effect is right — he is the one carrying it — but excluding him
            // from OTHER leaders' too left captains with the lowest morale in
            // the league (measured: 46.4 against a 52 average), which is an
            // artefact and not a character trait.
            target += LEADER_LIFT * Math.min(1, leaderIds.filter(id => id !== p.id).length);
            // The assistente de vestiário: the whole room, ±2 around a 3, and
            // his trait on the two personalities it is about (±3).
            target += lockerShift + lockerTraitShift(team, personalityOf(p).id);
            target = clampMod(target, 5, 98);

            const cur = getMorale(p);
            // The volatile player travels twice as fast, in both directions.
            const next = clampMod(Math.round(cur + (target - cur) * moraleSpeed(p)), 0, 100);
            p.morale = next;

            // The demand itself is no longer raised here. It is a DECISION now
            // (see services/decisionService.ts, which watches morale cross
            // TRADE_REQUEST_MORALE), because a star asking out is the most
            // dramatic thing a GM faces and it used to be one line in a 50-slot
            // feed that renders six.
            //
            // It also never actually fired. The old test required a ROTATION
            // player (idx <= size) below 25, but a rotation player's morale
            // TARGET bottoms out at ~25 on its own -- 50 + (winPct-0.5)*60 on a
            // 20%-win team is 32, +3 for the rotation, -10 for a star wasting
            // his prime -- and morale converges asymptotically toward the
            // target, so it approaches 25 and never crosses. Measured: 0.0
            // requests per season. The players who DO get that unhappy are the
            // ones the penalties below are written for: good players buried out
            // of the rotation. Gating the demand on being IN the rotation
            // excluded exactly the people who would make it.
        });
    });
};

// Everything simulateGame needs to know BEFORE a possession is played: ratings,
// construction/chemistry/coach modifiers, style-driven base pace, home court
// and momentum, folded into one expected-points figure per side. Factored out
// of simulateGame so the live-game quarter engine (simulateQuarter below) can
// compute the same full-game expectation once and split it across quarters,
// Detects whether this league's off/def ratings live on the full 60-99 scale
// aligned with ovr (stars have gap ~0-4) versus the legacy compressed 70-88
// era/save scale (stars have gap ~11-13). Keeps both the live league and all
// 41 historical eras calibrated to the same real NBA win/score distribution.
const isAlignedOffDefScale = (players: { [key: string]: Player }): boolean => {
    let gapSum = 0;
    let count = 0;
    for (const id in players) {
        const p = players[id];
        if (!p || p.retired || p.prospect || p.ovr < 85) continue;
        gapSum += p.ovr - (p.off + p.def) * 0.5;
        count++;
    }
    return count > 0 ? (gapSum / count) < 6.5 : true;
};

// The same answer, once per player map instead of once per game: the loop
// above walks every player who ever played, retired ones included (966 after
// 12 seasons), and a day of games used to walk it fifteen times over the very
// same map. Keyed by the map object: the runner hands every game of the day
// the same one, and ratings never change inside a map once games read it
// (progression writes ovr/off/def only into its own fresh copy, before
// anything prices a game with it, and asks the uncached version).
const alignedScaleCache = new WeakMap<object, boolean>();
const isAlignedOffDefScaleCached = (players: { [key: string]: Player }): boolean => {
    let aligned = alignedScaleCache.get(players);
    if (aligned === undefined) {
        aligned = isAlignedOffDefScale(players);
        alignedScaleCache.set(players, aligned);
    }
    return aligned;
};

// instead of re-deriving a second, drifting copy of this formula.
export const computeExpectedPoints = (
    // `null` is a neutral floor (the Cup's semifinal and final): nobody is home.
    teamA: Team, teamB: Team, players: { [key: string]: Player }, coaches: CoachMap, isAHome: boolean | null,
): { expectedPointsA: number; expectedPointsB: number } => {
    const ratingsA = getGameRatings(teamA, players);
    const ratingsB = getGameRatings(teamB, players);
    const profileA = getTeamProfile(teamA, players);
    const profileB = getTeamProfile(teamB, players);

    // Coach effect: each side's own offense coaching lifts its scoring, and the
    // opponent's defense coaching cuts into it — same "attacker minus defender"
    // shape as the raw offense/defense ratings above, just on a much smaller,
    // fit-scaled scale (see coachOffenseMod/coachDefenseMod).
    const coachA = teamA.coachId ? coaches[teamA.coachId] : undefined;
    const coachB = teamB.coachId ? coaches[teamB.coachId] : undefined;
    const coachOffA = coachOffenseMod(coachA, teamA);
    const coachDefA = coachDefenseMod(coachA, teamA);
    const coachOffB = coachOffenseMod(coachB, teamB);
    const coachDefB = coachDefenseMod(coachB, teamB);

    // Team-construction modifiers (in points), bounded so they add texture
    // without overriding raw talent. offenseMod(X, defenderProfile) rewards X's
    // spacing/creation and is suppressed by the defender's rim protection; a
    // rebounding edge is a small possession bonus.
    const offenseMod = (attacker: TeamProfile, defender: TeamProfile): number => {
        const spacing = clampMod((attacker.shooting - 76) * 0.15, -3, 3);
        const creation = clampMod((attacker.playmaking - 82) * 0.20, -4, 2);
        const rimProtection = clampMod((defender.interiorD - 78) * 0.15, -2, 4);
        const reboundEdge = clampMod((attacker.rebounding - defender.rebounding) * 0.10, -2, 2);
        return spacing + creation - rimProtection + reboundEdge;
    };
    const attrModA = 0.35 * offenseMod(profileA, profileB);
    const attrModB = 0.35 * offenseMod(profileB, profileA);

    // Locker-room chemistry: a happy rotation gets a small lift, a disgruntled
    // one a small drag — bounded to ±3 points, the same texture-not-talent
    // scale as the construction modifiers above. The 65 is above where the
    // league actually sits (team chemistry ~56, measured 2026-10-25), so the
    // average team plays at about -1 point: both sides of every game pay it,
    // which leaves who wins untouched, and the league's scoring was calibrated
    // with it in (diagnose_season). Only the spread around ~56 (sd ~1.3 pts)
    // separates teams. Re-centring it would add ~1 point to every team's
    // night and needs the scoring recalibrated with it.
    const chemModA = clampMod((teamChemistry(teamA, players) - 65) * 0.12, -3, 3);
    const chemModB = clampMod((teamChemistry(teamB, players) - 65) * 0.12, -3, 3);

    // 1. Determine base score from team styles
    // 115 puts the league's average team night at ~113 once the modifiers below
    // net out, which is where the modern NBA actually scores. It used to be 98
    // — a 1998 number that made a 118-112 final literally unreachable (the
    // highest score in 14,760 measured games was 120).
    const alignedScale = isAlignedOffDefScaleCached(players);
    let baseScore = alignedScale ? 117.5 : 115;
    const styles = [teamA.style, teamB.style];
    if (styles.includes('Run and Gun') || styles.includes('Pace and Space')) {
        baseScore += 7;
    }
    if (styles.includes('Grit and Grind') || styles.includes('Defense First')) {
        baseScore -= 7;
    }

    // 2. Calculate expected points for each team
    const homeAdvantage = 2.5; // Point advantage
    const momentumFactor = 0.75; // Points per momentum point
    // How much of the offense-minus-defense gap converts to points.
    // On the legacy compressed 70-88 era scale, team off/def spread is ~2x
    // narrower than OVR (needs 1.75). On the aligned 60-99 live-league scale,
    // team off/def carries the full spread, so 0.90 produces the same NBA
    // standings shape and scoring distribution (verified via diagnose_season).
    const matchupStrength = alignedScale ? 0.90 : 1.75;

    const expectedPointsA = baseScore
        + (ratingsA.offense - ratingsB.defense) * matchupStrength
        + attrModA
        + chemModA
        + coachOffA - coachDefB
        + (isAHome === true ? homeAdvantage : 0)
        + (teamA.momentum || 0) * momentumFactor;

    const expectedPointsB = baseScore
        + (ratingsB.offense - ratingsA.defense) * matchupStrength
        + attrModB
        + chemModB
        + coachOffB - coachDefA
        + (isAHome === false ? homeAdvantage : 0)
        + (teamB.momentum || 0) * momentumFactor;

    return { expectedPointsA, expectedPointsB };
};

// `homeTeamId`: who is at home -- the schedule's fixture in the regular season,
// the better seed in the playoffs (see homeCourtOf); `null` is a neutral floor.
// Left out, home court is a coin flip.
const simulateGame = (teamA: Team, teamB: Team, players: { [key: string]: Player }, homeTeamId?: string | null, coaches: CoachMap = {}) => {
    const isAHome = homeTeamId === null ? null : homeTeamId ? homeTeamId === teamA.id : Math.random() > 0.5;
    const { expectedPointsA, expectedPointsB } = computeExpectedPoints(teamA, teamB, players, coaches, isAHome);

    // 3. Add unpredictability.
    //
    // This used to be a single uniform ±7.5 per side — a standard deviation of
    // 4.3 points, against the ~12.5 a real NBA team's score carries. The
    // consequences were not cosmetic: with only 4 points of noise a 6-point
    // talent edge always cashes, so the league produced 73-win champions and
    // four 60-win teams a year, 45% of games were decided by five or less, and
    // 2.4% were blowouts (the real figures are ~25% and ~22%).
    //
    // The noise is now split in two, which is also what the real distribution
    // looks like: a PACE swing both teams share (a track meet lifts both
    // scores, a rock fight sinks both) plus each side's own shooting night.
    // Sharing part of the variance is what keeps the margin's spread (~13.8)
    // below sqrt(2)x the score's — sampling the two sides independently would
    // put it at 17.7 and manufacture blowouts.
    const pace = gauss() * 7.8;
    let scoreA = Math.round(expectedPointsA + pace + gauss() * 9.0);
    let scoreB = Math.round(expectedPointsB + pace + gauss() * 9.0);

    // A floor low enough that it effectively never binds — the old one sat at
    // 80 and, against a distribution squeezed around 96, fired on 0.79% of
    // scores, stacking them on a visible plateau at exactly 80.
    scoreA = Math.max(50, scoreA);
    scoreB = Math.max(50, scoreB);

    // 4. Handle overtime and determine winner
    if (scoreA === scoreB) {
        // Simple OT simulation: add a small random number
        const otPointsA = Math.floor(Math.random() * 8) + 5;
        const otPointsB = Math.floor(Math.random() * 8) + 5;
        scoreA += otPointsA;
        scoreB += otPointsB;
        if (scoreA === scoreB) scoreA += 1; // Final tie-breaker
    }

    return scoreA > scoreB
        ? { winner: teamA, loser: teamB, scoreWinner: scoreA, scoreLoser: scoreB }
        : { winner: teamB, loser: teamA, scoreWinner: scoreB, scoreLoser: scoreA };
};

// --- SCORING ATTRIBUTION (3D "Assistir ao Jogo") ---
// Breaks a point total into individual made baskets attributed to players, so
// the 3D court screen can show WHO scores rather than just a rising number.
// The total it's handed is never re-rolled here: whatever the caller resolved
// is exactly what comes back out, split up.

export interface GameEvent {
    team: 'A' | 'B';
    playerId: string;
    playerName: string;
    points: 1 | 2 | 3;
    clockSeconds: number; // filled in by the caller — this module only attributes, it doesn't schedule
}

// How often a given player's baskets are threes. This used to be a flat 32%
// for everybody, which was invisible while the 3D court only animated a ball
// arc — but once a real body walks out to the spot the shot came from, a
// center launching a third of his baskets from the arc is glaring. Driven by
// the shooting attribute and damped hard for bigs.
export const threeRate = (player: Player | undefined): number => {
    if (!player) return 0.3;
    const shooting = player.attributes?.shooting ?? 70;
    const bigDamp = player.pos === 'C' ? 0.4 : player.pos === 'PF' ? 0.8 : 1;
    return Math.max(0.04, Math.min(0.52, ((shooting - 50) / 85) * bigDamp));
};

// Breaks one team's final point total into a sequence of made baskets
// (1s/2s/3s) attributed to players, using the SAME scoring weight
// recordGameStats splits points with (scoringWeight below): what is seen on
// screen is what goes into the season's averages (PinnedGameResult.box), so the
// two must agree. They had drifted apart: this one kept an older formula and
// gave a team's best player 38 a night against 24 in the box score.
//
// `pool` narrows who is eligible to score. The watch screen passes the five
// actually standing on the court (substitutions aren't implemented yet — see
// docs/ROADMAP.md), because a basket has to come out of a body the user can see.
// Omitted, it falls back to the full rotation, which is what the box score
// itself is split across.
export const generateScoringPlays = (
    team: Team, players: { [key: string]: Player }, points: number, side: 'A' | 'B',
    pool?: { ids: string[]; weights: number[] },
): GameEvent[] => {
    const { ids, weights } = pool ?? getRotationWeights(team, players);
    if (ids.length === 0 || points <= 0) return [];

    const ptsW = ids.map((pId, i) => scoringWeight(players[pId]) * weights[i]);
    const totalW = ptsW.reduce((a, b) => a + b, 0) || 1;

    const events: GameEvent[] = [];
    let remaining = points;
    while (remaining > 0) {
        // Drawn by weight, one basket at a time. It used to go to whoever was
        // furthest below his share, which over a quarter's worth of points
        // always rounded the bench down to nothing.
        let roll = Math.random() * totalW;
        let idx = ids.length - 1;
        for (let i = 0; i < ids.length; i++) {
            roll -= ptsW[i];
            if (roll < 0) { idx = i; break; }
        }
        const basketPts: 1 | 2 | 3 = remaining === 1 ? 1 : remaining === 2 ? 2
            : (Math.random() < threeRate(players[ids[idx]]) ? 3 : 2);
        remaining -= basketPts;
        events.push({ team: side, playerId: ids[idx], playerName: players[ids[idx]].name, points: basketPts, clockSeconds: 0 });
    }
    return events;
};

// --- GAME 7 TACTICS ---
// The user's Game 7 is played in the 3D screen like any watched game, plus one
// quarter-long emphasis picked in the huddle and re-picked every quarter. Small,
// bounded point deltas on the same computeExpectedPoints figure the plays use.
//
// They are a risk profile, not a ranking. On the old quarter-by-quarter screen
// "isolar" was +4 for nothing and simply the answer every quarter; now the
// two that add more also swing more (`variance`, on top of the play's), so
// protecting a lead and chasing one call for different things.
export const TACTIC_META: Record<LiveTactic, { label: string; blurb: string; selfDelta: number; oppDelta: number; variance: number }> = {
    ritmo: { label: 'Acelerar o ritmo', blurb: 'Mais posses para os dois lados. Bom quando você ataca melhor; o placar balança mais.', selfDelta: 3, oppDelta: 2, variance: 5 },
    defesa: { label: 'Fechar a defesa', blurb: 'Sufoca o ataque deles e trava o jogo. O jeito de segurar uma vantagem.', selfDelta: -1, oppDelta: -3, variance: -5 },
    isolar: { label: 'Bola na estrela', blurb: 'As posses decisivas vão para o seu melhor pontuador. Rende mais, mas é tudo ou nada.', selfDelta: 2, oppDelta: 0, variance: 8 },
};

// --- WATCH-GAME PLAYS (3D "Assistir ao Jogo") ---
// Deliberately a SEPARATE table from TACTIC_META above, not an extension of
// it. Both are bounded point deltas on the same computeExpectedPoints figure,
// but these four are half-court SETS: each one also owns a choreography (who
// screens, who cuts, who shoots) that the 3D court plays out — see
// PLAY_CHOREO in services/watchDirector.ts. TACTIC_META's three emphases have
// no bodies to move, and the Game 7 screen keeps using it untouched.
//
// What a set is worth is not in this table: it is the matchup. Each play
// attacks one thing a defense can be bad at (watchDirector.defenseWeakness),
// and the quarter gains PLAY_MATCHUP_PTS per point that weakness sits above
// the opponent five's own average across the four, capped at PLAY_MATCHUP_CAP.
// Against any five the four average to zero, so a play called blind is worth
// nothing on average, the one that hits the weakness pays and the one that
// runs into their strength costs. The fixed deltas below are pace only (both
// sides by the same amount), never a net edge.
//
// They used to be a net edge for every play (+1 to +3 a quarter), so watching
// beat simulating whatever you called: measured over 600 random matchups, the
// user at home won 59% simulated and 78-88% watched, with "Pular" keeping the
// edge without watching anything (2026-12-09).
//
// `variance` widens or narrows that quarter's random swing: a night living off
// pindown threes is streakier than one feeding the post, whatever the average
// says. Applied on top of LIVE_QUARTER_VARIANCE.
export const WATCH_PLAY_META: Record<WatchPlay, {
    label: string; short: string; blurb: string;
    selfDelta: number; oppDelta: number; variance: number;
}> = {
    pick_roll: {
        label: 'Pick & Roll', short: 'P&R',
        blurb: 'O pivô sobe para o bloqueio e rola para a cesta. Rende contra uma dupla armador-pivô que defende mal o bloqueio.',
        selfDelta: 0, oppDelta: 0, variance: 0,
    },
    pindown: {
        label: 'Pindown 3PT', short: '3PT',
        blurb: 'Bloqueio na linha de fundo para liberar o arremessador atrás do arco. Rende contra alas lentos; noite de altos e baixos.',
        selfDelta: 1, oppDelta: 1, variance: 5,
    },
    post_up: {
        label: 'Post-Up', short: 'POSTE',
        blurb: 'Bola no garrafão, de costas para a cesta. Rende contra pivôs fracos na defesa; jogo mais lento e com menos risco.',
        selfDelta: -1, oppDelta: -1, variance: -3,
    },
    iso: {
        label: 'Isolar a estrela', short: 'ISO',
        blurb: 'Todo mundo abre e o seu melhor pontuador ataca o defensor mais fraco deles. Rende quando há um elo fraco.',
        selfDelta: 0, oppDelta: 0, variance: 2,
    },
};
/** Points a quarter per point of the opponent's weakness to the play called (see above). */
export const PLAY_MATCHUP_PTS = 0.25;
/** The most a play can add or cost in one quarter from the matchup. */
export const PLAY_MATCHUP_CAP = 1.5;

// The timeout's bump to the user's own side for the rest of the quarter is
// "stopping the bleeding": it only pays when the opponent is on a run (at
// least TIMEOUT_RUN points better over the last TIMEOUT_RUN_WINDOW seconds).
// Any other timeout still re-opens the play, the five and their legs, but adds
// nothing. It used to pay every time, so four timeouts called at the start of
// each quarter were +12 a game for nothing.
export const TIMEOUT_BONUS = 3;
export const TIMEOUT_RUN = 6;
export const TIMEOUT_RUN_WINDOW = 180;
export const STARTING_TIMEOUTS = 4;
// Uniform width (not a standard deviation) of a single period's swing in the
// watched-game director (it was shared with the old quarter-by-quarter Game 7
// screen, now folded into the 3D one).
//
// It used to be 9 — sd 2.6 — which made the one game the user actually plays
// out five times more deterministic than every game the sim resolves in the
// background. The first correction went to 22, derived on paper as "the full
// game's ~13 spread across four independent quarters". Measured, that produced
// a watched game with sd 16 against the league's 13.3, because the paper
// version missed a second source: both live consumers re-roll
// computeExpectedPoints EVERY quarter, and per-player form noise re-rolled four
// times is variance the one-shot simulateGame never pays. 17 is what the
// measurement asks for once that is accounted for (see
// scripts/check_watch_director.ts, which now checks the spread rather than the
// extremes).
export const LIVE_QUARTER_VARIANCE = 17;
// No quarter realistically scores below this. Real NBA quarters bottom out
// around 10; 16 was set against a league that averaged 24 a period and now
// averages ~29, where it would bind on any genuinely cold quarter.
export const QUARTER_FLOOR = 10;

// Writes a resolved live-game winner back into the exact bracket slot
// PlayoffState.pendingDecider pointed at, then clears it — the NEXT
// "SIMULAR RODADA" click picks the round up exactly where it left off, since
// every other check in advancePlayoffRound only cares whether series.w is set.
const applyDeciderResult = (
    playoffState: PlayoffState, teamA: Team, teamB: Team, winnerId: string, players: { [key: string]: Player },
): PlayoffState => {
    const ref = playoffState.pendingDecider;
    if (!ref) return playoffState;
    const newState: PlayoffState = JSON.parse(JSON.stringify(playoffState));
    const winner = winnerId === teamA.id ? teamA : teamB;
    // The deciding game of a best of 7 ends it 4-3; of a best of 5, 3-2 (seriesBestOf).
    const need = Math.ceil(seriesBestOf(playoffState, ref) / 2);
    const series: PlayoffSeries = { m: [teamA, teamB], w: winner, s: winnerId === teamA.id ? `${need}-${need - 1}` : `${need - 1}-${need}` };

    newState.played = { ...(newState.played ?? {}) };
    [teamA.id, teamB.id].forEach(id => { newState.played![id] = (newState.played![id] ?? 0) + 1; });

    if (ref.scope === 'finals') {
        newState.finals = series;
        newState.champion = winner;
        // The champion is crowned straight from here, so nothing downstream
        // gets another chance to name him: a title won in a live Game 7 used
        // to have no Finals MVP.
        newState.awards = { ...(newState.awards ?? {}), finalsMVP: pickSeriesMVP(fitForPlayoffs(winner, newState.played[winner.id]), players) };
    } else {
        // NOTE the two `winner` fields: PlayoffBracketData declares one and so
        // does PlayoffConference, but only the CONFERENCE one builds the Finals
        // (see advancePlayoffRound's `newState.east.winner &&
        // newState.west.winner`). Writing to the bracket's instead type-checks
        // fine and silently soft-locks the save — the conference never reports
        // a champion, the Finals are never created, and "Simular rodada"
        // no-ops forever. Reachable only by winning a live Game 7 in the
        // conference finals. The conf-finals MVP is left to the catch-up block
        // in advancePlayoffRound, which has `players` in scope and also repairs
        // saves already stuck from before this was fixed.
        const conference = newState[ref.conf];
        conference.bracket[ref.round][ref.index] = series;
        if (ref.round === 'round3') conference.winner = winner;
    }
    newState.pendingDecider = undefined;
    return newState;
};

/**
 * Who has home court in a playoff series or a seeded single game: the better
 * regular-season record (the bracket copies each team as it finished), the
 * first-listed team on a tie. A bracket slot's m[0] is not always the better
 * seed past round 1, so the record decides rather than the slot.
 */
export const homeCourtOf = (a: Team, b: Team): Team => ((b.wins ?? 0) > (a.wins ?? 0) ? b : a);

// One postseason game between two bracket teams as they are tonight: absences
// already served are over (healthService). The winner comes back as the
// bracket's own team, not as tonight's copy.
const playPostseasonGame = (
    teamA: Team, teamB: Team, players: { [key: string]: Player }, homeTeamId: string, coaches: CoachMap,
    played: { [teamId: string]: number },
) => {
    const tonight = (t: Team) => fitForPlayoffs(t, played[t.id] ?? 0);
    const result = simulateGame(tonight(teamA), tonight(teamB), players, homeTeamId, coaches);
    [teamA, teamB].forEach(t => { played[t.id] = (played[t.id] ?? 0) + 1; });
    const aWon = result.winner.id === teamA.id;
    return { ...result, winner: aWon ? teamA : teamB, loser: aWon ? teamB : teamA };
};

// `stopAtDeciderFor` (a userTeamId) makes the series pause right BEFORE
// simulating a game that would decide it (winsNeeded-1 apiece) when the user
// is one of the two teams, instead of resolving it — the caller (
// advancePlayoffRound) routes that one game to the live quarter-by-quarter
// screen and resumes the series afterward via applyDeciderResult. A series
// the user isn't in always resolves normally in one shot, same as before.
const simulateSeries = (
    teamA: Team, teamB: Team, players: { [key: string]: Player }, bestOf: number = 7, coaches: CoachMap = {},
    stopAtDeciderFor?: string,
    /** PlayoffState.played, counted up in place: each game takes one off everyone's absence. */
    played: { [teamId: string]: number } = {},
): { pendingDecider: true; winsA: number; winsB: number } | { pendingDecider: false; winner: Team; score: string; winsA: number; winsB: number } => {
    let winsA = 0, winsB = 0;
    const winsNeeded = Math.ceil(bestOf / 2);
    const involvesUser = stopAtDeciderFor === teamA.id || stopAtDeciderFor === teamB.id;
    // 2-2-1-1-1: the better record hosts games 1, 2, 5 and 7. Home court used
    // to be a coin flip every game, so a 64-win seed had no edge at home.
    const high = homeCourtOf(teamA, teamB);
    const low = high.id === teamA.id ? teamB : teamA;
    const HIGH_HOSTS = [true, true, false, false, true, false, true];

    while (winsA < winsNeeded && winsB < winsNeeded) {
        if (involvesUser && winsA === winsNeeded - 1 && winsB === winsNeeded - 1) {
            return { pendingDecider: true, winsA, winsB };
        }
        const host = (HIGH_HOSTS[winsA + winsB] ?? true) ? high : low;
        const game = playPostseasonGame(teamA, teamB, players, host.id, coaches, played);
        if (game.winner.id === teamA.id) winsA++; else winsB++;
    }
    const winner = winsA > winsB ? teamA : teamB;
    const score = `${winsA}-${winsB}`;

    return { pendingDecider: false, winner, score, winsA, winsB };
};

// Total minutes a team distributes across a game (5 on the floor × 48 min).
const TEAM_MINUTES = 240;

// Usage rate (USG%) and true shooting a player's scoring share is built from.
// Real values come from the data (Player.usage/ts); anyone without them -- a
// generated draft prospect, an old save -- gets an estimate fitted on the real
// 2025-26 league (usage against off and the offensive attributes, r = 0.70).
export const usageOf = (p: Player): number => {
    if (p.usage !== undefined) return p.usage;
    const a = getPlayerAttributes(p);
    return clampMod(0.56 * p.off + 0.12 * a.shooting + 0.13 * a.finishing + 0.18 * a.playmaking - 55.5, 10, 35);
};
const tsOf = (p: Player): number => p.ts ?? 0.57;
/** A player's share of his team's points per minute on the floor: possessions used x points per possession. */
const scoringWeight = (p: Player): number => usageOf(p) * tsOf(p);

// Splits a team total across the rotation proportionally to `weights`, with
// mild per-player game-to-game noise so box scores aren't identical every
// night. Returns an array aligned to the weights (summing ~= total).
const splitTotal = (total: number, weights: number[]): number[] => {
    const noisy = weights.map(w => Math.max(0, w) * (0.7 + Math.random() * 0.6));
    const sum = noisy.reduce((a, b) => a + b, 0) || 1;
    return noisy.map(w => (total * w) / sum);
};

// A watched game's points as they were scored. The final score can differ from
// the baskets by a point or two (a moment of Minha Carreira with no trip left to
// stage, the overtime tiebreaker): those are spread so the lines still add up.
const screenPoints = (scored: number[], total: number, weights: number[]): number[] => {
    const sum = scored.reduce((a, b) => a + b, 0);
    if (sum > total) return scored.map(v => (v * total) / sum);
    const rest = splitTotal(total - sum, weights);
    return scored.map((v, i) => v + rest[i]);
};

// Records a game's box score: updates the team's per-game averages AND
// distributes the game into each rotation player's season stats, so the app
// has real individual production (leaders, awards) instead of ratings-only
// stand-ins. A player only accrues a game when they're actually in the
// rotation — deep-bench/injured players log DNPs (their gp doesn't move).
// `playedMinutes`: minutes a watched game actually gave each player on screen
// (see WatchGameScreen / PinnedGameResult). When present for this team they
// replace the rotation's usual split, so a starter the GM rode for 46 minutes
// logs 46 -- in his box score and, through the load target below, in his
// injury risk.
const recordGameStats = (
    team: Team, pointsScored: number, pointsAllowed: number, players: { [key: string]: Player },
    playedMinutes?: { [playerId: string]: number },
    /** The box on screen when the game was watched: his points, the team's assists. */
    playedBox?: { [playerId: string]: { pts: number; ast: number } },
) => {
    if (!team.stats) {
        team.stats = { ppg: 0, oppg: 0, rpg: 0, apg: 0, spg: 0, bpg: 0, tpg: 0 };
    }

    const gamesPlayed = (team.wins || 0) + (team.losses || 0);
    const prevGames = gamesPlayed - 1;
    const ratings = getGameRatings(team, players);

    // Team box-score totals — same rating-based model as before, now also the
    // pool that gets split among players so team and player stats stay coherent.
    const teamRebounds = Math.floor(38 + (ratings.defense / 20) + (Math.random() * 10));
    // 0.19, not 0.22: the coefficient is a share of points scored, so raising
    // the league's scoring to a modern 113 dragged team assists to ~30 a night.
    // The real NBA sits at ~26.5.
    const seen = playedBox && playedMinutes ? team.roster.filter(id => playedBox[id]) : [];
    const teamAssists = seen.length
        ? seen.reduce((sum, id) => sum + playedBox![id].ast, 0)
        : Math.floor((pointsScored * 0.19) + (ratings.offense / 30) + (Math.random() * 5));
    const teamSteals = Math.floor(5 + (ratings.defense / 25) + (Math.random() * 4));
    const teamBlocks = Math.floor(3 + (ratings.defense / 30) + (Math.random() * 4));
    const teamTurnovers = Math.floor(16 - (ratings.offense / 25) + (Math.random() * 5));

    const updateStat = (currentAvg: number, newVal: number) => {
        if (prevGames <= 0) return newVal;
        return ((currentAvg * prevGames) + newVal) / gamesPlayed;
    };
    team.stats.ppg = updateStat(team.stats.ppg, pointsScored);
    team.stats.oppg = updateStat(team.stats.oppg, pointsAllowed);
    team.stats.rpg = updateStat(team.stats.rpg, teamRebounds);
    team.stats.apg = updateStat(team.stats.apg, teamAssists);
    team.stats.spg = updateStat(team.stats.spg, teamSteals);
    team.stats.bpg = updateStat(team.stats.bpg, teamBlocks);
    team.stats.tpg = updateStat(team.stats.tpg, teamTurnovers);

    // --- distribute the team box score across the rotation ---
    // Same weights getGameRatings used to rate this team (rotationSize +
    // load-management factored in), so who plays and who the sim thinks is
    // good never disagree.
    const watched = playedMinutes
        ? team.roster.filter(id => players[id] && ((playedMinutes[id] ?? 0) >= 0.5 || seen.includes(id)))
            .sort((a, b) => (playedMinutes[b] ?? 0) - (playedMinutes[a] ?? 0))
        : [];
    const fromRotation = getRotationWeights(team, players);
    const rotation = watched.length >= 5 ? watched : fromRotation.ids;
    if (rotation.length === 0) return;

    const minutes = watched.length >= 5
        ? watched.map(id => playedMinutes![id] ?? 0)
        : splitTotal(TEAM_MINUTES, fromRotation.weights);

    // Per-stat weights: rating for the relevant skill × minutes played, so a
    // high-usage star both rates and plays into a bigger line. A floor of 58 is
    // subtracted so the 60-99 band spreads sensibly; exponents concentrate
    // volume onto the primary contributors (scorers, creators, rim protectors).
    const pow = (v: number, e: number) => Math.pow(Math.max(0, v), e);
    const ptsW: number[] = [];
    const rebW: number[] = [];
    const astW: number[] = [];
    const stlW: number[] = [];
    const blkW: number[] = [];
    const tovW: number[] = [];
    rotation.forEach((pId, i) => {
        const p = players[pId];
        const a = getPlayerAttributes(p);
        const m = minutes[i];
        // Exponents tune how concentrated each stat is on a team's primary
        // option. Scoring is highly concentrated (a true #1 scorer leads the
        // league ~30), but rebounds and assists spread more across the lineup —
        // calibrated so leaders land near real ranges (~13-14 reb, ~11 ast)
        // rather than one player hoarding half a team's total.
        // Points are possessions used x points per possession x time on the
        // floor. The old weight, (off - 58)^1.9, read efficiency as volume and
        // handed a bench gunner like Cam Spencer 27.7 a night (real: 11.1).
        ptsW.push(scoringWeight(p) * m);
        rebW.push(pow(a.rebounding - 58, 0.72) * m);
        // 1.2, not 1.3: with the 2026-12-25 ratings the assist leader averaged
        // 11.9-12.2 a night, over the real range; at 1.2 he lands near 11.3.
        astW.push(pow(a.playmaking - 58, 1.2) * m);
        // Below 1 on purpose: steals spread wide in real basketball, and at 1.1
        // a 93-perimeterD specialist handed starter minutes (Dru Smith on the
        // 2026-27 Heat) led the league at 2.7 -- above any recent real leader.
        stlW.push(pow(a.perimeterD - 58, 0.9) * m);
        blkW.push(pow(a.interiorD - 58, 1.8) * m);
        tovW.push((pow(p.off - 58, 1.2) + pow(a.playmaking - 58, 1.0)) * m);
    });

    const fromScreen = seen.length > 0 && watched.length >= 5;
    const pts = fromScreen ? screenPoints(rotation.map(id => playedBox![id]?.pts ?? 0), pointsScored, ptsW) : splitTotal(pointsScored, ptsW);
    const reb = splitTotal(teamRebounds, rebW);
    // The team's assists on screen, but shared by profile: the court's sets all
    // run through the guard, and night after night he would average 14.
    const ast = splitTotal(teamAssists, astW);
    const stl = splitTotal(teamSteals, stlW);
    const blk = splitTotal(teamBlocks, blkW);
    const tov = splitTotal(teamTurnovers, tovW);

    rotation.forEach((pId, i) => {
        const p = players[pId];
        const prev = p.seasonStats ?? { gp: 0, mpg: 0, ppg: 0, rpg: 0, apg: 0, spg: 0, bpg: 0, tpg: 0 };
        const gp = prev.gp + 1;
        const avg = (cur: number, val: number) => prev.gp <= 0 ? val : ((cur * prev.gp) + val) / gp;
        p.seasonStats = {
            gp,
            mpg: avg(prev.mpg, minutes[i]),
            ppg: avg(prev.ppg, pts[i]),
            rpg: avg(prev.rpg, reb[i]),
            apg: avg(prev.apg, ast[i]),
            spg: avg(prev.spg, stl[i]),
            bpg: avg(prev.bpg, blk[i]),
            tpg: avg(prev.tpg, tov[i]),
        };
    });

    // Load ("carga"): tracks toward a target implied by TONIGHT's minutes
    // (0 for anyone outside the rotation) rather than accumulating without
    // bound — a starter who always logs ~34min settles at a stable elevated
    // equilibrium instead of pinning at 100 by midseason, and cutting his
    // minutes (load management, or a deeper rotation diluting everyone's
    // share) pulls the target — and so, over a few games, the load itself —
    // back down. This is what makes load management a real lever on injury
    // risk (see injuryRisk) rather than just fewer box-score minutes.
    const minutesOf = new Map(rotation.map((pId, i) => [pId, minutes[i]]));
    team.roster.forEach(pId => {
        const p = players[pId];
        if (!p) return;
        // The trainer scales how much load each minute puts on (staffService),
        // a step more or less by the player's age if he has a trait for it.
        const loadMult = trainerLoadMult(team, p.age);
        const target = clampMod(((minutesOf.get(pId) ?? 0) - 18) * 2.6 * loadMult, 0, 100);
        p.load = clampMod(getLoad(p) + (target - getLoad(p)) * 0.25, 0, 100);
    });
};

/** In a CPU trade the lesser player is worth at least this share of the other (tradeService.playerValue). */
const CPU_TRADE_FAIRNESS = 0.8;

const handleRandomEvents = (currentTeams: Team[], players: { [key: string]: Player }, gamesPlayed: number, userTeamId?: string) => {
    let newTeams: Team[] = JSON.parse(JSON.stringify(currentTeams));
    let event: Event | null = null;

    // Tick every active injury/suspension/hot-streak/slump down by one game,
    // dropping it once it hits zero. Without this, an absence or status
    // effect created below would apply for the rest of the season no matter
    // what duration its event message promised.
    newTeams.forEach(team => {
        if (team.playerAbsences) {
            Object.keys(team.playerAbsences).forEach(pId => {
                team.playerAbsences![pId].duration -= 1;
                if (team.playerAbsences![pId].duration <= 0) delete team.playerAbsences![pId];
            });
        }
        if (team.playerStatusEffects) {
            Object.keys(team.playerStatusEffects).forEach(pId => {
                team.playerStatusEffects![pId].duration -= 1;
                if (team.playerStatusEffects![pId].duration <= 0) delete team.playerStatusEffects![pId];
            });
        }
    });

    // Momentum decay
    newTeams.forEach(team => {
        if (team.momentum && Math.random() < 0.25) {
            team.momentum += team.momentum > 0 ? -1 : 1;
        }
    });

    const isTradeDeadlineWindow = gamesPlayed > onSeasonScale(40) && gamesPlayed < tradeDeadlineGame();
    const tradeChance = gamesPlayed >= tradeDeadlineGame() ? 0 : (isTradeDeadlineWindow ? 0.35 : 0.02);

    if (Math.random() < tradeChance) {
        // Never the user's team: his roster only changes through moves he makes
        // (Trade Center, offers in the decision queue).
        const teamsToTrade = newTeams.filter(t => t.id !== userTeamId && t.roster.length > 8 && ((t.wins || 0) / ((t.wins || 0) + (t.losses || 0) || 1)) < 0.6);
        if (teamsToTrade.length >= 2) {
            let team1Index = Math.floor(Math.random() * teamsToTrade.length);
            let team2Index = Math.floor(Math.random() * teamsToTrade.length);
            
            if (team1Index !== team2Index) {
                let team1 = teamsToTrade[team1Index];
                let team2 = teamsToTrade[team2Index];
                let p1Id = team1.roster[Math.floor(Math.random() * team1.roster.length)];
                let p2Id = team2.roster[Math.floor(Math.random() * team2.roster.length)];
                
                const similar = (id: string) => !!players[p1Id] && !!players[id] && Math.abs(players[p1Id].ovr - players[id].ovr) <= 8;
                if (similar(p2Id)) {
                    // The same rules the user's trades answer to (roster size,
                    // salary matching over the cap), and a deal neither GM
                    // would laugh at: contract and age count, not only OVR.
                    // The one drawn if he fits, else anyone on his team who does.
                    const fits = (id: string) => {
                        const [a, b] = [playerValue(players[p1Id]), playerValue(players[id])];
                        return similar(id) && Math.min(a, b) >= Math.max(a, b) * CPU_TRADE_FAIRNESS
                            && evaluateTradeLegality(team1, [p1Id], team2, [id], players, gamesPlayed).legal;
                    };
                    const options = fits(p2Id) ? [p2Id] : team2.roster.filter(fits);
                    p2Id = options[Math.floor(Math.random() * options.length)];
                }
                if (p2Id && similar(p2Id)) {
                    // Re-sort by OVR after the swap, not a plain append — roster
                    // order is the rotation order getGameRatings reads from
                    // (top 8), so an unsorted append can bury the incoming
                    // player outside the rotation entirely.
                    const sortByOvr = (roster: string[]) =>
                        [...roster].sort((a, b) => (players[b]?.ovr || 0) - (players[a]?.ovr || 0));
                    team1.roster = sortByOvr(team1.roster.filter(p => p !== p1Id).concat(p2Id));
                    team2.roster = sortByOvr(team2.roster.filter(p => p !== p2Id).concat(p1Id));

                    newTeams[newTeams.findIndex(t => t.id === team1.id)] = team1;
                    newTeams[newTeams.findIndex(t => t.id === team2.id)] = team2;
                    newTeams = settleHealth(newTeams); // an injury travels with its player

                    // Deliberately no early return here — a trade and the
                    // injury/suspension/hot-streak/slump/chemistry roll below
                    // are independent systems on independent RNG rolls, not a
                    // single "one event per day" lottery. An early return used
                    // to skip that whole roll on any day a trade fired,
                    // silently suppressing those events during the trade
                    // window (up to 35% of days). If both happen to fire the
                    // same day, both state changes apply; the later one wins
                    // the displayed message.
                    event = { message: `TROCA! ${team1.name} envia ${players[p1Id].name} ao ${team2.name} e recebe ${players[p2Id].name} em troca.`, type: 'trade', teamIds: [team1.id, team2.id] };
                }
            }
        }
    }
    
    // INJURY. Rolled for EVERY team, every night.
    //
    // This used to sample one random team per day and roll 2% on it — about
    // 1.6 injuries per season for the entire league, which is why the measured
    // average was 81.0 of 82 games played (real NBA rotation players average
    // ~68). Nothing downstream could mean anything: load management lowered a
    // risk that never materialized, roster depth never got tested, and a
    // championship never turned on who was healthy in May.
    //
    // Who gets hurt inside a team is still weighted by age + minutes load +
    // accumulated fatigue (injuryRisk), so it lands on someone who matters.
    // Severity runs from a minor tweak to a season-altering blow.
    let worstInjury: { message: string; duration: number; teamId: string; mine: boolean } | null = null;
    newTeams.forEach(t => {
        // The trainer (staffService) scales both the odds and the games lost;
        // a rating 3 is exactly the calibrated rate.
        if (Math.random() >= INJURY_CHANCE_PER_TEAM * trainerInjuryMult(t)) return;
        const eligible = t.roster
            .map((pId, idx) => ({ pId, idx }))
            .filter(({ pId }) => !t.playerAbsences?.[pId] && players[pId]);
        if (eligible.length === 0) return;
        const rotSize = rotationSize(t);
        const chosen = eligible[weightedIndex(eligible.map(({ pId, idx }) => injuryRisk(players[pId], idx, rotSize)))];
        const player = players[chosen.pId];
        const rolled = rollInjury(player.age);
        const { label } = rolled;
        const duration = Math.max(1, Math.round(rolled.duration * trainerDurationMult(t, player.age)));
        if (!t.playerAbsences) t.playerAbsences = {};
        t.playerAbsences[chosen.pId] = { reason: 'injury', duration };
        // Which injuries are NEWS. Every one of them applies to the roster;
        // only some earn the day's single message slot.
        //
        // A realistic injury rate is ~5 a night across 30 teams, so "announce
        // the worst one" meant the feed carried nothing but injuries — the
        // trade, hot-streak, slump and chemistry events below were still
        // firing and still being overwritten, every day, forever. The feed is
        // a 60-slot buffer the season screen renders six of; it cannot be a
        // transaction log. So it gets the two kinds a GM would actually be
        // told about: a real absence on YOUR OWN roster, and a genuine star
        // lost for the season anywhere in the league. See NEWSWORTHY_ABSENCE
        // and STAR_OVR for where those lines are drawn and why.
        const mine = t.id === userTeamId && duration >= NEWSWORTHY_ABSENCE;
        const leagueNews = duration >= 18 && player.ovr >= STAR_OVR;
        if (!mine && !leagueNews) return;
        // The feed only shows the user's own team, so one of his own absences
        // outranks a longer one elsewhere for the day's single slot.
        const w = worstInjury as { duration: number; mine: boolean } | null;
        if (!w || (mine && !w.mine) || (mine === w.mine && duration > w.duration)) {
            const severe = duration >= 18 ? ' Lesão séria — pode comprometer a temporada.' : '';
            // On your own roster, the trainer's hand is shown where it acts.
            const care = t.id === userTeamId && duration !== rolled.duration
                ? duration < rolled.duration
                    ? ` Preparador físico: volta em ${duration} jogos em vez de ${rolled.duration}.`
                    : ` Preparador físico fraco: ${duration} jogos em vez de ${rolled.duration}.`
                : '';
            worstInjury = {
                duration,
                teamId: t.id,
                mine,
                message: `❤️‍🩹 LESÃO! ${player.name} (${t.name}) sofreu ${label} e perderá ${duration} jogos.${severe}${care}`,
            };
        }
    });
    if (worstInjury) { const w = worstInjury as { message: string; teamId: string }; event = { message: w.message, type: 'injury', teamIds: [w.teamId] }; }

    // The roll below overwrites the day's message, but never one about the
    // user's own team -- the feed shows nothing else.
    const userNews = userTeamId && event?.teamIds?.includes(userTeamId) ? event : null;

    const eventRoll = Math.random();
    const teamIndex = Math.floor(Math.random() * newTeams.length);
    const team = newTeams[teamIndex];

    // SUSPENSION (0.5% chance)
    if (eventRoll < 0.005) {
        const eligiblePlayers = team.roster.filter(pId => !team.playerAbsences?.[pId]);
        if (eligiblePlayers.length > 0) {
            const pId = eligiblePlayers[Math.floor(Math.random() * eligiblePlayers.length)];
            const player = players[pId];
            const duration = Math.floor(Math.random() * 4) + 1; // 1-4 games
            if (!team.playerAbsences) team.playerAbsences = {};
            team.playerAbsences[pId] = { reason: 'suspension', duration };
            event = { message: `SUSPENSÃO! ${player.name} (${team.name}) foi suspenso por ${duration} jogos.`, type: 'injury', teamIds: [team.id] }; // 'injury' for red color
        }
    }
    // HOT STREAK (1.5% chance)
    else if (eventRoll < 0.020) {
        const eligiblePlayers = team.roster.filter(pId => !team.playerStatusEffects?.[pId]);
        if (eligiblePlayers.length > 0) {
            const pId = eligiblePlayers[Math.floor(Math.random() * eligiblePlayers.length)];
            const player = players[pId];
            const duration = Math.floor(Math.random() * 5) + 3; // 3-7 games
            const ovrChange = Math.floor(Math.random() * 3) + 2; // +2 to +4 OVR boost
            if (!team.playerStatusEffects) team.playerStatusEffects = {};
            team.playerStatusEffects[pId] = { type: 'hot', duration, ovrChange };
            event = { message: `EM CHAMAS! ${player.name} (${team.name}) está numa sequência incrível e recebeu um bônus temporário (+${ovrChange} OVR).`, type: 'info', teamIds: [team.id] };
        }
    }
    // SLUMP (1.5% chance)
    else if (eventRoll < 0.035) {
        const eligiblePlayers = team.roster.filter(pId => !team.playerStatusEffects?.[pId]);
        if (eligiblePlayers.length > 0) {
            const pId = eligiblePlayers[Math.floor(Math.random() * eligiblePlayers.length)];
            const player = players[pId];
            const duration = Math.floor(Math.random() * 5) + 3; // 3-7 games
            const ovrChange = -1 * (Math.floor(Math.random() * 3) + 2); // -2 to -4 OVR penalty
            if (!team.playerStatusEffects) team.playerStatusEffects = {};
            team.playerStatusEffects[pId] = { type: 'slump', duration, ovrChange };
            event = { message: `MÁ FASE! ${player.name} (${team.name}) não está bem e recebeu uma penalidade temporária (${ovrChange} OVR).`, type: 'injury', teamIds: [team.id] }; // 'injury' for red color
        }
    }
    // TEAM CHEMISTRY (5% chance)
    else if (eventRoll < 0.085) {
        const isGoodEvent = Math.random() > 0.5;
        if (isGoodEvent) {
            if (!team.momentum || team.momentum < 3) {
                team.momentum = (team.momentum || 0) + 1;
                event = { message: `QUÍMICA EM ALTA! O ${team.name} parece estar em grande sintonia, recebendo um impulso de ânimo.`, type: 'info', teamIds: [team.id] };
            }
        } else {
            if (!team.momentum || team.momentum > -3) {
                team.momentum = (team.momentum || 0) - 1;
                 event = { message: `PROBLEMAS NO VESTIÁRIO! Rumores indicam que o ânimo está baixo no ${team.name}.`, type: 'info', teamIds: [team.id] };
            }
        }
    }

    if (userNews) event = userNews;

    return { teams: newTeams, event };
};

// `devBonus` is a per-player multiplier from the team's development coach
// (see coachService.buildDevelopmentBonusMap) — 1.0 with no coach data, up to
// ~1.3 under an elite developmental coach at full scheme fit, down to ~0.75
// under a poor one. Only scales the *opportunity* young/prime players already
// have from their minutes; it can't create growth out of nothing, and it
// never touches the post-prime/veteran decline branches — a good coach speeds
// development, he doesn't reverse aging.
const runPlayerProgression = (
    players: { [key: string]: Player },
    devBonus: { [playerId: string]: number } = {},
    teamOf: { [playerId: string]: string } = {},
    userTeamId?: string,
    /** Players whose trainingFocus counts wherever they play (a career player). */
    focusIds: string[] = [],
): { updatedPlayers: { [key: string]: Player }, progressionEvents: Event[] } => {
    const updatedPlayers = JSON.parse(JSON.stringify(players));
    const progressionEvents: Event[] = [];
    const potentialMap: { [key: string]: number } = { 'A': 4, 'B': 3, 'C': 2, 'D': 1 };

    const alignedScale = isAlignedOffDefScale(updatedPlayers);
    for (const pId in updatedPlayers) {
        const player = updatedPlayers[pId];
        const oldOvr = player.ovr;

        player.age += 1;

        const potential = potentialMap[player.potential] || 1;
        let change = 0;
        // The user's training focus, only while he wears the user's jersey.
        const focus = (userTeamId && teamOf[pId] === userTeamId) || focusIds.includes(pId) ? player.trainingFocus : undefined;
        // Gym work instead of skill work: a young player grows a little less
        // often, a veteran ages more slowly (see the decline branches).
        const physicalGrowth = focus === 'physical' ? 0.88 : 1;

        // Opportunity from last season's minutes: young players develop by
        // *playing*, not by sitting. A starter's workload (~30+ mpg) unlocks
        // full growth; a benchwarmer (or a DNP player with no seasonStats)
        // stagnates. Capped slightly above 1 so heavy-minute youngsters can
        // over-perform their base development odds. Only really matters for
        // developing ages — a vet's decline isn't minutes-driven.
        const mpg = player.seasonStats?.mpg ?? 0;
        // developmentFactor is the prodigy: the same minutes are simply worth
        // more in him. Gated on age inside that helper, so the archetype stops
        // paying out when it stops making sense without his label changing.
        const opportunity = clampMod(
            (0.25 + (mpg / 28) * 0.9) * (devBonus[pId] ?? 1) * developmentFactor(player), 0.2, 1.6);

        // The curve below was recalibrated against a ten-year league
        // (scripts/check_contracts.ts, `debug`). The old one let rookies arrive
        // at ~68.6 and stay there (development was almost entirely gated on
        // minutes a rookie never gets) and gave a 24-28 player ~+0.1 a year, so
        // nobody replaced the stars as they aged: the top hundred fell from
        // 86.0 to 81.7 OVR in ten years and the league's payroll went with it.
        // Real players climb until ~26 and plateau before they fade.
        const youngOpportunity = 0.45 + opportunity * 0.55; // minutes help, but a kid still grows on the bench
        // The odds are capped at 1 BEFORE the physical focus cuts them: a
        // high-potential kid on big minutes sits above 1, and the 0.88 used to
        // vanish into that excess, so the focus cost him almost nothing
        // (check_development: 2.70 against 2.74 OVR a season). Below 1 the cap
        // changes nothing, so no other player develops differently.
        const growthOdds = (odds: number) => Math.min(1, odds) * physicalGrowth;
        if (player.age < 24) { // Peak development
            if (Math.random() < growthOdds((0.72 + potential * 0.07) * youngOpportunity)) {
                change = Math.floor(Math.random() * (potential / 2 + 2) * youngOpportunity) + 1;
            }
        } else if (player.age < 28) { // Late development — the good ones keep climbing
            // 0.50, was 0.42: over twelve simulated years the 24-28 band sank
            // from 76.4 to ~74 OVR and the top hundred eroded with it (86.4 ->
            // 85.2); nobody grew into the stars' places fast enough.
            if (Math.random() < growthOdds((0.45 + potential * 0.08) * opportunity)) {
                change = Math.random() < 0.8 ? (Math.random() < potential * 0.06 ? 2 : 1) : -1;
            }
        } else if (player.age < 31) { // Prime plateau
            if (Math.random() < 0.38) {
                change = Math.random() < 0.45 ? 1 : -1;
            }
        } else if (player.age < 34) { // Post-prime
            if (Math.random() < 0.45 + (player.age - 31) * 0.08) {
                change = -1 * (Math.floor(Math.random() * 2) + 1); // -1 or -2
            }
        } else { // Veteran decline
            // Steeper than it was (-1..-3 at 0.6+): 34+ players kept ~80 OVR
            // and their number grew from 24 to ~58 in twelve years, still
            // holding jobs the next generation should have taken.
            if (Math.random() < 0.7 + (player.age - 34) * 0.08) {
                change = -1 * (Math.floor(Math.random() * 4) + 1); // -1 to -4
            }
        }
        // Conditioning keeps a veteran on the floor: past 28 a physical focus
        // takes a point off half of his declines. It is gym time, not skill
        // time, so the prime plateau's occasional +1 is gone too. (Softening
        // every decline made it the free answer for every veteran: -1.7 a
        // year became -0.6.)
        if (focus === 'physical' && player.age >= 28) {
            if (change > 0) change = 0;
            else if (change < 0 && Math.random() < 0.5) change += 1;
        }

        if (change !== 0) {
            player.ovr = Math.min(99, Math.max(60, player.ovr + change));
            const ratio = (player.off + player.def) > 0 ? player.off / (player.off + player.def) : 0.5;
            // On the aligned 60-99 scale, off & def track ovr 1:1 (total budget =
            // 2 * change, so avg(off, def) moves by `change`). On legacy compressed
            // 70-88 era saves, off & def move at ~0.5x of ovr so evolved youngsters
            // don't overpower real legends over multi-season saves.
            const budget = alignedScale ? change * 2 : Math.round(change * 1.0);
            let offDelta = Math.round(budget * ratio);
            let defDelta = budget - offDelta;
            // Shooting or defense focus concentrates the growth on one side --
            // the same total, which off/def the engine turns into points. A
            // decline is left alone: focus is about what he adds.
            if (change > 0 && (focus === 'shooting' || focus === 'defense')) {
                const minor = Math.floor(budget / 4);
                offDelta = focus === 'shooting' ? budget - minor : minor;
                defDelta = budget - offDelta;
            }
            player.off += offDelta;
            player.def += defDelta;
            player.off = Math.min(99, Math.max(60, player.off));
            player.def = Math.min(99, Math.max(60, player.def));
            // A player who gets better on offense gets more of the ball, one
            // who declines gets less -- so a fading star's real usage doesn't
            // keep him atop the scoring table for years.
            if (player.usage !== undefined) {
                player.usage = Math.min(38, Math.max(8, player.usage + change * ratio * 0.75));
            }

            // Evolve the attribute breakdown too, so it doesn't drift out of
            // sync with off/def over multiple seasons. Offensive attributes
            // track the offensive swing, defensive ones the defensive swing,
            // athleticism follows overall (and always fades with age).
            if (player.attributes) {
                const clampAttr = (v: number) => Math.min(99, Math.max(60, v));
                player.attributes.shooting = clampAttr(player.attributes.shooting + offDelta + (focus === 'shooting' && change > 0 ? 1 : 0));
                player.attributes.finishing = clampAttr(player.attributes.finishing + offDelta);
                player.attributes.playmaking = clampAttr(player.attributes.playmaking + offDelta);
                player.attributes.perimeterD = clampAttr(player.attributes.perimeterD + defDelta + (focus === 'defense' && change > 0 ? 1 : 0));
                player.attributes.interiorD = clampAttr(player.attributes.interiorD + defDelta);
                player.attributes.rebounding = clampAttr(player.attributes.rebounding + defDelta);
                player.attributes.athleticism = clampAttr(
                    player.attributes.athleticism + change - (player.age > 30 && focus !== 'physical' ? 1 : 0)
                );
            }
        }

        if (player.ovr > oldOvr) {
            progressionEvents.push({ message: `${player.name} (${player.age}) evoluiu! OVR: ${oldOvr} -> ${player.ovr} (+${player.ovr - oldOvr})`, type: 'info', teamIds: teamOf[pId] ? [teamOf[pId]] : undefined });
        } else if (player.ovr < oldOvr) {
            progressionEvents.push({ message: `${player.name} (${player.age}) regrediu. OVR: ${oldOvr} -> ${player.ovr} (${player.ovr - oldOvr})`, type: 'injury', teamIds: teamOf[pId] ? [teamOf[pId]] : undefined });
        }
    }

    progressionEvents.sort((a,b) => {
        const changeA = parseInt(a.message.split('(').pop()?.replace(')', '') || '0');
        const changeB = parseInt(b.message.split('(').pop()?.replace(')', '') || '0');
        return Math.abs(changeB) - Math.abs(changeA);
    });

    return { updatedPlayers, progressionEvents };
};

// --- PLAYOFF LOGIC ---

// One object per slot: Array.fill would put the SAME series in every slot.
const emptySeries = (count: number): PlayoffSeries[] => Array.from({ length: count }, () => ({ m: [null, null], s: '' }));

// PlayoffSeries.s is always read positionally as "m[0]score-m[1]score" (see
// Matchup in PlayoffBracket.tsx), not "winnerScore-loserScore" — simulateGame
// only labels by winner/loser, so this reorders it to match m[0]/m[1].
const gameScoreString = (teamA: Team, result: { winner: Team; scoreWinner: number; scoreLoser: number }): string =>
    result.winner.id === teamA.id ? `${result.scoreWinner}-${result.scoreLoser}` : `${result.scoreLoser}-${result.scoreWinner}`;

// Seeds 1-8 into a standard bracket (1v8, 4v5, 3v6, 2v7 — 1v8/4v5 meet in
// round 2, 3v6/2v7 meet in round 2). Shared by the direct top-6 seeds plus
// whichever two teams win the play-in for seeds 7-8.
const seedRound1 = (seededTeams: Team[]): PlayoffSeries[] => {
    if (seededTeams.length < 8) return [];
    return [
        { m: [seededTeams[0], seededTeams[7]], s: '0-0' }, // 1 vs 8
        { m: [seededTeams[3], seededTeams[4]], s: '0-0' }, // 4 vs 5
        { m: [seededTeams[2], seededTeams[5]], s: '0-0' }, // 3 vs 6
        { m: [seededTeams[1], seededTeams[6]], s: '0-0' }, // 2 vs 7
    ];
};

// Today's playoffs, and any PlayoffState saved before formats existed.
export const MODERN_PLAYOFFS: PlayoffFormat = { playIn: true, seedsPerConf: 8, bestOf: [7, 7, 7, 7] };

/** Games in the series a pending decider belongs to. */
export const seriesBestOf = (playoff: PlayoffState, ref: NonNullable<PlayoffState['pendingDecider']>): number => {
    const bo = (playoff.format ?? MODERN_PLAYOFFS).bestOf;
    if (ref.scope === 'finals') return bo[3];
    return ref.round === 'round1' ? bo[0] : ref.round === 'round2' ? bo[1] : bo[2];
};

// The top six with the top two on a bye (the 12-team playoffs, until
// 1983-84): 1 waits for the 4-5 winner, 2 for the 3-6 winner — the same
// slots seedRound1 uses, so round 2 is seeded the same way.
const seedRound1WithByes = (six: Team[]): PlayoffSeries[] => {
    if (six.length < 6) return [];
    return [
        { m: [six[0], null], w: six[0], s: '', bye: true },
        { m: [six[3], six[4]], s: '0-0' },
        { m: [six[2], six[5]], s: '0-0' },
        { m: [six[1], null], w: six[1], s: '', bye: true },
    ];
};

// Seeds 1-6 in each conference go straight to Round 1. Seeds 7-10 play in
// for the last two spots: 7v8 (winner claims the 7 seed), 9v10 (loser is
// eliminated), then the 7v8 loser vs the 9v10 winner for the 8 seed — the
// real NBA Play-In format, resolved with single games via simulateGame, not
// best-of-7 series. An era season before the play-in (src/eraYear
// .playoffFormatFor) seeds round 1 straight from the standings instead: the
// top eight, or the top six with byes.
const initializePlayIn = (teams: Team[], schedule: ScheduleGame[], format: PlayoffFormat = MODERN_PLAYOFFS): PlayoffState => {
    // Seeded with the real tiebreak chain (win% → head-to-head → conference
    // record → point differential), not a flat win-count sort — matters most
    // right around the play-in cutoff, where teams are often tied on wins.
    const eastTen = sortStandings(teams.filter(t => t.conference === 'East'), schedule).slice(0, 10);
    const westTen = sortStandings(teams.filter(t => t.conference === 'West'), schedule).slice(0, 10);
    if (!format.playIn) {
        const direct = (sorted: Team[]): PlayoffConference => {
            const seeds = sorted.slice(0, format.seedsPerConf);
            const round1 = format.seedsPerConf === 6 ? seedRound1WithByes(seeds) : seedRound1(seeds);
            return { initialSeeds: seeds, seeds, bracket: { round1, round2: emptySeries(2), round3: emptySeries(1), winner: null } };
        };
        return { east: direct(eastTen), west: direct(westTen), finals: null, champion: null, awards: {}, format };
    }

    const buildPlayIn = (tenSeeds: Team[]): PlayInBracket => ({
        sevenEight: { m: [tenSeeds[6] ?? null, tenSeeds[7] ?? null], s: '0-0' },
        nineTen: { m: [tenSeeds[8] ?? null, tenSeeds[9] ?? null], s: '0-0' },
        finalSeed: { m: [null, null], s: '0-0' },
        complete: false,
    });

    // A fresh bracket per conference. It used to be one object shared by both,
    // safe only because advancePlayoffRound deep-clones before it mutates.
    const emptyBracket = () => ({ round1: [], round2: emptySeries(2), round3: emptySeries(1), winner: null });

    return {
        east: { initialSeeds: eastTen, seeds: eastTen, playIn: buildPlayIn(eastTen), bracket: emptyBracket() },
        west: { initialSeeds: westTen, seeds: westTen, playIn: buildPlayIn(westTen), bracket: emptyBracket() },
        finals: null,
        champion: null,
        awards: {},
        format,
    };
};

// Series MVP is approximated as the highest-OVR player in the winning team's
// rotation, since individual game box scores aren't tracked through a series.
const pickSeriesMVP = (team: Team, players: { [key: string]: Player }): string | undefined => {
    return getTeamRotation(team, players, 8)
        .sort((a, b) => players[b].ovr - players[a].ovr)[0];
};

const advancePlayoffRound = (
    playoffState: PlayoffState, players: { [key: string]: Player }, coaches: CoachMap = {}, userTeamId?: string,
): { updatedPlayoff: PlayoffState, stageComplete: boolean, newChampion?: Team } => {
    const newState = JSON.parse(JSON.stringify(playoffState));
    if (!newState.awards) newState.awards = {};
    const played: { [teamId: string]: number } = { ...(newState.played ?? {}) };
    newState.played = played;
    const seriesMVP = (team: Team) => pickSeriesMVP(fitForPlayoffs(team, played[team.id] ?? 0), players);
    // Series length per round: [round 1, conf semis, conf finals, Finals].
    const bestOf = (playoffState.format ?? MODERN_PLAYOFFS).bestOf;
    let somethingSimulated = false;
    let newChampion: Team | undefined = undefined;

    const simulateRound = (bracket: any, conferenceKey: 'east' | 'west') => {
        // Play-In (seeds 7-10) — resolves before Round 1 even exists. Takes
        // two "SIMULAR RODADA" clicks: the first resolves 7v8 and 9v10
        // together (independent games), the second resolves the loser-of-7v8
        // vs winner-of-9v10 game for the final 8 seed and immediately seeds
        // Round 1 from the resulting top 8.
        if (bracket.playIn && !bracket.playIn.complete) {
            const playIn = bracket.playIn;
            if (!playIn.sevenEight.w || !playIn.nineTen.w) {
                if (!playIn.sevenEight.w && playIn.sevenEight.m[0] && playIn.sevenEight.m[1]) {
                    const result = playPostseasonGame(playIn.sevenEight.m[0]!, playIn.sevenEight.m[1]!, players, playIn.sevenEight.m[0]!.id, coaches, played);
                    playIn.sevenEight.w = result.winner;
                    playIn.sevenEight.s = gameScoreString(playIn.sevenEight.m[0]!, result);
                    somethingSimulated = true;
                }
                if (!playIn.nineTen.w && playIn.nineTen.m[0] && playIn.nineTen.m[1]) {
                    const result = playPostseasonGame(playIn.nineTen.m[0]!, playIn.nineTen.m[1]!, players, playIn.nineTen.m[0]!.id, coaches, played);
                    playIn.nineTen.w = result.winner;
                    playIn.nineTen.s = gameScoreString(playIn.nineTen.m[0]!, result);
                    somethingSimulated = true;
                }
                if (playIn.sevenEight.w && playIn.nineTen.w) {
                    const sevenEightLoser = playIn.sevenEight.m[0]!.id === playIn.sevenEight.w.id ? playIn.sevenEight.m[1] : playIn.sevenEight.m[0];
                    playIn.finalSeed.m = [sevenEightLoser, playIn.nineTen.w];
                }
                return;
            }

            if (!playIn.finalSeed.w && playIn.finalSeed.m[0] && playIn.finalSeed.m[1]) {
                const result = playPostseasonGame(playIn.finalSeed.m[0]!, playIn.finalSeed.m[1]!, players, playIn.finalSeed.m[0]!.id, coaches, played);
                playIn.finalSeed.w = result.winner;
                playIn.finalSeed.s = gameScoreString(playIn.finalSeed.m[0]!, result);
                somethingSimulated = true;
                playIn.complete = true;

                const topSix = bracket.initialSeeds.slice(0, 6);
                const finalEight = [...topSix, playIn.sevenEight.w, playIn.finalSeed.w];
                bracket.bracket.round1 = seedRound1(finalEight);
            }
            return;
        }

        // Catch-up seeding: a live Game 7 decider (applyDeciderResult) writes
        // its series winner directly into the bracket, bypassing the forEach
        // + "seed next round" logic below entirely. Without this check, the
        // very next "SIMULAR RODADA" click after a live decider resolves the
        // last series of Round 1 or Round 2 would see that round already
        // fully decided and silently no-op forever, since the next round
        // never gets seeded and so has nothing to simulate.
        if (bracket.bracket.round1.every((s: PlayoffSeries) => s.w) && !bracket.bracket.round2[0].m[0]) {
            bracket.bracket.round2[0] = { m: [bracket.bracket.round1[0].w, bracket.bracket.round1[1].w], s: '0-0' };
            bracket.bracket.round2[1] = { m: [bracket.bracket.round1[3].w, bracket.bracket.round1[2].w], s: '0-0' };
            somethingSimulated = true;
        }
        if (bracket.bracket.round2.every((s: PlayoffSeries) => s.w) && !bracket.bracket.round3[0].m[0]) {
            bracket.bracket.round3[0] = { m: [bracket.bracket.round2[0].w, bracket.bracket.round2[1].w], s: '0-0' };
            somethingSimulated = true;
        }
        // Same catch-up, one round further on: a conference final decided by a
        // live Game 7 leaves the series resolved but the conference champion
        // unannounced, and the Finals are seeded from THAT. Without this the
        // bracket dead-ends after the conf finals. Written to be idempotent and
        // to run on load, so a save already stuck in that state repairs itself
        // on the next "Simular rodada" rather than staying bricked.
        if (bracket.bracket.round3.every((s: PlayoffSeries) => s.w) && !bracket.winner) {
            const confChampion = bracket.bracket.round3[0].w!;
            bracket.winner = confChampion;
            const mvpKey = conferenceKey === 'east' ? 'eastConfFinalsMVP' : 'westConfFinalsMVP';
            if (!newState.awards[mvpKey]) newState.awards[mvpKey] = seriesMVP(confChampion);
            somethingSimulated = true;
        }

        // Round 1
        if (bracket.bracket.round1.some((s: PlayoffSeries) => !s.w)) {
            bracket.bracket.round1.forEach((series: PlayoffSeries, idx: number) => {
                if (!series.w && series.m[0] && series.m[1]) {
                    const result = simulateSeries(series.m[0]!, series.m[1]!, players, bestOf[0], coaches, userTeamId, played);
                    if (result.pendingDecider) {
                        newState.pendingDecider = { scope: 'conference', conf: conferenceKey, round: 'round1', index: idx };
                        return;
                    }
                    series.w = result.winner;
                    series.s = result.score;
                    somethingSimulated = true;
                }
            });
            // If Round 1 just finished, setup Round 2
            if (bracket.bracket.round1.every((s: PlayoffSeries) => s.w)) {
                // Winners of 0 & 1 meet. Winners of 2 & 3 meet.
                bracket.bracket.round2[0] = { m: [bracket.bracket.round1[0].w, bracket.bracket.round1[1].w], s: '0-0' };
                bracket.bracket.round2[1] = { m: [bracket.bracket.round1[3].w, bracket.bracket.round1[2].w], s: '0-0' }; // Corrected visual mapping
            }
            return;
        }

        // Round 2 (Conf Semis)
        if (bracket.bracket.round2.some((s: PlayoffSeries) => !s.w)) {
             bracket.bracket.round2.forEach((series: PlayoffSeries, idx: number) => {
                if (!series.w && series.m[0] && series.m[1]) {
                    const result = simulateSeries(series.m[0]!, series.m[1]!, players, bestOf[1], coaches, userTeamId, played);
                    if (result.pendingDecider) {
                        newState.pendingDecider = { scope: 'conference', conf: conferenceKey, round: 'round2', index: idx };
                        return;
                    }
                    series.w = result.winner;
                    series.s = result.score;
                    somethingSimulated = true;
                }
            });
             if (bracket.bracket.round2.every((s: PlayoffSeries) => s.w)) {
                bracket.bracket.round3[0] = { m: [bracket.bracket.round2[0].w, bracket.bracket.round2[1].w], s: '0-0' };
            }
            return;
        }

        // Round 3 (Conf Finals)
        if (bracket.bracket.round3.some((s: PlayoffSeries) => !s.w)) {
             bracket.bracket.round3.forEach((series: PlayoffSeries, idx: number) => {
                if (!series.w && series.m[0] && series.m[1]) {
                    const result = simulateSeries(series.m[0]!, series.m[1]!, players, bestOf[2], coaches, userTeamId, played);
                    if (result.pendingDecider) {
                        newState.pendingDecider = { scope: 'conference', conf: conferenceKey, round: 'round3', index: idx };
                        return;
                    }
                    series.w = result.winner;
                    series.s = result.score;
                    bracket.winner = result.winner; // Conf Champion
                    somethingSimulated = true;

                    const mvpId = seriesMVP(result.winner);
                    if (conferenceKey === 'east') newState.awards.eastConfFinalsMVP = mvpId;
                    else newState.awards.westConfFinalsMVP = mvpId;
                }
            });
            return;
        }
    };

    // Simulate East and West concurrently
    simulateRound(newState.east, 'east');
    simulateRound(newState.west, 'west');

    // If both conferences finished, handle Finals
    if (newState.east.winner && newState.west.winner) {
        if (!newState.finals) {
            newState.finals = { m: [newState.west.winner, newState.east.winner], s: '0-0' };
        } else if (!newState.finals.w) {
            const result = simulateSeries(newState.finals.m[0]!, newState.finals.m[1]!, players, bestOf[3], coaches, userTeamId, played);
            if (result.pendingDecider) {
                newState.pendingDecider = { scope: 'finals' };
            } else {
                newState.finals.w = result.winner;
                newState.finals.s = result.score;
                newState.champion = result.winner;
                newChampion = result.winner;
                newState.awards.finalsMVP = seriesMVP(result.winner);
                somethingSimulated = true;
            }
        }
    }

    return { updatedPlayoff: newState, stageComplete: somethingSimulated, newChampion };
};

// Weighted-random pick among the top N candidates by score, instead of
// always crowning the single highest score. Real award races are close and
// vary year to year even among a stable pool of elite players — a hard sort
// made the same handful of real-world stars win every single simulated
// season, since ratings barely move game to game. Higher score still means
// a proportionally better shot at winning, just not a guarantee.
const weightedRandomPick = (candidates: { id: string; score: number }[], topN: number): string => {
    const pool = candidates
        .filter(c => c.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, topN);
    if (pool.length === 0) return candidates[0]?.id;

    const total = pool.reduce((sum, c) => sum + c.score, 0);
    let roll = Math.random() * total;
    for (const c of pool) {
        roll -= c.score;
        if (roll <= 0) return c.id;
    }
    return pool[0].id;
};

// Minimum games played to qualify for the major individual awards — roughly a
// half season, so a player who missed most of the year (injury) can't win on
// gaudy per-game rates in a tiny sample.
const AWARD_MIN_GP = 41;
const ROOKIE_MIN_GP = 20;
const SIXTH_MAN_MIN_GP = 30;

// Awards are now decided by real simulated production (seasonStats), not by
// ratings — the leaderboards and the trophies finally agree. A weighted-random
// roll among the top candidates keeps races varied year to year (ratings-only
// awards crowned the same handful of stars every season). teamOf + a games
// filter also close the old "a non-rostered / barely-played player wins"
// loophole. Falls back to ratings only if literally nobody has logged stats
// (e.g. an award requested before any game was simulated).
/**
 * The MVP case: per-game production plus team success. Exported so the
 * headlines' MVP race (headlineService) reads the same number the award does.
 */
export const mvpScore = (p: Player, team: Team): number => {
    const s = p.seasonStats!;
    const production = s.ppg + 1.4 * s.apg + 1.1 * s.rpg + 0.7 * s.spg + 0.7 * s.bpg - 1.0 * s.tpg;
    return production + (team.wins || 0) * 0.35;
};

const generateAwards = (teams: Team[], players: { [key: string]: Player }) => {
    const allPlayers = Object.values(players);
    const teamOf = (p: Player) => teams.find(t => t.roster.includes(p.id));
    const played = (p: Player, min: number) => !!p.seasonStats && p.seasonStats.gp >= min;

    // MVP: per-game production (scoring + playmaking + rebounding + defense,
    // penalized for turnovers) plus a team-success bonus — a great player on a
    // winning team, judged on the court. Requires a roster spot and a real
    // sample.
    const mvpPool = allPlayers.filter(p => played(p, onSeasonScale(AWARD_MIN_GP)) && teamOf(p))
        .map(p => ({ id: p.id, score: mvpScore(p, teamOf(p)!) }));
    const mvp = weightedRandomPick(mvpPool, 6) || allPlayers[0].id;

    // DPOY: defensive box production — steals (guards/wings) and blocks + boards
    // (bigs) — blended with the perimeter/interior defense ratings, so an elite
    // perimeter defender is a real candidate, not only rim-protecting centers
    // (the old def-rollup-only score always crowned a center).
    const dpoyPool = allPlayers.filter(p => played(p, onSeasonScale(AWARD_MIN_GP)) && teamOf(p)).map(p => {
        const s = p.seasonStats!;
        const a = getPlayerAttributes(p);
        return { id: p.id, score: 2.4 * s.spg + 2.6 * s.bpg + 0.5 * s.rpg + 0.12 * (a.perimeterD + a.interiorD) };
    });
    const dpoy = weightedRandomPick(dpoyPool, 8) || allPlayers[0].id;

    // Rookie of the Year: best rookie production, judged on court output.
    // A rookie is someone with no banked season. Careers are banked in the
    // offseason (after awards) and the default roster is seeded with real
    // careers, so that test is exact -- the old age<=21 proxy crowned 2nd-year
    // Stephon Castle in 2025-26. A save with no career data anywhere (an era's
    // first season) has nothing to test against, so it keeps the age proxy.
    const careersKnown = allPlayers.some(p => (p.career?.seasons ?? 0) > 0);
    // The age cap catches veterans the career seed has no history for
    // (Malachi Smith, 26, won it with zero banked seasons): real rookies are
    // 19-23, and an undrafted 24-year-old is about as old as one gets.
    const isRookie = (p: Player) => careersKnown ? (p.career?.seasons ?? 0) === 0 && p.age <= 24 : p.age <= 21;
    const royPool = allPlayers.filter(p => isRookie(p) && played(p, onSeasonScale(ROOKIE_MIN_GP))).map(p => {
        const s = p.seasonStats!;
        return { id: p.id, score: s.ppg + 1.2 * s.apg + 1.0 * s.rpg };
    });
    const roy = weightedRandomPick(royPool, 6) || allPlayers[0].id;

    // Sixth Man: best production among non-starters (not in the team's top-5
    // position-aware rotation), judged on scoring/creation off the bench.
    // `tanking: false` on purpose. getTeamRotation hides the players a tanking
    // team shut down, so reading it straight would classify a team's own best
    // player as a bench player the moment he was benched for the lottery —
    // which handed Sixth Man of the Year to Alperen Sengun, Houston's leading
    // scorer, in a live playthrough. The award judges the season as it was
    // PLAYED, and he started 55 of 82 games.
    // Same for injuries: the rotation skips anyone absent today, so a starter
    // hurt at the end of the season counted as a bench player -- Michael Porter
    // Jr., Brooklyn's best player, won it that way (phone playthrough,
    // 2026-10-11). Absences are cleared for this read too.
    const startersByTeam = new Map<string, Set<string>>();
    teams.forEach(t => startersByTeam.set(t.id, new Set(getTeamRotation({ ...t, tanking: false, playerAbsences: {} }, players, 5))));
    const smoyPool = allPlayers.filter(p => {
        const team = teamOf(p);
        return !!team && played(p, onSeasonScale(SIXTH_MAN_MIN_GP)) && !startersByTeam.get(team.id)!.has(p.id);
    }).map(p => {
        const s = p.seasonStats!;
        return { id: p.id, score: s.ppg + 0.8 * s.apg + 0.6 * s.rpg };
    });
    const smoy = weightedRandomPick(smoyPool, 8) || allPlayers[0].id;

    // Most Improved Player: biggest OVR jump from last season (ovrLastSeason,
    // snapshotted before the offseason progression) among players who logged a
    // real season. Undefined in season 1 / for fresh rookies, who have no prior
    // OVR to measure against.
    const mipPool = allPlayers
        .filter(p => typeof p.ovrLastSeason === 'number' && p.ovr - p.ovrLastSeason! >= 1 && played(p, onSeasonScale(SIXTH_MAN_MIN_GP)) && teamOf(p))
        .map(p => {
            const s = p.seasonStats!;
            const growth = p.ovr - p.ovrLastSeason!;
            return { id: p.id, score: growth * 3 + s.ppg * 0.4 + s.apg * 0.3 };
        });
    const mip = mipPool.length ? weightedRandomPick(mipPool, 6) : undefined;

    // All-NBA: the 15 best regular-season performers by the same production +
    // team-success measure as MVP, split into 1st/2nd/3rd teams of five. Real
    // All-NBA has been positionless since 2023-24, so a straight top-15 is
    // faithful, not a shortcut.
    const allNbaRanked = [...mvpPool].sort((a, b) => b.score - a.score).map(x => x.id);
    const allNba = [allNbaRanked.slice(0, 5), allNbaRanked.slice(5, 10), allNbaRanked.slice(10, 15)]
        .filter(team => team.length > 0);

    return { mvp, dpoy, roy, smoy, mip, allNba };
};

// --- ALL-STAR WEEKEND ---

// Top 12 OVR per conference — matches the real 24-man All-Star roster size.
const selectAllStars = (teams: Team[], players: { [key: string]: Player }): { eastRoster: string[]; westRoster: string[] } => {
    const conferenceOf = new Map<string, 'East' | 'West'>();
    teams.forEach(t => t.roster.forEach(pId => conferenceOf.set(pId, t.conference)));

    const topByConference = (conf: 'East' | 'West') =>
        Object.values(players)
            .filter(p => conferenceOf.get(p.id) === conf)
            .sort((a, b) => b.ovr - a.ovr)
            .slice(0, 12)
            .map(p => p.id);

    return { eastRoster: topByConference('East'), westRoster: topByConference('West') };
};

// Lightweight scoring model for the exhibition game — doesn't need full Team
// semantics (style/momentum/real roster) like simulateGame, since these
// squads don't exist as real Teams and the result has no bearing on
// standings. High-scoring by design, matching a real All-Star Game.
const simulateAllStarGame = (eastRoster: string[], westRoster: string[], players: { [key: string]: Player }) => {
    const avgOff = (roster: string[]) => roster.reduce((sum, id) => sum + (players[id]?.off || 70), 0) / roster.length;
    const eastScore = Math.round(150 + (avgOff(eastRoster) - 85) * 1.5 + (Math.random() * 24 - 12));
    let westScore = Math.round(150 + (avgOff(westRoster) - 85) * 1.5 + (Math.random() * 24 - 12));
    // No ties in basketball: a level game went to the East every time.
    if (westScore === eastScore) westScore += Math.random() < 0.5 ? 1 : -1;
    const winner: 'east' | 'west' = eastScore > westScore ? 'east' : 'west';
    const winningRoster = winner === 'east' ? eastRoster : westRoster;
    const mvpId = [...winningRoster].sort((a, b) => players[b].ovr - players[a].ovr)[0];
    return { winner, mvpId, eastScore, westScore };
};

// Dunk Contest: athleticism first, youth second. It used to weight ONLY
// `30 - age`, which made the contest a pure age lottery among the All-Stars —
// the attribute breakdown carries a real athleticism rating, so use it.
const pickDunkContestWinner = (roster: string[], players: { [key: string]: Player }): string =>
    weightedRandomPick(
        roster.map(id => ({
            id,
            score: Math.max(1, (getPlayerAttributes(players[id]).athleticism - 70) + Math.max(0, 30 - players[id].age)),
        })),
        8,
    );

// Three-Point Contest: weighted by the SHOOTING attribute. This used to roll on
// raw OVR with a comment explaining that no shooting attribute existed — true
// when it was written, stale since the attribute rebuild. Rolling on OVR meant
// the best player in the league kept winning the three-point contest whether or
// not he could shoot; a live playthrough crowned Victor Wembanyama.
const pickThreePointWinner = (roster: string[], players: { [key: string]: Player }): string =>
    weightedRandomPick(
        roster.map(id => ({ id, score: Math.max(1, getPlayerAttributes(players[id]).shooting - 65) })),
        8,
    );

const simulateAllStarWeekend = (teams: Team[], players: { [key: string]: Player }, gamesPlayed: number): AllStarResult => {
    const { eastRoster, westRoster } = selectAllStars(teams, players);
    const game = simulateAllStarGame(eastRoster, westRoster, players);
    const combinedRoster = [...eastRoster, ...westRoster];
    const dunkWinnerId = pickDunkContestWinner(combinedRoster, players);

    return {
        eastRoster,
        westRoster,
        winner: game.winner,
        eastScore: game.eastScore,
        westScore: game.westScore,
        mvpId: game.mvpId,
        dunkWinnerId: dunkWinnerId,
        // Saturday night has two trophies and two winners. The two draws were
        // independent, so nothing stopped one player taking both — Wembanyama
        // won the dunk contest AND the three-point contest in a live
        // playthrough. The dunk winner is removed from the shooting pool
        // (falling back to the full roster only in the degenerate case where
        // he was the only All-Star).
        threePointWinnerId: pickThreePointWinner(
            combinedRoster.filter(id => id !== dunkWinnerId).length ? combinedRoster.filter(id => id !== dunkWinnerId) : combinedRoster,
            players,
        ),
        gamesPlayed,
    };
};

// --- NBA CUP ---
const shuffle = <T,>(arr: T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

// The real NBA Cup runs group play within a fixed 6-group draw (3 per
// conference) that we don't have real data for, so we invent our own via a
// pot-based random draw — the same mechanism real tournaments use. Each
// conference is split into strength tiers ("pots") of 3 by powerRank, then one
// team from each pot is drawn at random into each group. This keeps every
// group balanced (one of the top 3, one of the next 3, ...) while producing a
// *different* draw every season, instead of the old deterministic snake seed
// that always generated the identical groups. Group "results" are just each
// team's actual regular-season record over the group-stage window (no extra
// games simulated); only the knockout bracket plays out separately.
const initCupGroups = (teams: Team[]): CupState => {
    const buildGroups = (confTeams: Team[], prefix: string): { [groupId: string]: string[] } => {
        const sorted = [...confTeams].sort((a, b) => a.powerRank - b.powerRank);
        const groupIds = [`${prefix} A`, `${prefix} B`, `${prefix} C`];
        const groups: { [groupId: string]: string[] } = { [groupIds[0]]: [], [groupIds[1]]: [], [groupIds[2]]: [] };
        const numGroups = groupIds.length;
        for (let pot = 0; pot < Math.ceil(sorted.length / numGroups); pot++) {
            const potTeams = shuffle(sorted.slice(pot * numGroups, pot * numGroups + numGroups));
            potTeams.forEach((team, idx) => {
                groups[groupIds[idx]].push(team.id);
            });
        }
        return groups;
    };

    return {
        groups: {
            ...buildGroups(teams.filter(t => t.conference === 'East'), 'Leste'),
            ...buildGroups(teams.filter(t => t.conference === 'West'), 'Oeste'),
        },
    };
};

// Reads each team's actual record at the group-stage checkpoint (no extra
// games simulated for "group play" itself), picks the 3 group winners per
// conference + 1 wildcard per conference (6 + 2 = 8 qualifiers), then
// resolves the whole knockout bracket (quarterfinals → semis → final) in one
// pass with single games via simulateGame — real NBA Cup knockout rounds
// don't use best-of-7 series either.
const resolveCupGroupStage = (cup: CupState, teams: Team[], players: { [key: string]: Player }, schedule: ScheduleGame[], coaches: CoachMap = {}): CupState => {
    const teamsById = new Map(teams.map(t => [t.id, t]));
    const standings: { [teamId: string]: { w: number; l: number } } = {};
    Object.values(cup.groups).flat().forEach(teamId => {
        const t = teamsById.get(teamId);
        standings[teamId] = { w: t?.wins || 0, l: t?.losses || 0 };
    });

    // Same real tiebreak chain as the standings/play-in (head-to-head →
    // conference record → point differential), not a flat win% sort — group
    // "results" are just each team's actual season record at the checkpoint,
    // so ties here are common.
    const byStanding = (id: string) => teamsById.get(id)!;
    const sortIds = (ids: string[]) => [...ids].sort((a, b) => compareStandings(byStanding(a), byStanding(b), schedule, teams));

    const groupEntries = Object.entries(cup.groups);
    const winners = groupEntries.map(([, ids]) => sortIds(ids)[0]);
    const remaining = groupEntries.flatMap(([, ids]) => ids.filter(id => !winners.includes(id)));
    const wildcardFor = (conf: 'East' | 'West') =>
        sortIds(remaining.filter(id => teamsById.get(id)?.conference === conf))[0];

    const qualifiers = sortIds([...winners, wildcardFor('East'), wildcardFor('West')].filter(Boolean))
        .map(id => teamsById.get(id)!);

    // Quarterfinals at the better seed's arena, the semifinals and final on a
    // neutral floor (Las Vegas, in the real tournament).
    const playSingleGame = (m0: Team, m1: Team, home: string | null): PlayoffSeries => {
        const result = simulateGame(m0, m1, players, home, coaches);
        return { m: [m0, m1], w: result.winner, s: gameScoreString(m0, result) };
    };

    const qf = seedRound1(qualifiers).map(series => playSingleGame(series.m[0]!, series.m[1]!, series.m[0]!.id));
    const sf = [
        playSingleGame(qf[0].w!, qf[1].w!, null),
        playSingleGame(qf[3].w!, qf[2].w!, null),
    ];
    const final = playSingleGame(sf[0].w!, sf[1].w!, null);

    return { ...cup, standings, bracket: { qf, sf, final }, championId: final.w!.id };
};

export const simulationEngine = {
    simulateGame,
    decideTanking,
    simulateSeries,
    handleRandomEvents,
    runPlayerProgression,
    initializePlayIn,
    advancePlayoffRound,
    recordGameStats,
    generateAwards,
    getTeamRotation,
    getLineup,
    simulateAllStarWeekend,
    initCupGroups,
    resolveCupGroupStage,
    updateMorale,
    teamChemistry,
    getMorale,
    applyDeciderResult,
    seriesBestOf,
};
