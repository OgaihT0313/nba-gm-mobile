// Minha Carreira — Hub da temporada (etapa 3).
// Desenho aprovado: .desenho/carreira-1.jpg (tela inferior esquerda).
//   - 5 abas: Hoje, Evolução, Time, Vida, Legado.
//   - Deitado (832x384 e 740x360): rail lateral + faixa do topo + 3 colunas sem rolar
//     (Jogador 3D + Fôlego | História + Próximo jogo | Objetivos + Plano da semana).
//   - Em pé (384x832) e PC (1366x768): a mesma informação, com todos os atalhos.
//   - Peso: no máximo um canvas 3D montado; desmonta fora da aba Hoje, ao simular
//     e antes de abrir a partida ou a tela cheia de história.
import React, { useEffect, useMemo, useState } from 'react';
import { BackHandler, View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT, RADIUS, withAlpha, ovrColor, visibleTeamColor } from '../../src/theme/tokens';
import { getTeamAccent, getTeamNickname, getTeamTricode, POSITIONS, tricodeOf } from '../../constants';
import type { PlayerAttributes } from '../../types';
import { sortStandings } from '../../services/scheduleService';
import { TeamBadge, ContextBar, SplitCta, Dock } from '../../components/ui/kit';
import BottomSheet from '../../components/ui/BottomSheet';
import { LandscapeTopBar, LandscapeColumns, LandscapeCol } from '../../components/ui/landscape';
import { useLandscape } from '../../components/ui/useLandscape';
import { useDesktop } from '../../components/desktop/useDesktop';
import PlayerPreview from '../../components/court3d/PlayerPreview';
import type { CareerState, WeeklyTraining } from '../../services/career/careerTypes';
import { me, myTeam, nextGame, seasonLabel } from '../../services/career/careerLeague';
import { roleOf, TRAINING_META, canSpend, pointCost, getRotationWeightsFor, staminaInfo } from '../../services/career/careerTrust';
import { styleById } from '../../services/career/careerCreate';
import { lookFromSeed, normalizeCareerLook } from '../../services/career/careerLook';
import { contractEnding, extensionOffer, lockerHome } from '../../services/career/careerLife';
import { canRetire, LAST_AGE } from '../../services/career/careerLegacy';
import { evaluateSeasonGoals, type SeasonGoalProgress } from '../../services/career/careerGoals';
import { nextMatchupLine, staminaOf } from '../../services/career/careerStories';
import { STAFF_ROLES, ROLE_LABEL, trainerDurationMult } from '../../services/staffService';
import { MemberCard } from '../../components/StaffPanel';
import {
  Page, Label, Title, Body, Box, Option, Bar, Tabs, Cta, Ghost, CareerChrome,
  CareerIcon, type CareerIconName,
} from './careerUi';
import { LifeTab, ExtensionCard, OffersCard, extensionOpen, type LifeActions } from './CareerLife';
import { LegacyBoxes } from './CareerLegacy';

type Tab = 'hoje' | 'treino' | 'time' | 'vida' | 'carreira';
const TABS: { id: Tab; label: string; icon: CareerIconName }[] = [
  { id: 'hoje', label: 'Hoje', icon: 'hoje' },
  { id: 'treino', label: 'Evolução', icon: 'evolucao' },
  { id: 'time', label: 'Time', icon: 'time' },
  { id: 'vida', label: 'Vida', icon: 'vida' },
  { id: 'carreira', label: 'Legado', icon: 'legado' },
];

const ATTR_LABEL: Record<keyof PlayerAttributes, string> = {
  shooting: 'Arremesso', finishing: 'Finalização', playmaking: 'Armação', perimeterD: 'Def. perímetro',
  interiorD: 'Def. interior', rebounding: 'Rebote', athleticism: 'Atletismo',
};

const WEEKDAYS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM'] as const;

export interface HubActions extends LifeActions {
  playGame: () => void;
  retire: () => void;
  simGame: () => void;
  simDays: (n: number) => void;
  simToEnd: () => void;
  simPlayoffRound: () => void;
  nextSeason: () => void;
  setTraining: (t: WeeklyTraining) => void;
  spend: (k: keyof PlayerAttributes) => void;
  openStory: () => void;
  openPress: () => void;
  exit: () => void;
}

const trustLabel = (t: number) => (t >= 75 ? 'O técnico confia em você' : t >= 58 ? 'Ganhando a confiança' : t >= 42 ? 'Ainda te avaliando' : t >= 25 ? 'Pouca confiança' : 'Na geladeira');
const trustColor = (t: number) => (t >= 58 ? COLORS.good : t >= 42 ? COLORS.text : t >= 25 ? COLORS.warn : COLORS.bad);
const staminaColor = (s: number) => (s > 72 ? COLORS.good : s >= 42 ? COLORS.text : COLORS.warn);
const fmtDec = (v: number, d = 1) => v.toFixed(d).replace('.', ',');
const moneyM = (v: number) => `$${(v / 1_000_000).toFixed(1).replace('.', ',')}M`;

interface WeekPlanDay {
  dayLabel: string;
  content: string;
  isGame: boolean;
}

const buildWeekPlan = (career: CareerState, aliveInPlayoffs: boolean): WeekPlanDay[] => {
  const team = myTeam(career);
  const lg = career.league;
  const focusWord = career.training === 'rest' ? 'Folga' : career.training === 'film' ? 'Vídeo' : 'Treino';
  const startIdx = lg.gamesPlayed % 7;

  if (!team || lg.status === 'offseason') {
    return Array.from({ length: 5 }, (_, i) => ({
      dayLabel: WEEKDAYS[(startIdx + i) % 7],
      content: 'Verão',
      isGame: false,
    }));
  }

  if (lg.status !== 'active') {
    if (!aliveInPlayoffs) {
      return Array.from({ length: 5 }, (_, i) => ({
        dayLabel: WEEKDAYS[(startIdx + i) % 7],
        content: 'Folga',
        isGame: false,
      }));
    }
    // Vivo nos playoffs: jogos de série alternam com treino/folga para caber sem encostar em 740x360.
    const poSlots = [focusWord, 'Playoffs', 'Folga', 'Playoffs', 'Folga'];
    return poSlots.map((content, i) => ({
      dayLabel: WEEKDAYS[(startIdx + i) % 7],
      content,
      isGame: content === 'Playoffs',
    }));
  }

  const upcoming = lg.schedule
    .filter((g) => !g.played && (g.homeTeamId === team.id || g.awayTeamId === team.id))
    .slice(0, 5);

  const firstDay = lg.gamesPlayed + 1;
  const rawFive = Array.from({ length: 5 }, (_, i) => {
    const d = firstDay + i;
    const g = upcoming.find((x) => x.day === d);
    return { d, g };
  });
  const hasNaturalOffDay = rawFive.some((x) => !x.g);

  if (hasNaturalOffDay) {
    return rawFive.map((x, i) => {
      const oppId = x.g ? (x.g.homeTeamId === team.id ? x.g.awayTeamId : x.g.homeTeamId) : null;
      return {
        dayLabel: WEEKDAYS[(startIdx + i) % 7],
        content: oppId ? tricodeOf(oppId) : focusWord,
        isGame: !!oppId,
      };
    });
  }

  const opp1 = upcoming[0] ? (upcoming[0].homeTeamId === team.id ? upcoming[0].awayTeamId : upcoming[0].homeTeamId) : null;
  const opp2 = upcoming[1] ? (upcoming[1].homeTeamId === team.id ? upcoming[1].awayTeamId : upcoming[1].homeTeamId) : null;
  const slots: { oppId: string | null; restDay?: boolean }[] = [
    { oppId: null },
    { oppId: opp1 },
    { oppId: null, restDay: true },
    { oppId: null },
    { oppId: opp2 },
  ];
  return slots.map((slot, i) => ({
    dayLabel: WEEKDAYS[(startIdx + i) % 7],
    content: slot.oppId ? tricodeOf(slot.oppId) : slot.restDay ? 'Folga' : focusWord,
    isGame: !!slot.oppId,
  }));
};

/* ------------------------------------------------------------------ */
/* CareerHub                                                            */
/* ------------------------------------------------------------------ */

const CareerHub: React.FC<{
  career: CareerState;
  busy: string | null;
  /** True enquanto simula ou prepara abertura da partida: desmonta o canvas 3D. */
  suspend3D?: boolean;
  actions: HubActions;
}> = ({ career, busy, suspend3D = false, actions }) => {
  const [tab, setTab] = useState<Tab>('hoje');
  // Android's back button: to Hoje, then out. While something runs, CareerApp keeps it.
  const { exit } = actions;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (suspend3D) return false;
      if (tab !== 'hoje') setTab('hoje'); else exit();
      return true;
    });
    return () => sub.remove();
  }, [tab, suspend3D, exit]);
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const team = myTeam(career);
  const p = me(career);
  const accent = getTeamAccent(team?.id);
  const activeStripe = visibleTeamColor(accent.primary, accent.secondary);
  const yearNum = career.seasons.length + 1;
  const posLabel = p ? (POSITIONS[p.pos] ?? p.pos) : '';
  const meta = `${team ? getTeamNickname(team) : 'Sem time'} · ${seasonLabel(career)}`;
  const hasTodayAlert = !!career.story || !!career.press || extensionOpen(career) || (career.league.status === 'offseason' && contractEnding(career));

  const body = (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      {tab === 'hoje' ? (
        <Today career={career} busy={busy} suspend3D={suspend3D || !!busy} actions={actions} />
      ) : null}
      {tab === 'treino' ? <Training career={career} actions={actions} /> : null}
      {tab === 'time' ? <TeamTab career={career} /> : null}
      {tab === 'vida' ? <LifeTab career={career} actions={actions} /> : null}
      {tab === 'carreira' ? <CareerTab career={career} actions={actions} /> : null}
    </View>
  );

  // Deitado (celular): menu lateral igual ao desenho + faixa do topo.
  if (landscape) {
    return (
      <CareerChrome.Provider value={{ framed: true }}>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: COLORS.bg }}>
          {/* Rail lateral com os 5 itens */}
          <View
            accessibilityRole="tablist"
            accessibilityLabel="Menu da carreira"
            style={{
              width: 76,
              flexShrink: 0,
              paddingTop: Math.max(4, insets.top),
              paddingBottom: 6,
              backgroundColor: COLORS.navBg,
              borderRightWidth: 1,
              borderRightColor: COLORS.navLine,
            }}
          >
            {TABS.map((item) => {
              const active = tab === item.id;
              const ink = active ? COLORS.text : COLORS.muted;
              const showDot = item.id === 'hoje' && hasTodayAlert;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityLabel={showDot ? `${item.label}, novidade pendente` : item.label}
                  aria-selected={active}
                  onPress={() => setTab(item.id)}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    minHeight: LAYOUT.touch,
                    width: '100%',
                    borderLeftWidth: 3,
                    borderLeftColor: active ? activeStripe : 'transparent',
                    backgroundColor: active ? COLORS.surface2 : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    paddingHorizontal: 3,
                  }}
                >
                  <View>
                    <CareerIcon name={item.icon} size={20} color={ink} strokeWidth={active ? 2.1 : 1.8} />
                    {showDot ? (
                      <View
                        style={{
                          position: 'absolute',
                          top: -2,
                          right: -4,
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: COLORS.warn,
                          borderWidth: 1.5,
                          borderColor: active ? COLORS.surface2 : COLORS.navBg,
                        }}
                      />
                    ) : null}
                  </View>
                  <Text
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: 13,
                      lineHeight: 14,
                      letterSpacing: 0.2,
                      textTransform: 'uppercase',
                      color: ink,
                    }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Conteúdo: faixa do topo + aba ativa */}
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <LandscapeTopBar
              includeTopInset
              left={(
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                  {team ? <TeamBadge teamId={team.id} width={36} height={26} /> : null}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={{
                      fontFamily: FONT.cond800,
                      fontSize: 19,
                      color: COLORS.text,
                      textTransform: 'uppercase',
                      flexShrink: 1,
                    }}
                  >
                    {p?.name ?? ''}
                  </Text>
                  <Text
                    style={{
                      fontFamily: FONT.body500,
                      fontSize: 13,
                      color: COLORS.muted,
                      flexShrink: 0,
                    }}
                  >
                    {posLabel} · {yearNum}º ano
                  </Text>
                </View>
              )}
              right={(
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text }}>{p?.ovr ?? 0}</Text>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>GERAL</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.warn }}>{career.devPoints}</Text>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>PONTOS</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Início e saves"
                    onPress={actions.exit}
                    className="active:opacity-70"
                    style={{
                      minHeight: LAYOUT.touch,
                      paddingHorizontal: 10,
                      justifyContent: 'center',
                      borderRadius: 10,
                      backgroundColor: COLORS.surface2,
                    }}
                  >
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.6, color: COLORS.textSoft, textTransform: 'uppercase' }}>
                      ‹ Início
                    </Text>
                  </Pressable>
                </View>
              )}
            />
            {body}
          </View>
        </View>
      </CareerChrome.Provider>
    );
  }

  // PC: menu lateral atual com os nomes novos e resumo de Geral/Pontos.
  if (desktop) {
    return (
      <CareerChrome.Provider value={{ framed: true }}>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: COLORS.bg }}>
          <View style={{ width: 232, backgroundColor: COLORS.navBg, borderRightWidth: 1, borderRightColor: COLORS.line, paddingTop: 28, paddingBottom: 20, paddingHorizontal: 14, justifyContent: 'space-between' }}>
            <View style={{ gap: 4 }}>
              <View style={{ paddingHorizontal: 10, paddingBottom: 18, gap: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {team ? <TeamBadge teamId={team.id} width={32} height={22} /> : null}
                  <Label>Minha carreira</Label>
                </View>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: COLORS.text, textTransform: 'uppercase' }}>{p?.name}</Text>
                <Body size={13}>{posLabel} · {yearNum}º ano · {seasonLabel(career)}</Body>
                <View style={{ flexDirection: 'row', gap: 14, marginTop: 4 }}>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>
                    {p?.ovr ?? 0} <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>GERAL</Text>
                  </Text>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.warn }}>
                    {career.devPoints} <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>PONTOS</Text>
                  </Text>
                </View>
              </View>
              {TABS.map((t) => {
                const on = t.id === tab;
                const showDot = t.id === 'hoje' && hasTodayAlert;
                return (
                  <Pressable
                    key={t.id}
                    accessibilityRole="tab"
                    accessibilityLabel={showDot ? `${t.label}, novidade pendente` : t.label}
                    aria-selected={on}
                    onPress={() => setTab(t.id)}
                    className="active:opacity-75"
                    style={{
                      minHeight: LAYOUT.touch,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingHorizontal: 10,
                      borderRadius: 10,
                      backgroundColor: on ? COLORS.surface : 'transparent',
                    }}
                  >
                    {on ? <View style={{ position: 'absolute', left: 0, top: 10, bottom: 10, width: 3, borderRadius: 2, backgroundColor: activeStripe }} /> : null}
                    <CareerIcon name={t.icon} size={19} color={on ? COLORS.text : COLORS.muted} />
                    <Text style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 15, letterSpacing: 1.1, color: on ? COLORS.text : COLORS.muted, textTransform: 'uppercase' }}>{t.label}</Text>
                    {showDot ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.warn }} /> : null}
                  </Pressable>
                );
              })}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Início e saves" onPress={actions.exit} className="active:opacity-70" style={{ minHeight: LAYOUT.touch, justifyContent: 'center', paddingHorizontal: 10 }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.textSoft, textTransform: 'uppercase' }}>‹ Início e saves</Text>
            </Pressable>
          </View>
          {body}
        </View>
      </CareerChrome.Provider>
    );
  }

  // Em pé: barra de contexto no topo + abas embaixo.
  return (
    <CareerChrome.Provider value={{ framed: true }}>
      <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
        <View style={{ paddingTop: insets.top, backgroundColor: COLORS.bg }}>
          <ContextBar title="Minha carreira" meta={meta} onBack={actions.exit} backA11y="Início e saves" />
        </View>
        {body}
        <Tabs tabs={TABS} active={tab} onChange={setTab} accent={accent.primary} />
      </View>
    </CareerChrome.Provider>
  );
};

/* ------------------------------------------------------------------ */
/* Hoje                                                                 */
/* ------------------------------------------------------------------ */

const GameRow: React.FC<{ career: CareerState; g: CareerState['games'][number] }> = ({ career, g }) => {
  const opp = career.league.teams.find((t) => t.id === g.opponentId);
  const won = g.teamScore > g.oppScore;
  const l = g.line;
  return (
    <View className="flex-row items-center" style={{ gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.line }}>
      <Text style={{ width: 22, fontFamily: FONT.cond800, fontSize: 15, color: won ? COLORS.good : COLORS.bad }}>{won ? 'V' : 'D'}</Text>
      <Text style={{ width: 84, fontFamily: FONT.cond700, fontSize: 14, color: COLORS.textSoft }}>{g.home ? 'vs' : '@'} {getTeamTricode(opp)} {g.teamScore}-{g.oppScore}</Text>
      <Text style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 14, color: l ? COLORS.text : COLORS.dim, textAlign: 'right' }}>
        {l ? `${l.pts} pts · ${l.reb} reb · ${l.ast} ast · ${l.min} min` : 'Não jogou'}
        {g.played?.moments ? <Text style={{ color: COLORS.warn }}>{`  ${g.played.good}/${g.played.moments}`}</Text> : null}
      </Text>
    </View>
  );
};

const GoalRow: React.FC<{ item: SeasonGoalProgress; compact?: boolean }> = ({ item, compact }) => {
  const isDone = item.status === 'done';
  const isOnTrack = item.status === 'on_track';
  const barColor = isDone || isOnTrack ? COLORS.good : COLORS.text;
  const statusNote = isDone ? 'Cumprido' : isOnTrack ? 'No ritmo' : 'Em disputa';
  return (
    <View
      accessible
      accessibilityLabel={`${item.goal.label}: ${item.currentText}. ${statusNote}`}
      style={{ gap: compact ? 3 : 5 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <Text
          style={{
            flex: 1,
            fontFamily: FONT.body600,
            fontSize: 13,
            lineHeight: 16,
            color: isDone ? COLORS.good : COLORS.text,
          }}
        >
          {isDone ? '✓ ' : ''}{item.goal.label}
        </Text>
        <Text
          style={{
            fontFamily: FONT.cond800,
            fontSize: 14,
            color: isDone ? COLORS.good : COLORS.textSoft,
            flexShrink: 0,
          }}
        >
          {item.currentText}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ flex: 1, height: compact ? 4 : 5, borderRadius: 3, backgroundColor: COLORS.sunken, overflow: 'hidden' }}>
          <View
            style={{
              width: `${Math.round(item.frac * 100)}%`,
              height: '100%',
              backgroundColor: barColor,
            }}
          />
        </View>
        {isOnTrack ? (
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, lineHeight: 14, color: COLORS.good, flexShrink: 0 }}>
            No ritmo
          </Text>
        ) : null}
      </View>
    </View>
  );
};

const PlayerCard3D: React.FC<{
  career: CareerState;
  suspend3D: boolean;
  height?: number;
}> = ({ career, suspend3D, height }) => {
  const p = me(career)!;
  const team = myTeam(career);
  const accent = getTeamAccent(team?.id);
  const stamina = staminaOf(career);
  const stInfo = staminaInfo(stamina);
  const barTone = stamina >= 42 ? COLORS.good : COLORS.warn;
  const look = useMemo(
    () => (p.look ? normalizeCareerLook(p.look) : lookFromSeed(p.id)),
    [p.look, p.id],
  );

  return (
    <View
      style={{
        flex: height === undefined ? 1 : undefined,
        height,
        borderRadius: RADIUS.card,
        overflow: 'hidden',
        backgroundColor: '#1c2428',
        borderWidth: 1,
        borderColor: COLORS.lineStrong,
      }}
    >
      {suspend3D ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: withAlpha(accent.primary, 0.22), gap: 4 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 42, color: COLORS.text }}>#{p.number}</Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft, textTransform: 'uppercase' }}>
            {p.name}
          </Text>
        </View>
      ) : (
        <PlayerPreview
          name={p.name}
          number={p.number}
          heightCm={p.heightCm ?? career.creation.heightCm}
          weightKg={p.weightKg ?? career.creation.weightKg}
          skinTone={p.skinTone ?? career.creation.skinTone}
          look={look}
          focus="card"
          kit={accent}
        />
      )}
      {/* Barra de fôlego compacta na base do cartão (não cobre o número da camisa) */}
      <View
        accessible
        accessibilityLabel={stInfo.effectText}
        style={{
          position: 'absolute',
          left: 6,
          right: 6,
          bottom: 6,
          borderRadius: 10,
          backgroundColor: 'rgba(11,11,13,0.84)',
          paddingHorizontal: 9,
          paddingVertical: 5,
          gap: 3,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.4, color: '#C9C6C0', textTransform: 'uppercase' }}>
            Fôlego
          </Text>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 13, color: '#F3F1EC' }}>
            {stamina}% · {stInfo.word}
          </Text>
        </View>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
          <View style={{ width: `${stamina}%`, height: '100%', backgroundColor: barTone }} />
        </View>
      </View>
    </View>
  );
};

const Today: React.FC<{
  career: CareerState;
  busy: string | null;
  suspend3D: boolean;
  actions: HubActions;
}> = ({ career, busy, suspend3D, actions }) => {
  const landscape = useLandscape();
  const desktop = useDesktop();
  const { width: viewportW } = useWindowDimensions();
  const narrowLand = landscape && viewportW < 780;
  const [trainingOpen, setTrainingOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [contractSheet, setContractSheet] = useState<'extension' | 'offers' | null>(null);

  const p = me(career)!;
  const team = myTeam(career);
  const lg = career.league;
  const ng = nextGame(career);
  const opp = ng ? lg.teams.find((t) => t.id === ng.opponentId) : undefined;
  const role = roleOf(career);
  const injured = role.label === 'Lesionado';
  const matchup = useMemo(() => nextMatchupLine(career), [career]);
  const goals = useMemo(() => evaluateSeasonGoals(career), [career]);
  const inPlayoffs = lg.status !== 'active' && lg.status !== 'offseason';
  const alive = (() => {
    const pf = lg.playoff;
    if (!pf || !team) return false;
    const conf = team.conference === 'East' ? pf.east : pf.west;
    const series = [...Object.values(conf.bracket ?? {}).flat(), pf.finals].filter(Boolean) as { m: ({ id: string } | null)[]; w?: { id: string } | null }[];
    const inSeries = series.filter((s) => s.m.some((t) => t?.id === team.id));
    if (!inSeries.length) {
      const bracketOpen = conf.bracket.round1.some((s) => s.m.some(Boolean));
      return !bracketOpen && (conf.initialSeeds ?? []).slice(0, 10).some((t) => t.id === team.id);
    }
    return !inSeries.some((s) => s.w && s.w.id !== team.id);
  })();
  const weekPlan = useMemo(() => buildWeekPlan(career, alive), [career, alive]);
  const recent = [...career.games].slice(-6).reverse();
  const st = p.seasonStats;
  const champion = lg.status === 'offseason'
    ? lg.teams.find((t) => t.id === lg.awardHistory[lg.awardHistory.length - 1]?.championId)
    : undefined;
  const standing = team && lg.gamesPlayed > 0
    ? sortStandings(lg.teams.filter((t) => t.conference === team.conference), lg.schedule).findIndex((t) => t.id === team.id) + 1
    : 0;
  const ext = extensionOpen(career) ? extensionOffer(career) : null;
  const needsContract = lg.status === 'offseason' && contractEnding(career);

  // Cartão de destaque (topo da coluna central): história > coletiva > extensão > ofertas > última linha do feed.
  const highlightCard = (() => {
    if (career.story) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Sua história pendente: ${career.story.title}. Toque para decidir`}
          onPress={actions.openStory}
          className="active:opacity-80"
          style={{
            minHeight: 62,
            borderRadius: RADIUS.card,
            backgroundColor: withAlpha(COLORS.warn, 0.12),
            borderWidth: 1.5,
            borderColor: COLORS.warn,
            paddingHorizontal: 12,
            paddingVertical: 9,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.warn, textTransform: 'uppercase' }}>
              Sua história · decida hoje
            </Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 17, lineHeight: 20, color: COLORS.text }}>
              {career.story.title}
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.warn }}>›</Text>
        </Pressable>
      );
    }
    if (career.press) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Coletiva de imprensa: ${career.press.question}. Toque para responder`}
          onPress={actions.openPress}
          className="active:opacity-80"
          style={{
            minHeight: 62,
            borderRadius: RADIUS.card,
            backgroundColor: withAlpha(COLORS.warn, 0.10),
            borderWidth: 1.5,
            borderColor: COLORS.warn,
            paddingHorizontal: 12,
            paddingVertical: 9,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.warn, textTransform: 'uppercase' }}>
              Coletiva · responda hoje
            </Text>
            <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 18, color: COLORS.text }}>
              {career.press.question}
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.warn }}>›</Text>
        </Pressable>
      );
    }
    if (ext) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Proposta de extensão: ${ext.years} anos por ${moneyM(ext.salary)} ao ano`}
          onPress={() => setContractSheet('extension')}
          className="active:opacity-80"
          style={{
            minHeight: 62,
            borderRadius: RADIUS.card,
            backgroundColor: withAlpha(COLORS.gold, 0.12),
            borderWidth: 1.5,
            borderColor: COLORS.gold,
            paddingHorizontal: 12,
            paddingVertical: 9,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
              Proposta de extensão
            </Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text }}>
              {ext.years} anos · {moneyM(ext.salary)}/ano
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.gold }}>›</Text>
        </Pressable>
      );
    }
    if (needsContract) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fim de contrato. Toque para ver ofertas"
          onPress={() => { if (!career.offers) actions.loadOffers(); setContractSheet('offers'); }}
          className="active:opacity-80"
          style={{
            minHeight: 62,
            borderRadius: RADIUS.card,
            backgroundColor: withAlpha(COLORS.gold, 0.12),
            borderWidth: 1.5,
            borderColor: COLORS.gold,
            paddingHorizontal: 12,
            paddingVertical: 9,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
              Fim de contrato · agência livre
            </Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text }}>
              {career.offers ? `${career.offers.length} ofertas na mesa` : 'Ver ofertas de contrato'}
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.gold }}>›</Text>
        </Pressable>
      );
    }
    const latest = career.feed[0]?.text ?? 'Temporada em andamento. Escolha seu foco e entre em quadra.';
    const latestClean = latest.replace(/\.+$/, '');
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Última notícia, ${latestClean}. Toque para abrir o resumo`}
        onPress={() => setMoreOpen(true)}
        className="active:opacity-80"
        style={{
          minHeight: 60,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          paddingHorizontal: 12,
          paddingVertical: 9,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
            Última notícia
          </Text>
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.textSoft }}>
            {latest}
          </Text>
        </View>
        <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.muted }}>›</Text>
      </Pressable>
    );
  })();

  // Cartão de Plano da semana (tocar abre a escolha do treino).
  // Usa Barlow Condensed e pouco espaçamento para "Treino" caber inteiro em 740x360.
  const weekPlanCard = (compact: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Plano da semana, foco em ${TRAINING_META[career.training].label}. Toque para mudar o treino`}
      onPress={() => setTrainingOpen(true)}
      className="active:opacity-80"
      style={{
        flex: compact ? 0.88 : undefined,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        paddingHorizontal: compact ? 8 : 12,
        paddingVertical: compact ? 9 : 12,
        gap: compact ? 6 : 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.8, color: COLORS.muted, textTransform: 'uppercase' }}>
          Plano da semana
        </Text>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft }}>
          {TRAINING_META[career.training].label} ›
        </Text>
      </View>
      <View style={{ flex: compact ? 1 : undefined, justifyContent: 'center' }}>
        {inPlayoffs && !alive ? (
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.textSoft }}>
            Temporada encerrada para o seu time.
          </Text>
        ) : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: compact ? 4 : 6 }}>
            {weekPlan.map((d, i) => (
              <View key={`${d.dayLabel}_${i}`} style={{ alignItems: 'center', gap: 2 }}>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
                  {d.dayLabel}
                </Text>
                <Text
                  style={{
                    fontFamily: d.isGame ? FONT.cond800 : FONT.cond700,
                    fontSize: 13,
                    color: d.isGame ? COLORS.warn : COLORS.text,
                    textAlign: 'center',
                  }}
                >
                  {d.content}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </Pressable>
  );

  // Sheets compartilhados entre deitado, em pé e PC.
  const sheets = (
    <>
      <BottomSheet visible={trainingOpen} onClose={() => setTrainingOpen(false)} title="Foco da semana">
        <Body size={13}>Define o que você trabalha nos dias sem jogo e no verão.</Body>
        {(Object.keys(TRAINING_META) as WeeklyTraining[]).map((t) => (
          <Option
            key={t}
            label={TRAINING_META[t].label}
            sub={TRAINING_META[t].blurb}
            active={career.training === t}
            onPress={() => { actions.setTraining(t); setTrainingOpen(false); }}
          />
        ))}
      </BottomSheet>

      <BottomSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="Resumo e avançar">
        {lg.status === 'active' && !busy ? (
          <Box>
            <Label>Avançar calendário</Label>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Ghost
                label="+7 dias"
                onPress={() => { setMoreOpen(false); actions.simDays(7); }}
                style={{ flex: 1 }}
              />
              <Ghost
                label="Até o fim"
                onPress={() => { setMoreOpen(false); actions.simToEnd(); }}
                style={{ flex: 1 }}
              />
            </View>
          </Box>
        ) : null}

        {canRetire(career) ? (
          <Box>
            <Label>Aposentadoria</Label>
            <Ghost label="Encerrar carreira" onPress={() => { setMoreOpen(false); actions.retire(); }} />
          </Box>
        ) : null}

        <Box>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Label>Confiança do técnico</Label>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: trustColor(career.trust) }}>
              {Math.round(career.trust)} · {trustLabel(career.trust)}
            </Text>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: COLORS.sunken, overflow: 'hidden' }}>
            <View style={{ width: `${career.trust}%`, height: '100%', backgroundColor: trustColor(career.trust) }} />
          </View>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            {[['Jogos', st?.gp ?? 0, 0], ['Min', st?.mpg ?? 0, 1], ['Pts', st?.ppg ?? 0, 1], ['Reb', st?.rpg ?? 0, 1], ['Ast', st?.apg ?? 0, 1]].map(([l, v, d], i) => (
              <View key={l as string} style={{ flex: 1, borderLeftWidth: i ? 1 : 0, borderLeftColor: COLORS.line, paddingHorizontal: 5 }}>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 19, color: COLORS.text }}>{fmtDec(v as number, d as number)}</Text>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>{l}</Text>
              </View>
            ))}
          </View>
        </Box>

        {career.promises?.length ? (
          <Box highlight={COLORS.gold}>
            <Label color={COLORS.gold}>Promessas ativas</Label>
            {career.promises.map((pr) => (
              <Body key={pr.id} size={13.5} color={COLORS.text}>
                {pr.label}{pr.gamesNeeded > 1 ? ` (${pr.gamesDone}/${pr.gamesNeeded})` : ''}
              </Body>
            ))}
          </Box>
        ) : null}

        {recent.length ? (
          <Box>
            <Label>Últimos jogos</Label>
            {recent.map((g) => <GameRow key={g.day} career={career} g={g} />)}
          </Box>
        ) : null}

        {career.feed.length ? (
          <Box>
            <Label>Sua história</Label>
            {career.feed.slice(0, 8).map((f, i) => (
              <Body key={i} size={13.5} color={i === 0 ? COLORS.text : COLORS.muted}>{f.text}</Body>
            ))}
          </Box>
        ) : null}
      </BottomSheet>

      <BottomSheet
        visible={contractSheet !== null}
        onClose={() => setContractSheet(null)}
        title={contractSheet === 'extension' ? 'Proposta de extensão' : 'Agência livre'}
      >
        {contractSheet === 'extension' ? (
          <ExtensionCard
            career={career}
            actions={{
              ...actions,
              acceptExtension: () => { actions.acceptExtension(); setContractSheet(null); },
              declineExtension: () => { actions.declineExtension(); setContractSheet(null); },
            }}
          />
        ) : null}
        {contractSheet === 'offers' ? (
          <OffersCard
            career={career}
            actions={{
              ...actions,
              signOffer: (o) => { actions.signOffer(o); setContractSheet(null); },
            }}
          />
        ) : null}
      </BottomSheet>
    </>
  );

  /* --- DEITADO (3 colunas sem rolar em 832x384 e 740x360) --- */
  if (landscape) {
    return (
      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <LandscapeColumns gap={10} style={{ paddingTop: 8, paddingBottom: 10, paddingLeft: 10, paddingRight: 12 }}>
          {/* Coluna 1: Jogador em 3D + Fôlego */}
          <LandscapeCol flex={0.9}>
            <PlayerCard3D career={career} suspend3D={suspend3D} />
          </LandscapeCol>

          {/* Coluna 2: Cartão da História + Próximo jogo (ou Playoffs/Verão) */}
          <LandscapeCol flex={1.42} gap={8}>
            {highlightCard}
            <View
              style={{
                flex: 1,
                borderRadius: RADIUS.card,
                backgroundColor: COLORS.surface,
                padding: 12,
                justifyContent: 'space-between',
              }}
            >
              {lg.status === 'active' && ng && opp && team ? (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.9, color: COLORS.muted, textTransform: 'uppercase' }}>
                      {ng.day === lg.gamesPlayed + 1 ? 'Amanhã' : `Dia ${ng.day}`} · {ng.home ? 'Em casa' : 'Fora de casa'}
                    </Text>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 0.8, color: injured ? COLORS.bad : COLORS.good, textTransform: 'uppercase' }}>
                      {role.label}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: narrowLand ? 5 : 8 }}>
                    <TeamBadge teamId={team.id} width={narrowLand ? 32 : 36} height={narrowLand ? 22 : 24} />
                    <Text
                      style={{
                        flex: 1,
                        textAlign: 'center',
                        fontFamily: FONT.cond800,
                        fontSize: narrowLand ? 15 : 18,
                        lineHeight: narrowLand ? 17 : 20,
                        color: COLORS.text,
                        textTransform: 'uppercase',
                      }}
                    >
                      {getTeamNickname(team)} X {getTeamNickname(opp)}
                    </Text>
                    <TeamBadge teamId={opp.id} width={narrowLand ? 32 : 36} height={narrowLand ? 22 : 24} />
                  </View>

                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.textSoft }}>
                    {matchup ?? `${team.wins ?? 0}-${team.losses ?? 0} contra ${opp.wins ?? 0}-${opp.losses ?? 0}.`}
                  </Text>

                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    {busy ? (
                      <View style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 15, color: COLORS.muted, textTransform: 'uppercase' }}>{busy}</Text>
                      </View>
                    ) : injured ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Simular jogo enquanto está lesionado"
                        onPress={actions.simGame}
                        className="active:opacity-75"
                        style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.ctaFill, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                          Simular
                        </Text>
                      </Pressable>
                    ) : (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Simular o próximo jogo"
                          onPress={actions.simGame}
                          className="active:opacity-75"
                          style={{
                            flex: 1,
                            height: LAYOUT.touch,
                            borderRadius: 12,
                            backgroundColor: COLORS.surface2,
                            borderWidth: 1,
                            borderColor: COLORS.ghostBorder,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Text style={{ fontFamily: FONT.cond800, fontSize: 15, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                            Simular
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Jogar o próximo jogo"
                          onPress={actions.playGame}
                          className="active:opacity-75"
                          style={{
                            flex: 1.25,
                            height: LAYOUT.touch,
                            borderRadius: 12,
                            backgroundColor: COLORS.ctaFill,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 0.8, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                            Jogar
                          </Text>
                        </Pressable>
                      </>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Mais opções: avançar dias, últimos jogos, confiança e feed"
                      onPress={() => setMoreOpen(true)}
                      className="active:opacity-75"
                      style={{
                        width: LAYOUT.touch,
                        height: LAYOUT.touch,
                        borderRadius: 12,
                        backgroundColor: COLORS.surface2,
                        borderWidth: 1,
                        borderColor: COLORS.lineStrong,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>+</Text>
                    </Pressable>
                  </View>
                </>
              ) : inPlayoffs ? (
                <>
                  <View style={{ gap: 4 }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
                      Playoffs
                    </Text>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text, textTransform: 'uppercase' }}>
                      {alive ? `${team ? getTeamNickname(team) : 'Seu time'} segue vivo` : 'Seu time está fora'}
                    </Text>
                    <Body size={13}>
                      {alive ? 'Cada rodada é uma série melhor de sete.' : 'Simule as rodadas até o campeão.'}
                    </Body>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Simular rodada dos playoffs"
                      onPress={busy ? undefined : actions.simPlayoffRound}
                      className="active:opacity-75"
                      style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.ctaFill, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                        {busy ?? 'Simular rodada'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Ver resumo e últimos jogos"
                      onPress={() => setMoreOpen(true)}
                      className="active:opacity-75"
                      style={{ width: LAYOUT.touch, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>+</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <View style={{ gap: 4 }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
                      Temporada encerrada
                    </Text>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text, textTransform: 'uppercase' }}>
                      {champion ? `${getTeamNickname(champion)} campeão` : 'Verão na liga'}
                    </Text>
                    <Body size={13}>
                      {champion?.id === team?.id
                        ? 'Título garantido. Hora de decidir o próximo passo.'
                        : needsContract
                          ? 'Seu contrato acabou. Escolha seu próximo time.'
                          : 'Evolução, draft e agência livre antes da próxima temporada.'}
                    </Body>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {p.age >= LAST_AGE ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Aposentar"
                        onPress={actions.retire}
                        className="active:opacity-75"
                        style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.ctaFill, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.ctaInk, textTransform: 'uppercase' }}>Aposentar</Text>
                      </Pressable>
                    ) : needsContract ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Ver ofertas de contrato"
                        onPress={() => { if (!career.offers) actions.loadOffers(); setContractSheet('offers'); }}
                        className="active:opacity-75"
                        style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.ctaFill, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.ctaInk, textTransform: 'uppercase' }}>Ver ofertas</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Avançar para a próxima temporada"
                        onPress={busy ? undefined : actions.nextSeason}
                        className="active:opacity-75"
                        style={{ flex: 1, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.ctaFill, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                          {busy ?? 'Próxima temporada'}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Ver resumo, aposentadoria e histórico"
                      onPress={() => setMoreOpen(true)}
                      className="active:opacity-75"
                      style={{ width: LAYOUT.touch, height: LAYOUT.touch, borderRadius: 12, backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>+</Text>
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          </LandscapeCol>

          {/* Coluna 3: Objetivos da temporada + Plano da semana */}
          <LandscapeCol flex={1.08} gap={8}>
            <View
              style={{
                flex: 1.48,
                borderRadius: RADIUS.card,
                backgroundColor: COLORS.surface,
                paddingHorizontal: 11,
                paddingVertical: 9,
                gap: 6,
              }}
            >
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.9, color: COLORS.muted, textTransform: 'uppercase' }}>
                Objetivos da temporada
              </Text>
              <View style={{ flex: 1, justifyContent: 'space-evenly' }}>
                {goals.map((item) => <GoalRow key={item.goal.id} item={item} compact />)}
              </View>
            </View>
            {weekPlanCard(true)}
          </LandscapeCol>
        </LandscapeColumns>
        {sheets}
      </View>
    );
  }

  /* --- EM PÉ (384x832) E PC (1366x768) --- */
  let dock: React.ReactNode;
  if (busy) dock = <Cta label={busy} onPress={() => {}} disabled />;
  else if (lg.status === 'active') {
    const skip = [
      ...(injured ? [] : [{ label: 'Simular o jogo', sub: 'sem jogar', onPress: actions.simGame }]),
      { label: '+7 dias', onPress: () => actions.simDays(7) },
      { label: 'Até o fim', sub: 'temporada regular', onPress: actions.simToEnd },
    ];
    dock = injured
      ? <SplitCta label="Simular jogo" sub="Lesionado" onPress={actions.simGame} options={skip} menuLabel="Pular dias" />
      : <SplitCta label="Jogar" sub={ng ? `Dia ${ng.day}` : undefined} onPress={actions.playGame} options={skip} menuLabel="Simular em vez de jogar" />;
  } else if (inPlayoffs) {
    dock = <Cta label="Simular rodada" sub="Playoffs" onPress={actions.simPlayoffRound} />;
  } else if (p.age >= LAST_AGE) {
    dock = <Cta label="Aposentar" sub="O corpo pede" onPress={actions.retire} />;
  } else if (needsContract && !career.offers) {
    dock = <Cta label="Ver ofertas" sub="Fim de contrato" onPress={actions.loadOffers} />;
  } else if (needsContract) {
    dock = <Cta label="Escolha um time" sub="Ofertas acima" onPress={() => {}} disabled />;
  } else {
    dock = <Cta label="Próxima temporada" sub="Verão" onPress={actions.nextSeason} />;
  }

  const nextGameCard = lg.status === 'active' && ng && opp && team ? (
    <Box>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Label>{ng.day === lg.gamesPlayed + 1 ? 'Amanhã' : `Dia ${ng.day}`} · {ng.home ? 'Em casa' : 'Fora'}</Label>
        <Label color={injured ? COLORS.bad : COLORS.good}>{role.label}</Label>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TeamBadge teamId={team.id} width={40} height={28} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text, textTransform: 'uppercase' }}>
            {getTeamNickname(team)} X {getTeamNickname(opp)}
          </Text>
          <Body size={13}>
            {team.wins ?? 0}-{team.losses ?? 0}{standing ? ` (${standing}º)` : ''} · rival {opp.wins ?? 0}-{opp.losses ?? 0}
          </Body>
        </View>
        <TeamBadge teamId={opp.id} width={40} height={28} />
      </View>
      {matchup ? <Body size={13.5} color={COLORS.textSoft}>{matchup}</Body> : null}
    </Box>
  ) : inPlayoffs ? (
    <Box>
      <Label color={COLORS.gold}>Playoffs</Label>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text, textTransform: 'uppercase' }}>
        {alive ? `${team ? getTeamNickname(team) : 'Seu time'} segue vivo` : 'Seu time está fora'}
      </Text>
      <Body size={13.5}>{alive ? 'Cada rodada é uma série melhor de sete.' : 'A temporada acabou para vocês. Simule até o campeão.'}</Body>
    </Box>
  ) : champion ? (
    <Box highlight={COLORS.gold}>
      <Label color={COLORS.gold}>Temporada encerrada</Label>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text, textTransform: 'uppercase' }}>{getTeamNickname(champion)} campeão</Text>
      <Body size={13.5}>{champion.id === team?.id ? 'E você tem um anel.' : 'O verão chega: evolução, draft e agência livre.'}</Body>
    </Box>
  ) : null;

  const goalsCard = (
    <Box>
      <Label>Objetivos da temporada</Label>
      <View style={{ gap: 10, marginTop: 2 }}>
        {goals.map((item) => <GoalRow key={item.goal.id} item={item} />)}
      </View>
    </Box>
  );

  const statusCard = (
    <Box>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Label>Confiança do técnico</Label>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: trustColor(career.trust) }}>{trustLabel(career.trust)}</Text>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: COLORS.sunken, overflow: 'hidden' }}>
        <View style={{ width: `${career.trust}%`, height: '100%', backgroundColor: trustColor(career.trust) }} />
      </View>
      <View style={{ flexDirection: 'row', marginTop: 4 }}>
        {[['Jogos', st?.gp ?? 0, 0], ['Min', st?.mpg ?? 0, 1], ['Pts', st?.ppg ?? 0, 1], ['Reb', st?.rpg ?? 0, 1], ['Ast', st?.apg ?? 0, 1]].map(([l, v, d], i) => (
          <View key={l as string} style={{ flex: 1, borderLeftWidth: i ? 1 : 0, borderLeftColor: COLORS.line, paddingHorizontal: 6 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 21, color: COLORS.text }}>{fmtDec(v as number, d as number)}</Text>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>{l}</Text>
          </View>
        ))}
      </View>
    </Box>
  );

  // PC (1366x768): painel largo (~1120 px) em 3 colunas no topo + últimos jogos e feed embaixo.
  if (desktop) {
    return (
      <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            width: '100%',
            maxWidth: 1120,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingVertical: 18,
            gap: 14,
          }}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'stretch' }}>
            {/* Esquerda: jogador em 3D maior */}
            <View style={{ width: 280 }}>
              <PlayerCard3D career={career} suspend3D={suspend3D} height={396} />
            </View>

            {/* Centro: história, próximo jogo e plano da semana */}
            <View style={{ flex: 1.25, minWidth: 0, gap: 12, justifyContent: 'space-between' }}>
              {highlightCard}
              {nextGameCard}
              {weekPlanCard(false)}
            </View>

            {/* Direita: objetivos, confiança/médias e promessas */}
            <View style={{ flex: 1, minWidth: 0, gap: 12 }}>
              <Box style={{ flex: 1, justifyContent: 'space-between' }}>
                <Label>Objetivos da temporada</Label>
                <View style={{ flex: 1, justifyContent: 'space-evenly', gap: 8 }}>
                  {goals.map((item) => <GoalRow key={item.goal.id} item={item} />)}
                </View>
              </Box>
              {statusCard}
            </View>
          </View>

          {ext ? <ExtensionCard career={career} actions={actions} /> : null}
          {needsContract ? <OffersCard career={career} actions={actions} /> : null}

          {career.promises?.length ? (
            <Box highlight={COLORS.gold}>
              <Label color={COLORS.gold}>Promessas em andamento</Label>
              {career.promises.map((pr) => (
                <Body key={pr.id} size={13.5} color={COLORS.text}>
                  {pr.label}{pr.gamesNeeded > 1 ? ` (${pr.gamesDone}/${pr.gamesNeeded})` : ''}
                </Body>
              ))}
            </Box>
          ) : null}

          {(recent.length > 0 || career.feed.length > 0) ? (
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'flex-start' }}>
              <View style={{ flex: 1.25, minWidth: 0 }}>
                <Box>
                  <Label>Últimos jogos</Label>
                  {recent.length ? recent.map((g) => <GameRow key={g.day} career={career} g={g} />) : <Body size={13.5}>Nenhum jogo disputado ainda.</Body>}
                </Box>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Box>
                  <Label>Sua história</Label>
                  {career.feed.length ? career.feed.slice(0, 6).map((f, i) => (
                    <Body key={i} size={13.5} color={i === 0 ? COLORS.text : COLORS.muted}>{f.text}</Body>
                  )) : <Body size={13.5}>A temporada está começando.</Body>}
                </Box>
              </View>
            </View>
          ) : null}
        </ScrollView>
        <Dock>
          <View style={{ width: '100%', maxWidth: 1072, alignSelf: 'center' }}>{dock}</View>
        </Dock>
        {sheets}
      </View>
    );
  }

  // Em pé (384x832)
  return (
    <Page dock={dock}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {team ? <TeamBadge teamId={team.id} width={34} height={22} /> : null}
          <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text, textTransform: 'uppercase' }}>
            {p.name}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text }}>
            {p.ovr} <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>GER</Text>
          </Text>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.warn }}>
            {career.devPoints} <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>PTS</Text>
          </Text>
        </View>
      </View>
      <PlayerCard3D career={career} suspend3D={suspend3D} height={238} />
      {highlightCard}
      {nextGameCard}
      {goalsCard}
      {weekPlanCard(false)}
      {statusCard}

      {ext ? <ExtensionCard career={career} actions={actions} /> : null}
      {needsContract ? <OffersCard career={career} actions={actions} /> : null}

      {career.promises?.length ? (
        <Box highlight={COLORS.gold}>
          <Label color={COLORS.gold}>Promessas em andamento</Label>
          {career.promises.map((pr) => (
            <Body key={pr.id} size={13.5} color={COLORS.text}>
              {pr.label}{pr.gamesNeeded > 1 ? ` (${pr.gamesDone}/${pr.gamesNeeded})` : ''}
            </Body>
          ))}
        </Box>
      ) : null}

      {recent.length ? (
        <Box>
          <Label>Últimos jogos</Label>
          {recent.map((g) => <GameRow key={g.day} career={career} g={g} />)}
        </Box>
      ) : null}

      {career.feed.length ? (
        <Box>
          <Label>Sua história</Label>
          {career.feed.slice(0, 5).map((f, i) => <Body key={i} size={13.5} color={i === 0 ? COLORS.text : COLORS.muted}>{f.text}</Body>)}
        </Box>
      ) : null}
      {sheets}
    </Page>
  );
};

/* ------------------------------------------------------------------ */
/* Evolução (antigo Treino)                                             */
/* ------------------------------------------------------------------ */

const Training: React.FC<{ career: CareerState; actions: HubActions }> = ({ career, actions }) => {
  const p = me(career)!;
  const style = styleById(career.creation.style);
  return (
    <Page>
      <Label>Evolução · semana a semana</Label>
      <Title>Evolução</Title>
      <Box>
        <Label>Foco da semana</Label>
        <View style={{ gap: 6 }}>
          {(Object.keys(TRAINING_META) as WeeklyTraining[]).map((t) => (
            <Option key={t} label={TRAINING_META[t].label} sub={TRAINING_META[t].blurb} active={career.training === t} onPress={() => actions.setTraining(t)} />
          ))}
        </View>
      </Box>
      <Box>
        <View className="flex-row items-center justify-between">
          <Label>Pontos de evolução</Label>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>{career.devPoints}</Text>
        </View>
        <Body size={13}>Vêm do treino, de objetivos cumpridos e de jogos de destaque. Cada ponto de atributo custa mais quanto melhor você já é nele; a cada quatro, sobe o seu ataque ou a sua defesa.</Body>
        <View style={{ gap: 8, marginTop: 4 }}>
          {(Object.keys(ATTR_LABEL) as (keyof PlayerAttributes)[]).map((k) => {
            const v = p.attributes?.[k] ?? 60;
            const ok = canSpend(career, k);
            return (
              <Bar key={k} label={ATTR_LABEL[k]} value={v}
                color={style.strengths.includes(k) ? COLORS.good : k === style.weakness ? COLORS.warn : COLORS.text}
                right={(
                  <Pressable accessibilityRole="button" accessibilityLabel={`Melhorar ${ATTR_LABEL[k]}`} onPress={ok.ok ? () => actions.spend(k) : undefined} className="active:opacity-70"
                    style={{ minWidth: 56, minHeight: 36, borderRadius: 8, backgroundColor: ok.ok ? COLORS.text : COLORS.sunken, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: ok.ok ? COLORS.bg : COLORS.dim }}>+1 · {pointCost(v)}</Text>
                  </Pressable>
                )} />
            );
          })}
        </View>
        {p.ovr >= career.ceiling ? <Body color={COLORS.warn}>Você chegou ao teto do seu talento por enquanto. Os pontos ficam guardados.</Body> : null}
      </Box>
      <Box>
        <View className="flex-row justify-between"><Label>Ataque</Label><Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text }}>{p.off}</Text></View>
        <View className="flex-row justify-between"><Label>Defesa</Label><Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text }}>{p.def}</Text></View>
        <View className="flex-row justify-between"><Label>Fôlego</Label><Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: staminaColor(staminaOf(career)) }}>{staminaOf(career)}%</Text></View>
      </Box>
    </Page>
  );
};

/* ------------------------------------------------------------------ */
/* Time                                                                 */
/* ------------------------------------------------------------------ */

const TeamTab: React.FC<{ career: CareerState }> = ({ career }) => {
  const team = myTeam(career);
  if (!team) return <Page><Title>Sem time</Title></Page>;
  const lg = career.league;
  const order = getRotationWeightsFor(career);
  const rest = team.roster.filter((id) => !order.includes(id));
  const ids = [...order, ...rest];
  return (
    <Page>
      <Label>{getTeamNickname(team)} · {team.wins ?? 0}-{team.losses ?? 0}</Label>
      <Title>Seu time</Title>
      <Body>Na ordem em que o técnico distribui os minutos. A confiança dele em você entra nessa conta.</Body>
      <Box>
        {ids.map((id, i) => {
          const p = lg.players[id];
          if (!p) return null;
          const isMe = id === career.meId;
          return (
            <View key={id} className="flex-row items-center" style={{ gap: 10, paddingVertical: 7, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.line, backgroundColor: isMe ? withAlpha(COLORS.text, 0.08) : 'transparent', marginHorizontal: -6, paddingHorizontal: 6, borderRadius: 6 }}>
              <Text style={{ width: 20, fontFamily: FONT.cond700, fontSize: 13, color: COLORS.dim }}>{i < order.length ? i + 1 : '–'}</Text>
              <Text style={{ width: 28, fontFamily: FONT.cond800, fontSize: 16, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: isMe ? FONT.cond800 : FONT.cond700, fontSize: 15.5, color: COLORS.text }}>{p.name}{team.playerAbsences?.[id] ? ' · lesionado' : ''}</Text>
              <Text style={{ width: 30, fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>{p.pos}</Text>
              <Text style={{ width: 58, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft }}>{fmtDec(p.seasonStats?.mpg ?? 0, 1)} min</Text>
            </View>
          );
        })}
      </Box>
      <StaffBox career={career} />
    </Page>
  );
};

const StaffBox: React.FC<{ career: CareerState }> = ({ career }) => {
  const team = myTeam(career);
  const p = me(career);
  if (!team?.staff || !p) return null;
  const duration = trainerDurationMult(team, p.age);
  const pct = Math.round(Math.abs(1 - duration) * 100);
  const notes: Partial<Record<(typeof STAFF_ROLES)[number], string>> = {
    trainer: pct ? `Em você (${p.age} anos): uma lesão dura ${pct}% ${duration < 1 ? 'menos' : 'mais'}.` : `Em você (${p.age} anos): lesões no tempo de sempre.`,
    locker: `Puxa a sua relação com o vestiário para ${Math.round(lockerHome(career))} (50 é neutro).`,
  };
  return (
    <Box>
      <Label>Staff do time</Label>
      <Body>Quem cuida do elenco. O GM contrata e demite; o preparador e o assistente de vestiário pesam em você.</Body>
      {STAFF_ROLES.map((role) => {
        const m = team.staff?.[role];
        if (!m) return null;
        return (
          <View key={role} style={{ gap: 6 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>{ROLE_LABEL[role]}</Text>
            <MemberCard member={m} note={notes[role]} />
          </View>
        );
      })}
    </Box>
  );
};

/* ------------------------------------------------------------------ */
/* Legado (antigo Carreira)                                             */
/* ------------------------------------------------------------------ */

const CareerTab: React.FC<{ career: CareerState; actions: HubActions }> = ({ career, actions }) => {
  const p = me(career)!;
  const c = p.career;
  const honors = career.seasons.flatMap((s) => s.honors);
  const count = (h: string) => honors.filter((x) => x === h).length;
  return (
    <Page>
      <Label>{p.name} · {career.draft?.label ?? ''}{career.draft?.teamId ? ` pelo ${getTeamNickname(career.league.teams.find((t) => t.id === career.draft!.teamId))}` : ''}</Label>
      <Title>Legado</Title>
      <Box>
        <View className="flex-row">
          {[['Temporadas', career.seasons.length], ['Jogos', c?.gp ?? 0], ['Pontos', c?.pts ?? 0], ['Títulos', count('Campeão')]].map(([l, v], i) => (
            <View key={l as string} style={{ flex: 1, borderLeftWidth: i ? 1 : 0, borderLeftColor: COLORS.line, paddingHorizontal: 6 }}>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>{v}</Text>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.8, color: COLORS.muted, textTransform: 'uppercase' }}>{l}</Text>
            </View>
          ))}
        </View>
        {honors.length ? (
          <Body color={COLORS.text}>{[...new Set(honors)].map((h) => `${h}${count(h) > 1 ? ` ×${count(h)}` : ''}`).join(' · ')}</Body>
        ) : <Body>Nenhum prêmio ainda.</Body>}
      </Box>
      <LegacyBoxes career={career} onRetire={actions.retire} />
      <Box>
        <Label>Temporada a temporada</Label>
        {career.seasons.length === 0 ? <Body>A primeira temporada ainda está em andamento.</Body> : null}
        {[...career.seasons].reverse().map((s) => (
          <View key={s.season} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.line, gap: 2 }}>
            <View className="flex-row items-center justify-between">
              <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text }}>{s.label} · {tricodeOf(s.teamId)} · {s.role}</Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: ovrColor(s.ovr) }}>{s.ovr}</Text>
            </View>
            <Body>{s.gp} jogos · {fmtDec(s.mpg, 1)} min · {fmtDec(s.ppg, 1)} pts · {fmtDec(s.rpg, 1)} reb · {fmtDec(s.apg, 1)} ast · time {s.teamWins}-{s.teamLosses}</Body>
            {s.honors.length ? <Body color={COLORS.gold}>{s.honors.join(' · ')}</Body> : null}
          </View>
        ))}
      </Box>
    </Page>
  );
};

export default CareerHub;
