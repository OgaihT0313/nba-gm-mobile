import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';

import { Player, Team, PlayerSeasonStats } from '../types';
import { getTeamAccent } from '../constants';
import { COLORS, FONT, LAYOUT, SPACE, withAlpha, ovrColor } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { TeamBadge, Panel, BodyText, Name, PlayerFace, TabHeader, FilterRow } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DTitle, Hover, Cols, Col } from '../components/desktop/kit';
import PlayerPhoto from '../components/ui/PlayerPhoto';
import { useLeague } from '../components/LeagueContext';

// Design 1e ("Transmissão"). Six category tabs; the leader as a big card
// (photo edged in his team color, the number at 66px, the gap over #2); ranks
// 2-9 as 44px rows with a bar proportional to the leader. Your players' rows
// carry your team color at 14%.

type StatKey = keyof Pick<PlayerSeasonStats, 'ppg' | 'rpg' | 'apg' | 'spg' | 'bpg' | 'mpg'>;
const CATEGORIES: { key: StatKey; label: string; abbr: string }[] = [
  { key: 'ppg', label: 'Pontos', abbr: 'PTS' },
  { key: 'rpg', label: 'Rebotes', abbr: 'REB' },
  { key: 'apg', label: 'Assistências', abbr: 'AST' },
  { key: 'spg', label: 'Roubos', abbr: 'ROU' },
  { key: 'bpg', label: 'Tocos', abbr: 'TOC' },
  { key: 'mpg', label: 'Minutos', abbr: 'MIN' },
];

/** A leader has to have played: a 3-game hot streak does not lead the league. */
const MIN_SHARE = 0.5;

const LeagueLeaders: React.FC<{ players: { [key: string]: Player }; teams: Team[]; userTeamId?: string }> = ({
  players, teams, userTeamId,
}) => {
  const [cat, setCat] = useState<StatKey>('ppg');
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const league = useLeague();
  const openPlayer = (id: string) => league?.openPlayer?.(id);
  const category = CATEGORIES.find((c) => c.key === cat) ?? CATEGORIES[0];

  const teamOf = useMemo(() => {
    const map = new Map<string, Team>();
    teams.forEach((t) => t.roster.forEach((id) => map.set(id, t)));
    return map;
  }, [teams]);

  const withStats = useMemo<Player[]>(
    () => (Object.values(players) as Player[]).filter((p) => !!p.seasonStats && p.seasonStats.gp > 0 && teamOf.has(p.id)),
    [players, teamOf],
  );
  const gamesIn = withStats.reduce((m, p) => Math.max(m, p.seasonStats?.gp ?? 0), 0);

  const board = useMemo(
    () => withStats
      .filter((p) => (p.seasonStats?.gp ?? 0) >= gamesIn * MIN_SHARE)
      .sort((a, b) => (b.seasonStats?.[cat] ?? 0) - (a.seasonStats?.[cat] ?? 0))
      .slice(0, desktop || landscape ? 10 : 9),
    [withStats, cat, gamesIn, desktop, landscape],
  );

  // Pre-season: no games yet → the best players by rating.
  if (withStats.length === 0) {
    const topByOvr = (Object.values(players) as Player[])
      .filter((p) => !p.prospect && !p.retired && teamOf.has(p.id))
      .sort((a, b) => b.ovr - a.ovr)
      .slice(0, 10);
    if (desktop) {
      return (
        <DPage>
          <DTitle title="Líderes da liga" />
          <BodyText size={15} style={{ marginTop: 6 }}>Sem jogos ainda · os melhores pela nota</BodyText>
          <View style={{ marginTop: 18, maxWidth: 760 }}>
            {topByOvr.map((p, i) => (
              <Hover key={p.id} onPress={() => openPlayer(p.id)} accessibilityLabel={p.name} style={{ flexDirection: 'row', alignItems: 'center', height: 56, gap: 14, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}>
                <Text style={{ width: 24, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 17, color: COLORS.dim }}>{i + 1}</Text>
                <PlayerFace player={p} teamId={teamOf.get(p.id)!.id} size={38} style={{ borderRadius: 19 }} />
                <TeamBadge teamId={teamOf.get(p.id)!.id} width={34} height={20} />
                <Name size={17} style={{ flex: 1 }}>{p.name}</Name>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 24, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
              </Hover>
            ))}
          </View>
        </DPage>
      );
    }
    if (landscape) {
      const narrow = windowWidth < 760;
      const [topOvr, ...restOvr] = topByOvr;
      const topOvrTeam = topOvr ? teamOf.get(topOvr.id) : undefined;
      const ovrGap = topOvr && restOvr[0] ? topOvr.ovr - restOvr[0].ovr : 0;
      return (
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
          <LandscapeColumns>
            <LandscapeCol flex={0.42} gap={8}>
              <Text
                numberOfLines={1}
                style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}
              >
                Sem jogos ainda · melhores pela nota
              </Text>
              {topOvr && topOvrTeam ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`1º ${topOvr.name}, geral ${topOvr.ovr}`}
                  onPress={() => openPlayer(topOvr.id)}
                  className="active:opacity-80"
                  style={{ flex: 1, minHeight: 0 }}
                >
                  <Panel padding={0} radius={16} style={{ flex: 1, minHeight: 0, justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', flex: 1, minHeight: 0 }}>
                      <View style={{ width: narrow ? 88 : 110, backgroundColor: COLORS.surface2, justifyContent: 'flex-end', overflow: 'hidden' }}>
                        <PlayerPhoto player={topOvr} style={{ width: '100%', height: '100%' }} contentFit="cover" contentPosition="top" />
                        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: getTeamAccent(topOvrTeam.id).primary }} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, padding: 10, justifyContent: 'center', gap: 5 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.1, color: COLORS.gold }}>1º</Text>
                          <TeamBadge teamId={topOvrTeam.id} width={34} height={20} />
                        </View>
                        <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: narrow ? 18 : 22, lineHeight: narrow ? 20 : 23, color: COLORS.text, textTransform: 'uppercase' }}>
                          {topOvr.name}
                        </Text>
                        <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                          {topOvr.pos} · {topOvr.age} anos
                        </Text>
                      </View>
                    </View>
                    <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.lineSoft, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontFamily: FONT.cond800, fontSize: narrow ? 44 : 54, lineHeight: narrow ? 46 : 56, color: ovrColor(topOvr.ovr), fontVariant: ['tabular-nums'] }}>
                        {topOvr.ovr}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
                        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
                          Nota geral
                        </Text>
                        {ovrGap > 0 ? (
                          <Text numberOfLines={1} style={{ fontFamily: FONT.body600, fontSize: 12, color: COLORS.good }}>
                            +{ovrGap} sobre o 2º
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </Panel>
                </Pressable>
              ) : null}
            </LandscapeCol>

            <LandscapeScrollCol flex={0.58} gap={0}>
              <Panel padding={0} style={{ paddingHorizontal: 10 }}>
                {restOvr.map((p, i) => {
                  const t = teamOf.get(p.id);
                  if (!t) return null;
                  const mine = t.id === userTeamId;
                  return (
                    <Pressable
                      key={p.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${i + 2}º ${p.name}, geral ${p.ovr}`}
                      onPress={() => openPlayer(p.id)}
                      className="active:opacity-70"
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        minHeight: LAYOUT.touch,
                        gap: 8,
                        paddingHorizontal: 4,
                        borderTopWidth: i === 0 ? 0 : 1,
                        borderTopColor: COLORS.lineSoft,
                        backgroundColor: mine ? withAlpha(getTeamAccent(t.id).primary, 0.14) : 'transparent',
                      }}
                    >
                      <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 14, color: COLORS.dim, fontVariant: ['tabular-nums'] }}>{i + 2}</Text>
                      {!narrow ? <PlayerFace player={p} teamId={t.id} size={30} style={{ borderRadius: 15 }} /> : null}
                      <TeamBadge teamId={t.id} width={34} height={20} />
                      <Name size={15} style={{ flex: 1 }}>{p.name}</Name>
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: ovrColor(p.ovr), fontVariant: ['tabular-nums'] }}>{p.ovr}</Text>
                    </Pressable>
                  );
                })}
              </Panel>
            </LandscapeScrollCol>
          </LandscapeColumns>
        </View>
      );
    }
    return (
      <Screen heroHeight={100}>
        <TabHeader eyebrow="Sem jogos ainda" title="Os melhores pela nota" />
        <Body top={SPACE.sm} gap={0}>
          {topByOvr.map((p, i) => (
            <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name} onPress={() => openPlayer(p.id)} className="flex-row items-center active:opacity-70" style={{ height: 44, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}>
              <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 15, color: COLORS.dim }}>{i + 1}</Text>
              <TeamBadge teamId={teamOf.get(p.id)!.id} width={34} height={20} />
              <Name size={15} style={{ flex: 1 }}>{p.name}</Name>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 19, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
            </Pressable>
          ))}
        </Body>
      </Screen>
    );
  }

  const [top, ...rest] = board;
  const topTeam = top ? teamOf.get(top.id) : undefined;
  const topValue = top?.seasonStats?.[cat] ?? 0;
  const gap = top && rest[0] ? topValue - (rest[0].seasonStats?.[cat] ?? 0) : 0;

  // PC: the categories beside the title, the leader as a tall card on the
  // left (440px) and ranks 2-10 on the right.
  if (desktop) {
    return (
      <DPage>
        <DTitle
          title="Líderes da liga"
          right={
            <View className="flex-row" style={{ gap: 6 }}>
              {CATEGORIES.map((c) => {
                const on = c.key === cat;
                return (
                  <Hover key={c.key} onPress={() => setCat(c.key)} selected={on} accessibilityLabel={c.label} hoverStyle={on ? {} : { backgroundColor: COLORS.lineStrong }}
                    style={{ width: 76, height: 44, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? COLORS.ctaFill : COLORS.surface2 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 15, letterSpacing: 1.2, color: on ? COLORS.ctaInk : COLORS.muted }}>{c.abbr}</Text>
                  </Hover>
                );
              })}
            </View>
          }
        />
        <BodyText size={15} style={{ marginTop: 6 }}>Após {gamesIn} {gamesIn === 1 ? 'jogo' : 'jogos'} · média por partida</BodyText>
        <Cols style={{ marginTop: 22 }}>
          {top && topTeam ? (
            <Col width={440}>
              <Hover onPress={() => openPlayer(top.id)} accessibilityLabel={top.name} hoverStyle={{ opacity: 0.92 }} style={{ borderRadius: 20 }}>
              <Panel padding={0} radius={20}>
                <View style={{ height: 300, backgroundColor: COLORS.surface2, justifyContent: 'flex-end', alignItems: 'center', overflow: 'hidden' }}>
                  <PlayerPhoto player={top} style={{ width: '100%', height: 290 }} contentFit="cover" contentPosition="top" />
                  <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 5, backgroundColor: getTeamAccent(topTeam.id).primary }} />
                </View>
                <View style={{ padding: 20, gap: 10 }}>
                  <View className="flex-row items-center" style={{ gap: 8 }}>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.3, color: COLORS.gold }}>1º</Text>
                    <TeamBadge teamId={topTeam.id} width={34} height={20} />
                  </View>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: 32, lineHeight: 32, color: COLORS.text, textTransform: 'uppercase' }}>{top.name}</Text>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 88, lineHeight: 80, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{topValue.toFixed(1)}</Text>
                  <Text style={{ fontFamily: FONT.body600, fontSize: 13, color: COLORS.muted }}>
                    {category.label} por jogo{gap > 0 ? <Text style={{ color: COLORS.good }}> · +{gap.toFixed(1)} sobre o 2º</Text> : null}
                  </Text>
                </View>
              </Panel>
              </Hover>
            </Col>
          ) : null}
          <Col gap={0}>
            {rest.map((p, i) => {
              const t = teamOf.get(p.id)!;
              const v = p.seasonStats![cat];
              const mine = t.id === userTeamId;
              return (
                <Hover
                  key={p.id}
                  onPress={() => openPlayer(p.id)}
                  accessibilityLabel={p.name}
                  style={{
                    flexDirection: 'row', alignItems: 'center',
                    height: 58, gap: 14, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft,
                    backgroundColor: mine ? withAlpha(getTeamAccent(t.id).primary, 0.14) : 'transparent',
                  }}
                >
                  <Text style={{ width: 24, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 17, color: COLORS.dim }}>{i + 2}</Text>
                  <PlayerFace player={p} teamId={t.id} size={38} style={{ borderRadius: 19 }} />
                  <TeamBadge teamId={t.id} width={34} height={20} />
                  <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                    <Name size={17}>{p.name}</Name>
                    <View style={{ height: 4, borderRadius: 2, backgroundColor: COLORS.line }}>
                      <View style={{ height: '100%', borderRadius: 2, backgroundColor: '#4A4950', width: `${topValue > 0 ? (v / topValue) * 100 : 0}%` }} />
                    </View>
                  </View>
                  <Text style={{ width: 56, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 24, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{v.toFixed(1)}</Text>
                </Hover>
              );
            })}
          </Col>
        </Cols>
      </DPage>
    );
  }

  if (landscape) {
    const narrow = windowWidth < 760;
    return (
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
        {/* Category selector strip across top */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 8,
            paddingLeft: 14,
            paddingRight: 16,
            gap: 10,
            flexShrink: 0,
          }}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ flexDirection: 'row', gap: 6 }}
          >
            {CATEGORIES.map((c) => {
              const on = c.key === cat;
              return (
                <Pressable
                  key={c.key}
                  accessibilityRole="tab"
                  accessibilityLabel={c.label}
                  aria-selected={on}
                  onPress={() => setCat(c.key)}
                  className="active:opacity-75"
                  style={{
                    minHeight: LAYOUT.touch,
                    paddingHorizontal: narrow ? 12 : 14,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: on ? COLORS.ctaFill : COLORS.surface2,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1, color: on ? COLORS.ctaInk : COLORS.muted }}>
                    {c.abbr}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Text
            numberOfLines={1}
            accessibilityLabel={`Após ${gamesIn} ${gamesIn === 1 ? 'jogo' : 'jogos'}, média por partida`}
            style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim, flexShrink: 0 }}
          >
            {narrow
              ? `Após ${gamesIn} ${gamesIn === 1 ? 'jogo' : 'jogos'}`
              : `Após ${gamesIn} ${gamesIn === 1 ? 'jogo' : 'jogos'} · média por partida`}
          </Text>
        </View>

        <LandscapeColumns style={{ paddingTop: 8 }}>
          {/* Left (~40%): leader hero card with photo, large number, and gap over #2 */}
          <LandscapeCol flex={0.42} gap={6}>
            {top && topTeam ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`1º ${top.name}, ${topValue.toFixed(1)} ${category.label} por jogo`}
                onPress={() => openPlayer(top.id)}
                className="active:opacity-80"
                style={{ flex: 1, minHeight: 0 }}
              >
                <Panel padding={0} radius={16} style={{ flex: 1, minHeight: 0, justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', flex: 1, minHeight: 0 }}>
                    <View style={{ width: narrow ? 84 : 108, backgroundColor: COLORS.surface2, justifyContent: 'flex-end', overflow: 'hidden' }}>
                      <PlayerPhoto player={top} style={{ width: '100%', height: '100%' }} contentFit="cover" contentPosition="top" />
                      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: getTeamAccent(topTeam.id).primary }} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center', gap: 5 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.1, color: COLORS.gold }}>1º</Text>
                        <TeamBadge teamId={topTeam.id} width={34} height={20} />
                      </View>
                      <Text
                        numberOfLines={2}
                        style={{
                          fontFamily: FONT.cond800,
                          fontSize: narrow ? 18 : 22,
                          lineHeight: narrow ? 20 : 23,
                          color: COLORS.text,
                          textTransform: 'uppercase',
                        }}
                      >
                        {top.name}
                      </Text>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                        {top.pos} · {top.seasonStats?.gp ?? 0} jogos
                      </Text>
                    </View>
                  </View>

                  <View
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderTopWidth: 1,
                      borderTopColor: COLORS.lineSoft,
                      flexDirection: 'row',
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: narrow ? 44 : 54,
                        lineHeight: narrow ? 46 : 56,
                        color: COLORS.text,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {topValue.toFixed(1)}
                    </Text>
                    <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end', gap: 1 }}>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 0.9, color: COLORS.muted, textTransform: 'uppercase' }}>
                        {category.label} / jogo
                      </Text>
                      {gap > 0 ? (
                        <Text numberOfLines={1} style={{ fontFamily: FONT.body600, fontSize: 12, color: COLORS.good }}>
                          +{gap.toFixed(1)} sobre o 2º
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </Panel>
              </Pressable>
            ) : null}
          </LandscapeCol>

          {/* Right (~60%): ranks 2-10 with own scroll */}
          <LandscapeScrollCol flex={0.58} gap={0}>
            <Panel padding={0} style={{ paddingHorizontal: 10 }}>
              {rest.map((p, i) => {
                const t = teamOf.get(p.id);
                if (!t) return null;
                const v = p.seasonStats?.[cat] ?? 0;
                const mine = t.id === userTeamId;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${i + 2}º ${p.name}, ${v.toFixed(1)} ${category.label} por jogo`}
                    onPress={() => openPlayer(p.id)}
                    className="active:opacity-70"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      minHeight: LAYOUT.touch,
                      gap: 8,
                      paddingHorizontal: 4,
                      borderTopWidth: i === 0 ? 0 : 1,
                      borderTopColor: COLORS.lineSoft,
                      backgroundColor: mine ? withAlpha(getTeamAccent(t.id).primary, 0.14) : 'transparent',
                    }}
                  >
                    <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 14, color: COLORS.dim, fontVariant: ['tabular-nums'] }}>
                      {i + 2}
                    </Text>
                    {!narrow ? <PlayerFace player={p} teamId={t.id} size={30} style={{ borderRadius: 15 }} /> : null}
                    <TeamBadge teamId={t.id} width={34} height={20} />
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Name size={15}>{p.name}</Name>
                      <View style={{ height: 3, borderRadius: 2, backgroundColor: COLORS.line }}>
                        <View style={{ height: '100%', borderRadius: 2, backgroundColor: COLORS.muted, width: `${topValue > 0 ? (v / topValue) * 100 : 0}%` }} />
                      </View>
                    </View>
                    <Text style={{ width: 44, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 19, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                      {v.toFixed(1)}
                    </Text>
                  </Pressable>
                );
              })}
            </Panel>
          </LandscapeScrollCol>
        </LandscapeColumns>
      </View>
    );
  }

  return (
    <Screen heroHeight={100}>
      <TabHeader eyebrow={`Após ${gamesIn} ${gamesIn === 1 ? 'jogo' : 'jogos'} · média por partida`} title={CATEGORIES.find((c) => c.key === cat)?.label ?? ''} />

      <Body top={SPACE.sm}>
        <FilterRow items={CATEGORIES.map((c) => ({ id: c.key, label: c.abbr }))} value={cat} onChange={(id) => setCat(id as StatKey)} />

        {top && topTeam ? (
          <Pressable accessibilityRole="button" accessibilityLabel={top.name} onPress={() => openPlayer(top.id)} className="active:opacity-80">
          <Panel padding={0} radius={20} style={{ height: 190, flexDirection: 'row' }}>
            <View style={{ width: 132, backgroundColor: COLORS.surface2, justifyContent: 'flex-end' }}>
              <PlayerPhoto player={top} style={{ width: 132, height: 170 }} contentFit="cover" contentPosition="top" />
              <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, backgroundColor: getTeamAccent(topTeam.id).primary }} />
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 16, paddingVertical: 14, justifyContent: 'space-between' }}>
              <View style={{ gap: 6 }}>
                <View className="flex-row items-center" style={{ gap: 6 }}>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.2, color: COLORS.gold }}>1º</Text>
                  <TeamBadge teamId={topTeam.id} width={34} height={18} />
                </View>
                <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: 24, lineHeight: 24, color: COLORS.text, textTransform: 'uppercase' }}>
                  {top.name}
                </Text>
              </View>
              <View style={{ gap: 4 }}>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 66, lineHeight: 60, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                  {topValue.toFixed(1)}
                </Text>
                <Text style={{ fontFamily: FONT.body600, fontSize: 12, color: COLORS.muted }}>
                  {category.label} por jogo{gap > 0 ? <Text style={{ color: COLORS.good }}> · +{gap.toFixed(1)} sobre o 2º</Text> : null}
                </Text>
              </View>
            </View>
          </Panel>
          </Pressable>
        ) : null}

        <View>
          {rest.map((p, i) => {
            const t = teamOf.get(p.id)!;
            const v = p.seasonStats![cat];
            const mine = t.id === userTeamId;
            return (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={p.name}
                onPress={() => openPlayer(p.id)}
                className="flex-row items-center active:opacity-70"
                style={{
                  height: 44, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft,
                  backgroundColor: mine ? withAlpha(getTeamAccent(t.id).primary, 0.14) : 'transparent',
                }}
              >
                <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 15, color: COLORS.dim }}>{i + 2}</Text>
                <TeamBadge teamId={t.id} width={34} height={20} />
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Name size={15}>{p.name}</Name>
                  <View style={{ height: 3, borderRadius: 2, backgroundColor: COLORS.line }}>
                    <View style={{ height: '100%', borderRadius: 2, backgroundColor: '#4A4950', width: `${topValue > 0 ? (v / topValue) * 100 : 0}%` }} />
                  </View>
                </View>
                <Text style={{ width: 42, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 19, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                  {v.toFixed(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Body>
    </Screen>
  );
};

export default LeagueLeaders;
