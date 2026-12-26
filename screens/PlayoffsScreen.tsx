import React, { useState } from 'react';
import { View, Text, ScrollView, useWindowDimensions } from 'react-native';

import { SeasonState, PlayoffSeries, PlayoffStage } from '../types';
import { getTeamNickname } from '../constants';
import { COLORS, FONT, LAYOUT, SPACE } from '../src/theme/tokens';
import { useTheme } from '../src/theme/ThemeProvider';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, CtaButton, TabHeader, SectionLabel, BodyText, TeamBadge, Name, Dock } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeCol } from '../components/ui/landscape';
import PlayoffBracket, { seriesWins } from '../components/PlayoffBracket';
import { simulationEngine } from '../services/simulationService';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DTitle, Cols, Col } from '../components/desktop/kit';

// Design 1d ("Transmissão"). The converging bracket (see PlayoffBracket), the
// stage as chips, your current series as its own card, and your run so far —
// "caminho até aqui" is the thing you want after four rounds.

interface PlayoffsScreenProps {
  season: SeasonState;
  onAdvanceRound: () => void;
  /** Opens the user's pending Game 7 in the 3D screen. */
  onPlayDecider: () => void;
}

const STAGE_LABEL: Record<string, string> = {
  none: 'Aguardando',
  playin: 'Play-in',
  round1: 'Primeira rodada',
  semis: 'Semifinais de conferência',
  confFinals: 'Finais de conferência',
  finals: 'Finais da NBA',
  complete: 'Campeão definido',
};

const STAGE_ORDER = ['playin', 'round1', 'semis', 'confFinals', 'finals'] as const;
const STAGE_SHORT: Record<(typeof STAGE_ORDER)[number], string> = {
  playin: 'Play-in',
  round1: '1ª rodada',
  semis: 'Semis',
  confFinals: 'Finais conf',
  finals: 'Finais',
};

const STAGE_NARROW: Record<(typeof STAGE_ORDER)[number], string> = {
  playin: 'Play-in',
  round1: '1ª rod.',
  semis: 'Semis',
  confFinals: 'F. conf',
  finals: 'Finais',
};

const stageShortOf = (stage: PlayoffStage): string => {
  switch (stage) {
    case 'playin': return STAGE_SHORT.playin;
    case 'round1': return STAGE_SHORT.round1;
    case 'semis': return STAGE_SHORT.semis;
    case 'confFinals': return STAGE_SHORT.confFinals;
    case 'finals': return STAGE_SHORT.finals;
    default: return '';
  }
};

/**
 * Where the bracket actually is. SeasonState.playoffStage exists but nothing
 * ever advances it — App.tsx only ever writes 'none' — so trusting it left this
 * screen permanently titled "Aguardando" with every stage chip dimmed, even
 * mid-Finals. Reading the bracket itself is the only source of truth.
 */
const deriveStage = (season: SeasonState): PlayoffStage => {
  const p = season.playoff;
  if (!p) return 'none';
  if (p.champion) return 'complete';
  if (p.finals) return 'finals';
  const hasTeams = (list: PlayoffSeries[]) => list.some((s) => s.m[0] || s.m[1]);
  if (hasTeams(p.east.bracket.round3) || hasTeams(p.west.bracket.round3)) return 'confFinals';
  if (hasTeams(p.east.bracket.round2) || hasTeams(p.west.bracket.round2)) return 'semis';
  if (hasTeams(p.east.bracket.round1) || hasTeams(p.west.bracket.round1)) return 'round1';
  if (p.east.playIn || p.west.playIn) return 'playin';
  return 'none';
};

const PlayoffsScreen: React.FC<PlayoffsScreenProps> = ({ season, onAdvanceRound, onPlayDecider }) => {
  const { accent } = useTheme();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [bracketHeight, setBracketHeight] = useState(0);
  const stage = deriveStage(season);
  const stageIndex = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number]);

  // Every series the user has already played, in order — their run so far.
  const path: { round: string; opponent: string; score: string; won: boolean }[] = [];
  if (season.playoff) {
    const rounds: [string, PlayoffSeries[]][] = [
      ['1ª rodada', [...season.playoff.east.bracket.round1, ...season.playoff.west.bracket.round1]],
      ['Semis', [...season.playoff.east.bracket.round2, ...season.playoff.west.bracket.round2]],
      ['Finais conf', [...season.playoff.east.bracket.round3, ...season.playoff.west.bracket.round3]],
      ['Finais', season.playoff.finals ? [season.playoff.finals] : []],
    ];
    rounds.forEach(([label, list]) => {
      list.forEach((s) => {
        if (!s.w || !s.s) return;
        const mineIdx = s.m.findIndex((t) => t?.id === season.userTeamId);
        if (mineIdx === -1) return;
        const other = s.m[1 - mineIdx];
        const parts = s.s.split('-').map(Number);
        const mine = parts[mineIdx] ?? 0;
        const theirs = parts[1 - mineIdx] ?? 0;
        path.push({
          round: label,
          opponent: getTeamNickname(other ?? undefined),
          score: `${mine}-${theirs}`,
          won: s.w.id === season.userTeamId,
        });
      });
    });
  }

  // The user's series right now: the one still being played, else the last
  // one they played.
  const allSeries: PlayoffSeries[] = season.playoff
    ? [
        ...season.playoff.west.bracket.round1, ...season.playoff.east.bracket.round1,
        ...season.playoff.west.bracket.round2, ...season.playoff.east.bracket.round2,
        ...season.playoff.west.bracket.round3, ...season.playoff.east.bracket.round3,
        ...(season.playoff.finals ? [season.playoff.finals] : []),
      ]
    : [];
  const mineAll = allSeries.filter((s) => s.m.some((t) => t?.id === season.userTeamId) && s.m[0] && s.m[1]);
  const current = mineAll.find((s) => !s.w) ?? mineAll[mineAll.length - 1];
  const curIdx = current ? current.m.findIndex((t) => t?.id === season.userTeamId) : -1;
  const curOpp = current && curIdx !== -1 ? current.m[1 - curIdx] : null;
  const [w0, w1] = current ? seriesWins(current) : [0, 0];
  const myWins = curIdx === 0 ? w0 : w1;
  const oppWins = curIdx === 0 ? w1 : w0;
  const played = myWins + oppWins;

  // One line, scrolled sideways on a phone: wrapped, the checkmarks pushed
  // "Finais" alone onto a second row (phone playthrough, 2026-10-11).
  const narrowLandscape = landscape && windowWidth < 760;
  const stageChips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: narrowLandscape ? 4 : 6 }} style={{ flexGrow: 0 }}>
      {STAGE_ORDER.map((s, i) => {
        // A season before 2020-21 has no play-in (PlayoffState.format).
        if (s === 'playin' && season.playoff?.format && !season.playoff.format.playIn) return null;
        const done = (landscape && stage === 'complete') || stageIndex > i;
        const cur = stageIndex === i;
        return (
          <View
            key={s}
            accessibilityLabel={narrowLandscape ? `${STAGE_LABEL[s]}${done ? ', concluída' : ''}` : undefined}
            style={{ paddingHorizontal: desktop ? 14 : narrowLandscape ? 7 : 10, height: desktop ? 34 : 28, justifyContent: 'center', borderRadius: 9, backgroundColor: cur ? COLORS.ctaFill : COLORS.surface2 }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 13 : 12, letterSpacing: narrowLandscape ? 0.5 : 1, color: cur ? COLORS.ctaInk : done ? COLORS.muted : COLORS.faint, textTransform: 'uppercase' }}>
              {narrowLandscape ? STAGE_NARROW[s] : STAGE_SHORT[s]}{done ? ' ✓' : ''}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );

  const bracket = season.playoff ? (
    <PlayoffBracket playoffState={season.playoff} userTeamId={season.userTeamId} />
  ) : (
    <Panel>
      <SectionLabel>Ainda não</SectionLabel>
      <BodyText style={{ marginTop: 6 }}>Os playoffs começam depois dos 82 jogos da temporada regular.</BodyText>
    </Panel>
  );

  const seriesCard = current && curOpp ? (
    <Panel bar={accent.primary} padding={desktop ? 18 : 14} style={{ gap: 12 }}>
      <SectionLabel>{current.w ? (current.w.id === season.userTeamId ? 'Sua série · vencida' : 'Sua série · eliminado') : 'Sua série'}</SectionLabel>
      <View className="flex-row items-center" style={{ gap: desktop ? 14 : 10 }}>
        <TeamBadge teamId={season.userTeamId} width={desktop ? 56 : 44} height={desktop ? 38 : 30} />
        <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 44 : 34, lineHeight: desktop ? 44 : 34, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
          {myWins}–{oppWins}
        </Text>
        <TeamBadge teamId={curOpp.id} width={desktop ? 56 : 44} height={desktop ? 38 : 30} />
        {desktop ? <Name size={18} style={{ flex: 1 }}>vs {getTeamNickname(curOpp)}</Name> : <View className="flex-1" />}
      </View>
      <View className="flex-row" style={{ gap: 5 }}>
        {Array.from({ length: 7 }, (_, i) => (
          <View
            key={i}
            style={{
              flex: 1, height: desktop ? 34 : 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center',
              backgroundColor: i < played ? COLORS.surface2 : 'transparent',
              borderWidth: i === played && !current.w ? 1 : 0, borderColor: COLORS.text,
            }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 12, color: i < played ? COLORS.muted : COLORS.faint }}>{i + 1}</Text>
          </View>
        ))}
      </View>
    </Panel>
  ) : null;

  const pathCard = path.length > 0 ? (
    <Panel padding={0}>
      <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 }}>
        <SectionLabel>Caminho até aqui</SectionLabel>
      </View>
      {path.map((p, i) => (
        <View key={i} className="flex-row items-center" style={{ gap: 10, height: desktop ? 46 : 40, paddingHorizontal: 14, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft }}>
          <Text style={{ width: 90, fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 0.8, color: COLORS.dim, textTransform: 'uppercase' }}>{p.round}</Text>
          <Name size={15} style={{ flex: 1 }}>vs {p.opponent}</Name>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: p.won ? COLORS.good : COLORS.bad }}>{p.score}</Text>
        </View>
      ))}
    </Panel>
  ) : null;

  // The deciding game is game 7 of a best of 7, game 5 of a best of 5 (the
  // first round until 2002-03 in an era save), game 3 of a best of 3.
  const deciderGames = season.playoff?.pendingDecider ? simulationEngine.seriesBestOf(season.playoff, season.playoff.pendingDecider) : 7;
  const tied = Math.floor(deciderGames / 2);
  const decider = { label: `Jogar o jogo ${deciderGames}`, note: `A série está ${tied}-${tied}.` };

  if (desktop) {
    return (
      <DPage
        footer={
          season.playoff?.pendingDecider ? (
            <DDock note={decider.note}><DCta label={decider.label} sub="Na quadra 3D" onPress={onPlayDecider} /></DDock>
          ) : season.status === 'playoffs_idle' ? (
            <DDock><DCta label="Simular rodada" sub={stageShortOf(stage)} onPress={onAdvanceRound} /></DDock>
          ) : undefined
        }
      >
        <DTitle eyebrow={`Temporada ${season.gmLegacy.seasons + 1} · ${STAGE_LABEL[stage] ?? ''}`} title="Playoffs" right={stageChips} />
        <View style={{ marginTop: 24, alignItems: 'center' }}>
          <View style={{ width: '100%', maxWidth: 1098 }}>{bracket}</View>
        </View>
        {seriesCard || pathCard ? (
          <Cols style={{ marginTop: 24 }}>
            <Col>{seriesCard}</Col>
            <Col>{pathCard}</Col>
          </Cols>
        ) : null}
      </DPage>
    );
  }

  if (landscape) {
    const narrow = windowWidth < 760;
    const p = season.playoff;

    if (!p) {
      return (
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
          <LandscapeColumns>
            <LandscapeCol flex={1} gap={10}>
              {stageChips}
              <Panel bar={COLORS.gold} padding={16} style={{ gap: 6 }}>
                <SectionLabel color={COLORS.gold}>Ainda não</SectionLabel>
                <BodyText>Os playoffs começam depois dos 82 jogos da temporada regular.</BodyText>
              </Panel>
            </LandscapeCol>
          </LandscapeColumns>
        </View>
      );
    }

    // Check play-in involvement and first-round byes (old 12-team era format).
    const playInList: PlayoffSeries[] = [
      ...(p.west.playIn ? [p.west.playIn.sevenEight, p.west.playIn.nineTen, p.west.playIn.finalSeed] : []),
      ...(p.east.playIn ? [p.east.playIn.sevenEight, p.east.playIn.nineTen, p.east.playIn.finalSeed] : []),
    ];
    const myPlayIn = playInList.filter((s) => s.m.some((t) => t?.id === season.userTeamId));
    const activePlayIn = myPlayIn.find((s) => !s.w && s.m[0] && s.m[1]) ?? myPlayIn[myPlayIn.length - 1];
    const hasRound1Bye = !current && [...p.west.bracket.round1, ...p.east.bracket.round1]
      .some((s) => s.bye && s.m[0]?.id === season.userTeamId);

    // Match the current series' best-of length (3, 5, or 7 across eras).
    const bestOfForCurrent = (() => {
      if (!current || !p.format) return 7;
      if (p.finals === current) return p.format.bestOf[3];
      if (p.west.bracket.round3.includes(current) || p.east.bracket.round3.includes(current)) return p.format.bestOf[2];
      if (p.west.bracket.round2.includes(current) || p.east.bracket.round2.includes(current)) return p.format.bestOf[1];
      return p.format.bestOf[0];
    })();

    const hasAction = !!p.pendingDecider || season.status === 'playoffs_idle';
    const rightColWidth = narrow ? 148 : 192;
    const effectiveBracketH = bracketHeight > 0 ? bracketHeight : Math.max(180, windowHeight - 104);

    const landscapeSeriesCard = current && curOpp ? (
      <Panel bar={accent.primary} padding={narrow ? 10 : 12} style={{ gap: 8 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
          {current.w ? (current.w.id === season.userTeamId ? 'Série vencida' : 'Eliminado') : 'Sua série'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <TeamBadge teamId={season.userTeamId} width={narrow ? 34 : 40} height={narrow ? 22 : 26} />
          <Text style={{ fontFamily: FONT.cond800, fontSize: narrow ? 24 : 30, lineHeight: narrow ? 26 : 32, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
            {myWins}–{oppWins}
          </Text>
          <TeamBadge teamId={curOpp.id} width={narrow ? 34 : 40} height={narrow ? 22 : 26} />
        </View>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond600, fontSize: 13, color: COLORS.textSoft }}>
          vs {getTeamNickname(curOpp)}
        </Text>
        <View style={{ flexDirection: 'row', gap: 3 }}>
          {Array.from({ length: bestOfForCurrent }, (_, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: 22,
                borderRadius: 5,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: i < played ? COLORS.surface2 : 'transparent',
                borderWidth: i === played && !current.w ? 1 : 0,
                borderColor: COLORS.text,
              }}
            >
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, color: i < played ? COLORS.muted : COLORS.faint }}>{i + 1}</Text>
            </View>
          ))}
        </View>
      </Panel>
    ) : hasRound1Bye ? (
      <Panel bar={accent.primary} padding={narrow ? 10 : 12} style={{ gap: 4 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
          Sua série
        </Text>
        <Name size={15}>Folga na 1ª rodada</Name>
        <BodyText size={12} color={COLORS.dim}>Avançou direto às semifinais.</BodyText>
      </Panel>
    ) : stage === 'playin' && activePlayIn ? (
      (() => {
        const idx = activePlayIn.m.findIndex((t) => t?.id === season.userTeamId);
        const opp = idx !== -1 ? activePlayIn.m[1 - idx] : null;
        const [pw0, pw1] = seriesWins(activePlayIn);
        const mw = idx === 0 ? pw0 : pw1;
        const ow = idx === 0 ? pw1 : pw0;
        return (
          <Panel bar={accent.primary} padding={narrow ? 10 : 12} style={{ gap: 6 }}>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
              Seu play-in
            </Text>
            {opp ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <TeamBadge teamId={season.userTeamId} width={narrow ? 34 : 40} height={narrow ? 22 : 26} />
                  <Text style={{ fontFamily: FONT.cond800, fontSize: narrow ? 22 : 26, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                    {activePlayIn.w ? `${mw}–${ow}` : 'VS'}
                  </Text>
                  <TeamBadge teamId={opp.id} width={narrow ? 34 : 40} height={narrow ? 22 : 26} />
                </View>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond600, fontSize: 13, color: COLORS.textSoft }}>
                  vs {getTeamNickname(opp)}
                </Text>
              </>
            ) : (
              <BodyText size={12} color={COLORS.dim}>Aguardando definição do adversário.</BodyText>
            )}
          </Panel>
        );
      })()
    ) : !p.champion ? (
      <Panel padding={narrow ? 10 : 12} style={{ gap: 4 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
          Fora dos playoffs
        </Text>
        <BodyText size={12} color={COLORS.dim}>
          {myPlayIn.length > 0 ? 'Eliminado no play-in desta temporada.' : 'Seu time não se classificou nesta temporada.'}
        </BodyText>
      </Panel>
    ) : null;

    const landscapeChampionCard = p.champion ? (
      <Panel bar={COLORS.gold} padding={narrow ? 10 : 12} style={{ gap: 6 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
          Campeão
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TeamBadge teamId={p.champion.id} width={36} height={24} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Name size={15}>{getTeamNickname(p.champion)}</Name>
            {p.champion.id === season.userTeamId ? (
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, color: COLORS.gold }}>Título conquistado</Text>
            ) : null}
          </View>
        </View>
      </Panel>
    ) : null;

    const landscapePathCard = path.length > 0 ? (
      <Panel padding={0}>
        <View style={{ paddingHorizontal: narrow ? 10 : 12, paddingTop: 9, paddingBottom: 4 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted, textTransform: 'uppercase' }}>
            Caminho até aqui
          </Text>
        </View>
        {path.map((item, i) => (
          <View
            key={i}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 34,
              paddingHorizontal: narrow ? 10 : 12,
              paddingVertical: 4,
              borderTopWidth: i ? 1 : 0,
              borderTopColor: COLORS.lineSoft,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, color: COLORS.dim, textTransform: 'uppercase' }}>
                {item.round}
              </Text>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond600, fontSize: 13, color: COLORS.text }}>
                vs {item.opponent}
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 15, color: item.won ? COLORS.good : COLORS.bad, fontVariant: ['tabular-nums'] }}>
              {item.score}
            </Text>
          </View>
        ))}
      </Panel>
    ) : null;

    return (
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
        <LandscapeColumns gap={narrow ? 8 : 12}>
          {/* Left: compact stage chips + full converging bracket */}
          <LandscapeCol flex={1} gap={6}>
            <View style={{ flexShrink: 0 }}>{stageChips}</View>
            <View
              style={{ flex: 1, minHeight: 0, minWidth: 0 }}
              onLayout={(e) => {
                const h = Math.round(e.nativeEvent.layout.height);
                if (h > 0 && h !== bracketHeight) setBracketHeight(h);
              }}
            >
              <PlayoffBracket
                playoffState={p}
                userTeamId={season.userTeamId}
                compact
                height={effectiveBracketH}
              />
            </View>
          </LandscapeCol>

          {/* Right: champion/series/path scroll + pinned primary CTA at foot */}
          <LandscapeCol width={rightColWidth} gap={8}>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 8, paddingBottom: 2 }}
              showsVerticalScrollIndicator={false}
            >
              {landscapeChampionCard}
              {landscapeSeriesCard}
              {landscapePathCard}
            </ScrollView>

            {hasAction ? (
              <View style={{ flexShrink: 0 }}>
                {p.pendingDecider ? (
                  <CtaButton
                    label={decider.label}
                    accessibilityLabel={`${decider.label}. ${decider.note} Na quadra 3D.`}
                    size={narrow ? 14 : 16}
                    style={{ paddingHorizontal: narrow ? 10 : 14 }}
                    onPress={onPlayDecider}
                  />
                ) : (
                  <CtaButton
                    label="Simular rodada"
                    accessibilityLabel={`Simular rodada: ${STAGE_LABEL[stage] ?? 'Playoffs'}`}
                    size={narrow ? 14 : 16}
                    style={{ paddingHorizontal: narrow ? 10 : 14 }}
                    onPress={onAdvanceRound}
                  />
                )}
              </View>
            ) : null}
          </LandscapeCol>
        </LandscapeColumns>
      </View>
    );
  }

  return (
    <Screen
      heroHeight={120}
      footer={
        season.playoff?.pendingDecider ? (
          <Dock><CtaButton label={decider.label} sub="Na quadra 3D" onPress={onPlayDecider} /></Dock>
        ) : season.status === 'playoffs_idle' ? (
          <Dock><CtaButton label="Simular rodada" sub={stageShortOf(stage)} onPress={onAdvanceRound} /></Dock>
        ) : undefined
      }
    >
      <TabHeader eyebrow={`Temporada ${season.gmLegacy.seasons + 1}`} title={STAGE_LABEL[stage] ?? 'Playoffs'} />
      <View style={{ paddingHorizontal: LAYOUT.gutter, marginTop: SPACE.xs }}>{stageChips}</View>

      <Body top={SPACE.md}>
        {seriesCard}
        {bracket}
        {pathCard}
      </Body>
    </Screen>
  );
};

export default PlayoffsScreen;
