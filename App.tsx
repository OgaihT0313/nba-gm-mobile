import './global.css';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { View, BackHandler } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import {
  BarlowCondensed_500Medium, BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, BarlowCondensed_800ExtraBold,
} from '@expo-google-fonts/barlow-condensed';
import { Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold } from '@expo-google-fonts/barlow';

import { Team, Player, Coach, SeasonState, StaffMember, StaffRole, TrainingFocus, Notification as NotificationType } from './types';
import { teamsData, playersData, picksOf, releaseWithDeadMoney, getTeamNickname } from './constants';
import { ERAS, eraById } from './data/eras';
import { simulationEngine, ROTATION_MIN, ROTATION_MAX, homeCourtOf } from './services/simulationService';
import { buildSeasonOwner, evaluateSeasonOutcome, confidenceZone } from './services/ownerService';
import { generateSchedule, teamGamesPlayed, seasonGamesOf, setSeasonGames } from './services/scheduleService';
import { simulateOneDay, SimEffect, allStarGame, PinnedGameResult } from './services/seasonRunner';
import { loadGame, saveGame, deleteSave, listSaves, summaryOf, GM_SLOTS, type GmSlot } from './services/saveService';
import { loadActiveSlot, saveActiveSlot } from './services/prefsService';
import { buildSeasonRecord, bannerYears } from './services/historyService';
import { canPromiseMinutes, promiseSeason, PROMISE_MPG } from './services/developmentService';
import { MIN_ROSTER_SIZE, tradeDeadlineGame, evaluateTradeLegality } from './services/tradeService';
import { initialPickAssets, PICK_WINDOW, makeUserPick, scoutProspect, consensusValue } from './services/draftService';
import { signFreeAgentLegality, evaluateSigningInterest, signPlayer, askingSalary } from './services/freeAgencyService';
import { resolveDecision } from './services/decisionService';
import { isRival } from './services/rivalryService';
import { startOffseason, finishDraft, startSeason } from './services/offseasonService';
import { initCoaches, fireCoach, hireCoach } from './services/coachService';
import { initStaff, hireStaff, fireStaff, extendStaff } from './services/staffService';

import { ThemeProvider } from './src/theme/ThemeProvider';
import { COLORS, applyThemeMode, themeMode as currentThemeMode, type ThemeMode } from './src/theme/tokens';
import { saveThemeMode } from './services/prefsService';
import BottomNav, { type NavPillar, type NavBadges } from './components/BottomNav';
import Sidebar from './components/desktop/Sidebar';
import { useDesktop } from './components/desktop/useDesktop';
import Home from './screens/Home';
import CareerApp from './screens/career/CareerApp';
import EraSelect from './screens/EraSelect';
import TeamSelect from './screens/TeamSelect';
import TeamConfirm from './screens/TeamConfirm';
import SimulationScreen from './screens/SimulationScreen';
import WatchGameScreen from './screens/WatchGameScreen';
import MyTeamHub from './screens/MyTeamHub';
import MarketHub, { type MarketTab } from './screens/MarketHub';
import LeagueHub, { type LeagueTab } from './screens/LeagueHub';
import HistoryHub, { type HistoryTab } from './screens/HistoryHub';
import TeamDetail from './screens/TeamDetail';
import PlayerDetailModal from './components/PlayerDetailModal';
import NotificationContainer from './components/NotificationContainer';
import FiredOverlay from './components/FiredOverlay';
import DecisionModal from './components/DecisionModal';
import FadeInView from './components/FadeInView';
import { setEraYear } from './src/eraIdentity';
import { WatchListContext, type WatchListValue } from './components/WatchListContext';
import { LeagueContext, type LeagueValue } from './components/LeagueContext';
import { eraEndYearOf, cupInYear, seasonGamesFor, seasonStartYearOf } from './src/eraYear';
import { setPhotoSeason } from './src/seasonPhoto';
import { realSeason } from './data/realHistory';
import { teamNameFor } from './src/eraIdentity';
import ScreenTip, { tipFor } from './components/ScreenTip';
import UndoBar from './components/UndoBar';
import { buzzSuccess, buzzSoft } from './services/haptics';
import { attentionItems } from './services/attentionService';

type AppView =
  | 'era-select' | 'team-select' | 'team-confirm' | 'home' | 'career'
  | 'simulation' | 'my-team' | 'market' | 'league' | 'history'
  | 'team-detail' | 'watch-game';

const SIM_SAVE_INTERVAL = 5000;

export default function App() {
  // Barlow Condensed (headlines, labels, numbers) and Barlow (body text). Keys
  // must match the font names the theme tokens use (src/theme/tokens FONT).
  const [fontsLoaded] = useFonts({
    BarlowCondensed_500Medium, BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, BarlowCondensed_800ExtraBold,
    Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold,
  });

  const desktop = useDesktop();
  const [view, setView] = useState<AppView>('home');
  // The saved career, if any, is the starting state — Home then offers
  // "Continuar" exactly as it does mid-session.
  // Three GM save slots; the app opens on the one played last.
  const [activeSlot, setActiveSlot] = useState<GmSlot>(() => loadActiveSlot() as GmSlot);
  const [season, setSeason] = useState<SeasonState | null>(() => loadGame(loadActiveSlot() as GmSlot));
  // The slot a new career goes into, picked on Home before the era.
  const [pendingSlot, setPendingSlot] = useState<GmSlot>(activeSlot);
  // Whether that slot already holds a career (the confirm screen warns).
  const [pendingSlotFilled, setPendingSlotFilled] = useState(false);
  // Hub sub-tabs & cross-navigation state
  const [myTeamTab, setMyTeamTab] = useState<'roster' | 'rotation' | 'coach'>('roster');
  useEffect(() => { if (view !== 'my-team') setMyTeamTab('roster'); }, [view]);
  const [marketTab, setMarketTab] = useState<MarketTab>('trade');
  const [marketAutoSearch, setMarketAutoSearch] = useState(false);
  const [leagueTab, setLeagueTab] = useState<LeagueTab>('standings');
  const [historyTab, setHistoryTab] = useState<HistoryTab>('awards');
  const [returnPillar, setReturnPillar] = useState<NavPillar>('league');
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  // Bumped when a slot is deleted, so Home re-reads the files.
  const [slotsVersion, setSlotsVersion] = useState(0);
  // Light/dark. The saved mode was applied to the palette in index.ts, before
  // the first render; switching applies the other one and re-keys the tree.
  const [themeMode, setThemeMode] = useState<ThemeMode>(currentThemeMode);
  // The watched game always runs dark: its HUD floats over the 3D arena (dark
  // in either mode) on dark glass panels, and light ink there would vanish.
  // The palette follows the screen; leaving it brings the user's mode back.
  const paletteMode: ThemeMode = view === 'watch-game' ? 'dark' : themeMode;
  if (currentThemeMode() !== paletteMode) applyThemeMode(paletteMode);
  const changeThemeMode = (mode: ThemeMode) => {
    if (mode === themeMode) return;
    applyThemeMode(mode);
    saveThemeMode(mode);
    setThemeMode(mode);
  };
  const [isSimulating, setIsSimulating] = useState(false);
  const [targetGames, setTargetGames] = useState(0);
  // The user's next fixture, pre-resolved for the 3D "Assistir ao Jogo"
  // screen. `home`/`away` are Team OBJECTS (not just ids) captured at the
  // moment the user tapped "assistir" — the screen needs them immediately
  // for team colors/names, and re-deriving them from season.teams later
  // risks drifting if state changes underneath (it doesn't here, but this
  // keeps the screen decoupled from season shape).
  // `decider`: the user's Game 7, played in the same 3D screen (see startDecider).
  const [watchGame, setWatchGame] = useState<{ home: Team; away: Team; decider?: string } | null>(null);
  // Q9: the last roster move (a cut, a trade, a signing) can be taken back
  // until the next day is played. The save before it, kept in memory only.
  const [undo, setUndo] = useState<{ label: string; snapshot: SeasonState; day: number; status: SeasonState['status']; slot: GmSlot } | null>(null);
  const undoOpen = !!undo && !!season && undo.slot === activeSlot && season.gamesPlayed === undo.day && season.status === undo.status;
  const rememberUndo = (label: string) => {
    if (season) setUndo({ label, snapshot: season, day: season.gamesPlayed, status: season.status, slot: activeSlot });
  };
  const handleUndo = () => {
    if (!undo || !undoOpen) return;
    setSeason(undo.snapshot);
    addNotification(`Desfeito: ${undo.label.charAt(0).toLowerCase()}${undo.label.slice(1)}.`, 'info');
    setUndo(null);
  };
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  // Set by TeamDetail ("Abrir negociação") or PlayerDetailModal ("Propor troca"):
  // Trade Center opens with partner and/or player already picked.
  const [tradePartnerId, setTradePartnerId] = useState<string | null>(null);
  const [tradePlayerId, setTradePlayerId] = useState<string | null>(null);
  // The franchise being previewed on the confirmation screen — chosen, but not
  // committed to yet, so it must not touch `season`.
  const [pendingTeamId, setPendingTeamId] = useState<string | null>(null);
  // The era picked before the franchise — null = today's live snapshot (the
  // default). Same "chosen but not committed" lifecycle as pendingTeamId,
  // just one screen earlier; only becomes part of `season` inside initSeason.
  const [pendingEraId, setPendingEraId] = useState<string | null>(null);
  // Every team name, color and crest reads the season on screen (src/eraIdentity):
  // set on each render, before the children read it. While a new save is being
  // picked, that is the era being picked, not the save on disk.
  const picking = view === 'era-select' || view === 'team-select' || view === 'team-confirm';
  const pickingEra = picking && pendingEraId ? eraById(pendingEraId) : undefined;
  setEraYear(picking ? (pickingEra ? parseInt(pickingEra.seasonLabel, 10) + 1 : null) : eraEndYearOf(season));
  setSeasonGames(seasonGamesOf(season?.schedule ?? []));
  setPhotoSeason(season && !picking ? seasonStartYearOf(season) : null);
  const [notifications, setNotifications] = useState<NotificationType[]>([]);

  // Date.now() alone collides when several events fire in the same tick
  // (season end, offseason) → duplicate keys; the random suffix keeps ids unique.
  const addNotification = useCallback((message: string, type: string) => {
    const id = Date.now() + Math.random();
    setNotifications((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setNotifications((prev) => prev.filter((n) => n.id !== id)), 5000);
  }, []);

  // Universal route helper: translates both the 5 pillars and any legacy view
  // name (from seasonRunner / attentionService) into the right hub + sub-tab.
  const navigateTo = useCallback((target: string) => {
    setMarketAutoSearch(false);
    switch (target) {
      case 'home':
      case 'career':
      case 'era-select':
      case 'team-select':
      case 'team-confirm':
      case 'simulation':
      case 'my-team':
      case 'watch-game':
        setView(target);
        return;
      case 'market':
        if (season?.status === 'draft') setMarketTab('draft');
        else if (season?.status === 'free_agency') setMarketTab('free-agency');
        setView('market');
        return;
      case 'trade':
        setMarketTab('trade');
        setView('market');
        return;
      case 'scout':
        setMarketTab('scout');
        setView('market');
        return;
      case 'search':
        setMarketTab('scout');
        setMarketAutoSearch(true);
        setView('market');
        return;
      case 'free-agency':
        setMarketTab('free-agency');
        setView('market');
        return;
      case 'draft':
        setMarketTab('draft');
        setView('market');
        return;
      case 'league':
        if (season?.status === 'playoffs_idle' || season?.status === 'playoffs_simulating') setLeagueTab('playoffs');
        setView('league');
        return;
      case 'standings':
      case 'teams':
        setLeagueTab('standings');
        setView('league');
        return;
      case 'playoffs':
        setLeagueTab('playoffs');
        setView('league');
        return;
      case 'leaders':
        setLeagueTab('leaders');
        setView('league');
        return;
      case 'allstar':
        setLeagueTab('allstar');
        setView('league');
        return;
      case 'history':
        if (season?.playoff?.champion) setHistoryTab('awards');
        setView('history');
        return;
      case 'awards':
        setHistoryTab('awards');
        setView('history');
        return;
      case 'legacy':
        setHistoryTab('achievements');
        setView('history');
        return;
      default:
        setView('simulation');
    }
  }, [season?.status, season?.playoff?.champion]);

  const applyEffect = (effect: SimEffect) => {
    if (effect.kind === 'view') navigateTo(effect.view);
    else if (effect.kind === 'notification') addNotification(effect.message, effect.type);
  };

  // Android's back button. Steps back cleanly along the real navigation stack.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (inspectedPlayerId) { setInspectedPlayerId(null); return true; }
      if (view === 'watch-game') return true;
      if (view === 'career') { setView('home'); return true; }
      if (view === 'team-detail') { setView(returnPillar); return true; }
      if (view === 'team-select') { setView('era-select'); return true; }
      if (view === 'team-confirm') { setView('team-select'); return true; }
      if (view === 'era-select') { setView('home'); return true; }
      if (season && !season.owner.fired && view !== 'simulation' && view !== 'home') { setView('simulation'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [view, season, returnPillar, inspectedPlayerId]);

  // Autosave. Every change to the season is written, debounced so a burst of
  // taps writes once; while the clock runs (a new state every day) it writes at
  // most every SIM_SAVE_INTERVAL, and once more when the run stops. A watched
  // game isn't part of SeasonState, so closing the app mid-game resumes before
  // tip-off.
  const lastSimSaveRef = useRef(0);
  useEffect(() => {
    if (!season) return;
    if (isSimulating) {
      const now = Date.now();
      if (now - lastSimSaveRef.current < SIM_SAVE_INTERVAL) return;
      lastSimSaveRef.current = now;
      saveGame(season, activeSlot);
      return;
    }
    const t = setTimeout(() => saveGame(season, activeSlot), 400);
    return () => clearTimeout(t);
  }, [season, isSimulating, activeSlot]);

  // Home's slot cards. The slot on screen is summarized from memory (the file
  // can be up to a debounce behind); the others are read from disk, once per
  // visit to Home.
  const slotSummaries = useMemo(
    () => (view === 'home' ? listSaves().map((s, i) => (GM_SLOTS[i] === activeSlot && season ? summaryOf(season) : s)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view === 'home', activeSlot, slotsVersion],
  );

  // Switching slots: the slot on screen is already written (autosave), so the
  // other one simply replaces it. Both state changes land in one render, so the
  // autosave never pairs one slot's season with the other's file.
  const openSlot = (slot: GmSlot) => {
    if (slot === activeSlot && season) { setView('simulation'); return; }
    const loaded = loadGame(slot);
    if (!loaded) { addNotification('Não foi possível abrir esse save.', 'error'); return; }
    setIsSimulating(false);
    setWatchGame(null);
    setTradePartnerId(null);
    setTradePlayerId(null);
    setSelectedTeamId(null);
    setInspectedPlayerId(null);
    setActiveSlot(slot);
    saveActiveSlot(slot);
    setSeason(loaded);
    setView('simulation');
  };

  const newInSlot = (slot: GmSlot) => {
    setPendingSlot(slot);
    setPendingSlotFilled(!!slotSummaries[slot - 1]);
    setPendingEraId(null);
    setView('era-select');
  };

  const removeSlot = (slot: GmSlot) => {
    deleteSave(slot);
    if (slot === activeSlot) {
      setIsSimulating(false);
      setSeason(null);
    }
    setSlotsVersion((v) => v + 1);
  };

  // Day-by-day simulation loop. RN has no Web Worker, so the ported seasonRunner
  // runs on the JS thread — but advancing ONE day per tick (setTimeout) keeps
  // the thread yielding and applies the new season each day, so the standings
  // and progress bar animate live. Same incremental pattern the web app used
  // before it moved the batch into a worker.
  useEffect(() => {
    if (!isSimulating) return;
    if (!season || season.status !== 'active' || season.gamesPlayed >= targetGames) {
      setIsSimulating(false);
      return;
    }
    // A pending decision stops the clock. That block IS the feature: measured
    // before the queue existed, an 82-game season asked the user for a decision
    // about twice, so the season ran itself and you watched. Nothing advances
    // until the GM answers.
    if (season.decisions?.length) {
      setIsSimulating(false);
      return;
    }
    const t = setTimeout(() => {
      const { season: next, effects, fired } = simulateOneDay(season);
      effects.forEach(applyEffect);
      setSeason(next);
      if (fired) setIsSimulating(false);
      // An offer or the owner's warning halts a longer run, said so only when
      // the run had days left -- otherwise it just reached its target.
      const pause = effects.find((e) => e.kind === 'pause');
      if (pause && pause.kind === 'pause' && next.status === 'active' && next.gamesPlayed < targetGames) {
        setIsSimulating(false);
        addNotification(`⏸️ Simulação pausada: ${pause.reason}.`, 'info');
      }
    }, 16);
    return () => clearTimeout(t);
  }, [season, isSimulating, targetGames]);

  const runSimulation = (target: number) => {
    if (!season || season.status !== 'active' || isSimulating || season.gamesPlayed >= target) return;
    // Refuse to start too, not just to continue — otherwise "+7 dias" with a
    // decision open would spin up and immediately halt, which reads as a broken
    // button rather than as a blocked season.
    if (season.decisions?.length) return;
    setTargetGames(target);
    setIsSimulating(true);
  };

  // Answering pops the decision off the queue and applies whatever it chose.
  // The season stays halted while anything is left behind it, so a night that
  // raised two questions asks both before play resumes.
  const handleResolveDecision = (decisionId: string, optionId: string) => {
    setSeason((prev) => (prev ? resolveDecision(prev, decisionId, optionId) : prev));
  };

  // --- WATCH GAME (3D) ---
  // Only picks the fixture. The game itself is NOT resolved here: the watch
  // screen plays it out a quarter at a time so the play the user calls in the
  // huddle can actually move the score (services/watchDirector.ts). Whatever
  // it ends on is what finishWatchGame() commits.
  const startWatchGame = (opponent: Team, atHome: boolean) => {
    if (!season || season.status !== 'active' || isSimulating) return;
    const userTeam = season.teams.find((t) => t.id === season.userTeamId);
    if (!userTeam) return;
    setWatchGame({ home: atHome ? userTeam : opponent, away: atHome ? opponent : userTeam });
    setView('watch-game');
  };

  // The watched game's score is pinned into simulateOneDay so today's fixture
  // isn't simulated a second time with a different outcome — everything else
  // (records, box score, morale, injuries, trade offers, calendar checkpoints)
  // proceeds exactly like a normal day advance.
  const finishWatchGame = (scoreHome: number, scoreAway: number, minutes?: { [playerId: string]: number }) => {
    if (!season || !watchGame) return;
    // The final buzzer of a game you watched: a win buzzes, a loss taps.
    const userWon = (scoreHome > scoreAway ? watchGame.home.id : watchGame.away.id) === season.userTeamId;
    if (userWon) buzzSuccess(); else buzzSoft();
    if (watchGame.decider) {
      resolveDecider(scoreHome > scoreAway ? watchGame.home.id : watchGame.away.id);
      return;
    }
    const pinned: PinnedGameResult = {
      homeTeamId: watchGame.home.id,
      awayTeamId: watchGame.away.id,
      scoreHome,
      scoreAway,
      minutes,
    };
    const { season: next, effects, fired } = simulateOneDay(season, pinned);
    effects.forEach(applyEffect);
    setSeason(next);
    setWatchGame(null);
    // A day that ends the season/hits All-Star already routes itself via a
    // 'view' effect above (awards/allstar) — only fall back to the normal
    // simulation screen when nothing else claimed the navigation.
    if (!fired && !effects.some((e) => e.kind === 'view')) setView('simulation');
  };

  // Advance one playoff round. Ported from the web: when a champion is crowned
  // the owner judges the season (fire/keep), the honors are archived into
  // awardHistory, and gmLegacy ticks up.
  // The two teams a PlayoffState.pendingDecider ref points at — pulled out of
  // whichever bracket slot it names, shared by startDecider and resolveDecider.
  const pendingDeciderTeams = (playoff: SeasonState['playoff']) => {
    const ref = playoff?.pendingDecider;
    if (!ref || !playoff) return null;
    const series = ref.scope === 'finals' ? playoff.finals : playoff[ref.conf].bracket[ref.round][ref.index];
    if (!series?.m[0] || !series?.m[1]) return null;
    return { teamA: series.m[0], teamB: series.m[1] };
  };

  // Shared by advancePlayoffs and resolveDecider (a Finals decider resolves
  // outside advancePlayoffRound's normal return path, but crowning a champion
  // needs the exact same owner-judgment/awardHistory/gmLegacy side effects
  // either way).
  const applyPlayoffUpdate = (updatedPlayoff: NonNullable<SeasonState['playoff']>, newChampion?: Team) => {
    if (!season) return;
    let ownerAfter = season.owner;
    if (newChampion) {
      const uTeam = season.teams.find((t) => t.id === season.userTeamId);
      if (uTeam) {
        // "Made the playoffs" = reached the real 8-team bracket, not just the play-in.
        const inRound1 = (conf: typeof updatedPlayoff.east) =>
          conf.bracket.round1.some((s) => s.m.some((t) => t?.id === season.userTeamId));
        const madePlayoffs = inRound1(updatedPlayoff.east) || inRound1(updatedPlayoff.west);
        const wonTitle = newChampion.id === season.userTeamId;
        if (wonTitle) buzzSuccess();
        const inConfFinals = (conf: typeof updatedPlayoff.east) =>
          conf.bracket.round3.some((s) => s.m.some((t) => t?.id === season.userTeamId));
        const reachedConfFinals = inConfFinals(updatedPlayoff.east) || inConfFinals(updatedPlayoff.west);
        const outcome = evaluateSeasonOutcome(season.owner, uTeam, madePlayoffs, wonTitle, reachedConfFinals);
        ownerAfter = { ...season.owner, confidence: outcome.confidence, fired: outcome.fired, note: outcome.message };
      }
    }

    setSeason((prev) => {
      if (!prev) return null;
      let awardHistory = prev.awardHistory;
      if (newChampion && prev.awards) {
        awardHistory = [
          ...prev.awardHistory,
          {
            season: prev.gmLegacy.seasons + 1,
            championId: newChampion.id,
            mvp: prev.awards.mvp,
            dpoy: prev.awards.dpoy,
            roy: prev.awards.roy,
            smoy: prev.awards.smoy,
            mip: prev.awards.mip,
            finalsMvp: updatedPlayoff.awards.finalsMVP,
          },
        ];
      }
      // E4: an era save hears who really won this season, next to its own champion.
      const endYear = newChampion ? eraEndYearOf(prev) : null;
      const real = endYear !== null ? realSeason(endYear) : undefined;
      const realName = (id: string) => teamNameFor(id, endYear, prev.teams.find((t) => t.id === id)?.name ?? id.toUpperCase());
      const realEvent = real && endYear !== null
        ? [{ message: `📜 Na história real, ${endYear - 1}-${String(endYear).slice(2)} terminou com o ${realName(real.champion)} campeão sobre o ${realName(real.runnerUp)} (MVP das Finais: ${real.finalsMvp}).${real.champion === newChampion!.id ? ' Desta vez, também.' : ''}`, type: 'era' as const }]
        : [];
      const seasonHistory = newChampion
        ? [...(prev.seasonHistory ?? []), buildSeasonRecord(prev, updatedPlayoff, newChampion)]
        : prev.seasonHistory;
      return {
        ...prev,
        playoff: updatedPlayoff,
        seasonHistory,
        status: newChampion ? 'offseason' : prev.status,
        events: realEvent.length ? [...realEvent, ...prev.events].slice(0, 60) : prev.events,
        owner: ownerAfter,
        awardHistory,
        gmLegacy: newChampion
          ? {
              seasons: prev.gmLegacy.seasons + 1,
              titles: prev.gmLegacy.titles + (newChampion.id === prev.userTeamId ? 1 : 0),
            }
          : prev.gmLegacy,
      };
    });
  };

  const advancePlayoffs = () => {
    if (!season || !season.playoff) return;
    if (season.playoff.pendingDecider) return; // the user's Game 7 is still to be played
    const { updatedPlayoff, newChampion } = simulationEngine.advancePlayoffRound(season.playoff, season.players, season.coaches, season.userTeamId);

    if (updatedPlayoff.pendingDecider) {
      setSeason((prev) => (prev ? { ...prev, playoff: updatedPlayoff } : prev));
      startDecider(updatedPlayoff);
      return;
    }

    applyPlayoffUpdate(updatedPlayoff, newChampion);
    if (newChampion) navigateTo('awards');
  };

  // --- DECISIVE GAME ---
  // A series tied 3-3 with the user in it stops short of Game 7 (see
  // advancePlayoffRound) and the game is played in the 3D screen, with the
  // three quarter tactics added to its huddle. It used to have a screen of its
  // own, a quarter-by-quarter scoreboard. Teams come from the live league, the
  // bracket slot only says who: the better record hosts (homeCourtOf).
  const startDecider = (playoff: NonNullable<SeasonState['playoff']>) => {
    if (!season) return;
    const pair = pendingDeciderTeams(playoff);
    const ref = playoff.pendingDecider;
    if (!pair || !ref) return;
    const fresh = (t: Team) => season.teams.find((x) => x.id === t.id) ?? t;
    const round = ref.scope === 'finals' ? 'Finais da NBA'
      : ref.round === 'round3' ? `Final do ${ref.conf === 'east' ? 'Leste' : 'Oeste'}`
      : ref.round === 'round2' ? 'Semifinal de conferência' : '1ª rodada';
    // Game 7 is the better record's home game (2-2-1-1-1, simulationService.homeCourtOf).
    const host = homeCourtOf(pair.teamA, pair.teamB);
    const visitor = host.id === pair.teamA.id ? pair.teamB : pair.teamA;
    setWatchGame({ home: fresh(host), away: fresh(visitor), decider: `Jogo ${simulationEngine.seriesBestOf(playoff, ref)} · ${round}` });
    setView('watch-game');
  };

  // Writes the winner back into the exact bracket slot the game came from. A
  // Finals decider crowns the champion right here (applyPlayoffUpdate);
  // any other round needs one more "Simular rodada" to continue.
  const resolveDecider = (winnerId: string) => {
    if (!season?.playoff) return;
    const pair = pendingDeciderTeams(season.playoff);
    if (!pair) return;
    const updatedPlayoff = simulationEngine.applyDeciderResult(season.playoff, pair.teamA, pair.teamB, winnerId);
    const newChampion = updatedPlayoff.champion ?? undefined;
    applyPlayoffUpdate(updatedPlayoff, newChampion);
    setWatchGame(null);
    navigateTo(newChampion ? 'awards' : 'playoffs');
  };

  // --- OFFSEASON (ported from the web) ---
  // Champion crowned → progression, real NBA offseason moves replayed, contracts
  // tick down, then the rookie draft (BEFORE free agency, matching the real
  // calendar). CPU free agency waits until the draft finishes.
  const handleStartNewSeason = () => {
    setSeason((prev) => (prev ? startOffseason(prev) : prev));
    navigateTo('draft');
  };

  const handleDraftPick = (playerId: string) => {
    setSeason((prev) => {
      if (!prev || !prev.draft) return prev;
      const { draft, teams, players, events } = makeUserPick(prev.draft, prev.teams, prev.players, prev.userTeamId, playerId);
      return { ...prev, draft, teams, players, events: [...events, ...prev.events].slice(0, 60) };
    });
  };

  const handleAutoPick = () => {
    setSeason((prev) => {
      if (!prev || !prev.draft || prev.draft.available.length === 0) return prev;
      // Skipping hands the pick to the same board the CPU uses — the projected
      // rating, not the real one. "Let the staff decide" can bust too.
      const bestId = [...prev.draft.available].sort(
        (a, b) => consensusValue(prev.draft!.reports[b]) - consensusValue(prev.draft!.reports[a]),
      )[0];
      const { draft, teams, players, events } = makeUserPick(prev.draft, prev.teams, prev.players, prev.userTeamId, bestId);
      return { ...prev, draft, teams, players, events: [...events, ...prev.events].slice(0, 60) };
    });
  };

  // Spends one scouting report on a prospect: tightens his projected band and
  // reveals a note. No-op (returns prev untouched) when the budget is gone or
  // he's already fully scouted — scoutProspect decides, not the UI.
  const handleScoutProspect = (playerId: string) => {
    setSeason((prev) => {
      if (!prev || !prev.draft) return prev;
      const draft = scoutProspect(prev.draft, prev.players, playerId);
      return draft ? { ...prev, draft } : prev;
    });
  };

  // Draft over → CPUs fill holes via free agency (now that rookies landed), then
  // the market opens for the user.
  const handleFinishDraft = () => {
    setSeason((prev) => (prev ? finishDraft(prev) : prev));
    navigateTo('free-agency');
  };

  const handleSignFreeAgent = (playerId: string) => {
    const name = season?.players[playerId]?.name;
    if (name) rememberUndo(`Contratação de ${name}`);
    setSeason((prev) => {
      if (!prev) return prev;
      const player = prev.players[playerId];
      const team = prev.teams.find((t) => t.id === prev.userTeamId);
      if (!player || !team) return prev;
      if (!signFreeAgentLegality(team, player, prev.players).legal) return prev;
      // Players have agency — a star won't ride the bench on a rebuild.
      if (!evaluateSigningInterest(player, team, prev.teams, prev.players).willing) return prev;
      const signed = signPlayer(team, player, prev.players);
      return {
        ...prev,
        players: { ...prev.players, [playerId]: signed.player },
        teams: prev.teams.map((t) => (t.id === prev.userTeamId ? signed.team : t)),
      };
    });
  };

  const handleStartSeason = () => {
    setSeason((prev) => (prev ? startSeason(prev) : prev));
    setView('simulation');
  };

  // Execute a user-proposed trade. Rosters are "best player first" by
  // convention (the sim reads roster.slice(0,8) as the rotation), so incoming
  // players MUST be re-sorted by OVR, not appended — this was a real bug in the
  // web app where a newly-acquired star contributed nothing.
  const sortByOvrWith = (players: { [k: string]: Player }) => (roster: string[]) =>
    [...roster].sort((a, b) => (players[b]?.ovr || 0) - (players[a]?.ovr || 0));

  const handleTradeExecute = (
    uTeamId: string,
    partnerTeamId: string,
    userAssets: string[],
    partnerAssets: string[],
    userPickIds: string[] = [],
    partnerPickIds: string[] = [],
    // Protection the user attached to their OWN outgoing picks, by pick id. The
    // CPU already priced these in (pickAssetValue discounts a protected pick),
    // so the flag just has to survive onto the asset that changes hands.
    protections: { [pickId: string]: number } = {},
  ) => {
    const partnerName = season?.teams.find((t) => t.id === partnerTeamId)?.name;
    if (partnerName) rememberUndo(`Troca com o ${partnerName}`);
    buzzSuccess();
    setSeason((prev) => {
      if (!prev) return prev;
      const sortByOvr = sortByOvrWith(prev.players);
      const sender = prev.teams.find((t) => t.id === uTeamId);
      const partner = prev.teams.find((t) => t.id === partnerTeamId);
      if (!sender || !partner) return prev;
      // A team can only send picks it holds, so both lists are filtered against
      // the actual inventories rather than trusted from the caller.
      const toPartner = picksOf(sender).filter((p) => userPickIds.includes(p.id))
        .map((p) => (protections[p.id] ? { ...p, protection: protections[p.id] } : p));
      const toUser = picksOf(partner).filter((p) => partnerPickIds.includes(p.id));

      const newTeams = prev.teams.map((t) => {
        if (t.id === uTeamId) return {
          ...t,
          roster: sortByOvr(t.roster.filter((id) => !userAssets.includes(id)).concat(partnerAssets)),
          picks: [...picksOf(t).filter((p) => !userPickIds.includes(p.id)), ...toUser],
        };
        if (t.id === partnerTeamId) return {
          ...t,
          roster: sortByOvr(t.roster.filter((id) => !partnerAssets.includes(id)).concat(userAssets)),
          picks: [...picksOf(t).filter((p) => !partnerPickIds.includes(p.id)), ...toPartner],
        };
        return t;
      });
      return { ...prev, teams: newTeams };
    });
  };

  // Accept a CPU offer. Re-validates against the CURRENT rosters (the offer may
  // be stale) and drops the offer either way.
  const handleAcceptOffer = (offerId: string) => {
    // The rules too, not just whether the players are still there: a signing
    // or a cut since the call came in can make the same deal illegal (a
    // 2-for-1 onto an 18-man roster, a payroll now over the cap). Checked on
    // the state on screen so the reason can be said right away.
    const offer = season?.tradeOffers?.find((o) => o.id === offerId);
    const cpuNow = offer && season?.teams.find((t) => t.id === offer.fromTeamId);
    const userNow = season?.teams.find((t) => t.id === season.userTeamId);
    if (season && offer && cpuNow && userNow) {
      const legality = evaluateTradeLegality(
        cpuNow, offer.offerIds, userNow, offer.requestIds, season.players, season.gamesPlayed, offer.offerPickIds?.length ?? 0, 0);
      if (!legality.legal) {
        addNotification(`A proposta do ${cpuNow.name} não vale mais: ${legality.reason}`, 'error');
        handleRejectOffer(offerId);
        return;
      }
    }
    if (cpuNow) rememberUndo(`Troca com o ${cpuNow.name}`);
    buzzSuccess();
    setSeason((prev) => {
      if (!prev) return prev;
      const offer = prev.tradeOffers?.find((o) => o.id === offerId);
      if (!offer) return prev;
      const cpu = prev.teams.find((t) => t.id === offer.fromTeamId);
      const user = prev.teams.find((t) => t.id === prev.userTeamId);
      const remainingOffers = (prev.tradeOffers || []).filter((o) => o.id !== offerId);
      if (!cpu || !user) return { ...prev, tradeOffers: remainingOffers };

      const stillValid =
        offer.requestIds.every((id) => user.roster.includes(id)) &&
        offer.offerIds.every((id) => cpu.roster.includes(id));
      if (!stillValid) return { ...prev, tradeOffers: remainingOffers };

      const sortByOvr = sortByOvrWith(prev.players);
      // Picks the CPU threw in move with the players. Filtered against what the
      // CPU actually still holds, since the offer may have gone stale.
      const offeredPickIds = offer.offerPickIds ?? [];
      const incomingPicks = picksOf(cpu).filter((p) => offeredPickIds.includes(p.id));
      const newTeams = prev.teams.map((t) => {
        if (t.id === user.id) return {
          ...t,
          roster: sortByOvr(t.roster.filter((id) => !offer.requestIds.includes(id)).concat(offer.offerIds)),
          picks: [...picksOf(t), ...incomingPicks],
        };
        if (t.id === cpu.id) return {
          ...t,
          roster: sortByOvr(t.roster.filter((id) => !offer.offerIds.includes(id)).concat(offer.requestIds)),
          picks: picksOf(t).filter((p) => !offeredPickIds.includes(p.id)),
        };
        return t;
      });
      return { ...prev, teams: newTeams, tradeOffers: remainingOffers };
    });
  };

  // The watch list (SeasonState.watchList): on and off from any player sheet.
  const handleToggleWatch = (playerId: string) => {
    setSeason((prev) => {
      if (!prev) return prev;
      const list = prev.watchList ?? [];
      return { ...prev, watchList: list.includes(playerId) ? list.filter((id) => id !== playerId) : [...list, playerId] };
    });
  };
  const watchListValue = useMemo<WatchListValue | null>(() => {
    if (!season) return null;
    const own = season.teams.find((t) => t.id === season.userTeamId)?.roster ?? [];
    return { watched: new Set(season.watchList ?? []), own: new Set(own), toggle: handleToggleWatch };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season?.watchList, season?.teams, season?.userTeamId]);

  // Active pillar for BottomNav / Sidebar highlighting (keeps parent lit on team-detail).
  const activePillar: NavPillar =
    view === 'simulation' || view === 'my-team' || view === 'market' || view === 'league' || view === 'history'
      ? view
      : returnPillar;

  // Cross-screen league bridge: any screen can open a team, a player sheet, or
  // pre-filled trade talks without prop-drilling.
  const openTeam = useCallback((teamId: string) => {
    if (!season) return;
    setInspectedPlayerId(null);
    if (teamId === season.userTeamId) {
      setView('my-team');
      return;
    }
    if (view === 'simulation' || view === 'my-team' || view === 'market' || view === 'league' || view === 'history') {
      setReturnPillar(view);
    }
    setSelectedTeamId(teamId);
    setView('team-detail');
  }, [season, view]);

  const openTrade = useCallback((opts?: { partnerTeamId?: string; playerId?: string }) => {
    setInspectedPlayerId(null);
    setTradePartnerId(opts?.partnerTeamId ?? null);
    setTradePlayerId(opts?.playerId ?? null);
    setMarketTab('trade');
    setView('market');
  }, []);

  const leagueValue = useMemo<LeagueValue | null>(() => {
    if (!season) return null;
    const teamByPlayer = new Map<string, string>();
    season.teams.forEach((t) => t.roster.forEach((id) => teamByPlayer.set(id, t.id)));
    const canTrade = (season.status === 'active' && season.gamesPlayed < tradeDeadlineGame())
      || season.status === 'draft'
      || season.status === 'free_agency';
    return {
      players: season.players,
      teamOf: (id) => teamByPlayer.get(id),
      userTeamId: season.userTeamId,
      canTrade,
      openTeam,
      openPlayer: (playerId: string) => setInspectedPlayerId(playerId),
      openTrade,
    };
  }, [season?.players, season?.teams, season?.userTeamId, season?.status, season?.gamesPlayed, openTeam, openTrade]);

  // The user's trade block (Team.tradeBlockIds): on and off, one player at a time.
  const handleToggleTradeBlock = (playerId: string) => {
    setSeason((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        teams: prev.teams.map((t) => {
          if (t.id !== prev.userTeamId || !t.roster.includes(playerId)) return t;
          const block = (t.tradeBlockIds ?? []).filter((id) => t.roster.includes(id));
          return { ...t, tradeBlockIds: block.includes(playerId) ? block.filter((id) => id !== playerId) : [...block, playerId] };
        }),
      };
    });
  };

  const handleRejectOffer = (offerId: string) => {
    setSeason((prev) => (prev ? { ...prev, tradeOffers: (prev.tradeOffers || []).filter((o) => o.id !== offerId) } : prev));
  };

  // The GM pins a starter to a lineup slot; getLineup honors it unless the
  // player is injured/suspended/traded or in a real slump.
  const handleSetStarter = (pos: string, playerId: string) => {
    setSeason((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        teams: prev.teams.map((t) => (t.id === prev.userTeamId ? { ...t, starters: { ...t.starters, [pos]: playerId } } : t)),
      };
    });
  };

  // "Melhor cinco": every pinned starter let go, so getLineup puts the best
  // available player in each slot again.
  const handleAutoLineup = () => {
    setSeason((prev) => (prev ? { ...prev, teams: prev.teams.map((t) => (t.id === prev.userTeamId ? { ...t, starters: undefined } : t)) } : prev));
  };

  // How many players share real minutes — clamped here (not just in the sim)
  // so the stored value itself is always valid, not merely read-clamped.
  const handleSetRotationSize = (size: number) => {
    const clamped = Math.max(ROTATION_MIN, Math.min(ROTATION_MAX, Math.round(size)));
    setSeason((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        teams: prev.teams.map((t) => (t.id === prev.userTeamId ? { ...t, rotationSize: clamped } : t)),
      };
    });
  };

  // Toggle load management for one of the user's players — a persistent flag
  // (not a single-game rest), reducing his minutes share until turned back off.
  const handleToggleLoadManagement = (playerId: string) => {
    setSeason((prev) => {
      if (!prev) return prev;
      const team = prev.teams.find((t) => t.id === prev.userTeamId);
      if (!team) return prev;
      const current = team.loadManagedIds ?? [];
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];
      return {
        ...prev,
        teams: prev.teams.map((t) => (t.id === team.id ? { ...t, loadManagedIds: next } : t)),
      };
    });
  };

  // The training focus of one of the user's players (developmentService).
  const handleSetTrainingFocus = (playerId: string, focus: TrainingFocus | undefined) => {
    setSeason((prev) => {
      const p = prev?.players[playerId];
      if (!prev || !p) return prev;
      return { ...prev, players: { ...prev.players, [playerId]: { ...p, trainingFocus: focus } } };
    });
  };

  const handlePromiseMinutes = (playerId: string) => {
    // Checked before the toast: it used to announce "Promessa feita" even when
    // the promise was refused and nothing changed.
    const playerNow = season?.players[playerId];
    if (!season || !playerNow) return;
    const allowed = canPromiseMinutes(season, playerNow);
    if (!allowed.ok) {
      addNotification(allowed.why ?? 'Não dá para prometer minutos agora.', 'error');
      return;
    }
    setSeason((prev) => {
      const p = prev?.players[playerId];
      if (!prev || !p || !canPromiseMinutes(prev, p).ok) return prev;
      return { ...prev, minutesPromise: { playerId, season: promiseSeason(prev) } };
    });
    addNotification(`Promessa feita: ${playerNow.name} terá ${PROMISE_MPG}+ minutos por jogo nesta temporada.`, 'info');
  };

  // Raising a retired player's jersey: the franchise's call, made once.
  const handleRetireJersey = (playerId: string) => {
    setSeason((prev) => {
      if (!prev || prev.retiredJerseys?.some((j) => j.playerId === playerId)) return prev;
      return { ...prev, retiredJerseys: [...(prev.retiredJerseys ?? []), { playerId, season: prev.awardHistory.length }] };
    });
  };

  const handleWaivePlayer = (playerId: string) => {
    // Decided on the state on screen, not inside the updater: React may run an
    // updater later, during render, and the toast below used to read flags it
    // had not set yet -- so the cut or the refusal could go unannounced.
    const teamNow = season?.teams.find((t) => t.id === season.userTeamId);
    const playerNow = season?.players[playerId];
    if (!teamNow || !playerNow || !teamNow.roster.includes(playerId)) return;
    if (teamNow.roster.length <= MIN_ROSTER_SIZE) {
      addNotification(`Você não pode ficar com menos de ${MIN_ROSTER_SIZE} jogadores no elenco.`, 'error');
      return;
    }
    rememberUndo(`Dispensa de ${playerNow.name}`);
    setSeason((prev) => {
      if (!prev) return prev;
      const team = prev.teams.find((t) => t.id === prev.userTeamId);
      const player = prev.players[playerId];
      if (!team || !player || !team.roster.includes(playerId) || team.roster.length <= MIN_ROSTER_SIZE) return prev;
      // Drop the fixed-starter pick if the cut player held one, so the sim
      // doesn't try to start a player the team no longer has.
      const newStarters = team.starters
        ? Object.fromEntries(Object.entries(team.starters).filter(([, id]) => id !== playerId))
        : team.starters;
      return {
        ...prev,
        // Cut loose, he asks the market for what he is worth now. No Bird
        // right: you released him, you do not get to bring him back over the cap.
        players: { ...prev.players, [playerId]: { ...player, contractYears: 0, salary: askingSalary(player), birdTeamId: undefined, nextSalary: undefined } },
        teams: prev.teams.map((t) =>
          t.id === team.id
            ? { ...t, roster: t.roster.filter((id) => id !== playerId), starters: newStarters, deadMoney: releaseWithDeadMoney(t, player) }
            : t
        ),
        // Any pending CPU offer that wanted this now-gone player is void.
        tradeOffers: (prev.tradeOffers || []).filter((o) => !o.requestIds.includes(playerId)),
      };
    });
    addNotification(`${playerNow.name} foi dispensado e virou agente livre.`, 'trade');
  };

  // Fire the user's current coach. The team is left without one (CoachPanel
  // then prompts a hire) rather than auto-assigning a replacement — unlike a
  // coach retiring mid-lifecycle, a voluntary firing is a deliberate choice
  // the user should immediately follow up on.
  const handleFireCoach = () => {
    setSeason((prev) => {
      if (!prev) return prev;
      const team = prev.teams.find((t) => t.id === prev.userTeamId);
      if (!team || !team.coachId) return prev;
      const firedName = prev.coaches[team.coachId]?.name;
      return {
        ...prev,
        coaches: fireCoach(prev.coaches, team),
        teams: prev.teams.map((t) => (t.id === team.id ? { ...t, coachId: undefined } : t)),
        events: firedName
          ? [{ message: `🎓 ${firedName} foi demitido do comando do ${team.name}.`, type: 'info', teamIds: [team.id] }, ...prev.events].slice(0, 60)
          : prev.events,
      };
    });
  };

  // Hiring while someone is already employed swaps directly — drop the
  // incumbent first so he doesn't linger as an orphaned, unreferenced entry in
  // `coaches` (a closed set with no history to preserve, unlike players).
  const handleHireCoach = (coach: Coach) => {
    setSeason((prev) => {
      if (!prev) return prev;
      const team = prev.teams.find((t) => t.id === prev.userTeamId);
      if (!team) return prev;
      const coaches = fireCoach(prev.coaches, team);
      return {
        ...prev,
        coaches: hireCoach(coaches, coach),
        teams: prev.teams.map((t) => (t.id === team.id ? { ...t, coachId: coach.id } : t)),
        events: [{ message: `🎓 ${coach.name} é o novo técnico do ${team.name}.`, type: 'info', teamIds: [team.id] }, ...prev.events].slice(0, 60),
      };
    });
  };

  // The rest of the staff (staffService): hiring checks the budget and the
  // calendar itself, so a blocked hire just leaves the season as it was.
  const handleHireStaff = (member: StaffMember) => {
    setSeason((prev) => (prev ? hireStaff(prev, member) : prev));
  };
  const handleExtendStaff = (role: StaffRole) => {
    setSeason((prev) => (prev ? extendStaff(prev, role) : prev));
  };
  const handleFireStaff = (role: StaffRole) => {
    setSeason((prev) => (prev ? fireStaff(prev, role) : prev));
  };

  // Ported verbatim from the web App.tsx — builds a fresh season with real
  // schedule, cup groups, and owner mandate from the pure ported services.
  // `pendingEraId` (set on the EraSelect screen, null = today's live
  // snapshot) picks which real roster/rating data seeds this save — the ONLY
  // place an era matters. Everything below this point (and every other
  // screen/service) is era-agnostic.
  const initSeason = (teamId: string) => {
    const era = pendingEraId ? eraById(pendingEraId) : undefined;
    const seedTeams = era ? era.teams : teamsData;
    const seedPlayers = era ? era.players : playersData;

    // Every team starts holding its own first-rounder for the next three drafts
    // (see PICK_WINDOW) — the inventory the trade market runs on.
    const initialTeams: Team[] = initialPickAssets(
      seedTeams.map((t) => ({
        ...t,
        wins: 0,
        losses: 0,
        momentum: 0,
        stats: { ppg: 0, oppg: 0, rpg: 0, apg: 0, spg: 0, bpg: 0, tpg: 0 },
        performanceHistory: [{ gamesPlayed: 0, wins: 0 }],
      })),
      1,
    );
    const { coaches, teams: coachedTeams } = initCoaches(initialTeams);
    const teamsWithCoaches = initStaff(coachedTeams);
    const userTeam = teamsWithCoaches.find((t) => t.id === teamId)!;
    setSeason({
      status: 'active',
      playoffStage: 'none',
      gamesPlayed: 0,
      teams: teamsWithCoaches,
      players: { ...seedPlayers },
      events: [],
      playoff: null,
      awards: null,
      userTeamId: teamId,
      cup: cupInYear(era ? parseInt(era.seasonLabel, 10) + 1 : null) ? simulationEngine.initCupGroups(teamsWithCoaches) : undefined,
      gmLegacy: { seasons: 0, titles: 0 },
      awardHistory: [],
      owner: buildSeasonOwner(userTeam, teamsWithCoaches, seedPlayers, undefined, seasonGamesFor(era ? parseInt(era.seasonLabel, 10) + 1 : null)),
      schedule: generateSchedule(teamsWithCoaches, seasonGamesFor(era ? parseInt(era.seasonLabel, 10) + 1 : null)),
      coaches,
      era: era ? { id: era.id, label: era.label, seasonLabel: era.seasonLabel } : undefined,
      // Real-history replay starts at this era's own chain entry — see
      // eraChainIndex's comment in types.ts.
      eraChainIndex: era ? ERAS.findIndex((e) => e.id === era.id) : undefined,
    });
    // The new career goes into the slot picked on Home, which becomes the
    // one on screen (same render as the season, see openSlot).
    setIsSimulating(false);
    setActiveSlot(pendingSlot);
    saveActiveSlot(pendingSlot);
    setView('simulation');
  };

  const userTeam = season?.teams.find((t) => t.id === season.userTeamId) ?? null;

  // Which draft is next, on the same 1-indexed scale pick assets use: during
  // season 1 (no completed seasons yet) the upcoming draft is #1. handleStartNewSeason
  // holds draft #awardHistory.length, by which point the finished season is in.
  const currentDraft = (season?.awardHistory.length ?? 0) + 1;

  // The pending era's own roster/rating data, or today's live snapshot when
  // none is picked (pendingEraId null) — read by TeamConfirm/TeamSelect below
  // and by initSeason, so a chosen-but-not-yet-committed era is what the
  // franchise picker actually shows.
  const activeEra = pendingEraId ? eraById(pendingEraId) : undefined;
  const activeTeamsData = activeEra ? activeEra.teams : teamsData;
  const activePlayersData = activeEra ? activeEra.players : playersData;

  const renderScreen = () => {
    // Home must be checked before the `!season` catch-all below, or the hero
    // would never render — it's the pre-season entry point.
    if (view === 'home') {
      return (
        <Home
          slots={slotSummaries}
          activeSlot={activeSlot}
          onOpen={openSlot}
          onNew={newInSlot}
          onDelete={removeSlot}
          themeMode={themeMode}
          onThemeMode={changeThemeMode}
          onCareer={() => setView('career')}
        />
      );
    }
    // Minha Carreira: its own mode, its own save, full screen.
    if (view === 'career') return <CareerApp onExit={() => setView('home')} />;
    // Era choice — before the franchise picker, same "no season yet" reasoning
    // as team-confirm below.
    if (view === 'era-select') {
      return (
        <EraSelect
          onSelect={(eraId) => { setPendingEraId(eraId); setView('team-select'); }}
          onBack={() => setView('home')}
        />
      );
    }
    // The confirmation step is the moment the app gains the franchise color —
    // it must be checked before the `!season` catch-all, since no season exists
    // yet at that point.
    if (view === 'team-confirm' && pendingTeamId) {
      const t = (activeTeamsData as Team[]).find((x) => x.id === pendingTeamId);
      if (t) {
        return (
          <TeamConfirm
            team={t}
            players={activePlayersData}
            teams={activeTeamsData as Team[]}
            onBack={() => setView('team-select')}
            onConfirm={() => initSeason(t.id)}
            replacesSave={pendingSlotFilled}
          />
        );
      }
    }
    if (!season || view === 'team-select') {
      return (
        <TeamSelect
          teams={activeTeamsData as Team[]}
          players={activePlayersData}
          onSelect={(id) => { setPendingTeamId(id); setView('team-confirm'); }}
          // Always a way back: with another slot's season loaded (a new career
          // in an empty slot) there is no bottom nav here to leave by.
          onBack={() => setView('era-select')}
          seasonLabel={activeEra?.seasonLabel ?? '2026-27'}
        />
      );
    }
    if (view === 'simulation') {
      return (
        <SimulationScreen
          season={season}
          isSimulating={isSimulating}
          onAdvance={runSimulation}
          onWatchGame={startWatchGame}
          onGoToPhase={(v) => navigateTo(v)}
          onHome={() => setView('home')}
          onOpen={(target) => {
            if (target.view === 'my-team') setMyTeamTab(target.tab);
            navigateTo(target.view === 'scout' ? 'search' : target.view);
          }}
        />
      );
    }
    if (view === 'watch-game' && watchGame) {
      const watchEraId = season?.era ? ERAS[season.eraChainIndex ?? -1]?.id : undefined;
      return (
        <WatchGameScreen
          home={watchGame.home}
          away={watchGame.away}
          players={season.players}
          coaches={season.coaches}
          userTeamId={season.userTeamId}
          onFinish={finishWatchGame}
          eraId={watchEraId}
          decider={watchGame.decider}
          homeBanners={bannerYears(season, watchGame.home.id)}
        />
      );
    }
    if (view === 'my-team' && userTeam) {
      return (
        <MyTeamHub
          team={userTeam}
          players={season.players}
          allTeams={season.teams}
          schedule={season.schedule}
          coaches={season.coaches}
          gmLegacy={season.gmLegacy}
          owner={season.owner}
          currentDraft={currentDraft}
          onWaive={handleWaivePlayer}
          onSetStarter={handleSetStarter}
          onAutoLineup={handleAutoLineup}
          onFireCoach={handleFireCoach}
          onHireCoach={handleHireCoach}
          seasonStatus={season.status}
          staffMarket={season.staffMarket}
          onHireStaff={handleHireStaff}
          onFireStaff={handleFireStaff}
          onExtendStaff={handleExtendStaff}
          onSetRotationSize={handleSetRotationSize}
          onToggleLoadManagement={handleToggleLoadManagement}
          initialTab={myTeamTab}
          development={{
            promisedId: season.minutesPromise?.season === promiseSeason(season) ? season.minutesPromise.playerId : undefined,
            inSeason: season.status === 'active' && season.gamesPlayed > 0,
            canPromise: (p) => canPromiseMinutes(season, p),
            onPromise: handlePromiseMinutes,
            onFocus: handleSetTrainingFocus,
          }}
        />
      );
    }
    if (view === 'market') {
      return (
        <MarketHub
          season={season}
          activeTab={marketTab}
          onChangeTab={(tab) => { setMarketAutoSearch(false); setMarketTab(tab); }}
          currentDraft={currentDraft}
          autoFocusSearch={marketAutoSearch}
          initialPartnerId={tradePartnerId ?? undefined}
          initialPlayerId={tradePlayerId ?? undefined}
          onTradeExecute={handleTradeExecute}
          onAcceptOffer={handleAcceptOffer}
          onRejectOffer={handleRejectOffer}
          onToggleTradeBlock={handleToggleTradeBlock}
          onDraftPick={handleDraftPick}
          onDraftAutoPick={handleAutoPick}
          onDraftFinish={handleFinishDraft}
          onScoutProspect={handleScoutProspect}
          onSignFreeAgent={handleSignFreeAgent}
          onStartSeason={handleStartSeason}
        />
      );
    }
    if (view === 'league') {
      return (
        <LeagueHub
          season={season}
          activeTab={leagueTab}
          onChangeTab={setLeagueTab}
          onAdvancePlayoffRound={advancePlayoffs}
          onPlayDecider={() => season.playoff && startDecider(season.playoff)}
        />
      );
    }
    if (view === 'history') {
      return (
        <HistoryHub
          season={season}
          activeTab={historyTab}
          onChangeTab={setHistoryTab}
          onGoToPlayoffs={() => navigateTo('playoffs')}
          onStartNewSeason={handleStartNewSeason}
          onRetireJersey={handleRetireJersey}
        />
      );
    }
    if (view === 'team-detail') {
      const t = season.teams.find((x) => x.id === selectedTeamId);
      const canTradeNow = (season.status === 'active' && season.gamesPlayed < tradeDeadlineGame())
        || season.status === 'draft'
        || season.status === 'free_agency';
      if (t) {
        return (
          <TeamDetail
            team={t}
            players={season.players}
            teams={season.teams}
            coaches={season.coaches}
            currentDraft={currentDraft}
            rivalry={isRival(season.rivalries, t.id) ? season.rivalries![t.id] : undefined}
            userTeam={season.teams.find((x) => x.id === season.userTeamId)}
            schedule={season.schedule}
            onOpenTrade={canTradeNow && t.id !== season.userTeamId ? () => openTrade({ partnerTeamId: t.id }) : undefined}
            onBack={() => setView(returnPillar)}
          />
        );
      }
    }
    return null;
  };

  const navBadges = useMemo<NavBadges>(() => {
    if (!season) return {};
    const items = attentionItems(season);
    const attentionDot = items.some((i) => i.tone === 'bad')
      ? COLORS.bad
      : items.some((i) => i.tone === 'warn')
        ? COLORS.warn
        : undefined;
    const offersCount = season.status === 'active' && season.gamesPlayed < tradeDeadlineGame()
      ? (season.tradeOffers?.length ?? 0)
      : 0;
    const marketDot = season.status === 'draft'
      ? COLORS.gold
      : season.status === 'free_agency'
        ? COLORS.good
        : undefined;
    const leagueDot = season.status === 'playoffs_idle' || season.status === 'playoffs_simulating'
      ? COLORS.gold
      : undefined;
    const historyDot = season.playoff?.champion || (season.awards && season.status !== 'active')
      ? COLORS.gold
      : undefined;
    return { attentionDot, offersCount, marketDot, leagueDot, historyDot };
  }, [season]);

  const inspectedPlayer = inspectedPlayerId && season ? season.players[inspectedPlayerId] : null;
  const inspectedTeamId = inspectedPlayer && leagueValue ? leagueValue.teamOf(inspectedPlayer.id) : undefined;

  const showSidebar = !['watch-game', 'home', 'era-select', 'team-select', 'team-confirm', 'career'].includes(view) && !season?.owner.fired;
  const sidebarCaption = !season ? '' : season.status === 'active'
    ? `Jogo ${teamGamesPlayed(userTeam ?? undefined)}/${seasonGamesOf(season.schedule)}`
    : season.status === 'draft' ? 'Draft'
      : season.status === 'free_agency' ? 'Agência livre'
        : season.status === 'offseason' ? 'Offseason' : 'Playoffs';

  // Hold the first paint until the faces are ready — otherwise every title pops
  // from the system font to Barlow.
  if (!fontsLoaded) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider key={paletteMode} teamId={season?.userTeamId ?? (view === 'team-confirm' ? pendingTeamId : null)}>
      <WatchListContext.Provider value={watchListValue}>
      <LeagueContext.Provider value={leagueValue}>
        <SafeAreaView className="flex-1" style={{ backgroundColor: COLORS.bg }} edges={['bottom']}>
          <StatusBar style={paletteMode === 'light' ? 'dark' : 'light'} />

          <View style={{ flex: 1, flexDirection: desktop ? 'row' : 'column' }}>
            {desktop && showSidebar && season && userTeam ? (
              <Sidebar
                activePillar={activePillar}
                onNavigate={(p) => navigateTo(p)}
                onHome={() => setView('home')}
                badges={navBadges}
                teamId={userTeam.id}
                nickname={getTeamNickname(userTeam)}
                caption={sidebarCaption}
                zoneColor={{ safe: COLORS.good, warm: COLORS.warn, hot: COLORS.bad }[confidenceZone(season.owner.confidence)]}
              />
            ) : null}

            <View className="flex-1" style={{ minWidth: 0 }}>
              <FadeInView key={view} className="flex-1">
                {renderScreen()}
              </FadeInView>
              <NotificationContainer notifications={notifications} onRemove={(id) => setNotifications((p) => p.filter((n) => n.id !== id))} />
              {undoOpen && view !== 'watch-game' && !picking ? (
                <UndoBar label={undo!.label} onUndo={handleUndo} onDismiss={() => setUndo(null)} desktop={desktop} />
              ) : season && !season.decisions?.length && !picking ? (
                <ScreenTip key={`tip:${view}`} tip={tipFor(view, !!season.era)} desktop={desktop} />
              ) : null}
            </View>
          </View>

          {inspectedPlayer ? (
            <PlayerDetailModal
              player={inspectedPlayer}
              teamId={inspectedTeamId}
              onClose={() => setInspectedPlayerId(null)}
            />
          ) : null}

          <DecisionModal
            decision={view === 'career' ? undefined : season?.decisions?.[0]}
            players={season?.players ?? {}}
            remaining={Math.max(0, (season?.decisions?.length ?? 0) - 1)}
            onChoose={handleResolveDecision}
          />

          <FiredOverlay
            visible={!!season?.owner.fired && !['career', 'home', 'era-select', 'team-select', 'team-confirm'].includes(view)}
            note={season?.owner.note}
            seasons={season?.gmLegacy.seasons ?? 0}
            titles={season?.gmLegacy.titles ?? 0}
            onRestart={() => {
              setSeason(null);
              setPendingEraId(null);
              setPendingSlot(activeSlot);
              setPendingSlotFilled(true);
              setView('era-select');
            }}
            onHome={() => setView('home')}
          />

          {!desktop && season && view !== 'watch-game' && view !== 'career' && view !== 'home' && !picking ? (
            <BottomNav
              activePillar={activePillar}
              onNavigate={(p) => navigateTo(p)}
              badges={navBadges}
            />
          ) : null}
        </SafeAreaView>
      </LeagueContext.Provider>
      </WatchListContext.Provider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
