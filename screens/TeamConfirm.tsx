import React from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Team, Player } from '../types';
import {
  getTeamNickname, getTeamCity, TEAM_TITLES, getTeamSalary, SALARY_CAP, getTeamAccent,
} from '../constants';
import { buildSeasonOwner, MANDATE_META } from '../services/ownerService';
import { PICK_WINDOW } from '../services/draftService';
import { teamRating } from '../services/formService';
import { COLORS, FONT, LAYOUT, withAlpha, onAccent, ovrColor } from '../src/theme/tokens';
import Screen, { HeroBackdrop, Body } from '../components/ui/Screen';
import { Panel, CtaButton, StatStrip, SectionLabel, BodyText, Name, Dock, TeamLogo, PlayerFace } from '../components/ui/kit';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, BackLink, Cols, Col } from '../components/desktop/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeFrame, LandscapeColumns, LandscapeCol } from '../components/ui/landscape';

// Design 2c ("Transmissão"). The team color arrives here, as the reward for the
// choice: a 300px flat block with the crest as a giant watermark, then the
// numbers, the owner's mandate (gold inset), the core and the coach.

interface TeamConfirmProps {
  team: Team;
  players: { [key: string]: Player };
  teams: Team[];
  onBack: () => void;
  onConfirm: () => void;
  // A career is already saved: signing here starts over on top of it.
  replacesSave?: boolean;
}

const HERO = 300;
const money = (v: number) => `$${Math.round(v / 1_000_000)}M`;

const TeamConfirm: React.FC<TeamConfirmProps> = ({ team, players, teams, onBack, onConfirm, replacesSave }) => {
  const ctaSub = replacesSave ? 'Substitui a carreira salva' : undefined;
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const accent = getTeamAccent(team.id);
  const ink = onAccent(accent.primary);
  const inkA = (a: number) => withAlpha(ink === '#ffffff' ? '#ffffff' : '#000000', a);

  const owner = buildSeasonOwner(team, teams, players);
  const mandate = MANDATE_META[owner.mandate];
  // Era data says "TBD" when it has no name; the coach is drawn on signing.
  const knownCoach = team.coach && team.coach !== 'TBD' ? team.coach : null;
  const salary = getTeamSalary(team, players);
  const rating = teamRating(team, players);
  const rank = [...teams].sort((a, b) => teamRating(b, players) - teamRating(a, players)).findIndex((t) => t.id === team.id) + 1;
  const titles = TEAM_TITLES[team.id] ?? 0;

  const core = team.roster
    .map((id) => players[id])
    .filter(Boolean)
    .sort((a, b) => b.ovr - a.ovr)
    .slice(0, 3);

  if (desktop) {
    return (
      <DPage
        padding={0}
        footer={<DDock><DCta label="Assinar como GM" sub={ctaSub} onPress={onConfirm} style={{ minHeight: 56 }} /></DDock>}
      >
        <View style={{ height: 380, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 5, backgroundColor: accent.primary }} />
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 5, backgroundColor: accent.secondary }} />
          <TeamLogo teamId={team.id} size={460} style={{ position: 'absolute', right: 40, top: -40, opacity: 0.22 }} />
          <View style={{ position: 'absolute', left: 64, top: 36 }}>
            <BackLink onPress={onBack} color={ink} />
          </View>
          <View style={{ position: 'absolute', left: 64, right: 64, bottom: 40, gap: 6 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 2.8, color: inkA(0.8) }}>
              {getTeamCity(team).toUpperCase()} · {team.conference === 'East' ? 'LESTE' : 'OESTE'}
            </Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 112, lineHeight: 100, color: ink, textTransform: 'uppercase' }}>
              {getTeamNickname(team)}
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: 16, color: inkA(0.9) }}>{titles} {titles === 1 ? 'título' : 'títulos'}</Text>
          </View>
        </View>

        <View style={{ borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingVertical: 14, paddingHorizontal: 54 }}>
          <StatStrip
            size={34}
            items={[
              { label: `Força · ${rank}º`, value: rating },
              { label: 'Folha', value: money(salary), color: salary > SALARY_CAP ? COLORS.warn : COLORS.text },
              { label: 'Escolhas', value: PICK_WINDOW },
            ]}
          />
        </View>

        <Cols gap={24} style={{ paddingVertical: 24, paddingHorizontal: 64 }}>
          <Col>
            <Panel bar={COLORS.gold} padding={0} style={{ paddingVertical: 18, paddingHorizontal: 20, gap: 8 }}>
              <SectionLabel color={COLORS.gold}>Mandato da diretoria</SectionLabel>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 28, lineHeight: 28, color: COLORS.text, textTransform: 'uppercase' }}>{mandate.label}</Text>
              <BodyText size={14}>Meta de {owner.targetWins} vitórias. {mandate.blurb}</BodyText>
              {knownCoach ? (
                <View className="flex-row justify-between items-center" style={{ paddingTop: 14, marginTop: 6, borderTopWidth: 1, borderTopColor: COLORS.line }}>
                  <SectionLabel>Técnico</SectionLabel>
                  <Name size={16}>{knownCoach}</Name>
                </View>
              ) : null}
            </Panel>
          </Col>
          <Col gap={0}>
            <SectionLabel>Peças principais</SectionLabel>
            {core.map((p) => (
              <View key={p.id} className="flex-row items-center" style={{ height: 56, gap: 12, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}>
                <Text style={{ width: 24, fontFamily: FONT.cond800, fontSize: 12, color: COLORS.dim }}>{p.pos}</Text>
                <PlayerFace player={p} teamId={team.id} size={40} style={{ borderRadius: 20 }} />
                <Name size={17} style={{ flex: 1 }}>{p.name}</Name>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
              </View>
            ))}
          </Col>
        </Cols>
      </DPage>
    );
  }

  // Phone landscape: franchise color block with crest and name on the left;
  // scrollable details on the right with "Assinar como GM" pinned at foot.
  if (landscape) {
    const narrow = windowWidth < 760;
    return (
      <LandscapeFrame>
        <LandscapeColumns
          gap={12}
          style={{ paddingTop: Math.max(10, insets.top), paddingBottom: 14 }}
        >
          <LandscapeCol
            flex={narrow ? 0.9 : 0.95}
            gap={0}
            style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: accent.primary }}
          >
            <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 18, justifyContent: 'space-between', overflow: 'hidden' }}>
              <TeamLogo teamId={team.id} size={narrow ? 190 : 230} style={{ position: 'absolute', right: -36, bottom: -24, opacity: 0.16 }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Voltar à escolha de franquia"
                onPress={onBack}
                className="active:opacity-65"
                style={{ minHeight: LAYOUT.touch, alignSelf: 'flex-start', justifyContent: 'center', paddingRight: 16 }}
              >
                <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 1.4, color: ink }}>‹ VOLTAR</Text>
              </Pressable>

              <View style={{ gap: 6 }}>
                <TeamLogo teamId={team.id} size={narrow ? 50 : 62} />
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 2, color: inkA(0.85), textTransform: 'uppercase' }}>
                  {getTeamCity(team)} · {team.conference === 'East' ? 'Leste' : 'Oeste'}
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.55}
                  style={{ fontFamily: FONT.cond800, fontSize: narrow ? 38 : 48, lineHeight: narrow ? 37 : 46, color: ink, textTransform: 'uppercase' }}
                >
                  {getTeamNickname(team)}
                </Text>
                <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13.5, color: inkA(0.9) }}>
                  {titles} {titles === 1 ? 'título' : 'títulos'}
                </Text>
              </View>
            </View>
            <View style={{ height: 5, backgroundColor: accent.secondary, flexShrink: 0 }} />
          </LandscapeCol>

          <LandscapeCol flex={1.15} gap={10}>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 10, paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
            >
              <Panel padding={10} radius={14}>
                <StatStrip
                  size={narrow ? 22 : 26}
                  items={[
                    { label: `Força · ${rank}º`, value: rating },
                    { label: 'Folha', value: money(salary), color: salary > SALARY_CAP ? COLORS.warn : COLORS.text },
                    { label: 'Escolhas', value: PICK_WINDOW },
                  ]}
                />
              </Panel>

              <Panel bar={COLORS.gold} padding={12} radius={14} style={{ gap: 5 }}>
                <SectionLabel color={COLORS.gold}>Mandato da diretoria</SectionLabel>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 21, lineHeight: 22, color: COLORS.text, textTransform: 'uppercase' }}>
                  {mandate.label}
                </Text>
                <BodyText size={13}>Meta de {owner.targetWins} vitórias. {mandate.blurb}</BodyText>
              </Panel>

              <Panel padding={12} radius={14} style={{ gap: 2 }}>
                <SectionLabel>Peças principais</SectionLabel>
                {core.map((p, i) => (
                  <View
                    key={p.id}
                    style={{
                      minHeight: LAYOUT.touch,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      borderBottomWidth: i < core.length - 1 ? 1 : 0,
                      borderBottomColor: COLORS.lineSoft,
                    }}
                  >
                    <Text style={{ width: 24, fontFamily: FONT.cond800, fontSize: 12, color: COLORS.dim }}>{p.pos}</Text>
                    <PlayerFace player={p} teamId={team.id} size={30} style={{ borderRadius: 15 }} />
                    <Name size={16} style={{ flex: 1 }}>{p.name}</Name>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: ovrColor(p.ovr), fontVariant: ['tabular-nums'] }}>{p.ovr}</Text>
                  </View>
                ))}
              </Panel>

              {knownCoach ? (
                <Panel padding={12} radius={14}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <SectionLabel>Técnico</SectionLabel>
                    <Name size={15} style={{ flexShrink: 1 }}>{knownCoach}</Name>
                  </View>
                </Panel>
              ) : null}
            </ScrollView>

            <View style={{ flexShrink: 0 }}>
              <CtaButton
                label="Assinar como GM"
                sub={ctaSub}
                onPress={onConfirm}
                size={narrow ? 16 : 18}
                style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
              />
            </View>
          </LandscapeCol>
        </LandscapeColumns>
      </LandscapeFrame>
    );
  }

  return (
    <Screen
      heroHeight={HERO}
      backdrop={<HeroBackdrop height={HERO + insets.top} primary={accent.primary} secondary={accent.secondary} />}
      footer={<Dock><CtaButton label="Assinar como GM" sub={ctaSub} onPress={onConfirm} size={20} /></Dock>}
    >
      <View style={{ height: HERO - 6, paddingHorizontal: 20, paddingTop: 4, overflow: 'hidden' }}>
        {/* The crest, oversized and half-transparent over the flat team color:
            the franchise's own colors carry the block instead of a tricode. */}
        <TeamLogo teamId={team.id} size={300} style={{ position: 'absolute', right: -60, top: -10, opacity: 0.22 }} />
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} className="active:opacity-60" style={{ alignSelf: 'flex-start' }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 14, letterSpacing: 1.4, color: ink }}>‹ VOLTAR</Text>
        </Pressable>
        <View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: 26, gap: 6 }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 2.4, color: inkA(0.8) }}>
            {getTeamCity(team).toUpperCase()} · {team.conference === 'East' ? 'LESTE' : 'OESTE'}
          </Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontFamily: FONT.cond800, fontSize: 64, lineHeight: 58, color: ink, textTransform: 'uppercase' }}>
            {getTeamNickname(team)}
          </Text>
          <Text style={{ fontFamily: FONT.body500, fontSize: 14, color: inkA(0.9) }}>
            {titles} {titles === 1 ? 'título' : 'títulos'}
          </Text>
        </View>
      </View>

      <View style={{ borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingVertical: 10, marginTop: 6 }}>
        <StatStrip
          size={28}
          items={[
            { label: `Força · ${rank}º`, value: rating },
            { label: 'Folha', value: money(salary), color: salary > SALARY_CAP ? COLORS.warn : COLORS.text },
            { label: 'Escolhas', value: PICK_WINDOW },
          ]}
        />
      </View>

      <Body top={16} gap={12}>
        <Panel bar={COLORS.gold} style={{ gap: 6 }}>
          <SectionLabel color={COLORS.gold}>Mandato da diretoria</SectionLabel>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 22, color: COLORS.text, textTransform: 'uppercase' }}>{mandate.label}</Text>
          <BodyText>Meta de {owner.targetWins} vitórias. {mandate.blurb}</BodyText>
        </Panel>

        <View>
          <SectionLabel>Peças principais</SectionLabel>
          {core.map((p, i) => (
            <View key={p.id} className="flex-row items-center" style={{ height: 42, gap: 10, borderBottomWidth: i < core.length - 1 ? 1 : 0, borderBottomColor: COLORS.lineSoft }}>
              <Text style={{ width: 24, fontFamily: FONT.cond800, fontSize: 12, color: COLORS.dim }}>{p.pos}</Text>
              <Name size={16} style={{ flex: 1 }}>{p.name}</Name>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
            </View>
          ))}
        </View>

        {knownCoach ? (
          <View className="flex-row justify-between items-center" style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: COLORS.line }}>
            <SectionLabel>Técnico</SectionLabel>
            <Name size={15}>{knownCoach}</Name>
          </View>
        ) : null}
      </Body>
    </Screen>
  );
};

export default TeamConfirm;
