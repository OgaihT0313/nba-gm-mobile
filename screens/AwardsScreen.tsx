import React from 'react';
import { View, Text, ScrollView, Pressable, useWindowDimensions } from 'react-native';

import { SeasonState, Player } from '../types';
import { getTeamAccent, getTeamNickname } from '../constants';
import { COLORS, SPACE, INK, FONT, LAYOUT, TYPE } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, MonoLabel, CtaButton, SectionLabel, TabHeader, BodyText, Name, TeamBadge, Dock } from '../components/ui/kit';
import { AwardCard, FinalsAwardCard } from '../components/AwardCards';
import AllNbaTeams from '../components/AllNbaTeams';
import AwardHistory from '../components/AwardHistory';
import SeasonSummaryCard from '../components/SeasonSummaryCard';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DTitle, Cols, Col } from '../components/desktop/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeFrame, LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';
import { useLeague } from '../components/LeagueContext';
import { eraEndYearOf } from '../src/eraYear';

// Design 3d — the one screen that deliberately breaks the system. When a
// champion exists, the page leaves #06080f for near-black #0a0803, the accent
// stops being the franchise color and becomes gold, the hero card jumps to the
// 32px radius, and even the CTA turns gold. That's the point: it happens once a
// season, and it should not look like a Tuesday.
//
// Before a champion is crowned the screen stays inside the system — same page,
// no gold, because there's nothing to celebrate yet.

interface AwardsScreenProps {
  season: SeasonState;
  onGoToPlayoffs: () => void;
  onStartNewSeason: () => void;
}

const AwardsScreen: React.FC<AwardsScreenProps> = ({ season, onGoToPlayoffs, onStartNewSeason }) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const champion = season.playoff?.champion ?? null;
  const playoffAwards = season.playoff?.awards;
  const hasPlayoffAwards = !!(playoffAwards?.eastConfFinalsMVP || playoffAwards?.westConfFinalsMVP || playoffAwards?.finalsMVP);
  const isChampionScreen = !!champion;
  const userWon = champion?.id === season.userTeamId;
  // awardHistory only grows when the champion is crowned, so until then the
  // season being played is one past it (it said "Temporada 1" in season 2).
  const seasonNumber = season.awardHistory.length + (champion ? 0 : 1);

  // "4-2" from the user's side of the Finals, when the Finals resolved.
  // Finals line, read positionally ("m[0]wins-m[1]wins").
  const finals = season.playoff?.finals;
  const finalsLine = (() => {
    if (!finals || !champion || !finals.s) return 'Campeão da NBA';
    const idx = finals.m.findIndex((t) => t?.id === champion.id);
    const opp = finals.m[1 - idx];
    const [a0, a1] = finals.s.split('-').map(Number);
    const mine = idx === 0 ? a0 : a1;
    const theirs = idx === 0 ? a1 : a0;
    return `Venceram o ${getTeamNickname(opp ?? undefined)} por ${mine}–${theirs} nas Finais`;
  })();
  // The year the title was won: the end year of the season just played.
  // (An era save's comes off the chain: it read the starting era's every year.)
  const endYear = eraEndYearOf(season) ?? 2026 + seasonNumber;

  const allNba = season.awards?.allNba && season.awards.allNba.length > 0
    ? <AllNbaTeams teams={season.awards.allNba} players={season.players} leagueTeams={season.teams} columns={desktop} />
    : null;
  const history = season.awardHistory.length > 0 ? <AwardHistory history={season.awardHistory} players={season.players} /> : null;
  const legacyStrip = (
    <View style={{ borderRadius: 16, backgroundColor: COLORS.goldPanel, paddingVertical: 12, flexDirection: 'row' }}>
      {[
        { v: season.gmLegacy.titles, l: 'Títulos', c: COLORS.gold },
        { v: season.gmLegacy.seasons, l: 'Temporadas', c: COLORS.text },
        { v: `${season.owner.confidence}%`, l: 'Confiança', c: COLORS.text },
      ].map((it, i) => (
        <View key={it.l} style={{ flex: 1, alignItems: 'center', gap: 1, borderLeftWidth: i ? 1 : 0, borderLeftColor: '#2A2414' }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 32 : 26, lineHeight: desktop ? 32 : 26, color: it.c }}>{it.v}</Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.5, color: COLORS.goldMeta, textTransform: 'uppercase' }}>{it.l}</Text>
        </View>
      ))}
    </View>
  );

  // PC: champion = full-width gold hero (name 96px, year 260px watermark),
  // honors and legacy side by side, All-NBA in three columns. Otherwise the
  // award cards in a grid of three.
  if (desktop) {
    const dock = season.status === 'offseason' ? (
      <DDock note="A offseason roda evolução, aposentadorias, contratos que vencem e abre o Draft." style={isChampionScreen ? { backgroundColor: COLORS.goldBg, borderTopColor: COLORS.goldLine } : undefined}>
        <DCta label="Ir para a offseason" sub="Draft e mercado" onPress={onStartNewSeason} gold={isChampionScreen} />
      </DDock>
    ) : season.status === 'playoffs_idle' ? (
      <DDock><DCta label="Ir para os playoffs" onPress={onGoToPlayoffs} /></DDock>
    ) : undefined;
    const grid = (items: React.ReactNode[]) => (
      <View className="flex-row flex-wrap" style={{ gap: 12 }}>
        {items.filter(Boolean).map((it, i) => <View key={i} style={{ width: '32%', flexGrow: 1 }}>{it}</View>)}
      </View>
    );
    return (
      <DPage background={isChampionScreen ? COLORS.goldBg : COLORS.bg} footer={dock}>
        {isChampionScreen ? (
          <View style={{ borderRadius: 24, backgroundColor: COLORS.gold, paddingHorizontal: 36, paddingVertical: 34, overflow: 'hidden', gap: 8 }}>
            <Text style={{ position: 'absolute', right: -14, bottom: -70, fontFamily: FONT.cond800, fontSize: 260, lineHeight: 260, color: 'rgba(26,20,5,0.09)' }}>{endYear}</Text>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 2.8, color: COLORS.goldInk }}>CAMPEÕES DA NBA</Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 96, lineHeight: 88, color: COLORS.goldInk, textTransform: 'uppercase' }}>{getTeamNickname(champion)}</Text>
            <Text style={{ fontFamily: FONT.body600, fontSize: 18, color: COLORS.goldInk }}>{finalsLine}</Text>
            {userWon ? (
              <View style={{ alignSelf: 'flex-start', marginTop: 8, backgroundColor: COLORS.goldInk, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 }}>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 1.3, color: COLORS.gold }}>{season.gmLegacy.titles}º TÍTULO DA CARREIRA</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <DTitle eyebrow={`Temporada ${seasonNumber}`} title="Prêmios" />
        )}

        <View style={{ marginTop: 26, gap: 22 }}>
          {season.awards ? (
            isChampionScreen ? (
              <Cols>
                <Col gap={0}>
                  <SectionLabel color={COLORS.goldMeta}>Honrarias da temporada</SectionLabel>
                  <View style={{ marginTop: 4 }}>
                    <GoldRow label="MVP" id={season.awards.mvp} season={season} tall />
                    {playoffAwards?.finalsMVP ? <GoldRow label="Finais" id={playoffAwards.finalsMVP} season={season} tall /> : null}
                    <GoldRow label="Defensor" id={season.awards.dpoy} season={season} tall />
                    <GoldRow label="Calouro" id={season.awards.roy} season={season} tall />
                    <GoldRow label="6º homem" id={season.awards.smoy} season={season} tall />
                    {season.awards.mip ? <GoldRow label="Evolução" id={season.awards.mip} season={season} tall /> : null}
                  </View>
                </Col>
                <Col width={440} gap={12}>
                  <SectionLabel color={COLORS.goldMeta}>Legado do GM</SectionLabel>
                  {legacyStrip}
                  {season.owner.note ? <BodyText color={COLORS.goldMeta}>“{season.owner.note}”</BodyText> : null}
                </Col>
              </Cols>
            ) : (
              <View style={{ gap: 10 }}>
                <SectionLabel>Temporada regular</SectionLabel>
                {grid([
                  <AwardCard key="mvp" title="MVP" winnerId={season.awards.mvp} players={season.players} teams={season.teams} />,
                  <AwardCard key="dpoy" title="Defensor do Ano" winnerId={season.awards.dpoy} players={season.players} teams={season.teams} />,
                  <AwardCard key="roy" title="Calouro do Ano" winnerId={season.awards.roy} players={season.players} teams={season.teams} />,
                  <AwardCard key="smoy" title="Sexto Homem" winnerId={season.awards.smoy} players={season.players} teams={season.teams} />,
                  season.awards.mip ? <AwardCard key="mip" title="Maior Evolução" winnerId={season.awards.mip} players={season.players} teams={season.teams} /> : null,
                ])}
              </View>
            )
          ) : (
            <Panel padding={16} style={{ maxWidth: 640 }}>
              <MonoLabel>Ainda não</MonoLabel>
              <BodyText style={{ marginTop: 8 }}>Os prêmios são anunciados quando a temporada regular termina.</BodyText>
            </Panel>
          )}

          {allNba}

          {hasPlayoffAwards && !isChampionScreen ? (
            <View style={{ gap: 10 }}>
              <SectionLabel>Playoffs</SectionLabel>
              {grid([
                playoffAwards!.eastConfFinalsMVP ? <AwardCard key="e" title="MVP da Final do Leste" winnerId={playoffAwards!.eastConfFinalsMVP} players={season.players} teams={season.teams} themed /> : null,
                playoffAwards!.westConfFinalsMVP ? <AwardCard key="w" title="MVP da Final do Oeste" winnerId={playoffAwards!.westConfFinalsMVP} players={season.players} teams={season.teams} themed /> : null,
                playoffAwards!.finalsMVP ? <FinalsAwardCard key="f" title="MVP das Finais" pId={playoffAwards!.finalsMVP} players={season.players} accentColor={getTeamAccent(season.playoff?.champion?.id).primary} /> : null,
              ])}
            </View>
          ) : null}

          {history}
        </View>
      </DPage>
    );
  }

  // Phone landscape: HubShell already provides the top tab bar (including gold
  // chrome on the champion screen). Left column spotlights the champion or MVP
  // with the primary CTA pinned at foot; right column scrolls remaining honors,
  // All-NBA teams, season summary, and champion history.
  if (landscape) {
    const narrow = windowWidth < 760;
    const lastRecord = season.seasonHistory?.[season.seasonHistory.length - 1];
    const primaryAction = season.status === 'offseason' ? (
      <CtaButton
        label="Ir para a offseason"
        sub={narrow ? undefined : 'Draft e mercado'}
        accessibilityLabel="Ir para a offseason. Draft e mercado"
        onPress={onStartNewSeason}
        gold={isChampionScreen}
        size={narrow ? 15 : 17}
        style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
      />
    ) : season.status === 'playoffs_idle' ? (
      <CtaButton
        label="Ir para os playoffs"
        onPress={onGoToPlayoffs}
        size={narrow ? 15 : 17}
        style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
      />
    ) : null;

    const landscapeLegacyStrip = (goldMode: boolean) => (
      <View
        style={{
          borderRadius: 14,
          backgroundColor: goldMode ? COLORS.goldPanel : COLORS.surface,
          paddingVertical: 10,
          flexDirection: 'row',
        }}
      >
        {[
          { v: season.gmLegacy.titles, l: 'Títulos', c: goldMode ? COLORS.gold : COLORS.text },
          { v: season.gmLegacy.seasons, l: 'Temporadas', c: COLORS.text },
          { v: `${season.owner.confidence}%`, l: 'Confiança', c: COLORS.text },
        ].map((it, i) => (
          <View
            key={it.l}
            style={{
              flex: 1,
              alignItems: 'center',
              gap: 1,
              borderLeftWidth: i ? 1 : 0,
              borderLeftColor: goldMode ? COLORS.goldLine : COLORS.line,
            }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: it.c, fontVariant: ['tabular-nums'] }}>
              {it.v}
            </Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: goldMode ? COLORS.goldMeta : COLORS.muted, textTransform: 'uppercase' }}>
              {it.l}
            </Text>
          </View>
        ))}
      </View>
    );

    return (
      <LandscapeFrame backgroundColor={isChampionScreen ? COLORS.goldBg : COLORS.bg}>
        <LandscapeColumns>
          <LandscapeCol flex={narrow ? 0.95 : 1} gap={10}>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 10, paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
            >
              <Text
                numberOfLines={1}
                style={[TYPE.label, { color: isChampionScreen ? COLORS.goldMeta : COLORS.muted }]}
              >
                {isChampionScreen
                  ? `Temporada ${seasonNumber} · ${endYear}`
                  : season.awards
                    ? `Temporada ${seasonNumber} · Prêmios da temporada`
                    : `Temporada ${seasonNumber} · Prêmios`}
              </Text>

              {isChampionScreen ? (
                <>
                  <View style={{ borderRadius: 18, backgroundColor: COLORS.gold, paddingHorizontal: 16, paddingVertical: 14, overflow: 'hidden', gap: 4 }}>
                    <Text style={{ position: 'absolute', right: -10, bottom: -28, fontFamily: FONT.cond800, fontSize: narrow ? 96 : 116, lineHeight: narrow ? 96 : 116, color: 'rgba(26,20,5,0.09)' }}>
                      {endYear}
                    </Text>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 2, color: COLORS.goldInk }}>
                      CAMPEÕES DA NBA
                    </Text>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.55}
                      style={{ fontFamily: FONT.cond800, fontSize: narrow ? 38 : 48, lineHeight: narrow ? 36 : 45, color: COLORS.goldInk, textTransform: 'uppercase' }}
                    >
                      {getTeamNickname(champion)}
                    </Text>
                    <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 18, color: COLORS.goldInk }}>
                      {finalsLine}
                    </Text>
                    {userWon ? (
                      <View style={{ alignSelf: 'flex-start', marginTop: 4, backgroundColor: COLORS.goldInk, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 }}>
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.1, color: COLORS.gold }}>
                          {season.gmLegacy.titles}º TÍTULO DA CARREIRA
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {playoffAwards?.finalsMVP ? (
                    <FinalsAwardCard
                      title="MVP das Finais"
                      pId={playoffAwards.finalsMVP}
                      players={season.players}
                      accentColor={COLORS.gold}
                      fill={COLORS.goldPanel}
                      metaColor={COLORS.goldMeta}
                    />
                  ) : null}

                  {landscapeLegacyStrip(true)}
                  {season.owner.note ? <BodyText size={12.5} color={COLORS.goldMeta}>“{season.owner.note}”</BodyText> : null}
                </>
              ) : season.awards ? (
                <>
                  <AwardCard title="MVP" winnerId={season.awards.mvp} players={season.players} teams={season.teams} />
                  {playoffAwards?.finalsMVP ? (
                    <FinalsAwardCard
                      title="MVP das Finais"
                      pId={playoffAwards.finalsMVP}
                      players={season.players}
                      accentColor={getTeamAccent(season.playoff?.champion?.id).primary}
                    />
                  ) : null}
                  {season.status === 'playoffs_idle' ? (
                    <BodyText size={12.5} color={COLORS.dim}>
                      Temporada regular encerrada. Os prêmios foram anunciados; agora começam os playoffs.
                    </BodyText>
                  ) : null}
                </>
              ) : (
                <>
                  <Panel padding={14} radius={14}>
                    <MonoLabel size={10}>Ainda não</MonoLabel>
                    <BodyText size={13} style={{ marginTop: 6 }}>
                      Os prêmios são anunciados quando a temporada regular termina.
                    </BodyText>
                  </Panel>
                  {landscapeLegacyStrip(false)}
                </>
              )}
            </ScrollView>

            {primaryAction ? <View style={{ flexShrink: 0 }}>{primaryAction}</View> : null}
          </LandscapeCol>

          <LandscapeScrollCol flex={1.08} gap={10} contentStyle={{ paddingBottom: 12 }}>
            {isChampionScreen ? (
              <>
                {season.awards ? (
                  <View style={{ backgroundColor: COLORS.goldPanel, borderRadius: 14, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4 }}>
                    <SectionLabel color={COLORS.goldMeta}>Honrarias da temporada</SectionLabel>
                    <View style={{ marginTop: 4 }}>
                      <GoldRow label="MVP" id={season.awards.mvp} season={season} landscape narrow={narrow} />
                      <GoldRow label="Defensor" id={season.awards.dpoy} season={season} landscape narrow={narrow} />
                      <GoldRow label="Calouro" id={season.awards.roy} season={season} landscape narrow={narrow} />
                      <GoldRow label="6º homem" id={season.awards.smoy} season={season} landscape narrow={narrow} />
                      {season.awards.mip ? <GoldRow label="Evolução" id={season.awards.mip} season={season} landscape narrow={narrow} /> : null}
                    </View>
                  </View>
                ) : null}

                {season.awards?.allNba && season.awards.allNba.length > 0 ? (
                  <AllNbaTeams teams={season.awards.allNba} players={season.players} leagueTeams={season.teams} gold />
                ) : null}

                {lastRecord ? <SeasonSummaryCard season={season} record={lastRecord} gold /> : null}

                {season.awardHistory.length > 0 ? (
                  <AwardHistory history={season.awardHistory} players={season.players} gold />
                ) : null}

                {season.status === 'offseason' ? (
                  <BodyText size={12.5} color={COLORS.goldMeta}>
                    A offseason roda a evolução dos jogadores, as aposentadorias, os contratos que vencem e abre o Draft de Recrutas.
                  </BodyText>
                ) : null}
              </>
            ) : season.awards ? (
              <>
                <SectionLabel>Demais prêmios</SectionLabel>
                <AwardCard title="Defensor do Ano" winnerId={season.awards.dpoy} players={season.players} teams={season.teams} />
                <AwardCard title="Calouro do Ano" winnerId={season.awards.roy} players={season.players} teams={season.teams} />
                <AwardCard title="Sexto Homem" winnerId={season.awards.smoy} players={season.players} teams={season.teams} />
                {season.awards.mip ? (
                  <AwardCard title="Maior Evolução" winnerId={season.awards.mip} players={season.players} teams={season.teams} />
                ) : null}

                {hasPlayoffAwards && (playoffAwards?.eastConfFinalsMVP || playoffAwards?.westConfFinalsMVP) ? (
                  <>
                    <SectionLabel>Playoffs</SectionLabel>
                    {playoffAwards.eastConfFinalsMVP ? (
                      <AwardCard title="MVP da Final do Leste" winnerId={playoffAwards.eastConfFinalsMVP} players={season.players} teams={season.teams} themed />
                    ) : null}
                    {playoffAwards.westConfFinalsMVP ? (
                      <AwardCard title="MVP da Final do Oeste" winnerId={playoffAwards.westConfFinalsMVP} players={season.players} teams={season.teams} themed />
                    ) : null}
                  </>
                ) : null}

                {season.awards.allNba && season.awards.allNba.length > 0 ? (
                  <AllNbaTeams teams={season.awards.allNba} players={season.players} leagueTeams={season.teams} />
                ) : null}

                {season.awardHistory.length > 0 ? (
                  <AwardHistory history={season.awardHistory} players={season.players} />
                ) : null}

                {season.status === 'offseason' ? (
                  <BodyText size={12.5} color={COLORS.dim}>
                    A offseason roda a evolução dos jogadores, as aposentadorias, os contratos que vencem e abre o Draft de Recrutas.
                  </BodyText>
                ) : null}
              </>
            ) : season.awardHistory.length > 0 ? (
              <AwardHistory history={season.awardHistory} players={season.players} />
            ) : (
              <Panel padding={14} radius={14} style={{ gap: 6 }}>
                <SectionLabel>O que entra aqui</SectionLabel>
                <BodyText size={13}>
                  Ao fim da temporada regular aparecem o MVP, Defensor do Ano, Calouro, Sexto Homem, Maior Evolução e os quintetos All-NBA. Depois das Finais, entra o campeão e o histórico da liga.
                </BodyText>
              </Panel>
            )}
          </LandscapeScrollCol>
        </LandscapeColumns>
      </LandscapeFrame>
    );
  }

  return (
    <Screen
      heroHeight={isChampionScreen ? 0 : 110}
      background={isChampionScreen ? COLORS.goldBg : COLORS.bg}
      footer={
        season.status === 'offseason' ? (
          <Dock style={isChampionScreen ? { backgroundColor: COLORS.goldBg, borderTopColor: COLORS.goldLine } : undefined}>
            <CtaButton label="Ir para a offseason" sub="Draft e mercado" onPress={onStartNewSeason} gold={isChampionScreen} />
          </Dock>
        ) : season.status === 'playoffs_idle' ? (
          <Dock><CtaButton label="Ir para os playoffs" onPress={onGoToPlayoffs} /></Dock>
        ) : undefined
      }
    >
      {isChampionScreen ? (
        /* ------------------------------------------------------- champion */
        <View style={{ marginHorizontal: 14, marginTop: 4, borderRadius: 24, backgroundColor: COLORS.gold, paddingHorizontal: 18, paddingVertical: 20, overflow: 'hidden', gap: 6 }}>
          <Text style={{ position: 'absolute', right: -10, bottom: -36, fontFamily: FONT.cond800, fontSize: 150, lineHeight: 150, color: 'rgba(26,20,5,0.09)' }}>
            {endYear}
          </Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 2.4, color: COLORS.goldInk }}>CAMPEÕES DA NBA</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontFamily: FONT.cond800, fontSize: 60, lineHeight: 54, color: COLORS.goldInk, textTransform: 'uppercase' }}>
            {getTeamNickname(champion)}
          </Text>
          <Text style={{ fontFamily: FONT.body600, fontSize: 15, color: COLORS.goldInk }}>{finalsLine}</Text>
          {userWon ? (
            <View style={{ alignSelf: 'flex-start', marginTop: 8, backgroundColor: COLORS.goldInk, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 }}>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.2, color: COLORS.gold }}>
                {season.gmLegacy.titles}º TÍTULO DA CARREIRA
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <TabHeader eyebrow={`Temporada ${seasonNumber}`} title="Prêmios da temporada" />
      )}

      <Body top={isChampionScreen ? 26 : SPACE.sm}>
        {/* Finals MVP leads on the champion screen — the hero-radius card. */}

        {/* The regular-season honors, as a three-up strip on the champion
            screen and as full cards otherwise. */}
        {season.awards ? (
          isChampionScreen ? (
            <View>
              <SectionLabel color={COLORS.goldMeta}>Honrarias da temporada</SectionLabel>
              <View style={{ marginTop: 4 }}>
                <GoldRow label="MVP" id={season.awards.mvp} season={season} />
                {playoffAwards?.finalsMVP ? <GoldRow label="Finais" id={playoffAwards.finalsMVP} season={season} /> : null}
                <GoldRow label="Defensor" id={season.awards.dpoy} season={season} />
                <GoldRow label="Calouro" id={season.awards.roy} season={season} />
                <GoldRow label="6º homem" id={season.awards.smoy} season={season} />
                {season.awards.mip ? <GoldRow label="Evolução" id={season.awards.mip} season={season} /> : null}
              </View>
            </View>
          ) : (
            <>
              <SectionLabel>Temporada regular</SectionLabel>
              <AwardCard title="MVP" winnerId={season.awards.mvp} players={season.players} teams={season.teams} />
              <AwardCard title="Defensor do Ano" winnerId={season.awards.dpoy} players={season.players} teams={season.teams} />
              <AwardCard title="Calouro do Ano" winnerId={season.awards.roy} players={season.players} teams={season.teams} />
              <AwardCard title="Sexto Homem" winnerId={season.awards.smoy} players={season.players} teams={season.teams} />
              {season.awards.mip ? (
                <AwardCard title="Maior Evolução" winnerId={season.awards.mip} players={season.players} teams={season.teams} />
              ) : null}
            </>
          )
        ) : (
          <Panel padding={16}>
            <MonoLabel>Ainda não</MonoLabel>
            <Text style={{ fontSize: 12, lineHeight: 18, color: INK.body, marginTop: 8 }}>
              Os prêmios são anunciados quando a temporada regular termina.
            </Text>
          </Panel>
        )}

        {/* GM legacy — the one number that survives the season reset. */}
        {isChampionScreen ? (
          legacyStrip
        ) : null}
        {isChampionScreen && season.owner.note ? (
          <BodyText color={COLORS.goldMeta}>“{season.owner.note}”</BodyText>
        ) : null}

        {allNba}

        {hasPlayoffAwards && !isChampionScreen ? (
          <>
            <SectionLabel>Playoffs</SectionLabel>
            {playoffAwards!.eastConfFinalsMVP ? (
              <AwardCard title="MVP da Final do Leste" winnerId={playoffAwards!.eastConfFinalsMVP} players={season.players} teams={season.teams} themed />
            ) : null}
            {playoffAwards!.westConfFinalsMVP ? (
              <AwardCard title="MVP da Final do Oeste" winnerId={playoffAwards!.westConfFinalsMVP} players={season.players} teams={season.teams} themed />
            ) : null}
            {playoffAwards!.finalsMVP ? (
              <FinalsAwardCard
                title="MVP das Finais"
                pId={playoffAwards!.finalsMVP}
                players={season.players}
                accentColor={getTeamAccent(season.playoff?.champion?.id).primary}
              />
            ) : null}
          </>
        ) : null}

        {history}

        {season.status === 'offseason' ? (
          <BodyText size={12.5} color={isChampionScreen ? COLORS.goldMeta : COLORS.dim}>
            A offseason roda a evolução dos jogadores, as aposentadorias, os contratos que vencem e abre o Draft de Recrutas.
          </BodyText>
        ) : null}
      </Body>
    </Screen>
  );
};

/** One honor in the champion screen's gold register: label · name/line · team. */
const GoldRow: React.FC<{ label: string; id?: string; season: SeasonState; tall?: boolean; landscape?: boolean; narrow?: boolean }> = ({ label, id, season, tall, landscape, narrow }) => {
  const league = useLeague();
  const p: Player | undefined = id ? season.players[id] : undefined;
  const team = id ? season.teams.find((t) => t.roster.includes(id)) : undefined;
  const st = p?.seasonStats;
  const openPlayer = landscape && p && league?.openPlayer ? () => league.openPlayer?.(p.id) : undefined;
  const stacked = Boolean(landscape && narrow);
  const content = stacked ? (
    <>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.2, color: COLORS.gold, textTransform: 'uppercase' }}>
          {label}
        </Text>
        <Name size={16}>{p?.name ?? '—'}</Name>
        {st ? (
          <Text numberOfLines={2} style={{ fontFamily: FONT.body500, fontSize: 12, lineHeight: 16, color: COLORS.goldMeta }}>
            {st.ppg.toFixed(1)} pts · {st.rpg.toFixed(1)} reb · {st.apg.toFixed(1)} ast{team?.id === season.userTeamId ? ' · seu jogador' : ''}
          </Text>
        ) : null}
      </View>
      {team ? <TeamBadge teamId={team.id} width={34} height={20} /> : null}
    </>
  ) : (
    <>
      <Text style={{ width: 72, fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.4, color: COLORS.gold, textTransform: 'uppercase' }}>{label}</Text>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Name size={16}>{p?.name ?? '—'}</Name>
        {st ? (
          <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.goldMeta }}>
            {st.ppg.toFixed(1)} pts · {st.rpg.toFixed(1)} reb · {st.apg.toFixed(1)} ast{team?.id === season.userTeamId ? ' · seu jogador' : ''}
          </Text>
        ) : null}
      </View>
      {team ? <TeamBadge teamId={team.id} width={34} height={20} /> : null}
    </>
  );
  if (openPlayer) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${p?.name ?? ''}`}
        onPress={openPlayer}
        className="flex-row items-center active:opacity-75"
        style={{ minHeight: 50, paddingVertical: stacked ? 7 : 5, gap: stacked ? 8 : 12, borderBottomWidth: 1, borderBottomColor: COLORS.goldLine }}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      className="flex-row items-center"
      style={landscape
        ? { minHeight: 50, paddingVertical: stacked ? 7 : 5, gap: stacked ? 8 : 12, borderBottomWidth: 1, borderBottomColor: COLORS.goldLine }
        : { height: tall ? 60 : 52, gap: 12, borderBottomWidth: 1, borderBottomColor: COLORS.goldLine }}
    >
      {content}
    </View>
  );
};

export default AwardsScreen;
