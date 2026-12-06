import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Player, TrainingFocus } from '../types';
import { careerAverages } from '../services/careerService';
import { nextMilestone, MILESTONES } from '../services/milestoneService';
import { personalityOf } from '../services/personalityService';
import {
  formatPositionsFull, ATTRIBUTE_META, getPlayerAttributes, getTeamAccent,
} from '../constants';
import { COLORS, FONT, withAlpha, onAccent } from '../src/theme/tokens';
import { StatStrip, Tag, SectionLabel, BodyText, FilterRow, GhostButton } from './ui/kit';
import { PROMISE_MAX_AGE, PROMISE_MPG } from '../services/developmentService';
import { useDesktop } from './desktop/useDesktop';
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

  const teamAction: PlayerAction | null = league?.openTeam && resolvedTeamId && !player.prospect && !player.retired
    ? {
        label: isOwnPlayer ? 'Ver meu time' : 'Ver franquia',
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
  const actions = [
    ...(ownActions ?? []),
    ...(tradeAction ? [tradeAction] : []),
    ...(teamAction ? [teamAction] : []),
    ...(compareAction ? [compareAction] : []),
    ...(watchAction ? [watchAction] : []),
  ];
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
  const k = desktop ? 1 : 0;

  const header = (
    <View style={{ height: desktop ? 200 : 170, flexDirection: 'row', backgroundColor: accent.primary }}>
      <View style={{ width: desktop ? 200 : 130, justifyContent: 'flex-end', backgroundColor: inkA(0.08) }}>
        <PlayerPhoto player={player} style={{ width: desktop ? 200 : 130, height: desktop ? 180 : 150 }} contentFit="cover" contentPosition="top" />
      </View>
      <View style={{ flex: 1, paddingVertical: desktop ? 20 : 16, paddingHorizontal: desktop ? 24 : 16, justifyContent: 'space-between' }}>
        <View style={{ gap: desktop ? 4 : 3 }}>
          {status ? <Text style={{ fontFamily: FONT.cond800, fontSize: 12, letterSpacing: 1.2, color: ink === '#ffffff' ? '#FFD2D3' : '#7A0F12' }}>{status.toUpperCase()}</Text> : null}
          <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 13 : 12, letterSpacing: desktop ? 2.1 : 1.9, color: inkA(0.85) }}>
            {player.pos}{player.number ? ` · #${player.number}` : ''} · {player.age} ANOS
          </Text>
          <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: desktop ? 40 : 28, lineHeight: desktop ? 38 : 27, color: ink, textTransform: 'uppercase' }}>{player.name}</Text>
        </View>
        <View className="flex-row items-baseline" style={{ gap: desktop ? 10 : 8 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 72 : 56, lineHeight: desktop ? 62 : 50, color: ink }}>{player.ovr}</Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 13 : 12, letterSpacing: desktop ? 1.6 : 1.4, color: inkA(0.85) }}>
            OVR · POT {POTENTIAL_LABEL[player.potential]?.toUpperCase() ?? player.potential}
          </Text>
        </View>
      </View>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: accent.secondary }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar"
        onPress={onClose}
        hitSlop={10}
        style={{ position: 'absolute', top: 10 + 2 * k, right: 10 + 2 * k, width: 30 + 2 * k, height: 30 + 2 * k, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ color: '#fff', fontSize: 18, lineHeight: 20 }}>×</Text>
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

  const attributes = (
    <View style={{ gap: 8 }}>
      <SectionLabel>Atributos</SectionLabel>
      {ATTRIBUTE_META.map(({ key, label }) => {
        const v = attrs[key];
        const col = attrColor(v);
        return (
          <View key={key} className="flex-row items-center" style={{ gap: 10 }}>
            <Text style={{ width: desktop ? 110 : 104, fontFamily: FONT.cond600, fontSize: 14, color: COLORS.textSoft }}>{label}</Text>
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: COLORS.line }}>
              <View style={{ height: '100%', borderRadius: 3, backgroundColor: col, width: `${Math.max(4, ((v - 55) / 44) * 100)}%` }} />
            </View>
            <Text style={{ width: 30, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 16, color: col }}>{v}</Text>
          </View>
        );
      })}
    </View>
  );

  const contractMorale = (
    <View className="flex-row" style={{ gap: 8 }}>
      <View style={{ flex: 1, backgroundColor: COLORS.surface, borderRadius: 14, padding: 12, gap: 3 }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.5, color: COLORS.muted }}>CONTRATO</Text>
        <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 22 : 20, lineHeight: desktop ? 22 : 21, color: COLORS.text }}>{money(player.salary)}</Text>
        <BodyText size={12} color={COLORS.dim}>
          {player.contractYears === 1 ? 'último ano' : `${player.contractYears} anos`}
          {player.nextSalary !== undefined ? ` · estendido, depois ${money(player.nextSalary)}` : ''}
        </BodyText>
      </View>
      <View style={{ flex: 1, backgroundColor: COLORS.surface, borderRadius: 14, padding: 12, gap: 3 }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.5, color: COLORS.muted }}>ÂNIMO</Text>
        <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 22 : 20, lineHeight: desktop ? 22 : 21, color: moraleColor }}>
          {moraleLabel}{typeof m === 'number' ? ` · ${m}` : ''}
        </Text>
        <BodyText size={12} color={COLORS.dim}>{per.label} · {per.blurb}</BodyText>
      </View>
    </View>
  );

  const draftLine = player.draftInfo ? (
    <BodyText size={12.5} color={COLORS.dim}>
      Draftado na {player.draftInfo.pick}ª escolha · projetado {player.draftInfo.projected} OVR
    </BodyText>
  ) : null;

  const career = c ? (
    <View style={{ gap: 8 }}>
      <SectionLabel right={<Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.3, color: COLORS.dim }}>PICO {Math.max(c.peakOvr, player.ovr)} OVR</Text>}>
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

  const actionBar = actions && actions.length ? (
    <View
      style={{
        paddingHorizontal: desktop ? 24 : 14, paddingTop: desktop ? 12 : 10, paddingBottom: desktop ? 12 : 12 + insets.bottom,
        borderTopWidth: 1, borderTopColor: COLORS.line, gap: 8, backgroundColor: COLORS.dockBg,
        flexDirection: desktop ? 'row' : 'column', justifyContent: 'flex-end',
      }}
    >
      {actions.map((a) => (
        <Pressable
          key={a.label}
          accessibilityRole="button"
          aria-disabled={!!a.disabled}
          onPress={a.disabled ? undefined : a.onPress}
          className="active:opacity-75"
          style={{
            minHeight: 48, borderRadius: 12, paddingHorizontal: 14, paddingVertical: desktop ? 8 : 9, justifyContent: 'center',
            width: desktop ? 360 : undefined,
            borderWidth: 1, borderColor: a.tone === 'danger' && !a.disabled ? withAlpha(COLORS.bad, 0.55) : COLORS.ghostBorder,
            opacity: a.disabled ? 0.55 : 1,
          }}
        >
          <Text style={{ fontFamily: FONT.cond800, fontSize: 15, letterSpacing: 1.1, color: a.tone === 'danger' && !a.disabled ? COLORS.bad : COLORS.textSoft, textTransform: 'uppercase' }}>
            {a.label}
          </Text>
          {a.sub ? <BodyText size={12} color={COLORS.dim} style={{ marginTop: 1 }}>{a.sub}</BodyText> : null}
        </Pressable>
      ))}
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
                {contractMorale}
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

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(5,5,6,0.72)' }}>
        <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
        <View style={{ maxHeight: '94%', backgroundColor: COLORS.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' }}>
          <View className="self-center" style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: '#3A3A40', marginVertical: 8 }} />
          {header}
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 18 }} showsVerticalScrollIndicator>
            {seasonStrip}
            <View style={{ padding: 14, gap: 16 }}>
              {seasonLine}
              {attributes}
              {contractMorale}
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
