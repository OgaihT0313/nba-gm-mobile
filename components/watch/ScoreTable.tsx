import React from 'react';
import { View, Text, type StyleProp, type ViewStyle } from 'react-native';

import type { Team } from '../../types';
import { getTeamAccent, getTeamTricode } from '../../constants';
import type { CourtSide } from '../../services/watchDirector';
import type { PeriodEntry } from '../../services/watchBox';
import { COLORS, FONT, onAccent, withAlpha } from '../../src/theme/tokens';

/**
 * Shared right-panel width for landscape HUD and Court3D's horizontal inset,
 * keeping the camera's visual center aligned with the open portion of the court
 * across 740x360, 832x384, and 915x412.
 */
export const landscapePanelWidth = (
  windowWidth: number,
  padL: number,
  phase: 'huddle' | 'live' | 'final',
  huddleTab: 'play' | 'lineup',
  career: boolean,
  decider: boolean,
): number => {
  if (phase === 'live') return 0;
  if (phase === 'final') return Math.min(366, Math.round(windowWidth * 0.5));
  if (career) return Math.min(390, Math.round(windowWidth * 0.52));
  if (huddleTab === 'lineup') return Math.min(516, Math.max(420, windowWidth - padL - 250));
  if (decider) return Math.min(430, Math.round(windowWidth * 0.56));
  return Math.min(390, Math.round(windowWidth * 0.52));
};

export const TeamTag: React.FC<{ team: Team; style?: StyleProp<ViewStyle> }> = ({ team, style }) => {
  const bg = getTeamAccent(team.id).primary;
  return (
    <View
      style={[
        {
          minWidth: 44,
          height: 24,
          paddingHorizontal: 6,
          borderRadius: 5,
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{ fontFamily: FONT.cond800, fontSize: 13, color: onAccent(bg), letterSpacing: 0.4 }}
      >
        {getTeamTricode(team)}
      </Text>
    </View>
  );
};

interface ScoreBarProps {
  home: Team;
  away: Team;
  score: { home: number; away: number };
  userSide: CourtSide;
  centerLabel: string;
  width: number;
  style?: StyleProp<ViewStyle>;
}

/** Compact 44px broadcast scoreboard with a 4px light stripe under the user's team block. */
export const ScoreBar: React.FC<ScoreBarProps> = ({
  home, away, score, userSide, centerLabel, width, style,
}) => {
  const homeBg = getTeamAccent(home.id).primary;
  const awayBg = getTeamAccent(away.id).primary;
  const compact = width < 290;
  const blockW = compact ? 44 : 52;
  const scoreW = compact ? 40 : 50;
  const scoreSize = compact ? 23 : 26;

  return (
    <View
      accessibilityLabel={`${getTeamTricode(home)} ${score.home}, ${getTeamTricode(away)} ${score.away}, ${centerLabel}`}
      style={[
        {
          width,
          height: 44,
          borderRadius: 12,
          overflow: 'hidden',
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: withAlpha(COLORS.bg, 0.88),
        },
        style,
      ]}
    >
      <View
        style={{
          width: blockW,
          alignSelf: 'stretch',
          backgroundColor: homeBg,
          borderBottomWidth: 4,
          borderBottomColor: userSide === 'home' ? COLORS.text : homeBg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: compact ? 15 : 17, color: onAccent(homeBg) }}>
          {getTeamTricode(home)}
        </Text>
      </View>

      <View style={{ width: scoreW, alignItems: 'center', justifyContent: 'center' }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={{
            fontFamily: FONT.cond800,
            fontSize: scoreSize,
            color: score.home >= score.away ? COLORS.text : COLORS.textSoft,
            fontVariant: ['tabular-nums'],
          }}
        >
          {score.home}
        </Text>
      </View>

      <View
        style={{
          flex: 1,
          minWidth: 0,
          alignSelf: 'stretch',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 4,
          borderLeftWidth: 1,
          borderRightWidth: 1,
          borderColor: COLORS.ghostBorder,
        }}
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
          style={{ fontFamily: FONT.cond800, fontSize: compact ? 14 : 16, color: COLORS.text }}
        >
          {centerLabel}
        </Text>
      </View>

      <View style={{ width: scoreW, alignItems: 'center', justifyContent: 'center' }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={{
            fontFamily: FONT.cond800,
            fontSize: scoreSize,
            color: score.away >= score.home ? COLORS.text : COLORS.textSoft,
            fontVariant: ['tabular-nums'],
          }}
        >
          {score.away}
        </Text>
      </View>

      <View
        style={{
          width: blockW,
          alignSelf: 'stretch',
          backgroundColor: awayBg,
          borderBottomWidth: 4,
          borderBottomColor: userSide === 'away' ? COLORS.text : awayBg,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: compact ? 15 : 17, color: onAccent(awayBg) }}>
          {getTeamTricode(away)}
        </Text>
      </View>
    </View>
  );
};

interface PeriodTableProps {
  home: Team;
  away: Team;
  periods: PeriodEntry[];
  total: { home: number; away: number };
}

/** Per-period line score; OT columns (P1, P2...) flex and shrink cleanly without clipping. */
export const PeriodTable: React.FC<PeriodTableProps> = ({ home, away, periods, total }) => {
  const many = periods.length > 4;
  const numSize = periods.length >= 7 ? 13 : many ? 15 : 17;
  const totalW = many ? 38 : 44;

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: 48 }} />
        {periods.map((p) => (
          <Text
            key={p.quarter}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={{
              flex: 1,
              textAlign: 'center',
              fontFamily: FONT.cond700,
              fontSize: 13,
              color: COLORS.textSoft,
            }}
          >
            {p.label}
          </Text>
        ))}
        <Text style={{ width: totalW, textAlign: 'center', fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft }}>
          Total
        </Text>
      </View>

      {([
        { team: home, key: 'home' as const, tot: total.home },
        { team: away, key: 'away' as const, tot: total.away },
      ]).map(({ team, key, tot }) => (
        <View key={key} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 2 }}>
          <View style={{ width: 48 }}>
            <TeamTag team={team} />
          </View>
          {periods.map((p) => (
            <Text
              key={p.quarter}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={{
                flex: 1,
                textAlign: 'center',
                fontFamily: FONT.cond600,
                fontSize: numSize,
                color: COLORS.textSoft,
                fontVariant: ['tabular-nums'],
              }}
            >
              {p[key]}
            </Text>
          ))}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={{
              width: totalW,
              textAlign: 'center',
              fontFamily: FONT.cond800,
              fontSize: 20,
              color: COLORS.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {tot}
          </Text>
        </View>
      ))}
    </View>
  );
};
