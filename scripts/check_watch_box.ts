// Checks services/watchBox.ts against real rosters and watchDirector plans:
// period partials sum to the exact shown total (including career adjustments
// and OT tiebreaker), player points sum to made baskets, mid-quarter skips and
// timeouts never double-count, and restagePossession is counted once.
import './harness';
import { teamsData, playersData } from '../constants';
import {
  buildFive,
  planQuarter,
  restagePossession,
  quarterSeconds,
  breakRecovery,
  rotationAt,
  initialEnergy,
  REGULATION_QUARTERS,
  type QuarterPlan,
} from '../services/watchDirector';
import {
  createWatchBox,
  recordPossession,
  recordFromPlan,
  recordPeriodEnd,
  periodLine,
  topScorers,
  gameLeader,
  playerLine,
} from '../services/watchBox';

const home = teamsData[0];
const away = teamsData[1];
const players = playersData;

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label} ${detail}`);
  }
};

const basketPoints = (plan: QuarterPlan) => {
  let homePts = 0;
  let awayPts = 0;
  for (const p of plan.possessions) {
    if (!p.made) continue;
    if (p.side === 'home') homePts += p.points;
    else awayPts += p.points;
  }
  return { home: homePts, away: awayPts };
};

// 1. Full 4-quarter game with career-style shown score adjustments.
{
  const box = createWatchBox(home, away, players);
  let fh = buildFive(home, players, 'home');
  let fa = buildFive(away, players, 'away');
  let energy = initialEnergy([home, away], players);
  let rawHome = 0;
  let rawAway = 0;
  let adjHome = 0;
  let adjAway = 0;

  for (let q = 1; q <= REGULATION_QUARTERS; q++) {
    const plan = planQuarter({
      home, away, players, coaches: {}, fiveHome: fh, fiveAway: fa, energy,
      userSide: 'home', play: 'pick_roll', timeout: false, quarter: q, from: 0,
    });
    const cursor = recordFromPlan(box, plan, 0);
    check(`q${q}: cursor reaches end`, cursor === plan.possessions.length, `${cursor} vs ${plan.possessions.length}`);
    const pts = basketPoints(plan);
    rawHome += pts.home;
    rawAway += pts.away;
    // Simulate fractional career moment adjustments landing in Q2 and Q4.
    if (q === 2) adjHome += 1.4;
    if (q === 4) { adjHome += 0.8; adjAway -= 0.7; }
    recordPeriodEnd(box, q, { home: rawHome + Math.round(adjHome), away: rawAway + Math.round(adjAway) });
    fh = plan.endFiveHome;
    fa = plan.endFiveAway;
    energy = breakRecovery(plan.endEnergy, q);
  }

  const line = periodLine(box);
  check('4q: four period rows', line.length === 4, `${line.length}`);
  check('4q: labels 1º..4º', line.map((r) => r.label).join(',') === '1º,2º,3º,4º', line.map((r) => r.label).join(','));
  const sumH = line.reduce((s, r) => s + r.home, 0);
  const sumA = line.reduce((s, r) => s + r.away, 0);
  check('4q: partials sum to shown home', sumH === rawHome + Math.round(adjHome), `${sumH} vs ${rawHome + Math.round(adjHome)}`);
  check('4q: partials sum to shown away', sumA === rawAway + Math.round(adjAway), `${sumA} vs ${rawAway + Math.round(adjAway)}`);

  const allHomePts = topScorers(box, 'home').reduce((s, p) => s + p.pts, 0);
  const allAwayPts = topScorers(box, 'away').reduce((s, p) => s + p.pts, 0);
  check('4q: player points equal home baskets', allHomePts === rawHome, `${allHomePts} vs ${rawHome}`);
  check('4q: player points equal away baskets', allAwayPts === rawAway, `${allAwayPts} vs ${rawAway}`);
  check('4q: roster ids resolved', topScorers(box).every((p) => p.id !== null && !!players[p.id!]));

  const leader = gameLeader(box);
  const top = topScorers(box)[0];
  check('4q: gameLeader matches top scorer pts', !!leader && !!top && leader.pts === top.pts, `${leader?.pts} vs ${top?.pts}`);
}

// 2. Mid-quarter skip (announce first half, skip to 520s, then skip to end of quarter).
{
  const box = createWatchBox(home, away, players);
  const fh = buildFive(home, players, 'home');
  const fa = buildFive(away, players, 'away');
  const plan = planQuarter({
    home, away, players, coaches: {}, fiveHome: fh, fiveAway: fa,
    userSide: 'home', play: 'pindown', timeout: false, quarter: 1, from: 0,
  });

  // Live announce up to 300s, skip to 520s, then finish the quarter.
  let fired = 0;
  for (const cutoff of [300, 520, quarterSeconds(1)]) {
    fired = recordFromPlan(box, plan, fired, cutoff);
  }
  // Extra idempotent call at end must not double-count.
  fired = recordFromPlan(box, plan, fired);
  const expected = basketPoints(plan);
  const gotH = topScorers(box, 'home').reduce((s, p) => s + p.pts, 0);
  const gotA = topScorers(box, 'away').reduce((s, p) => s + p.pts, 0);
  check('skip: home points match baskets exactly', gotH === expected.home, `${gotH} vs ${expected.home}`);
  check('skip: away points match baskets exactly', gotA === expected.away, `${gotA} vs ${expected.away}`);
}

// 3. Overtime (Q1..Q4 + P1 + P2 + final tiebreaker point).
{
  const box = createWatchBox(home, away, players);
  recordPeriodEnd(box, 1, { home: 26, away: 24 });
  recordPeriodEnd(box, 2, { home: 51, away: 52 });
  recordPeriodEnd(box, 3, { home: 77, away: 77 });
  recordPeriodEnd(box, 4, { home: 102, away: 102 });
  recordPeriodEnd(box, 5, { home: 112, away: 112 });
  // Simulate MAX_QUARTER +1 safety tiebreaker folded into the final period's shown score.
  recordPeriodEnd(box, 6, { home: 121, away: 120 });
  const line = periodLine(box);
  check('ot: six periods', line.length === 6, `${line.length}`);
  check('ot: labels include P1,P2', line.map((r) => r.label).join(',') === '1º,2º,3º,4º,P1,P2', line.map((r) => r.label).join(','));
  check('ot: P1 partial is 10-10', line[4].home === 10 && line[4].away === 10, `${line[4].home}-${line[4].away}`);
  check('ot: P2 partial includes tiebreaker 9-8', line[5].home === 9 && line[5].away === 8, `${line[5].home}-${line[5].away}`);
  check('ot: sum matches 121-120', line.reduce((s, r) => s + r.home, 0) === 121 && line.reduce((s, r) => s + r.away, 0) === 120);
}

// 4. Mid-quarter timeout: kept possessions lose fiveHome/fiveAway and must not double-count.
{
  const box = createWatchBox(home, away, players);
  const fh = buildFive(home, players, 'home');
  const fa = buildFive(away, players, 'away');
  const initialPlan = planQuarter({
    home, away, players, coaches: {}, fiveHome: fh, fiveAway: fa,
    userSide: 'home', play: 'post_up', timeout: false, quarter: 1, from: 0,
  });

  const timeoutAt = 360;
  let fired = recordFromPlan(box, initialPlan, 0, timeoutAt);

  // Mirror WatchGameScreen.callTimeout + openPlan: kept trips lose fiveHome/fiveAway.
  const at = rotationAt(initialPlan, timeoutAt);
  const kept = initialPlan.possessions
    .filter((p) => p.start < timeoutAt)
    .map((p) => ({ ...p, fiveHome: undefined, fiveAway: undefined }));
  const fresh = planQuarter({
    home, away, players, coaches: {},
    fiveHome: at?.fiveHome ?? fh,
    fiveAway: at?.fiveAway ?? fa,
    energy: at?.energy,
    userSide: 'home', play: 'iso', timeout: true, quarter: 1, from: timeoutAt,
  });
  const combined: QuarterPlan = { ...fresh, possessions: [...kept, ...fresh.possessions] };

  // Rebuild announce cursor as WatchGameScreen.openPlan does.
  let cursor = 0;
  while (cursor < combined.possessions.length && (combined.possessions[cursor].blockAt ?? combined.possessions[cursor].shotAt) <= timeoutAt) {
    cursor++;
  }
  check('timeout: rebuilt cursor matches prior fired count', cursor === fired, `${cursor} vs ${fired}`);

  // Finish the rest of the quarter.
  recordFromPlan(box, combined, cursor);
  const expected = basketPoints(combined);
  const gotH = topScorers(box, 'home').reduce((s, p) => s + p.pts, 0);
  const gotA = topScorers(box, 'away').reduce((s, p) => s + p.pts, 0);
  check('timeout: home points equal combined baskets', gotH === expected.home, `${gotH} vs ${expected.home}`);
  check('timeout: away points equal combined baskets', gotA === expected.away, `${gotA} vs ${expected.away}`);
  check('timeout: player ids survive stripped fives', topScorers(box).every((p) => p.id !== null));
}

// 5. restagePossession: career moment counted once with the restaged scorer/assist.
{
  const box = createWatchBox(home, away, players);
  const fh = buildFive(home, players, 'home');
  const fa = buildFive(away, players, 'away');
  const me = fh.players[0];
  const mate = fh.players[1];
  const plan = planQuarter({
    home, away, players, coaches: {}, fiveHome: fh, fiveAway: fa,
    userSide: 'home', play: 'pick_roll', timeout: false, coached: false, quarter: 1, from: 0,
  });

  const pauseAt = 240;
  const fired = recordFromPlan(box, plan, 0, pauseAt);
  const beforeMe = playerLine(box, 'home', me.playerId, me.name);
  const staged = restagePossession(plan, players, {
    side: 'home',
    mustHave: me.playerId,
    shooterId: mate.playerId,
    play: 'pick_roll',
    made: true,
    points: 2,
    shotKind: 2,
    assistId: me.playerId,
    after: pauseAt,
  });
  check('restage: staged possession found', !!staged);
  if (staged) {
    // Count only up to the staged possession's shotAt, verify assist credited once.
    const nextCursor = recordFromPlan(box, staged.plan, fired, staged.shotAt);
    const afterMe = playerLine(box, 'home', me.playerId, me.name);
    check('restage: assist recorded for career player', afterMe.ast >= beforeMe.ast + 1, `${beforeMe.ast} -> ${afterMe.ast}`);
    recordFromPlan(box, staged.plan, nextCursor);
    const expected = basketPoints(staged.plan);
    const gotH = topScorers(box, 'home').reduce((s, p) => s + p.pts, 0);
    const gotA = topScorers(box, 'away').reduce((s, p) => s + p.pts, 0);
    check('restage: home totals match restaged plan', gotH === expected.home, `${gotH} vs ${expected.home}`);
    check('restage: away totals match restaged plan', gotA === expected.away, `${gotA} vs ${expected.away}`);
  }
}

// 6. Direct recordPossession sanity check (missed shot ignored).
{
  const box = createWatchBox(home, away, players);
  const dummy = planQuarter({
    home, away, players, coaches: {},
    fiveHome: buildFive(home, players, 'home'),
    fiveAway: buildFive(away, players, 'away'),
    userSide: 'home', play: 'pick_roll', timeout: false, quarter: 1, from: 0,
  }).possessions.find((p) => !p.made);
  if (dummy) {
    recordPossession(box, dummy);
    check('miss: adds nothing to box', topScorers(box).length === 0);
  }
}

console.log(failures === 0 ? '\nALL WATCH BOX CHECKS PASSED' : `\n${failures} WATCH BOX CHECK(S) FAILED`);
