// Runs services/watchDirector.ts outside the app, on real teams and rosters,
// to check the numbers before anything reaches a phone: that a quarter's
// possessions tile the clock, that the points the screen sums off those
// possessions equal what the director planned, that nobody is rendered
// outside the arena, and that a mid-quarter timeout can't rewrite points
// already on the board. Also prints per-play scoring splits, which is how the
// playBias multipliers were calibrated.
//
// Not wired into the app bundle — nothing imports it. To run:
//
//   npx tsc scripts/check_watch_director.ts --ignoreConfig --ignoreDeprecations 6.0 //     --outDir .check --module commonjs --target es2020 --moduleResolution node //     --esModuleInterop --resolveJsonModule --skipLibCheck
//   cp -r data .check/data && node .check/scripts/check_watch_director.js
import './harness';
import { teamsData, playersData } from '../constants';
import {
  buildFive, planQuarter, courtStateAt, quarterSeconds, breakRecovery, rotationAt, advanceClock,
  playMatchup, restagePossession, stageHighlights, stitch, replayWindow, SCREEN_SPRINT,
  type Energy, type FiveOnCourt, type Possession, type ShotStyle, type DribbleVariant, type PassVariant, type PlayerState,
} from '../services/watchDirector';
import type { WatchPlay, Player, LiveTactic } from '../types';
import { simulationEngine, getRotationWeights, TIMEOUT_BONUS, TIMEOUT_RUN } from '../services/simulationService';

const home = teamsData[0];
const away = teamsData[1];
const players = playersData;
const fiveHome = buildFive(home, players, 'home');
const fiveAway = buildFive(away, players, 'away');

console.log('HOME five:', fiveHome.players.map((p) => `${p.slot} ${p.name}`).join(' | '));
console.log('AWAY five:', fiveAway.players.map((p) => `${p.slot} ${p.name}`).join(' | '));

const PLAYS: WatchPlay[] = ['pick_roll', 'pindown', 'post_up', 'iso'];
let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); }
};

const ALL_STYLES: ShotStyle[] = [
  'catch_shoot', 'pull_up', 'step_back', 'free_throw',
  'turnaround', 'hook',
  'right', 'left', 'reverse', 'floater',
  'one_hand', 'two_hand', 'hang', 'alley_oop',
];
const styleCounts: Record<ShotStyle, number> = {
  catch_shoot: 0, pull_up: 0, step_back: 0, free_throw: 0,
  turnaround: 0, hook: 0,
  right: 0, left: 0, reverse: 0, floater: 0,
  one_hand: 0, two_hand: 0, hang: 0, alley_oop: 0,
};
let stage3FbCount = 0;
let stage3OopCount = 0;
let stage3BlkCount = 0;
let stage3BadFb = 0;
let stage3BadFbDetail = '';
let stage3BadBlk = 0;
let stage3BadBlkDetail = '';
let stage3BadOop = 0;
let stage3BadOopDetail = '';

const angleToRimDeg = (p: PlayerState): number => {
  const hoopX = (p.side === 'home' ? 1 : -1) * 41.75;
  const toRim = Math.atan2(hoopX - p.x, -p.z);
  const diff = Math.abs(Math.atan2(Math.sin(p.rotY - toRim), Math.cos(p.rotY - toRim)));
  return (diff * 180) / Math.PI;
};

for (const play of PLAYS) {
  // 40 quarters per play so the random pieces get exercised.
  const totals: number[] = [];
  const scorers = new Map<string, number>();
  for (let n = 0; n < 40; n++) {
    const plan = planQuarter({
      home, away, players, coaches: {}, fiveHome, fiveAway,
      userSide: 'home', play, timeout: false, quarter: 1, from: 0,
    });
    const total = quarterSeconds(1);
    for (let pi = 0; pi < plan.possessions.length; pi++) {
      const p = plan.possessions[pi];
      if (p.style) styleCounts[p.style]++;
      if (p.fastBreak) {
        stage3FbCount++;
        const prev = pi > 0 ? plan.possessions[pi - 1] : null;
        const prevReb = prev?.beats.find((bt) => bt.rebounder !== undefined)?.rebounder;
        const ri = p.beats.findIndex((bt) => bt.release);
        let fbOk = !!prev && prev.side !== p.side && !prev.made && !prev.freeThrow
          && prevReb !== undefined && p.beats[0].handler === prevReb;
        if (fbOk && p.assistName) {
          let lastPassIdx = -1;
          for (let k = p.beats.length - 1; k >= 0; k--) if (p.beats[k].pass) { lastPassIdx = k; break; }
          const offFive = p.side === 'home' ? (p.fiveHome ?? fiveHome) : (p.fiveAway ?? fiveAway);
          if (lastPassIdx < 0 || p.beats[lastPassIdx].handler !== p.passer
            || p.beats[lastPassIdx + 1]?.handler !== p.shooter
            || offFive.players[p.beats[lastPassIdx].handler!]?.name !== p.assistName) {
            fbOk = false;
          }
        } else if (fbOk && !p.assistName && ri >= 2 && p.beats[ri - 2].pass) {
          fbOk = false;
        }
        if (!fbOk) {
          stage3BadFb++;
          if (!stage3BadFbDetail) stage3BadFbDetail = `${play} pi=${pi} assist=${p.assistName} passer=${p.passer}`;
        }
      }
      if (p.style === 'alley_oop') {
        stage3OopCount++;
        const ri = p.beats.findIndex((bt) => bt.release);
        const stCatch = ri >= 2 ? courtStateAt(plan, p.beats[ri].t, fiveHome, fiveAway) : null;
        const rw = replayWindow(p);
        const oopOk = p.made && p.finish === 'dunk' && p.assistName !== null
          && !!stCatch && stCatch.ball.y > 9 && ri >= 2 && rw.from <= p.beats[ri - 2].t + 1e-6;
        if (!oopOk) {
          stage3BadOop++;
          if (!stage3BadOopDetail) stage3BadOopDetail = `${play} made=${p.made} fin=${p.finish} catchY=${stCatch?.ball.y.toFixed(2)}`;
        }
      }
      if (p.blockedBy !== undefined) {
        stage3BlkCount++;
        const stBlk = p.blockAt !== undefined ? courtStateAt(plan, p.blockAt, fiveHome, fiveAway) : null;
        const hoopX = (p.side === 'home' ? 1 : -1) * 41.75;
        const rimClear = stBlk ? Math.hypot(stBlk.ball.x - hoopX, stBlk.ball.z) >= 0.82 : false;
        const blkOk = !p.made && !p.freeThrow && p.shotKind === 2 && p.finish !== 'dunk'
          && p.blockedBy >= 0 && p.blockedBy < 5 && !!stBlk
          && stBlk.ball.y >= 8.5 && stBlk.ball.y <= 11.0 && rimClear;
        if (!blkOk) {
          stage3BadBlk++;
          if (!stage3BadBlkDetail) stage3BadBlkDetail = `${play} made=${p.made} kind=${p.shotKind} y=${stBlk?.ball.y.toFixed(2)} clear=${rimClear}`;
        }
      }
    }

    // Coverage: possessions tile the quarter with no hole bigger than a
    // possession, and none run past the buzzer.
    const homeP = plan.possessions.filter((p) => p.side === 'home');
    check('possessions exist', plan.possessions.length > 20, `${plan.possessions.length}`);
    check('starts at 0', plan.possessions[0].start === 0, `${plan.possessions[0].start}`);
    check('ends by buzzer', plan.possessions.every((p) => p.end <= total + 0.01));

    // Score bookkeeping: what the screen sums off the possessions must equal
    // what the director planned for the quarter.
    let scored = 0;
    for (const p of homeP) if (p.made) scored += p.points;
    check('home points match plan', scored === plan.pointsHome, `${scored} vs ${plan.pointsHome}`);
    totals.push(plan.pointsHome);

    for (const p of homeP) if (p.made) scorers.set(p.scorerName, (scorers.get(p.scorerName) ?? 0) + p.points);

    // Continuity: a possession is authored in its own frame, so without the
    // stitch pass every change of possession snaps all ten players to new
    // spots. Sampling a tenth of a game-second apart, nobody should cover
    // more ground than a sprint.
    if (n === 0) {
      let maxJump = 0;
      let worst = '';
      let prevSt = courtStateAt(plan, 0, fiveHome, fiveAway)!;
      for (let t = 0.1; t < total; t += 0.1) {
        const st = courtStateAt(plan, t, fiveHome, fiveAway)!;
        for (let i = 0; i < 10; i++) {
          const d = Math.hypot(st.players[i].x - prevSt.players[i].x, st.players[i].z - prevSt.players[i].z);
          if (d > maxJump) { maxJump = d; worst = `${st.players[i].name} at t=${t.toFixed(1)}s`; }
        }
        prevSt = st;
      }
      check('no teleports between possessions', maxJump < 3, `${maxJump.toFixed(2)}ft per 0.1s (${worst})`);
      console.log(`${play.padEnd(10)} max player movement ${maxJump.toFixed(2)} ft per 0.1 game-second`);
    }

    // Geometry: nobody leaves the building at any point in the quarter.
    for (let t = 0; t < total; t += 7) {
      const st = courtStateAt(plan, t, fiveHome, fiveAway);
      if (!st) { check('court state', false, `t=${t}`); continue; }
      check('ten players', st.players.length === 10, `${st.players.length}`);
      check('home five first', st.players.slice(0, 5).every((p) => p.side === 'home'));
      check('away five last', st.players.slice(5).every((p) => p.side === 'away'));
      for (const p of st.players) {
        check('player on court', Math.abs(p.x) < 60 && Math.abs(p.z) < 32, `${p.name} ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
        check('rotY finite', Number.isFinite(p.rotY));
      }
      check('ball in bounds', Math.abs(st.ball.x) < 60 && Math.abs(st.ball.z) < 32 && st.ball.y > -1 && st.ball.y < 25,
        `${st.ball.x.toFixed(0)},${st.ball.y.toFixed(1)},${st.ball.z.toFixed(0)}`);
    }
  }

  const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
  const top = [...scorers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  console.log(`${play.padEnd(10)} avg Q pts ${avg.toFixed(1)} (min ${Math.min(...totals)}, max ${Math.max(...totals)})`);
  console.log(`           top scorers: ${top.map(([n, p]) => `${n} ${(p / 40).toFixed(1)}`).join(', ')}`);
}
check('every shot style appears in sample', ALL_STYLES.every((s) => styleCounts[s] > 0),
  ALL_STYLES.filter((s) => styleCounts[s] === 0).join(','));
console.log('styles (160 Q): ' + ALL_STYLES.map((s) => `${s}=${styleCounts[s]}`).join(' '));
{
  const avgFB = stage3FbCount / 160;
  const avgOop = stage3OopCount / 160;
  const avgBlk = stage3BlkCount / 160;
  console.log(`stage3 (160 Q): fastBreak=${avgFB.toFixed(2)}/Q (${stage3FbCount}) `
    + `alley_oop=${avgOop.toFixed(2)}/Q (${stage3OopCount}) block=${avgBlk.toFixed(2)}/Q (${stage3BlkCount})`);
  check('fastBreak rate in [1.5, 4] per quarter', avgFB >= 1.5 && avgFB <= 4, `${avgFB.toFixed(2)}/Q`);
  check('alley_oop rate in [0.2, 1] per quarter', avgOop >= 0.2 && avgOop <= 1, `${avgOop.toFixed(2)}/Q`);
  check('block rate in [1.5, 4] per quarter', avgBlk >= 1.5 && avgBlk <= 4, `${avgBlk.toFixed(2)}/Q`);
  check('every fastBreak follows miss with rebounder and matches assistName', stage3BadFb === 0, `${stage3BadFb} (${stage3BadFbDetail})`);
  check('every alley_oop is assisted made dunk caught above 9 ft', stage3BadOop === 0, `${stage3BadOop} (${stage3BadOopDetail})`);
  check('every block is a missed 2pt deflected clear of rim at 8.5-11 ft', stage3BadBlk === 0, `${stage3BadBlk} (${stage3BadBlkDetail})`);
}

// Screen pacing (PLANO-3D Etapa 4b), driven the way WatchGameScreen drives it:
// 60 fps frames through advanceClock. Between cuts nobody may move faster on
// screen than the director's SCREEN_SPRINT (ft per REAL second, 5% slack for
// frame sampling); every shot must be on screen; and a quarter has to fit a
// watchable length at normal speed.
{
  const FRAME = 1 / 60;
  let worstSpeed = 0;
  let worstAt = '';
  const quarterReal: number[] = [];
  let shotsSeen = 0;
  let shotsTotal = 0;
  let cuts = 0;
  const dribCounts: Record<DribbleVariant, number> = { normal: 0, protect: 0, cross: 0, between: 0, hesi: 0, push: 0 };
  const s2Counts = { post: 0, post_d: 0, closeout: 0, on_ball: 0, help: 0, box_out: 0, block: 0 };
  let badHandSwitch = 0;
  let badHandDetail = '';
  let badPostAngle = 0;
  let minPostAngle = 180;
  let maxHighlightBallJump = 0;
  let maxHighlightBallAt = '';
  let fbCutEntries = 0;
  let fbStartHolderBad = 0;
  for (const play of PLAYS) {
    for (let n = 0; n < 10; n++) {
      const plan = planQuarter({
        home, away, players, coaches: {}, fiveHome, fiveAway,
        userSide: 'home', play, timeout: false, quarter: 1, from: 0,
      });
      const total = quarterSeconds(1);
      let t = 0;
      let real = 0;
      let prev = courtStateAt(plan, 0, fiveHome, fiveAway)!;
      let prevPoss: Possession | null = plan.possessions[0] ?? null;
      const seen = new Set<number>();
      while (t < total && real < 3600) {
        const step = advanceClock(plan, t, FRAME, { speed: 1, userSide: 'home' });
        real += FRAME;
        t = Math.min(total, step.seconds);
        // A shot is on screen when some frame shows the ball in its last
        // game-second before the rim.
        let curPoss: Possession | null = null;
        plan.possessions.forEach((p, i) => {
          if (t >= p.shotAt - 1 && t <= p.shotAt) seen.add(i);
          if (t >= p.start && t < p.end) curPoss = p;
        });
        const st = courtStateAt(plan, t, fiveHome, fiveAway);
        if (!st) break;
        const cp = curPoss as Possession | null;
        if (cp && cp !== prevPoss && cp.fastBreak) {
          if (step.cut) fbCutEntries++;
          const reb: number | null = cp.beats[0].handler;
          const rebIdx = reb !== null ? (cp.side === 'home' ? 0 : 5) + reb : -1;
          const stAtStart = courtStateAt(plan, cp.start + 0.005, fiveHome, fiveAway);
          if (rebIdx < 0 || !stAtStart?.players[rebIdx]?.hasBall) fbStartHolderBad++;
        }
        if (step.cut) cuts++;
        else {
          const isHighlight = !!(cp && (cp.fastBreak || cp.style === 'alley_oop' || cp.blockedBy !== undefined))
            || !!(prevPoss && (prevPoss.fastBreak || prevPoss.style === 'alley_oop' || prevPoss.blockedBy !== undefined));
          if (isHighlight) {
            const bd = Math.hypot(st.ball.x - prev.ball.x, st.ball.y - prev.ball.y, st.ball.z - prev.ball.z);
            if (bd > maxHighlightBallJump) {
              maxHighlightBallJump = bd;
              maxHighlightBallAt = `${play} t=${t.toFixed(2)}s fb=${!!cp?.fastBreak} oop=${cp?.style === 'alley_oop'} blk=${cp?.blockedBy !== undefined}`;
            }
          }
          for (let i = 0; i < 10; i++) {
            const cur = st.players[i];
            const prv = prev.players[i];
            const v = Math.hypot(cur.x - prv.x, cur.z - prv.z) / FRAME;
            if (v > worstSpeed) { const ps = plan.possessions.find((q) => q.start <= t && t < q.end); worstSpeed = v; worstAt = `${play} ${cur.name} t=${t.toFixed(1)}s` + (ps ? ` frac ${((t - ps.start) / (ps.end - ps.start)).toFixed(2)} ${ps.side} ${ps.end - ps.start}s` : ''); }
            // Dribble hand may only flip on cross/between or after a loose ball.
            if (cur.action === 'dribble' && prv.action === 'dribble' && cur.playerId === prv.playerId
              && prv.hand && cur.hand && prv.hand !== cur.hand
              && cur.variant !== 'cross' && cur.variant !== 'between'
              && !prev.ball.inFlight && !st.ball.inFlight) {
              badHandSwitch++;
              if (!badHandDetail) badHandDetail = `${play} ${cur.name} ${prv.hand}->${cur.hand} (${cur.variant}) at t=${t.toFixed(2)}s`;
            }
          }
        }
        for (let i = 0; i < 10; i++) {
          const cur = st.players[i];
          if (cur.action === 'dribble' && cur.variant && cur.variant in dribCounts) {
            dribCounts[cur.variant as DribbleVariant]++;
          } else if (cur.action === 'post') {
            s2Counts.post++;
            const ang = angleToRimDeg(cur);
            if (ang < minPostAngle) minPostAngle = ang;
            if (ang <= 110) badPostAngle++;
          } else if (cur.action === 'post_d') s2Counts.post_d++;
          else if (cur.action === 'closeout') s2Counts.closeout++;
          else if (cur.action === 'on_ball') s2Counts.on_ball++;
          else if (cur.action === 'help') s2Counts.help++;
          else if (cur.action === 'box_out') s2Counts.box_out++;
          else if (cur.action === 'block') s2Counts.block++;
        }
        prev = st;
        prevPoss = cp;
      }
      quarterReal.push(real);
      shotsTotal += plan.possessions.filter((p) => p.shotAt < total).length;
      shotsSeen += seen.size;
    }
  }
  const avgQ = quarterReal.reduce((a, b) => a + b, 0) / quarterReal.length;
  check('screen speed is a sprint, not a teleport', worstSpeed <= SCREEN_SPRINT * 1.05, `${worstSpeed.toFixed(1)} ft/s (${worstAt})`);
  check('every shot is on screen', shotsSeen === shotsTotal, `${shotsSeen}/${shotsTotal}`);
  check('quarter fits target length (185-210 s)', avgQ >= 185 && avgQ <= 210, `${avgQ.toFixed(1)} s`);
  check('fastBreak starts without cut and ball in rebounder', fbCutEntries === 0 && fbStartHolderBad === 0,
    `cuts=${fbCutEntries} badHolder=${fbStartHolderBad}`);
  check('ball never jumps > 3 ft per 1/60s without cut on highlights', maxHighlightBallJump <= 3,
    `${maxHighlightBallJump.toFixed(2)} ft (${maxHighlightBallAt})`);
  const ALL_DRIB: DribbleVariant[] = ['normal', 'protect', 'cross', 'between', 'hesi', 'push'];
  check('every dribble variant appears', ALL_DRIB.every((d) => dribCounts[d] > 0),
    ALL_DRIB.filter((d) => dribCounts[d] === 0).join(','));
  check('every Stage 2 action appears', Object.values(s2Counts).every((c) => c > 0),
    Object.entries(s2Counts).filter(([, c]) => c === 0).map(([k]) => k).join(','));
  check('dribble hand never switches without cross/between/loose ball', badHandSwitch === 0, `${badHandSwitch} (${badHandDetail})`);
  check('post player stays back-to-rim (>110 deg)', s2Counts.post > 0 && badPostAngle === 0, `bad=${badPostAngle} min=${minPostAngle.toFixed(1)}deg`);
  console.log(`pacing: max on-screen speed ${worstSpeed.toFixed(1)} ft/s between cuts (limit ${SCREEN_SPRINT}); `
    + `quarter ${avgQ.toFixed(0)} s real at 1x (${Math.min(...quarterReal).toFixed(0)}-${Math.max(...quarterReal).toFixed(0)}); `
    + `${(cuts / quarterReal.length).toFixed(0)} cuts per quarter; shots on screen ${shotsSeen}/${shotsTotal}`);
  console.log('stage2 frames: ' + ALL_DRIB.map((d) => `${d}=${dribCounts[d]}`).join(' ')
    + ' | ' + Object.entries(s2Counts).map(([k, v]) => `${k}=${v}`).join(' '));
}

// Actions (PLANO-3D Etapa 4): every basket has its finish on screen before the
// ball reaches the rim -- the shooter in a shot/layup/dunk and his defender
// contesting -- and every assisted-shape trip shows the pass. Also prints how
// the made twos at the rim split between dunks and layups, and verifies post-shot
// reactions, pass catches, rim hangs, and courtStateAt determinism.
{
  let baskets = 0, finished = 0, contested = 0, passTrips = 0, passShown = 0, catchShown = 0, misses = 0, rebounded = 0;
  let reacted = 0, defDejected = 0, nonFtBaskets = 0, hangs = 0, hangShown = 0;
  let badReleaseAngle = 0, badReleaseDetail = '', bounceBad = 0;
  let detChecked = false, detOk = true;
  const finishes: Record<string, number> = { shot: 0, layup: 0, dunk: 0 };
  const passCounts: Record<PassVariant, number> = { chest: 0, bounce: 0, overhead: 0, lob: 0 };
  for (const play of PLAYS) {
    for (let n = 0; n < 10; n++) {
      const plan = planQuarter({
        home, away, players, coaches: {}, fiveHome, fiveAway,
        userSide: 'home', play, timeout: false, quarter: 1, from: 0,
      });
      // Determinism: reading the exact same instant twice must produce the exact same CourtState.
      if (!detChecked) {
        detChecked = true;
        for (const p of plan.possessions.slice(0, 12)) {
          const samples = [
            p.start + (p.end - p.start) * 0.55,
            p.shotAt - 0.15,
            p.shotAt + (p.end - p.shotAt) * 0.25,
            p.shotAt + (p.end - p.shotAt) * 0.70,
          ];
          for (const ts of samples) {
            const s1 = courtStateAt(plan, ts, fiveHome, fiveAway);
            const s2 = courtStateAt(plan, ts, fiveHome, fiveAway);
            if (JSON.stringify(s1) !== JSON.stringify(s2)) detOk = false;
          }
        }
      }
      for (const p of plan.possessions) {
        const ri = p.beats.findIndex((b) => b.release);
        const release = p.beats[ri].t;
        const gather = p.beats[ri - 1].t;
        // Sample the gather and the flight.
        const at = [gather + (release - gather) * 0.5, release + (p.shotAt - release) * 0.5];
        const shooterIdx = (p.side === 'home' ? 0 : 5) + p.shooter;
        const defIdx = (p.side === 'home' ? 5 : 0) + p.shooter;
        // Release facing: shooter must face the rim (<45 deg, hook <100 deg; reverse turns in air).
        if (p.style !== 'reverse') {
          const stRel = courtStateAt(plan, release, fiveHome, fiveAway)!;
          const deg = angleToRimDeg(stRel.players[shooterIdx]);
          const lim = p.style === 'hook' ? 100 : 45;
          if (deg >= lim) {
            badReleaseAngle++;
            if (!badReleaseDetail) badReleaseDetail = `${play} ${p.style} ${deg.toFixed(1)}deg >= ${lim}`;
          }
        }
        if (p.made) {
          baskets++;
          finishes[p.finish ?? 'shot']++;
          const ok = at.every((t) => {
            const st = courtStateAt(plan, t, fiveHome, fiveAway)!;
            return st.players[shooterIdx].action === (p.finish ?? 'shot');
          });
          if (ok) finished++;
          const st = courtStateAt(plan, at[1], fiveHome, fiveAway)!;
          // Free throws go up uncontested.
          if (p.freeThrow || st.players[defIdx].action === 'contest') contested++;
          // Post-shot reactions after shotAt (past the follow-through hold / hang window).
          const after = p.shotAt + (p.end - p.shotAt) * 0.7;
          const stAfter = courtStateAt(plan, after, fiveHome, fiveAway)!;
          if (stAfter.players[shooterIdx].action === 'celebrate') reacted++;
          if (!p.freeThrow) {
            nonFtBaskets++;
            if (stAfter.players[defIdx].action === 'dejected') defDejected++;
          }
          if (p.style === 'hang') {
            hangs++;
            const stHang = courtStateAt(plan, p.shotAt + (p.end - p.shotAt) * 0.2, fiveHome, fiveAway)!;
            if (stHang.players[shooterIdx].action === 'hang') hangShown++;
          }
        }
        // Every pass in the trip shows the passer passing mid-flight and the receiver catching late-flight.
        p.beats.forEach((b, k) => {
          if (!b.pass || b.handler === null) return;
          passTrips++;
          const nextT = p.beats[k + 1].t;
          const mid = b.t + (nextT - b.t) * 0.5;
          const st = courtStateAt(plan, mid, fiveHome, fiveAway)!;
          const passerP = st.players[(p.side === 'home' ? 0 : 5) + b.handler];
          if (passerP.action === 'pass' && st.ball.inFlight) passShown++;
          const pv = passerP.variant as PassVariant | undefined;
          if (pv && pv in passCounts) passCounts[pv]++;
          if (pv === 'bounce') {
            // Verify bounce pass dips below y < 0.6 exactly once (at ~60% of the flight).
            let touches = 0;
            let below = false;
            for (let s = 1; s < 25; s++) {
              const ts = b.t + ((nextT - b.t) * s) / 25;
              const sb = courtStateAt(plan, ts, fiveHome, fiveAway)!;
              const isLow = sb.ball.y < 0.6;
              if (isLow && !below) touches++;
              below = isLow;
            }
            if (touches !== 1) bounceBad++;
          }
          const recv = p.beats[k + 1].handler;
          if (recv !== null && recv !== b.handler) {
            const late = b.t + (nextT - b.t) * 0.7;
            const stLate = courtStateAt(plan, late, fiveHome, fiveAway)!;
            const rp = stLate.players[(p.side === 'home' ? 0 : 5) + recv];
            if (rp.action === 'catch' && (rp.actionT ?? 0) > 0 && (rp.actionT ?? 0) < 1) catchShown++;
          }
        });
        // A miss is rebounded: a defender is in the 'rebound' action on the way down.
        if (!p.made) {
          misses++;
          const rb = p.beats.find((b) => b.rebounder !== undefined);
          if (rb) {
            const st = courtStateAt(plan, p.shotAt + (p.end - p.shotAt) * 0.5, fiveHome, fiveAway)!;
            if (st.players[(p.side === 'home' ? 5 : 0) + rb.rebounder!].action === 'rebound') rebounded++;
          }
        }
      }
    }
  }
  check('every basket shows its finish', finished === baskets, `${finished}/${baskets}`);
  check('every basket is contested', contested === baskets, `${contested}/${baskets}`);
  check('every basket has a post-shot reaction', reacted === baskets, `${reacted}/${baskets}`);
  check('defender reacts dejected on made FG', defDejected === nonFtBaskets, `${defDejected}/${nonFtBaskets}`);
  check('hang dunks show rim hang', hangShown === hangs, `${hangShown}/${hangs}`);
  check('every pass is shown', passShown === passTrips, `${passShown}/${passTrips}`);
  check('every pass has a catch', catchShown === passTrips, `${catchShown}/${passTrips}`);
  check('every pass variant appears', passCounts.chest > 0 && passCounts.bounce > 0 && passCounts.overhead > 0 && passCounts.lob > 0,
    `chest=${passCounts.chest} bounce=${passCounts.bounce} overhead=${passCounts.overhead} lob=${passCounts.lob}`);
  check('every bounce pass touches y < 0.6 once', passCounts.bounce > 0 && bounceBad === 0, `${bounceBad}/${passCounts.bounce}`);
  check('shooter faces rim at release (<45 deg, hook <100 deg)', badReleaseAngle === 0, `${badReleaseAngle} (${badReleaseDetail})`);
  check('every miss is rebounded', rebounded === misses, `${rebounded}/${misses}`);
  check('courtStateAt is deterministic for same instant', detOk);
  const rim = finishes.layup + finishes.dunk;
  const passTot = passCounts.chest + passCounts.bounce + passCounts.overhead + passCounts.lob || 1;
  const pPct = (v: number) => `${Math.round((100 * v) / passTot)}%`;
  console.log(`actions: ${finished}/${baskets} baskets show their finish, ${reacted}/${baskets} post-shot reactions, `
    + `${passShown}/${passTrips} passes (${catchShown}/${passTrips} catches), ${hangShown}/${hangs} hangs; `
    + `made: ${finishes.shot} jumpers, ${finishes.layup} layups, ${finishes.dunk} dunks `
    + `(${rim ? Math.round((100 * finishes.dunk) / rim) : 0}% of finishes at the rim)`);
  console.log(`passes (${passTot}): chest ${pPct(passCounts.chest)} (${passCounts.chest}), `
    + `bounce ${pPct(passCounts.bounce)} (${passCounts.bounce}), `
    + `overhead ${pPct(passCounts.overhead)} (${passCounts.overhead}), `
    + `lob ${pPct(passCounts.lob)} (${passCounts.lob})`);
}

// Stage 3 invariants: staging never alters results, and restagePossession never leaves a fastBreak after a make.
{
  const snapOutcome = (ps: Possession[]) => ps.map((p) => ({
    side: p.side, start: p.start, end: p.end, shotAt: p.shotAt,
    made: p.made, points: p.points, scorerName: p.scorerName,
    assistName: p.assistName, shooter: p.shooter, finish: p.finish,
  }));
  let outcomeDiffs = 0;
  let stagedSeen = 0;
  for (let n = 0; n < 20; n++) {
    const base = planQuarter({
      home, away, players, coaches: {}, fiveHome, fiveAway,
      userSide: 'home', play: PLAYS[n % PLAYS.length], timeout: false, quarter: 1, from: 0,
      skipHighlights: true,
    });
    const beforeSnap = JSON.stringify(snapOutcome(base.possessions));
    stageHighlights(base.possessions);
    stitch(base.possessions);
    const afterSnap = JSON.stringify(snapOutcome(base.possessions));
    if (beforeSnap !== afterSnap) outcomeDiffs++;
    stagedSeen += base.possessions.filter((p) => p.fastBreak || p.style === 'alley_oop' || p.blockedBy !== undefined).length;
  }
  check('stageHighlights never changes outcomes', outcomeDiffs === 0 && stagedSeen > 0,
    `diffs=${outcomeDiffs} staged=${stagedSeen}`);

  let restageTested = 0;
  let fbAfterMake = 0;
  let restagedWasFb = 0;
  for (let n = 0; n < 30 && restageTested < 12; n++) {
    const pl = planQuarter({
      home, away, players, coaches: {}, fiveHome, fiveAway,
      userSide: 'home', play: PLAYS[n % PLAYS.length], timeout: false, quarter: 1, from: 0,
    });
    const fbIdx = pl.possessions.findIndex((p, k) => k > 0 && p.fastBreak && !pl.possessions[k - 1].freeThrow);
    if (fbIdx < 1) continue;
    const prev = pl.possessions[fbIdx - 1];
    const mustFive = prev.side === 'home' ? (prev.fiveHome ?? fiveHome) : (prev.fiveAway ?? fiveAway);
    const res = restagePossession(pl, players, {
      side: prev.side,
      mustHave: mustFive.players[0].playerId,
      play: 'pick_roll',
      made: true,
      points: 2,
      shotKind: 2,
      after: prev.start - 0.01,
    });
    if (!res) continue;
    restageTested++;
    if (res.plan.possessions[fbIdx - 1].fastBreak) restagedWasFb++;
    for (let k = 1; k < res.plan.possessions.length; k++) {
      if (res.plan.possessions[k].fastBreak && res.plan.possessions[k - 1].made) fbAfterMake++;
    }
  }
  check('after restagePossession no fastBreak follows a made basket', restageTested > 0 && fbAfterMake === 0 && restagedWasFb === 0,
    `tested=${restageTested} fbAfterMake=${fbAfterMake} restagedFb=${restagedWasFb}`);
}

// A timeout mid-quarter must not rewrite points already on the board.
const plan = planQuarter({
  home, away, players, coaches: {}, fiveHome, fiveAway,
  userSide: 'home', play: 'pick_roll', timeout: false, quarter: 1, from: 0,
});
const cut = 400;
const before = plan.possessions.filter((p) => p.made && p.shotAt <= cut)
  .reduce((acc, p) => acc + (p.side === 'home' ? p.points : 0), 0);
const rest = planQuarter({
  home, away, players, coaches: {}, fiveHome, fiveAway,
  userSide: 'home', play: 'iso', timeout: true, quarter: 1, from: cut,
});
const merged = [...plan.possessions.filter((p) => p.start < cut), ...rest.possessions];
const afterSame = merged.filter((p) => p.made && p.shotAt <= cut)
  .reduce((acc, p) => acc + (p.side === 'home' ? p.points : 0), 0);
check('timeout keeps scored points', before === afterSame, `${before} vs ${afterSame}`);
check('timeout only replans remainder', rest.possessions.every((p) => p.start >= cut));
console.log(`timeout: ${before} pts kept, remainder replanned from ${cut}s (${rest.possessions.length} new possessions)`);

// Full games, driven exactly the way WatchGameScreen drives them: plan a
// quarter, sum the baskets that actually went in, go to overtime on a tie.
// This is the number that gets pinned into the season, so it has to look like
// a basketball score and never like a draw.
// The rotation carries from quarter to quarter -- the five and everyone's
// energy at the buzzer, plus the break's recovery -- exactly as the screen
// threads it. `autoHome: false` is a GM who never subs: the starters play it out.
interface GameResult { h: number; a: number; q: number; minutes: Map<string, number>; q4Home: number; badFives: number }
const playGame = (play: WatchPlay, autoHome: boolean): GameResult => {
  let h = 0;
  let a = 0;
  let q = 0;
  let q4Home = 0;
  let badFives = 0;
  let fh: FiveOnCourt = fiveHome;
  let fa: FiveOnCourt = fiveAway;
  let energy: Energy | undefined;
  const minutes = new Map<string, number>();
  while (q < 4 || h === a) {
    q += 1;
    if (q > 8) { h += 1; break; }
    const plan = planQuarter({
      home, away, players, coaches: {}, fiveHome: fh, fiveAway: fa, energy,
      autoSubs: { home: autoHome, away: true },
      userSide: 'home', play, timeout: false, quarter: q, from: 0,
    });
    for (const p of plan.possessions) {
      const secs = p.end - p.start;
      for (const pl of p.fiveHome!.players) minutes.set(pl.playerId, (minutes.get(pl.playerId) ?? 0) + secs / 60);
      // Five distinct bodies, every one of them on the roster.
      const ids = p.fiveHome!.players.map((x) => x.playerId);
      if (new Set(ids).size !== 5 || !ids.every((id) => home.roster.includes(id))) badFives++;
      const idsA = p.fiveAway!.players.map((x) => x.playerId);
      if (new Set(idsA).size !== 5 || !idsA.every((id) => away.roster.includes(id))) badFives++;
      if (!p.made) continue;
      if (p.side === 'home') h += p.points; else a += p.points;
      if (q === 4 && p.side === 'home') q4Home += p.points;
    }
    fh = plan.endFiveHome;
    fa = plan.endFiveAway;
    energy = breakRecovery(plan.endEnergy, q);
  }
  return { h, a, q, minutes, q4Home, badFives };
};

const finals: number[] = [];
let overtimes = 0;
let ties = 0;
let badFives = 0;
const minutesSum = new Map<string, number>();
const q4Auto: number[] = [];
const GAMES = 300;
for (let g = 0; g < GAMES; g++) {
  const r = playGame(PLAYS[g % PLAYS.length], true);
  if (r.q > 4) overtimes++;
  if (r.h === r.a) ties++;
  badFives += r.badFives;
  finals.push(r.h, r.a);
  if (r.q === 4) q4Auto.push(r.q4Home);
  r.minutes.forEach((m, id) => minutesSum.set(id, (minutesSum.get(id) ?? 0) + m));
}
check('every five is five distinct rostered players', badFives === 0, `${badFives}`);

// Minutes the automatic rotation hands out, against what the season's box
// score gives the same players (getRotationWeights' curve: ~36 for the top
// starter tapering to the end of the bench).
const perGame = [...minutesSum.entries()].map(([id, m]) => ({ id, m: m / GAMES })).sort((x, y) => y.m - x.m);
console.log('\nminutes per game, automatic rotation (home):');
console.log('  ' + perGame.map((x) => `${players[x.id].name.split(' ').pop()} ${x.m.toFixed(1)}`).join(' | '));
const starterIds = fiveHome.players.map((p) => p.playerId);
const starterMin = perGame.filter((x) => starterIds.includes(x.id)).map((x) => x.m);
const benchMin = perGame.filter((x) => !starterIds.includes(x.id)).reduce((s2, x) => s2 + x.m, 0);
check('starters play real-NBA starter minutes', starterMin.every((m) => m >= 26 && m <= 40),
  starterMin.map((m) => m.toFixed(1)).join(','));
check('the bench actually plays', benchMin >= 40 && benchMin <= 110, benchMin.toFixed(1));

// Riding the starters: stronger names on the floor, but they wear down. The
// fourth quarter is where it shows.
const q4Ride: number[] = [];
let rideMinutes = 0;
for (let g = 0; g < GAMES; g++) {
  const r = playGame(PLAYS[g % PLAYS.length], false);
  if (r.q === 4) q4Ride.push(r.q4Home);
  rideMinutes += starterIds.reduce((s2, id) => s2 + (r.minutes.get(id) ?? 0), 0) / 5;
}
const avgOf = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / (xs.length || 1);
console.log(`4th quarter, home: auto rotation ${avgOf(q4Auto).toFixed(1)} pts vs starters all game ${avgOf(q4Ride).toFixed(1)} pts (starters ${(rideMinutes / GAMES).toFixed(1)} min)`);
check('a five that never rests fades late', avgOf(q4Ride) < avgOf(q4Auto) - 1,
  `${avgOf(q4Ride).toFixed(1)} vs ${avgOf(q4Auto).toFixed(1)}`);

// What the screen played is what the season records: the minutes go into the
// box score, and through it into load. A GM who rides his starters pays for it
// in the very next game's injury risk.
{
  const loadAfter = (autoHome: boolean) => {
    const r = playGame('pick_roll', autoHome);
    const minutes: { [id: string]: number } = {};
    r.minutes.forEach((m, id) => { minutes[id] = m; });
    const ps: { [k: string]: Player } = JSON.parse(JSON.stringify(players));
    const team = JSON.parse(JSON.stringify(home));
    team.wins = 1; team.losses = 0;
    simulationEngine.recordGameStats(team, 110, 100, ps, minutes);
    const mpg = starterIds.map((id) => ps[id].seasonStats?.mpg ?? 0);
    return { load: starterIds.reduce((acc, id) => acc + (ps[id].load ?? 0), 0) / 5, mpg };
  };
  const auto = loadAfter(true);
  const ride = loadAfter(false);
  console.log(`load after one game, starters: auto rotation ${auto.load.toFixed(1)} vs never subbed ${ride.load.toFixed(1)}`);
  check('box score records the minutes played on screen', ride.mpg.every((m) => m > 44), ride.mpg.map((m) => m.toFixed(0)).join(','));
  check('riding the starters costs load', ride.load > auto.load + 3, `${ride.load.toFixed(1)} vs ${auto.load.toFixed(1)}`);
}

// The GM's own five survives the coach. Seen live before the fix: swap a
// reserve in for a starter, and the automatic rotation sent the starter back
// at the very first dead ball.
{
  const reserve = home.roster.find((id) => !starterIds.includes(id) && players[id] && players[id].ovr >= 70)!;
  const mine = { ...fiveHome, players: fiveHome.players.map((p, i) => (i === 1 ? { playerId: reserve, name: players[reserve].name, slot: p.slot } : p)) };
  const chosen = mine.players.map((p) => p.playerId);
  const plan = planQuarter({
    home, away, players, coaches: {}, fiveHome: mine, fiveAway,
    userPriority: [...chosen, ...getRotationWeights(home, players).ids.filter((id) => !chosen.includes(id))],
    userSide: 'home', play: 'pick_roll', timeout: false, quarter: 1, from: 0,
  });
  const early = plan.possessions.filter((p) => p.start < 180);
  // ...and behind it the coach still only uses his rotation.
  const rotationIds = new Set([...chosen, ...getRotationWeights(home, players).ids]);
  check('nobody outside the rotation plays', plan.possessions.every((p) => p.fiveHome!.players.every((x) => rotationIds.has(x.playerId))));
  check("the GM's choice is not undone at the next dead ball",
    early.every((p) => p.fiveHome!.players.some((x) => x.playerId === reserve)), players[reserve].name);
}

// A timeout reads the rotation as it stood, so the remainder starts from the
// same five and the same legs.
{
  const pl = planQuarter({
    home, away, players, coaches: {}, fiveHome, fiveAway,
    userSide: 'home', play: 'pick_roll', timeout: false, quarter: 1, from: 0,
  });
  const at = rotationAt(pl, 500);
  check('rotation readable mid-quarter', !!at && at.fiveHome.players.length === 5 && Object.keys(at.energy).length > 10);
}
const lo = Math.min(...finals);
const hi = Math.max(...finals);
const mean = finals.reduce((x, y) => x + y, 0) / finals.length;
check('no ties ever reach the season', ties === 0, `${ties}`);

// Checked on the CENTRE of the distribution, not its edges.
//
// This used to assert that the observed min and max of 300 games fell inside a
// band, which is the same sample-size trap diagnose_season.ts already had to
// drop: the extreme of a sample is not a property of the model, it drifts
// outward the more you run, and the only way to keep such a check passing is to
// widen it forever. It flipped on roughly one run in four. The mean and the
// spread are stable at any sample size and say the same thing about whether the
// watched game produces basketball.
const sorted = [...finals].sort((x, y) => x - y);
const pct = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
const sd = Math.sqrt(finals.reduce((s, v) => s + (v - mean) ** 2, 0) / finals.length);
check('watched games score like the rest of the league', mean >= 110 && mean <= 122, mean.toFixed(1));
check('watched games carry a real spread', sd >= 10 && sd <= 16, sd.toFixed(1));
check('the bulk of scores is plausible', pct(0.05) >= 88 && pct(0.95) <= 145,
  `p5 ${pct(0.05)} / p95 ${pct(0.95)}`);
console.log(`\n300 full games: avg ${mean.toFixed(1)} pts, range ${lo}-${hi}, ${overtimes} went to OT, ${ties} ties`);

// --- Game 7 tactics: a risk profile, not a ranking ---
// Per quarter, the user's margin and its spread under each tactic. "defesa"
// must be the steady one (protect a lead), "isolar"/"ritmo" the streaky ones
// (chase), and none may simply dominate on both counts.
{
  const tacticStats = (tactic: LiveTactic | null) => {
    const margins: number[] = [];
    for (let n = 0; n < 1500; n++) {
      const plan = planQuarter({
        home, away, players, coaches: {}, fiveHome, fiveAway,
        userSide: 'home', play: 'pick_roll', tactic, timeout: false, quarter: 1, from: 0,
      });
      margins.push(plan.pointsHome - plan.pointsAway);
    }
    const m = margins.reduce((x, y) => x + y, 0) / margins.length;
    return { m, sd: Math.sqrt(margins.reduce((acc, v) => acc + (v - m) ** 2, 0) / margins.length) };
  };
  const none = tacticStats(null);
  const t = { defesa: tacticStats('defesa'), ritmo: tacticStats('ritmo'), isolar: tacticStats('isolar') };
  console.log(`\nTáticas do jogo 7 (margem por quarto): nenhuma ${none.m.toFixed(2)}±${none.sd.toFixed(1)}`
    + Object.entries(t).map(([k, v]) => ` | ${k} ${v.m.toFixed(2)}±${v.sd.toFixed(1)}`).join(''));
  check('toda tática rende mais que nenhuma', Object.values(t).every((v) => v.m > none.m + 0.3));
  check('defesa é a mais estável', t.defesa.sd < none.sd - 0.3 && t.defesa.sd < t.ritmo.sd && t.defesa.sd < t.isolar.sd);
  check('isolar é a mais arriscada', t.isolar.sd > none.sd + 0.5);
  check('nenhuma tática domina (mais margem E menos risco que outra)',
    !(t.isolar.m > t.defesa.m + 0.5 && t.isolar.sd <= t.defesa.sd) && !(t.defesa.m > t.isolar.m + 0.5 && t.defesa.sd >= t.isolar.sd));
}

// --- Watching is not a free edge over simulating ---
// Every play used to add points a quarter whatever the opponent, and "Pular"
// kept the call running: opening a game and skipping it won 78-88% at home
// against 59% simulated. Now a play is worth only its matchup (zero on average
// over the four), a timeout pays only against a run, and skipped periods are
// the sim's. Measured over random matchups, the user at home.
{
  const PLAYS4: WatchPlay[] = ['pick_roll', 'pindown', 'post_up', 'iso'];
  // With 500 games the noise of the average margin (about 0.9 points between
  // two plans) was as big as the gap to the limits below, so the check failed
  // by luck.
  const GAMES_W = 5000;
  const pairs = Array.from({ length: GAMES_W }, () => {
    const a = teamsData[Math.floor(Math.random() * teamsData.length)];
    let b = a;
    while (b === a) b = teamsData[Math.floor(Math.random() * teamsData.length)];
    return [a, b] as const;
  });
  // A whole game in four planned quarters, the call picked per quarter.
  const watchedMargin = (h: typeof home, a: typeof away, pick: (fa: FiveOnCourt) => WatchPlay | null) => {
    const fh = buildFive(h, players, 'home');
    const fa = buildFive(a, players, 'away');
    let m = 0;
    for (let q = 1; q <= 4; q++) {
      const call = pick(fa);
      const plan = planQuarter({
        home: h, away: a, players, coaches: {}, fiveHome: fh, fiveAway: fa,
        userSide: 'home', play: call ?? 'pick_roll', coached: call !== null, timeout: false, quarter: q, from: 0,
      });
      m += plan.pointsHome - plan.pointsAway;
    }
    return m;
  };
  const summary = (margins: number[]) => ({
    win: margins.filter((x) => x > 0).length / margins.length + margins.filter((x) => x === 0).length / (2 * margins.length),
    mean: margins.reduce((x, y) => x + y, 0) / margins.length,
  });
  const sim = summary(pairs.map(([h, a]) => {
    const r = simulationEngine.simulateGame(h, a, players, h.id, {});
    return r.winner.id === h.id ? r.scoreWinner - r.scoreLoser : r.scoreLoser - r.scoreWinner;
  }));
  const skipped = summary(pairs.map(([h, a]) => watchedMargin(h, a, () => null)));
  const blind = summary(pairs.map(([h, a]) => watchedMargin(h, a, () => PLAYS4[Math.floor(Math.random() * 4)])));
  const always = PLAYS4.map((p) => ({ p, ...summary(pairs.map(([h, a]) => watchedMargin(h, a, () => p))) }));
  const best = summary(pairs.map(([h, a]) => watchedMargin(h, a, (fa) =>
    [...PLAYS4].sort((x, y) => playMatchup(y, fa, players) - playMatchup(x, fa, players))[0])));
  const pct = (v: number) => `${(100 * v).toFixed(0)}%`;
  console.log(`\nAssistir x simular (${GAMES_W} jogos em casa): simulado ${pct(sim.win)} (${sim.mean.toFixed(1)}), pulado ${pct(skipped.win)} (${skipped.mean.toFixed(1)}), `
    + `jogada às cegas ${pct(blind.win)} (${blind.mean.toFixed(1)}), sempre a melhor do confronto ${pct(best.win)} (${best.mean.toFixed(1)})`);
  console.log('  sempre a mesma: ' + always.map((x) => `${x.p} ${pct(x.win)} (${x.mean.toFixed(1)})`).join(', '));
  check('pular o jogo não rende mais que simular', Math.abs(skipped.mean - sim.mean) < 2, `${skipped.mean.toFixed(1)} vs ${sim.mean.toFixed(1)}`);
  check('jogada às cegas não rende mais que pular', blind.mean - skipped.mean < 1, `${blind.mean.toFixed(1)} vs ${skipped.mean.toFixed(1)}`);
  check('nenhuma jogada fixa vira vantagem', always.every((x) => x.mean - skipped.mean < 1.5),
    always.map((x) => `${x.p} ${x.mean.toFixed(1)}`).join(' '));
  check('ler o confronto vale alguma coisa', best.mean - blind.mean > 1, `${best.mean.toFixed(1)} vs ${blind.mean.toFixed(1)}`);
  check('mas não decide o jogo sozinho', best.win - sim.win < 0.12, `${pct(best.win)} vs ${pct(sim.win)}`);

  // The timeout's bump: only against a run.
  const tq = (timeout: boolean, runAgainstPts: number) => {
    let m = 0;
    for (let n = 0; n < 2000; n++) {
      const plan = planQuarter({
        home, away, players, coaches: {}, fiveHome, fiveAway,
        userSide: 'home', play: 'pick_roll', timeout, runAgainst: runAgainstPts, quarter: 1, from: 0,
      });
      m += plan.pointsHome - plan.pointsAway;
    }
    return m / 2000;
  };
  const noTimeout = tq(false, 0);
  const calm = tq(true, 0);
  const run = tq(true, TIMEOUT_RUN + 2);
  console.log(`tempo técnico (margem por quarto): sem tempo ${noTimeout.toFixed(2)}, tempo sem arrancada contra ${calm.toFixed(2)}, contra uma arrancada ${run.toFixed(2)}`);
  check('tempo sem arrancada contra não rende pontos', Math.abs(calm - noTimeout) < 0.6, `${calm.toFixed(2)} vs ${noTimeout.toFixed(2)}`);
  check('tempo contra uma arrancada rende o bônus', run - noTimeout > TIMEOUT_BONUS - 1, `${run.toFixed(2)} vs ${noTimeout.toFixed(2)}`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
