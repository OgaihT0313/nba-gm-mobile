
import type { CareerLook } from './services/career/careerLook';

// 2K-style attribute breakdown, all on the same 60-99 scale as ovr/off/def.
// Derived from real nba_api box-score/advanced/hustle/tracking-defense stats
// (see pipeline/fetch_data.py). off is a roll-up of the offensive three and
// def of the defensive three, so the headline numbers stay coherent with the
// breakdown. The match sim reads these too (see simulationService.ts).
export interface PlayerAttributes {
  shooting: number;    // Arremesso — perimeter/3PT + FT touch + eFG
  finishing: number;   // Finalização — paint scoring, FG%, rim pressure
  playmaking: number;  // Armação — assist rate, AST/TO, raw assists
  perimeterD: number;  // Defesa de Perímetro — steals, deflections, opp FG% impact
  interiorD: number;   // Defesa Interior — blocks, contested 2s, rim protection
  rebounding: number;  // Rebote — rebound %, def/off boards
  athleticism: number; // Atletismo — fast-break, rim pressure, steals+blocks, age
}

// Accumulated per-game averages for the current regular season, built up by
// the match sim (recordGameStats in simulationService.ts) distributing each
// game's team box score across the rotation. Undefined until the player has
// logged a game; reset at the start of every regular season (handleStartSeason
// in App.tsx). Drives the real stat leaderboards and the production-based
// awards, instead of deciding those from ratings alone.
export interface PlayerSeasonStats {
  gp: number;   // games played (rotation appearances)
  mpg: number;  // minutes per game
  ppg: number;  // points
  rpg: number;  // rebounds
  apg: number;  // assists
  spg: number;  // steals
  bpg: number;  // blocks
  tpg: number;  // turnovers
}

// Running career totals, folded in once per completed season from that season's
// seasonStats (see accumulateCareers in services/careerService.ts) just before
// the averages are wiped for the new season. Counting totals rather than
// averages keeps this cheap to update and lets the UI re-derive per-game
// numbers on demand. Undefined until a player finishes their first season with
// at least one game logged — a fresh draft prospect has none.
export interface PlayerCareer {
  seasons: number;  // seasons with at least one game played
  gp: number;
  pts: number;      // career totals, not averages
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  peakOvr: number;  // best OVR ever carried, so a decline still shows the peak
  // Honors, counted so a retirement (and a future Hall of Fame) has real weight.
  titles: number;
  mvp: number;
  dpoy: number;
  roy: number;
  smoy: number;
  mip: number;
  allStar: number;
  allNba: number;
  finalsMvp: number;
  // Real NBA totals and honors loaded by pipeline/sync_careers.py, so the
  // career did not start with this save. Only seeded careers (and players
  // drafted inside the save) count for milestones -- see milestoneService.
  seeded?: boolean;
}

// What the user's staff works on with a player over the season (see
// runPlayerProgression). Undefined = balanced.
export type TrainingFocus = 'shooting' | 'defense' | 'physical';

export interface Player {
  id: string;
  name: string;
  pos: string;
  positions?: string[];
  ovr: number;
  off: number;
  def: number;
  // Optional so older saves / any data predating the attribute rebuild still
  // typecheck; UI and sim fall back gracefully when it's absent.
  attributes?: PlayerAttributes;
  // A personality picked rather than drawn from the id (the Minha Carreira
  // player); see personalityOf.
  personality?: string;
  // Real usage rate (USG%, share of team possessions he finishes while on the
  // floor) and true shooting, from the season the roster was rated on,
  // regressed by minutes. A player's share of his team's points is usage x
  // efficiency x minutes -- that product explains real 2025-26 scoring at
  // r = 0.997, where the rating-only proxy managed 0.91. Absent for draft
  // prospects and old saves; the sim estimates both from off/attributes.
  usage?: number;
  ts?: number;
  // OVR the player carried through *last* season, snapshotted just before the
  // offseason progression bump (handleStartNewSeason). Lets the sim award Most
  // Improved Player by real OVR growth. Undefined in the first season and for
  // fresh draft prospects (nobody to compare against).
  ovrLastSeason?: number;
  seasonStats?: PlayerSeasonStats;
  career?: PlayerCareer;
  // True only while the player is an UNDRAFTED prospect in the current draft
  // class. Their real ovr/attributes are already in this object (the sim needs
  // them the moment they're picked), so the fog of war is purely a display
  // contract: anything that lists players by their true rating MUST skip these
  // — see getFreeAgents and the Scout list. Cleared by applyPick in
  // draftService, which is the moment the truth becomes public.
  prospect?: boolean;
  // Stamped when drafted, so a bust or a steal stays legible afterwards: what
  // the board projected, how sure it claimed to be (`band`, the error bar at
  // pick time), and — in `ovr` — what the team actually got. See draftVerdict.
  draftInfo?: { pick: number; projected: number; band: number; teamId?: string };
  // Set at retirement (retirementService): the team he left the game from, if
  // any, and the season number (awardHistory.length) of that offseason. Feeds
  // the jersey-retirement choice on the Legado screen.
  retiredFrom?: { teamId?: string; season: number };
  // Real height/weight and a skin tone sampled from his official photo
  // (pipeline/sync_physical.py). Read only by the 3D court's bodies.
  heightCm?: number;
  weightKg?: number;
  skinTone?: string;
  // Optional visual customization chosen in Minha Carreira (services/career/careerLook.ts).
  // Absent for GM players and older saves, which keep the seeded look.
  look?: CareerLook;
  // The user's training focus for him. Only read while he is on the user's
  // team; a CPU club never sets one.
  trainingFocus?: TrainingFocus;
  espnId: number | null;
  nbaId?: number | null;
  photoUrl?: string;
  // Era data only (scripts/sync_era_photos.js): the season the official photo
  // is from, and whether that is 2+ seasons off the era (kept in data as
  // metadata; PlayerPhoto renders every available headshot cleanly).
  photoYear?: number;
  photoOffEra?: boolean;
  /** Era data: no real photo anywhere (the NBA only has its silhouette, ESPN
   * nothing) -- PlayerPhoto draws an avatar instead (scripts/sync_era_photo_gaps.js). */
  photoMissing?: boolean;
  age: number;
  number: number;
  potential: 'A' | 'B' | 'C' | 'D';
  salary: number;
  contractYears: number;
  // While he is a free agent: the team whose contract just ran out, which keeps
  // the right to re-sign him over the cap (NBA Bird rights). Cleared the moment
  // anyone signs him. See signFreeAgentLegality.
  birdTeamId?: string;
  // Retired (see services/retirementService.ts). Kept in `players` because
  // award history and career totals point at him; off every roster and out of
  // the free-agent market for good.
  retired?: boolean;
  // The team he last left, and when (season number = awardHistory.length;
  // -1 for a move baked into the opening data). Stamped by
  // rivalryService.trackMoves; `faced` once the revenge game has been played.
  formerTeam?: { teamId: string; season: number; faced?: boolean };
  // Salary of an extension signed during his final year, which takes effect
  // when that year runs out (processOffseasonContracts swaps it in). Until
  // then he is paid what his current deal says.
  nextSalary?: number;
  // Player happiness (0-100), driven by team success, role/minutes, and being
  // buried behind better players — see updateMorale in simulationService.ts.
  // Undefined until the sim first touches it; treated as 70 (content) by
  // getMorale. Feeds team chemistry (a small game modifier) and, when it
  // bottoms out for a rotation-caliber player, a trade request.
  morale?: number;
  // Accumulated in-season fatigue (0-100), built by recordGameStats from
  // actual minutes played — heavy nights push it up, light ones let it fade.
  // Undefined until the sim first touches it; treated as 0 (fresh) by
  // getLoad. Raises injury risk (see injuryRisk in simulationService.ts);
  // the whole point of Team.loadManagedIds is to keep this number down.
  load?: number;
}

export interface TeamStats {
  ppg: number; // Points Per Game
  oppg: number; // Opponent Points Per Game
  rpg: number; // Rebounds Per Game
  apg: number; // Assists Per Game
  spg: number; // Steals Per Game
  bpg: number; // Blocks Per Game
  tpg: number; // Turnovers Per Game
}

export interface Team {
  id: string;
  name:string;
  conference: 'East' | 'West';
  logoUrl: string;
  roster: string[];
  coach: string;
  powerRank: number;
  sixthMan: string;
  // User's fixed starter pick per position slot (PG/SG/SF/PF/C). Sticks until
  // manually changed — the sim only deviates from it in-game when the
  // designated starter is hurt/suspended or in a big enough slump that a
  // same-position bench player is rated higher (see getLineup in
  // simulationService.ts). Undefined/missing slots fall back to an
  // auto-picked best-OVR-at-position starter.
  starters?: { [pos: string]: string };
  // Minha Carreira: how much the coach likes a player beyond his rating, in
  // OVR points, by player id (services/career). It only moves him in the
  // pecking order -- who starts, who gets the minutes -- never how good the
  // team plays. Absent everywhere outside a career save.
  favor?: { [playerId: string]: number };
  wins?: number;
  losses?: number;
  // Salary still owed to players this team released while they were under
  // contract ("dinheiro morto"): it counts on the payroll -- cap, tax, all of
  // it -- until `years` runs out, one per offseason. See getTeamSalary.
  deadMoney?: { playerId: string; name: string; amount: number; years: number }[];
  // This summer's mid-level exception is spent: an over-the-cap team gets ONE
  // outside free agent up to MID_LEVEL_EXCEPTION per offseason. Reset by
  // startOffseason.
  midLevelUsed?: boolean;
  playerAbsences?: { [playerId: string]: { reason: 'injury' | 'suspension'; duration: number } };
  playerStatusEffects?: { [playerId: string]: { type: 'hot' | 'slump'; duration: number; ovrChange: number } };
  momentum?: number;
  performanceHistory?: { gamesPlayed: number; wins: number; }[];
  streak?: number;
  style?: 'Pace and Space' | 'Grit and Grind' | 'Balanced' | 'Run and Gun' | 'Defense First';
  stats?: TeamStats;
  // First-round picks this team currently OWNS — its own and any acquired by
  // trade. Optional because data/teams.json predates them; initSeason fills a
  // rolling three-draft window and every read goes through picksOf().
  picks?: DraftPickAsset[];
  // The functional coach, keyed into SeasonState.coaches. `coach` (below)
  // stays as the raw display name data/teams.json ships with, but once a
  // season starts the sim only ever reads through coachId — see coachOf() in
  // constants.ts. Optional for the same reason picks is: initSeason fills it.
  coachId?: string;
  // How many players share real minutes (bounded ROTATION_MIN-ROTATION_MAX in
  // simulationService.ts). Undefined = DEFAULT_ROTATION_SIZE. A tighter
  // rotation concentrates minutes (and therefore rating weight, load, and
  // injury exposure) onto fewer players; a deeper one spreads it thinner.
  rotationSize?: number;
  // Player ids the user has flagged for load management — see
  // LOAD_MANAGED_FACTOR in simulationService.ts. Purely a persistent opt-in;
  // stale ids (a since-traded/waived player) are harmless, nothing ever
  // matches them against a roster they're no longer on.
  loadManagedIds?: string[];
  // This CPU team has given up on the season and is playing for draft position:
  // its best players sit and the minutes go to whoever is behind them (see
  // shutDownIds / decideTanking in simulationService.ts). Decided once, at the
  // trade deadline, and cleared every offseason. NEVER set on the user's team —
  // tanking is a GM decision, and the user is the GM.
  tanking?: boolean;
  // Players who have already made their trade demand this season. A star on a
  // bad team sits far below the give-up line all year, so answering him lifts
  // his morale for a few games and then it sinks back and crosses again --
  // seen live, the same player asked twice in one season after being promised
  // minutes. He asks ONCE; refusing him is a decision you live with, not a
  // question the game keeps re-asking. Reset every offseason with the rest of
  // the season state.
  tradeRequestedIds?: string[];
  // The user's own trade block: players he is openly listening on. While it
  // has anyone on it, CPU calls come twice as often and ask for one of them
  // (seasonRunner, generateCpuTradeOffer's forced target), and the package
  // builder spends them first (tradeService.suggestPackage).
  tradeBlockIds?: string[];
  // The staff beyond the head coach, one professional per role (see
  // services/staffService.ts). Optional because data/teams.json predates it:
  // initStaff fills it at initSeason and the save migration fills old saves.
  // A role nobody holds reads as a neutral rating 3 everywhere it is used.
  staff?: { [R in StaffRole]?: StaffMember };
  // Salary still owed to staff this team fired, counted against the staff
  // budget until `years` runs out — the staff version of deadMoney.
  staffDeadMoney?: { name: string; role: StaffRole; amount: number; years: number }[];
}

// The four jobs beyond the head coach. Each touches exactly one system, and a
// rating 3 professional is neutral there (services/staffService.ts).
export type StaffRole = 'trainer' | 'scout' | 'analyst' | 'locker';

export interface StaffMember {
  id: string;
  name: string;
  age: number;
  role: StaffRole;
  rating: number;   // 1-5, 3 = league average (no effect)
  salary: number;   // per season, against the team's staff budget
  years: number;    // seasons left on the contract, this one included
  // Holding the job until the offseason after a mid-season firing (or a
  // vacancy nobody filled): always rating 2, gone at the next offseason.
  interim?: boolean;
  // What he is better and worse at (staffService.TRAITS). About half the
  // professionals have one; interims never do.
  trait?: StaffTrait;
  // An early renewal the user signed in his last year: the new deal starts
  // when this one runs out, so a CPU team can't take him (staffOffseason).
  extension?: { salary: number; years: number };
}

// Each role has two traits that mirror each other: one is better where the
// other is worse, so neither is free (docs/PLANO-STAFF.md, fase 3).
export type StaffTrait =
  | 'veteranos' | 'jovens'            // preparador: 30+ vs. 23 and under
  | 'teto' | 'pe_no_chao'             // olheiro: the potential read vs. the band
  | 'perimetro' | 'garrafao'          // analista: which side of their defense he reads
  | 'linha_dura' | 'amigo_estrelas';  // vestiário: the volatile vs. the stars

// A tradeable future first-round pick. The slot isn't known until draft night:
// it's whatever `originalTeamId`'s record (and the lottery) produces, which is
// what makes a bad team's pick a valuable asset and tanking a real strategy.
export interface DraftPickAsset {
  id: string;
  originalTeamId: string; // whose record sets the slot — never changes hands
  draft: number;          // which draft it conveys in (1 = the draft after season 1)
  // Conveys only if the slot lands OUTSIDE the top N; otherwise it stays with
  // the original team and the obligation rolls to the next draft, unprotected
  // (see buildDraftBoard). Undefined = unprotected.
  protection?: number;
}

// A head coach. Attributes sit on the same 60-99 scale as player ratings so
// they read consistently, but they never touch a player's own off/def — they
// feed small, bounded team-level modifiers (see services/coachService.ts):
// offense/defense nudge scoring, development speeds up how fast young players
// on the roster grow. `style` is the coach's scheme; how well it matches the
// team's own Team.style (coachFit) scales all three effects — a coach forced
// into a system he doesn't believe in underperforms his own numbers.
export interface Coach {
  id: string;
  name: string;
  age: number;
  offense: number;
  defense: number;
  development: number;
  style: NonNullable<Team['style']>;
}

export interface PlayoffSeries {
  m: (Team | null)[];
  w?: Team | null;
  s?: string;
  // A first-round slot the top seeds skipped (the 12-team playoffs, until
  // 1983-84): m[1] is empty and w is the seed, already through.
  bye?: boolean;
}

// How a season's playoffs run (src/eraYear.playoffFormatFor). Absent on a
// PlayoffState from before it existed: today's format.
export interface PlayoffFormat {
  /** Seeds 7-10 play in for the last two spots (2020-21 on). */
  playIn: boolean;
  /** Teams per conference: 8, or 6 with the top two on a bye (until 1983-84). */
  seedsPerConf: 6 | 8;
  /** Games in each round's series: round 1, conference semis, conference finals, Finals. */
  bestOf: [number, number, number, number];
}

export interface PlayoffBracketData {
  round1: PlayoffSeries[];
  round2: PlayoffSeries[];
  round3: PlayoffSeries[];
  winner: Team | null;
}

// Seeds 7-10 play in for the conference's final two playoff spots: 7 vs 8
// (winner takes the 7 seed), 9 vs 10 (loser eliminated), then the 7v8 loser
// vs the 9v10 winner for the 8 seed. Single games, not best-of-7 series.
export interface PlayInBracket {
  sevenEight: PlayoffSeries;
  nineTen: PlayoffSeries;
  finalSeed: PlayoffSeries;
  complete: boolean;
}

export interface PlayoffConference {
  initialSeeds: Team[];
  seeds: Team[];
  playIn?: PlayInBracket;
  bracket: PlayoffBracketData;
  winner?: Team | null;
}

// Regular-season awards, all decided by simulated production (see
// generateAwards in simulationService.ts). Individual winners are player ids;
// allNba is three teams of five ids (1st/2nd/3rd). mip is absent in season 1,
// when there's no prior-season OVR to measure improvement against.
export interface Awards {
  mvp: string;
  dpoy: string;
  roy: string;
  smoy: string;
  mip?: string;
  allNba?: string[][];
}

// One completed season's headline honors, kept so the user can look back over a
// franchise's history (see SeasonState.awardHistory, appended when a champion
// is crowned). Player/team references are ids, resolved against the live pools
// at display time (the league is a closed set, so nobody is ever lost).
export interface SeasonAwardRecord {
  season: number;            // 1-indexed season number
  championId: string | null;
  mvp: string;
  dpoy: string;
  roy: string;
  smoy: string;
  mip?: string;
  finalsMvp?: string;
}

// How the user's franchise finished a season, furthest stage reached.
export type SeasonResult = 'missed' | 'playin' | 'round1' | 'round2' | 'conf_finals' | 'finals' | 'champion';

// One single-season leader line, frozen at the end of the regular season.
export interface SeasonLeader { playerId: string; teamId?: string; value: number }

// One finished season, as the save remembers it (services/historyService.ts
// builds it the moment a champion is crowned, before the offseason wipes the
// standings and the stat lines). Everything the Legado screen shows -- season
// list, records, achievements -- is derived from these plus awardHistory.
export interface SeasonRecord {
  season: number;
  userTeamId: string;
  wins: number;
  losses: number;
  seed?: number;                 // conference seed 1-10; absent below the play-in
  result: SeasonResult;
  payroll: number;
  mandate: OwnerMandate;
  championId: string;
  runnerUpId?: string;
  bestRecord: { teamId: string; wins: number; losses: number };
  leaders: { pts?: SeasonLeader; reb?: SeasonLeader; ast?: SeasonLeader };
}

// Points at the exact series slot a paused Game 7 belongs to, so the result
// can be written back to the right spot in the bracket once the live game
// resolves (see applyDeciderResult in simulationService.ts) without having to
// re-simulate anything or restructure how the rest of the bracket resolves.
export type PendingDeciderRef =
  | { scope: 'conference'; conf: 'east' | 'west'; round: 'round1' | 'round2' | 'round3'; index: number }
  | { scope: 'finals' };

export interface PlayoffState {
  east: PlayoffConference;
  west: PlayoffConference;
  finals: PlayoffSeries | null;
  champion: Team | null;
  awards: {
    eastConfFinalsMVP?: string;
    westConfFinalsMVP?: string;
    finalsMVP?: string;
  };
  // Set when a series tied 3-3 involving the user's team is about to be
  // decided — advancePlayoffRound stops short of simulating Game 7 for that
  // one series (every other series in the same round still resolves
  // normally) and the app plays it in the 3D screen instead. Cleared by
  // applyDeciderResult once that game is over.
  pendingDecider?: PendingDeciderRef;
  format?: PlayoffFormat;
  /** Postseason games each team has played (play-in included), by team id:
   * what an injury carried into the playoffs is served against
   * (healthService.fitForPlayoffs). Absent in older saves, read as 0. */
  played?: { [teamId: string]: number };
}

// The user's emphasis for one quarter of his Game 7, picked in the 3D huddle
// and re-picked every quarter. See TACTIC_META in simulationService.ts.
export type LiveTactic = 'ritmo' | 'defesa' | 'isolar';

// The four half-court sets the user can call during a watched 3D game. Unlike
// LiveTactic — a pure scoreboard emphasis — each of
// these also owns a choreography the five players on court actually run. See
// WATCH_PLAY_META (simulationService.ts) for the point deltas and PLAY_CHOREO
// (watchDirector.ts) for the movement.
export type WatchPlay = 'pick_roll' | 'pindown' | 'post_up' | 'iso';

// --- DECISION QUEUE ---
// The moments the season stops and asks the GM something. Measured before this
// existed, an 82-game season asked the user for a decision about twice; the
// simulation was producing plenty worth deciding about and none of it reached
// the player as a choice. See services/decisionService.ts.

export type DecisionKind = 'injury_cover' | 'trade_request' | 'deadline_stance' | 'contract_extension' | 'press_conference';

export interface DecisionOption {
  // Carries its own target (`sign:<playerId>`, `promote:<playerId>`, `shorten`,
  // `ride`) rather than an index — decisions live in the save, and an index
  // would rot the moment the roster changed between raising and answering.
  id: string;
  label: string;
  /** What it does, in one line. */
  detail: string;
  /** The price, stated outright — no option here is free. */
  consequence?: string;
  disabled?: boolean;
  /** Why it is unavailable. A dead button with no explanation is a bug. */
  disabledReason?: string;
}

export interface Decision {
  id: string;
  kind: DecisionKind;
  day: number;          // gamesPlayed when it fired
  headline: string;
  body: string;
  subjectId?: string;   // the player it is about, for the portrait
  // At least one option must always be enabled, or the queue deadlocks and the
  // season can never advance again.
  options: DecisionOption[];
}

export type SeasonStatus = 'idle' | 'active' | 'finished' | 'awards' | 'playoffs_idle' | 'playoffs_simulating' | 'champion' | 'offseason' | 'draft' | 'free_agency';
export type PlayoffStage = 'none' | 'playin' | 'round1' | 'semis' | 'confFinals' | 'finals' | 'complete';

export interface Event {
  message: string;
  type: string;
  // Teams the event is about. The season screen's feed shows only events that
  // name the user's team (plus 'era' changes, which belong to every save), so
  // an event without this never reaches the player.
  teamIds?: string[];
}

export interface Notification extends Event {
  id: number;
}

export interface SeasonState {
  status: SeasonStatus;
  playoffStage: PlayoffStage;
  gamesPlayed: number;
  teams: Team[];
  players: { [key: string]: Player };
  events: Event[];
  playoff: PlayoffState | null;
  awards: Awards | null;
  userTeamId: string;
  // Which historical era (see data/eras/index.ts) seeded this save's starting
  // roster — display/record-keeping only, undefined for today's live
  // snapshot (the default, pre-Eras behavior). Everything past initSeason
  // plays identically regardless of era: this is a fixed starting point, not
  // a flag the sim branches on.
  era?: { id: string; label: string; seasonLabel: string };
  // Index into ERAS (data/eras/index.ts) of the real-history transition to
  // replay on the NEXT "Iniciar Nova Temporada" — set at initSeason to the
  // starting era's own index, then advanced by one each offseason so the
  // save walks forward through real trades/signings one real season at a
  // time (ERAS[i].offseasonMoves is that era's own season -> the next
  // era's). Reading past the end of ERAS (or a move that no longer matches
  // current save state, e.g. the user already traded that player away)
  // resolves to an empty move list, so the chain just goes quietly and
  // permanently procedural once real data or a matching roster runs out —
  // no explicit "chain exhausted" state needed. Undefined for a live save.
  eraChainIndex?: number;
  // The real NBA offseason moves that were actually APPLIED on the way into
  // this season — not the raw list from data/eras, which includes moves that
  // get skipped when the save has already diverged from real history (the
  // player traded that guy away first). Recorded because the events feed
  // cannot carry them: one offseason pushes several hundred events through a
  // 60-slot buffer, so anything announced there is buried long before the
  // player reads it. Rewritten every offseason; the season screen shows it
  // only before the season's first game.
  lastOffseasonMoves?: { playerName: string; fromTeamId: string; toTeamId: string }[];
  // Who retired on the way into this season, best first. Same reason as
  // lastOffseasonMoves: the event feed buries anything an offseason says.
  lastRetirements?: { playerId: string; name: string; age: number; ovr: number; teamId?: string }[];
  // Set once the ALL_STAR_GAME checkpoint fires (see App.tsx); undefined
  // before that point in the season.
  allStar?: AllStarResult;
  // NBA Cup group draw + (once resolved) standings and knockout bracket.
  // Groups are assigned at season start so they're visible before the group
  // stage actually concludes; standings/bracket fill in at CUP_GROUP_END.
  cup?: CupState;
  // Career totals for the user as GM, accumulated across every completed
  // season in this save (see advancePlayoffs in App.tsx, which increments
  // this the moment a champion is crowned) — deliberately NOT reset by
  // handleStartNewSeason, unlike wins/losses/stats.
  gmLegacy: GmLegacy;
  // Headline awards from every completed season in this save, newest last —
  // appended when a champion is crowned (advancePlayoffs). Powers the award
  // history / hall of honors on the Prêmios screen. Carried across seasons.
  awardHistory: SeasonAwardRecord[];
  // One record per finished season of this save, oldest first. Optional: saves
  // from before it simply start counting from their next finished season.
  seasonHistory?: SeasonRecord[];
  // Jerseys the user's franchise has retired, a decision taken on the Legado
  // screen, in the order they went up to the rafters.
  retiredJerseys?: { playerId: string; season: number }[];
  // Players the GM is keeping an eye on (ROADMAP Q6): their moves, injuries,
  // free agency and OVR swings reach his feed (services/watchListService).
  watchList?: string[];
  // Minutes promised to one young player for the season `season` (number =
  // awardHistory.length + 1 of the season it covers). Settled by
  // startOffseason: 24+ mpg keeps it. One a season, like the press promise.
  minutesPromise?: { playerId: string; season: number };
  // How last season's promise ended, shown on the season screen before the
  // first game (the event feed buries anything an offseason says).
  lastMinutesPromise?: { playerId: string; name: string; kept: boolean; mpg: number; expiring?: boolean };
  // The owner's mandate + the user's job security for the current season (see
  // ownerService.ts). Re-derived at each season start, updated as games are
  // played, and judged when a champion is crowned.
  owner: OwnerExpectation;
  // Rookie draft, held in the offseason between "Nova Temporada" and free
  // agency (matching the real NBA calendar). Present only while
  // status === 'draft'; the prospect Players themselves live in `players` and
  // are referenced by id here. Cleared once the draft finishes.
  draft?: DraftState;
  // The season's pre-generated 82-game fixture list (regenerated fresh by
  // handleStartSeason once rosters are final). Empty during the draft/free-
  // agency offseason phases, when there's no active schedule to speak of.
  schedule: ScheduleGame[];
  // Pending trade proposals CPU teams have sent the user during the season
  // (generated in simulateDay, shown in the Trade Center). Cleared at the
  // trade deadline and at each season reset.
  tradeOffers?: TradeOffer[];
  // Every coach currently employed by a team, keyed by id — a closed set like
  // `players`, but coaches who leave (fired or retired) are simply dropped;
  // nothing else references a coach by id once he's off a roster, so there's no
  // history to preserve. Built by initCoaches at initSeason, aged/replaced each
  // offseason (see services/coachService.ts).
  coaches: { [key: string]: Coach };
  // Decisions waiting on the GM. The day-by-day simulation refuses to advance
  // while this is non-empty — that block IS the feature. Optional so saves
  // predating it stay valid; absent means an empty queue.
  decisions?: Decision[];
  // Who was on which team at the end of the last simulated day, so the next
  // day can tell who moved (rivalryService.trackMoves). Absent on a fresh save.
  rosterSnapshot?: Record<string, string>;
  // Career milestones reached this season, oldest first (milestoneService).
  // Read by the headlines; reset on opening night.
  milestones?: { playerId: string; name: string; teamId?: string; stat: 'pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'gp'; value: number; day: number }[];
  // The user franchise's rivalries, by opponent id. Heat >= RIVAL_HEAT makes a
  // rival. See services/rivalryService.ts.
  rivalries?: { [teamId: string]: { heat: number; why?: string; close?: number } };
  // This offseason's staff candidates for the user, by role. Generated by
  // startOffseason and persisted (re-opening the screen must not re-roll
  // them); cleared on opening night, when hiring closes.
  staffMarket?: { [R in StaffRole]?: StaffMember[] };
}

// A single-round rookie draft. Order is worst-to-first by the just-finished
// season's record. Prospects are procedurally generated (nba_api has no future
// draft classes), stored in SeasonState.players and referenced by id.
export interface DraftPick {
  pick: number;      // 1-indexed overall pick number
  teamId: string;    // who actually made the selection
  playerId: string;
  // Set when the slot came from another team's pick, for the "via BKN" label.
  viaTeamId?: string;
}

// One slot on the draft board: whose record earned it (`originalTeamId`) versus
// who gets to use it (`teamId`). They differ whenever the pick was traded.
export interface DraftSlot {
  teamId: string;
  originalTeamId: string;
}

export interface DraftState {
  order: DraftSlot[];    // slots in pick order (lottery for the top 4, then worst record first)
  picks: DraftPick[];    // completed picks, in order
  available: string[];   // prospect player ids not yet drafted
  complete: boolean;
  // Fog of war: the league's read on each prospect, keyed by player id. This —
  // not Player.ovr — is what the draft screen and the CPU draft off of.
  reports: { [playerId: string]: ScoutReport };
  // Scouting reports the user has left to spend this draft (see SCOUT_BUDGET).
  scoutBudget: number;
  // The user's head scout rating (1-5) this draft: sets the budget above, how
  // much one report narrows a band and how good its potential read is. Absent
  // on drafts from before the staff = 3 (the old fixed numbers).
  scoutRating?: number;
  // His trait, if any (a 'teto' scout reads potential better, narrows bands less).
  scoutTrait?: StaffTrait;
}

// What the front office *thinks* a prospect is, before the draft reveals the
// truth. `estimate` is a noisy read of the player's real ovr and `uncertainty`
// is the half-width of the band shown to the user; scouting shrinks the band
// and pulls the estimate toward reality. The noise is deliberately allowed to
// exceed the band, which is what makes real busts and steals possible.
export interface ScoutReport {
  estimate: number;
  uncertainty: number;
  potentialGuess: Player['potential'];
  potentialKnown: boolean;  // true once fully scouted: estimate === real ovr
  reports: number;          // scouting reports spent on this prospect
  notes: string[];          // one blurb revealed per report, oldest first
}

export interface GmLegacy {
  seasons: number;
  titles: number;
}

// What the owner expects of the user this season, and how safe the user's job
// is. The mandate + win target are re-derived from roster strength every season
// start (see ownerService.ts); confidence moves with results during the season
// and is judged at season's end, with a bad enough outcome getting the GM fired.
export type OwnerMandate = 'championship' | 'contender' | 'playoffs' | 'develop' | 'rebuild';

export interface OwnerExpectation {
  mandate: OwnerMandate;
  targetWins: number;   // regular-season wins the owner expects
  confidence: number;   // 0-100 job security
  fired: boolean;       // set true when the owner lets the GM go
  note?: string;        // latest owner message (season mandate, praise, warning)
  // What the GM's own choices have cost (or earned) with the owner THIS season
  // -- tearing it down at the deadline, paying the luxury tax. Confidence is
  // re-projected from the record every day, so a one-off change to
  // `confidence` would be gone by tomorrow; this offset is what makes the price
  // stick, through the season and into the end-of-season judgment. Reset each
  // season by buildSeasonOwner.
  adjustment?: number;
  // How last season left the owner: + after a good year, - after a bad one
  // (confidence minus 60, within ±15). Weighs on the opening weeks and fades
  // to nothing by game 41 -- a title buys patience, not a free season -- and
  // the end-of-season judgment ignores it. Set by buildSeasonOwner.
  carryOver?: number;
  // What the GM said in front of the cameras this season (see
  // services/pressService.ts). Lives on the owner because he is the one who
  // holds you to it, and because buildSeasonOwner resets it with everything
  // else at the start of every season.
  press?: {
    days: number[];          // gamesPlayed of every press conference held
    promise?: PressPromise;  // at most one public promise a season
  };
  // How many decisions this season has raised so far, of every kind. The
  // press conference is the one optional stop, and it yields once the season
  // has already been busy (see PRESS_QUEUE_CEILING).
  decisionsRaised?: number;
}

// A promise made at a press conference. Settled by evaluateSeasonOutcome:
// kept or broken, it moves the owner's end-of-season verdict.
export interface PressPromise {
  kind: 'playoffs' | 'conf_finals';
  day: number;
}

// A trade proposal a CPU team sends TO the user (see generateCpuTradeOffer in
// services/tradeService.ts). The CPU wants `requestIds` (the user's players)
// and offers `offerIds` (its own) in return. Pending offers live on
// SeasonState.tradeOffers until the user accepts/rejects one or the trade
// deadline passes.
export interface TradeOffer {
  id: string;
  fromTeamId: string;
  requestIds: string[]; // user players the CPU wants
  offerIds: string[];   // CPU players offered in return
  // Draft picks the CPU is throwing in — how a rebuilding team pays for a
  // veteran it can't match with bodies. Ids of assets it actually holds.
  offerPickIds?: string[];
  // gamesPlayed when it arrived. Offers lapse OFFER_TTL games later (see
  // seasonRunner); undefined on saves from before that, which lapse at the
  // deadline like they always did.
  day?: number;
}

export interface OffseasonMove {
  playerId: string;
  playerName: string;
  fromTeamId: string;
  toTeamId: string;
}

export interface AllStarResult {
  eastRoster: string[];
  westRoster: string[];
  winner: 'east' | 'west';
  // Final score. Optional: saves from before it was kept show "VENCEU".
  eastScore?: number;
  westScore?: number;
  mvpId: string;
  dunkWinnerId: string;
  threePointWinnerId: string;
  gamesPlayed: number;
}

// One entry in the pre-generated 82-game regular-season schedule (see
// generateSchedule in services/scheduleService.ts). Generated once at season
// start so the day-by-day sim plays a real fixture list (conference-weighted,
// home/away balanced) instead of re-shuffling all 30 teams at random every
// day — this is also what makes head-to-head/conference-record tiebreakers
// possible, since results are recorded per fixture.
export interface ScheduleGame {
  day: number;
  homeTeamId: string;
  awayTeamId: string;
  played: boolean;
  homeScore?: number;
  awayScore?: number;
}

export interface CupState {
  // groupId -> team ids (e.g. "East A" -> [...5 team ids])
  groups: { [groupId: string]: string[] };
  // Filled in at CUP_GROUP_END from each team's regular season record at that
  // checkpoint — no extra games are simulated for the group stage itself.
  standings?: { [teamId: string]: { w: number; l: number } };
  bracket?: { qf: PlayoffSeries[]; sf: PlayoffSeries[]; final: PlayoffSeries | null };
  championId?: string | null;
}
