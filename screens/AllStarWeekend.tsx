import React from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';

import { AllStarResult, Player, Team } from '../types';
import { COLORS, FONT, LAYOUT, SPACE } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, TabHeader, SectionLabel, BodyText, Name, TeamBadge, PlayerFace } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DTitle, Cols, Col, Hover } from '../components/desktop/kit';
import { useLeague } from '../components/LeagueContext';
import PlayerPhoto from '../components/ui/PlayerPhoto';
import { tricodeOf } from '../constants';

// Design 4e ("Transmissão"). A split scoreboard — West red, East dark blue —
// the game MVP in a gold-inset card, both conferences' squads in columns, and
// the two contests as tiles. Saves from before the score was kept record only the winner, so
// the board says who won instead of inventing points.

interface AllStarWeekendProps {
  allStar?: AllStarResult;
  players: { [key: string]: Player };
  teams: Team[];
  allStarGame: number;
  userTeamId?: string;
}

const EAST_BG = '#1C2A42';
const EAST_INK = '#C9D7EE';

/** "Victor Wembanyama" -> "V. Wembanyama" for narrow landscape squad lists. */
const shortName = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name;
  return `${parts[0][0]}. ${parts.slice(1).join(' ')}`;
};

const AllStarWeekend: React.FC<AllStarWeekendProps> = ({ allStar, players, teams, allStarGame, userTeamId }) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const league = useLeague();
  const openPlayer = (id: string) => league?.openPlayer?.(id);
  const teamOf = (id: string) => teams.find((t) => t.roster.includes(id));

  if (!allStar) {
    if (desktop) {
      return (
        <DPage>
          <DTitle eyebrow="Meio da temporada" title="All-Star Weekend" />
          <Panel style={{ marginTop: 22, maxWidth: 640 }}>
            <BodyText>O All-Star Weekend acontece no jogo {allStarGame} da temporada regular.</BodyText>
          </Panel>
        </DPage>
      );
    }
    if (landscape) {
      return (
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
          <LandscapeColumns>
            <LandscapeCol flex={1}>
              <Panel bar={COLORS.gold} padding={16} style={{ gap: 6 }}>
                <SectionLabel color={COLORS.gold}>Meio da temporada</SectionLabel>
                <Name size={18}>All-Star Weekend</Name>
                <BodyText>O All-Star Weekend acontece no jogo {allStarGame} da temporada regular.</BodyText>
              </Panel>
            </LandscapeCol>
          </LandscapeColumns>
        </View>
      );
    }
    return (
      <Screen heroHeight={100}>
        <TabHeader eyebrow="Meio da temporada" title="All-Star Weekend" />
        <Body top={SPACE.sm}>
          <Panel>
            <BodyText>O All-Star Weekend acontece no jogo {allStarGame} da temporada regular.</BodyText>
          </Panel>
        </Body>
      </Screen>
    );
  }

  const mvp = players[allStar.mvpId];
  const mvpTeam = mvp ? teamOf(mvp.id) : undefined;
  const westWon = allStar.winner === 'west';
  // The final score when the save has it; older saves only know who won.
  const hasScore = allStar.eastScore !== undefined && allStar.westScore !== undefined;
  const westText = hasScore ? String(allStar.westScore) : westWon ? 'VENCEU' : '—';
  const eastText = hasScore ? String(allStar.eastScore) : !westWon ? 'VENCEU' : '—';


  const Squad: React.FC<{ ids: string[]; label: string; color: string }> = ({ ids, label, color }) => (
    <View style={{ flex: 1, minWidth: 0 }}>
      <SectionLabel color={color}>{label}</SectionLabel>
      <View style={{ marginTop: 4 }}>
        {ids.map((id) => players[id]).filter(Boolean).map((p) => {
          const t = teamOf(p.id);
          const RowWrap = desktop ? Hover : Pressable;
          return (
            <RowWrap key={p.id} onPress={() => openPlayer(p.id)} accessibilityLabel={p.name} style={{ flexDirection: 'row', alignItems: 'center', height: desktop ? 44 : 34, gap: 6, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}>
              <Name size={desktop ? 16 : 14} style={{ flex: 1 }}>{p.name}</Name>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 11, color: t?.id === userTeamId ? COLORS.gold : COLORS.dim }}>{(t ? tricodeOf(t.id) : '')}</Text>
            </RowWrap>
          );
        })}
      </View>
    </View>
  );

  const Contest: React.FC<{ label: string; id: string }> = ({ label, id }) => {
    const p = players[id];
    const t = p ? teamOf(p.id) : undefined;
    const Wrap = desktop ? Hover : Pressable;
    return (
      <Wrap onPress={p ? () => openPlayer(p.id) : undefined} accessibilityLabel={p?.name ?? label} style={{ flex: 1, borderRadius: 14 }}>
        <Panel padding={12} radius={14} style={{ gap: 3 }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.5, color: COLORS.muted }}>{label}</Text>
          <Name size={15} numberOfLines={2}>{p ? `${p.name}${t ? ` · ${tricodeOf(t.id)}` : ''}` : '—'}</Name>
        </Panel>
      </Wrap>
    );
  };

  // PC: the split board across the page, then both squads and a 360px column
  // with the MVP (with his photo) and the two contests.
  if (desktop) {
    return (
      <DPage>
        <DTitle eyebrow="Meio da temporada" title="All-Star Weekend" />
        <View style={{ marginTop: 22, borderRadius: 20, overflow: 'hidden', flexDirection: 'row', backgroundColor: COLORS.surface, height: 150 }}>
          <View style={{ flex: 1, backgroundColor: COLORS.west, paddingHorizontal: 28, justifyContent: 'center', gap: 4 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 2, color: 'rgba(255,255,255,0.85)' }}>OESTE</Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 64, lineHeight: 62, color: westWon ? '#fff' : 'rgba(255,255,255,0.45)' }}>{westText}</Text>
          </View>
          <View style={{ justifyContent: 'center', paddingHorizontal: 24 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 16, letterSpacing: 2.4, color: COLORS.dim }}>FINAL</Text>
          </View>
          <View style={{ flex: 1, backgroundColor: EAST_BG, paddingHorizontal: 28, justifyContent: 'center', alignItems: 'flex-end', gap: 4 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 2, color: '#9DBDEB' }}>LESTE</Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 64, lineHeight: 62, color: !westWon ? EAST_INK : 'rgba(201,215,238,0.4)' }}>{eastText}</Text>
          </View>
        </View>
        <Cols style={{ marginTop: 22 }}>
          <Col><Squad ids={allStar.westRoster} label="Oeste" color={COLORS.west} /></Col>
          <Col><Squad ids={allStar.eastRoster} label="Leste" color={COLORS.east} /></Col>
          <Col width={360}>
            {mvp ? (
              <Hover onPress={() => openPlayer(mvp.id)} accessibilityLabel={mvp.name} hoverStyle={{ opacity: 0.92 }} style={{ borderRadius: 16 }}>
              <Panel padding={0} bar={COLORS.gold}>
                <View style={{ height: 220, backgroundColor: COLORS.surface2, justifyContent: 'flex-end', overflow: 'hidden' }}>
                  <PlayerPhoto player={mvp} style={{ width: '100%', height: 210 }} contentFit="cover" contentPosition="top" />
                </View>
                <View style={{ padding: 16, gap: 4 }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.gold }}>MVP DO JOGO</Text>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: 28, lineHeight: 28, color: COLORS.text, textTransform: 'uppercase' }}>{mvp.name}</Text>
                  <View className="flex-row items-center" style={{ gap: 8, marginTop: 4 }}>
                    {mvpTeam ? <TeamBadge teamId={mvpTeam.id} width={34} height={22} /> : null}
                    <BodyText size={13}>{mvp.pos} · {mvp.ovr} OVR{mvpTeam?.id === userTeamId ? ' · seu jogador' : ''}</BodyText>
                  </View>
                </View>
              </Panel>
              </Hover>
            ) : null}
            <View className="flex-row" style={{ gap: 8 }}>
              <Contest label="TORNEIO DE 3" id={allStar.threePointWinnerId} />
              <Contest label="ENTERRADAS" id={allStar.dunkWinnerId} />
            </View>
          </Col>
        </Cols>
      </DPage>
    );
  }

  if (landscape) {
    const narrow = windowWidth < 760;
    const renderLandscapeContest = (label: string, id: string) => {
      const p = players[id];
      const t = p ? teamOf(p.id) : undefined;
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={p ? `${label}: ${p.name}` : label}
          onPress={p ? () => openPlayer(p.id) : undefined}
          disabled={!p}
          className="active:opacity-75"
          style={{ flex: 1, minWidth: 0, minHeight: LAYOUT.touch, borderRadius: 14 }}
        >
          <Panel padding={10} radius={14} style={{ flex: 1, justifyContent: 'center', gap: 3 }}>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
              {label}
            </Text>
            <Name size={14.5} numberOfLines={2}>
              {p ? `${p.name}${t ? ` · ${tricodeOf(t.id)}` : ''}` : '—'}
            </Name>
          </Panel>
        </Pressable>
      );
    };

    const renderLandscapeSquad = (ids: string[], label: string, color: string) => (
      <View
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          backgroundColor: COLORS.surface,
          borderRadius: 14,
          paddingHorizontal: narrow ? 8 : 10,
          paddingTop: 8,
          paddingBottom: 6,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            fontFamily: FONT.cond800,
            fontSize: 12,
            letterSpacing: 1.2,
            color,
            textTransform: 'uppercase',
            paddingBottom: 6,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.line,
            flexShrink: 0,
          }}
        >
          {label}
        </Text>
        <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
          {ids.map((id) => players[id]).filter((p): p is Player => !!p).map((p, i) => {
            const t = teamOf(p.id);
            const isMine = t?.id === userTeamId;
            return (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                accessibilityLabel={`${p.name}${t ? `, ${tricodeOf(t.id)}` : ''}`}
                onPress={() => openPlayer(p.id)}
                className="active:opacity-70"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: LAYOUT.touch,
                  gap: narrow ? 4 : 6,
                  paddingHorizontal: narrow ? 0 : 2,
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderTopColor: COLORS.lineSoft,
                }}
              >
                <Name size={narrow ? 13 : 14} style={{ flex: 1 }}>{narrow ? shortName(p.name) : p.name}</Name>
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 12,
                    color: isMine ? COLORS.gold : COLORS.dim,
                  }}
                >
                  {t ? tricodeOf(t.id) : ''}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );

    return (
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
        <LandscapeColumns gap={narrow ? 8 : 12}>
          {/* Left: conference scoreboard, MVP, and the two contests */}
          <LandscapeScrollCol flex={narrow ? 0.88 : 0.95} gap={8}>
            <View style={{ borderRadius: 14, overflow: 'hidden', flexDirection: 'row', backgroundColor: COLORS.surface }}>
              <View style={{ flex: 1, backgroundColor: COLORS.west, paddingHorizontal: narrow ? 8 : 12, paddingVertical: 10, gap: 2 }}>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.4, color: 'rgba(255,255,255,0.88)' }}>OESTE</Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  style={{ fontFamily: FONT.cond800, fontSize: narrow ? 26 : 34, lineHeight: narrow ? 28 : 36, color: westWon ? '#fff' : 'rgba(255,255,255,0.45)', fontVariant: ['tabular-nums'] }}
                >
                  {westText}
                </Text>
              </View>
              <View style={{ justifyContent: 'center', paddingHorizontal: narrow ? 6 : 8 }}>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.4, color: COLORS.dim }}>FINAL</Text>
              </View>
              <View style={{ flex: 1, backgroundColor: EAST_BG, paddingHorizontal: narrow ? 8 : 12, paddingVertical: 10, alignItems: 'flex-end', gap: 2 }}>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.4, color: '#9DBDEB' }}>LESTE</Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  style={{ fontFamily: FONT.cond800, fontSize: narrow ? 26 : 34, lineHeight: narrow ? 28 : 36, color: !westWon ? EAST_INK : 'rgba(201,215,238,0.4)', fontVariant: ['tabular-nums'] }}
                >
                  {eastText}
                </Text>
              </View>
            </View>

            {mvp ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`MVP do jogo: ${mvp.name}`}
                onPress={() => openPlayer(mvp.id)}
                className="active:opacity-80"
                style={{ minHeight: LAYOUT.touch }}
              >
                <Panel bar={COLORS.gold} padding={narrow ? 8 : 10} radius={14} style={{ flexDirection: 'row', alignItems: 'center', gap: narrow ? 8 : 10 }}>
                  <PlayerFace player={mvp} teamId={mvpTeam?.id} size={narrow ? 38 : 46} style={{ borderRadius: 10 }} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.2, color: COLORS.gold }}>MVP DO JOGO</Text>
                    <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: narrow ? 16 : 18, lineHeight: narrow ? 18 : 20, color: COLORS.text, textTransform: 'uppercase' }}>
                      {mvp.name}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                      {mvp.pos} · {mvp.ovr} OVR{mvpTeam?.id === userTeamId ? ' · seu jogador' : ''}
                    </Text>
                  </View>
                  {mvpTeam ? <TeamBadge teamId={mvpTeam.id} width={narrow ? 32 : 38} height={narrow ? 22 : 26} /> : null}
                </Panel>
              </Pressable>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 8 }}>
              {renderLandscapeContest('TORNEIO DE 3', allStar.threePointWinnerId)}
              {renderLandscapeContest('ENTERRADAS', allStar.dunkWinnerId)}
            </View>
          </LandscapeScrollCol>

          {/* Right: West and East rosters side by side, scrolling independently */}
          <LandscapeCol flex={narrow ? 1.22 : 1.15} gap={0}>
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: narrow ? 6 : 8 }}>
              {renderLandscapeSquad(allStar.westRoster, 'Oeste', COLORS.west)}
              {renderLandscapeSquad(allStar.eastRoster, 'Leste', COLORS.east)}
            </View>
          </LandscapeCol>
        </LandscapeColumns>
      </View>
    );
  }

  return (
    <Screen heroHeight={100}>
      <TabHeader eyebrow="Meio da temporada" title="All-Star Weekend" />

      <Body top={SPACE.sm}>
        <View style={{ borderRadius: 20, overflow: 'hidden', flexDirection: 'row', backgroundColor: COLORS.surface }}>
          <View style={{ flex: 1, backgroundColor: COLORS.west, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12, gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: 'rgba(255,255,255,0.85)' }}>OESTE</Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 34, lineHeight: 36, color: westWon ? '#fff' : 'rgba(255,255,255,0.45)' }}>{westText}</Text>
          </View>
          <View style={{ justifyContent: 'center', paddingHorizontal: 10 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.7, color: COLORS.dim }}>FINAL</Text>
          </View>
          <View style={{ flex: 1, backgroundColor: EAST_BG, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12, alignItems: 'flex-end', gap: 2 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: '#9DBDEB' }}>LESTE</Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 34, lineHeight: 36, color: !westWon ? EAST_INK : 'rgba(201,215,238,0.4)' }}>{eastText}</Text>
          </View>
        </View>

        {mvp ? (
          <Pressable accessibilityRole="button" accessibilityLabel={mvp.name} onPress={() => openPlayer(mvp.id)} className="active:opacity-80">
          <Panel bar={COLORS.gold} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.gold }}>MVP DO JOGO</Text>
              <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 21, color: COLORS.text, textTransform: 'uppercase' }}>{mvp.name}</Text>
              <BodyText size={12.5}>{mvp.pos} · {mvp.ovr} OVR{mvpTeam?.id === userTeamId ? ' · seu jogador' : ''}</BodyText>
            </View>
            {mvpTeam ? <TeamBadge teamId={mvpTeam.id} width={44} height={30} /> : null}
          </Panel>
          </Pressable>
        ) : null}

        <View className="flex-row" style={{ gap: 8 }}>
          <Squad ids={allStar.westRoster} label="Oeste" color={COLORS.west} />
          <Squad ids={allStar.eastRoster} label="Leste" color={COLORS.east} />
        </View>

        <View className="flex-row" style={{ gap: 8 }}>
          <Contest label="TORNEIO DE 3" id={allStar.threePointWinnerId} />
          <Contest label="ENTERRADAS" id={allStar.dunkWinnerId} />
        </View>
      </Body>
    </Screen>
  );
};

export default AllStarWeekend;
