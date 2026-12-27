import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  type PressableProps,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';

import type { LiveTactic, Player, Team, WatchPlay } from '../../types';
import {
  formatPositions,
  getTeamAccent,
  getTeamNickname,
  getTeamTricode,
  playerLastName,
} from '../../constants';
import {
  TACTIC_META,
  TIMEOUT_BONUS,
  TIMEOUT_RUN,
  WATCH_PLAY_META,
} from '../../services/simulationService';
import {
  REGULATION_QUARTERS,
  type CourtSide,
  type Energy,
  type Finish,
  type FiveOnCourt,
  type ScoutingReport,
} from '../../services/watchDirector';
import type { BoxPlayer, PeriodEntry } from '../../services/watchBox';
import { TRAITS, analystAccuracy } from '../../services/staffService';
import type { Moment, MomentOption, MomentResult } from '../../services/career/careerMoments';
import { difficultyOf, type ExecutionGrade, type TimingSpec } from '../../services/career/momentTiming';
import type { CameraView } from '../court3d/Court3D';
import { COLORS, FONT, darken, onAccent, ovrColor, withAlpha } from '../../src/theme/tokens';
import MomentAction, { MomentResultCard, OptionDifficultyRow, TouchGradePill } from './MomentAction';
import { PeriodTable, ScoreBar, TeamTag, landscapePanelWidth } from './ScoreTable';

type Phase = 'huddle' | 'live' | 'final';
type HuddleTab = 'play' | 'lineup';

export interface ReplayCardInfo {
  side: CourtSide;
  scorerName: string;
  assistName: string | null;
  finish?: Finish;
  points: number;
}

export interface LandscapeHudProps {
  insets: EdgeInsets;
  phase: Phase;
  quarter: number;
  clockText: string;
  score: { home: number; away: number };
  home: Team;
  away: Team;
  userSide: CourtSide;
  userRecord?: { wins: number; losses: number };
  decider?: string;
  isTimeoutHuddle: boolean;
  timeoutRun: number;
  timeoutsLeft: number;
  huddleTab: HuddleTab;
  onChangeHuddleTab: (tab: HuddleTab) => void;
  play: WatchPlay;
  onSelectPlay: (play: WatchPlay) => void;
  tactic: LiveTactic | null;
  onSelectTactic: (tactic: LiveTactic | null) => void;
  report: ScoutingReport | null;
  autoSubs: boolean;
  onToggleAutoSubs: () => void;
  myFive: FiveOnCourt;
  energy: Energy;
  bench: { p: Player; e: number }[];
  selectedSlot: number | null;
  onSelectSlot: (slot: number | null) => void;
  onSwapIn: (playerId: string) => void;
  onStartQuarter: () => void;
  liveFive: { id: string; name: string; energy: number }[];
  exhaustedThreshold: number;
  speed: number;
  onToggleSpeed: () => void;
  onCallTimeout: () => void;
  onSkipToEnd: () => void;
  cameraView: CameraView;
  onSelectCamera: (view: CameraView) => void;
  banner: { text: string; sub: string; shortSub?: string; color: string } | null;
  replaying: boolean;
  replayInfo: ReplayCardInfo | null;
  onEndReplay: () => void;
  periods: PeriodEntry[];
  homeTopScorer?: BoxPlayer;
  awayTopScorer?: BoxPlayer;
  userTopThree: BoxPlayer[];
  onFinish: () => void;
  /** Incremented by WatchGameScreen when Court3D receives a quick tap (<250 ms, <8 px). */
  tapSignal: number;
  career?: {
    mePlayer?: Player;
    meStats: { pts: number; ast: number };
    momentsSoFar: string;
    hasMoreMoments: boolean;
    activeMoment: Moment | null;
    activeMomentChances?: { [optionId: string]: number };
    activeMomentSkillTags?: { [optionId: string]: string[] };
    executingMoment?: { moment: Moment; option: MomentOption; spec: TimingSpec } | null;
    anchorPoint?: { x: number; y: number } | null;
    touchFeedback?: { grade: ExecutionGrade; note?: string; key: number } | null;
    resultCard?: { moment: Moment; result: MomentResult } | null;
    onDismissResultCard?: () => void;
    momentTimingEnabled: boolean;
    onToggleMomentTiming: () => void;
    onDecideMoment: (optionId: string) => void;
    onCompleteExecution: (grade: ExecutionGrade) => void;
    onSkipToNextMoment: () => void;
  };
}

const PLAY_ORDER: WatchPlay[] = ['pick_roll', 'pindown', 'post_up', 'iso'];

// Concise 1-line blurbs from the approved landscape design so all 4 cards stay
// clean and readable on 360-412 px heights.
const LANDSCAPE_PLAY_BLURB: Record<WatchPlay, string> = {
  pick_roll: 'Contra dupla armador-pivô fraca.',
  pindown: 'Contra alas lentos; altos e baixos.',
  post_up: 'Contra pivôs fracos; menos risco.',
  iso: 'Quando há um elo fraco.',
};

const LANDSCAPE_PLAY_SHORT_TITLE: Record<WatchPlay, string> = {
  pick_roll: 'Pick & Roll',
  pindown: 'Pindown 3PT',
  post_up: 'Post-Up',
  iso: 'Isolar',
};

const LANDSCAPE_TACTICS: { id: LiveTactic | null; short: string; full: string }[] = [
  { id: null, short: 'Nenhuma', full: 'Nenhuma' },
  { id: 'ritmo', short: 'Ritmo', full: TACTIC_META.ritmo.label },
  { id: 'defesa', short: 'Defesa', full: TACTIC_META.defesa.label },
  { id: 'isolar', short: 'Estrela', full: TACTIC_META.isolar.label },
];

const LANDSCAPE_CAMERAS: { id: CameraView; label: string; desc: string }[] = [
  { id: 'tv', label: 'TV', desc: 'Acompanha a bola' },
  { id: 'close', label: 'Perto', desc: 'Dentro da jogada' },
  { id: 'overhead', label: 'Aérea', desc: 'A quadra inteira' },
  { id: 'behind_basket', label: 'Cesta', desc: 'Embaixo do aro' },
  { id: 'iso', label: 'Livre', desc: 'Você gira' },
];

const AUTO_HIDE_MS = 5000;
const FADE_MS = 200;

const energyColor = (e: number) => (e >= 70 ? COLORS.good : e >= 50 ? COLORS.warn : COLORS.bad);
const lastName = playerLastName;

const shortPeriodLabel = (quarter: number) =>
  quarter <= REGULATION_QUARTERS ? `${quarter}º Q` : `P${quarter - REGULATION_QUARTERS}`;

const endedPeriodLabel = (nextQuarter: number) => {
  const prev = nextQuarter - 1;
  return prev <= REGULATION_QUARTERS ? `Fim do ${prev}º` : `Fim da P${prev - REGULATION_QUARTERS}`;
};

const startButtonLabel = (quarter: number, isTimeout: boolean) => {
  if (isTimeout) return 'Voltar para a quadra';
  if (quarter <= REGULATION_QUARTERS) return `Começar o ${quarter}º quarto`;
  return `Começar a prorrogação ${quarter - REGULATION_QUARTERS}`;
};

const planTitleLabel = (quarter: number, isTimeout: boolean) => {
  if (isTimeout) return 'Tempo pedido';
  if (quarter === 1) return 'Antes da bola subir';
  if (quarter <= REGULATION_QUARTERS) return `Plano do ${quarter}º quarto`;
  return `Plano da prorrogação ${quarter - REGULATION_QUARTERS}`;
};

const formatBonusPt = (bonus: number) => `+${bonus.toFixed(1).replace('.', ',')}`;
const pointWord = (v: number) => (v < 2 ? 'ponto' : 'pontos');

/** Shared 2x2 play grid used on Game 7 (decider) and Q2+ quarter breaks. */
const PlayGrid: React.FC<{
  play: WatchPlay;
  advisedPlay?: WatchPlay;
  onSelectPlay: (id: WatchPlay) => void;
}> = ({ play, advisedPlay, onSelectPlay }) => (
  <View style={{ gap: 6 }}>
    {([PLAY_ORDER.slice(0, 2), PLAY_ORDER.slice(2, 4)] as WatchPlay[][]).map((row, ri) => (
      <View key={ri} style={{ flexDirection: 'row', gap: 6 }}>
        {row.map((id) => {
          const meta = WATCH_PLAY_META[id];
          const active = id === play;
          const advised = advisedPlay === id;
          const tagColor = active
            ? (advised ? darken(COLORS.warn, 0.48) : withAlpha(COLORS.ctaInk, 0.65))
            : (advised ? COLORS.warn : COLORS.textSoft);
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={advised ? `${meta.label}, recomendado pelo analista` : meta.label}
              aria-selected={active}
              onPress={() => onSelectPlay(id)}
              className="active:opacity-75"
              style={{
                flex: 1,
                minHeight: 48,
                borderRadius: 12,
                paddingHorizontal: 12,
                backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond800, fontSize: 17, color: active ? COLORS.ctaInk : COLORS.text, textTransform: 'uppercase' }}
              >
                {LANDSCAPE_PLAY_SHORT_TITLE[id]}
              </Text>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.8, color: tagColor, textTransform: 'uppercase' }}>
                {advised ? 'Analista' : meta.short}
              </Text>
            </Pressable>
          );
        })}
      </View>
    ))}
  </View>
);

const EnergyBar: React.FC<{ value: number; width?: number | '100%'; track?: string }> = ({
  value, width = '100%', track = COLORS.lineStrong,
}) => (
  <View style={{ width, height: 5, borderRadius: 3, backgroundColor: track, overflow: 'hidden' }}>
    <View
      style={{
        height: 5,
        borderRadius: 3,
        backgroundColor: energyColor(value),
        width: `${Math.max(0, Math.min(100, value))}%`,
      }}
    />
  </View>
);

const LandscapeHud: React.FC<LandscapeHudProps> = ({
  insets,
  phase,
  quarter,
  clockText,
  score,
  home,
  away,
  userSide,
  userRecord,
  decider,
  isTimeoutHuddle,
  timeoutRun,
  timeoutsLeft,
  huddleTab,
  onChangeHuddleTab,
  play,
  onSelectPlay,
  tactic,
  onSelectTactic,
  report,
  autoSubs,
  onToggleAutoSubs,
  myFive,
  energy,
  bench,
  selectedSlot,
  onSelectSlot,
  onSwapIn,
  onStartQuarter,
  liveFive,
  exhaustedThreshold,
  speed,
  onToggleSpeed,
  onCallTimeout,
  onSkipToEnd,
  cameraView,
  onSelectCamera,
  banner,
  replaying,
  replayInfo,
  onEndReplay,
  periods,
  homeTopScorer,
  awayTopScorer,
  userTopThree,
  onFinish,
  tapSignal,
  career,
}) => {
  const { width: winW } = useWindowDimensions();
  const padL = Math.max(36, insets.left);
  const padR = Math.max(36, insets.right);
  const padT = 10 + insets.top;
  const padB = 16 + insets.bottom;

  const userTeam = userSide === 'home' ? home : away;
  const oppTeam = userSide === 'home' ? away : home;
  const margin = userSide === 'home' ? score.home - score.away : score.away - score.home;
  const userWon = margin > 0;
  const activeMoment = career?.activeMoment ?? null;
  const executingMoment = career?.executingMoment ?? null;
  const momentOpen = !!(activeMoment || executingMoment);

  // Native screen reader check (react-native-web always resolves true, so web
  // relies on keyboard Tab focus on HUD controls instead).
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => { if (alive) setScreenReader(enabled); })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => { alive = false; sub.remove(); };
  }, []);

  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hudFocused, setHudFocused] = useState(false);
  const [activityTick, setActivityTick] = useState(0);
  const controlsAnim = useRef(new Animated.Value(1)).current;
  const lastTapRef = useRef(tapSignal);
  const focusVisibleRef = useRef(false);
  const hudFocusCount = useRef(0);

  const bumpActivity = () => setActivityTick((n) => n + 1);

  // Track keyboard Tab navigation vs pointer clicks on web so only keyboard
  // focus holds the HUD open (clicking a button must not freeze auto-hide).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Tab') focusVisibleRef.current = true; };
    const onPtr = () => {
      focusVisibleRef.current = false;
      hudFocusCount.current = 0;
      setHudFocused(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPtr, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPtr, true);
    };
  }, []);

  const onHudFocus: NonNullable<PressableProps['onFocus']> = (e) => {
    if (Platform.OS !== 'web') return;
    const target = (e?.nativeEvent as { target?: { matches?: (sel: string) => boolean } } | undefined)?.target
      ?? (e as unknown as { target?: { matches?: (sel: string) => boolean } } | undefined)?.target;
    const isKeyboard = focusVisibleRef.current || (typeof target?.matches === 'function' && target.matches(':focus-visible'));
    if (!isKeyboard) return;
    hudFocusCount.current += 1;
    setHudFocused(true);
    setControlsVisible(true);
    bumpActivity();
  };

  const onHudBlur: NonNullable<PressableProps['onBlur']> = () => {
    if (Platform.OS !== 'web') return;
    if (hudFocusCount.current > 0) hudFocusCount.current -= 1;
    if (hudFocusCount.current === 0) {
      setHudFocused(false);
      bumpActivity();
    }
  };

  const hudFocusProps: Pick<PressableProps, 'onFocus' | 'onBlur'> | undefined = Platform.OS === 'web'
    ? { onFocus: onHudFocus, onBlur: onHudBlur }
    : undefined;

  // Returning to live play (from quarter break, timeout, replay, or career moment)
  // always reveals the controls and restarts the 5 s countdown.
  useEffect(() => {
    if (phase === 'live' && !replaying && !momentOpen) {
      setControlsVisible(true);
      bumpActivity();
    } else {
      setCameraMenuOpen(false);
      hudFocusCount.current = 0;
      setHudFocused(false);
    }
  }, [phase, quarter, isTimeoutHuddle, replaying, momentOpen]);

  // Court tap toggles controls on/off during live play (or dismisses the camera menu).
  useEffect(() => {
    if (tapSignal === lastTapRef.current) return;
    lastTapRef.current = tapSignal;
    if (phase !== 'live' || replaying || momentOpen) return;
    if (cameraMenuOpen) {
      setCameraMenuOpen(false);
      bumpActivity();
      return;
    }
    if (screenReader || hudFocused) {
      setControlsVisible(true);
      return;
    }
    setControlsVisible((vis) => {
      const next = !vis;
      if (next) bumpActivity();
      return next;
    });
  }, [tapSignal, phase, replaying, momentOpen, cameraMenuOpen, screenReader, hudFocused]);

  // Auto-hide after 5 s of live play without input, unless a menu, screen reader, or web keyboard focus is active.
  useEffect(() => {
    if (screenReader || hudFocused) {
      setControlsVisible(true);
      return;
    }
    if (phase !== 'live' || replaying || momentOpen || !controlsVisible || cameraMenuOpen) return;
    const id = setTimeout(() => setControlsVisible(false), AUTO_HIDE_MS);
    return () => clearTimeout(id);
  }, [phase, replaying, momentOpen, controlsVisible, cameraMenuOpen, screenReader, hudFocused, activityTick]);

  // Fade faded-out live controls in ~200 ms.
  useEffect(() => {
    Animated.timing(controlsAnim, {
      toValue: controlsVisible ? 1 : 0,
      duration: FADE_MS,
      // On the JS side: natively driven, the opacity could stay at 0 after a
      // replay remounted the controls, and the camera button went invisible
      // with its menu open (Galaxy A57, 2026-12-27).
      useNativeDriver: false,
    }).start();
  }, [controlsVisible, controlsAnim]);

  const panelW = landscapePanelWidth(winW, padL, phase, huddleTab, !!career, !!decider);
  const leftAvail = Math.max(220, winW - panelW - padL - 14);
  const glassBg = withAlpha(COLORS.bg, 0.88);
  const panelBg = withAlpha(COLORS.bg, 0.95);
  const cardBg = withAlpha(COLORS.bg, 0.92);

  /* ---------------------------------------------------------------- */
  /* Screen 7: Replay                                                 */
  /* ---------------------------------------------------------------- */
  if (phase === 'live' && replaying) {
    const scoringTeam = replayInfo?.side === 'away' ? away : home;
    const scoringBg = getTeamAccent(scoringTeam.id).primary;
    const scorer = replayInfo ? lastName(replayInfo.scorerName) : '';
    const verb = replayInfo?.finish === 'dunk'
      ? 'enterra'
      : (replayInfo?.points ?? 0) >= 3
        ? 'acerta de três'
        : 'marca';
    const scorePhrase = score.home === score.away
      ? `Empate ${score.home} a ${score.away}`
      : score.home > score.away
        ? `${score.home} a ${score.away} para o ${getTeamNickname(home)}`
        : `${score.away} a ${score.home} para o ${getTeamNickname(away)}`;
    const replaySub = replayInfo?.assistName
      ? `Passe de ${lastName(replayInfo.assistName)} · ${scorePhrase}`
      : scorePhrase;

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pular replay"
        onPress={onEndReplay}
        style={StyleSheet.absoluteFill}
      >
        <View
          style={{
            position: 'absolute',
            top: padT,
            left: padL,
            height: 44,
            borderRadius: 12,
            paddingHorizontal: 14,
            backgroundColor: glassBg,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: COLORS.bad }} />
          <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 1.4, color: COLORS.text }}>
            REPLAY
          </Text>
        </View>

        {replayInfo ? (
          <View
            style={{
              position: 'absolute',
              left: padL,
              bottom: padB,
              minHeight: 62,
              maxWidth: Math.max(240, winW - padL - padR - 156),
              borderRadius: 12,
              overflow: 'hidden',
              backgroundColor: glassBg,
              flexDirection: 'row',
              alignItems: 'center',
            }}
          >
            <View
              style={{
                width: 58,
                alignSelf: 'stretch',
                backgroundColor: scoringBg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: FONT.cond800, fontSize: 19, color: onAccent(scoringBg) }}>
                {getTeamTricode(scoringTeam)}
              </Text>
            </View>
            <View style={{ paddingVertical: 8, paddingHorizontal: 16, gap: 2, flexShrink: 1 }}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text, textTransform: 'uppercase' }}
              >
                {scorer} {verb}
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.textSoft }}>
                {replaySub}
              </Text>
            </View>
          </View>
        ) : null}

        <View
          style={{
            position: 'absolute',
            right: padR,
            bottom: padB,
            height: 44,
            borderRadius: 12,
            paddingHorizontal: 14,
            backgroundColor: glassBg,
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>
            Toque para pular
          </Text>
        </View>
      </Pressable>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Screen 9: Final                                                  */
  /* ---------------------------------------------------------------- */
  if (phase === 'final') {
    const afterW = userRecord ? userRecord.wins + (userWon ? 1 : 0) : 0;
    const afterL = userRecord ? userRecord.losses + (userWon ? 0 : 1) : 0;
    const finalSub = userRecord
      ? `${getTeamNickname(userTeam)} ${userRecord.wins}–${userRecord.losses} · agora ${afterW}–${afterL}`
      : decider ?? null;

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(COLORS.bg, 0.12) }]} />
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: panelW,
            paddingTop: 14 + insets.top,
            paddingRight: padR,
            paddingBottom: padB,
            paddingLeft: 18,
            backgroundColor: panelBg,
            borderLeftWidth: 1,
            borderLeftColor: COLORS.ghostBorder,
            gap: 8,
          }}
        >
          <View>
            <Text
              numberOfLines={1}
              style={{ fontFamily: FONT.cond800, fontSize: 34, lineHeight: 36, color: COLORS.text, textTransform: 'uppercase' }}
            >
              {userWon ? 'Vitória' : 'Derrota'}
            </Text>
            {finalSub ? (
              <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.textSoft }}>
                {finalSub}
              </Text>
            ) : null}
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }} showsVerticalScrollIndicator={false}>
            <PeriodTable home={home} away={away} periods={periods} total={score} />
            <View style={{ height: 1, backgroundColor: COLORS.ghostBorder }} />
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.1, color: COLORS.textSoft, textTransform: 'uppercase' }}>
              Destaques do seu time
            </Text>
            <View style={{ gap: 2 }}>
              {userTopThree.map((pl) => (
                <View key={`${pl.side}-${pl.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 30 }}>
                  <TeamTag team={userTeam} />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                    style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}
                  >
                    {lastName(pl.name)}
                  </Text>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                    {pl.pts} pts
                  </Text>
                </View>
              ))}
            </View>
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continuar"
            onPress={onFinish}
            className="active:opacity-75"
            style={{
              height: 48,
              borderRadius: 12,
              backgroundColor: COLORS.ctaFill,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
              Continuar
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Screens 1, 5, 6, 8, 10b: Huddle (pre-game, breaks, timeout)      */
  /* ---------------------------------------------------------------- */
  if (phase === 'huddle') {
    const showQuarterBox = !isTimeoutHuddle && quarter >= 2 && periods.length > 0;
    const scoreW = Math.min(huddleTab === 'lineup' && !career ? 264 : 320, leftAvail);
    const centerClock = showQuarterBox
      ? endedPeriodLabel(quarter)
      : `${shortPeriodLabel(quarter)} · ${clockText}`;

    const userLeader = userSide === 'home' ? homeTopScorer : awayTopScorer;
    const oppLeader = userSide === 'home' ? awayTopScorer : homeTopScorer;

    const quarterSummaryCard = showQuarterBox ? (
      <View
        style={{
          position: 'absolute',
          left: padL,
          bottom: padB,
          width: Math.min(320, leftAvail),
          borderRadius: 14,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: glassBg,
          gap: 8,
        }}
      >
        <PeriodTable home={home} away={away} periods={periods} total={score} />
        <View style={{ height: 1, backgroundColor: COLORS.ghostBorder }} />
        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.1, color: COLORS.textSoft, textTransform: 'uppercase' }}>
          Cestinhas
        </Text>
        <View style={{ gap: 2 }}>
          {[
            { team: userTeam, leader: userLeader },
            { team: oppTeam, leader: oppLeader },
          ].map(({ team, leader }) => (
            <View key={team.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 30 }}>
              <TeamTag team={team} />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}
              >
                {leader ? lastName(leader.name) : '—'}
              </Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                {leader ? `${leader.pts} pts` : '0 pts'}
              </Text>
            </View>
          ))}
        </View>
      </View>
    ) : null;

    // Career huddle (screen 10b).
    if (career) {
      return (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <ScoreBar
            home={home}
            away={away}
            score={score}
            userSide={userSide}
            centerLabel={centerClock}
            width={scoreW}
            style={{ position: 'absolute', top: padT, left: padL }}
          />

          {quarterSummaryCard}

          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              width: panelW,
              paddingTop: padT,
              paddingRight: padR,
              paddingBottom: padB,
              paddingLeft: 16,
              backgroundColor: panelBg,
              borderLeftWidth: 1,
              borderLeftColor: COLORS.ghostBorder,
              gap: 10,
            }}
          >
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }} showsVerticalScrollIndicator={false}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.3, color: COLORS.warn, textTransform: 'uppercase' }}>
                {quarter === 1 ? 'Antes da bola subir' : `Intervalo · ${shortPeriodLabel(quarter)}`}
              </Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 24, lineHeight: 26, color: COLORS.text, textTransform: 'uppercase' }}>
                {quarter === 1 ? 'Sua noite começa' : 'De volta para a quadra'}
              </Text>
              <Text style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 20, color: COLORS.textSoft }}>
                {career.momentsSoFar}
              </Text>
              <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.muted }}>
                O anel amarelo no chão é você.
              </Text>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Toque no tempo certo"
                aria-checked={career.momentTimingEnabled && !screenReader}
                aria-disabled={screenReader}
                onPress={screenReader ? undefined : career.onToggleMomentTiming}
                className="active:opacity-75"
                style={{
                  marginTop: 4,
                  minHeight: 48,
                  borderRadius: 12,
                  paddingVertical: 9,
                  paddingHorizontal: 12,
                  backgroundColor: COLORS.surface2,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  opacity: screenReader ? 0.6 : 1,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>
                    Toque no tempo certo
                  </Text>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.textSoft }}>
                    {screenReader
                      ? 'Desligado com leitor de tela'
                      : career.momentTimingEnabled
                        ? 'Você executa cada lance no tempo certo'
                        : 'Resolve direto pelo seu atributo'}
                  </Text>
                </View>
                <View
                  style={{
                    width: 44,
                    height: 26,
                    borderRadius: 13,
                    backgroundColor: career.momentTimingEnabled && !screenReader ? darken(COLORS.good, 0.25) : COLORS.bg,
                    borderWidth: career.momentTimingEnabled && !screenReader ? 0 : 1,
                    borderColor: COLORS.ghostBorder,
                    justifyContent: 'center',
                    paddingHorizontal: 3,
                    alignItems: career.momentTimingEnabled && !screenReader ? 'flex-end' : 'flex-start',
                  }}
                >
                  <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: COLORS.text }} />
                </View>
              </Pressable>
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={startButtonLabel(quarter, false)}
              onPress={onStartQuarter}
              className="active:opacity-75"
              style={{
                height: 48,
                borderRadius: 12,
                backgroundColor: COLORS.ctaFill,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                {startButtonLabel(quarter, false)}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    // GM huddle (screens 1, 5, 6, 8).
    const accuracyPct = report ? Math.round(analystAccuracy(report.rating) * 100) : 0;
    const analystHeading = report
      ? `Analista · nota ${report.rating}${report.trait ? ` · ${TRAITS[report.trait].label}` : ''}`
      : '';
    const analystBody = report
      ? `Chame ${WATCH_PLAY_META[report.play].label}: ${report.reason}. Acerta ${accuracyPct}% das leituras; se acertar, rende ${formatBonusPt(report.bonus)} ${pointWord(report.bonus)} no quarto.`
      : '';

    const marginLabel = margin > 0
      ? `Vencendo por ${margin}`
      : margin < 0
        ? `Perdendo por ${-margin}`
        : 'Jogo empatado';
    // Timeout is deducted on resume (startQuarter), so display what remains after this one.
    const remainingAfterTimeout = Math.max(0, timeoutsLeft - 1);
    const baseSub = isTimeoutHuddle
      ? (remainingAfterTimeout === 1 ? 'Resta 1' : `Restam ${remainingAfterTimeout}`)
      : quarter === 1
        ? 'Plano do 1º quarto'
        : `${marginLabel} · ${timeoutsLeft} tempo${timeoutsLeft === 1 ? '' : 's'}`;
    const headerSub = decider ? `${decider} · ${baseSub}` : baseSub;
    const showBonusNotice = isTimeoutHuddle && timeoutRun >= TIMEOUT_RUN;

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {showQuarterBox ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(COLORS.bg, 0.3) }]} />
        ) : null}

        <ScoreBar
          home={home}
          away={away}
          score={score}
          userSide={userSide}
          centerLabel={centerClock}
          width={scoreW}
          style={{ position: 'absolute', top: padT, left: padL }}
        />

        {/* Bottom-left contextual card: auto-sub switch on Lineup, quarter box on Q2+ break, analyst card otherwise. */}
        {huddleTab === 'lineup' ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Rotação automática"
            aria-checked={autoSubs}
            onPress={onToggleAutoSubs}
            className="active:opacity-75"
            style={{
              position: 'absolute',
              left: padL,
              bottom: padB,
              width: scoreW,
              minHeight: 48,
              borderRadius: 12,
              paddingVertical: 9,
              paddingHorizontal: 14,
              backgroundColor: glassBg,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}>
                Rotação automática
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.textSoft }}>
                {autoSubs ? 'O técnico tira quem cansa' : 'Ninguém sai sem você mandar'}
              </Text>
            </View>
            <View
              style={{
                width: 44,
                height: 26,
                borderRadius: 13,
                backgroundColor: autoSubs ? darken(COLORS.good, 0.25) : COLORS.surface2,
                borderWidth: autoSubs ? 0 : 1,
                borderColor: COLORS.ghostBorder,
                justifyContent: 'center',
                paddingHorizontal: 3,
                alignItems: autoSubs ? 'flex-end' : 'flex-start',
              }}
            >
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: COLORS.text }} />
            </View>
          </Pressable>
        ) : showQuarterBox ? (
          quarterSummaryCard
        ) : report ? (
          <View
            style={{
              position: 'absolute',
              left: padL,
              bottom: padB,
              width: Math.min(370, leftAvail),
              borderRadius: 12,
              paddingVertical: 10,
              paddingHorizontal: 14,
              backgroundColor: glassBg,
              gap: 3,
            }}
          >
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.1, color: COLORS.warn, textTransform: 'uppercase' }}>
              {analystHeading}
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 18.5, color: COLORS.text }}>
              {analystBody}
            </Text>
          </View>
        ) : null}

        {/* Right huddle drawer */}
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: panelW,
            paddingTop: padT,
            paddingRight: padR,
            paddingBottom: padB,
            paddingLeft: 14,
            backgroundColor: panelBg,
            borderLeftWidth: 1,
            borderLeftColor: COLORS.ghostBorder,
            gap: huddleTab === 'lineup' ? 6 : 8,
          }}
        >
          {/* Drawer header + tabs */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text, textTransform: 'uppercase' }}
              >
                {planTitleLabel(quarter, isTimeoutHuddle)}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{ fontFamily: FONT.body500, fontSize: 13, color: decider ? COLORS.warn : COLORS.textSoft }}
              >
                {headerSub}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', backgroundColor: COLORS.surface2, borderRadius: 12 }}>
              {([['play', 'Jogada'], ['lineup', 'Quinteto']] as [HuddleTab, string][]).map(([id, label]) => {
                const active = huddleTab === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="tab"
                    accessibilityLabel={label}
                    aria-selected={active}
                    onPress={() => onChangeHuddleTab(id)}
                    className="active:opacity-75"
                    style={{
                      height: 44,
                      minWidth: 44,
                      paddingHorizontal: 13,
                      borderRadius: 12,
                      backgroundColor: active ? COLORS.ctaFill : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: 14,
                        letterSpacing: 0.7,
                        color: active ? COLORS.ctaInk : COLORS.textSoft,
                        textTransform: 'uppercase',
                      }}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Drawer body */}
          {huddleTab === 'lineup' ? (
            <View style={{ flexDirection: 'row', gap: 10, flex: 1, minHeight: 0 }}>
              {/* Starters column: 44 px rows + 2 px gaps fit all 5 cleanly in 384 px height */}
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  style={{ fontFamily: FONT.cond700, fontSize: 13, lineHeight: 15, letterSpacing: 1, color: COLORS.textSoft, textTransform: 'uppercase' }}
                >
                  {selectedSlot === null ? 'Toque em quem sai' : 'Sai'}
                </Text>
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 2 }} showsVerticalScrollIndicator={false}>
                  {myFive.players.map((cp, i) => {
                    const e = energy[cp.playerId] ?? 100;
                    const sel = selectedSlot === i;
                    const numColor = sel
                      ? (e < 50 ? darken(COLORS.bad, 0.42) : COLORS.ctaInk)
                      : energyColor(e);
                    return (
                      <Pressable
                        key={cp.playerId}
                        accessibilityRole="button"
                        accessibilityLabel={`${cp.slot} ${cp.name}, energia ${Math.round(e)}`}
                        aria-selected={sel}
                        onPress={() => onSelectSlot(sel ? null : i)}
                        className="active:opacity-75"
                        style={{
                          height: 44,
                          borderRadius: 10,
                          paddingHorizontal: 10,
                          backgroundColor: sel ? COLORS.ctaFill : COLORS.surface2,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 7,
                        }}
                      >
                        <Text style={{ width: 22, fontFamily: FONT.cond700, fontSize: 14, color: sel ? withAlpha(COLORS.ctaInk, 0.72) : COLORS.textSoft }}>
                          {cp.slot}
                        </Text>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.72}
                          style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond700, fontSize: 16, color: sel ? COLORS.ctaInk : COLORS.text }}
                        >
                          {lastName(cp.name)}
                        </Text>
                        <EnergyBar value={e} width={34} track={sel ? withAlpha(COLORS.ctaInk, 0.2) : COLORS.lineStrong} />
                        <Text style={{ width: 26, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 14, color: numColor, fontVariant: ['tabular-nums'] }}>
                          {Math.round(e)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Bench column */}
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 13,
                    lineHeight: 15,
                    letterSpacing: 1,
                    color: selectedSlot === null ? COLORS.textSoft : COLORS.warn,
                    textTransform: 'uppercase',
                  }}
                >
                  {selectedSlot === null
                    ? 'Banco'
                    : `Entra no lugar de ${lastName(myFive.players[selectedSlot].name)}`}
                </Text>
                <ScrollView
                  style={{ flex: 1, opacity: selectedSlot === null ? 0.45 : 1 }}
                  contentContainerStyle={{ gap: 2 }}
                  showsVerticalScrollIndicator={false}
                >
                  {bench.map(({ p, e }) => (
                    <Pressable
                      key={p.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${p.name}, ${formatPositions(p)}, ${p.ovr} de geral, energia ${Math.round(e)}`}
                      aria-disabled={selectedSlot === null}
                      onPress={selectedSlot !== null ? () => onSwapIn(p.id) : undefined}
                      className="active:opacity-75"
                      style={{
                        height: 44,
                        borderRadius: 10,
                        paddingHorizontal: 10,
                        backgroundColor: COLORS.surface2,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      <Text style={{ width: 22, fontFamily: FONT.cond700, fontSize: 14, color: ovrColor(p.ovr), fontVariant: ['tabular-nums'] }}>
                        {p.ovr}
                      </Text>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.72}
                        style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}
                      >
                        {lastName(p.name)}
                      </Text>
                      <EnergyBar value={e} width={34} />
                      <Text style={{ width: 26, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 14, color: energyColor(e), fontVariant: ['tabular-nums'] }}>
                        {Math.round(e)}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </View>
          ) : (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ gap: 6, flexGrow: 1 }}
              showsVerticalScrollIndicator={false}
            >
              {showBonusNotice ? (
                <View
                  style={{
                    borderLeftWidth: 3,
                    borderLeftColor: COLORS.warn,
                    backgroundColor: COLORS.surface2,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.text }}>
                    Corta a arrancada deles (+{timeoutRun} em 3 min): +{TIMEOUT_BONUS} pts no restante do {shortPeriodLabel(quarter)}.
                  </Text>
                </View>
              ) : null}

              {decider ? (
                <>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.1, color: COLORS.textSoft, textTransform: 'uppercase' }}>
                    Jogada
                  </Text>
                  <PlayGrid play={play} advisedPlay={report?.play} onSelectPlay={onSelectPlay} />

                  <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.1, color: COLORS.textSoft, textTransform: 'uppercase', marginTop: 2 }}>
                    Tática do quarto
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {LANDSCAPE_TACTICS.map((t) => {
                      const active = t.id === tactic;
                      return (
                        <Pressable
                          key={t.id ?? 'none'}
                          accessibilityRole="button"
                          accessibilityLabel={t.full}
                          aria-selected={active}
                          onPress={() => onSelectTactic(t.id)}
                          className="active:opacity-75"
                          style={{
                            flex: 1,
                            height: 44,
                            borderRadius: 12,
                            paddingHorizontal: 4,
                            backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                            style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 0.3, color: active ? COLORS.ctaInk : COLORS.text, textTransform: 'uppercase' }}
                          >
                            {t.short}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.textSoft }}>
                    {tactic ? TACTIC_META[tactic].blurb : 'Sem ênfase: o jogo segue o plano. Vale só para este quarto.'}
                  </Text>
                  {showQuarterBox && report ? (
                    <View
                      style={{
                        borderLeftWidth: 3,
                        borderLeftColor: COLORS.warn,
                        backgroundColor: COLORS.surface2,
                        borderRadius: 10,
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                        gap: 2,
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.warn, textTransform: 'uppercase' }}>
                        {analystHeading}
                      </Text>
                      <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.text }}>
                        {analystBody}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : showQuarterBox ? (
                <>
                  <PlayGrid play={play} advisedPlay={report?.play} onSelectPlay={onSelectPlay} />
                  {report ? (
                    <View
                      style={{
                        marginTop: 2,
                        borderLeftWidth: 3,
                        borderLeftColor: COLORS.warn,
                        backgroundColor: COLORS.surface2,
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        gap: 3,
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.warn, textTransform: 'uppercase' }}>
                        {analystHeading}
                      </Text>
                      <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17.5, color: COLORS.text }}>
                        {analystBody}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : (
                PLAY_ORDER.map((id) => {
                  const meta = WATCH_PLAY_META[id];
                  const active = id === play;
                  const advised = report?.play === id;
                  const tagColor = active
                    ? (advised ? darken(COLORS.warn, 0.48) : withAlpha(COLORS.ctaInk, 0.65))
                    : (advised ? COLORS.warn : COLORS.textSoft);
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="button"
                      accessibilityLabel={advised ? `${meta.label}, recomendado pelo analista` : meta.label}
                      aria-selected={active}
                      onPress={() => onSelectPlay(id)}
                      className="active:opacity-75"
                      style={{
                        flex: 1,
                        minHeight: 52,
                        borderRadius: 12,
                        paddingVertical: 6,
                        paddingHorizontal: 12,
                        justifyContent: 'center',
                        gap: 1,
                        backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.82}
                          style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond800, fontSize: 17, color: active ? COLORS.ctaInk : COLORS.text, textTransform: 'uppercase' }}
                        >
                          {meta.label}
                        </Text>
                        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.9, color: tagColor, textTransform: 'uppercase' }}>
                          {advised ? 'Analista' : meta.short}
                        </Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: active ? withAlpha(COLORS.ctaInk, 0.72) : COLORS.textSoft }}
                      >
                        {LANDSCAPE_PLAY_BLURB[id]}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          )}

          {/* Pinned primary CTA */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={startButtonLabel(quarter, isTimeoutHuddle)}
            onPress={onStartQuarter}
            className="active:opacity-75"
            style={{
              height: 48,
              borderRadius: 12,
              backgroundColor: COLORS.ctaFill,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
              {startButtonLabel(quarter, isTimeoutHuddle)}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Screens 9-12: Career Active Moment (Choose + Execute)            */
  /* ---------------------------------------------------------------- */
  const liveScoreW = Math.min(320, Math.max(264, winW - padL - padR - 256));
  const liveCenterClock = `${shortPeriodLabel(quarter)} · ${clockText}`;

  if (phase === 'live' && executingMoment && career) {
    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="box-none" style={{ position: 'absolute', top: padT, left: 0, right: 0, alignItems: 'center' }}>
          <ScoreBar
            home={home}
            away={away}
            score={score}
            userSide={userSide}
            centerLabel={liveCenterClock}
            width={liveScoreW}
          />
        </View>
        <MomentAction
          option={executingMoment.option}
          spec={executingMoment.spec}
          layout="landscape"
          insets={insets}
          topOffset={padT + 44 + 12}
          anchorPoint={career.anchorPoint}
          onComplete={career.onCompleteExecution}
        />
      </View>
    );
  }

  if (phase === 'live' && activeMoment && career) {
    const split = Math.ceil(activeMoment.options.length / 2);
    const leftOpts = activeMoment.options.slice(0, split);
    const rightOpts = activeMoment.options.slice(split);
    const kindLabel = activeMoment.kind === 'defense'
      ? 'na defesa'
      : activeMoment.kind === 'offball'
        ? 'sem a bola'
        : 'com a bola';
    const cardW = Math.min(212, Math.floor((winW - padL - padR - 140) / 2));

    const renderOption = (o: Moment['options'][number]) => {
      const longLabel = o.label.length > 20;
      const chance = career.activeMomentChances?.[o.id] ?? 0.45;
      const diff = difficultyOf(chance);
      const tags = career.activeMomentSkillTags?.[o.id];
      return (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          accessibilityLabel={`${o.label}. ${diff.label}${tags?.length ? `. Habilidade: ${tags.join(', ')}` : ''}. ${o.detail}`}
          onPress={() => career.onDecideMoment(o.id)}
          className="active:opacity-75"
          style={{
            minHeight: 62,
            borderRadius: 14,
            paddingHorizontal: 13,
            paddingVertical: 6,
            backgroundColor: cardBg,
            borderWidth: 1.5,
            borderColor: '#6B6872',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <Text
            numberOfLines={2}
            style={{
              fontFamily: FONT.cond800,
              fontSize: longLabel ? 14.5 : 17,
              lineHeight: longLabel ? 16 : 19,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {o.label}
          </Text>
          <OptionDifficultyRow chance={chance} skillTags={tags} />
        </Pressable>
      );
    };

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="box-none" style={{ position: 'absolute', top: padT, left: 0, right: 0, alignItems: 'center' }}>
          <ScoreBar
            home={home}
            away={away}
            score={score}
            userSide={userSide}
            centerLabel={liveCenterClock}
            width={liveScoreW}
          />
        </View>

        {!screenReader ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Toque no tempo certo"
            aria-checked={career.momentTimingEnabled}
            onPress={career.onToggleMomentTiming}
            className="active:opacity-75"
            style={{
              position: 'absolute',
              top: padT,
              right: padR,
              height: 44,
              minWidth: 44,
              paddingHorizontal: 12,
              borderRadius: 12,
              backgroundColor: glassBg,
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.7, color: career.momentTimingEnabled ? COLORS.good : COLORS.textSoft, textTransform: 'uppercase' }}>
              Toque: {career.momentTimingEnabled ? 'Ligado' : 'Desligado'}
            </Text>
          </Pressable>
        ) : null}

        <View
          style={{
            position: 'absolute',
            left: padL,
            top: padT + 44 + 10,
            maxWidth: Math.min(230, Math.round(winW * 0.34)),
            borderRadius: 12,
            paddingVertical: 10,
            paddingHorizontal: 14,
            backgroundColor: cardBg,
            gap: 2,
          }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1.0, color: COLORS.warn, textTransform: 'uppercase' }}>
            Leia a defesa · {kindLabel}
          </Text>
          <Text style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 19, color: COLORS.text }}>
            {activeMoment.read}
          </Text>
        </View>

        <View style={{ position: 'absolute', left: padL, bottom: padB, width: cardW, gap: 8 }}>
          {leftOpts.map(renderOption)}
        </View>

        <View style={{ position: 'absolute', right: padR, bottom: padB, width: cardW, gap: 8 }}>
          {rightOpts.map(renderOption)}
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Screens 2, 3, 4, 10: Live Ball Rolling                           */
  /* ---------------------------------------------------------------- */
  const currentCam = LANDSCAPE_CAMERAS.find((c) => c.id === cameraView) ?? LANDSCAPE_CAMERAS[0];
  const scoreCenterLeft = (winW - liveScoreW) / 2;
  const topLeftMaxW = Math.max(132, Math.floor(scoreCenterLeft - padL - 10));
  const mostExhausted = liveFive
    .filter((p) => p.energy < exhaustedThreshold)
    .sort((a, b) => a.energy - b.energy)[0];
  const meInFive = career ? liveFive.find((p) => p.id === career.mePlayer?.id) : undefined;
  const meOnCourt = !!meInFive;
  const meEnergy = meInFive?.energy ?? 100;
  const fiveBarMaxW = Math.min(404, Math.max(240, winW - padL - padR - 302));
  // Web has no adjustsFontSizeToFit: drop all five names to 13 px and gap 8
  // whenever the longest surname would otherwise clip at 15 px (e.g. Scheierman at 740).
  const maxSurnameLen = liveFive.reduce((m, pl) => Math.max(m, lastName(pl.name).length), 0);
  const slotWNormal = (fiveBarMaxW - 28 - 4 * 12) / 5;
  const tightFive = maxSurnameLen * 6.5 > slotWNormal;
  const speedActive = speed > 1;
  const hiddenA11y = !controlsVisible;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Center scoreboard: always visible */}
      <View pointerEvents="box-none" style={{ position: 'absolute', top: padT, left: 0, right: 0, alignItems: 'center' }}>
        <ScoreBar
          home={home}
          away={away}
          score={score}
          userSide={userSide}
          centerLabel={liveCenterClock}
          width={liveScoreW}
        />
      </View>

      {/* Top-left play & banner pill: play fades with controls, banner always shows for its duration */}
      {!career ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden={hiddenA11y && !banner}
          importantForAccessibility={hiddenA11y && !banner ? 'no-hide-descendants' : 'auto'}
          style={{
            position: 'absolute',
            top: padT,
            left: padL,
            maxWidth: topLeftMaxW,
            minHeight: 44,
            borderRadius: 12,
            paddingVertical: 4,
            paddingHorizontal: 14,
            backgroundColor: glassBg,
            justifyContent: 'center',
            opacity: banner ? 1 : controlsAnim,
          }}
        >
          {controlsVisible ? (
            <>
              <Text
                numberOfLines={1}
                style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.textSoft, textTransform: 'uppercase' }}
              >
                {WATCH_PLAY_META[play].label}
              </Text>
              {banner ? (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  style={{ fontFamily: FONT.cond700, fontSize: 15, color: banner.color }}
                >
                  {banner.text} · {banner.shortSub ?? banner.sub}
                </Text>
              ) : null}
            </>
          ) : banner ? (
            <>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: banner.color, textTransform: 'uppercase' }}>
                {banner.text}
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text }}>
                {banner.shortSub ?? banner.sub}
              </Text>
            </>
          ) : null}
        </Animated.View>
      ) : banner ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: padT,
            left: padL,
            maxWidth: topLeftMaxW,
            minHeight: 44,
            borderRadius: 12,
            paddingVertical: 4,
            paddingHorizontal: 14,
            backgroundColor: glassBg,
            justifyContent: 'center',
          }}
        >
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: banner.color, textTransform: 'uppercase' }}>
            {banner.text}
          </Text>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text }}>
            {banner.shortSub ?? banner.sub}
          </Text>
        </View>
      ) : null}

      {/* Bottom-left: Career Result Card (when a moment lands) or "Você" card, OR GM 5-player energy bar / exhausted alert */}
      {career ? (
        career.resultCard ? (
          <MomentResultCard
            moment={career.resultCard.moment}
            result={career.resultCard.result}
            onDismiss={career.onDismissResultCard ?? (() => {})}
            style={{ position: 'absolute', left: padL, bottom: padB, maxWidth: Math.min(270, winW - padL - padR - 200) }}
          />
        ) : (
        <View
          accessibilityLabel={`Você, ${career.mePlayer?.name ?? ''}, ${meOnCourt ? `fôlego ${Math.round(meEnergy)}` : 'no banco'}, ${career.meStats.pts} pontos, ${career.meStats.ast} assistências`}
          style={{
            position: 'absolute',
            left: padL,
            bottom: padB,
            height: 52,
            maxWidth: Math.max(230, winW - padL - padR - 266),
            borderRadius: 12,
            paddingHorizontal: 16,
            backgroundColor: glassBg,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.warn, textTransform: 'uppercase' }}>
              Você
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text, textTransform: 'uppercase' }}
            >
              {career.mePlayer ? lastName(career.mePlayer.name) : '—'}
            </Text>
          </View>

          {meOnCourt ? (
            <View style={{ gap: 5 }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.textSoft, textTransform: 'uppercase' }}>
                Fôlego
              </Text>
              <EnergyBar value={meEnergy} width={66} />
            </View>
          ) : (
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 0.6, color: COLORS.textSoft, textTransform: 'uppercase' }}>
              No banco
            </Text>
          )}

          <View>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.textSoft, textTransform: 'uppercase' }}>
              Hoje
            </Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
              {career.meStats.pts} pts · {career.meStats.ast} ast
            </Text>
          </View>
        </View>
        )
      ) : (
        <>
          {liveFive.length === 5 ? (
            <Animated.View
              pointerEvents="none"
              accessibilityElementsHidden={hiddenA11y}
              importantForAccessibility={hiddenA11y ? 'no-hide-descendants' : 'auto'}
              style={{
                position: 'absolute',
                left: padL,
                bottom: padB,
                width: fiveBarMaxW,
                height: 48,
                borderRadius: 12,
                paddingHorizontal: tightFive ? 10 : 14,
                backgroundColor: glassBg,
                flexDirection: 'row',
                alignItems: 'center',
                gap: tightFive ? 8 : 12,
                opacity: controlsAnim,
              }}
            >
              {liveFive.map((pl) => (
                <View
                  key={pl.id}
                  accessibilityLabel={`${pl.name}, energia ${Math.round(pl.energy)}`}
                  style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 5 }}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: tightFive ? 13 : 15,
                      color: pl.energy < exhaustedThreshold ? COLORS.bad : COLORS.text,
                    }}
                  >
                    {lastName(pl.name)}
                  </Text>
                  <EnergyBar value={pl.energy} />
                </View>
              ))}
            </Animated.View>
          ) : null}

          {!controlsVisible && mostExhausted ? (
            <View
              pointerEvents="none"
              accessibilityLabel={`${mostExhausted.name} exausto, energia ${Math.round(mostExhausted.energy)}`}
              style={{
                position: 'absolute',
                left: padL,
                bottom: padB,
                height: 44,
                maxWidth: Math.max(180, winW - padL - padR - 150),
                borderRadius: 12,
                paddingHorizontal: 14,
                backgroundColor: glassBg,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{ flexShrink: 1, fontFamily: FONT.cond700, fontSize: 15, color: COLORS.warn }}
              >
                {lastName(mostExhausted.name)} exausto
              </Text>
              <EnergyBar value={mostExhausted.energy} width={64} />
            </View>
          ) : null}
        </>
      )}

      {/* Immediate timing-grade callout near the action button while the play unfolds */}
      {career?.touchFeedback ? (
        <TouchGradePill
          grade={career.touchFeedback.grade}
          note={career.touchFeedback.note}
          style={{ position: 'absolute', right: padR, bottom: padB + 58 }}
        />
      ) : null}

      {/* Bottom-right actions */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          right: padR,
          bottom: padB,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Animated.View
          pointerEvents={controlsVisible ? 'auto' : 'none'}
          accessibilityElementsHidden={hiddenA11y}
          importantForAccessibility={hiddenA11y ? 'no-hide-descendants' : 'auto'}
          style={{ flexDirection: 'row', gap: 8, opacity: controlsAnim }}
        >
          <Pressable
            {...hudFocusProps}
            accessibilityRole="button"
            accessibilityLabel={speedActive ? 'Velocidade 4x ligada' : 'Acelerar para 4x'}
            aria-pressed={speedActive}
            onPress={() => { onToggleSpeed(); bumpActivity(); }}
            className="active:opacity-75"
            style={{
              height: 48,
              minWidth: 54,
              paddingHorizontal: 8,
              borderRadius: 12,
              backgroundColor: speedActive ? COLORS.warn : glassBg,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontFamily: FONT.cond800,
                fontSize: 16,
                letterSpacing: 0.6,
                color: speedActive ? COLORS.ctaInk : COLORS.text,
                textTransform: 'uppercase',
              }}
            >
              4x
            </Text>
          </Pressable>

          {!career ? (
            <Pressable
              {...hudFocusProps}
              accessibilityRole="button"
              accessibilityLabel="Pular para o fim do jogo"
              onPress={onSkipToEnd}
              className="active:opacity-75"
              style={{
                height: 48,
                minWidth: 44,
                paddingHorizontal: 16,
                borderRadius: 12,
                backgroundColor: glassBg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                Pular
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>

        {career ? (
          <Pressable
            {...hudFocusProps}
            accessibilityRole="button"
            accessibilityLabel={career.hasMoreMoments ? 'Até o próximo lance' : 'Pular para o fim do jogo'}
            onPress={career.hasMoreMoments ? career.onSkipToNextMoment : onSkipToEnd}
            className="active:opacity-75"
            style={{
              height: 48,
              minWidth: 44,
              paddingHorizontal: 16,
              borderRadius: 12,
              backgroundColor: COLORS.ctaFill,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.7, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
              {career.hasMoreMoments ? 'Até o próximo lance' : 'Pular ›'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            {...hudFocusProps}
            accessibilityRole="button"
            accessibilityLabel={timeoutsLeft > 0 ? `Pedir tempo, restam ${timeoutsLeft}` : 'Sem tempos disponíveis'}
            aria-disabled={timeoutsLeft <= 0}
            onPress={timeoutsLeft > 0 ? onCallTimeout : undefined}
            className="active:opacity-75"
            style={{
              height: 48,
              minWidth: 44,
              paddingHorizontal: controlsVisible ? 14 : 16,
              borderRadius: 12,
              backgroundColor: timeoutsLeft > 0 ? COLORS.ctaFill : glassBg,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: 16,
                letterSpacing: 0.8,
                color: timeoutsLeft > 0 ? COLORS.ctaInk : COLORS.dim,
                textTransform: 'uppercase',
              }}
            >
              {timeoutsLeft > 0
                ? (controlsVisible ? `Pedir tempo · ${timeoutsLeft}` : `Tempo · ${timeoutsLeft}`)
                : 'Sem tempos'}
            </Text>
          </Pressable>
        )}
      </View>

      {/* Tap-outside backdrop + camera trigger & dropdown rendered on top when open */}
      {cameraMenuOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar menu de câmera"
          onPress={() => { setCameraMenuOpen(false); bumpActivity(); }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      <Animated.View
        pointerEvents={controlsVisible ? 'auto' : 'none'}
        accessibilityElementsHidden={hiddenA11y}
        importantForAccessibility={hiddenA11y ? 'no-hide-descendants' : 'auto'}
        style={{
          position: 'absolute',
          top: padT,
          right: padR,
          opacity: controlsAnim,
        }}
      >
        <Pressable
          {...hudFocusProps}
          accessibilityRole="button"
          accessibilityLabel={`Câmera ${currentCam.label}`}
          aria-expanded={cameraMenuOpen}
          onPress={() => { setCameraMenuOpen((o) => !o); bumpActivity(); }}
          className="active:opacity-75"
          style={{
            height: 44,
            minWidth: 44,
            paddingHorizontal: 14,
            borderRadius: 12,
            backgroundColor: cameraMenuOpen ? COLORS.ctaFill : glassBg,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 14,
              letterSpacing: 0.7,
              color: cameraMenuOpen ? COLORS.ctaInk : COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            Câmera {currentCam.label} {cameraMenuOpen ? '▴' : '▾'}
          </Text>
        </Pressable>
      </Animated.View>

      {cameraMenuOpen ? (
        <View
          style={{
            position: 'absolute',
            top: padT + 44 + 6,
            right: padR,
            width: 236,
            padding: 5,
            borderRadius: 14,
            backgroundColor: panelBg,
          }}
        >
          {LANDSCAPE_CAMERAS.map((c) => {
            const active = c.id === cameraView;
            return (
              <Pressable
                // `key` before the spread: after it, JSX falls back to createElement,
                // which skips NativeWind, and on Android these five were the only
                // buttons in the game that ignored every tap.
                key={c.id}
                {...hudFocusProps}
                accessibilityRole="button"
                accessibilityLabel={`Câmera ${c.label}. ${c.desc}`}
                aria-selected={active}
                onPress={() => {
                  onSelectCamera(c.id);
                  setCameraMenuOpen(false);
                  bumpActivity();
                }}
                className="active:opacity-75"
                style={{
                  height: 46,
                  paddingHorizontal: 14,
                  borderRadius: 9,
                  backgroundColor: active ? COLORS.ctaFill : 'transparent',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: 17,
                    color: active ? COLORS.ctaInk : COLORS.text,
                    textTransform: 'uppercase',
                  }}
                >
                  {c.label}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    color: active ? withAlpha(COLORS.ctaInk, 0.72) : COLORS.textSoft,
                  }}
                >
                  {c.desc}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
};

export default LandscapeHud;
