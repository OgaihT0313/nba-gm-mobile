// Minha Carreira's root (docs/PLANO-CARREIRA.md, fase 1). A mode of its own, apart
// from the GM: its own save (services/career/careerSave.ts), its own screens,
// the same pure league services underneath.
//
// Anything that runs the league for more than a day is done in small chunks on
// timers, like the GM's day loop: RN has no worker thread, and a season in one
// call would freeze the screen for seconds on a phone.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, Text, Pressable, BackHandler } from 'react-native';

import { COLORS, FONT } from '../../src/theme/tokens';
import { getTeamNickname } from '../../constants';
import { seasonDays } from '../../services/scheduleService';
import type { PlayerAttributes } from '../../types';
import type { CareerCreation, CareerState, CombineResult, WeeklyTraining } from '../../services/career/careerTypes';
import { newCareer, simDay, simToNextGame, simPlayoffRound, runSummer, myTeam, me, nextGame, seasonLineFor } from '../../services/career/careerLeague';
import { spendPoint, roleOf, favorFor } from '../../services/career/careerTrust';
import {
  advanceGameSkillState,
  initialGameSkillState,
  openSkill,
  type CareerGameSkillState,
  type SkillId,
} from '../../services/career/careerSkills';
import { buildMoments, resolveMoment, type Moment, type MomentResult } from '../../services/career/careerMoments';
import WatchGameScreen from '../WatchGameScreen';
import { answerPress, requestTrade, acceptExtension, declineExtension, freeAgencyOffers, signOffer } from '../../services/career/careerLife';
import {
  buyOffCourtItem,
  closeOffCourtOnRetirement,
  signSponsorContract,
  takeFreeTime,
  type FreeTimeChoice,
  type OffCourtPurchaseId,
  type SponsorBrandId,
  type SponsorMode,
} from '../../services/career/careerOffCourt';
import { chooseStoryOption, staminaOf, type StoryResolution } from '../../services/career/careerStories';
import { ensureSeasonGoals } from '../../services/career/careerGoals';
import { retire } from '../../services/career/careerLegacy';
import { RetiredScreen } from './CareerLegacy';
import { ERA_GROUPS, eraById } from '../../data/eras';
import { loadCareer, saveCareer, deleteCareer, careerUnreadable } from '../../services/career/careerSave';
import CareerCreateScreen from './CareerCreateScreen';
import CareerPreDraftScreen from './CareerPreDraftScreen';
import CareerDraftScreen from './CareerDraftScreen';
import CareerHub from './CareerHub';
import CareerStoryScreen from './CareerStoryScreen';
import { Page, Label, Body, Box, Option, Cta, Ghost } from './careerUi';
import { showSeason } from '../../src/seasonOnScreen';
import { loadPlayerBodyTemplate } from '../../components/court3d/SkinnedBody';
import { loadPainterFont } from '../../components/court3d/painter';


/** Days simulated per timer tick while a run is going. */
const DAYS_PER_TICK = 2;
/** At most this often the career is written while a run is going, ms. */
const SAVE_EVERY = 5000;

type Run = { kind: 'days'; left: number } | { kind: 'season' } | { kind: 'predraft' } | null;

const CareerApp: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  const [career, setCareer] = useState<CareerState | null>(() => loadCareer());
  // A career file that won't open: say so, and ask before writing over it.
  const [unreadable, setUnreadable] = useState(careerUnreadable);
  // The career's league, when it is an era one, names its teams by its season.
  showSeason(career?.league);
  const [view, setView] = useState<'start' | 'create' | 'play' | 'game' | 'eras'>('start');
  // Fase 5: the era a new career starts in (undefined = the live league).
  const [pendingEra, setPendingEra] = useState<string | undefined>(undefined);
  // The game you play: who, where, your moments, and their results so far.
  const [game, setGame] = useState<{ homeId: string; awayId: string; moments: Moment[] } | null>(null);
  const momentResults = useRef<MomentResult[]>([]);
  const gameSkillStateRef = useRef<CareerGameSkillState>(initialGameSkillState());
  const [gameSkillState, setGameSkillState] = useState<CareerGameSkillState>(initialGameSkillState);
  const [run, setRun] = useState<Run>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  // Tela cheia de história ou coletiva (mutuamente exclusiva com CareerHub: 1 canvas 3D por vez).
  const [storyModal, setStoryModal] = useState<'story' | 'press' | null>(null);
  // Desmonta o PlayerPreview ANTES de abrir a partida 3D.
  const [launchingGame, setLaunchingGame] = useState(false);
  const launchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (launchTimer.current) clearTimeout(launchTimer.current);
  }, []);

  // Android's back button, one step at a time. App.tsx lets it through while
  // Minha Carreira is open; the creation steps and the hub's tabs answer for
  // themselves (false here), whichever order the listeners were added in.
  const hubOpen = view === 'play' && !!career && career.phase === 'season' && !storyModal;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (view === 'create' || (hubOpen && !busy && !run && !launchingGame)) return false;
      // Mid-game (as in the GM's) or mid-simulation, leaving would lose it.
      if (view === 'game' || launchingGame || busy) return true;
      if (view === 'eras') { setView('start'); return true; }
      if (view === 'play' && storyModal) { setStoryModal(null); return true; }
      onExit();
      return true;
    });
    return () => sub.remove();
  }, [view, hubOpen, storyModal, busy, run, launchingGame, onExit]);

  // Start loading the 3D player body & painter font as soon as Minha Carreira opens
  // so the creation preview appears immediately without waiting.
  useEffect(() => {
    void loadPlayerBodyTemplate();
    void loadPainterFont();
  }, []);

  // Autosave: debounced; during a run, at most every SAVE_EVERY.
  const lastSave = useRef(0);
  const unsaved = useRef<CareerState | null>(null);
  const flushSave = useCallback(() => {
    if (!unsaved.current) return;
    saveCareer(unsaved.current);
    unsaved.current = null;
  }, []);
  useEffect(() => {
    if (!career) return;
    unsaved.current = career;
    if (run) {
      if (Date.now() - lastSave.current < SAVE_EVERY) return;
      lastSave.current = Date.now();
      flushSave();
      return;
    }
    const t = setTimeout(flushSave, 400);
    return () => clearTimeout(t);
  }, [career, run, flushSave]);

  // Leaving the app, or the mode: written at once instead of after the debounce.
  // Only what is still waiting: an idle copy must not write over a newer one.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state !== 'active') flushSave(); });
    return () => { sub.remove(); flushSave(); };
  }, [flushSave]);

  // The pre-draft season runs by itself while you're at the combine.
  useEffect(() => {
    if (career?.phase === 'predraft' && career.league.status !== 'offseason' && !run) setRun({ kind: 'predraft' });
  }, [career?.phase, career?.league.status, run]);

  // The run loop: a couple of days (or a playoff round) per tick.
  useEffect(() => {
    if (!run || !career) return;
    const t = setTimeout(() => {
      let s = career;
      let next: Run = run;
      if (run.kind === 'predraft') {
        if (s.league.status === 'active') for (let i = 0; i < DAYS_PER_TICK * 2 && s.league.status === 'active'; i++) s = simDay(s);
        else if (s.league.status !== 'offseason') s = simPlayoffRound(s);
        if (s.league.status === 'offseason') next = null;
      } else if (run.kind === 'days') {
        let left = run.left;
        // "+7 dias" para imediatamente quando surgir uma história pendente.
        for (let i = 0; i < DAYS_PER_TICK && left > 0 && s.league.status === 'active'; i++) {
          s = simDay(s);
          left--;
          if (s.story) { left = 0; break; }
        }
        next = left > 0 && s.league.status === 'active' && !s.story ? { kind: 'days', left } : null;
      } else {
        for (let i = 0; i < DAYS_PER_TICK && s.league.status === 'active'; i++) s = simDay(s);
        next = s.league.status === 'active' ? run : null;
      }
      setCareer(s);
      setRun(next);
      if (!next) setBusy(null);
    }, 16);
    return () => clearTimeout(t);
  }, [run, career]);

  // Heavy single steps (the summer, a playoff round) run after the "busy"
  // label has painted.
  const heavy = (label: string, step: (s: CareerState) => CareerState) => {
    if (!career || busy) return;
    setBusy(label);
    setTimeout(() => {
      setCareer((s) => (s ? step(s) : s));
      setBusy(null);
    }, 40);
  };

  const begin = (c: CareerCreation) => {
    unsaved.current = null;
    deleteCareer();
    setUnreadable(false);
    const fresh = newCareer(c, pendingEra);
    setCareer(fresh);
    setView('play');
  };

  const onCombine = (combine: CombineResult) => setCareer((s) => (s ? { ...s, combine } : s));
  const onDraft = () => heavy('Draft…', (s) => {
    const p = s.prospect!;
    const d = s.combine?.ovrDelta ?? 0;
    const prospect = { ...p, ovr: p.ovr + d, off: p.off + d, def: p.def + d };
    return runSummer(s, { player: prospect, combine: s.combine });
  });

  // "Jogar": se houver história pendente, abre a história antes; senão, desmonta
  // o PlayerPreview antes de abrir a partida 3D.
  const playGame = () => {
    if (!career || busy || launchingGame) return;
    if (career.story) { setStoryModal('story'); return; }
    let s = career;
    const ng0 = nextGame(s);
    if (!ng0) return;
    for (let guard = 0; guard < 10 && s.league.gamesPlayed + 1 < ng0.day && s.league.status === 'active'; guard++) {
      s = simDay(s);
      if (s.story) { setCareer(s); setStoryModal('story'); return; }
    }
    const ng = nextGame(s);
    const mine = myTeam(s);
    const p = s.league.players[s.meId];
    if (!ng || !mine || !p) { setCareer(s); return; }
    const opp = s.league.teams.find((t) => t.id === ng.opponentId)!;
    momentResults.current = [];
    const freshSkillState = initialGameSkillState();
    gameSkillStateRef.current = freshSkillState;
    setGameSkillState(freshSkillState);
    setCareer(s);
    setLaunchingGame(true);
    const payload = {
      homeId: ng.home ? mine.id : opp.id,
      awayId: ng.home ? opp.id : mine.id,
      moments: buildMoments(p, opp, s.league.players, roleOf(s).rank, Math.random, staminaOf(s), s.skills),
    };
    launchTimer.current = setTimeout(() => {
      launchTimer.current = null;
      setGame(payload);
      setView('game');
      setLaunchingGame(false);
    }, 60);
  };

  const finishGame = (
    scoreHome: number, scoreAway: number, minutes?: { [id: string]: number }, box?: { [id: string]: { pts: number; ast: number } },
  ) => {
    if (!career || !game) return;
    const results = momentResults.current;
    setCareer(simDay(career, { pinned: { homeTeamId: game.homeId, awayTeamId: game.awayId, scoreHome, scoreAway, minutes, box }, results }));
    setGame(null);
    setView('play');
  };

  const handleChooseStory = (choiceId: string): StoryResolution => {
    if (!career) {
      return { storyId: '', title: '', choiceId, choiceLabel: '', outcome: '', riskTriggered: false, changes: [] };
    }
    const { state, result } = chooseStoryOption(career, choiceId);
    setCareer(state);
    return result;
  };

  const actions = {
    playGame,
    simGame: () => {
      if (!career || busy || launchingGame) return;
      if (career.story) { setStoryModal('story'); return; }
      setCareer(simToNextGame(career));
    },
    simDays: (n: number) => {
      if (!career || busy || launchingGame) return;
      if (career.story) { setStoryModal('story'); return; }
      setBusy('Simulando…');
      setRun({ kind: 'days', left: n });
    },
    simToEnd: () => {
      if (!career || busy || launchingGame) return;
      setBusy('Simulando a temporada…');
      setRun({ kind: 'season' });
    },
    simPlayoffRound: () => heavy('Simulando a rodada…', simPlayoffRound),
    nextSeason: () => heavy('O verão passa…', (s) => runSummer(s)),
    setTraining: (t: WeeklyTraining) => setCareer((s) => (s ? { ...s, training: t } : s)),
    spend: (k: keyof PlayerAttributes) => setCareer((s) => (s ? spendPoint(s, k) : s)),
    openSkill: (id: SkillId) => setCareer((s) => (s ? openSkill(s, id) : s)),
    retire: () => setCareer((s) => (s ? closeOffCourtOnRetirement(retire(s, seasonLineFor(s))) : s)),
    answerPress: (id: string) => setCareer((s) => (s ? answerPress(s, id) : s)),
    requestTrade: () => setCareer((s) => (s ? requestTrade(s) : s)),
    acceptExtension: () => setCareer((s) => (s ? acceptExtension(s) : s)),
    declineExtension: () => setCareer((s) => (s ? declineExtension(s) : s)),
    loadOffers: () => setCareer((s) => (s ? { ...s, offers: freeAgencyOffers(s) } : s)),
    signOffer: (o: Parameters<typeof signOffer>[1]) => setCareer((s) => (s ? signOffer(s, o) : s)),
    chooseFreeTime: (choice: FreeTimeChoice) => setCareer((s) => (s ? takeFreeTime(s, choice).state : s)),
    signSponsor: (brandId: SponsorBrandId, mode: SponsorMode) => setCareer((s) => (s ? signSponsorContract(s, brandId, mode) : s)),
    buyOffCourtItem: (itemId: OffCourtPurchaseId) => setCareer((s) => (s ? buyOffCourtItem(s, itemId) : s)),
    openStory: () => { if (career?.story) setStoryModal('story'); },
    openPress: () => { if (career?.press) setStoryModal('press'); },
    exit: onExit,
  };

  /* --- screens --- */
  if (view === 'game' && career && game) {
    const lg = career.league;
    // The coach's trust decides your minutes in the 3D exactly as in a
    // simulated game (Team.favor).
    const withFavor = (id: string) => {
      const t = lg.teams.find((x) => x.id === id)!;
      return t.roster.includes(career.meId) ? { ...t, favor: { [career.meId]: favorFor(career.trust, staminaOf(career)) } } : t;
    };
    const mineTeam = myTeam(career)!;
    const mineId = mineTeam.id;
    return (
      <WatchGameScreen
        home={withFavor(game.homeId)}
        away={withFavor(game.awayId)}
        players={lg.players}
        coaches={lg.coaches}
        userTeamId={mineId}
        eraId={lg.era?.id}
        userRecord={lg.status === 'active'
          ? { wins: mineTeam.wins ?? 0, losses: mineTeam.losses ?? 0 }
          : undefined}
        onFinish={finishGame}
        career={{
          meId: career.meId,
          moments: game.moments,
          skillState: gameSkillState,
          onMoment: (m, optionId, execution) => {
            const curState = gameSkillStateRef.current;
            const r = resolveMoment(m, optionId, lg.players[career.meId], lg.players, Math.random, execution, staminaOf(career), curState);
            const nextState = advanceGameSkillState(curState, m.skills, optionId, r.success, execution);
            gameSkillStateRef.current = nextState;
            setGameSkillState(nextState);
            momentResults.current = [...momentResults.current, r];
            return r;
          },
        }}
      />
    );
  }

  if (view === 'eras') {
    return (
      <Page header={{ title: 'Escolha a temporada', eyebrow: 'Minha carreira · eras', onBack: () => setView('start'), backA11y: 'Voltar' }}>
        <Body>Você joga a temporada escolhida como prospecto e entra no draft seguinte, na classe real daquele ano. A liga segue a história real até você mudá-la.</Body>
        {ERA_GROUPS.map((g) => (
          <Box key={g.id}>
            <Label>{g.label} · {g.spanLabel}</Label>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
              {g.seasonIds.map((id) => {
                const e = eraById(id);
                if (!e) return null;
                const active = pendingEra === id;
                return (
                  <Pressable key={id} accessibilityRole="button" accessibilityLabel={e.seasonLabel} onPress={() => { setPendingEra(id); setView('start'); }} className="active:opacity-70"
                    style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: active ? COLORS.text : COLORS.surface2 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: active ? COLORS.bg : COLORS.text }}>{e.seasonLabel}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Box>
        ))}
      </Page>
    );
  }

  if (view === 'create') return <CareerCreateScreen onDone={begin} onBack={() => setView('start')} />;

  if (view === 'start' || !career) {
    const p = career ? me(career) : undefined;
    const team = career ? myTeam(career) : undefined;
    const askNew = (
      <View style={{ gap: 8 }}>
        <Body color={COLORS.warn}>Começar outra apaga esta carreira. Tem certeza?</Body>
        <View className="flex-row" style={{ gap: 8 }}>
          <Ghost label="Apagar e criar" onPress={() => { setConfirmNew(false); setView('create'); }} style={{ flex: 1 }} />
          <Ghost label="Cancelar" onPress={() => setConfirmNew(false)} style={{ flex: 1 }} />
        </View>
      </View>
    );
    return (
      <Page
        header={{ title: 'Minha carreira', eyebrow: 'Outro modo · jogador', onBack: onExit, backA11y: 'Início e saves' }}
        // The main action in the dock, as on every other screen (it sat in
        // the middle of the page here).
        dock={
          career && p && !pendingEra ? <Cta label="Continuar" sub={p.name} onPress={() => { setCareer((s) => (s ? ensureSeasonGoals(s) : s)); setView('play'); }} />
            : !career ? <Cta label="Criar jogador" sub={pendingEra ? eraById(pendingEra)?.seasonLabel : 'Liga atual'} onPress={() => (unreadable ? setConfirmNew(true) : setView('create'))} />
              : <Cta label="Criar jogador nesta era" sub={eraById(pendingEra!)?.seasonLabel} onPress={() => setConfirmNew(true)} />
        }
      >
        <Body>Você cria um jogador, vai para o draft e vive a carreira dele: ganhar a confiança do técnico, treinar, conquistar espaço. A liga inteira joga ao seu redor.</Body>
        {career && p ? (
          <Box>
            <Label>Carreira salva</Label>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 26, color: COLORS.text, textTransform: 'uppercase' }}>{p.name}</Text>
            <Body>{team ? `${getTeamNickname(team)} · ` : ''}{p.ovr} de geral · {career.seasons.length + 1}ª temporada</Body>
            {pendingEra ? <Ghost label="Continuar esta carreira" onPress={() => setView('play')} /> : null}
            {confirmNew ? askNew : <Ghost label="Nova carreira" onPress={() => setConfirmNew(true)} />}
          </Box>
        ) : null}
        {!career && unreadable ? (
          <Box>
            <Label>Carreira que não abriu</Label>
            <Body>Há uma carreira guardada neste aparelho, mas o arquivo está danificado ou veio de uma versão mais nova do jogo. Ele só é apagado se você criar outro jogador.</Body>
            {confirmNew ? askNew : null}
          </Box>
        ) : null}
        <Box>
          <Label>Onde começar</Label>
          <Option label="Liga atual" sub="O draft de 2027, com os elencos de 2026-27." active={!pendingEra} onPress={() => { setPendingEra(undefined); if (career || unreadable) setConfirmNew(true); else setView('create'); }} />
          <Option label="Eras" sub={pendingEra ? `${eraById(pendingEra)?.seasonLabel}: ${eraById(pendingEra)?.label}` : 'Entrar numa temporada da história, na classe de draft real.'} active={!!pendingEra} onPress={() => setView('eras')} />
        </Box>
      </Page>
    );
  }

  if (career.phase === 'predraft') {
    const lg = career.league;
    // Days, not games: the prospect has no team yet, and an odd league's
    // calendar runs past day 82 (scheduleService.seasonDays).
    const days = seasonDays(lg.schedule);
    const regular = Math.min(1, lg.gamesPlayed / days);
    const progress = lg.status === 'offseason'
      ? { frac: 1, label: 'Campeão definido', done: true }
      : lg.status === 'active'
        ? { frac: regular * 0.9, label: `Dia ${lg.gamesPlayed} de ${days}`, done: false }
        : { frac: 0.93, label: 'Playoffs', done: false };
    return (
      <View style={{ flex: 1 }}>
        <CareerPreDraftScreen prospect={career.prospect!} progress={progress} combine={career.combine} onCombine={onCombine} onDraft={onDraft} />
        {busy ? <BusyVeil label={busy} /> : null}
      </View>
    );
  }

  if (career.phase === 'draft') {
    return <CareerDraftScreen career={career} onStart={() => setCareer({ ...career, phase: 'season' })} />;
  }

  if (career.phase === 'retired') {
    return <RetiredScreen career={career} onNew={() => setView('create')} onExit={onExit} />;
  }

  if (storyModal) {
    return (
      <CareerStoryScreen
        career={career}
        mode={storyModal}
        onChooseStory={handleChooseStory}
        onAnswerPress={actions.answerPress}
        onDone={() => setStoryModal(null)}
      />
    );
  }

  return <CareerHub career={career} busy={busy} suspend3D={!!run || !!busy || launchingGame} actions={actions} />;
};

const BusyVeil: React.FC<{ label: string }> = ({ label }) => (
  <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(11,11,13,0.6)', alignItems: 'center', justifyContent: 'center' }}>
    <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: '#fff', textTransform: 'uppercase' }}>{label}</Text>
  </View>
);

export default CareerApp;
