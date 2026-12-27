import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, FlatList, useWindowDimensions } from 'react-native';

import { SeasonState, Player } from '../types';
import { getTeamSalary, SALARY_CAP, LUXURY_TAX, getPlayerPositions, formatPositions, getTeamNickname, LINEUP_POSITIONS } from '../constants';
import { getFreeAgents, signFreeAgentLegality, offerYears, evaluateSigningInterest, signingRoute } from '../services/freeAgencyService';
import { MIN_ROSTER_SIZE, MAX_ROSTER_SIZE } from '../services/tradeService';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, ovrColor, withAlpha } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, MonoLabel, Stat, CtaButton, GhostButton, FilterRow, TabHeader, BodyText, Name, Dock } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DTitle } from '../components/desktop/kit';

// Design 3b. Two things are always on screen: how much room you actually have,
// and whether the player would even come. The old version let you tap "Assinar"
// on a star who'd never sign for a rebuild and only then explained why — here
// the standing is on the card, before the tap.

interface FreeAgencyProps {
  season: SeasonState;
  onSign: (playerId: string) => void;
  onStartSeason: () => void;
}

const money = (v: number) => `$${(v / 1_000_000).toFixed(1)}M`;
const POSITION_FILTERS = [
  { id: 'TODOS', label: 'Todos' }, { id: 'PG', label: 'PG' }, { id: 'SG', label: 'SG' },
  { id: 'SF', label: 'SF' }, { id: 'PF', label: 'PF' }, { id: 'C', label: 'C' },
];

// Sort keys the GM actually shops on. "Anos" is the length of the deal the
// player would sign (offerYears) — a free agent's own contractYears is 0
// by definition, since expiring is what put them in the pool.
type SortKey = 'ovr' | 'salary' | 'years';
const SORTS: { key: SortKey; label: string; value: (p: Player) => number }[] = [
  { key: 'ovr', label: 'OVR', value: (p) => p.ovr },
  { key: 'salary', label: 'Salário', value: (p) => p.salary },
  { key: 'years', label: 'Anos', value: (p) => offerYears(p) },
];

// The three standings a free agent can be in relative to YOUR team. Derived,
// never numeric — the sim's interest model is a yes/no, so showing a fake
// percentage would be inventing precision that doesn't exist.
type Standing = { label: string; color: string; fill: number };
// A function, not a constant: COLORS changes with the light/dark mode.
const standingMeta = () => ( {
  wants: { label: 'Quer vir', color: COLORS.good, fill: 0.9 },
  open: { label: 'Disponível', color: COLORS.textSoft, fill: 0.55 },
  refuses: { label: 'Sem interesse', color: COLORS.dim, fill: 0.18 },
  noRoom: { label: 'Não cabe', color: COLORS.warn, fill: 0.12 },
} satisfies Record<string, Standing>);

const FreeAgency: React.FC<FreeAgencyProps> = ({ season, onSign, onStartSeason }) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const [posFilter, setPosFilter] = useState('TODOS');
  const [sortKey, setSortKey] = useState<SortKey>('ovr');
  const [sortAsc, setSortAsc] = useState(false);
  const { teams, players, userTeamId } = season;
  const userTeam = teams.find((t) => t.id === userTeamId);

  const freeAgents = useMemo(() => getFreeAgents(teams, players), [teams, players]);

  // Lineup slots with nobody to fill them — surfaced so the GM knows what to shop for.
  const holes = useMemo(() => {
    if (!userTeam) return [];
    const covered = new Set<string>();
    userTeam.roster.forEach((id) => {
      const p = players[id];
      if (p) getPlayerPositions(p).forEach((pos) => covered.add(pos));
    });
    return LINEUP_POSITIONS.filter((pos) => !covered.has(pos));
  }, [userTeam, players]);

  if (!userTeam) return null;

  const salary = getTeamSalary(userTeam, players);
  const capSpace = SALARY_CAP - salary;
  const rosterCount = userTeam.roster.length;
  const belowMin = rosterCount < MIN_ROSTER_SIZE;
  // The draft can push a roster past the limit; the season will not open until
  // the user cuts back (dispensar, in Meu Time).
  const aboveMax = rosterCount > MAX_ROSTER_SIZE;

  const byPos = posFilter === 'TODOS' ? freeAgents : freeAgents.filter((p) => getPlayerPositions(p).includes(posFilter));
  const sortValue = SORTS.find((s) => s.key === sortKey)!.value;
  // Your own free agents lead the list whatever the sort: they are the ones
  // only you can sign right now (first refusal), and the ones you lose if you
  // start the season without deciding.
  const isOwn = (p: Player) => p.birdTeamId === userTeamId;
  const filtered = [...byPos].sort((a, b) =>
    Number(isOwn(b)) - Number(isOwn(a))
    || (sortAsc ? sortValue(a) - sortValue(b) : sortValue(b) - sortValue(a)));
  const ownCount = freeAgents.filter(isOwn).length;

  // Clicking the active key flips direction; a new key starts descending
  // (best/most first, the common case).
  const onSortPress = (key: SortKey) => {
    if (key === sortKey) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const tiles = (
    <View className="flex-row" style={{ gap: 8 }}>
      <Panel padding={13} className="flex-1" style={{ gap: 3 }}>
        <MonoLabel size={9}>Espaço no teto</MonoLabel>
        <Stat size={24} color={capSpace >= 0 ? COLORS.good : COLORS.warn} fit>
          {capSpace >= 0 ? money(capSpace) : `–${money(Math.abs(capSpace))}`}
        </Stat>
        <BodyText size={12} color={COLORS.dim}>
          {capSpace >= 0 ? 'Livre para contratar' : salary > LUXURY_TAX ? 'Acima do imposto' : 'Só mínimo e exceção'}
        </BodyText>
      </Panel>
      <Panel padding={13} className="flex-1" style={{ gap: 3 }}>
        <MonoLabel size={9}>Buracos</MonoLabel>
        <Stat size={24} fit>{holes.length > 0 ? holes.join(' · ') : 'Nenhum'}</Stat>
        <BodyText size={12} color={belowMin || aboveMax ? COLORS.warn : COLORS.dim}>
          {rosterCount} no elenco · mín {MIN_ROSTER_SIZE}
        </BodyText>
      </Panel>
    </View>
  );

  const sortRow = (
    <View className="flex-row items-center" style={{ gap: 6 }}>
      <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.4, color: COLORS.dim, width: 58 }}>ORDENAR</Text>
      {SORTS.map((so) => {
        const active = sortKey === so.key;
        return (
          <Pressable accessibilityRole="button"
            key={so.key}
            onPress={() => onSortPress(so.key)}
            className="flex-row items-center active:opacity-75"
            style={{ gap: 4, paddingHorizontal: 10, height: 30, borderRadius: 9, backgroundColor: active ? COLORS.lineStrong : COLORS.surface2 }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 0.8, color: active ? COLORS.text : COLORS.muted, textTransform: 'uppercase' }}>{so.label}</Text>
            {active ? <Text style={{ fontSize: 8, color: COLORS.muted }}>{sortAsc ? '▲' : '▼'}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );

  const evaluateCandidate = (player: Player) => {
    const legality = signFreeAgentLegality(userTeam, player, players);
    const interest = evaluateSigningInterest(player, userTeam, teams, players);
    const fillsHole = holes.some((h) => getPlayerPositions(player).includes(h));
    const own = isOwn(player);
    const route = legality.legal ? signingRoute(userTeam, player, players) : null;

    const standing: Standing = !legality.legal
      ? standingMeta().noRoom
      : !interest.willing
        ? standingMeta().refuses
        : fillsHole
          ? standingMeta().wants
          : standingMeta().open;
    const canSign = legality.legal && interest.willing;
    // The blocking reason, whichever gate is actually closed.
    const reason = !legality.legal ? legality.reason : !interest.willing ? interest.reason : undefined;
    return { fillsHole, own, route, standing, canSign, reason };
  };

  const renderCard = (player: Player) => {
    const { fillsHole, own, route, standing, canSign, reason } = evaluateCandidate(player);

    return (
      <Panel key={player.id} bar={standing.color} padding={12} radius={14} style={{ gap: 8 }}>
        <View className="flex-row items-center" style={{ gap: 12 }}>
          <Text style={{ width: 30, fontFamily: FONT.cond800, fontSize: 24, lineHeight: 24, color: ovrColor(player.ovr) }}>{player.ovr}</Text>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Name size={16}>{player.name}</Name>
            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>
              {formatPositions(player)} · {player.age}a · pede {money(player.salary)}/{offerYears(player)}a
              {own ? ' · seu jogador' : ''}{fillsHole ? ' · lacuna' : ''}
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 11.5, letterSpacing: 0.9, color: standing.color, textTransform: 'uppercase' }}>{standing.label}</Text>
        </View>
        {reason ? <BodyText size={12} color={COLORS.dim}>{reason}</BodyText> : null}
        {/* How the signing fits, when it is not plain cap room. */}
        {canSign && route === 'mid_level' ? (
          <BodyText size={12} color={COLORS.dim}>Usa a exceção de nível médio — só uma por verão.</BodyText>
        ) : null}
        {canSign && route === 'bird' && capSpace < player.salary ? (
          <BodyText size={12} color={COLORS.dim}>Direito de renovação: pode passar do teto.</BodyText>
        ) : null}
        {canSign ? (
          <GhostButton filled label={`Contratar por ${money(player.salary)}`} onPress={() => onSign(player.id)} color={COLORS.good} />
        ) : null}
      </Panel>
    );
  };

  // PC: cap room and holes beside the title, the market as a grid of two.
  if (desktop) {
    return (
      <DPage
        footer={
          <DDock
            note={belowMin
              ? `O elenco precisa de no mínimo ${MIN_ROSTER_SIZE} jogadores.`
              : aboveMax
                ? `Máximo de ${MAX_ROSTER_SIZE}: dispense ${rosterCount - MAX_ROSTER_SIZE} em Meu time.`
                : `Contratos expiraram pela liga inteira. Reforce o ${getTeamNickname(userTeam)} antes de começar.`}
          >
            <DCta
              label="Começar temporada"
              sub={belowMin ? `Faltam ${MIN_ROSTER_SIZE - rosterCount}` : aboveMax ? `Dispense ${rosterCount - MAX_ROSTER_SIZE}` : `${rosterCount} no elenco`}
              onPress={onStartSeason}
              disabled={belowMin || aboveMax}
            />
          </DDock>
        }
      >
        <DTitle title="Agência livre" right={<View style={{ width: 560 }}>{tiles}</View>} />
        <BodyText size={15} style={{ marginTop: 6 }}>Offseason · {freeAgents.length} jogadores no mercado</BodyText>
        {ownCount > 0 ? (
          <BodyText size={13} style={{ marginTop: 10, maxWidth: 820 }}>
            {ownCount === 1 ? '1 jogador seu quer' : `${ownCount} jogadores seus querem`} renovar. Você tem a preferência e pode
            passar do teto para mantê-los — quem você não recontratar vai ao mercado quando a temporada começar.
          </BodyText>
        ) : null}
        <View className="flex-row items-center justify-between" style={{ marginTop: 18, gap: 20 }}>
          <FilterRow items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />
          {sortRow}
        </View>
        <View className="flex-row flex-wrap" style={{ gap: 12, marginTop: 16 }}>
          {filtered.map((player) => (
            <View key={player.id} style={{ width: '49%', flexGrow: 1 }}>{renderCard(player)}</View>
          ))}
        </View>
        {filtered.length === 0 ? <BodyText color={COLORS.dim} style={{ marginTop: 12 }}>Nenhum agente livre nessa posição.</BodyText> : null}
      </DPage>
    );
  }

  // Phone landscape: scrollable left rail (~250dp) with cap/holes/filters and
  // pinned Start Season CTA; right list with inline Sign button per row.
  if (landscape) {
    const narrow = windowWidth < 760;
    const leftWidth = narrow ? 220 : 250;
    const capSub = capSpace >= 0 ? 'Livre para contratar' : salary > LUXURY_TAX ? 'Acima do imposto' : 'Só mínimo e exceção';
    const lockReason = belowMin
      ? `O elenco precisa de no mínimo ${MIN_ROSTER_SIZE} jogadores.`
      : aboveMax
        ? `Máximo de ${MAX_ROSTER_SIZE}: dispense ${rosterCount - MAX_ROSTER_SIZE} em Meu time.`
        : undefined;
    const ctaSub = belowMin
      ? `Faltam ${MIN_ROSTER_SIZE - rosterCount}`
      : aboveMax
        ? `Dispense ${rosterCount - MAX_ROSTER_SIZE}`
        : undefined;

    return (
      <LandscapeColumns>
        <LandscapeCol width={leftWidth} gap={8}>
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
            showsVerticalScrollIndicator={false}
          >
            <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>
              Offseason · {freeAgents.length} no mercado
            </Text>

            <View style={{ flexDirection: 'row', gap: narrow ? 6 : 8 }}>
              <Panel padding={narrow ? 8 : 10} radius={12} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  numberOfLines={1}
                  style={[TYPE.label, { color: COLORS.muted, letterSpacing: narrow ? 0.5 : TYPE.label.letterSpacing }]}
                >
                  Espaço no teto
                </Text>
                <Stat size={narrow ? 17 : 20} color={capSpace >= 0 ? COLORS.good : COLORS.warn} fit>
                  {capSpace >= 0 ? money(capSpace) : `–${money(Math.abs(capSpace))}`}
                </Stat>
                <BodyText size={12} color={COLORS.dim}>{capSub}</BodyText>
              </Panel>
              <Panel padding={narrow ? 8 : 10} radius={12} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  numberOfLines={1}
                  style={[TYPE.label, { color: COLORS.muted, letterSpacing: narrow ? 0.5 : TYPE.label.letterSpacing }]}
                >
                  Buracos
                </Text>
                <Stat size={narrow ? 17 : 20} fit>{holes.length > 0 ? holes.join(' · ') : 'Nenhum'}</Stat>
                <BodyText size={12} color={belowMin || aboveMax ? COLORS.warn : COLORS.dim}>
                  {rosterCount} no elenco · mín {MIN_ROSTER_SIZE}
                </BodyText>
              </Panel>
            </View>

            <View style={{ backgroundColor: COLORS.surface, borderRadius: 14, padding: 10, gap: 6 }}>
              <View style={{ gap: 2 }}>
                <Text style={[TYPE.label, { color: COLORS.muted }]}>Posição</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 5, rowGap: 0 }}>
                  {POSITION_FILTERS.map((it) => {
                    const active = it.id === posFilter;
                    return (
                      <Pressable
                        key={it.id}
                        accessibilityRole="tab"
                        accessibilityLabel={`Posição: ${it.label}`}
                        aria-selected={active}
                        onPress={() => setPosFilter(it.id)}
                        className="active:opacity-75"
                        style={{ minHeight: LAYOUT.touch, justifyContent: 'center' }}
                      >
                        <View
                          style={{
                            height: 36,
                            minWidth: LAYOUT.touch,
                            paddingHorizontal: 6,
                            borderRadius: 9,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                          }}
                        >
                          <Text style={{ fontFamily: FONT.cond800, fontSize: 12.5, color: active ? COLORS.ctaInk : COLORS.muted, textTransform: 'uppercase' }}>
                            {it.label}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={{ gap: 2 }}>
                <Text style={[TYPE.label, { color: COLORS.muted }]}>Ordenar</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 5, rowGap: 0 }}>
                  {SORTS.map((so) => {
                    const active = sortKey === so.key;
                    return (
                      <Pressable
                        key={so.key}
                        accessibilityRole="button"
                        accessibilityLabel={`Ordenar por ${so.label}${active ? (sortAsc ? ', crescente' : ', decrescente') : ''}`}
                        onPress={() => onSortPress(so.key)}
                        className="active:opacity-75"
                        style={{ minHeight: LAYOUT.touch, justifyContent: 'center' }}
                      >
                        <View
                          style={{
                            height: 34,
                            paddingHorizontal: 10,
                            borderRadius: 9,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            backgroundColor: active ? COLORS.lineStrong : COLORS.surface2,
                          }}
                        >
                          <Text style={{ fontFamily: FONT.cond700, fontSize: 12.5, letterSpacing: 0.8, color: active ? COLORS.text : COLORS.muted, textTransform: 'uppercase' }}>
                            {so.label}
                          </Text>
                          {active ? <Text style={{ fontSize: 12, color: COLORS.muted }}>{sortAsc ? '▲' : '▼'}</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>

            {ownCount > 0 ? (
              <Panel padding={10} radius={12} bar={COLORS.good}>
                <BodyText size={12}>
                  {ownCount === 1 ? '1 jogador seu quer' : `${ownCount} jogadores seus querem`} renovar. Você tem a preferência e pode
                  passar do teto para mantê-los — quem você não recontratar vai ao mercado quando a temporada começar.
                </BodyText>
              </Panel>
            ) : null}

            <BodyText size={12} color={COLORS.dim}>
              Contratos expiraram pela liga inteira. Quem ninguém pôde pagar baixou o pedido. Reforce o {getTeamNickname(userTeam)} antes de começar a nova temporada.
            </BodyText>
          </ScrollView>

          <View style={{ flexShrink: 0, gap: 4 }}>
            <CtaButton
              label="Começar temporada"
              sub={ctaSub}
              accessibilityLabel={`Começar temporada. ${ctaSub ?? `${rosterCount} no elenco`}`}
              onPress={onStartSeason}
              disabled={belowMin || aboveMax}
              size={narrow ? 14 : 15}
              style={{ minHeight: LAYOUT.touch, borderRadius: 12, paddingHorizontal: 12 }}
            />
            {lockReason ? (
              <BodyText size={12} color={COLORS.warn} style={{ textAlign: 'center' }}>
                {lockReason}
              </BodyText>
            ) : null}
          </View>
        </LandscapeCol>

        <LandscapeCol flex={1} gap={0}>
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
            initialNumToRender={14}
            windowSize={8}
            showsVerticalScrollIndicator={false}
            renderItem={({ item: player }) => {
              const { fillsHole, own, route, standing, canSign, reason } = evaluateCandidate(player);
              const routeNote = canSign && route === 'mid_level'
                ? 'Usa a exceção de nível médio — só uma por verão.'
                : canSign && route === 'bird' && capSpace < player.salary
                  ? 'Direito de renovação: pode passar do teto.'
                  : undefined;

              const yrs = offerYears(player);
              const yearsLabel = yrs === 1 ? '1 ano' : `${yrs} anos`;
              const metaLine = narrow
                ? canSign
                  ? `${formatPositions(player)} · ${player.age}a · ${yearsLabel}`
                  : `${formatPositions(player)} · ${player.age}a · pede ${money(player.salary)}`
                : `${formatPositions(player)} · ${player.age}a · pede ${money(player.salary)}/${yrs}a`;

              return (
                <Panel bar={standing.color} padding={narrow ? 8 : 10} radius={12}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: narrow ? 8 : 10 }}>
                    <Text
                      style={{
                        width: 28,
                        fontFamily: FONT.cond800,
                        fontSize: 22,
                        lineHeight: 24,
                        color: ovrColor(player.ovr),
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {player.ovr}
                    </Text>

                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Name size={15.5}>{player.name}</Name>
                      <Text numberOfLines={narrow ? 2 : 1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                        {metaLine}
                        {own ? ' · seu jogador' : ''}{fillsHole ? ' · lacuna' : ''}
                      </Text>
                      {reason ? (
                        <Text numberOfLines={2} style={{ fontFamily: FONT.body500, fontSize: 12, lineHeight: 16, color: COLORS.dim }}>
                          {reason}
                        </Text>
                      ) : routeNote ? (
                        <Text numberOfLines={2} style={{ fontFamily: FONT.body500, fontSize: 12, lineHeight: 16, color: COLORS.dim }}>
                          {routeNote}
                        </Text>
                      ) : null}
                    </View>

                    <View style={{ flexShrink: 0, alignItems: 'flex-end', gap: 4 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontFamily: FONT.cond700,
                          fontSize: 12,
                          letterSpacing: 0.8,
                          color: standing.color,
                          textTransform: 'uppercase',
                        }}
                      >
                        {standing.label}
                      </Text>
                      {canSign ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Contratar ${player.name} por ${money(player.salary)}`}
                          onPress={() => onSign(player.id)}
                          className="active:opacity-75"
                          style={{
                            minHeight: LAYOUT.touch,
                            paddingHorizontal: narrow ? 10 : 12,
                            borderRadius: 10,
                            backgroundColor: COLORS.surface2,
                            borderWidth: 1,
                            borderColor: withAlpha(COLORS.good, 0.45),
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              fontFamily: FONT.cond700,
                              fontSize: 13,
                              letterSpacing: 0.7,
                              color: COLORS.good,
                              textTransform: 'uppercase',
                            }}
                          >
                            {narrow ? `Contratar ${money(player.salary)}` : `Contratar por ${money(player.salary)}`}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                </Panel>
              );
            }}
            ListEmptyComponent={<BodyText color={COLORS.dim} style={{ padding: 12 }}>Nenhum agente livre nessa posição.</BodyText>}
          />
        </LandscapeCol>
      </LandscapeColumns>
    );
  }

  return (
    <Screen
      heroHeight={110}
      footer={
        <Dock>
          <CtaButton
            label="Começar temporada"
            sub={belowMin ? `Faltam ${MIN_ROSTER_SIZE - rosterCount}` : aboveMax ? `Dispense ${rosterCount - MAX_ROSTER_SIZE}` : `${rosterCount} no elenco`}
            onPress={onStartSeason}
            disabled={belowMin || aboveMax}
          />
          {belowMin || aboveMax ? (
            <BodyText size={12} color={COLORS.warn} style={{ textAlign: 'center' }}>
              {belowMin
                ? `O elenco precisa de no mínimo ${MIN_ROSTER_SIZE} jogadores.`
                : `Máximo de ${MAX_ROSTER_SIZE}: dispense ${rosterCount - MAX_ROSTER_SIZE} em Meu time.`}
            </BodyText>
          ) : null}
        </Dock>
      }
    >
      <TabHeader eyebrow="Offseason · agência livre" title={`${freeAgents.length} jogadores no mercado`} />

      <Body top={SPACE.sm}>
        {tiles}

        {ownCount > 0 ? (
          <BodyText size={12.5}>
            {ownCount === 1 ? '1 jogador seu quer' : `${ownCount} jogadores seus querem`} renovar. Você tem a preferência e pode
            passar do teto para mantê-los — quem você não recontratar vai ao mercado quando a temporada começar.
          </BodyText>
        ) : null}

        <FilterRow items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />

        {sortRow}

        {filtered.map(renderCard)}

        {filtered.length === 0 ? (
          <BodyText color={COLORS.dim}>Nenhum agente livre nessa posição.</BodyText>
        ) : null}

        <BodyText size={12} color={COLORS.dim}>
          Contratos expiraram pela liga inteira. Quem ninguém pôde pagar baixou o pedido. Reforce o {getTeamNickname(userTeam)} antes de começar a nova temporada.
        </BodyText>
      </Body>
    </Screen>
  );
};

export default FreeAgency;
