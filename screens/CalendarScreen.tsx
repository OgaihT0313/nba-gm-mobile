// The season's calendar: every game of the user's team, played and ahead, with
// the opponent, home or away, and the score. The schedule has game days, not
// dates, so the list is cut by the season's own checkpoints (the Cup, the trade
// deadline, the All-Star break) instead of by invented months.
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, useWindowDimensions } from 'react-native';

import type { SeasonState, ScheduleGame } from '../types';
import { getTeamNickname } from '../constants';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, withAlpha } from '../src/theme/tokens';
import { seasonDays } from '../services/scheduleService';
import { allStarGame, CUP_GROUP_END } from '../services/seasonRunner';
import { tradeDeadlineGame } from '../services/tradeService';
import { isRival } from '../services/rivalryService';
import Screen, { Body } from '../components/ui/Screen';
import { ContextBar, FilterRow, Panel, TeamBadge, Tag, BodyText } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeFrame, LandscapeTopBar, LandscapeColumns, LandscapeScrollCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DTitle, Cols, Col, Hover } from '../components/desktop/kit';
import { useLeague } from '../components/LeagueContext';

type Filter = 'next' | 'results' | 'all';

interface Props {
  season: SeasonState;
  onBack: () => void;
}

const CalendarScreen: React.FC<Props> = ({ season, onBack }) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const league = useLeague();
  const [filter, setFilter] = useState<Filter>('next');
  const me = season.userTeamId;
  const team = season.teams.find((t) => t.id === me);

  const games = useMemo(
    () => season.schedule.filter((g) => g.homeTeamId === me || g.awayTeamId === me).sort((a, b) => a.day - b.day),
    [season.schedule, me],
  );
  const nextDay = games.find((g) => !g.played)?.day;

  // Home and away records, from the games already played.
  const split = useMemo(() => {
    const r = { hw: 0, hl: 0, aw: 0, al: 0 };
    games.forEach((g) => {
      if (!g.played || g.homeScore == null || g.awayScore == null) return;
      const home = g.homeTeamId === me;
      const won = home ? g.homeScore > g.awayScore : g.awayScore > g.homeScore;
      if (home) { if (won) r.hw++; else r.hl++; } else if (won) r.aw++; else r.al++;
    });
    return r;
  }, [games, me]);

  // The season's checkpoints, as section breaks.
  const days = seasonDays(season.schedule);
  const marks = [
    ...(season.cup ? [{ day: CUP_GROUP_END, label: 'Até a Copa' }] : []),
    { day: tradeDeadlineGame(), label: 'Até o prazo de trocas' },
    { day: allStarGame(), label: 'Até o All-Star' },
    { day: days, label: 'Reta final' },
  ].filter((m, i, list) => list.findIndex((x) => x.day === m.day) === i).sort((a, b) => a.day - b.day);
  const sectionOf = (day: number) => {
    const i = marks.findIndex((m) => day <= m.day);
    return i === -1 ? marks.length - 1 : i;
  };
  const sectionTitle = (i: number) => {
    const m = marks[i];
    const from = i === 0 ? 1 : marks[i - 1].day + 1;
    return `${m.label} · dias ${from}–${m.day}`;
  };

  const shown = filter === 'next' ? games.filter((g) => !g.played) : filter === 'results' ? [...games.filter((g) => g.played)].reverse() : games;
  const sections: { title: string; list: ScheduleGame[] }[] = [];
  shown.forEach((g) => {
    const title = sectionTitle(sectionOf(g.day));
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.list.push(g);
    else sections.push({ title, list: [g] });
  });

  const row = (g: ScheduleGame) => {
    const home = g.homeTeamId === me;
    const oppId = home ? g.awayTeamId : g.homeTeamId;
    const opp = season.teams.find((t) => t.id === oppId);
    const mineScore = home ? g.homeScore : g.awayScore;
    const theirScore = home ? g.awayScore : g.homeScore;
    const won = g.played && mineScore != null && theirScore != null && mineScore > theirScore;
    const rival = isRival(season.rivalries, oppId);
    const next = g.day === nextDay;
    const label = `Dia ${g.day}, ${home ? 'em casa contra' : 'fora contra'} ${opp ? getTeamNickname(opp) : oppId}${g.played ? `, ${won ? 'vitória' : 'derrota'} ${mineScore} a ${theirScore}` : ''}`;
    const onPress = league?.openTeam ? () => league.openTeam!(oppId) : undefined;
    const style = {
      flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 56, paddingHorizontal: SPACE.sm,
      borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft,
      backgroundColor: next ? withAlpha(COLORS.text, 0.05) : 'transparent',
        } as const;
    const inner = (
      <>
        {next ? <View style={{ position: 'absolute', left: 0, top: 8, bottom: 8, width: 3, borderRadius: 2, backgroundColor: COLORS.text }} /> : null}
        <View style={{ width: 52 }}>
          <Text style={[TYPE.label, { color: COLORS.muted }]}>Dia</Text>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 18, lineHeight: 19, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{g.day}</Text>
        </View>
        <TeamBadge teamId={oppId} width={34} height={22} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[TYPE.headline, { color: COLORS.text }]}>{home ? 'vs' : '@'} {opp ? getTeamNickname(opp) : oppId}</Text>
          <Text numberOfLines={1} style={[TYPE.bodySm, { color: COLORS.muted }]}>
            {home ? 'Em casa' : 'Fora'} · {opp?.wins ?? 0}–{opp?.losses ?? 0}
          </Text>
        </View>
        {g.played && mineScore != null && theirScore != null ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: won ? COLORS.good : COLORS.bad }}>{won ? 'V' : 'D'}</Text>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.textSoft, fontVariant: ['tabular-nums'] }}>{mineScore}–{theirScore}</Text>
          </View>
        ) : next ? <Tag>Próximo</Tag> : rival ? <Tag color={COLORS.west}>Rival</Tag> : null}
      </>
    );
    return desktop
      ? <Hover key={g.day} accessibilityLabel={label} onPress={onPress} style={style}>{inner}</Hover>
      : <Pressable key={g.day} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="active:opacity-75" style={style}>{inner}</Pressable>;
  };

  const list = (
    <View style={{ gap: SPACE.md }}>
      {sections.length === 0 ? (
        <BodyText color={COLORS.dim}>{filter === 'next' ? 'Nenhum jogo pela frente nesta temporada.' : 'Nenhum jogo disputado ainda.'}</BodyText>
      ) : sections.map((s) => (
        <View key={s.title}>
          <Text style={[TYPE.label, { color: COLORS.muted, paddingBottom: 6 }]}>{s.title}</Text>
          <Panel padding={0}>{s.list.map(row)}</Panel>
        </View>
      ))}
    </View>
  );

  const played = games.filter((g) => g.played).length;
  const summary = (
    <Panel padding={SPACE.md} style={{ gap: SPACE.sm }}>
      <Text style={[TYPE.label, { color: COLORS.muted }]}>Campanha</Text>
      <View className="flex-row" style={{ gap: SPACE.md }}>
        {[
          ['Geral', `${team?.wins ?? 0}–${team?.losses ?? 0}`],
          ['Em casa', `${split.hw}–${split.hl}`],
          ['Fora', `${split.aw}–${split.al}`],
        ].map(([l, v]) => (
          <View key={l} style={{ flex: 1 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 24, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{v}</Text>
            <Text style={[TYPE.label, { color: COLORS.muted }]}>{l}</Text>
          </View>
        ))}
      </View>
      <BodyText size={13} color={COLORS.dim}>{played} de {games.length} jogos disputados.</BodyText>
    </Panel>
  );

  const filters = (
    <FilterRow
      items={[{ id: 'next', label: 'Próximos' }, { id: 'results', label: 'Resultados' }, { id: 'all', label: 'Todos' }]}
      value={filter}
      onChange={(id) => setFilter(id as Filter)}
    />
  );

  if (desktop) {
    return (
      <DPage>
        <DTitle eyebrow={team ? getTeamNickname(team) : undefined} title="Calendário" onBack={onBack} />
        <Cols style={{ marginTop: 20, maxWidth: LAYOUT.maxContent }}>
          <Col>{filters}{list}</Col>
          <Col width={360}>{summary}</Col>
        </Cols>
      </DPage>
    );
  }

  if (landscape) {
    const narrow = windowWidth < 760;
    const nextCount = games.length - played;
    const filterItems: { id: Filter; label: string; count: number }[] = [
      { id: 'next', label: 'Próximos', count: nextCount },
      { id: 'results', label: 'Resultados', count: played },
      { id: 'all', label: 'Todos', count: games.length },
    ];
    const teamNick = team ? getTeamNickname(team) : '';
    const recordText = `${team?.wins ?? 0}–${team?.losses ?? 0}`;

    return (
      <LandscapeFrame
        topBar={
          <LandscapeTopBar
            left={(
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Voltar à temporada"
                  onPress={onBack}
                  className="active:opacity-70"
                  style={{ width: LAYOUT.touch, height: LAYOUT.touch, marginLeft: -10, marginRight: -4, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 28, lineHeight: 30, color: COLORS.text }}>‹</Text>
                </Pressable>
                {team ? <TeamBadge teamId={team.id} width={38} height={24} style={{ borderRadius: 5 }} /> : null}
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 23, color: COLORS.text, textTransform: 'uppercase', flexShrink: 0 }}
                >
                  Calendário
                </Text>
              </>
            )}
            right={team ? (
              <Text
                numberOfLines={1}
                accessibilityLabel={`${teamNick}, campanha ${recordText}`}
                style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.textSoft, fontVariant: ['tabular-nums'] }}
              >
                {narrow ? recordText : `${teamNick} · ${recordText}`}
              </Text>
            ) : undefined}
          />
        }
      >
        <LandscapeColumns gap={narrow ? 8 : 12}>
          {/* Left (~230dp): campaign split summary + vertical filter list */}
          <LandscapeScrollCol width={narrow ? 196 : 230} gap={10}>
            <Panel padding={12} style={{ gap: 8 }}>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Campanha</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {[
                  ['Geral', recordText],
                  ['Casa', `${split.hw}–${split.hl}`],
                  ['Fora', `${split.aw}–${split.al}`],
                ].map(([l, v]) => (
                  <View key={l} style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 22, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                      {v}
                    </Text>
                    <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>{l}</Text>
                  </View>
                ))}
              </View>
              <BodyText size={12} color={COLORS.dim}>{played} de {games.length} jogos disputados.</BodyText>
            </Panel>

            <Panel padding={8} style={{ gap: 4 }}>
              {filterItems.map((it) => {
                const active = it.id === filter;
                return (
                  <Pressable
                    key={it.id}
                    accessibilityRole="tab"
                    accessibilityLabel={`${it.label}, ${it.count} jogos`}
                    aria-selected={active}
                    onPress={() => setFilter(it.id)}
                    className="active:opacity-75"
                    style={{
                      minHeight: LAYOUT.touch,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        fontFamily: FONT.cond700,
                        fontSize: 13,
                        letterSpacing: 0.9,
                        color: active ? COLORS.ctaInk : COLORS.muted,
                        textTransform: 'uppercase',
                      }}
                    >
                      {it.label}
                    </Text>
                    <Text
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: 14,
                        color: active ? COLORS.ctaInk : COLORS.dim,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {it.count}
                    </Text>
                  </Pressable>
                );
              })}
            </Panel>
          </LandscapeScrollCol>

          {/* Right: games grouped by season checkpoints, scrolling independently */}
          <LandscapeScrollCol flex={1} gap={10}>
            {list}
          </LandscapeScrollCol>
        </LandscapeColumns>
      </LandscapeFrame>
    );
  }

  return (
    <Screen
      header={<ContextBar title="Calendário" meta={team ? `${getTeamNickname(team)} · ${team.wins ?? 0}–${team.losses ?? 0}` : undefined} onBack={onBack} backA11y="Voltar à temporada" />}
    >
      <Body>
        {summary}
        {filters}
        {list}
      </Body>
    </Screen>
  );
};

export default CalendarScreen;
