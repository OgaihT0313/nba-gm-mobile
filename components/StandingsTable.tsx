import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Team, ScheduleGame } from '../types';
import { getTeamNickname, getTeamAccent } from '../constants';
import { sortStandings } from '../services/scheduleService';
import { playoffFormatFor, seedCuts } from '../src/eraYear';
import { currentEraYear } from '../src/eraIdentity';
import { recentForm } from '../services/formService';
import { COLORS, FONT, withAlpha } from '../src/theme/tokens';
import { TeamBadge } from './ui/kit';
import { Hover } from './desktop/kit';
import { useDesktop } from './desktop/useDesktop';
import { useLeague } from './LeagueContext';

// Design 4a ("Transmissão"). 36px rows: seed · tricode badge · name · W–L ·
// point differential · last five as tiny bars. Every row opens TeamDetail (or
// Meu Time for your own franchise) via LeagueContext.

interface StandingsTableProps {
  teams: Team[];
  conference: 'East' | 'West';
  schedule?: ScheduleGame[];
  userTeamId?: string;
  /** Rival team ids to tag inline (replaces the old standalone TeamsList tags). */
  rivalIds?: string[];
  /** Cap the rows shown (the season screen doesn't need all 15). */
  limit?: number;
  /** Only the user's neighbors: this many rows above and below him (the season
   *  screen's summary; the full table lives in Liga). Wins over `limit`. */
  around?: number;
  /** Row height: 36 by default, 42 on the PC standings page. */
  rowHeight?: number;
}

const StandingsTable: React.FC<StandingsTableProps> = ({
  teams, conference, schedule, userTeamId, rivalIds = [], limit, around, rowHeight = 36,
}) => {
  const desktop = useDesktop();
  const league = useLeague();
  const confTeams = teams.filter((t) => t.conference === conference);
  const hasGames = confTeams.some((t) => (t.wins || 0) + (t.losses || 0) > 0);
  const cuts = seedCuts(playoffFormatFor(currentEraYear()));

  const ranked = hasGames
    ? schedule
      ? sortStandings(confTeams, schedule)
      : [...confTeams].sort((a, b) => (b.wins || 0) - (a.wins || 0))
    : [...confTeams].sort((a, b) => a.powerRank - b.powerRank);

  let rows = ranked;
  const userIndex = ranked.findIndex((t) => t.id === userTeamId);
  if (around !== undefined && userIndex >= 0) {
    const span = around * 2 + 1;
    const start = Math.max(0, Math.min(userIndex - around, ranked.length - span));
    rows = ranked.slice(start, start + span);
  } else if (limit && ranked.length > limit) {
    const head = ranked.slice(0, limit);
    const userRow = ranked.find((t) => t.id === userTeamId);
    rows = userRow && !head.includes(userRow) ? [...head, userRow] : head;
  }

  return (
    <View>
      {!hasGames ? (
        <Text style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim, paddingBottom: 8 }}>
          Temporada ainda não começou — ordenado por força do elenco.
        </Text>
      ) : null}

      <View className="flex-row items-center" style={{ height: 28, gap: 8, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
        <View style={{ width: 18 }} />
        <Head style={{ flex: 1 }}>Time</Head>
        <Head style={{ width: 46, textAlign: 'right' }}>V–D</Head>
        <Head style={{ width: 32, textAlign: 'right' }}>Dif</Head>
        {schedule ? <Head style={{ width: 50, textAlign: 'right' }}>Últ. 5</Head> : null}
      </View>

      {rows.map((t) => {
        const seed = ranked.indexOf(t) + 1;
        const wins = t.wins || 0;
        const losses = t.losses || 0;
        const isUser = t.id === userTeamId;
        const isRivalTeam = !isUser && rivalIds.includes(t.id);
        const diff = t.stats ? (t.stats.ppg ?? 0) - (t.stats.oppg ?? 0) : 0;
        const seedColor = !hasGames ? COLORS.dim : seed <= cuts.direct ? COLORS.text : cuts.playIn && seed <= cuts.playIn ? COLORS.muted : COLORS.faint;
        const cut = hasGames && seed === cuts.direct ? COLORS.text : hasGames && seed === cuts.playIn ? '#4A4950' : COLORS.line;
        const last5 = schedule ? recentForm(schedule, t.id, 5) : [];
        const onOpen = league?.openTeam ? () => league.openTeam!(t.id) : undefined;

        const rowStyle = {
          flexDirection: 'row' as const,
          alignItems: 'center' as const,
          height: rowHeight,
          gap: 8,
          paddingHorizontal: 2,
          borderBottomWidth: cut === COLORS.line ? 1 : 2,
          borderBottomColor: cut,
          backgroundColor: isUser ? withAlpha(getTeamAccent(t.id).primary, 0.22) : 'transparent',
        };

        const inner = (
          <>
            <Text style={{ width: 18, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 13, color: seedColor }}>{seed}</Text>
            <TeamBadge teamId={t.id} width={30} height={20} />
            <View className="flex-row items-center" style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: FONT.cond600, fontSize: 14.5, color: COLORS.text }}>
                {getTeamNickname(t)}
              </Text>
              {isRivalTeam ? (
                <Text style={{ fontFamily: FONT.cond700, fontSize: 9.5, letterSpacing: 0.7, color: COLORS.west, textTransform: 'uppercase' }}>Rival</Text>
              ) : t.tanking && !isUser ? (
                <Text style={{ fontFamily: FONT.cond700, fontSize: 9.5, letterSpacing: 0.7, color: COLORS.warn, textTransform: 'uppercase' }}>Loteria</Text>
              ) : null}
            </View>
            <Text style={{ width: 46, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
              {wins}–{losses}
            </Text>
            <Text style={{ width: 32, textAlign: 'right', fontFamily: FONT.cond600, fontSize: 12.5, color: diff > 0 ? COLORS.good : diff < 0 ? COLORS.bad : COLORS.dim }}>
              {!hasGames ? '—' : `${diff > 0 ? '+' : ''}${diff.toFixed(1)}`}
            </Text>
            {schedule ? (
              <View className="flex-row justify-end" style={{ width: 50, gap: 2 }}>
                {last5.map((g, i) => (
                  <View key={i} style={{ width: 8, height: 12, borderRadius: 2, backgroundColor: g.won ? COLORS.good : COLORS.bad }} />
                ))}
              </View>
            ) : null}
          </>
        );

        if (!onOpen) {
          return <View key={t.id} style={rowStyle}>{inner}</View>;
        }
        return desktop ? (
          <Hover key={t.id} onPress={onOpen} accessibilityLabel={getTeamNickname(t)} style={rowStyle}>
            {inner}
          </Hover>
        ) : (
          <Pressable key={t.id} accessibilityRole="button" accessibilityLabel={getTeamNickname(t)} onPress={onOpen} className="active:opacity-70" style={rowStyle}>
            {inner}
          </Pressable>
        );
      })}

      {hasGames ? (
        <View className="flex-row" style={{ gap: 14, paddingTop: 10 }}>
          <Legend color={COLORS.text} label="Playoffs" />
          {cuts.playIn ? <Legend color="#4A4950" label="Play-in" /> : null}
        </View>
      ) : null}
    </View>
  );
};

const Head: React.FC<{ children: React.ReactNode; style?: object }> = ({ children, style }) => (
  <Text style={[{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.3, color: COLORS.faint, textTransform: 'uppercase' }, style]}>
    {children}
  </Text>
);

const Legend: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <View className="flex-row items-center" style={{ gap: 5 }}>
    <View style={{ width: 10, height: 2, backgroundColor: color }} />
    <Text style={{ fontFamily: FONT.body600, fontSize: 11.5, color: COLORS.dim }}>{label}</Text>
  </View>
);

export default React.memo(StandingsTable);
