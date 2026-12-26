import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Player, TrainingFocus } from '../types';
import { careerAverages } from '../services/careerService';
import { nextMilestone, MILESTONES } from '../services/milestoneService';
import { personalityOf } from '../services/personalityService';
import {
  formatPositionsFull, ATTRIBUTE_META, getPlayerAttributes, getTeamAccent, tricodeOf,
} from '../constants';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, withAlpha, onAccent } from '../src/theme/tokens';
import { StatStrip, Tag, SectionLabel, BodyText, FilterRow, GhostButton, CtaButton, Panel } from './ui/kit';
import { PROMISE_MAX_AGE, PROMISE_MPG } from '../services/developmentService';
import { useDesktop } from './desktop/useDesktop';
import { useLandscape } from './ui/useLandscape';
import PlayerPhoto from './ui/PlayerPhoto';
import { useWatchList } from './WatchListContext';
import { useLeague } from './LeagueContext';
import PlayerCompare from './PlayerCompare';

// Design 5c ("Transmissão"). A bottom sheet: the header is a flat block in the
// player's team color (photo, "POS · # · AGE", name, OVR at 56px), then the
// season line as a stat strip, the attributes as colored bars, contract and
// morale tiles, the career, and the honors as tags.
//
// The backdrop is a SIBLING of the sheet, not its parent: a Pressable sheet
// nested in a Pressable backdrop took every touch on Android and the content
// could not be scrolled (see components/ui/BottomSheet.tsx).

const money = (value: number) => `$${(value / 1_000_000).toFixed(1)}M`;

const POTENTIAL_LABEL: { [key: string]: string } = {
  A: 'Elite', B: 'Alto', C: 'Estável', D: 'Limitado',
};

/** Attribute bar color by band. */
const attrColor = (v: number) => (v >= 85 ? COLORS.good : v >= 75 ? COLORS.text : v >= 68 ? COLORS.warn : COLORS.bad);

/** A button at the foot of the sheet, for whoever opened it (e.g. waive). */
export interface PlayerAction {
  label: string;
  onPress: () => void;
  tone?: 'danger' | 'neutral';
  disabled?: boolean;
  /** Why it is disabled, or what it costs. Always shown under the label. */
  sub?: string;
}

/** The user's levers on one of his own players' development (Meu Time only). */
export interface PlayerDevelopment {
  /** Whoever holds this season's minutes promise, if anyone. */
  promisedId?: string;
  /** Regular season under way: seasonStats are this season's, not last one's
   * still waiting for the wipe at tip-off. */
  inSeason: boolean;
  canPromise: (p: Player) => { ok: boolean; why?: string };
  onPromise: (playerId: string) => void;
  onFocus: (playerId: string, focus: TrainingFocus | undefined) => void;
}

const FOCUS_ITEMS: { id: string; label: string }[] = [
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'shooting', label: 'Arremesso' },
  { id: 'defense', label: 'Defesa' },
  { id: 'physical', label: 'Físico' },
];
const FOCUS_NOTE: Record<string, string> = {
  balanced: 'A evolução se divide entre ataque e defesa, como o jogo dele pede.',
  shooting: 'O que ele evoluir vai quase todo para o ataque e o arremesso. A defesa fica parada.',
  defense: 'O que ele evoluir vai quase todo para a defesa. O ataque fica parado.',
  physical: 'Depois dos 28, envelhece mais devagar. Antes disso, evolui um pouco menos.',
};

const PlayerDetailModal: React.FC<{
  player: Player;
  onClose: () => void;
  /** The team he plays for: colors the header. Neutral when absent. */
  teamId?: string;
  /** One line above the name, e.g. "Fora 6 jogos · lesionado". */
  status?: string;
  actions?: PlayerAction[];
  development?: PlayerDevelopment;
}> = ({ player, onClose, teamId, status, actions: ownActions, development }) => {
  const insets = useSafeAreaInsets();
  // "Observar" on anyone who is not the user's: his moves, injuries, free
  // agency and OVR swings then reach the feed (watchListService).
  const watchList = useWatchList();
  const watchAction: PlayerAction | null = watchList && !watchList.own.has(player.id) && !player.prospect
    ? watchList.watched.has(player.id)
      ? { label: 'Deixar de observar', onPress: () => watchList.toggle(player.id), sub: 'Sai da sua lista de observação.' }
      : { label: 'Observar', onPress: () => watchList.toggle(player.id), sub: 'Avisa quando ele trocar de time, ficar livre, se machucar ou mudar de OVR.' }
    : null;
  // "Comparar": swaps this sheet for PlayerCompare (one modal at a time, never
  // stacked) and comes back here on close.
  const league = useLeague();
  const [comparing, setComparing] = useState(false);
  const resolvedTeamId = teamId ?? league?.teamOf(player.id);
  const isOwnPlayer = !!(resolvedTeamId && league?.userTeamId && resolvedTeamId === league.userTeamId);

  // Not on your own players: the sheet opens from Meu Time, so "Ver meu time"
  // led back to where you already were.
  const teamAction: PlayerAction | null = league?.openTeam && resolvedTeamId && !isOwnPlayer && !player.prospect && !player.retired
    ? {
        label: 'Ver franquia',
        onPress: () => { onClose(); league.openTeam!(resolvedTeamId); },
        sub: isOwnPlayer ? 'Abre o elenco, rotação e staff do seu time.' : 'Elenco, comparação lado a lado e escolhas de draft.',
      }
    : null;
  const tradeAction: PlayerAction | null = league?.openTrade && league.canTrade && resolvedTeamId && !player.prospect && !player.retired
    ? isOwnPlayer
      ? {
          label: 'Oferecer em troca',
          onPress: () => { onClose(); league.openTrade!({ playerId: player.id }); },
          sub: 'Abre o Mercado com ele já incluído na sua proposta.',
        }
      : {
          label: 'Propor troca',
          onPress: () => { onClose(); league.openTrade!({ partnerTeamId: resolvedTeamId, playerId: player.id }); },
          sub: 'Abre o Mercado com a franquia e o jogador já selecionados.',
        }
    : null;
  const compareAction: PlayerAction | null = league && !player.prospect
    ? { label: 'Comparar', onPress: () => setComparing(true), sub: 'Lado a lado com outro jogador da liga.' }
    : null;
  // One row (layout pass, 2026-12): the main move, "Comparar", and a "⋯" with
  // the rest. A destructive action (Dispensar) is never the first thing under
  // the thumb: it goes to the end of the menu, and still asks before acting.
  const danger = (ownActions ?? []).filter((a) => a.tone === 'danger');
  const safeOwn = (ownActions ?? []).filter((a) => a.tone !== 'danger');
  const ordered = [
    ...safeOwn,
    ...(tradeAction ? [tradeAction] : []),
    ...(watchAction ? [watchAction] : []),
    ...(teamAction ? [teamAction] : []),
  ];
  const primaryAction = ordered[0] ?? null;
  const overflow = [...ordered.slice(1), ...danger];
  const [menuOpen, setMenuOpen] = useState(false);
  const attrs = getPlayerAttributes(player);
  const accent = teamId ? getTeamAccent(teamId) : { primary: COLORS.lineStrong, secondary: COLORS.ghostBorder };
  const ink = onAccent(accent.primary);
  const inkA = (a: number) => withAlpha(ink === '#ffffff' ? '#ffffff' : '#000000', a);
  const s = player.seasonStats;
  const per = personalityOf(player);
  const m = player.morale;
  const moraleLabel = typeof m !== 'number' ? '—' : m >= 65 ? 'Feliz' : m >= 35 ? 'Neutro' : m >= 20 ? 'Insatisfeito' : 'Quer sair';
  const moraleColor = typeof m !== 'number' ? COLORS.muted : m >= 65 ? COLORS.good : m >= 35 ? COLORS.warn : COLORS.bad;
  const c = player.career && player.career.seasons > 0 ? player.career : undefined;
  const next = nextMilestone(player);

  const honors: { text: string; gold: boolean }[] = [];
  if (c) {
    const add = (n: number, label: string, gold: boolean) => { if (n > 0) honors.push({ text: `${n > 1 ? `${n}× ` : ''}${label}`, gold }); };
    add(c.titles, 'Campeão', true);
    add(c.mvp, 'MVP', true);
    add(c.finalsMvp, 'MVP das Finais', true);
    add(c.dpoy, 'Defensor do Ano', false);
    add(c.allStar, 'All-Star', false);
    add(c.allNba, 'All-NBA', false);
    add(c.roy, 'Calouro do Ano', false);
    add(c.smoy, 'Sexto Homem', false);
    add(c.mip, 'Maior Evolução', false);
  }

  // PC (design "PC Ficha do Jogador"): a centered 880px modal instead of the
  // sheet — bigger header, and the body split in two columns.
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();

  // Compact top on the phone (110 instead of 170): name, OVR and the line that
  // says who he is, with the contract right under it instead of a screen away.
  const headH = desktop ? 200 : 116;
  const photoW = desktop ? 200 : 96;
  const header = (
    <View style={{ height: headH, flexDirection: 'row', backgroundColor: accent.primary }}>
      <View style={{ width: photoW, justifyContent: 'flex-end', backgroundColor: inkA(0.08) }}>
        <PlayerPhoto player={player} style={{ width: photoW, height: headH - (desktop ? 20 : 8) }} contentFit="cover" contentPosition="top" />
      </View>
      <View style={{ flex: 1, paddingVertical: desktop ? 20 : 12, paddingLeft: desktop ? 24 : 14, paddingRight: desktop ? 64 : 52, justifyContent: 'space-between' }}>
        <View style={{ gap: 2 }}>
          {status ? <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.2, color: ink === '#ffffff' ? '#FFD2D3' : '#7A0F12' }}>{status.toUpperCase()}</Text> : null}
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: desktop ? 13 : 12, letterSpacing: 1.4, color: inkA(0.85), textTransform: 'uppercase' }}>
            {player.pos}{player.number ? ` · #${player.number}` : ''} · {player.age} anos · {per.label}
          </Text>
          <Text numberOfLines={desktop ? 2 : 1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ fontFamily: FONT.cond800, fontSize: desktop ? 40 : 26, lineHeight: desktop ? 38 : 27, color: ink, textTransform: 'uppercase' }}>{player.name}</Text>
        </View>
        <View className="flex-row items-baseline" style={{ gap: desktop ? 10 : 8 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 72 : 40, lineHeight: desktop ? 62 : 38, color: ink }}>{player.ovr}</Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 13 : 12, letterSpacing: 1.4, color: inkA(0.85) }}>
            OVR · POT {POTENTIAL_LABEL[player.potential]?.toUpperCase() ?? player.potential}
          </Text>
        </View>
      </View>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: accent.secondary }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar"
        onPress={onClose}
        className="active:opacity-70"
        style={{ position: 'absolute', top: desktop ? 8 : 4, right: desktop ? 8 : 4, width: LAYOUT.touch, height: LAYOUT.touch, alignItems: 'center', justifyContent: 'center' }}
      >
        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: FONT.cond700, color: '#fff', fontSize: 20, lineHeight: 22 }}>×</Text>
        </View>
      </Pressable>
    </View>
  );

  const seasonStrip = (
    <View style={{ borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingVertical: desktop ? 10 : 8, paddingHorizontal: desktop ? 14 : 0 }}>
      <StatStrip
        size={desktop ? 26 : 21}
        items={s && s.gp > 0
          ? [
              { label: 'PTS', value: s.ppg.toFixed(1) },
              { label: 'REB', value: s.rpg.toFixed(1) },
              { label: 'AST', value: s.apg.toFixed(1) },
              { label: 'ROU', value: s.spg.toFixed(1) },
            ]
          : [
              { label: 'Ataque', value: player.off },
              { label: 'Defesa', value: player.def },
              { label: 'Idade', value: player.age },
              { label: 'Jogos', value: c?.gp ?? 0 },
            ]}
      />
    </View>
  );

  const seasonLine = s && s.gp > 0 ? (
    <BodyText size={12} color={COLORS.dim} style={desktop ? undefined : { marginTop: -6 }}>
      Temporada · {s.gp} {s.gp === 1 ? 'jogo' : 'jogos'} · {s.mpg.toFixed(1)} min · {s.bpg.toFixed(1)} tocos · {s.tpg.toFixed(1)} erros
    </BodyText>
  ) : null;

  // Two columns: the seven fit without scrolling past the fold.
  const attributes = (
    <View style={{ gap: SPACE.xs }}>
      <SectionLabel>Atributos</SectionLabel>
      <View className="flex-row flex-wrap justify-between" style={{ rowGap: SPACE.sm }}>
        {ATTRIBUTE_META.map(({ key, label }) => {
          const v = attrs[key];
          const col = attrColor(v);
          return (
            <View key={key} accessibilityLabel={`${label} ${v}`} style={{ width: '47%', gap: 4 }}>
              <View className="flex-row items-baseline justify-between" style={{ gap: SPACE.xs }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: FONT.cond600, fontSize: 15, color: COLORS.textSoft }}>{label}</Text>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: col }}>{v}</Text>
              </View>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: COLORS.line }}>
                <View style={{ height: '100%', borderRadius: 2, backgroundColor: col, width: `${Math.max(4, ((v - 55) / 44) * 100)}%` }} />
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );

  // The contract leads: how much, how long, and what happens next. The last
  // year is marked in orange, because that is the one that asks for a decision.
  const lastYear = player.contractYears === 1 && player.nextSalary === undefined;
  const contractCard = (
    <Panel padding={SPACE.md} bar={lastYear ? COLORS.warn : undefined} style={{ gap: 2 }}>
      <View className="flex-row items-center justify-between">
        <Text style={[TYPE.label, { color: COLORS.muted }]}>Contrato</Text>
        <Text style={[TYPE.label, { color: lastYear ? COLORS.warn : COLORS.muted }]}>
          {player.contractYears <= 0 ? 'Sem contrato' : player.contractYears === 1 ? 'Último ano' : `${player.contractYears} anos`}
        </Text>
      </View>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 24, lineHeight: 26, color: COLORS.text }}>{money(player.salary)}<Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.muted }}> por ano</Text></Text>
      <BodyText size={13} color={COLORS.dim}>
        {player.nextSalary !== undefined
          ? `Estendido: depois passa a ${money(player.nextSalary)}.`
          : lastYear ? 'Vira agente livre no verão.' : player.contractYears > 1 ? `Mais ${player.contractYears} temporadas de contrato, contando esta.` : 'Pode assinar com qualquer time.'}
      </BodyText>
    </Panel>
  );
  const moraleCard = (
    <Panel padding={SPACE.md} style={{ gap: 2 }}>
      <View className="flex-row items-center justify-between">
        <Text style={[TYPE.label, { color: COLORS.muted }]}>Ânimo</Text>
        <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: moraleColor }}>{moraleLabel}{typeof m === 'number' ? ` · ${m}` : ''}</Text>
      </View>
      <BodyText size={13} color={COLORS.dim}>{per.label} · {per.blurb}</BodyText>
    </Panel>
  );

  const draftLine = player.draftInfo ? (
    <BodyText size={12.5} color={COLORS.dim}>
      Draftado na {player.draftInfo.pick}ª escolha · projetado {player.draftInfo.projected} OVR
    </BodyText>
  ) : null;

  const career = c ? (
    <View style={{ gap: 8 }}>
      <SectionLabel right={<Text style={{ fontFamily: FONT.cond700, fontSize: landscape ? 12 : 11, letterSpacing: 1.3, color: COLORS.dim }}>PICO {Math.max(c.peakOvr, player.ovr)} OVR</Text>}>
        Carreira · {c.seasons} {c.seasons === 1 ? 'temporada' : 'temporadas'}
      </SectionLabel>
      <View style={{ backgroundColor: COLORS.surface, borderRadius: 14, paddingVertical: 8 }}>
        {(() => {
          const avg = careerAverages(c);
          return (
            <StatStrip
              size={19}
              items={[
                { label: 'PTS', value: avg.ppg.toFixed(1) },
                { label: 'REB', value: avg.rpg.toFixed(1) },
                { label: 'AST', value: avg.apg.toFixed(1) },
                { label: 'Jogos', value: c.gp },
              ]}
            />
          );
        })()}
      </View>
      <BodyText size={12.5}>
        {c.pts.toLocaleString('pt-BR')} pontos · {c.reb.toLocaleString('pt-BR')} rebotes · {c.ast.toLocaleString('pt-BR')} assistências
      </BodyText>
      {next ? (
        <BodyText size={12.5} color={COLORS.warn}>
          Próximo marco: {next.mark.toLocaleString('pt-BR')} {MILESTONES[next.stat].label} · faltam {next.gap.toLocaleString('pt-BR')} (~{next.games} {next.games === 1 ? 'jogo' : 'jogos'})
        </BodyText>
      ) : null}
    </View>
  ) : null;

  const honorTags = honors.length ? (
    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
      {honors.map((h) => <Tag key={h.text} color={h.gold ? COLORS.gold : COLORS.textSoft}>{h.text}</Tag>)}
    </View>
  ) : null;

  const focusId = player.trainingFocus ?? 'balanced';
  const promise = development ? development.canPromise(player) : null;
  const promised = development?.promisedId === player.id;
  const developmentPanel = development && !player.retired ? (
    <View style={{ gap: 8 }}>
      <SectionLabel>Treino</SectionLabel>
      <FilterRow
        items={FOCUS_ITEMS}
        value={focusId}
        onChange={(id) => development.onFocus(player.id, id === 'balanced' ? undefined : (id as TrainingFocus))}
      />
      <BodyText size={12.5} color={COLORS.muted}>{FOCUS_NOTE[focusId]}</BodyText>
      {player.age <= PROMISE_MAX_AGE ? (
        promised ? (
          <View style={{ gap: 4, marginTop: 4 }}>
            <Tag color={COLORS.good}>Minutos prometidos · {PROMISE_MPG}+</Tag>
            {development.inSeason ? (
              <BodyText size={12.5} color={(player.seasonStats?.mpg ?? 0) >= PROMISE_MPG ? COLORS.good : COLORS.warn}>
                {player.seasonStats && player.seasonStats.gp > 0
                  ? `Até agora: ${player.seasonStats.mpg.toFixed(1)} min por jogo em ${player.seasonStats.gp} jogos.`
                  : 'Até agora: 0 min, fora da rotação.'}
              </BodyText>
            ) : null}
            <BodyText size={12.5} color={COLORS.muted}>
              Para cumprir, ele precisa estar no quinteto ou no topo da rotação (Editar rotação). Cumprida, ele evolui mais rápido e chega mais motivado. Quebrada, o ânimo dele despenca e ele pode pedir para sair.
            </BodyText>
          </View>
        ) : (
          <View style={{ gap: 4, marginTop: 4 }}>
            <GhostButton
              label={`Prometer ${PROMISE_MPG}+ minutos`}
              disabled={!promise?.ok}
              onPress={() => development.onPromise(player.id)}
            />
            <BodyText size={12} color={COLORS.dim}>
              {promise?.ok ? `Uma promessa por temporada, cobrada no fim do ano: ele precisa terminar com ${PROMISE_MPG}+ min por jogo.` : promise?.why}
            </BodyText>
          </View>
        )
      ) : null}
    </View>
  ) : null;

  const position = <BodyText size={12} color={COLORS.dim}>Posição · {formatPositionsFull(player)}</BodyText>;

  const actionBar = primaryAction || compareAction || overflow.length ? (
    <View
      style={{
        paddingHorizontal: desktop ? 24 : LAYOUT.gutter, paddingTop: SPACE.sm, paddingBottom: desktop ? SPACE.sm : SPACE.sm + insets.bottom,
        borderTopWidth: 1, borderTopColor: COLORS.line, gap: SPACE.xs, backgroundColor: COLORS.dockBg,
      }}
    >
      {menuOpen && overflow.length ? (
        <View style={{ gap: SPACE.xxs, padding: SPACE.xxs, borderRadius: 14, backgroundColor: COLORS.surface2, alignSelf: desktop ? 'flex-end' : 'stretch', width: desktop ? 420 : undefined }}>
          {overflow.map((a) => {
            const isDanger = a.tone === 'danger' && !a.disabled;
            return (
              <Pressable
                key={a.label}
                accessibilityRole="button"
                aria-disabled={!!a.disabled}
                accessibilityLabel={a.sub ? `${a.label}. ${a.sub}` : a.label}
                onPress={a.disabled ? undefined : () => { setMenuOpen(false); a.onPress(); }}
                className="active:opacity-75"
                style={{ minHeight: LAYOUT.touch, justifyContent: 'center', paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, borderRadius: 10, backgroundColor: COLORS.surface, opacity: a.disabled ? 0.55 : 1 }}
              >
                <Text style={{ fontFamily: FONT.cond800, fontSize: 15, letterSpacing: 1, color: isDanger ? COLORS.bad : COLORS.text, textTransform: 'uppercase' }}>{a.label}</Text>
                {a.sub ? <BodyText size={12.5} color={COLORS.dim} style={{ marginTop: 1 }}>{a.sub}</BodyText> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="flex-row" style={{ gap: SPACE.xs, justifyContent: 'flex-end' }}>
        {primaryAction ? (
          <CtaButton
            label={primaryAction.label}
            onPress={primaryAction.onPress}
            disabled={primaryAction.disabled}
            size={15}
            style={{ flex: desktop ? undefined : 1, width: desktop ? 300 : undefined, minHeight: 48, paddingHorizontal: SPACE.sm }}
          />
        ) : null}
        {compareAction ? (
          <GhostButton label="Comparar" onPress={compareAction.onPress} style={{ flex: primaryAction || desktop ? undefined : 1, minWidth: 100, minHeight: 48 }} />
        ) : null}
        {overflow.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={menuOpen ? 'Fechar mais ações' : 'Mais ações'}
            aria-expanded={menuOpen}
            onPress={() => setMenuOpen((o) => !o)}
            className="active:opacity-75"
            style={{ width: 48, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: COLORS.ghostBorder, alignItems: 'center', justifyContent: 'center', backgroundColor: menuOpen ? COLORS.surface2 : 'transparent' }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 22, color: COLORS.text }}>⋯</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;

  if (comparing) return <PlayerCompare player={player} onClose={() => setComparing(false)} />;

  if (desktop) {
    return (
      <Modal visible transparent animationType="fade" onRequestClose={onClose}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: 'rgba(5,5,6,0.72)' }}>
          <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
          <View style={{ width: 880, maxWidth: '100%', maxHeight: 820, backgroundColor: COLORS.bg, borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.line }}>
            {header}
            {seasonStrip}
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ flexDirection: 'row', gap: 24, paddingVertical: 18, paddingHorizontal: 24 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
                {seasonLine}
                {attributes}
                {position}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
                {contractCard}
                {moraleCard}
                {developmentPanel}
                {draftLine}
                {career}
                {honorTags}
              </View>
            </ScrollView>
            {actionBar}
          </View>
        </View>
      </Modal>
    );
  }

  // Phone landscape: near-full-screen modal respecting both horizontal safe
  // insets; ~230dp left identity column with pinned actions, scrollable right
  // detail column, and an always-visible 44x44 close button.
  if (landscape) {
    const narrow = windowWidth < 760;
    const leftWidth = narrow ? 204 : 230;
    const teamTag = resolvedTeamId ? tricodeOf(resolvedTeamId) : player.retired ? 'APOSENTADO' : 'SEM TIME';
    const hasActions = !!(primaryAction || compareAction || overflow.length);

    return (
      <Modal visible transparent animationType="fade" onRequestClose={onClose}>
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(5,5,6,0.72)',
            paddingTop: Math.max(8, insets.top),
            paddingBottom: Math.max(8, insets.bottom),
            paddingLeft: Math.max(10, insets.left),
            paddingRight: Math.max(10, insets.right),
          }}
        >
          <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
          <View
            style={{
              flex: 1,
              width: '100%',
              height: '100%',
              backgroundColor: COLORS.bg,
              borderRadius: 18,
              overflow: 'hidden',
              borderWidth: 1,
              borderColor: COLORS.line,
              flexDirection: 'row',
            }}
          >
            {/* Left column: team-colored player identity + pinned actions */}
            <View
              style={{
                width: leftWidth,
                flexShrink: 0,
                backgroundColor: COLORS.bg,
                borderRightWidth: 1,
                borderRightColor: COLORS.line,
              }}
            >
              <View style={{ flex: 1, minHeight: 0, backgroundColor: accent.primary }}>
                {/* Photo fills the remaining column height down to the name, cropped from the top */}
                <View
                  style={{
                    flex: 1,
                    minHeight: 0,
                    width: '100%',
                    overflow: 'hidden',
                    backgroundColor: inkA(0.08),
                    position: 'relative',
                  }}
                >
                  <PlayerPhoto
                    player={player}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                    contentPosition="top"
                  />

                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      right: 8,
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 6,
                    }}
                  >
                    <View
                      style={{
                        maxWidth: '52%',
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: 6,
                        backgroundColor: withAlpha(COLORS.bg, 0.84),
                        borderWidth: 1,
                        borderColor: COLORS.lineStrong,
                      }}
                    >
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 12, lineHeight: 14, letterSpacing: 1, color: COLORS.text }}>
                        {teamTag}
                      </Text>
                    </View>

                    <View
                      accessibilityLabel={`Overall ${player.ovr}, potencial ${POTENTIAL_LABEL[player.potential] ?? player.potential}`}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 8,
                        backgroundColor: withAlpha(COLORS.bg, 0.86),
                        borderWidth: 1,
                        borderColor: COLORS.lineStrong,
                        alignItems: 'center',
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: narrow ? 24 : 28, lineHeight: narrow ? 25 : 29, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                        {player.ovr}
                      </Text>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, lineHeight: 13, letterSpacing: 0.6, color: COLORS.muted }}>
                        POT {POTENTIAL_LABEL[player.potential]?.toUpperCase() ?? player.potential}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={{ flexShrink: 0, paddingHorizontal: 10, paddingTop: 7, paddingBottom: 8, gap: 2 }}>
                  {status ? (
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 0.8, color: ink === '#ffffff' ? '#FFD2D3' : '#7A0F12' }}>
                      {status.toUpperCase()}
                    </Text>
                  ) : null}

                  <Text
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.76}
                    style={{
                      fontFamily: FONT.cond800,
                      fontSize: narrow ? 19 : 21,
                      lineHeight: narrow ? 20 : 22,
                      color: ink,
                      textTransform: 'uppercase',
                    }}
                  >
                    {player.name}
                  </Text>

                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 0.9, color: inkA(0.86), textTransform: 'uppercase' }}>
                    {player.pos}{player.number ? ` · #${player.number}` : ''} · {player.age} anos · {per.label}
                  </Text>
                </View>
                <View style={{ height: 4, backgroundColor: accent.secondary, flexShrink: 0 }} />
              </View>

              {hasActions ? (
                <View
                  style={{
                    flexShrink: 0,
                    backgroundColor: COLORS.dockBg,
                    borderTopWidth: 1,
                    borderTopColor: COLORS.line,
                    padding: 8,
                    gap: 6,
                    position: 'relative',
                  }}
                >
                  {menuOpen && overflow.length > 0 ? (
                    <View
                      style={{
                        position: 'absolute',
                        bottom: '100%',
                        left: 6,
                        right: 6,
                        marginBottom: 6,
                        maxHeight: 200,
                        borderRadius: 12,
                        backgroundColor: COLORS.surface2,
                        borderWidth: 1,
                        borderColor: COLORS.lineStrong,
                        padding: 6,
                        zIndex: 20,
                      }}
                    >
                      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
                        {overflow.map((a) => {
                          const isDanger = a.tone === 'danger' && !a.disabled;
                          return (
                            <Pressable
                              key={a.label}
                              accessibilityRole="button"
                              aria-disabled={!!a.disabled}
                              accessibilityLabel={a.sub ? `${a.label}. ${a.sub}` : a.label}
                              onPress={a.disabled ? undefined : () => { setMenuOpen(false); a.onPress(); }}
                              className="active:opacity-75"
                              style={{
                                minHeight: LAYOUT.touch,
                                justifyContent: 'center',
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                                borderRadius: 9,
                                backgroundColor: COLORS.surface,
                                opacity: a.disabled ? 0.55 : 1,
                              }}
                            >
                              <Text style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 0.9, color: isDanger ? COLORS.bad : COLORS.text, textTransform: 'uppercase' }}>
                                {a.label}
                              </Text>
                              {a.sub ? <BodyText size={12} color={COLORS.dim} style={{ marginTop: 1 }}>{a.sub}</BodyText> : null}
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ) : null}

                  {primaryAction ? (
                    <CtaButton
                      label={primaryAction.label}
                      onPress={primaryAction.onPress}
                      disabled={primaryAction.disabled}
                      size={14}
                      style={{ minHeight: LAYOUT.touch, borderRadius: 10, paddingHorizontal: 10 }}
                    />
                  ) : null}

                  {compareAction || overflow.length > 0 ? (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {compareAction ? (
                        <GhostButton
                          label="Comparar"
                          onPress={compareAction.onPress}
                          size={13}
                          padding={8}
                          style={{ flex: 1, minHeight: LAYOUT.touch }}
                        />
                      ) : null}
                      {overflow.length > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={menuOpen ? 'Fechar mais ações' : 'Mais ações'}
                          aria-expanded={menuOpen}
                          onPress={() => setMenuOpen((o) => !o)}
                          className="active:opacity-75"
                          style={{
                            width: LAYOUT.touch,
                            height: LAYOUT.touch,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: COLORS.ghostBorder,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: menuOpen ? COLORS.surface2 : 'transparent',
                          }}
                        >
                          <Text style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 22, color: COLORS.text }}>⋯</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Right column: pinned stat strip + scrollable details */}
            <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
              <View style={{ paddingRight: LAYOUT.touch + 4 }}>
                {seasonStrip}
              </View>
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 18 }}
                showsVerticalScrollIndicator={false}
              >
                {s && s.gp > 0 ? (
                  <BodyText size={12.5} color={COLORS.dim}>
                    Temporada · {s.gp} {s.gp === 1 ? 'jogo' : 'jogos'} · {s.mpg.toFixed(1)} min · {s.bpg.toFixed(1)} tocos · {s.tpg.toFixed(1)} erros
                  </BodyText>
                ) : null}
                <View style={{ flexDirection: narrow ? 'column' : 'row', gap: 10 }}>
                  <View style={narrow ? undefined : { flex: 1, minWidth: 0 }}>{contractCard}</View>
                  <View style={narrow ? undefined : { flex: 1, minWidth: 0 }}>{moraleCard}</View>
                </View>
                {attributes}
                {developmentPanel}
                {draftLine}
                {career}
                {honorTags}
                {position}
              </ScrollView>
            </View>

            {/* Always-visible 44x44 close button */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fechar"
              onPress={onClose}
              className="active:opacity-70"
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                width: LAYOUT.touch,
                height: LAYOUT.touch,
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 15,
              }}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: COLORS.surface2,
                  borderWidth: 1,
                  borderColor: COLORS.lineStrong,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontFamily: FONT.cond700, color: COLORS.text, fontSize: 20, lineHeight: 22 }}>×</Text>
              </View>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(5,5,6,0.72)' }}>
        <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
        <View style={{ maxHeight: '94%', backgroundColor: COLORS.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' }}>
          <View className="self-center" style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: '#3A3A40', marginVertical: 8 }} />
          {header}
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 18 }} showsVerticalScrollIndicator>
            {seasonStrip}
            <View style={{ padding: LAYOUT.gutter, gap: SPACE.md }}>
              {seasonLine}
              {contractCard}
              {attributes}
              {moraleCard}
              {developmentPanel}
              {draftLine}
              {career}
              {honorTags}
              {position}
            </View>
          </ScrollView>
          {actionBar}
        </View>
      </View>
    </Modal>
  );
};

export default PlayerDetailModal;
