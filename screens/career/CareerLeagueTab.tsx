// Minha Carreira: tela Liga (Tabela / Prêmios / Jogos / Times).
// Desenho aprovado: .desenho/carreira-2.jpg (quadros de baixo).
//   - Abas no topo no lugar do cabeçalho, mesmo modelo visual de CareerEvolution.
//   - Deitado (832x384 e 740x360): cabe sem rolar a página (listas longas rolam dentro do cartão).
//   - Em pé (384x832): blocos empilhados com rolagem normal.
//   - PC (1366x768): aproveita até ~1120 px.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  COLORS,
  FONT,
  LAYOUT,
  RADIUS,
  onAccent,
  ovrColor,
  withAlpha,
} from '../../src/theme/tokens';
import { getTeamAccent } from '../../constants';
import { eraIdentity } from '../../src/eraIdentity';
import { eraEndYearOf } from '../../src/eraYear';
import { useLandscape } from '../../components/ui/useLandscape';
import { useDesktop } from '../../components/desktop/useDesktop';
import {
  NEUTRAL_RATING,
  effectLine,
  traitLine,
} from '../../services/staffService';
import type { CareerState } from '../../services/career/careerTypes';
import { myTeam } from '../../services/career/careerLeague';
import {
  AWARD_META,
  AWARD_ORDER,
  awardRace,
  conferenceStandings,
  defaultAwardFor,
  formatDecimal,
  leagueLeaders,
  leagueNews,
  myRanks,
  roundOf,
  seasonProgressLabel,
  teamView,
  type AwardCandidate,
  type AwardKey,
  type ConferenceKey,
  type PlayoffSeriesView,
  type RoundGame,
  type StandingRow,
  type TeamRosterRow,
  type TeamStaffEntry,
} from '../../services/career/careerLeagueView';

type LeagueSubTab = 'tabela' | 'premios' | 'jogos' | 'times';

const SUB_TABS: readonly { id: LeagueSubTab; label: string }[] = [
  { id: 'tabela', label: 'Tabela' },
  { id: 'premios', label: 'Prêmios' },
  { id: 'jogos', label: 'Jogos' },
  { id: 'times', label: 'Times' },
];

const STANDING_ROW_HEIGHT = 44;

const moneyComma = (v: number): string =>
  `$${formatDecimal(v / 1_000_000, 1)}M`;

const staffRatingColor = (r: number): string =>
  r >= 5
    ? COLORS.good
    : r === 4
      ? COLORS.goodSoft
      : r === NEUTRAL_RATING
        ? COLORS.muted
        : r === 2
          ? COLORS.warn
          : COLORS.bad;

const streakColor = (streak: number): string =>
  streak > 0 ? COLORS.good : streak < 0 ? COLORS.bad : COLORS.dim;

const streakA11y = (streak: number): string => {
  if (streak > 0) {
    return `${streak} ${streak === 1 ? 'vitória seguida' : 'vitórias seguidas'}`;
  }
  if (streak < 0) {
    const abs = Math.abs(streak);
    return `${abs} ${abs === 1 ? 'derrota seguida' : 'derrotas seguidas'}`;
  }
  return 'sem sequência';
};

/* ------------------------------------------------------------------ */
/* Peças auxiliares                                                    */
/* ------------------------------------------------------------------ */

const TricodePill: React.FC<{
  teamId: string | null;
  code: string;
  endYear: number | null;
  width?: number;
  height?: number;
}> = ({ teamId, code, endYear, width = 42, height = 24 }) => {
  const era = teamId ? eraIdentity(teamId, endYear) : null;
  const bg = era
    ? era.primary
    : teamId
      ? getTeamAccent(teamId).primary
      : COLORS.surface2;
  const ink = teamId ? onAccent(bg) : COLORS.textSoft;
  return (
    <View
      style={{
        width,
        height,
        borderRadius: 5,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          fontFamily: FONT.cond800,
          fontSize: 13,
          lineHeight: 15,
          letterSpacing: 0.4,
          color: ink,
        }}
      >
        {code}
      </Text>
    </View>
  );
};

const CutLine: React.FC<{ label: string; color: string }> = ({
  label,
  color,
}) => (
  <View
    accessible
    accessibilityLabel={label}
    style={{
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
      paddingHorizontal: 6,
    }}
  >
    <View
      style={{
        flex: 1,
        height: 1.5,
        backgroundColor: withAlpha(color, 0.5),
      }}
    />
    <Text
      style={{
        fontFamily: FONT.cond700,
        fontSize: 13,
        lineHeight: 15,
        color,
        textTransform: 'uppercase',
        letterSpacing: 0.4,
      }}
    >
      {label}
    </Text>
    <View
      style={{
        flex: 1,
        height: 1.5,
        backgroundColor: withAlpha(color, 0.5),
      }}
    />
  </View>
);

const ConferenceToggle: React.FC<{
  value: ConferenceKey;
  onChange: (c: ConferenceKey) => void;
  fullWidth?: boolean;
}> = ({ value, onChange, fullWidth = false }) => (
  <View
    accessibilityRole="tablist"
    accessibilityLabel="Filtro de conferência"
    style={{
      flexDirection: 'row',
      gap: 6,
      flexShrink: 0,
      width: fullWidth ? '100%' : undefined,
    }}
  >
    {(
      [
        { id: 'East', label: 'Leste' },
        { id: 'West', label: 'Oeste' },
      ] as const
    ).map((item) => {
      const active = value === item.id;
      return (
        <Pressable
          key={item.id}
          accessibilityRole="tab"
          accessibilityLabel={`Conferência ${item.label}, ${active ? 'selecionada' : 'disponível'}`}
          accessibilityState={{ selected: active }}
          aria-selected={active}
          onPress={() => onChange(item.id)}
          className="active:opacity-75"
          style={{
            flex: fullWidth ? 1 : undefined,
            minWidth: 64,
            minHeight: LAYOUT.touch,
            height: 44,
            paddingHorizontal: 14,
            borderRadius: 10,
            backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
            borderWidth: 1,
            borderColor: active ? COLORS.ctaFill : COLORS.lineStrong,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 14,
              letterSpacing: 0.4,
              color: active ? COLORS.ctaInk : COLORS.textSoft,
            }}
          >
            {item.label}
          </Text>
        </Pressable>
      );
    })}
  </View>
);

const ReadOnlyStaffCard: React.FC<{ entry: TeamStaffEntry }> = ({ entry }) => {
  const { member, roleLabel, note } = entry;
  const trait = traitLine(member);
  const color = staffRatingColor(member.rating);
  return (
    <View
      accessible
      accessibilityLabel={`${roleLabel}: ${member.name}, nota ${member.rating} de 5`}
      style={{
        backgroundColor: COLORS.surface2,
        borderRadius: 12,
        padding: 12,
        gap: 6,
      }}
    >
      <Text
        style={{
          fontFamily: FONT.cond700,
          fontSize: 13,
          letterSpacing: 0.8,
          color: COLORS.muted,
          textTransform: 'uppercase',
        }}
      >
        {roleLabel}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 17,
              lineHeight: 20,
              color: COLORS.text,
            }}
          >
            {member.name}
          </Text>
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              lineHeight: 17,
              color: COLORS.muted,
              marginTop: 2,
            }}
          >
            {member.age} anos ·{' '}
            {member.interim
              ? 'interino até o verão'
              : `${member.years} ${member.years === 1 ? 'ano' : 'anos'} de contrato`}{' '}
            · {moneyComma(member.salary)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 16,
              lineHeight: 18,
              color,
            }}
          >
            Nota {member.rating}
          </Text>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            {[1, 2, 3, 4, 5].map((pip) => (
              <View
                key={pip}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  backgroundColor:
                    pip <= member.rating ? color : COLORS.lineStrong,
                }}
              />
            ))}
          </View>
        </View>
      </View>
      <Text
        style={{
          fontFamily: FONT.body500,
          fontSize: 13,
          lineHeight: 18,
          color: COLORS.text,
        }}
      >
        {effectLine(member.role, member.rating).replace(/(\d)\.(\d)/g, '$1,$2')}
      </Text>
      {trait ? (
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13,
            lineHeight: 18,
            color: COLORS.textSoft,
          }}
        >
          {trait}
        </Text>
      ) : null}
      {member.extension ? (
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13,
            lineHeight: 18,
            color: COLORS.good,
          }}
        >
          Renovado: mais {member.extension.years}{' '}
          {member.extension.years === 1 ? 'ano' : 'anos'} a{' '}
          {moneyComma(member.extension.salary)}.
        </Text>
      ) : null}
      {note ? (
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13,
            lineHeight: 18,
            color: COLORS.muted,
          }}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
};

/* ------------------------------------------------------------------ */
/* CareerLeagueTab                                                     */
/* ------------------------------------------------------------------ */

const CareerLeagueTab: React.FC<{ career: CareerState }> = ({ career }) => {
  const insets = useSafeAreaInsets();
  const landscape = useLandscape();
  const desktop = useDesktop();
  const { width: viewportW } = useWindowDimensions();
  const narrowLand = landscape && viewportW < 780;
  const portrait = !landscape && !desktop;

  const mine = myTeam(career);
  const initialConf: ConferenceKey = mine?.conference ?? 'East';
  const endYear = useMemo(() => eraEndYearOf(career.league), [career.league]);

  const [subTab, setSubTab] = useState<LeagueSubTab>('tabela');
  const [standingsConf, setStandingsConf] = useState<ConferenceKey>(initialConf);
  const [selectedAward, setSelectedAward] = useState<AwardKey>(() =>
    defaultAwardFor(career),
  );
  const [selectedDay, setSelectedDay] = useState<number | undefined>(undefined);
  const [teamsConf, setTeamsConf] = useState<ConferenceKey>(initialConf);
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    () => mine?.id ?? career.league.teams[0]?.id ?? '',
  );

  // Sincroniza conferência e prêmio padrão ao trocar de temporada.
  const seasonIdx = career.seasons.length;
  useEffect(() => {
    setSelectedAward(defaultAwardFor(career));
    setSelectedDay(undefined);
    if (mine) {
      setStandingsConf(mine.conference);
      setTeamsConf(mine.conference);
      setSelectedTeamId(mine.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasonIdx, mine?.id]);

  /* --- Dados derivados memorizados --- */
  const standings = useMemo(
    () => conferenceStandings(career, standingsConf),
    [career, standingsConf],
  );
  const teamsList = useMemo(
    () => conferenceStandings(career, teamsConf),
    [career, teamsConf],
  );
  const news = useMemo(() => leagueNews(career), [career]);
  const race = useMemo(
    () => awardRace(career, selectedAward),
    [career, selectedAward],
  );
  const leaders = useMemo(() => leagueLeaders(career), [career]);
  const ranks = useMemo(() => myRanks(career), [career]);
  const progressLabel = useMemo(() => seasonProgressLabel(career), [career]);
  const currentRound = useMemo(
    () => roundOf(career, selectedDay),
    [career, selectedDay],
  );
  const nextRound = useMemo(() => {
    if (currentRound.mode !== 'regular') return null;
    if (currentRound.upcomingDay === null) return null;
    const target =
      currentRound.upcomingDay === currentRound.day
        ? currentRound.nextDay
        : currentRound.upcomingDay;
    return target !== null ? roundOf(career, target) : null;
  }, [career, currentRound]);
  const activeTeam = useMemo(
    () => teamView(career, selectedTeamId),
    [career, selectedTeamId],
  );

  /* --- Auto-scroll da tabela para a linha do seu time ficar visível --- */
  const standingsScrollRef = useRef<ScrollView | null>(null);
  const scrollToMyRow = () => {
    if (standings.myIndex < 0) return;
    const extraCuts =
      (standings.myIndex >= standings.cuts.direct ? 26 : 0) +
      (standings.cuts.playIn !== null && standings.myIndex >= standings.cuts.playIn ? 26 : 0);
    const y = Math.max(0, (standings.myIndex - 2) * STANDING_ROW_HEIGHT + extraCuts);
    standingsScrollRef.current?.scrollTo({ y, animated: false });
  };
  useEffect(() => {
    if (subTab !== 'tabela' || portrait) return;
    const timer = setTimeout(scrollToMyRow, 20);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, standingsConf, standings.myIndex, portrait]);

  const openTeamInTimes = (teamId: string, conf?: ConferenceKey) => {
    const t = career.league.teams.find((x) => x.id === teamId);
    setSelectedTeamId(teamId);
    if (conf) setTeamsConf(conf);
    else if (t) setTeamsConf(t.conference);
    setSubTab('times');
  };

  /* ---------------------------------------------------------------- */
  /* Barra superior (abas + controles à direita, igual ao desenho)    */
  /* ---------------------------------------------------------------- */
  const topBarRight = (() => {
    if (portrait) return null;
    if (subTab === 'tabela') {
      return (
        <ConferenceToggle value={standingsConf} onChange={setStandingsConf} />
      );
    }
    if (subTab === 'times') {
      return (
        <ConferenceToggle
          value={teamsConf}
          onChange={(c) => {
            setTeamsConf(c);
            const firstInConf = conferenceStandings(career, c).rows[0];
            if (
              firstInConf &&
              activeTeam?.conference !== c
            ) {
              const myInConf = mine?.conference === c ? mine.id : firstInConf.teamId;
              setSelectedTeamId(myInConf);
            }
          }}
        />
      );
    }
    if (subTab === 'premios') {
      return (
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13.5,
            color: COLORS.muted,
            flexShrink: 0,
          }}
        >
          {progressLabel}
        </Text>
      );
    }
    return (
      <Text
        style={{
          fontFamily: FONT.body500,
          fontSize: 13.5,
          color: COLORS.muted,
          flexShrink: 0,
        }}
      >
        {currentRound.mode === 'regular'
          ? `Dia ${currentRound.day} de ${currentRound.maxDay || 82}`
          : progressLabel}
      </Text>
    );
  })();

  const topBar = (
    <View
      style={{
        paddingTop: desktop ? 0 : insets.top,
        backgroundColor: COLORS.bg,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.line,
        flexShrink: 0,
      }}
    >
      <View
        style={{
          height: 48,
          width: '100%',
          maxWidth: desktop ? 1120 : undefined,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: desktop ? 24 : landscape ? 12 : 8,
          gap: 8,
        }}
      >
        <View
          accessibilityRole="tablist"
          accessibilityLabel="Abas da liga"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: desktop ? 10 : landscape ? 4 : 2,
            flex: portrait ? 1 : undefined,
            justifyContent: portrait ? 'space-between' : 'flex-start',
          }}
        >
          {SUB_TABS.map((t) => {
            const active = subTab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityLabel={`${t.label}, ${active ? 'selecionada' : 'aba'}`}
                accessibilityState={{ selected: active }}
                aria-selected={active}
                onPress={() => setSubTab(t.id)}
                className="active:opacity-75"
                style={{
                  minHeight: LAYOUT.touch,
                  height: 47,
                  paddingHorizontal: desktop ? 12 : landscape ? 10 : 8,
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: desktop ? 16 : landscape ? 15 : 14,
                    letterSpacing: 0.7,
                    textTransform: 'uppercase',
                    color: active ? COLORS.text : COLORS.muted,
                  }}
                >
                  {t.label}
                </Text>
                <View
                  style={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: 0,
                    height: 3,
                    borderRadius: 1.5,
                    backgroundColor: active ? COLORS.good : 'transparent',
                  }}
                />
              </Pressable>
            );
          })}
        </View>
        {topBarRight}
      </View>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Aba 1: TABELA + NA LIGA HOJE                                     */
  /* ---------------------------------------------------------------- */
  const renderStandingRow = (row: StandingRow, showCutDirect: boolean, showCutPlayIn: boolean) => (
    <React.Fragment key={row.teamId}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.position}º ${row.nickname}, ${row.wins} vitórias e ${row.losses} derrotas, sequência ${streakA11y(row.streak)}${row.isMyTeam ? ', seu time' : ''}. Abrir elenco`}
        onPress={() => openTeamInTimes(row.teamId, row.conference)}
        className="active:opacity-75"
        style={{
          minHeight: STANDING_ROW_HEIGHT,
          height: STANDING_ROW_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 10,
          borderRadius: row.isMyTeam ? 8 : 0,
          backgroundColor: row.isMyTeam
            ? withAlpha(COLORS.good, 0.22)
            : 'transparent',
          borderTopWidth: row.position > 1 && !row.isMyTeam ? 1 : 0,
          borderTopColor: COLORS.lineSoft,
        }}
      >
        <Text
          style={{
            width: 22,
            fontFamily: FONT.cond700,
            fontSize: 14,
            color: row.isMyTeam ? COLORS.text : COLORS.muted,
            fontVariant: ['tabular-nums'],
          }}
        >
          {row.position}
        </Text>
        <TricodePill teamId={row.teamId} code={row.code} endYear={endYear} />
        <Text
          style={{
            flex: 1,
            fontFamily: row.isMyTeam ? FONT.cond800 : FONT.cond700,
            fontSize: 15,
            color: COLORS.text,
          }}
        >
          {row.nickname}
        </Text>
        <Text
          style={{
            width: 50,
            textAlign: 'right',
            fontFamily: FONT.cond800,
            fontSize: 15,
            color: COLORS.text,
            fontVariant: ['tabular-nums'],
          }}
        >
          {row.record}
        </Text>
        <Text
          style={{
            width: 34,
            textAlign: 'right',
            fontFamily: FONT.cond800,
            fontSize: 14,
            color: streakColor(row.streak),
            fontVariant: ['tabular-nums'],
          }}
        >
          {row.streakLabel}
        </Text>
      </Pressable>
      {showCutDirect ? (
        <CutLine
          label={
            standings.cuts.playIn !== null
              ? `Playoffs diretos (top ${standings.cuts.direct})`
              : `Zona de playoffs (top ${standings.cuts.direct})`
          }
          color={COLORS.good}
        />
      ) : null}
      {showCutPlayIn ? (
        <CutLine
          label={`Zona de Play-In (7º ao ${standings.cuts.playIn}º)`}
          color={COLORS.warn}
        />
      ) : null}
    </React.Fragment>
  );

  const renderStandingsCard = (scrollInside: boolean) => {
    const headerRow = (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 10,
          paddingBottom: 6,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.line,
        }}
      >
        <Text style={{ width: 22, fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
          #
        </Text>
        <Text style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
          Time
        </Text>
        <Text style={{ width: 50, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
          V-D
        </Text>
        <Text style={{ width: 34, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
          Seq.
        </Text>
      </View>
    );

    const rowsContent = standings.rows.map((row) =>
      renderStandingRow(
        row,
        row.position === standings.cuts.direct && row.position < standings.rows.length,
        standings.cuts.playIn !== null &&
          row.position === standings.cuts.playIn &&
          row.position < standings.rows.length,
      ),
    );

    return (
      <View
        style={{
          flex: scrollInside ? 1.32 : undefined,
          minWidth: 0,
          minHeight: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          paddingTop: 10,
          paddingBottom: 6,
          paddingHorizontal: 6,
        }}
      >
        {headerRow}
        {scrollInside ? (
          <ScrollView
            ref={standingsScrollRef}
            onLayout={scrollToMyRow}
            style={{ flex: 1, minHeight: 0 }}
            showsVerticalScrollIndicator={false}
          >
            {rowsContent}
          </ScrollView>
        ) : (
          <View>{rowsContent}</View>
        )}
      </View>
    );
  };

  const renderNewsCard = (compact: boolean) => (
    <View
      style={{
        width: compact ? (narrowLand ? 248 : 284) : desktop ? 360 : undefined,
        flexShrink: 0,
        minHeight: 0,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: compact ? 12 : 16,
        justifyContent: 'space-between',
        gap: 10,
      }}
    >
      <View style={{ flex: compact || desktop ? 1 : undefined, minHeight: 0, gap: 6 }}>
        <Text
          style={{
            fontFamily: FONT.cond700,
            fontSize: 13,
            letterSpacing: 0.9,
            color: COLORS.muted,
            textTransform: 'uppercase',
          }}
        >
          Na liga hoje
        </Text>
        <ScrollView
          style={compact || desktop ? { flex: 1, minHeight: 0 } : undefined}
          scrollEnabled={compact || desktop}
          showsVerticalScrollIndicator={false}
        >
          {news.length === 0 ? (
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 13.5,
                lineHeight: 19,
                color: COLORS.muted,
                paddingTop: 6,
              }}
            >
              A temporada está começando. Jogue os primeiros dias para ver os destaques da liga.
            </Text>
          ) : (
            news.map((item, idx) => (
              <Pressable
                key={item.id}
                accessibilityRole={item.teamId ? 'button' : 'text'}
                accessibilityLabel={`${item.title}. ${item.sub}${item.teamId ? '. Toque para ver o time' : ''}`}
                onPress={item.teamId ? () => openTeamInTimes(item.teamId!) : undefined}
                disabled={!item.teamId}
                className={item.teamId ? 'active:opacity-75' : undefined}
                style={{
                  minHeight: LAYOUT.touch,
                  justifyContent: 'center',
                  paddingVertical: compact ? 8 : 10,
                  borderTopWidth: idx > 0 ? 1 : 0,
                  borderTopColor: COLORS.line,
                  gap: 2,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 15,
                    lineHeight: 19,
                    color: COLORS.text,
                  }}
                >
                  {item.title}
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    lineHeight: 18,
                    color: COLORS.muted,
                  }}
                >
                  {item.sub}
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ver um time na aba Times"
        onPress={() => openTeamInTimes(mine?.id ?? selectedTeamId, mine?.conference)}
        className="active:opacity-75"
        style={{
          minHeight: LAYOUT.touch,
          height: 44,
          borderRadius: 12,
          backgroundColor: COLORS.surface2,
          borderWidth: 1,
          borderColor: COLORS.ghostBorder,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 14,
        }}
      >
        <Text
          style={{
            fontFamily: FONT.cond800,
            fontSize: 14,
            letterSpacing: 0.7,
            color: COLORS.text,
            textTransform: 'uppercase',
          }}
        >
          Ver um time
        </Text>
      </Pressable>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Aba 2: PRÊMIOS + LÍDERES + VOCÊ NA LIGA / ENTRE OS NOVATOS       */
  /* ---------------------------------------------------------------- */
  const renderAwardSelector = () => (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Escolher prêmio"
      style={{
        flexDirection: 'row',
        flexWrap: portrait ? 'wrap' : 'nowrap',
        gap: 6,
      }}
    >
      {AWARD_ORDER.map((key) => {
        const active = selectedAward === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={`${AWARD_META[key].title}, ${active ? 'selecionado' : 'opção'}`}
            accessibilityState={{ selected: active }}
            aria-selected={active}
            onPress={() => setSelectedAward(key)}
            className="active:opacity-75"
            style={{
              flex: portrait ? undefined : 1,
              minHeight: LAYOUT.touch,
              height: 44,
              paddingHorizontal: narrowLand ? 8 : 12,
              borderRadius: 10,
              backgroundColor: active ? COLORS.ctaFill : COLORS.surface,
              borderWidth: 1,
              borderColor: active ? COLORS.ctaFill : COLORS.lineStrong,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: narrowLand ? 13 : 14,
                letterSpacing: 0.4,
                color: active ? COLORS.ctaInk : COLORS.textSoft,
                textTransform: 'uppercase',
              }}
            >
              {AWARD_META[key].short}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const candidateSubLine = (c: AwardCandidate): string => {
    if (selectedAward === 'dpoy') {
      return `${c.teamNickname} · ${formatDecimal(c.spg, 1)} rob · ${formatDecimal(c.bpg, 1)} toc · ${formatDecimal(c.rpg, 1)} reb`;
    }
    return `${c.teamNickname} · ${formatDecimal(c.ppg, 1)} pts · ${formatDecimal(c.rpg, 1)} reb · ${formatDecimal(c.apg, 1)} ast`;
  };

  const renderAwardCard = (scrollInside: boolean) => {
    const content = (
      <>
        {race.tooEarly ? (
          <View style={{ paddingVertical: 14 }}>
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 14,
                lineHeight: 20,
                color: COLORS.textSoft,
              }}
            >
              {race.statusMessage}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            {race.finished && race.winner ? (
              <View
                accessible
                accessibilityLabel={`Vencedor de ${race.title}: ${race.winner.playerName}, ${race.winner.teamNickname}`}
                style={{
                  borderRadius: 12,
                  backgroundColor: withAlpha(COLORS.gold, 0.14),
                  borderWidth: 1.5,
                  borderColor: COLORS.gold,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  gap: 2,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 13,
                    letterSpacing: 0.8,
                    color: COLORS.gold,
                    textTransform: 'uppercase',
                  }}
                >
                  Vencedor da temporada
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: 19,
                    color: COLORS.text,
                  }}
                >
                  {race.winner.playerName}
                  {race.winner.isMe ? ' (Você)' : ''}
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    color: COLORS.textSoft,
                  }}
                >
                  {candidateSubLine(race.winner)}
                </Text>
              </View>
            ) : null}

            {race.rows.length === 0 && race.statusMessage ? (
              <Text
                style={{
                  fontFamily: FONT.body500,
                  fontSize: 13.5,
                  color: COLORS.muted,
                  paddingVertical: 8,
                }}
              >
                {race.statusMessage}
              </Text>
            ) : (
              race.rows.map((c) => (
                <Pressable
                  key={c.playerId}
                  accessibilityRole={c.teamId ? 'button' : 'text'}
                  accessibilityLabel={`${c.rank}º ${c.playerName}${c.isMe ? ', você' : ''}${c.isRival ? ', seu rival' : ''}, ${c.teamNickname}, ${c.pct}% de chance`}
                  onPress={c.teamId ? () => openTeamInTimes(c.teamId!) : undefined}
                  disabled={!c.teamId}
                  className={c.teamId ? 'active:opacity-80' : undefined}
                  style={{
                    minHeight: LAYOUT.touch,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    backgroundColor: c.isMe
                      ? withAlpha(COLORS.good, 0.22)
                      : COLORS.surface2,
                    borderWidth: 1,
                    borderColor: c.isMe
                      ? withAlpha(COLORS.good, 0.55)
                      : COLORS.lineSoft,
                  }}
                >
                  <Text
                    style={{
                      width: 22,
                      fontFamily: FONT.cond800,
                      fontSize: 16,
                      color: c.isMe ? COLORS.text : COLORS.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {c.rank}
                  </Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: 15,
                        lineHeight: 18,
                        color: COLORS.text,
                      }}
                    >
                      {c.playerName}
                      {c.isRival ? ', seu rival' : ''}
                    </Text>
                    <Text
                      style={{
                        fontFamily: FONT.body500,
                        fontSize: 13,
                        lineHeight: 16,
                        color: c.isMe ? COLORS.textSoft : COLORS.muted,
                      }}
                    >
                      {candidateSubLine(c)}
                    </Text>
                  </View>
                  <Text
                    style={{
                      minWidth: 42,
                      textAlign: 'right',
                      fontFamily: FONT.cond800,
                      fontSize: 16,
                      color: COLORS.text,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {c.pct}%
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        )}
      </>
    );

    return (
      <View
        style={{
          flex: scrollInside ? 1 : undefined,
          minHeight: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: landscape ? 12 : 16,
          gap: 8,
        }}
      >
        <View style={{ gap: 2 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: landscape ? 19 : 22,
              lineHeight: landscape ? 21 : 24,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {race.title}
          </Text>
          {race.gapText ? (
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 13,
                lineHeight: 17,
                color: COLORS.textSoft,
              }}
            >
              {race.gapText}
            </Text>
          ) : null}
        </View>
        {scrollInside ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </View>
    );
  };

  const renderLeadersAndRanksColumn = (compact: boolean) => (
    <View
      style={{
        width: compact ? (narrowLand ? 248 : 276) : desktop ? 360 : undefined,
        flexShrink: 0,
        minHeight: 0,
        gap: compact ? 8 : 12,
      }}
    >
      {/* Líderes da liga */}
      <View
        style={{
          flex: compact ? 1.12 : undefined,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? 11 : 14,
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <Text
          style={{
            fontFamily: FONT.cond700,
            fontSize: 13,
            letterSpacing: 0.9,
            color: COLORS.muted,
            textTransform: 'uppercase',
          }}
        >
          Líderes da liga
        </Text>
        <ScrollView
          style={compact ? { flex: 1, minHeight: 0 } : undefined}
          scrollEnabled={compact}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ gap: compact ? 4 : 8 }}>
            {leaders.map((item, idx) => (
              <View
                key={item.stat}
                accessible
                accessibilityLabel={`Líder em ${item.label}: ${item.playerName}, ${item.formattedValue}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingTop: idx > 0 ? (compact ? 4 : 6) : 0,
                  borderTopWidth: idx > 0 ? 1 : 0,
                  borderTopColor: COLORS.lineSoft,
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{
                      fontFamily: FONT.body500,
                      fontSize: 13,
                      lineHeight: 16,
                      color: COLORS.muted,
                    }}
                  >
                    {item.label}
                  </Text>
                  <Text
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: 14,
                      lineHeight: 16,
                      color: COLORS.text,
                    }}
                  >
                    {item.playerName}
                  </Text>
                </View>
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: compact ? 17 : 19,
                    color: COLORS.text,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {item.formattedValue}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>

      {/* Você entre os novatos / Você na liga */}
      <View
        style={{
          flex: compact ? 0.96 : undefined,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? 11 : 14,
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <Text
          style={{
            fontFamily: FONT.cond700,
            fontSize: 13,
            letterSpacing: 0.9,
            color: COLORS.muted,
            textTransform: 'uppercase',
          }}
        >
          {ranks.title}
        </Text>
        {!ranks.hasStats ? (
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              lineHeight: 18,
              color: COLORS.muted,
            }}
          >
            Jogue sua primeira partida para ver sua posição.
          </Text>
        ) : (
          <View style={{ gap: compact ? 4 : 7 }}>
            {ranks.items.map((item, idx) => (
              <View
                key={item.stat}
                accessible
                accessibilityLabel={`${item.label}: ${item.rank}º lugar, média de ${item.formattedValue}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingTop: idx > 0 ? (compact ? 4 : 6) : 0,
                  borderTopWidth: idx > 0 ? 1 : 0,
                  borderTopColor: COLORS.lineSoft,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13.5,
                    color: COLORS.textSoft,
                  }}
                >
                  {item.label} ({item.formattedValue})
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: compact ? 16 : 18,
                    color: item.rank <= 3 ? COLORS.good : COLORS.text,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {item.rank}º
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Aba 3: JOGOS (rodada com setas, próxima rodada ou playoffs)      */
  /* ---------------------------------------------------------------- */
  const renderGameRow = (g: RoundGame, idx: number) => {
    const tagText =
      g.isMyGame && g.isRivalGame
        ? 'Seu jogo · Rival'
        : g.isMyGame
          ? 'Seu jogo'
          : g.isRivalGame
            ? 'Rival'
            : null;
    const tagColor = g.isMyGame ? COLORS.good : COLORS.warn;
    const scoreText =
      g.played && g.awayScore !== null && g.homeScore !== null
        ? `${g.awayScore} - ${g.homeScore}`
        : 'x';

    return (
      <View
        key={`${g.day}_${g.awayTeamId}_${g.homeTeamId}_${idx}`}
        accessible
        accessibilityLabel={`${g.awayNickname} contra ${g.homeNickname}, ${g.played ? `placar ${g.awayScore} a ${g.homeScore}` : 'ainda não jogado'}${tagText ? `, ${tagText}` : ''}`}
        style={{
          minHeight: LAYOUT.touch,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 7,
          marginTop: idx > 0 ? 6 : 0,
          backgroundColor: g.isMyGame
            ? withAlpha(COLORS.good, 0.16)
            : g.isRivalGame
              ? withAlpha(COLORS.warn, 0.13)
              : COLORS.surface2,
          borderWidth: 1,
          borderColor: g.isMyGame
            ? withAlpha(COLORS.good, 0.55)
            : g.isRivalGame
              ? withAlpha(COLORS.warn, 0.5)
              : COLORS.lineSoft,
          gap: 3,
        }}
      >
        {tagText ? (
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 13,
              letterSpacing: 0.6,
              color: tagColor,
              textTransform: 'uppercase',
            }}
          >
            {tagText}
          </Text>
        ) : null}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <TricodePill teamId={g.awayTeamId} code={g.awayCode} endYear={endYear} width={38} height={22} />
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                fontFamily: g.winnerId === g.awayTeamId ? FONT.cond800 : FONT.cond700,
                fontSize: 14,
                color: g.played && g.winnerId && g.winnerId !== g.awayTeamId ? COLORS.muted : COLORS.text,
              }}
            >
              {g.awayNickname}
            </Text>
          </View>

          <Text
            style={{
              minWidth: g.played ? 56 : 20,
              textAlign: 'center',
              fontFamily: FONT.cond800,
              fontSize: 15,
              color: g.played ? COLORS.text : COLORS.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {scoreText}
          </Text>

          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                textAlign: 'right',
                fontFamily: g.winnerId === g.homeTeamId ? FONT.cond800 : FONT.cond700,
                fontSize: 14,
                color: g.played && g.winnerId && g.winnerId !== g.homeTeamId ? COLORS.muted : COLORS.text,
              }}
            >
              {g.homeNickname}
            </Text>
            <TricodePill teamId={g.homeTeamId} code={g.homeCode} endYear={endYear} width={38} height={22} />
          </View>
        </View>
      </View>
    );
  };

  const renderPlayoffSeriesRow = (s: PlayoffSeriesView) => {
    const tagText =
      s.isMySeries && s.isRivalSeries
        ? 'Seu time · Rival'
        : s.isMySeries
          ? 'Seu time'
          : s.isRivalSeries
            ? 'Rival'
            : null;
    return (
      <View
        key={s.id}
        accessible
        accessibilityLabel={`${s.stageLabel}: ${s.teamANickname} contra ${s.teamBNickname}, placar ${s.score}${tagText ? `, ${tagText}` : ''}`}
        style={{
          minHeight: LAYOUT.touch,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 8,
          backgroundColor: s.isMySeries
            ? withAlpha(COLORS.good, 0.16)
            : s.isRivalSeries
              ? withAlpha(COLORS.warn, 0.13)
              : COLORS.surface2,
          borderWidth: 1,
          borderColor: s.isMySeries
            ? withAlpha(COLORS.good, 0.55)
            : s.isRivalSeries
              ? withAlpha(COLORS.warn, 0.5)
              : COLORS.lineSoft,
          gap: 3,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            {s.stageLabel}
          </Text>
          {tagText ? (
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: 13,
                color: s.isMySeries ? COLORS.good : COLORS.warn,
                textTransform: 'uppercase',
              }}
            >
              {tagText}
            </Text>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <TricodePill teamId={s.teamAId} code={s.teamACode} endYear={endYear} width={38} height={22} />
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                fontFamily: s.winnerId === s.teamAId ? FONT.cond800 : FONT.cond700,
                fontSize: 14,
                color: s.winnerId && s.winnerId !== s.teamAId ? COLORS.muted : COLORS.text,
              }}
            >
              {s.teamANickname}
            </Text>
          </View>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 15,
              color: COLORS.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {s.score}
          </Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                textAlign: 'right',
                fontFamily: s.winnerId === s.teamBId ? FONT.cond800 : FONT.cond700,
                fontSize: 14,
                color: s.winnerId && s.winnerId !== s.teamBId ? COLORS.muted : COLORS.text,
              }}
            >
              {s.teamBNickname}
            </Text>
            {!s.bye ? (
              <TricodePill teamId={s.teamBId} code={s.teamBCode} endYear={endYear} width={38} height={22} />
            ) : null}
          </View>
        </View>
      </View>
    );
  };

  const renderGamesTab = (scrollInside: boolean) => {
    if (currentRound.mode !== 'regular') {
      const pf = currentRound.playoffs;
      const body = !pf ? (
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 14,
            lineHeight: 20,
            color: COLORS.textSoft,
          }}
        >
          {currentRound.emptyMessage ?? 'Sem séries de playoff no momento.'}
        </Text>
      ) : (
        <View style={{ gap: 12 }}>
          {pf.championNickname ? (
            <View
              style={{
                borderRadius: 12,
                backgroundColor: withAlpha(COLORS.gold, 0.14),
                borderWidth: 1.5,
                borderColor: COLORS.gold,
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            >
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  color: COLORS.gold,
                  textTransform: 'uppercase',
                }}
              >
                Campeão da temporada
              </Text>
              <Text
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: 20,
                  color: COLORS.text,
                  textTransform: 'uppercase',
                }}
              >
                {pf.championNickname}
              </Text>
            </View>
          ) : null}
          {pf.stages.map((group) => (
            <View key={group.stageLabel} style={{ gap: 6 }}>
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  letterSpacing: 0.9,
                  color: COLORS.muted,
                  textTransform: 'uppercase',
                }}
              >
                {group.stageLabel}
              </Text>
              <View style={{ gap: 6 }}>
                {group.series.map(renderPlayoffSeriesRow)}
              </View>
            </View>
          ))}
        </View>
      );

      return (
        <View
          style={{
            flex: scrollInside ? 1 : undefined,
            minHeight: 0,
            borderRadius: RADIUS.card,
            backgroundColor: COLORS.surface,
            borderWidth: 1,
            borderColor: COLORS.line,
            padding: landscape ? 12 : 16,
            gap: 10,
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 19,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {currentRound.mode === 'offseason'
              ? 'Resumo dos playoffs'
              : 'Séries dos playoffs'}
          </Text>
          {scrollInside ? (
            <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
              {body}
            </ScrollView>
          ) : (
            body
          )}
        </View>
      );
    }

    const roundHasPlayed = currentRound.games.some((g) => g.played);
    const leftCard = (
      <View
        style={{
          // A fixed share, not flex 1.12 / 0.94: Android sized those two by their
          // content and left this card a third of the screen.
          width: scrollInside ? '52%' : undefined,
          minWidth: 0,
          minHeight: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: landscape ? 10 : 14,
          gap: 8,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              currentRound.prevDay !== null
                ? `Dia anterior, dia ${currentRound.prevDay}`
                : 'Dia anterior indisponível'
            }
            accessibilityState={{ disabled: currentRound.prevDay === null }}
            disabled={currentRound.prevDay === null}
            onPress={() => {
              if (currentRound.prevDay !== null) setSelectedDay(currentRound.prevDay);
            }}
            className="active:opacity-75"
            style={{
              width: LAYOUT.touch,
              height: LAYOUT.touch,
              borderRadius: 10,
              backgroundColor: COLORS.surface2,
              borderWidth: 1,
              borderColor: COLORS.lineStrong,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: currentRound.prevDay === null ? 0.35 : 1,
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text }}>
              ‹
            </Text>
          </Pressable>

          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: 16,
                color: COLORS.text,
                textTransform: 'uppercase',
              }}
            >
              Rodada · Dia {currentRound.day}
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>
              {roundHasPlayed ? 'Placares finais' : 'Jogos marcados'}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              currentRound.nextDay !== null
                ? `Próximo dia, dia ${currentRound.nextDay}`
                : 'Próximo dia indisponível'
            }
            accessibilityState={{ disabled: currentRound.nextDay === null }}
            disabled={currentRound.nextDay === null}
            onPress={() => {
              if (currentRound.nextDay !== null) setSelectedDay(currentRound.nextDay);
            }}
            className="active:opacity-75"
            style={{
              width: LAYOUT.touch,
              height: LAYOUT.touch,
              borderRadius: 10,
              backgroundColor: COLORS.surface2,
              borderWidth: 1,
              borderColor: COLORS.lineStrong,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: currentRound.nextDay === null ? 0.35 : 1,
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text }}>
              ›
            </Text>
          </Pressable>
        </View>

        {scrollInside ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
            {currentRound.games.length === 0 ? (
              <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, color: COLORS.muted }}>
                {currentRound.emptyMessage}
              </Text>
            ) : (
              currentRound.games.map(renderGameRow)
            )}
          </ScrollView>
        ) : (
          <View>
            {currentRound.games.length === 0 ? (
              <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, color: COLORS.muted }}>
                {currentRound.emptyMessage}
              </Text>
            ) : (
              currentRound.games.map(renderGameRow)
            )}
          </View>
        )}
      </View>
    );

    const rightCard = (
      <View
        style={{
          flex: scrollInside ? 1 : undefined,
          minWidth: 0,
          minHeight: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: landscape ? 10 : 14,
          gap: 8,
        }}
      >
        <View style={{ minHeight: 36, justifyContent: 'center' }}>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 0.9,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            Próxima rodada
          </Text>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 16,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {nextRound ? `Dia ${nextRound.day}` : 'Fim da temporada regular'}
          </Text>
        </View>

        {scrollInside ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
            {nextRound && nextRound.games.length > 0 ? (
              nextRound.games.map(renderGameRow)
            ) : (
              <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, color: COLORS.muted }}>
                Todas as rodadas da temporada regular já foram disputadas.
              </Text>
            )}
          </ScrollView>
        ) : (
          <View>
            {nextRound && nextRound.games.length > 0 ? (
              nextRound.games.map(renderGameRow)
            ) : (
              <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, color: COLORS.muted }}>
                Todas as rodadas da temporada regular já foram disputadas.
              </Text>
            )}
          </View>
        )}
      </View>
    );

    if (scrollInside) {
      return (
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
          {leftCard}
          {rightCard}
        </View>
      );
    }
    return (
      <View style={{ gap: 12 }}>
        {leftCard}
        {rightCard}
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Aba 4: TIMES (30 times com filtro + elenco e staff do seu time)  */
  /* ---------------------------------------------------------------- */
  const renderRosterRow = (p: TeamRosterRow, idx: number, wide: boolean) => {
    const absLabel =
      p.injuryDays !== null
        ? `${p.absenceReason === 'suspension' ? 'Suspenso' : 'Lesionado'} · ${p.injuryDays} ${p.injuryDays === 1 ? 'dia' : 'dias'}`
        : null;
    const slotText = p.rotationSlot !== null ? `${p.rotationSlot}` : `${idx + 1}`;

    return (
      <View
        key={p.playerId}
        accessible
        accessibilityLabel={`${p.name}, nota ${p.ovr}, posição ${p.pos}, ${p.age} anos, ${formatDecimal(p.mpg, 1)} minutos, ${formatDecimal(p.ppg, 1)} pontos, ${formatDecimal(p.rpg, 1)} rebotes, ${formatDecimal(p.apg, 1)} assistências${absLabel ? `, ${absLabel}` : ''}${p.isMe ? ', você' : ''}`}
        style={{
          paddingVertical: 8,
          paddingHorizontal: 8,
          borderTopWidth: idx > 0 ? 1 : 0,
          borderTopColor: COLORS.lineSoft,
          borderRadius: p.isMe ? 8 : 0,
          backgroundColor: p.isMe
            ? withAlpha(COLORS.good, 0.18)
            : 'transparent',
          gap: 4,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text
            style={{
              width: 20,
              fontFamily: FONT.cond700,
              fontSize: 13,
              color: p.rotationSlot !== null ? COLORS.textSoft : COLORS.dim,
              fontVariant: ['tabular-nums'],
            }}
          >
            {slotText}
          </Text>
          <Text
            style={{
              width: 26,
              fontFamily: FONT.cond800,
              fontSize: 16,
              color: ovrColor(p.ovr),
              fontVariant: ['tabular-nums'],
            }}
          >
            {p.ovr}
          </Text>
          <Text
            style={{
              flex: 1,
              fontFamily: p.isMe ? FONT.cond800 : FONT.cond700,
              fontSize: 15,
              color: COLORS.text,
            }}
          >
            {p.name}
            {p.isMe ? ' (Você)' : p.isRival ? ' (Rival)' : ''}
          </Text>
          <Text
            style={{
              width: 28,
              textAlign: 'center',
              fontFamily: FONT.cond700,
              fontSize: 13,
              color: COLORS.muted,
            }}
          >
            {p.pos}
          </Text>
          <Text
            style={{
              width: 34,
              textAlign: 'right',
              fontFamily: FONT.body500,
              fontSize: 13,
              color: COLORS.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {p.age}a
          </Text>
          {wide ? (
            <View style={{ flexDirection: 'row', gap: 10, marginLeft: 6 }}>
              {[
                { k: 'min', v: formatDecimal(p.mpg, 1) },
                { k: 'pts', v: formatDecimal(p.ppg, 1) },
                { k: 'reb', v: formatDecimal(p.rpg, 1) },
                { k: 'ast', v: formatDecimal(p.apg, 1) },
              ].map((s) => (
                <Text
                  key={s.k}
                  style={{
                    width: 62,
                    textAlign: 'right',
                    fontFamily: FONT.cond700,
                    fontSize: 13.5,
                    color: COLORS.textSoft,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {s.v} {s.k}
                </Text>
              ))}
            </View>
          ) : null}
        </View>

        {!wide || absLabel ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 6,
              paddingLeft: 54,
            }}
          >
            {!wide ? (
              <Text
                style={{
                  fontFamily: FONT.body500,
                  fontSize: 13,
                  color: COLORS.textSoft,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {formatDecimal(p.mpg, 1)} min · {formatDecimal(p.ppg, 1)} pts ·{' '}
                {formatDecimal(p.rpg, 1)} reb · {formatDecimal(p.apg, 1)} ast
              </Text>
            ) : (
              <View />
            )}
            {absLabel ? (
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  color: COLORS.bad,
                }}
              >
                {absLabel}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const renderTeamDetailCard = (scrollInside: boolean) => {
    if (!activeTeam) {
      return (
        <View
          style={{
            flex: scrollInside ? 1 : undefined,
            borderRadius: RADIUS.card,
            backgroundColor: COLORS.surface,
            borderWidth: 1,
            borderColor: COLORS.line,
            padding: 16,
          }}
        >
          <Text style={{ fontFamily: FONT.body500, fontSize: 14, color: COLORS.muted }}>
            Nenhum time disponível.
          </Text>
        </View>
      );
    }

    const detailBody = (
      <View style={{ gap: 12 }}>
        {/* Cabeçalho do time */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingBottom: 10,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.line,
          }}
        >
          <TricodePill
            teamId={activeTeam.teamId}
            code={activeTeam.code}
            endYear={endYear}
            width={48}
            height={30}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: landscape ? 18 : 21,
                lineHeight: landscape ? 20 : 24,
                color: COLORS.text,
                textTransform: 'uppercase',
              }}
            >
              {activeTeam.fullName}
            </Text>
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 13,
                color: COLORS.textSoft,
              }}
            >
              {activeTeam.record} · {activeTeam.position}º no {activeTeam.conferenceLabel} · Seq.{' '}
              <Text style={{ color: streakColor(activeTeam.streak), fontFamily: FONT.cond800 }}>
                {activeTeam.streakLabel}
              </Text>
              {activeTeam.coachName ? ` · Técnico: ${activeTeam.coachName}` : ''}
            </Text>
          </View>
        </View>

        {/* Elenco */}
        <View style={{ gap: 4 }}>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 0.9,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            {activeTeam.isMyTeam ? 'Seu elenco' : 'Elenco'}
          </Text>
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              color: COLORS.muted,
              marginBottom: 4,
            }}
          >
            {activeTeam.orderNote}
          </Text>
          {activeTeam.roster.map((p, i) => renderRosterRow(p, i, desktop))}
        </View>

        {/* Staff (somente no seu time, somente leitura) */}
        {activeTeam.isMyTeam && activeTeam.staff.length > 0 ? (
          <View
            style={{
              paddingTop: 10,
              borderTopWidth: 1,
              borderTopColor: COLORS.line,
              gap: 8,
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond700,
                fontSize: 13,
                letterSpacing: 0.9,
                color: COLORS.muted,
                textTransform: 'uppercase',
              }}
            >
              Staff do time
            </Text>
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 13,
                lineHeight: 18,
                color: COLORS.muted,
              }}
            >
              Quem cuida do elenco. O preparador físico e o assistente de vestiário pesam em você.
            </Text>
            {activeTeam.staff.map((entry) => (
              <ReadOnlyStaffCard key={entry.role} entry={entry} />
            ))}
          </View>
        ) : null}
      </View>
    );

    return (
      <View
        style={{
          flex: scrollInside ? 1 : undefined,
          minWidth: 0,
          minHeight: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: landscape ? 12 : 16,
        }}
      >
        {scrollInside ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
            {detailBody}
          </ScrollView>
        ) : (
          detailBody
        )}
      </View>
    );
  };

  const renderTeamListSidebar = () => (
    <View
      style={{
        width: desktop ? 248 : narrowLand ? 196 : 220,
        flexShrink: 0,
        minHeight: 0,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: 6,
      }}
    >
      <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
        {teamsList.rows.map((row) => {
          const selected = row.teamId === activeTeam?.teamId;
          return (
            <Pressable
              key={row.teamId}
              accessibilityRole="button"
              accessibilityLabel={`${row.nickname}, ${row.record}, ${row.position}º no ${teamsConf === 'East' ? 'Leste' : 'Oeste'}${row.isMyTeam ? ', seu time' : ''}${selected ? ', selecionado' : ''}`}
              accessibilityState={{ selected }}
              onPress={() => setSelectedTeamId(row.teamId)}
              className="active:opacity-75"
              style={{
                minHeight: LAYOUT.touch,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                paddingHorizontal: 8,
                borderRadius: 9,
                backgroundColor: selected
                  ? COLORS.surface2
                  : row.isMyTeam
                    ? withAlpha(COLORS.good, 0.12)
                    : 'transparent',
                borderWidth: selected ? 1.5 : 0,
                borderColor: selected ? COLORS.good : 'transparent',
              }}
            >
              <TricodePill
                teamId={row.teamId}
                code={row.code}
                endYear={endYear}
                width={38}
                height={22}
              />
              <Text
                style={{
                  flex: 1,
                  fontFamily: selected || row.isMyTeam ? FONT.cond800 : FONT.cond700,
                  fontSize: 14,
                  color: COLORS.text,
                }}
              >
                {row.nickname}
              </Text>
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13.5,
                  color: COLORS.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {row.record}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const renderPortraitTeamPicker = () => (
    <View style={{ gap: 8 }}>
      <ConferenceToggle
        value={teamsConf}
        fullWidth
        onChange={(c) => {
          setTeamsConf(c);
          const rows = conferenceStandings(career, c).rows;
          if (rows.length > 0 && activeTeam?.conference !== c) {
            setSelectedTeamId(mine?.conference === c ? mine.id : rows[0].teamId);
          }
        }}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
      >
        {teamsList.rows.map((row) => {
          const selected = row.teamId === activeTeam?.teamId;
          return (
            <Pressable
              key={row.teamId}
              accessibilityRole="button"
              accessibilityLabel={`${row.nickname}, ${row.record}${row.isMyTeam ? ', seu time' : ''}${selected ? ', selecionado' : ''}`}
              accessibilityState={{ selected }}
              onPress={() => setSelectedTeamId(row.teamId)}
              className="active:opacity-75"
              style={{
                minHeight: LAYOUT.touch,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                paddingHorizontal: 10,
                borderRadius: 10,
                backgroundColor: selected ? COLORS.surface2 : COLORS.surface,
                borderWidth: selected ? 1.5 : 1,
                borderColor: selected
                  ? COLORS.good
                  : row.isMyTeam
                    ? withAlpha(COLORS.good, 0.45)
                    : COLORS.line,
              }}
            >
              <TricodePill
                teamId={row.teamId}
                code={row.code}
                endYear={endYear}
                width={38}
                height={22}
              />
              <Text
                style={{
                  fontFamily: selected ? FONT.cond800 : FONT.cond700,
                  fontSize: 14,
                  color: COLORS.text,
                }}
              >
                {row.nickname}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Layout Deitado (832x384 e 740x360): sem rolar a página           */
  /* ---------------------------------------------------------------- */
  if (landscape) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        {/* Remounted per tab: a reused list kept the scroll of the tab before. */}
        <View
          key={subTab}
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            paddingTop: narrowLand ? 6 : 8,
            paddingBottom: Math.max(8, insets.bottom),
            paddingLeft: 10,
            paddingRight: 12,
          }}
        >
          {subTab === 'tabela' ? (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
              {renderStandingsCard(true)}
              {renderNewsCard(true)}
            </View>
          ) : subTab === 'premios' ? (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 7 }}>
                {renderAwardSelector()}
                {renderAwardCard(true)}
              </View>
              {renderLeadersAndRanksColumn(true)}
            </View>
          ) : subTab === 'jogos' ? (
            renderGamesTab(true)
          ) : (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
              {renderTeamListSidebar()}
              {renderTeamDetailCard(true)}
            </View>
          )}
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout PC (1366x768, até ~1120 px)                               */
  /* ---------------------------------------------------------------- */
  if (desktop) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        {/* Remounted per tab: a reused list kept the scroll of the tab before. */}
        <View
          key={subTab}
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            maxWidth: 1120,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingVertical: 16,
          }}
        >
          {subTab === 'tabela' ? (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 16 }}>
              {renderStandingsCard(true)}
              {renderNewsCard(false)}
            </View>
          ) : subTab === 'premios' ? (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 16 }}>
              <View style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 12 }}>
                {renderAwardSelector()}
                {renderAwardCard(true)}
              </View>
              {renderLeadersAndRanksColumn(false)}
            </View>
          ) : subTab === 'jogos' ? (
            renderGamesTab(true)
          ) : (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 16 }}>
              {renderTeamListSidebar()}
              {renderTeamDetailCard(true)}
            </View>
          )}
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout Em pé (384x832): blocos empilhados, rolagem normal        */
  /* ---------------------------------------------------------------- */
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
      {topBar}
      <ScrollView
        key={subTab}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 12,
          paddingTop: 12,
          paddingBottom: 24,
          gap: 12,
        }}
        showsVerticalScrollIndicator={false}
      >
        {subTab === 'tabela' ? (
          <>
            <ConferenceToggle
              value={standingsConf}
              onChange={setStandingsConf}
              fullWidth
            />
            {renderStandingsCard(false)}
            {renderNewsCard(false)}
          </>
        ) : subTab === 'premios' ? (
          <>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, color: COLORS.muted }}>
              {progressLabel}
            </Text>
            {renderAwardSelector()}
            {renderAwardCard(false)}
            {renderLeadersAndRanksColumn(false)}
          </>
        ) : subTab === 'jogos' ? (
          renderGamesTab(false)
        ) : (
          <>
            {renderPortraitTeamPicker()}
            {renderTeamDetailCard(false)}
          </>
        )}
      </ScrollView>
    </View>
  );
};

export default CareerLeagueTab;
