import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Player, Team } from '../types';
import { COLORS, FONT, LAYOUT, ovrColor } from '../src/theme/tokens';
import { SectionLabel, TeamBadge } from './ui/kit';
import { useLeague } from './LeagueContext';
import { useLandscape } from './ui/useLandscape';

type PlayerMap = { [key: string]: Player };

const TEAM_LABELS = ['1º Time', '2º Time', '3º Time'];
// Gold, then the neutral ramp: gold is the trophy color, and only the first
// team is a trophy.
// A function, not a constant: COLORS changes with the light/dark mode.
const teamTones = () => [COLORS.gold, COLORS.textSoft, COLORS.muted];

const Row: React.FC<{ id: string; players: PlayerMap; leagueTeams: Team[]; last: boolean; gold?: boolean }> = ({ id, players, leagueTeams, last, gold }) => {
  const league = useLeague();
  const landscape = useLandscape();
  const p = players[id];
  if (!p) return null;
  // LIVE rosters — a static import would show a traded All-NBA honoree's
  // original team instead of who they actually played for. Same class of bug
  // as AwardCard.
  const t = leagueTeams.find((tm) => tm.roster.includes(id));
  const s = p.seasonStats;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.name}
      onPress={league?.openPlayer ? () => league.openPlayer!(p.id) : undefined}
      disabled={!league?.openPlayer}
      className="flex-row items-center active:opacity-70"
      style={{
        gap: 10,
        minHeight: landscape ? LAYOUT.touch : undefined,
        paddingVertical: landscape ? 6 : 9,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: landscape && gold ? COLORS.goldLine : COLORS.line,
      }}
    >
      {t ? <TeamBadge teamId={t.id} /> : <View style={{ width: 30 }} />}
      <View style={landscape ? { flex: 1, minWidth: 0 } : { flex: 1 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}>{p.name}</Text>
        {s && s.gp > 0 ? (
          <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: landscape && gold ? COLORS.goldMeta : COLORS.dim }}>
            {s.ppg.toFixed(1)} pts · {s.rpg.toFixed(1)} reb · {s.apg.toFixed(1)} ast
          </Text>
        ) : null}
      </View>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: ovrColor(p.ovr), fontVariant: landscape ? ['tabular-nums'] : undefined }}>{p.ovr}</Text>
    </Pressable>
  );
};

/** `columns`: the three teams side by side (PC). */
const AllNbaTeams: React.FC<{ teams: string[][]; players: PlayerMap; leagueTeams: Team[]; columns?: boolean; gold?: boolean }> = ({ teams, players, leagueTeams, columns, gold }) => {
  const landscape = useLandscape();
  const useGold = landscape && gold;
  return (
    <View style={{ gap: 10 }}>
      <SectionLabel color={useGold ? COLORS.goldMeta : undefined}>All-NBA</SectionLabel>
      <View style={{ flexDirection: columns ? 'row' : 'column', gap: 10 }}>
        {teams.map((team, i) => (
          <View
            key={i}
            style={{
              flex: columns ? 1 : undefined,
              minWidth: landscape ? 0 : undefined,
              backgroundColor: useGold ? COLORS.goldPanel : COLORS.surface,
              borderRadius: landscape ? 14 : 16,
              paddingHorizontal: 14,
              paddingTop: 12,
              paddingBottom: 4,
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond700,
                fontSize: landscape ? 12 : 11,
                letterSpacing: 1.5,
                color: teamTones()[i] ?? COLORS.muted,
                textTransform: 'uppercase',
              }}
            >
              {TEAM_LABELS[i] ?? `${i + 1}º Time`}
            </Text>
            {team.map((id, j) => (
              <Row key={id} id={id} players={players} leagueTeams={leagueTeams} last={j === team.length - 1} gold={gold} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
};

export default AllNbaTeams;
