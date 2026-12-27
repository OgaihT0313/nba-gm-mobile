import React, { useState } from 'react';
import { View, Text, Dimensions, Pressable } from 'react-native';

import { PlayoffState, PlayoffSeries, PlayInBracket, Team } from '../types';
import { getTeamAccent, tricodeOf, getTeamNickname } from '../constants';
import { COLORS, FONT, withAlpha } from '../src/theme/tokens';
import { SectionLabel, FilterRow, TeamBadge, Name, BodyText } from './ui/kit';
import Trophy from './Trophy';
import { useDesktop } from './desktop/useDesktop';
import { useLeague } from './LeagueContext';

// Design 1d ("Transmissão"): a real converging bracket, laid out horizontally —
// the West enters from the left, the East from the right, the Finals sit in the
// middle. Geometry from the handoff, drawn on a 366x420 reference area and
// scaled to the measured width (x only; heights stay fixed):
//
//   columns (left x, box width 42; Finals 54 wide)
//     W R1 0 · W R2 54 · W R3 108 · Finals 156 · E R3 216 · E R2 270 · E R1 324
//   vertical centers
//     R1 52/157/262/367 · R2 105/315 · conf final and Finals 210
//
// Connectors are 1px staples (6px out, vertical, 6px in) in the conference's
// line color. Pairs feed in order — round1[0]+[1] → round2[0] and so on, the
// same pairing advanceOneRound in simulationService.ts uses — so the geometry
// mirrors the sim instead of guessing at it.

const REF_W = 366;
const AREA_H = 420;
const BOX_W = 42;
const FIN_W = 54;
const ROW_H = 20;
const TROPHY_H = 56;
// PC (design "PC Playoffs"): the same bracket at ~3x — 1098px wide, 29px
// rows, vertical positions stretched by 1.3.
const MAX_W_BIG = 1098;
const ROW_H_BIG = 29;
const VY_BIG = 1.3;

const COL_X = { wR1: 0, wR2: 54, wR3: 108, fin: 156, eR3: 216, eR2: 270, eR1: 324 } as const;
const Y_R1 = [52, 157, 262, 367];
const Y_R2 = [105, 315];
const Y_MID = 210;

// Seeds 1-6 keep their true regular-season rank; a play-in survivor is
// relabeled 7 or 8 per NBA convention once they reach Round 1.
const seedWithinConference = (conf: PlayoffState['east'], teamId: string): number => {
  const topSixIndex = conf.initialSeeds.slice(0, 6).findIndex((t) => t.id === teamId);
  if (topSixIndex !== -1) return topSixIndex + 1;
  if (conf.playIn?.sevenEight.w?.id === teamId) return 7;
  if (conf.playIn?.finalSeed.w?.id === teamId) return 8;
  const rawIndex = conf.initialSeeds.findIndex((t) => t.id === teamId);
  return rawIndex !== -1 ? rawIndex + 1 : -1;
};

/** Series wins, read positionally: `s` is always "m[0]wins-m[1]wins". */
export const seriesWins = (s: PlayoffSeries): [number, number] => {
  const parts = s.s ? s.s.split('-').map(Number) : [0, 0];
  return [parts[0] || 0, parts[1] || 0];
};

/** One series: two rows — seed · tricode · wins. */
const Box: React.FC<{
  series: PlayoffSeries | undefined;
  left: number;
  centerY: number;
  width: number;
  color: string;
  seed: (teamId: string) => number | string;
  userTeamId?: string;
  live?: boolean;
  /** PC: 29px rows with seed, tricode AND nickname. */
  big?: boolean;
  /** Compact landscape override: custom row height and optional nickname visibility. */
  rowHeight?: number;
  compact?: boolean;
  showNickname?: boolean;
}> = ({ series, left, centerY, width, color, seed, userTeamId, live, big, rowHeight, compact, showNickname }) => {
  const rowH = rowHeight ?? (big ? ROW_H_BIG : ROW_H);
  const boxH = rowH * 2;
  const [a, b] = series?.m ?? [null, null];
  const [wa, wb] = series ? seriesWins(series) : [0, 0];
  const decided = !!series?.w;
  const mine = !!userTeamId && (a?.id === userTeamId || b?.id === userTeamId);
  const playing = !!(a && b) && !decided;
  const outline = live
    ? COLORS.bad
    : mine
      ? getTeamAccent(userTeamId).primary
      : playing
        ? (compact ? COLORS.dim : '#3A3A40')
        : COLORS.lineStrong;

  const league = useLeague();
  const openTeam = league?.openTeam;
  const wideCompact = !!compact && width >= 56;
  const withNick = !!big || !!showNickname;

  const Row: React.FC<{ team: Team | null; wins: number; top: boolean }> = ({ team, wins, top }) => {
    if (!team) {
      return (
        <View className="flex-row items-center justify-center" style={{ height: rowH, opacity: 0.45, borderTopWidth: top ? 0 : 1, borderTopColor: COLORS.line }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: big ? 11.5 : compact ? 10 : 9, color: COLORS.dim }}>{series?.bye ? 'folga' : '—'}</Text>
        </View>
      );
    }
    const won = decided && series?.w?.id === team.id;
    const lost = decided && !won;
    const isUser = team.id === userTeamId;
    const seedFontSize = big ? 11 : compact ? (wideCompact ? 10 : 9) : 8.5;
    const codeFontSize = big ? 14 : compact ? (wideCompact ? 12 : 11) : 11;
    const winsFontSize = big ? 16 : compact ? (wideCompact ? 13 : 11.5) : 12;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${getTeamNickname(team)}${a && b ? `, ${wins} vitórias` : ''}`}
        onPress={openTeam ? () => openTeam(team.id) : undefined}
        disabled={!openTeam}
        className="flex-row items-center active:opacity-70"
        style={{
          height: rowH,
          paddingLeft: big ? 8 : compact ? (withNick ? 6 : 3) : 2,
          paddingRight: big ? 8 : compact ? (withNick ? 6 : 3) : 3,
          gap: big ? 6 : compact ? (withNick ? 5 : 2) : 1.5,
          opacity: lost ? 0.38 : 1,
          backgroundColor: isUser ? withAlpha(getTeamAccent(team.id).primary, 0.32) : 'transparent',
          borderTopWidth: top ? 0 : 1,
          borderTopColor: COLORS.line,
        }}
      >
        <Text style={{ fontFamily: FONT.cond600, fontSize: seedFontSize, color: COLORS.dim, minWidth: big ? 10 : compact ? 7 : 5 }}>{seed(team.id)}</Text>
        {/* Never ellipsized: a tricode is three letters, and "N…" names nobody. */}
        <Text style={{ flex: withNick ? 0 : 1, fontFamily: FONT.cond800, fontSize: codeFontSize, letterSpacing: -0.2, color: COLORS.text }}>
          {tricodeOf(team.id)}
        </Text>
        {withNick ? (
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond600, fontSize: big ? 13 : 12, color: COLORS.muted }}>{getTeamNickname(team)}</Text>
        ) : null}
        <Text style={{ fontFamily: FONT.cond800, fontSize: winsFontSize, color: won ? color : COLORS.textSoft, fontVariant: ['tabular-nums'] }}>
          {a && b ? wins : ''}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      style={{
        position: 'absolute', left, top: centerY - boxH / 2, width, height: boxH,
        backgroundColor: COLORS.surface, borderRadius: big ? 9 : compact ? 6 : 7, borderWidth: 1, borderColor: outline, overflow: 'hidden',
      }}
    >
      <Row team={a} wins={wa} top />
      <Row team={b} wins={wb} top={false} />
    </View>
  );
};

/** 1px staple from two source boxes (at y1, y2) into one target (at yT). */
const Staple: React.FC<{ fromX: number; dir: 1 | -1; y1: number; y2: number; yT: number; toX: number; color: string; arm?: number }> = ({
  fromX, dir, y1, y2, yT, toX, color, arm = 6,
}) => {
  const midX = fromX + dir * arm;
  const line = { position: 'absolute' as const, backgroundColor: color };
  const xMin = Math.min(fromX, midX);
  return (
    <>
      <View style={[line, { left: xMin, top: y1, width: arm, height: 1 }]} />
      <View style={[line, { left: xMin, top: y2, width: arm, height: 1 }]} />
      <View style={[line, { left: midX, top: Math.min(y1, y2), width: 1, height: Math.abs(y2 - y1) + 1 }]} />
      <View style={[line, { left: Math.min(midX, toX), top: yT, width: Math.abs(toX - midX), height: 1 }]} />
    </>
  );
};

const PlayInColumn: React.FC<{
  label: string;
  color: string;
  playIn: PlayInBracket;
  conf: PlayoffState['east'];
  userTeamId?: string;
  width: number;
  big?: boolean;
  compact?: boolean;
  rowHeight?: number;
}> = ({ label, color, playIn, conf, userTeamId, width, big, compact, rowHeight }) => {
  const effectiveRowH = rowHeight ?? (big ? ROW_H_BIG : ROW_H);
  const boxH = effectiveRowH * 2;
  const seed = (id: string) => {
    const i = conf.initialSeeds.findIndex((t) => t.id === id);
    return i !== -1 ? i + 1 : '?';
  };
  const boxW = width;
  const games: [string, PlayoffSeries][] = [
    ['7 × 8', playIn.sevenEight],
    ['9 × 10', playIn.nineTen],
    ['Decisão', playIn.finalSeed],
  ];
  return (
    <View style={{ flex: 1, gap: compact ? 5 : 8 }}>
      <SectionLabel color={color}>{label}</SectionLabel>
      {games.map(([title, s]) => (
        <View key={title} style={{ gap: compact ? 2 : 4 }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: compact ? 12 : 10.5, letterSpacing: 1, color: COLORS.dim, textTransform: 'uppercase' }}>{title}</Text>
          <View style={{ height: boxH }}>
            <Box
              series={s}
              left={0}
              centerY={boxH / 2}
              width={boxW}
              color={color}
              seed={seed}
              userTeamId={userTeamId}
              big={big}
              compact={compact}
              rowHeight={effectiveRowH}
              showNickname={compact && boxW >= 155}
            />
          </View>
        </View>
      ))}
    </View>
  );
};


/**
 * Phone: the 366px graphic shrank tricodes to 11px and seeds to 8.5px. On a
 * phone the bracket reads as lists instead — one conference (or the Finals)
 * at a time, a round per section, each series a card with full names.
 */
const SeriesCard: React.FC<{ series: PlayoffSeries; seed: (id: string) => number | string; color: string; userTeamId?: string; live?: boolean }> = ({
  series, seed, color, userTeamId, live,
}) => {
  const league = useLeague();
  const [wa, wb] = seriesWins(series);
  const decided = !!series.w;
  const mine = !!userTeamId && series.m.some((t) => t?.id === userTeamId);
  const outline = live ? COLORS.bad : mine ? getTeamAccent(userTeamId!).primary : COLORS.line;
  return (
    <View style={{ backgroundColor: COLORS.surface, borderRadius: 12, borderWidth: 1, borderColor: outline, overflow: 'hidden' }}>
      {series.m.map((team, i) => {
        if (!team) {
          return (
            <View key={i} style={{ height: 44, justifyContent: 'center', paddingHorizontal: 12, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft }}>
              <BodyText size={13} color={COLORS.dim}>{series.bye ? 'Folga' : 'A definir'}</BodyText>
            </View>
          );
        }
        const won = decided && series.w!.id === team.id;
        const lost = decided && !won;
        const wins = i === 0 ? wa : wb;
        return (
          <Pressable
            key={team.id}
            accessibilityRole="button"
            accessibilityLabel={`${getTeamNickname(team)}, ${wins} vitórias`}
            onPress={league?.openTeam ? () => league.openTeam!(team.id) : undefined}
            disabled={!league?.openTeam}
            className="flex-row items-center active:opacity-70"
            style={{
              height: 44, gap: 10, paddingHorizontal: 12, opacity: lost ? 0.45 : 1,
              backgroundColor: team.id === userTeamId ? withAlpha(getTeamAccent(team.id).primary, 0.22) : 'transparent',
              borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft,
            }}
          >
            <Text style={{ width: 16, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 13, color: COLORS.dim }}>{seed(team.id)}</Text>
            <TeamBadge teamId={team.id} width={30} height={20} />
            <Name size={15} style={{ flex: 1 }}>{getTeamNickname(team)}</Name>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: won ? color : COLORS.textSoft, fontVariant: ['tabular-nums'] }}>
              {series.m[0] && series.m[1] ? wins : ''}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const PHONE_ROUNDS = [
  ['round1', '1ª rodada'],
  ['round2', 'Semifinal'],
  ['round3', 'Final da conferência'],
] as const;

const PhoneBracket: React.FC<{ playoffState: PlayoffState; userTeamId?: string }> = ({ playoffState, userTeamId }) => {
  const { east, west, finals, champion, pendingDecider: pending } = playoffState;
  const userConf = userTeamId && seedWithinConference(east, userTeamId) !== -1 ? 'east' : 'west';
  const finalsLive = !!finals && !!finals.m[0] && !!finals.m[1];
  const [view, setView] = useState<'west' | 'east' | 'finals'>(finalsLive ? 'finals' : userConf);
  const finalsSeed = (id: string) => {
    const e = seedWithinConference(east, id);
    return e !== -1 ? e : seedWithinConference(west, id);
  };

  return (
    <View style={{ gap: 12 }}>
      <FilterRow
        items={[{ id: 'west', label: 'Oeste' }, { id: 'east', label: 'Leste' }, { id: 'finals', label: 'Finais' }]}
        value={view}
        onChange={(id) => setView(id as typeof view)}
      />
      {view === 'finals' ? (
        <View style={{ gap: 8 }}>
          <SectionLabel color={COLORS.gold}>Finais da NBA</SectionLabel>
          {finals && (finals.m[0] || finals.m[1]) ? (
            <SeriesCard series={finals} seed={finalsSeed} color={COLORS.gold} userTeamId={userTeamId} live={pending?.scope === 'finals'} />
          ) : (
            <BodyText size={13} color={COLORS.dim}>Os campeões de conferência ainda não saíram.</BodyText>
          )}
          {champion ? (
            <Text style={{ fontFamily: FONT.cond800, fontSize: 15, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
              {getTeamNickname(champion)} campeão
            </Text>
          ) : null}
        </View>
      ) : (
        (() => {
          const conf = view === 'east' ? east : west;
          const color = view === 'east' ? COLORS.east : COLORS.west;
          const seed = (id: string) => {
            const n = seedWithinConference(conf, id);
            return n !== -1 ? n : '';
          };
          return PHONE_ROUNDS.map(([round, label]) => {
            const list = conf.bracket[round].filter((x) => x.m[0] || x.m[1]);
            return (
              <View key={round} style={{ gap: 8 }}>
                <SectionLabel color={color}>{label}</SectionLabel>
                {list.length ? list.map((series, i) => (
                  <SeriesCard
                    key={i}
                    series={series}
                    seed={seed}
                    color={color}
                    userTeamId={userTeamId}
                    live={pending?.scope === 'conference' && pending.conf === view && pending.round === round && pending.index === conf.bracket[round].indexOf(series)}
                  />
                )) : <BodyText size={13} color={COLORS.dim}>Sai quando a rodada anterior acabar.</BodyText>}
              </View>
            );
          });
        })()
      )}
    </View>
  );
};

interface PlayoffBracketProps {
  playoffState: PlayoffState | null;
  userTeamId?: string;
  /** Compact landscape converging bracket scaled to fit inside `height` without scrolling. */
  compact?: boolean;
  /** Target height in dp for the compact landscape bracket. */
  height?: number;
}

const PlayoffBracket: React.FC<PlayoffBracketProps> = ({
  playoffState,
  userTeamId,
  compact = false,
  height,
}) => {
  const big = useDesktop();
  const maxW = big ? MAX_W_BIG : REF_W;
  const [width, setWidth] = useState(() => Math.max(0, Math.min(maxW, Dimensions.get('window').width - 24)));
  const [compactWidth, setCompactWidth] = useState(0);
  if (!playoffState) return null;
  const vy = big ? VY_BIG : 1;
  const yR1 = Y_R1.map((v) => v * vy);
  const yR2 = Y_R2.map((v) => v * vy);
  const yMid = Y_MID * vy;
  const boxH = (big ? ROW_H_BIG : ROW_H) * 2;
  const trophyH = big ? 90 : TROPHY_H;

  const { east, west } = playoffState;
  const k = width / REF_W;
  const x = (v: number) => v * k;
  const bw = BOX_W * k;
  const fw = FIN_W * k;
  const pending = playoffState.pendingDecider;
  const isLive = (conf: 'east' | 'west', round: 'round1' | 'round2' | 'round3', index: number) =>
    pending?.scope === 'conference' && pending.conf === conf && pending.round === round && pending.index === index;

  const seedOf = (conf: PlayoffState['east']) => (id: string) => {
    const s = seedWithinConference(conf, id);
    return s !== -1 ? s : '';
  };
  const finalsSeed = (id: string) => {
    const e = seedWithinConference(east, id);
    if (e !== -1) return e;
    const w = seedWithinConference(west, id);
    return w !== -1 ? w : '';
  };

  if (compact) {
    // Compact landscape Play-in: West and East side by side, sized to fit height.
    if (east.bracket.round1.length === 0 && west.bracket.round1.length === 0) {
      if (!east.playIn && !west.playIn) return null;
      const targetH = height && height > 120 ? height : 240;
      const playInRowH = Math.max(19, Math.min(26, Math.floor((targetH - 85) / 6)));
      const colW = compactWidth > 0 ? Math.max(0, (compactWidth - 12) / 2) : 180;
      return (
        <View
          style={{ flex: 1, minHeight: 0, width: '100%' }}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== compactWidth) setCompactWidth(w);
          }}
        >
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {west.playIn ? (
              <PlayInColumn
                label="Oeste · Play-in"
                color={COLORS.west}
                playIn={west.playIn}
                conf={west}
                userTeamId={userTeamId}
                width={colW}
                compact
                rowHeight={playInRowH}
              />
            ) : null}
            {east.playIn ? (
              <PlayInColumn
                label="Leste · Play-in"
                color={COLORS.east}
                playIn={east.playIn}
                conf={east}
                userTeamId={userTeamId}
                width={colW}
                compact
                rowHeight={playInRowH}
              />
            ) : null}
          </View>
        </View>
      );
    }

    // Compact landscape converging bracket: all 7 columns fit inside measured width & height.
    const w = compactWidth > 0 ? compactWidth : Math.max(350, Dimensions.get('window').width - 270);
    const stapleGap = w >= 460 ? 10 : 7;
    const centerGap = w >= 460 ? 8 : 5;
    const totalGaps = stapleGap * 4 + centerGap * 2;
    const cBw = Math.max(42, (w - totalGaps) / 7.12);
    const cFw = Math.max(46, w - totalGaps - cBw * 6);
    const arm = Math.max(3, Math.floor(stapleGap / 2));

    const xWR1 = 0;
    const xWR2 = xWR1 + cBw + stapleGap;
    const xWR3 = xWR2 + cBw + stapleGap;
    const xFin = xWR3 + cBw + centerGap;
    const xER3 = xFin + cFw + centerGap;
    const xER2 = xER3 + cBw + stapleGap;
    const xER1 = xER2 + cBw + stapleGap;

    const targetH = height && height > 120 ? height : 260;
    const headerH = 44;
    const canvasH = Math.max(168, targetH - headerH);
    const cRowH = Math.max(17, Math.min(22, Math.floor((canvasH / 4 - 8) / 2)));
    const cBoxH = cRowH * 2;
    const cYR1 = [0.125, 0.375, 0.625, 0.875].map((f) => f * canvasH);
    const cYR2 = [0.25, 0.75].map((f) => f * canvasH);
    const cYMid = 0.5 * canvasH;
    const spaceAboveFinals = cYMid - cBoxH / 2 - 6;
    const cTrophyH = Math.max(26, Math.min(canvasH < 210 ? 40 : 46, Math.floor(spaceAboveFinals * 0.65)));

    const COMPACT_LABELS: [number, number, string][] = [
      [xWR1, cBw, '1ª rod.'], [xWR2, cBw, 'Semi'], [xWR3, cBw, 'Final'],
      [xFin, cFw, 'NBA'],
      [xER3, cBw, 'Final'], [xER2, cBw, 'Semi'], [xER1, cBw, '1ª rod.'],
    ];

    return (
      <View
        style={{ width: '100%', gap: 4 }}
        onLayout={(e) => {
          const measured = Math.round(e.nativeEvent.layout.width);
          if (measured > 0 && measured !== compactWidth) setCompactWidth(measured);
        }}
      >
        {/* Conference bands */}
        <View style={{ flexDirection: 'row', width: w, gap: 4 }}>
          <View style={{ flex: 3, height: 20, borderRadius: 5, backgroundColor: COLORS.west, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.4, color: '#fff' }}>OESTE</Text>
          </View>
          <View style={{ flex: 1.25, height: 20, borderRadius: 5, borderWidth: 1, borderColor: withAlpha(COLORS.gold, 0.6), alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.1, color: COLORS.gold }}>FINAIS</Text>
          </View>
          <View style={{ flex: 3, height: 20, borderRadius: 5, backgroundColor: COLORS.east, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.4, color: '#fff' }}>LESTE</Text>
          </View>
        </View>

        {/* Round labels */}
        <View style={{ width: w, height: 16 }}>
          {COMPACT_LABELS.map(([lx, lw, text], i) => (
            <Text
              key={i}
              numberOfLines={1}
              style={{
                position: 'absolute', left: lx, width: lw, textAlign: 'center',
                fontFamily: FONT.cond700, fontSize: cBw >= 54 ? 12 : 11, letterSpacing: 0.3, color: i === 3 ? COLORS.gold : COLORS.dim, textTransform: 'uppercase',
              }}
            >
              {text}
            </Text>
          ))}
        </View>

        <View style={{ width: w, height: canvasH }}>
          {/* West connectors */}
          {[0, 1].map((p) => (
            <Staple key={`cw12${p}`} fromX={xWR1 + cBw} dir={1} y1={cYR1[p * 2]} y2={cYR1[p * 2 + 1]} yT={cYR2[p]} toX={xWR2} color={COLORS.westLine} arm={arm} />
          ))}
          <Staple fromX={xWR2 + cBw} dir={1} y1={cYR2[0]} y2={cYR2[1]} yT={cYMid} toX={xWR3} color={COLORS.westLine} arm={arm} />
          <View style={{ position: 'absolute', left: xWR3 + cBw, top: cYMid, width: Math.max(0, xFin - (xWR3 + cBw)), height: 1, backgroundColor: COLORS.westLine }} />

          {/* East connectors */}
          {[0, 1].map((p) => (
            <Staple key={`ce12${p}`} fromX={xER1} dir={-1} y1={cYR1[p * 2]} y2={cYR1[p * 2 + 1]} yT={cYR2[p]} toX={xER2 + cBw} color={COLORS.eastLine} arm={arm} />
          ))}
          <Staple fromX={xER2} dir={-1} y1={cYR2[0]} y2={cYR2[1]} yT={cYMid} toX={xER3 + cBw} color={COLORS.eastLine} arm={arm} />
          <View style={{ position: 'absolute', left: xFin + cFw, top: cYMid, width: Math.max(0, xER3 - (xFin + cFw)), height: 1, backgroundColor: COLORS.eastLine }} />

          {/* West boxes */}
          {cYR1.map((cy, i) => (
            <Box key={`cwr1${i}`} series={west.bracket.round1[i]} left={xWR1} centerY={cy} width={cBw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('west', 'round1', i)} />
          ))}
          {cYR2.map((cy, i) => (
            <Box key={`cwr2${i}`} series={west.bracket.round2[i]} left={xWR2} centerY={cy} width={cBw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('west', 'round2', i)} />
          ))}
          <Box series={west.bracket.round3[0]} left={xWR3} centerY={cYMid} width={cBw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('west', 'round3', 0)} />

          {/* East boxes */}
          {cYR1.map((cy, i) => (
            <Box key={`cer1${i}`} series={east.bracket.round1[i]} left={xER1} centerY={cy} width={cBw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('east', 'round1', i)} />
          ))}
          {cYR2.map((cy, i) => (
            <Box key={`cer2${i}`} series={east.bracket.round2[i]} left={xER2} centerY={cy} width={cBw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('east', 'round2', i)} />
          ))}
          <Box series={east.bracket.round3[0]} left={xER3} centerY={cYMid} width={cBw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} compact rowHeight={cRowH} live={isLive('east', 'round3', 0)} />

          {/* Finals under scaled trophy */}
          <View style={{ position: 'absolute', left: xFin + cFw / 2 - (cTrophyH * 20) / 64, top: Math.max(0, cYMid - cBoxH / 2 - cTrophyH - 5) }}>
            <Trophy size={cTrophyH} />
          </View>
          <Box
            series={playoffState.finals ?? undefined}
            left={xFin}
            centerY={cYMid}
            width={cFw}
            color={COLORS.gold}
            seed={finalsSeed}
            userTeamId={userTeamId}
            compact
            rowHeight={cRowH}
            live={pending?.scope === 'finals'}
          />
          {playoffState.champion ? (
            <Text
              numberOfLines={1}
              style={{
                position: 'absolute', left: xFin - 24, width: cFw + 48, top: cYMid + cBoxH / 2 + 5, textAlign: 'center',
                fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 0.8, color: COLORS.gold,
              }}
            >
              {tricodeOf(playoffState.champion.id)} CAMPEÃO
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  // Before Round 1 exists the play-in is the whole story: same boxes, its own
  // simple layout.
  if (east.bracket.round1.length === 0 && west.bracket.round1.length === 0) {
    if (!east.playIn && !west.playIn) return null;
    const colW = (width - 12) / 2;
    return (
      <View style={{ gap: 10 }} onLayout={(e) => {
        const w = Math.min(maxW, e.nativeEvent.layout.width);
        if (w > 0 && Math.round(w) !== Math.round(width)) setWidth(w);
      }}>
        <View className="flex-row" style={{ gap: 12 }}>
          {/* Always the big rows: a column is ~170px wide even on a phone, room for seed, tricode, name and wins. */}
          {west.playIn ? <PlayInColumn label="Oeste · Play-in" color={COLORS.west} playIn={west.playIn} conf={west} userTeamId={userTeamId} width={colW} big /> : null}
          {east.playIn ? <PlayInColumn label="Leste · Play-in" color={COLORS.east} playIn={east.playIn} conf={east} userTeamId={userTeamId} width={colW} big /> : null}
        </View>
      </View>
    );
  }

  if (!big) return <PhoneBracket playoffState={playoffState} userTeamId={userTeamId} />;

  const LABELS: [number, number, string][] = [
    [COL_X.wR1, BOX_W, '1ª rod.'], [COL_X.wR2, BOX_W, 'Semi'], [COL_X.wR3, BOX_W, 'Final'],
    [COL_X.fin, FIN_W, 'NBA'],
    [COL_X.eR3, BOX_W, 'Final'], [COL_X.eR2, BOX_W, 'Semi'], [COL_X.eR1, BOX_W, '1ª rod.'],
  ];

  return (
    <View
      style={{ gap: 8, alignItems: 'center' }}
      onLayout={(e) => {
        const w = Math.min(maxW, e.nativeEvent.layout.width);
        if (w > 0 && Math.round(w) !== Math.round(width)) setWidth(w);
      }}
    >
      {/* Conference bands. */}
      <View className="flex-row" style={{ width, gap: 4 }}>
        <View style={{ flex: 3, height: 26, borderRadius: 6, backgroundColor: COLORS.west, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.6, color: '#fff' }}>OESTE</Text>
        </View>
        <View style={{ flex: 1.3, height: 26, borderRadius: 6, borderWidth: 1, borderColor: withAlpha(COLORS.gold, 0.6), alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.4, color: COLORS.gold }}>FINAIS</Text>
        </View>
        <View style={{ flex: 3, height: 26, borderRadius: 6, backgroundColor: COLORS.east, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.6, color: '#fff' }}>LESTE</Text>
        </View>
      </View>

      {/* Round labels, one per column. */}
      <View style={{ width, height: big ? 18 : 14 }}>
        {LABELS.map(([lx, lw, text], i) => (
          <Text
            key={i}
            numberOfLines={1}
            style={{
              position: 'absolute', left: x(lx), width: lw * k, textAlign: 'center',
              fontFamily: FONT.cond700, fontSize: big ? 12 : 9.5, letterSpacing: 0.6, color: i === 3 ? COLORS.gold : COLORS.dim, textTransform: 'uppercase',
            }}
          >
            {text}
          </Text>
        ))}
      </View>

      <View style={{ width, height: AREA_H * vy + 20 }}>
        {/* West connectors: R1 → R2 → R3 → Finals. */}
        {[0, 1].map((p) => (
          <Staple key={`w12${p}`} fromX={x(COL_X.wR1) + bw} dir={1} y1={yR1[p * 2]} y2={yR1[p * 2 + 1]} yT={yR2[p]} toX={x(COL_X.wR2)} color={COLORS.westLine} />
        ))}
        <Staple fromX={x(COL_X.wR2) + bw} dir={1} y1={yR2[0]} y2={yR2[1]} yT={yMid} toX={x(COL_X.wR3)} color={COLORS.westLine} />
        <View style={{ position: 'absolute', left: x(COL_X.wR3) + bw, top: yMid, width: x(COL_X.fin) - x(COL_X.wR3) - bw, height: 1, backgroundColor: COLORS.westLine }} />
        {/* East connectors, mirrored. */}
        {[0, 1].map((p) => (
          <Staple key={`e12${p}`} fromX={x(COL_X.eR1)} dir={-1} y1={yR1[p * 2]} y2={yR1[p * 2 + 1]} yT={yR2[p]} toX={x(COL_X.eR2) + bw} color={COLORS.eastLine} />
        ))}
        <Staple fromX={x(COL_X.eR2)} dir={-1} y1={yR2[0]} y2={yR2[1]} yT={yMid} toX={x(COL_X.eR3) + bw} color={COLORS.eastLine} />
        <View style={{ position: 'absolute', left: x(COL_X.fin) + fw, top: yMid, width: x(COL_X.eR3) - x(COL_X.fin) - fw, height: 1, backgroundColor: COLORS.eastLine }} />

        {/* West boxes. */}
        {yR1.map((cy, i) => (
          <Box key={`wr1${i}`} series={west.bracket.round1[i]} left={x(COL_X.wR1)} centerY={cy} width={bw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} big={big} live={isLive('west', 'round1', i)} />
        ))}
        {yR2.map((cy, i) => (
          <Box key={`wr2${i}`} series={west.bracket.round2[i]} left={x(COL_X.wR2)} centerY={cy} width={bw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} big={big} live={isLive('west', 'round2', i)} />
        ))}
        <Box series={west.bracket.round3[0]} left={x(COL_X.wR3)} centerY={yMid} width={bw} color={COLORS.west} seed={seedOf(west)} userTeamId={userTeamId} big={big} live={isLive('west', 'round3', 0)} />

        {/* East boxes. */}
        {yR1.map((cy, i) => (
          <Box key={`er1${i}`} series={east.bracket.round1[i]} left={x(COL_X.eR1)} centerY={cy} width={bw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} big={big} live={isLive('east', 'round1', i)} />
        ))}
        {yR2.map((cy, i) => (
          <Box key={`er2${i}`} series={east.bracket.round2[i]} left={x(COL_X.eR2)} centerY={cy} width={bw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} big={big} live={isLive('east', 'round2', i)} />
        ))}
        <Box series={east.bracket.round3[0]} left={x(COL_X.eR3)} centerY={yMid} width={bw} color={COLORS.east} seed={seedOf(east)} userTeamId={userTeamId} big={big} live={isLive('east', 'round3', 0)} />

        {/* The Finals, under the trophy. */}
        <View style={{ position: 'absolute', left: x(COL_X.fin) + fw / 2 - trophyH * 20 / 64, top: yMid - boxH / 2 - trophyH - 8 }}>
          <Trophy size={trophyH} />
        </View>
        <Box
          series={playoffState.finals ?? undefined}
          left={x(COL_X.fin)}
          centerY={yMid}
          width={fw}
          color={COLORS.gold}
          seed={finalsSeed}
          userTeamId={userTeamId}
          big={big}
          live={pending?.scope === 'finals'}
        />
        {playoffState.champion ? (
          <Text
            numberOfLines={1}
            style={{
              position: 'absolute', left: x(COL_X.fin) - 20, width: fw + 40, top: yMid + boxH / 2 + 6, textAlign: 'center',
              fontFamily: FONT.cond800, fontSize: 11, letterSpacing: 1, color: COLORS.gold,
            }}
          >
            {tricodeOf(playoffState.champion.id)} CAMPEÃO
          </Text>
        ) : null}
      </View>
    </View>
  );
};

export default PlayoffBracket;
