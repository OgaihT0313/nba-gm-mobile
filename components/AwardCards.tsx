import React from 'react';
import { View, Text, Pressable } from 'react-native';

import { getTeamAccent, getTeamNickname } from '../constants';
import { Player, Team } from '../types';
import { COLORS, FONT, LAYOUT, visibleTeamColor } from '../src/theme/tokens';
import { Panel, TeamBadge } from './ui/kit';
import { useLeague } from './LeagueContext';
import PlayerPhoto from './ui/PlayerPhoto';
import { useLandscape } from './ui/useLandscape';

// The award cards in the "Transmissão" register: flat surface, a colored stroke
// on the left, condensed caps. Gold is the system's trophy color and appears
// nowhere else, so a regular-season award reads gold while a playoff-run award
// can take the winner's franchise color (`themed`).

interface AwardCardProps {
  title: string;
  winnerId: string;
  players: { [key: string]: Player };
  // The season's LIVE team rosters, not the static preseason data — a winner
  // may have been traded/waived/re-signed since the roster snapshot was taken,
  // and the badge must reflect who they play for now. Confirmed bug: MVP shown
  // with their original team after a mid-season trade.
  teams: Team[];
  /** Use the winner's team colors instead of trophy-gold — for playoff-run awards. */
  themed?: boolean;
}

const Kicker: React.FC<{ color: string; landscape?: boolean; children: React.ReactNode }> = ({ color, landscape, children }) => (
  <Text style={{ fontFamily: FONT.cond700, fontSize: landscape ? 12 : 11, letterSpacing: 1.5, color, textTransform: 'uppercase' }}>{children}</Text>
);

const Headshot: React.FC<{ p: Player; size: number }> = ({ p, size }) => (
  <PlayerPhoto
    player={p}
    style={{ width: size, height: size, borderRadius: 12, backgroundColor: COLORS.surface2 }}
    contentFit="cover"
    contentPosition="top"
  />
);

export const AwardCard: React.FC<AwardCardProps> = ({ title, winnerId, players, teams, themed }) => {
  const league = useLeague();
  const landscape = useLandscape();
  const p = players[winnerId];
  const t = teams.find((team) => team.roster.includes(winnerId) || team.sixthMan === winnerId);
  const tint = themed && t ? (({ primary, secondary }) => visibleTeamColor(primary, secondary))(getTeamAccent(t.id)) : COLORS.gold;
  if (!p) return null;

  const stats = p.seasonStats && p.seasonStats.gp > 0
    ? ([['PTS', p.seasonStats.ppg.toFixed(1)], ['REB', p.seasonStats.rpg.toFixed(1)], ['AST', p.seasonStats.apg.toFixed(1)]] as [string, string][])
    : ([['OVR', String(p.ovr)], ['OFF', String(p.off)], ['DEF', String(p.def)]] as [string, string][]);

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={p.name} onPress={league?.openPlayer ? () => league.openPlayer!(p.id) : undefined} disabled={!league?.openPlayer} className="active:opacity-80" style={landscape ? { minHeight: LAYOUT.touch } : undefined}>
    <Panel bar={tint} padding={landscape ? 12 : 14} radius={landscape ? 14 : undefined}>
      <Kicker color={tint} landscape={landscape}>{title}</Kicker>

      <View className="flex-row items-center" style={{ gap: 12, marginTop: landscape ? 8 : 10 }}>
        <Headshot p={p} size={landscape ? 46 : 52} />
        <View style={landscape ? { flex: 1, minWidth: 0, gap: 4 } : { flex: 1, gap: 4 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: landscape ? 19 : 21, lineHeight: landscape ? 21 : 22, color: COLORS.text, textTransform: 'uppercase' }}>{p.name}</Text>
          {t ? (
            <View className="flex-row items-center" style={{ gap: 6 }}>
              <TeamBadge teamId={t.id} />
              <Text
                numberOfLines={landscape ? 1 : undefined}
                style={landscape
                  ? { flex: 1, minWidth: 0, fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.muted }
                  : { fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.muted }}
              >
                {getTeamNickname(t)}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      <View className="flex-row" style={{ gap: 22, marginTop: landscape ? 10 : 12, paddingTop: landscape ? 8 : 10, borderTopWidth: 1, borderTopColor: COLORS.line }}>
        {stats.map(([label, val], i) => (
          <View key={label}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: landscape ? 19 : 20, lineHeight: landscape ? 20 : 21, color: i === 0 ? tint : COLORS.text, fontVariant: landscape ? ['tabular-nums'] : undefined }}>{val}</Text>
            <Text style={{ fontFamily: FONT.cond700, fontSize: landscape ? 12 : 10.5, letterSpacing: 1.3, color: COLORS.dim }}>{label}</Text>
          </View>
        ))}
      </View>
    </Panel>
    </Pressable>
  );
};

interface FinalsAwardCardProps {
  title: string;
  pId?: string;
  players: { [key: string]: Player };
  subtitle?: string;
  accentColor?: string;
  fill?: string;
  metaColor?: string;
}

/** The Finals MVP, in the champion screen's gold register. */
export const FinalsAwardCard: React.FC<FinalsAwardCardProps> = ({
  title, pId, players, subtitle = 'Campeão da NBA', accentColor = COLORS.gold, fill, metaColor,
}) => {
  const league = useLeague();
  const landscape = useLandscape();
  const p = pId ? players[pId] : null;
  if (!pId || !p) return null;

  const s = p.seasonStats;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={p.name} onPress={league?.openPlayer ? () => league.openPlayer!(p.id) : undefined} disabled={!league?.openPlayer} className="active:opacity-80" style={landscape ? { minHeight: LAYOUT.touch } : undefined}>
    <Panel bar={accentColor} fill={fill} padding={landscape ? 12 : 16} radius={landscape ? 14 : undefined}>
      <Kicker color={accentColor} landscape={landscape}>{title}</Kicker>
      <View className="flex-row items-center" style={{ gap: 12, marginTop: landscape ? 8 : 10 }}>
        <Headshot p={p} size={landscape ? 46 : 50} />
        <View style={landscape ? { flex: 1, minWidth: 0, gap: 3 } : { flex: 1, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: landscape ? 19 : 21, lineHeight: landscape ? 21 : 22, color: COLORS.text, textTransform: 'uppercase' }}>{p.name}</Text>
          <Text numberOfLines={landscape ? 1 : undefined} style={{ fontFamily: FONT.body500, fontSize: 12.5, color: metaColor ?? COLORS.muted }}>
            {s && s.gp > 0
              ? `${s.ppg.toFixed(1)} pts · ${s.apg.toFixed(1)} ast · ${s.rpg.toFixed(1)} reb`
              : subtitle}
          </Text>
        </View>
      </View>
    </Panel>
    </Pressable>
  );
};

interface ChampionHeroProps {
  team: Team;
  gmTitles?: number;
}

/** Used only outside the champion screen (which paints its own hero). */
export const ChampionHero: React.FC<ChampionHeroProps> = ({ team, gmTitles }) => {
  const landscape = useLandscape();
  return (
    <Panel bar={COLORS.gold} padding={landscape ? 14 : 16}>
      <Kicker color={COLORS.gold} landscape={landscape}>Campeão da NBA</Kicker>
      <View className="flex-row items-center" style={{ gap: 12, marginTop: 10 }}>
        <TeamBadge teamId={team.id} width={52} height={52} />
        <View style={landscape ? { flex: 1, minWidth: 0 } : { flex: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 28, lineHeight: 28, color: COLORS.text, textTransform: 'uppercase' }}>{getTeamNickname(team)}</Text>
          {typeof gmTitles === 'number' ? (
            <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.2, color: COLORS.gold, marginTop: 3, textTransform: 'uppercase' }}>
              Seu {gmTitles}º título como GM
            </Text>
          ) : null}
        </View>
      </View>
    </Panel>
  );
};
