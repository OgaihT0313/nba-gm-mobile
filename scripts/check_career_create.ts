// Checks for Minha Carreira player creation (visual look + origin):
//   1. lookFromSeed(playerId) matches the legacy PlayerRig.setPlayer draw bit-for-bit.
//   2. normalizeCareerLook safely handles malformed save payloads.
//   3. Player.look survives save/load, draft, season rollover, trades, free agency,
//      bench selection and retirement; team-role colors track team changes.
//   4. Legacy saves without `look` or `origin` still open and play normally.
//   5. Each of the 4 origins applies its exact card effects on Day 0 of Season 1.
//   6. Across N careers per origin, average OVR after 3 seasons stays within +-2.5.
//
// Run via: npm run check -- career_create
import './harness';
import type { PlayerAttributes } from '../types';
import {
  DEFAULT_CAREER_LOOK,
  LOOK_BLACK,
  LOOK_WHITE,
  lookFromSeed,
  normalizeCareerLook,
  resolveLookForTeam,
  soleColorForShoe,
  type CareerLook,
} from '../services/career/careerLook';
import {
  CAREER_ORIGINS,
  pressLossMultiplier,
  type CareerOriginId,
} from '../services/career/careerOrigin';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  STARTING_OVR,
  attributesFor,
  defaultWeight,
  finishCombine,
  interviewScore,
  runCombineTest,
} from '../services/career/careerCreate';
import {
  me,
  myTeam,
  newCareer,
  runSummer,
  seasonLineFor,
  simDay,
  simPlayoffs,
} from '../services/career/careerLeague';
import {
  answerPress,
  freeAgencyOffers,
  relationsOf,
  requestTrade,
  signOffer,
} from '../services/career/careerLife';
import { chooseStoryOption } from '../services/career/careerStories';
import { retire } from '../services/career/careerLegacy';
import { canSpend, initialTrust, spendPoint } from '../services/career/careerTrust';
import type { CareerCreation, CareerState } from '../services/career/careerTypes';
import { benchFor } from '../components/court3d/benchRoster';

declare const process: { argv: string[] };
const PER_ORIGIN = Number(process.argv[2] ?? 12);

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${label}${detail ? `: ${detail}` : ''}`);
  }
};

/* ------------------------------------------------------------------ */
/* 1. Exact parity between legacy PlayerRig.setPlayer and lookFromSeed */
/* ------------------------------------------------------------------ */

const LEGACY_HAIR_TONES = ['#14110f', '#191411', '#261b14', '#382619', '#c8a45c'];
const LEGACY_EYE_TONES = ['#2b1b12', '#3a2417', '#4b311e', '#2f251b', '#4d4434'];
const LEGACY_LOUD_SHOES = ['#d6262e', '#c8f031', '#1fb5ad', '#ff7a1a', '#ff5fa2', '#3f6fe0', '#9b4dff'];

const legacySeeded = (id: string) => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

const legacyResolve = (playerId: string, team: { primary: string; secondary: string }) => {
  const pick = <T>(salt: string, list: T[]) => list[Math.floor(legacySeeded(playerId + salt) * list.length)];
  const hairRoll = legacySeeded(playerId + 'hairstyle');
  const hairStyleIdx = Math.min(7, hairRoll < 0.12 ? 0 : 1 + Math.floor(((hairRoll - 0.12) / 0.88) * 7));
  const hairColorRoll = legacySeeded(playerId + 'haircol');
  const hairHex = hairColorRoll < 0.56 ? LEGACY_HAIR_TONES[0]
    : hairColorRoll < 0.78 ? LEGACY_HAIR_TONES[1]
      : hairColorRoll < 0.90 ? LEGACY_HAIR_TONES[2]
        : hairColorRoll < 0.96 ? LEGACY_HAIR_TONES[3]
          : LEGACY_HAIR_TONES[4];
  const beardRoll = legacySeeded(playerId + 'beard');
  const beardIdx = beardRoll < 0.44 ? 0 : beardRoll < 0.68 ? 1 : beardRoll < 0.84 ? 2 : 3;
  const beardHex = hairHex === LEGACY_HAIR_TONES[4] ? LEGACY_HAIR_TONES[1] : hairHex;
  const eyeHex = pick('eye', LEGACY_EYE_TONES);

  const own = [LOOK_WHITE, LOOK_BLACK, team.primary, team.secondary];
  const headbandOn = legacySeeded(playerId + 'band') < 0.22;
  const headbandHex = pick('bandc', own);

  const sleeveSide = legacySeeded(playerId + 'sleeve');
  const sleeveHex = pick('sleevec', [LOOK_BLACK, LOOK_WHITE, team.primary]);
  const full = legacySeeded(playerId + 'full') < 0.48;
  const sleeveUpOn: [boolean, boolean] = [
    sleeveSide >= 0.20 && sleeveSide < 0.29,
    sleeveSide < 0.20,
  ];
  const sleeveForeOn: [boolean, boolean] = [
    sleeveUpOn[0] && full,
    sleeveUpOn[1] && full,
  ];

  const bands = legacySeeded(playerId + 'wrist');
  const wristHex = pick('wristc', own);
  const wristOn: [boolean, boolean] = [bands < 0.30, bands < 0.16 && !sleeveForeOn[1]];

  const leg = legacySeeded(playerId + 'leg');
  const legHex = pick('legc', [LOOK_BLACK, LOOK_WHITE]);
  const legSleeveOn: [boolean, boolean] = [leg < 0.11, leg >= 0.11 && leg < 0.20];
  const kneePadOn: [boolean, boolean] = [leg >= 0.20 && leg < 0.26, leg >= 0.26 && leg < 0.30];

  const sockHex = legacySeeded(playerId + 'sock') < 0.26 ? LOOK_BLACK : LOOK_WHITE;

  const shoe = legacySeeded(playerId + 'shoe');
  const shoeHex = shoe < 0.42 ? team.secondary
    : shoe < 0.62 ? LOOK_WHITE
      : shoe < 0.82 ? '#1a1b20'
        : pick('shoec', LEGACY_LOUD_SHOES);
  const soleHex = soleColorForShoe(shoeHex);
  const accentHex = shoeHex === team.secondary ? team.primary
    : shoeHex === LOOK_WHITE ? team.primary
      : team.secondary;

  return {
    hairStyleIdx, hairHex, beardIdx, beardHex, eyeHex,
    headbandOn, headbandHex, sleeveUpOn, sleeveForeOn, sleeveHex,
    wristOn, wristHex, legSleeveOn, kneePadOn, legHex,
    sockHex, shoeHex, soleHex, accentHex,
  };
};

const TEST_TEAMS = [
  { primary: '#007A33', secondary: '#FFFFFF' },
  { primary: '#552583', secondary: '#FDB927' },
  { primary: '#000000', secondary: '#C4CED4' },
  { primary: '#CE1141', secondary: '#111111' },
];

let parityMismatches = 0;
for (let i = 0; i < 500; i++) {
  const id = i === 0 ? '' : i < 200 ? `player_${i}` : i < 350 ? `career_teste_${i}_silva` : `nba-2026-${i * 7919}`;
  const team = TEST_TEAMS[i % TEST_TEAMS.length];
  const legacy = legacyResolve(id, team);
  const modern = resolveLookForTeam(lookFromSeed(id), team);
  if (JSON.stringify(legacy) !== JSON.stringify(modern)) {
    parityMismatches++;
    if (parityMismatches <= 3) {
      console.log(`  mismatch for ${id}:`, { legacy, modern });
    }
  }
}
check('lookFromSeed matches legacy draw for 500 ids', parityMismatches === 0, `${parityMismatches} mismatches`);

/* ------------------------------------------------------------------ */
/* 2. Malformed save normalization & role color following team swap    */
/* ------------------------------------------------------------------ */

const malformedCases: unknown[] = [
  null,
  undefined,
  'broken',
  42,
  { hair: 99, beard: -5, hairColor: 'neon', headband: 'bad', sleeve: { style: 'x', color: 123 }, socks: null, shoe: 'mars' },
  { hair: Number.NaN, beard: Number.POSITIVE_INFINITY, eyes: 7, wristband: {}, legwear: [] },
];
for (let i = 0; i < malformedCases.length; i++) {
  const n = normalizeCareerLook(malformedCases[i]);
  check(
    `normalizeCareerLook handles malformed #${i}`,
    n.hair >= 0 && n.hair <= 7 && n.beard >= 0 && n.beard <= 3 && !!resolveLookForTeam(n, TEST_TEAMS[0]).shoeHex,
  );
}
check('normalizeCareerLook clamps hair > 7 to 7', normalizeCareerLook({ hair: 42 }).hair === 7);
check('normalizeCareerLook clamps hair < 0 to 0', normalizeCareerLook({ hair: -3 }).hair === 0);

const roleLook: CareerLook = {
  hair: 5,
  hairColor: 'blonde',
  beard: 2,
  eyes: 'amber',
  headband: { style: 'on', color: 'primary' },
  sleeve: { style: 'both_full', color: 'secondary' },
  wristband: { style: 'left', color: 'white' },
  legwear: { style: 'pad_both', color: 'black' },
  socks: 'primary',
  shoe: 'team_secondary',
};
const onCeltics = resolveLookForTeam(roleLook, TEST_TEAMS[0]);
const onLakers = resolveLookForTeam(roleLook, TEST_TEAMS[1]);
check('role colors track team swap (headband)', onCeltics.headbandHex === '#007A33' && onLakers.headbandHex === '#552583');
check('role colors track team swap (sleeve)', onCeltics.sleeveHex === '#FFFFFF' && onLakers.sleeveHex === '#FDB927');
check('role colors track team swap (socks)', onCeltics.sockHex === '#007A33' && onLakers.sockHex === '#552583');
check('role colors track team swap (shoe)', onCeltics.shoeHex === '#FFFFFF' && onLakers.shoeHex === '#FDB927');
check('fixed colors stay fixed across team swap', onCeltics.wristHex === LOOK_WHITE && onLakers.wristHex === LOOK_WHITE);

/* ------------------------------------------------------------------ */
/* Helpers to drive careers through draft & seasons                    */
/* ------------------------------------------------------------------ */

const makeCreation = (idx: number, origin?: CareerOriginId, look?: CareerLook): CareerCreation => {
  const style = CAREER_STYLES[idx % CAREER_STYLES.length];
  const position = style.positions[idx % style.positions.length];
  const [lo, hi] = HEIGHT_RANGE[position];
  const heightCm = Math.round((lo + hi) / 2);
  return {
    firstName: 'Davi',
    lastName: `Rocha${idx}`,
    number: 13,
    position,
    style: style.id,
    heightCm,
    weightKg: defaultWeight(heightCm),
    skinTone: '#8a5a3c',
    personality: 'guerreiro',
    origin,
    look,
  };
};

const spendAll = (s: CareerState): CareerState => {
  const style = CAREER_STYLES.find((x) => x.id === s.creation.style)!;
  let next = s;
  for (let guard = 0; guard < 200; guard++) {
    const p = next.league.players[next.meId];
    const key = [...style.strengths].sort((a, b) => p.attributes![a] - p.attributes![b])[0] as keyof PlayerAttributes;
    if (!canSpend(next, key).ok) break;
    next = spendPoint(next, key);
  }
  return next;
};

const runPreDraftAndDraft = (creation: CareerCreation, fixedCombineDelta?: number): CareerState => {
  let s = newCareer(creation);
  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  const p0 = s.prospect!;
  const combine = fixedCombineDelta !== undefined
    ? { shooting: 70, athletic: 70, interview: 75, ovrDelta: fixedCombineDelta, summary: 'Teste' }
    : finishCombine(
        runCombineTest(p0.attributes!.shooting, 'safe'),
        runCombineTest(p0.attributes!.athleticism, 'bold'),
        interviewScore('humble'),
      );
  const prospect = {
    ...p0,
    ovr: p0.ovr + combine.ovrDelta,
    off: p0.off + combine.ovrDelta,
    def: p0.def + combine.ovrDelta,
  };
  return { ...runSummer({ ...s, combine }, { player: prospect, combine }), phase: 'season' };
};

/* ------------------------------------------------------------------ */
/* 3. Look survival: save/load, draft, bench, season, trade, FA, retire */
/* ------------------------------------------------------------------ */

{
  let s = newCareer(makeCreation(1, 'street', roleLook));
  // Save/load JSON roundtrip before draft.
  s = JSON.parse(JSON.stringify(s)) as CareerState;
  check('look survives JSON save/load pre-draft', JSON.stringify(s.prospect?.look) === JSON.stringify(roleLook));

  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  const p0 = s.prospect!;
  s = { ...runSummer(s, { player: p0 }), phase: 'season' };
  s = JSON.parse(JSON.stringify(s)) as CareerState;
  check('look survives draft and JSON save/load', JSON.stringify(me(s)?.look) === JSON.stringify(roleLook));
  check('origin survives draft and JSON save/load', s.creation.origin === 'street');

  // Bench check: when the career player is not in the on-court 5, benchFor carries his look.
  const teamNow = myTeam(s)!;
  const onCourtWithoutMe = teamNow.roster.filter((id) => id !== s.meId).slice(0, 5);
  const benchPeople = benchFor(teamNow.roster, onCourtWithoutMe, teamNow.playerAbsences, [s.meId, ...teamNow.roster], s.league.players);
  const meOnBench = benchPeople.find((b) => b.id === s.meId);
  check('benchFor passes career player look', !!meOnBench && JSON.stringify(meOnBench.look) === JSON.stringify(roleLook));

  // Trade check: force a trade after day 16 with low trust so requestTrade accepts.
  for (let d = 0; d < 18 && s.league.status === 'active'; d++) s = simDay(s);
  const beforeTradeTeam = myTeam(s)?.id;
  const traded = requestTrade({ ...s, trust: 20 }, () => 0.01);
  if (myTeam(traded)?.id !== beforeTradeTeam) {
    s = traded;
    check('look survives mid-season trade', JSON.stringify(me(s)?.look) === JSON.stringify(roleLook));
  } else {
    check('mid-season trade moved team', false, 'trade did not move team');
  }

  // Finish season 1 + free agency signOffer to another team + summer rollover.
  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  const offers = freeAgencyOffers(s);
  const otherOffer = offers.find((o) => o.teamId !== myTeam(s)?.id);
  if (otherOffer) {
    s = signOffer(s, otherOffer);
    check('look survives free agency move', JSON.stringify(me(s)?.look) === JSON.stringify(roleLook));
  }
  s = runSummer(s);
  check('look survives season rollover', JSON.stringify(me(s)?.look) === JSON.stringify(roleLook));

  // Play season 2 and retire.
  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  s = retire(s, seasonLineFor(s));
  check('look survives retirement', JSON.stringify(s.league.players[s.meId]?.look) === JSON.stringify(roleLook));
}

/* ------------------------------------------------------------------ */
/* 4. Legacy save without `look` or `origin` opens and plays normally  */
/* ------------------------------------------------------------------ */

{
  const rawLegacy = newCareer(makeCreation(2, undefined, undefined));
  const legacySave = JSON.parse(JSON.stringify(rawLegacy)) as CareerState;
  delete legacySave.relations;
  delete legacySave.creation.look;
  delete legacySave.creation.origin;
  if (legacySave.prospect) delete legacySave.prospect.look;

  check('legacy save relations default to 50/50', relationsOf(legacySave).locker === 50 && relationsOf(legacySave).front === 50);
  check('legacy save press multiplier is 1', pressLossMultiplier(legacySave.creation.origin) === 1);

  let s = legacySave;
  while (s.league.status === 'active') s = simDay(s);
  s = simPlayoffs(s);
  s = { ...runSummer(s, { player: s.prospect! }), phase: 'season' };
  check('legacy save gets drafted onto a roster', !!myTeam(s));
  check('legacy save keeps Player.look undefined (uses seeded look)', me(s)?.look === undefined);
  for (let d = 0; d < 20 && s.league.status === 'active'; d++) s = simDay(s);
  check('legacy save simulates games cleanly', s.games.length > 0);
}

/* ------------------------------------------------------------------ */
/* 5. Each origin applies its exact card effects on Day 0 of Season 1  */
/* ------------------------------------------------------------------ */

{
  const baseCreation = makeCreation(0, undefined, DEFAULT_CAREER_LOOK);
  const baseAttrs = attributesFor(baseCreation, STARTING_OVR, true);

  // Quadra de rua: playmaking +3, finishing +3, trust starts 6 lower (44 vs 50, and initialTrust(pick) - 6).
  const streetCreation = { ...baseCreation, origin: 'street' as const };
  const streetAttrs = attributesFor(streetCreation, STARTING_OVR, true);
  check('street: playmaking +3', streetAttrs.playmaking === Math.min(92, baseAttrs.playmaking + 3));
  check('street: finishing +3', streetAttrs.finishing === Math.min(92, baseAttrs.finishing + 3));
  check('street: initial trust before draft is 44', newCareer(streetCreation).trust === 44);
  const streetDay0 = runPreDraftAndDraft(streetCreation, 0);
  const expectedStreetTrust = initialTrust(streetDay0.draft?.pick ?? null) - 6;
  check(
    'street: Day 0 trust preserves -6 origin shift',
    streetDay0.trust === expectedStreetTrust,
    `got ${streetDay0.trust}, expected ${expectedStreetTrust}`,
  );

  // Filho de ex-jogador: front office starts at 62, press losses weighted +25%.
  const legacyCreation = { ...baseCreation, origin: 'legacy' as const };
  const legacyDay0 = runPreDraftAndDraft(legacyCreation, 0);
  check('legacy: Day 0 front office starts at 62', relationsOf(legacyDay0).front === 62, `got ${relationsOf(legacyDay0).front}`);
  check('legacy: Day 0 locker room starts at 50', relationsOf(legacyDay0).locker === 50);
  const withPress: CareerState = {
    ...legacyDay0,
    trust: 50,
    relations: { locker: 50, front: 62 },
    press: {
      day: 10,
      topic: 'role',
      question: 'Teste?',
      answers: [
        { id: 'bad', label: 'Ruim', trust: -4, locker: -4, front: -4 },
        { id: 'good', label: 'Bom', trust: 2, locker: 2, front: 2 },
      ],
    },
  };
  const afterBad = answerPress(withPress, 'bad');
  check(
    'legacy: negative press losses weigh 25% more',
    afterBad.trust === 45 && relationsOf(afterBad).locker === 45 && relationsOf(afterBad).front === 57,
    `trust=${afterBad.trust} locker=${relationsOf(afterBad).locker} front=${relationsOf(afterBad).front}`,
  );
  const afterGood = answerPress(withPress, 'good');
  check(
    'legacy: positive press gains stay 1.0x',
    afterGood.trust === 52 && relationsOf(afterGood).front === 64,
  );

  // Estrela da universidade: +2 OVR on entry, age 22, ceiling -2 (never below OVR).
  const collegeCreation = { ...baseCreation, origin: 'college' as const };
  const collegeDay0 = runPreDraftAndDraft(collegeCreation, 0);
  const collegeMe = me(collegeDay0)!;
  check('college: Day 0 OVR is +2 (71)', collegeMe.ovr === STARTING_OVR + 2, `got ${collegeMe.ovr}`);
  check('college: Day 0 age is 22', collegeMe.age === 22, `got ${collegeMe.age}`);
  check('college: ceiling is never below OVR', collegeDay0.ceiling >= collegeMe.ovr, `ceiling=${collegeDay0.ceiling} ovr=${collegeMe.ovr}`);
  const collegeBigCombine = runPreDraftAndDraft(collegeCreation, 6);
  check(
    'college: ceiling stays >= OVR even after +6 combine',
    collegeBigCombine.ceiling >= (me(collegeBigCombine)?.ovr ?? 0),
    `ceiling=${collegeBigCombine.ceiling} ovr=${me(collegeBigCombine)?.ovr}`,
  );

  // Veio de fora: playmaking +4, perimeterD +2, locker starts at 38.
  const abroadCreation = { ...baseCreation, origin: 'abroad' as const };
  const abroadAttrs = attributesFor(abroadCreation, STARTING_OVR, true);
  check('abroad: playmaking +4', abroadAttrs.playmaking === Math.min(92, baseAttrs.playmaking + 4));
  check('abroad: perimeterD +2', abroadAttrs.perimeterD === Math.min(92, baseAttrs.perimeterD + 2));
  const abroadDay0 = runPreDraftAndDraft(abroadCreation, 0);
  check('abroad: Day 0 locker starts at 38', relationsOf(abroadDay0).locker === 38, `got ${relationsOf(abroadDay0).locker}`);
  check('abroad: Day 0 front office starts at 50', relationsOf(abroadDay0).front === 50);
}

/* ------------------------------------------------------------------ */
/* 6. Balance across N careers per origin after 3 full seasons         */
/* ------------------------------------------------------------------ */

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const originAvgs: { id: CareerOriginId; title: string; ovrAvg: number; ovrs: number[] }[] = [];

for (const origin of CAREER_ORIGINS) {
  const id = origin.id as CareerOriginId;
  const ovrs: number[] = [];
  for (let c = 0; c < PER_ORIGIN; c++) {
    let s = runPreDraftAndDraft(makeCreation(c, id, DEFAULT_CAREER_LOOK));
    for (let y = 0; y < 3; y++) {
      while (s.league.status === 'active') {
        s = simDay(s);
        s = spendAll(s);
        if (s.story) s = chooseStoryOption(s, s.story.choices[0].id).state;
        if (s.press) s = answerPress(s, s.press.answers[0].id);
      }
      s = simPlayoffs(s);
      if (y < 2) s = runSummer(s);
    }
    const finalOvr = me(s)?.ovr ?? 0;
    ovrs.push(finalOvr);
  }
  originAvgs.push({ id, title: origin.title, ovrAvg: avg(ovrs), ovrs });
}

console.log(`\nGeral médio após 3 temporadas (${PER_ORIGIN} carreiras por origem):`);
for (const row of originAvgs) {
  console.log(`  ${row.title.padEnd(24)} ${row.ovrAvg.toFixed(2)}  [${row.ovrs.join(', ')}]`);
}
const minAvg = Math.min(...originAvgs.map((r) => r.ovrAvg));
const maxAvg = Math.max(...originAvgs.map((r) => r.ovrAvg));
const spread = maxAvg - minAvg;
console.log(`  Diferença entre extremos: ${spread.toFixed(2)} (limite <= 2.50)`);
check('3-season average OVR spread across origins <= 2.5', spread <= 2.5, `spread=${spread.toFixed(2)}`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
