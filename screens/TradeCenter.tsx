import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { View, Text, Pressable, ScrollView, Modal, useWindowDimensions } from 'react-native';

import { Team, Player, TradeOffer } from '../types';
import { outNote } from '../services/healthService';
import { formatPositions, getPlayerPositions, picksOf, getTeamNickname, getTeamAccent, attributeColor, tricodeOf, getTeamSalary } from '../constants';
import { teamRating } from '../services/formService';
import { evaluateTradeLegality, evaluateTradeValue, tradeDeadlineGame, playerValue, picksValue, OFFER_TTL, suggestPackage } from '../services/tradeService';
import { projectedPickSlot } from '../services/draftService';
import { useTheme } from '../src/theme/ThemeProvider';
import { COLORS, INK, RADIUS, FONT, LAYOUT, SPACE, TYPE, withAlpha, ovrColor } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, MonoLabel, HeroTitle, Stat, Chip, CtaButton, GhostButton, FilterRow, Tag, TeamBadge, TeamLogo, BodyText, Name, Dock, SectionLabel } from '../components/ui/kit';
import BottomSheet from '../components/ui/BottomSheet';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns } from '../components/ui/landscape';
import Icon from '../components/Icon';
import PlayerDetailModal from '../components/PlayerDetailModal';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DTitle, DLabel, Hover, PAGE_X, PAGE_Y } from '../components/desktop/kit';
import PlayerPhoto from '../components/ui/PlayerPhoto';

// Design 3a of "Transmissão" (was design 2b) — the value scale is the hero of this screen. The old version made
// you build a package blind and only told you afterwards (via a confirm dialog)
// whether it was any good; here the balance, the salary match and the roster
// minimum are all live as you build, so nothing is a surprise after the tap.
//
// The full rosters moved into a picker sheet for the same reason: what belongs
// on the screen is the DEAL, not two 15-man lists.

const money = (v: number) => `$${(v / 1_000_000).toFixed(1)}M`;
const POSITION_FILTERS = [
  { id: 'TODOS', label: 'Todos' }, { id: 'PG', label: 'PG' }, { id: 'SG', label: 'SG' },
  { id: 'SF', label: 'SF' }, { id: 'PF', label: 'PF' }, { id: 'C', label: 'C' },
];
interface TradeCenterProps {
  teams: Team[];
  players: { [key: string]: Player };
  userTeamId: string;
  gamesPlayed: number;
  /** The draft and free agency: the deadline clock is reset and trades are open. */
  offseason?: boolean;
  currentDraft: number;
  onTradeExecute: (
    userTeamId: string,
    partnerTeamId: string,
    userAssets: string[],
    partnerAssets: string[],
    userPickIds: string[],
    partnerPickIds: string[],
    protections: { [pickId: string]: number },
  ) => void;
  offers: TradeOffer[];
  onAcceptOffer: (offerId: string) => void;
  onRejectOffer: (offerId: string) => void;
  /** Opened from a team's page ("Abrir negociação"): start with them as partner. */
  initialPartnerId?: string;
  /** Opened from a player card ("Propor troca" / "Oferecer em troca"): pre-select him. */
  initialPlayerId?: string;
  /** Puts one of the user's players on, or takes him off, the trade block. */
  onToggleTradeBlock?: (playerId: string) => void;
}

/* -------------------------------------------------------------------------- */

/** One asset in a package: name, then pos · OVR · salary · contract (or the pick's terms). */
const AssetRow: React.FC<{ label: string; sub: string; subColor?: string; onRemove?: () => void }> = ({
  label, sub, subColor, onRemove,
}) => (
  <View className="flex-row items-center" style={{ minHeight: 52, paddingLeft: SPACE.sm, paddingRight: SPACE.xs, paddingVertical: SPACE.xs, gap: SPACE.xs, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text numberOfLines={1} style={[TYPE.headline, { color: COLORS.text }]}>{label}</Text>
      <Text numberOfLines={1} style={[TYPE.bodySm, { color: subColor ?? COLORS.dim }]}>{sub}</Text>
    </View>
    {onRemove ? (
      // 36px with a visible ring: the old bare "×" was a 16px glyph.
      <Pressable accessibilityRole="button" accessibilityLabel={`Tirar ${label}`} onPress={onRemove} hitSlop={4} className="active:opacity-60"
        style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: COLORS.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 18, lineHeight: 20, color: COLORS.muted }}>−</Text>
      </Pressable>
    ) : null}
  </View>
);

const contractLabel = (years: number) => (years <= 0 ? 'sem contrato' : years === 1 ? 'último ano' : `${years} anos`);

/** One side of the package, as a column: team badge header, assets, + ADICIONAR. */
const PackagePanel: React.FC<{
  title: string;
  team: Team | null;
  playerIds: string[];
  pickIds: string[];
  players: { [key: string]: Player };
  teams: Team[];
  protections: { [pickId: string]: number };
  onRemovePlayer: (id: string) => void;
  onRemovePick: (id: string) => void;
  onAdd?: () => void;
  onSwitchTeam?: () => void;
  emptyHint: string;
  /** Under the title: the partner's name and rating. */
  subtitle?: string;
}> = ({
  title, team, playerIds, pickIds, players, teams, protections,
  onRemovePlayer, onRemovePick, onAdd, onSwitchTeam, emptyHint, subtitle,
}) => {
  const picks = team ? picksOf(team).filter((p) => pickIds.includes(p.id)) : [];
  const salary = playerIds.reduce((sum, id) => sum + (players[id]?.salary ?? 0), 0);

  return (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: COLORS.surface, borderRadius: 16, overflow: 'hidden' }}>
      {/* Header: who, and what the side weighs in salary -- the number the
          salary rule is checked on. The partner's header is where you switch
          partners (tap the name). */}
      <Pressable
        accessibilityRole={onSwitchTeam ? 'button' : undefined}
        accessibilityLabel={onSwitchTeam ? (team ? `Trocar de parceiro: ${team.name}` : 'Escolher parceiro') : undefined}
        onPress={onSwitchTeam}
        disabled={!onSwitchTeam}
        className="flex-row items-center active:opacity-75"
        style={{ minHeight: 48, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, gap: SPACE.xs, borderBottomWidth: 1, borderBottomColor: COLORS.line }}
      >
        {team ? <TeamBadge teamId={team.id} width={30} height={20} /> : <View style={{ width: 30, height: 20, borderRadius: 4, backgroundColor: COLORS.surface2 }} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>{title}</Text>
          {subtitle ? <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>{subtitle}{onSwitchTeam ? ' ▾' : ''}</Text> : null}
        </View>
        {playerIds.length ? <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text }}>{money(salary)}</Text> : null}
      </Pressable>

      {playerIds.map((id) => {
        const pl = players[id];
        if (!pl) return null;
        return (
          <AssetRow
            key={id}
            label={pl.name}
            sub={[outNote(teams, id), formatPositions(pl), pl.ovr, money(pl.salary), contractLabel(pl.contractYears)].filter(Boolean).join(' · ')}
            subColor={outNote(teams, id) ? COLORS.warn : undefined}
            onRemove={() => onRemovePlayer(id)}
          />
        );
      })}

      {picks.map((pick) => {
        const slot = projectedPickSlot(pick.originalTeamId, teams);
        const prot = protections[pick.id];
        return (
          <AssetRow
            key={pick.id}
            label={`1ª rodada ${tricodeOf(pick.originalTeamId)}`}
            sub={prot ? `Proteção top ${prot}` : `Projetada ~#${slot + 1}`}
            subColor={prot ? COLORS.warn : undefined}
            onRemove={() => onRemovePick(pick.id)}
          />
        );
      })}

      {playerIds.length + picks.length === 0 ? (
        <Text style={[TYPE.bodySm, { color: COLORS.dim, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.sm }]}>{emptyHint}</Text>
      ) : null}

      {onAdd ? (
        <Pressable accessibilityRole="button" onPress={onAdd} className="active:opacity-60" style={{ minHeight: LAYOUT.touch, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[TYPE.label, { fontSize: 13, color: COLORS.text }]}>+ Jogador ou escolha</Text>
        </Pressable>
      ) : onSwitchTeam && !team ? (
        <Pressable accessibilityRole="button" onPress={onSwitchTeam} className="active:opacity-60" style={{ minHeight: LAYOUT.touch, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[TYPE.label, { fontSize: 13, color: COLORS.text }]}>Escolher parceiro ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
};

/* -------------------------------------------------------------------------- */

const TradeCenter: React.FC<TradeCenterProps> = ({
  teams, players, userTeamId, gamesPlayed, currentDraft, onTradeExecute, offers, onAcceptOffer, onRejectOffer, initialPartnerId, initialPlayerId, offseason, onToggleTradeBlock}) => {
  const { accent } = useTheme();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const userTeam = useMemo(() => teams.find((t) => t.id === userTeamId) || null, [teams, userTeamId]);
  const [partnerTeamId, setPartnerTeamId] = useState<string | null>(initialPartnerId ?? null);
  const partnerTeam = useMemo(() => teams.find((t) => t.id === partnerTeamId) || null, [teams, partnerTeamId]);

  const initialOwnPlayer = initialPlayerId && userTeam?.roster.includes(initialPlayerId) ? [initialPlayerId] : [];
  const initialPartnerPlayer = initialPlayerId && partnerTeam?.roster.includes(initialPlayerId) ? [initialPlayerId] : [];

  const [userAssets, setUserAssets] = useState<string[]>(initialOwnPlayer);
  const [partnerAssets, setPartnerAssets] = useState<string[]>(initialPartnerPlayer);
  const [userPickIds, setUserPickIds] = useState<string[]>([]);
  const [partnerPickIds, setPartnerPickIds] = useState<string[]>([]);
  // Protection the user is attaching to their OWN outgoing picks, by pick id.
  const [protections, setProtections] = useState<{ [pickId: string]: number }>({});

  const [pickerOpen, setPickerOpen] = useState(false);
  const [assetSheet, setAssetSheet] = useState<'user' | 'partner' | null>(null);
  const [tradeStatus, setTradeStatus] = useState<'idle' | 'accepted' | 'rejected'>('idle');
  const [gmReaction, setGmReaction] = useState('');
  const [inspecting, setInspecting] = useState<Player | null>(null);
  // "O que eles aceitariam?": the outcome of the last search, said in a line.
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  const [blockSheet, setBlockSheet] = useState(false);
  const [offersSheet, setOffersSheet] = useState(false);
  useEffect(() => { if (offers.length === 0) setOffersSheet(false); }, [offers.length]);

  useEffect(() => {
    setUserAssets(initialPlayerId && userTeam?.roster.includes(initialPlayerId) ? [initialPlayerId] : []);
    setUserPickIds([]);
    setProtections({});
  }, [userTeamId]);

  const toggleAsset = useCallback((pId: string, type: 'user' | 'partner') => {
    const setter = type === 'user' ? setUserAssets : setPartnerAssets;
    setter((prev) => (prev.includes(pId) ? prev.filter((id) => id !== pId) : [...prev, pId]));
  }, []);

  const togglePick = useCallback((pickId: string, type: 'user' | 'partner') => {
    const setter = type === 'user' ? setUserPickIds : setPartnerPickIds;
    setter((prev) => (prev.includes(pickId) ? prev.filter((id) => id !== pickId) : [...prev, pickId]));
    // Dropping a pick from the package drops its protection with it, or a stale
    // flag would ride along the next time it's selected.
    if (type === 'user') {
      setProtections((prev) => {
        if (!prev[pickId]) return prev;
        const next = { ...prev };
        delete next[pickId];
        return next;
      });
    }
  }, []);

  // One meaningful protection level rather than a slider: top-5 is the classic
  // "you get it unless it's a real lottery pick" clause.
  const toggleProtection = useCallback((pickId: string) => {
    setProtections((prev) => {
      const next = { ...prev };
      if (next[pickId]) delete next[pickId];
      else next[pickId] = 5;
      return next;
    });
  }, []);

  const selectedPicks = useMemo(() => {
    const own = userTeam ? picksOf(userTeam).filter((p) => userPickIds.includes(p.id)) : [];
    return {
      give: own.map((p) => (protections[p.id] ? { ...p, protection: protections[p.id] } : p)),
      receive: partnerTeam ? picksOf(partnerTeam).filter((p) => partnerPickIds.includes(p.id)) : [],
    };
  }, [userTeam, partnerTeam, userPickIds, partnerPickIds, protections]);

  const hasPackage = userAssets.length + userPickIds.length > 0 && partnerAssets.length + partnerPickIds.length > 0;

  const legality = useMemo(() => {
    if (gamesPlayed >= tradeDeadlineGame()) {
      return { legal: false, reason: 'O prazo de trocas da temporada já passou. Volte na próxima temporada.' };
    }
    if (!userTeam || !partnerTeam || !hasPackage) return null;
    return evaluateTradeLegality(userTeam, userAssets, partnerTeam, partnerAssets, players, gamesPlayed, userPickIds.length, partnerPickIds.length);
  }, [userTeam, partnerTeam, userAssets, partnerAssets, userPickIds, partnerPickIds, players, gamesPlayed, hasPackage]);

  // Informational read from the USER's side (distinct from the partner's
  // accept/reject call below, which has its own leniency bias).
  const userValueEval = useMemo(() => {
    if (!userTeam || !partnerTeam || !hasPackage) return null;
    return evaluateTradeValue(userTeam, userAssets, partnerAssets, players, {
      teams, currentDraft, givePicks: selectedPicks.give, receivePicks: selectedPicks.receive,
    });
  }, [userTeam, partnerTeam, userAssets, partnerAssets, players, teams, currentDraft, selectedPicks, hasPackage]);

  // The same call the CPU will actually make when the trade is proposed, run
  // live so the balance meter is a prediction and not a post-hoc explanation.
  const partnerEval = useMemo(() => {
    if (!userTeam || !partnerTeam || !hasPackage) return null;
    return evaluateTradeValue(partnerTeam, partnerAssets, userAssets, players, {
      teams, currentDraft, givePicks: selectedPicks.receive, receivePicks: selectedPicks.give,
    });
  }, [userTeam, partnerTeam, userAssets, partnerAssets, players, teams, currentDraft, selectedPicks, hasPackage]);

  const valuePct = userValueEval && userValueEval.givesValue > 0
    ? Math.round((userValueEval.receivesValue / userValueEval.givesValue - 1) * 100)
    : 0;

  // The scale reads from the PARTNER's side — left is "they refuse", right is
  // "you're overpaying" — which is the question you're actually asking it.
  const markerPos = Math.max(0.03, Math.min(0.97, 0.5 - valuePct / 120));

  const executeTrade = useCallback(() => {
    if (!userTeam || !partnerTeam || !legality?.legal || !partnerEval) return;
    const userPlayerDetails = userAssets.map((pId) => players[pId]);
    const partnerPlayerDetails = partnerAssets.map((pId) => players[pId]);

    // Accept/reject is decided deterministically from asset value — the
    // reaction only narrates afterwards, so the outcome never depends on it.
    const accepted = partnerEval.accepted;

    setTradeStatus(accepted ? 'accepted' : 'rejected');
    if (accepted) {
      onTradeExecute(userTeam.id, partnerTeam.id, userAssets, partnerAssets, userPickIds, partnerPickIds, protections);
      setUserAssets([]);
      setPartnerAssets([]);
      setUserPickIds([]);
      setPartnerPickIds([]);
      setProtections({});
    }

    // The opposing GM's answer, written here rather than generated. This used
    // to be an LLM call through a proxy, with these lines as the offline
    // fallback; the call cost up to three 12s attempts before timing out, so
    // the answer to a trade you just proposed regularly took half a minute to
    // arrive — for two sentences of flavor. The lines below know the partner's
    // competitive situation and name the actual players moving, which is the
    // part that carried the meaning anyway, and they land instantly.
    const situation = partnerTeam.powerRank <= 10 ? 'contender' : partnerTeam.powerRank <= 20 ? 'bubble' : 'rebuild';
    // Players by name, picks by count: a side that only sends picks used to
    // leave a blank in the sentence ("Abrir mão de  dói").
    const describe = (names: string[], picks: number) => {
      const pickLabel = picks === 0 ? [] : [picks === 1 ? 'uma escolha de 1ª rodada' : `${picks} escolhas de 1ª rodada`];
      const parts = [...names, ...pickLabel];
      return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
    };
    const incoming = describe(userPlayerDetails.map((p) => p.name), userPickIds.length);
    const outgoing = describe(partnerPlayerDetails.map((p) => p.name), partnerPickIds.length);
    const accepts: Record<string, string[]> = {
      contender: [
        `${incoming} nos dá exatamente a peça que faltava pra brigar pelo título agora. Abrir mão de ${outgoing} dói, mas a janela é essa.`,
        `Estamos em modo "vencer já", e ${incoming} eleva nosso teto. Foi um preço que valeu a pena pagar.`,
      ],
      bubble: [
        `Precisávamos de reforço pra garantir os playoffs, e ${incoming} encaixa no nosso plano. Boa troca pros dois lados.`,
        `${incoming} nos deixa mais competitivos no curto prazo sem comprometer o vestiário. Topamos.`,
      ],
      rebuild: [
        `Faz sentido pro nosso projeto de reconstrução: ${incoming} soma ao que estamos montando pro futuro.`,
        `Estamos pensando no longo prazo, e receber ${incoming} por ${outgoing} nos dá flexibilidade. Fechado.`,
      ],
    };
    const rejects: Record<string, string[]> = {
      contender: [
        `Não posso mexer no nosso núcleo agora — ${outgoing} é importante demais pra nossa corrida pelo título. Vou passar.`,
        `Com o time brigando lá em cima, abrir mão de ${outgoing} por ${incoming} não nos torna melhores. Recuso.`,
      ],
      bubble: [
        `Gosto de ${incoming}, mas não o suficiente pra desfalcar o time nessa altura da temporada. Fica pra próxima.`,
        `A conta não fecha pro nosso momento: perder ${outgoing} agora nos atrapalha mais do que ajuda.`,
      ],
      rebuild: [
        `${outgoing} faz parte do nosso futuro. Por ${incoming}, só com uma oferta bem melhor.`,
        `Estamos construindo com paciência. Essa proposta não acelera nada pra gente. Vou recusar.`,
      ],
    };
    const pool = (accepted ? accepts : rejects)[situation];
    setGmReaction(pool[Math.floor(Math.random() * pool.length)]);
  }, [userTeam, partnerTeam, userAssets, partnerAssets, userPickIds, partnerPickIds, protections, players, legality, partnerEval, onTradeExecute]);

  const canPropose = !!legality?.legal;
  const outgoingCount = userAssets.length + userPickIds.length;
  const incomingCount = partnerAssets.length + partnerPickIds.length;

  const daysLeft = Math.max(0, tradeDeadlineGame() - gamesPlayed);
  // In the draft and free agency the day counter is back at zero, so a day
  // count would read "Prazo final em 55 dias" all summer.
  const deadlineLabel = offseason ? 'Trocas abertas na offseason'
    : daysLeft > 0 ? `Prazo final em ${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'}` : 'Prazo de trocas encerrado';
  // One verdict. A blocked trade used to show "Justo" in green over a red box
  // saying it could not be done; the rule now wins and the meter steps aside.
  const blocked = !!legality && !legality.legal;
  const verdict = !hasPackage || !partnerEval
    ? null
    : blocked
      ? { label: 'Não fecha', color: COLORS.bad }
      : !partnerEval.accepted
      ? { label: 'Recusa', color: COLORS.bad }
      : markerPos > 0.72
        ? { label: 'Generoso', color: COLORS.warn }
        : { label: 'Justo', color: COLORS.good };

  const balancePanel = (
    <Panel padding={SPACE.md} bar={blocked ? COLORS.bad : undefined} style={{ gap: 10 }}>
      <View className="flex-row justify-between items-baseline">
        <Text style={[TYPE.label, { color: COLORS.muted }]}>{blocked ? 'A regra trava' : 'Balança de valor'}</Text>
        <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: verdict?.color ?? COLORS.dim, textTransform: 'uppercase' }}>
          {verdict ? verdict.label : 'Monte o pacote'}
        </Text>
      </View>
      {blocked ? null : (<>
      <View style={{ height: 10, flexDirection: 'row', gap: 2, opacity: hasPackage ? 1 : 0.4 }}>
        <View style={{ flex: 1, borderTopLeftRadius: 3, borderBottomLeftRadius: 3, backgroundColor: '#5A2629' }} />
        <View style={{ flex: 1, backgroundColor: '#4A3A20' }} />
        <View style={{ flex: 1, backgroundColor: '#23402F' }} />
        <View style={{ flex: 1, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: '#1F4A36' }} />
        {hasPackage ? (
          <View style={{ position: 'absolute', left: `${markerPos * 100}%`, top: -5, width: 4, height: 20, marginLeft: -2, borderRadius: 2, backgroundColor: COLORS.text }} />
        ) : null}
      </View>
      <View className="flex-row justify-between">
        {['Recusa', 'Justo', 'Generoso'].map((l) => (
          <Text key={l} style={[TYPE.label, { color: COLORS.faint }]}>{l}</Text>
        ))}
      </View>
      </>)}
      {/* Salary match / roster minimum / value, live as you build. Why a
          trade is blocked is a sentence, not a label: on a phone a one-line
          tag cut it to "...acima do teto salarial e não pode". */}
      {legality && !legality.legal ? (
        <Text style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 20, color: COLORS.text }}>{legality.reason}</Text>
      ) : null}
      <View className="flex-row flex-wrap" style={{ gap: 6 }}>
        {legality?.legal ? <Tag color={COLORS.good}>Salários batem</Tag> : null}
        {hasPackage && userValueEval ? (
          <Tag color={valuePct > 5 ? COLORS.good : valuePct < -5 ? COLORS.warn : COLORS.textSoft}>
            {`Valor para você: ${valuePct > 0 ? '+' : valuePct < 0 ? '−' : ''}${Math.abs(valuePct)}%`}
          </Tag>
        ) : null}
        {userTeam && outgoingCount > 0 ? (
          <Tag color={COLORS.textSoft}>Elenco fica com {userTeam.roster.length - userAssets.length + partnerAssets.length}</Tag>
        ) : null}
      </View>
    </Panel>
  );

  // Protections, only once there's an outgoing pick to protect.
  const protectionPanel = userTeam && userPickIds.length > 0 ? (
    <Panel style={{ gap: 8 }}>
      <MonoLabel size={9}>Proteção dos seus picks</MonoLabel>
      {picksOf(userTeam).filter((pk) => userPickIds.includes(pk.id)).map((pick) => (
        <View key={pick.id} className="flex-row items-center justify-between" style={{ minHeight: 40 }}>
          <Name size={15}>1ª rodada {tricodeOf(pick.originalTeamId)} · draft {pick.draft}</Name>
          <Chip tone={protections[pick.id] ? 'warn' : 'neutral'} onPress={() => toggleProtection(pick.id)}>
            {protections[pick.id] ? `Top ${protections[pick.id]}` : 'Proteger'}
          </Chip>
        </View>
      ))}
    </Panel>
  ) : null;

  const reactionPanel = tradeStatus !== 'idle' ? (
    <Panel bar={tradeStatus === 'accepted' ? COLORS.good : COLORS.bad} style={{ gap: 6 }}>
      <MonoLabel size={9}>Resposta do GM</MonoLabel>
      <HeroTitle size={26} color={tradeStatus === 'accepted' ? COLORS.good : COLORS.bad}>
        {tradeStatus === 'accepted' ? 'Aceito' : 'Recusado'}
      </HeroTitle>
      <BodyText color={COLORS.textSoft}>“{gmReaction}”</BodyText>
    </Panel>
  ) : null;

  // Fills "você cede" with the cheapest package the partner accepts for what
  // you asked them for (tradeService.suggestPackage), so a deal is one tap
  // from a target instead of trial and error.
  const wantsSomething = !!partnerTeam && partnerAssets.length + partnerPickIds.length > 0;
  const suggest = () => {
    if (!userTeam || !partnerTeam) return;
    const pkg = suggestPackage(userTeam, partnerTeam, partnerAssets, selectedPicks.receive, players, gamesPlayed, teams, currentDraft);
    if (!pkg) {
      setSuggestNote('Nenhum pacote de até 3 jogadores e um pick do seu elenco fecha essa troca.');
      return;
    }
    setUserAssets(pkg.playerIds);
    setUserPickIds(pkg.pickIds);
    setProtections({});
    setTradeStatus('idle');
    const names = [...pkg.playerIds.map((id) => players[id]?.name ?? id), ...(pkg.pickIds.length ? ['uma escolha de 1ª rodada'] : [])];
    setSuggestNote(`Eles aceitariam ${names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0]}.`);
  };
  useEffect(() => { setSuggestNote(null); }, [partnerTeamId, partnerAssets, partnerPickIds]);
  const suggestPanel = wantsSomething ? (
    <View style={{ gap: 6 }}>
      <GhostButton label="O que eles aceitariam?" onPress={suggest} />
      {suggestNote ? <BodyText size={12.5} color={COLORS.textSoft}>{suggestNote}</BodyText> : null}
    </View>
  ) : null;

  // The trade block: who you are openly listening on.
  const blockIds = (userTeam?.tradeBlockIds ?? []).filter((id) => userTeam?.roster.includes(id));
  const blockPanel = userTeam && onToggleTradeBlock ? (
    <Panel style={{ gap: 8 }}>
      <View className="flex-row justify-between items-center">
        <MonoLabel size={9}>Negociáveis</MonoLabel>
        <Pressable accessibilityRole="button" onPress={() => setBlockSheet(true)} style={{ minHeight: LAYOUT.touch, marginVertical: -14, paddingLeft: 16, justifyContent: 'center' }}>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 12.5, color: COLORS.textSoft }}>Editar lista ›</Text>
        </Pressable>
      </View>
      {blockIds.length ? (
        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
          {blockIds.map((id) => (
            <Chip key={id} tone="warn" onPress={() => onToggleTradeBlock(id)}>{`${players[id]?.name ?? id} ×`}</Chip>
          ))}
        </View>
      ) : null}
      <BodyText size={12.5} color={COLORS.dim}>
        {blockIds.length
          ? 'A liga sabe que você ouve propostas por eles: as ligações chegam com o dobro da frequência e pedem um deles.'
          : 'Marque quem você topa trocar: as ligações da liga chegam com o dobro da frequência e pedem um deles.'}
      </BodyText>
    </Panel>
  ) : null;
  const blockEditor = userTeam && onToggleTradeBlock ? (
    <Sheet visible={blockSheet} onClose={() => setBlockSheet(false)} title="Quem você topa trocar"
      footer={<CtaButton label="Pronto" sub={`${blockIds.length} na lista`} onPress={() => setBlockSheet(false)} />}>
      <View style={{ gap: 8 }}>
        {userTeam.roster.map((id) => players[id]).filter((p): p is Player => !!p).sort((a, b) => b.ovr - a.ovr).map((p) => {
          const on = blockIds.includes(p.id);
          return (
            <Pressable accessibilityRole="button" aria-selected={on} key={p.id} onPress={() => onToggleTradeBlock(p.id)}
              className="flex-row items-center active:opacity-75"
              style={{ gap: 10, padding: 10, borderRadius: RADIUS.control, backgroundColor: on ? withAlpha(COLORS.warn, 0.18) : COLORS.panel, borderWidth: 1, borderColor: on ? COLORS.warn : COLORS.line }}>
              <PlayerPhoto player={p} style={{ width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: COLORS.line }} contentFit="cover" />
              <View style={{ flex: 1 }}>
                <Name size={15}>{p.name}</Name>
                <MonoLabel size={9.5} color={INK.meta} style={{ letterSpacing: 0, marginTop: 2 }}>{formatPositions(p)} · {money(p.salary)}</MonoLabel>
              </View>
              <Stat size={15} color={attributeColor(p.ovr)}>{p.ovr}</Stat>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  ) : null;

  const pickPartner = (id: string) => { setPartnerTeamId(id); setPartnerAssets([]); setPartnerPickIds([]); setPickerOpen(false); };
  const offersInbox = (
    <OffersInbox
      offers={offers}
      teams={teams}
      players={players}
      currentDraft={currentDraft}
      gamesPlayed={gamesPlayed}
      onAccept={onAcceptOffer}
      onReject={onRejectOffer}
      onSelectPlayer={(p) => { setOffersSheet(false); setInspecting(p); }}
      wide={desktop}
    />
  );

  // PC: no sheets. Both rosters stay open as side columns (yours left, the
  // partner's right) and the deal sits in the middle.
  if (desktop) {
    return (
      <DPage
        scroll={false}
        padding={0}
        footer={
          <DDock note={hasPackage ? undefined : 'Clique nos jogadores e escolhas dos dois lados para montar o pacote.'}>
            <DCta
              label="Propor troca"
              sub={hasPackage ? `${outgoingCount} saem · ${incomingCount} entram` : undefined}
              onPress={executeTrade}
              disabled={!canPropose}
            />
          </DDock>
        }
      >
        <View style={{ paddingTop: PAGE_Y, paddingHorizontal: PAGE_X, paddingBottom: 16 }}>
          <DTitle
            title="Trocas"
            right={offers.length > 0 ? <Tag color={COLORS.east}>{offers.length} {offers.length === 1 ? 'oferta' : 'ofertas'}</Tag> : undefined}
          />
          <BodyText size={15} style={{ marginTop: 6 }}>
            {deadlineLabel}
          </BodyText>
        </View>
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 16, paddingHorizontal: PAGE_X, paddingBottom: 20 }}>
          {userTeam ? (
            <RosterColumn
              title="Seu elenco"
              team={userTeam}
              players={players}
              teams={teams}
              selectedPlayers={userAssets}
              selectedPicks={userPickIds}
              onTogglePlayer={(id) => toggleAsset(id, 'user')}
              onTogglePick={(id) => togglePick(id, 'user')}
              onInspect={setInspecting}
              accent={accent.primary}
            />
          ) : null}

          <ScrollView style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ gap: 14 }}>
            <View className="flex-row" style={{ gap: 8 }}>
              <PackagePanel
                title="Você envia"
                team={userTeam}
                playerIds={userAssets}
                pickIds={userPickIds}
                players={players}
                teams={teams}
                protections={protections}
                onRemovePlayer={(id) => toggleAsset(id, 'user')}
                onRemovePick={(id) => togglePick(id, 'user')}
                emptyHint="Clique no seu elenco, à esquerda."
              />
              <PackagePanel
                title="Você recebe"
                team={partnerTeam}
                playerIds={partnerAssets}
                pickIds={partnerPickIds}
                players={players}
                teams={teams}
                protections={{}}
                onRemovePlayer={(id) => toggleAsset(id, 'partner')}
                onRemovePick={(id) => togglePick(id, 'partner')}
                emptyHint={partnerTeam ? 'Clique no elenco deles, à direita.' : 'Escolha um parceiro à direita.'}
              />
            </View>
            {balancePanel}
            {suggestPanel}
            {protectionPanel}
            {reactionPanel}
            {offersInbox}
            {blockPanel}
          </ScrollView>

          {partnerTeam ? (
            <RosterColumn
              title={getTeamNickname(partnerTeam)}
              team={partnerTeam}
              players={players}
              teams={teams}
              selectedPlayers={partnerAssets}
              selectedPicks={partnerPickIds}
              onTogglePlayer={(id) => toggleAsset(id, 'partner')}
              onTogglePick={(id) => togglePick(id, 'partner')}
              onInspect={setInspecting}
              onSwitch={() => { setPartnerTeamId(null); setPartnerAssets([]); setPartnerPickIds([]); }}
              accent={accent.primary}
            />
          ) : (
            <View style={{ width: 300, backgroundColor: COLORS.surface, borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
                <DLabel style={{ letterSpacing: 1.5 }}>Escolha o parceiro</DLabel>
              </View>
              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 2 }}>
                {teams.filter((t) => t.id !== userTeamId).sort((a, b) => a.name.localeCompare(b.name)).map((t) => (
                  <Hover key={t.id} onPress={() => pickPartner(t.id)} accessibilityLabel={t.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 10 }}>
                    <TeamBadge teamId={t.id} width={30} height={20} />
                    <TeamLogo teamId={t.id} size={20} />
                    <Name size={15} style={{ flex: 1 }}>{getTeamNickname(t)}</Name>
                  </Hover>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
        {inspecting ? <PlayerDetailModal player={inspecting} onClose={() => setInspecting(null)} /> : null}
        {blockEditor}
      </DPage>
    );
  }

  // Landscape phone: three columns matching 3-trocas.html (send / receive /
  // 196dp value balance) with right-side drawers for pickers, offers, and block.
  if (landscape) {
    const narrow = windowWidth < 760;
    const userOutSalary = userAssets.reduce((sum, id) => sum + (players[id]?.salary ?? 0), 0);
    const partnerInSalary = partnerAssets.reduce((sum, id) => sum + (players[id]?.salary ?? 0), 0);
    const salaryDelta = partnerInSalary - userOutSalary;
    const afterRoster = userTeam ? userTeam.roster.length - userAssets.length + partnerAssets.length : 0;
    const balanceWidth = windowWidth < 700 ? 176 : 196;
    const userSelectedPicks = userTeam ? picksOf(userTeam).filter((pk) => userPickIds.includes(pk.id)) : [];
    const partnerSelectedPicks = partnerTeam ? picksOf(partnerTeam).filter((pk) => partnerPickIds.includes(pk.id)) : [];
    const activeZone = !hasPackage || blocked || !partnerEval
      ? null
      : !partnerEval.accepted
        ? 'Recusa'
        : markerPos > 0.72
          ? 'Generoso'
          : 'Justo';

    const renderLandscapePlayerRow = (pl: Player, onRemove: () => void) => (
      <View
        key={pl.id}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          minHeight: 52,
          borderTopWidth: 1,
          borderTopColor: COLORS.lineStrong,
          flexShrink: 0,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Ver ficha de ${pl.name}`}
          onPress={() => setInspecting(pl)}
          className="active:opacity-75"
          style={{ flex: 1, minWidth: 0, minHeight: LAYOUT.touch, paddingVertical: narrow ? 5 : 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <Text
            style={{
              width: 26,
              fontFamily: FONT.cond800,
              fontSize: 20,
              lineHeight: 22,
              color: ovrColor(pl.ovr),
              fontVariant: ['tabular-nums'],
            }}
          >
            {pl.ovr}
          </Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={narrow ? 2 : 1} style={{ fontFamily: FONT.cond700, fontSize: narrow ? 15 : 16, lineHeight: narrow ? 18 : 19, color: COLORS.text }}>
              {pl.name}
            </Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: outNote(teams, pl.id) ? COLORS.warn : COLORS.muted }}>
              {outNote(teams, pl.id) ?? (narrow ? (getPlayerPositions(pl)[0] ?? pl.pos) : formatPositions(pl))} · {money(pl.salary)}
            </Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Tirar ${pl.name}`}
          onPress={onRemove}
          className="active:opacity-60"
          style={{
            width: LAYOUT.touch,
            height: LAYOUT.touch,
            marginRight: -12,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: 20, lineHeight: 22, color: COLORS.textSoft }}>×</Text>
        </Pressable>
      </View>
    );

    const renderLandscapePickRow = (
      pick: { id: string; originalTeamId: string; draft: number },
      prot: number | undefined,
      onRemove: () => void,
    ) => {
      const slot = projectedPickSlot(pick.originalTeamId, teams);
      return (
        <View
          key={pick.id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 52,
            borderTopWidth: 1,
            borderTopColor: COLORS.lineStrong,
            flexShrink: 0,
          }}
        >
          <Text style={{ width: 26, fontFamily: FONT.cond800, fontSize: 16, color: COLORS.warn }}>1ª</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 16, lineHeight: 19, color: COLORS.text }}>
              1ª rodada {tricodeOf(pick.originalTeamId)}
            </Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: prot ? COLORS.warn : COLORS.muted }}>
              {prot ? `Proteção top ${prot}` : `Draft ${pick.draft} · ~#${slot + 1}`}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Tirar escolha de 1ª rodada ${tricodeOf(pick.originalTeamId)}`}
            onPress={onRemove}
            className="active:opacity-60"
            style={{
              width: LAYOUT.touch,
              height: LAYOUT.touch,
              marginRight: -12,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 20, lineHeight: 22, color: COLORS.textSoft }}>×</Text>
          </Pressable>
        </View>
      );
    };

    return (
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: COLORS.bg }}>
        <LandscapeColumns>
          {/* ------------------------------------ col 1: Você envia */}
          <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.surface, borderRadius: 14, paddingHorizontal: narrow ? 10 : 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: narrow ? 4 : 9, height: 52, flexShrink: 0 }}>
              {!narrow && userTeam ? <TeamBadge teamId={userTeam.id} width={38} height={24} style={{ borderRadius: 5 }} /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: narrow ? 0.5 : 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                  Você envia
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  {narrow && userTeam ? (
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accent.primary, flexShrink: 0 }} />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit={narrow}
                    minimumFontScale={0.8}
                    style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond800, fontSize: narrow ? 15 : 17, lineHeight: narrow ? 18 : 20, color: COLORS.text }}
                  >
                    {userTeam ? getTeamNickname(userTeam) : ''}
                  </Text>
                </View>
              </View>
            </View>

            <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
              {userAssets.map((id) => {
                const pl = players[id];
                return pl ? renderLandscapePlayerRow(pl, () => toggleAsset(id, 'user')) : null;
              })}
              {userSelectedPicks.map((pk) => renderLandscapePickRow(pk, protections[pk.id], () => togglePick(pk.id, 'user')))}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Adicionar jogador ou escolha para enviar"
                onPress={() => setAssetSheet('user')}
                className="active:opacity-75"
                style={{
                  height: LAYOUT.touch,
                  marginTop: 8,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: COLORS.ghostBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 8,
                }}
              >
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                  {narrow ? '+ Adicionar' : '+ Jogador ou escolha'}
                </Text>
              </Pressable>

              {/* Pick protection toggles when outgoing picks are selected */}
              {userSelectedPicks.length > 0 ? (
                <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: COLORS.lineStrong, gap: 4 }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                    Proteção dos picks
                  </Text>
                  {userSelectedPicks.map((pick) => (
                    <Pressable
                      key={pick.id}
                      accessibilityRole="button"
                      onPress={() => toggleProtection(pick.id)}
                      className="active:opacity-75"
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: LAYOUT.touch, gap: 8 }}
                    >
                      <Text numberOfLines={1} style={{ flex: 1, fontFamily: FONT.cond600, fontSize: 14, color: COLORS.text }}>
                        1ª {tricodeOf(pick.originalTeamId)} · draft {pick.draft}
                      </Text>
                      <Chip tone={protections[pick.id] ? 'warn' : 'neutral'}>
                        {protections[pick.id] ? `Top ${protections[pick.id]}` : 'Proteger'}
                      </Chip>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {/* Trade block (negociáveis) below inside the scrollable send column */}
              {userTeam && onToggleTradeBlock ? (
                <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: COLORS.lineStrong, gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Editar lista de negociáveis"
                    onPress={() => setBlockSheet(true)}
                    className="active:opacity-75"
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: LAYOUT.touch }}
                  >
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                      Negociáveis{blockIds.length > 0 ? ` · ${blockIds.length}` : ''}
                    </Text>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft }}>Editar ›</Text>
                  </Pressable>
                  {blockIds.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {blockIds.map((id) => (
                        <Chip
                          key={id}
                          tone="warn"
                          onPress={() => onToggleTradeBlock(id)}
                          style={{ minHeight: LAYOUT.touch, justifyContent: 'center' }}
                        >
                          {`${players[id]?.name ?? id} ×`}
                        </Chip>
                      ))}
                    </View>
                  ) : (
                    <Text style={{ fontFamily: FONT.body500, fontSize: 12, lineHeight: 17, color: COLORS.muted }}>
                      Marque quem você topa trocar para receber mais propostas.
                    </Text>
                  )}
                </View>
              ) : null}
            </ScrollView>

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 36, flexShrink: 0, borderTopWidth: 1, borderTopColor: COLORS.lineStrong }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                Salários
              </Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                {money(userOutSalary)}
              </Text>
            </View>
          </View>

          {/* ------------------------------------ col 2: Você recebe */}
          <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.surface, borderRadius: 14, paddingHorizontal: narrow ? 10 : 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: narrow ? 4 : 9, height: 52, flexShrink: 0 }}>
              {narrow ? null : partnerTeam ? (
                <TeamBadge teamId={partnerTeam.id} width={38} height={24} style={{ borderRadius: 5 }} />
              ) : (
                <View style={{ width: 38, height: 24, borderRadius: 5, backgroundColor: COLORS.surface2, flexShrink: 0 }} />
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: narrow ? 0.5 : 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                  Você recebe
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  {narrow && partnerTeam ? (
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: getTeamAccent(partnerTeam.id).primary, flexShrink: 0 }} />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit={narrow}
                    minimumFontScale={0.8}
                    style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond800, fontSize: narrow ? 15 : 17, lineHeight: narrow ? 18 : 20, color: partnerTeam ? COLORS.text : COLORS.muted }}
                  >
                    {partnerTeam ? getTeamNickname(partnerTeam) : 'Escolher time'}
                  </Text>
                </View>
              </View>
              {partnerTeam ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Trocar de parceiro: ${partnerTeam.name}`}
                  onPress={() => setPickerOpen(true)}
                  className="active:opacity-75"
                  style={narrow
                    ? { width: LAYOUT.touch, height: LAYOUT.touch, marginRight: -10, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }
                    : { height: LAYOUT.touch, paddingHorizontal: 10, marginRight: -10, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                >
                  {narrow ? (
                    <Icon name="trade" size={18} color={COLORS.text} />
                  ) : (
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 13, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                      Trocar
                    </Text>
                  )}
                </Pressable>
              ) : null}
            </View>

            <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
              {partnerTeam ? (
                <>
                  {partnerAssets.map((id) => {
                    const pl = players[id];
                    return pl ? renderLandscapePlayerRow(pl, () => toggleAsset(id, 'partner')) : null;
                  })}
                  {partnerSelectedPicks.map((pk) => renderLandscapePickRow(pk, undefined, () => togglePick(pk.id, 'partner')))}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Adicionar jogador ou escolha do ${getTeamNickname(partnerTeam)}`}
                    onPress={() => setAssetSheet('partner')}
                    className="active:opacity-75"
                    style={{
                      height: LAYOUT.touch,
                      marginTop: 8,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderStyle: 'dashed',
                      borderColor: COLORS.ghostBorder,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 8,
                    }}
                  >
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                      {narrow ? '+ Adicionar' : '+ Jogador ou escolha'}
                    </Text>
                  </Pressable>

                  {wantsSomething ? (
                    <View style={{ marginTop: 8, gap: 6 }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="O que eles aceitariam?"
                        onPress={suggest}
                        className="active:opacity-75"
                        style={{
                          minHeight: LAYOUT.touch,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: COLORS.ghostBorder,
                          paddingHorizontal: 10,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 13.5, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                          {narrow ? 'O que aceitam?' : 'O que eles aceitariam?'}
                        </Text>
                      </Pressable>
                      {suggestNote ? (
                        <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, lineHeight: 17, color: COLORS.textSoft }}>
                          {suggestNote}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : (
                <View style={{ borderTopWidth: 1, borderTopColor: COLORS.lineStrong, paddingTop: 14, gap: 10 }}>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.muted }}>
                    Escolha um parceiro de troca para ver o elenco e montar sua proposta.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Escolher parceiro de troca"
                    onPress={() => setPickerOpen(true)}
                    className="active:opacity-75"
                    style={{
                      height: LAYOUT.touch,
                      borderRadius: 12,
                      backgroundColor: COLORS.surface2,
                      borderWidth: 1,
                      borderColor: COLORS.ghostBorder,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 12,
                    }}
                  >
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 0.8, color: COLORS.text, textTransform: 'uppercase' }}>
                      Escolher parceiro
                    </Text>
                  </Pressable>
                </View>
              )}

              {/* Incoming CPU trade offers open in a spacious right-side drawer */}
              {offers.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Ver ${offers.length} ${offers.length === 1 ? 'oferta recebida' : 'ofertas recebidas'}`}
                  onPress={() => setOffersSheet(true)}
                  className="active:opacity-75"
                  style={{
                    marginTop: 10,
                    minHeight: LAYOUT.touch,
                    borderRadius: 10,
                    backgroundColor: COLORS.surface2,
                    borderLeftWidth: 3,
                    borderLeftColor: COLORS.east,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text }}>
                      {offers.length} {offers.length === 1 ? 'oferta recebida' : 'ofertas recebidas'}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                      Toque para analisar ou aceitar
                    </Text>
                  </View>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.east }}>›</Text>
                </Pressable>
              ) : null}
            </ScrollView>

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 36, flexShrink: 0, borderTopWidth: 1, borderTopColor: COLORS.lineStrong }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                Salários
              </Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                {money(partnerInSalary)}
              </Text>
            </View>
          </View>

          {/* ------------------------------------ col 3: Balança de valor (196dp) */}
          <View
            style={{
              width: balanceWidth,
              flexShrink: 0,
              minHeight: 0,
              backgroundColor: COLORS.surface,
              borderRadius: 14,
              padding: 12,
              gap: 10,
            }}
          >
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ flexGrow: 1, justifyContent: 'space-between', gap: 10 }}
              showsVerticalScrollIndicator={false}
            >
              <View style={{ gap: 2 }}>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                  {blocked ? 'A regra trava' : 'Balança de valor'}
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: verdict ? 26 : 20,
                    lineHeight: verdict ? 29 : 24,
                    color: verdict?.color ?? COLORS.muted,
                    textTransform: 'uppercase',
                  }}
                >
                  {verdict ? verdict.label : 'Monte o pacote'}
                </Text>
              </View>

              {blocked && legality?.reason ? (
                <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.text }}>
                  {legality.reason}
                </Text>
              ) : (
                <View style={{ gap: 9 }}>
                  <View style={{ position: 'relative', flexDirection: 'row', gap: 2, height: 10, opacity: hasPackage ? 1 : 0.45 }}>
                    <View style={{ flex: 1, backgroundColor: withAlpha(COLORS.bad, 0.5), borderTopLeftRadius: 4, borderBottomLeftRadius: 4 }} />
                    <View style={{ flex: 1, backgroundColor: withAlpha(COLORS.good, 0.55) }} />
                    <View style={{ flex: 1, backgroundColor: withAlpha(COLORS.warn, 0.55), borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
                    {hasPackage ? (
                      <View
                        style={{
                          position: 'absolute',
                          left: `${markerPos * 100}%`,
                          top: -5,
                          width: 4,
                          height: 20,
                          marginLeft: -2,
                          borderRadius: 2,
                          backgroundColor: COLORS.text,
                        }}
                      />
                    ) : null}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    {(['Recusa', 'Justo', 'Generoso'] as const).map((label) => (
                      <Text
                        key={label}
                        style={{
                          fontFamily: FONT.cond700,
                          fontSize: 12,
                          letterSpacing: 0.7,
                          color: activeZone === label ? COLORS.text : COLORS.muted,
                          textTransform: 'uppercase',
                        }}
                      >
                        {label}
                      </Text>
                    ))}
                  </View>
                </View>
              )}

              {tradeStatus !== 'idle' ? (
                <View
                  style={{
                    borderLeftWidth: 3,
                    borderLeftColor: tradeStatus === 'accepted' ? COLORS.good : COLORS.bad,
                    paddingLeft: 8,
                    gap: 2,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: 12,
                      letterSpacing: 0.9,
                      color: tradeStatus === 'accepted' ? COLORS.good : COLORS.bad,
                      textTransform: 'uppercase',
                    }}
                  >
                    GM · {tradeStatus === 'accepted' ? 'Aceito' : 'Recusado'}
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, lineHeight: 17, color: COLORS.textSoft }}>
                    “{gmReaction}”
                  </Text>
                </View>
              ) : null}

              <View style={{ gap: 6 }}>
                {hasPackage && userValueEval ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted, flexShrink: 1 }}>
                      Valor para você
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: 16,
                        color: valuePct > 5 ? COLORS.good : valuePct < -5 ? COLORS.warn : COLORS.textSoft,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {`${valuePct > 0 ? '+' : valuePct < 0 ? '−' : ''}${Math.abs(valuePct)}%`}
                    </Text>
                  </View>
                ) : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted, flexShrink: 1 }}>
                    {salaryDelta <= 0 ? 'Sai da folha' : 'Entra na folha'}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontFamily: FONT.cond800,
                      fontSize: 16,
                      color: salaryDelta < 0 ? COLORS.good : salaryDelta > 0 ? COLORS.warn : COLORS.text,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {salaryDelta === 0 ? '$0.0M' : `${salaryDelta < 0 ? '−' : '+'}${money(Math.abs(salaryDelta))}`}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted, flexShrink: 1 }}>
                    {narrow ? 'Elenco' : 'Elenco depois'}
                  </Text>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                    {narrow ? `${afterRoster} jog.` : `${afterRoster} ${afterRoster === 1 ? 'jogador' : 'jogadores'}`}
                  </Text>
                </View>
              </View>
            </ScrollView>

            {/* Pinned primary CTA: always visible regardless of rules/GM text */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Propor troca"
              aria-disabled={!canPropose}
              onPress={canPropose ? executeTrade : undefined}
              disabled={!canPropose}
              className="active:opacity-75"
              style={{
                width: '100%',
                height: 48,
                borderRadius: 12,
                paddingHorizontal: 12,
                backgroundColor: canPropose ? COLORS.ctaFill : COLORS.surface2,
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: 16,
                  letterSpacing: 0.8,
                  color: canPropose ? COLORS.ctaInk : COLORS.dim,
                  textTransform: 'uppercase',
                }}
              >
                Propor troca
              </Text>
            </Pressable>
          </View>
        </LandscapeColumns>

        {/* Partner picker right-side drawer */}
        <Sheet visible={pickerOpen} onClose={() => setPickerOpen(false)} title="Escolha o parceiro">
          {teams.filter((t) => t.id !== userTeamId).sort((a, b) => a.name.localeCompare(b.name)).map((t) => (
            <Pressable
              accessibilityRole="button"
              key={t.id}
              onPress={() => pickPartner(t.id)}
              className="flex-row items-center active:opacity-70"
              style={{ gap: 10, minHeight: LAYOUT.touch, paddingHorizontal: 6, borderRadius: 10 }}
            >
              <TeamBadge teamId={t.id} width={34} height={22} />
              <TeamLogo teamId={t.id} size={22} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Name size={16}>{t.name}</Name>
                <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
                  {t.wins ?? 0}–{t.losses ?? 0} · OVR {teamRating(t, players)}
                </Text>
              </View>
            </Pressable>
          ))}
        </Sheet>

        {/* Asset picker right-side drawer */}
        <AssetSheet
          side={assetSheet}
          onClose={() => setAssetSheet(null)}
          team={assetSheet === 'user' ? userTeam : partnerTeam}
          players={players}
          teams={teams}
          selectedPlayers={assetSheet === 'user' ? userAssets : partnerAssets}
          selectedPicks={assetSheet === 'user' ? userPickIds : partnerPickIds}
          onTogglePlayer={(id) => assetSheet && toggleAsset(id, assetSheet)}
          onTogglePick={(id) => assetSheet && togglePick(id, assetSheet)}
          accent={accent.primary}
        />

        {/* Incoming offers right-side drawer */}
        <Sheet visible={offersSheet} onClose={() => setOffersSheet(false)} title={`Ofertas recebidas · ${offers.length}`}>
          {offers.length > 0 ? offersInbox : (
            <BodyText color={COLORS.muted}>Nenhuma oferta pendente.</BodyText>
          )}
        </Sheet>

        {inspecting ? <PlayerDetailModal player={inspecting} onClose={() => setInspecting(null)} /> : null}
        {blockEditor}
      </View>
    );
  }

  return (
    <Screen
      heroHeight={110}
      footer={
        <Dock>
          <CtaButton
            label="Propor troca"
            sub={hasPackage ? `${outgoingCount} saem · ${incomingCount} entram` : undefined}
            onPress={executeTrade}
            disabled={!canPropose}
          />
        </Dock>
      }
    >
      {/* The tab already says "Trocas": the top line carries the deadline and
          your payroll instead of repeating the title. */}
      <View className="flex-row items-center justify-between" style={{ paddingHorizontal: LAYOUT.gutter, paddingTop: SPACE.sm, gap: SPACE.sm }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>{deadlineLabel}</Text>
          {userTeam ? <Text style={[TYPE.bodySm, { color: COLORS.textSoft }]}>Sua folha {money(getTeamSalary(userTeam, players))}</Text> : null}
        </View>
        {offers.length > 0 ? <Tag color={COLORS.east}>{offers.length} {offers.length === 1 ? 'oferta' : 'ofertas'}</Tag> : null}
      </View>

      <Body top={SPACE.sm}>
        <View style={{ gap: SPACE.sm }}>
          <PackagePanel
            title="Você envia"
            team={userTeam}
            playerIds={userAssets}
            pickIds={userPickIds}
            players={players}
            teams={teams}
            protections={protections}
            onRemovePlayer={(id) => toggleAsset(id, 'user')}
            onRemovePick={(id) => togglePick(id, 'user')}
            onAdd={() => setAssetSheet('user')}
            emptyHint="Jogadores ou picks para enviar."
            subtitle={userTeam ? getTeamNickname(userTeam) : undefined}
          />
          <PackagePanel
            title="Você recebe"
            team={partnerTeam}
            playerIds={partnerAssets}
            pickIds={partnerPickIds}
            players={players}
            teams={teams}
            protections={{}}
            onRemovePlayer={(id) => toggleAsset(id, 'partner')}
            onRemovePick={(id) => togglePick(id, 'partner')}
            onAdd={partnerTeam ? () => setAssetSheet('partner') : undefined}
            onSwitchTeam={() => setPickerOpen(true)}
            emptyHint={partnerTeam ? 'O que pedir em troca.' : 'Escolha um parceiro de troca.'}
            subtitle={partnerTeam ? `${getTeamNickname(partnerTeam)} · ${partnerTeam.wins ?? 0}–${partnerTeam.losses ?? 0} · OVR ${teamRating(partnerTeam, players)}` : undefined}
          />
        </View>

        {balancePanel}
        {suggestPanel}
        {protectionPanel}
        {reactionPanel}

        {/* Inbox */}
        {offersInbox}
        {blockPanel}
      </Body>

      {/* Partner picker */}
      <Sheet visible={pickerOpen} onClose={() => setPickerOpen(false)} title="Escolha o parceiro">
        {teams.filter((t) => t.id !== userTeamId).sort((a, b) => a.name.localeCompare(b.name)).map((t) => (
          <Pressable accessibilityRole="button"
            key={t.id}
            onPress={() => pickPartner(t.id)}
            className="flex-row items-center gap-3 p-3 rounded-xl active:opacity-70"
          >
            <TeamBadge teamId={t.id} width={34} height={22} />
            <TeamLogo teamId={t.id} size={24} />
            <Name size={16}>{t.name}</Name>
          </Pressable>
        ))}
      </Sheet>

      {/* Asset picker for whichever side was tapped */}
      <AssetSheet
        side={assetSheet}
        onClose={() => setAssetSheet(null)}
        team={assetSheet === 'user' ? userTeam : partnerTeam}
        players={players}
        teams={teams}
        selectedPlayers={assetSheet === 'user' ? userAssets : partnerAssets}
        selectedPicks={assetSheet === 'user' ? userPickIds : partnerPickIds}
        onTogglePlayer={(id) => assetSheet && toggleAsset(id, assetSheet)}
        onTogglePick={(id) => assetSheet && togglePick(id, assetSheet)}
        accent={accent.primary}
      />

      {inspecting ? <PlayerDetailModal player={inspecting} onClose={() => setInspecting(null)} /> : null}
      {blockEditor}
    </Screen>
  );
};

/* -------------------------------------------------------------------------- */

const Sheet: React.FC<{ visible: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode }> = ({
  visible, onClose, title, children, footer,
}) => {
  const landscape = useLandscape();
  if (landscape) {
    return (
      <BottomSheet visible={visible} onClose={onClose} title={title} footer={footer}>
        {children}
      </BottomSheet>
    );
  }
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* Backdrop as a SIBLING of the sheet: nested Pressables took the drag on
          Android and the list inside could not scroll (same fix as the player
          sheet). */}
      <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(5,5,6,0.72)' }}>
        <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
        <View style={{ maxHeight: '78%', backgroundColor: COLORS.navBg, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 14 }}>
          <View className="self-center mb-3" style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: COLORS.lineStrong }} />
          <SectionLabel>{title}</SectionLabel>
          <ScrollView style={{ flexGrow: 0, flexShrink: 1, marginTop: 10 }}>{children}</ScrollView>
          {footer ? <View style={{ paddingTop: 10 }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
};

const AssetSheet: React.FC<{
  side: 'user' | 'partner' | null;
  onClose: () => void;
  team: Team | null;
  players: { [key: string]: Player };
  teams: Team[];
  selectedPlayers: string[];
  selectedPicks: string[];
  onTogglePlayer: (id: string) => void;
  onTogglePick: (id: string) => void;
  accent: string;
}> = ({ side, onClose, team, players, teams, selectedPlayers, selectedPicks, onTogglePlayer, onTogglePick, accent }) => {
  const [pos, setPos] = useState('TODOS');
  if (!side || !team) return <Sheet visible={false} onClose={onClose} title="">{null}</Sheet>;

  const roster = team.roster
    .map((id) => players[id])
    .filter((p): p is Player => !!p && (pos === 'TODOS' || getPlayerPositions(p).includes(pos)))
    .sort((a, b) => b.ovr - a.ovr);
  const picks = [...picksOf(team)].sort((a, b) => a.draft - b.draft);

  return (
    <Sheet
      visible
      onClose={onClose}
      title={side === 'user' ? 'O que você envia' : `O que pedir ao ${getTeamNickname(team)}`}
      // A multi-select sheet needs a way out that isn't "tap the dimmed bit".
      footer={<CtaButton label="Pronto" sub={`${selectedPlayers.length + selectedPicks.length} selecionado${selectedPlayers.length + selectedPicks.length === 1 ? '' : 's'}`} onPress={onClose} />}
    >
      <FilterRow items={POSITION_FILTERS} value={pos} onChange={setPos} style={{ marginBottom: 12 }} />

      <View style={{ gap: 8 }}>
        {roster.map((p) => {
          const on = selectedPlayers.includes(p.id);
          return (
            <Pressable accessibilityRole="button"
              key={p.id}
              onPress={() => onTogglePlayer(p.id)}
              className="flex-row items-center active:opacity-75"
              style={{
                gap: 10, padding: 10, borderRadius: RADIUS.control,
                backgroundColor: on ? withAlpha(accent, 0.2) : COLORS.panel,
                borderWidth: 1, borderColor: on ? accent : COLORS.line,
              }}
            >
              <PlayerPhoto
                player={p}
                style={{ width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: COLORS.line }}
                contentFit="cover"
              />
              <View style={{ flex: 1 }}>
                <Name size={15}>{p.name}</Name>
                <MonoLabel size={9.5} color={INK.meta} style={{ letterSpacing: 0, marginTop: 2 }}>
                  {formatPositions(p)} · {money(p.salary)}
                </MonoLabel>
              </View>
              <Stat size={15} color={attributeColor(p.ovr)}>{p.ovr}</Stat>
            </Pressable>
          );
        })}
        {roster.length === 0 ? (
          <Text style={{ fontSize: 11, color: INK.faint, fontStyle: 'italic' }}>Nenhum jogador nessa posição.</Text>
        ) : null}

        {picks.length > 0 ? (
          <>
            <MonoLabel style={{ marginTop: 10 }}>Escolhas de 1ª rodada</MonoLabel>
            {picks.map((pick) => {
              const on = selectedPicks.includes(pick.id);
              const slot = projectedPickSlot(pick.originalTeamId, teams);
              return (
                <Pressable accessibilityRole="button"
                  key={pick.id}
                  onPress={() => onTogglePick(pick.id)}
                  className="flex-row items-center active:opacity-75"
                  style={{
                    gap: 10, padding: 10, borderRadius: RADIUS.control,
                    backgroundColor: on ? withAlpha(accent, 0.2) : COLORS.panel,
                    borderWidth: 1, borderColor: on ? accent : COLORS.line,
                  }}
                >
                  <View
                    style={{
                      width: 32, height: 32, borderRadius: RADIUS.control, backgroundColor: COLORS.line,
                      alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    <MonoLabel size={9} color={COLORS.warn} style={{ letterSpacing: 0 }}>1ª</MonoLabel>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Name size={15}>1ª rodada {tricodeOf(pick.originalTeamId)}</Name>
                    <MonoLabel size={9.5} color={INK.meta} style={{ letterSpacing: 0, marginTop: 2 }}>
                      Draft {pick.draft} · projetada ~#{slot + 1}
                    </MonoLabel>
                  </View>
                </Pressable>
              );
            })}
          </>
        ) : null}
      </View>
    </Sheet>
  );
};

/** PC: one team's roster as an always-open side column (300px). */
const RosterColumn: React.FC<{
  title: string;
  team: Team;
  players: { [key: string]: Player };
  teams: Team[];
  selectedPlayers: string[];
  selectedPicks: string[];
  onTogglePlayer: (id: string) => void;
  onTogglePick: (id: string) => void;
  onInspect: (p: Player) => void;
  onSwitch?: () => void;
  accent: string;
}> = ({ title, team, players, teams, selectedPlayers, selectedPicks, onTogglePlayer, onTogglePick, onInspect, onSwitch, accent }) => {
  const [pos, setPos] = useState('TODOS');
  const roster = team.roster
    .map((id) => players[id])
    .filter((p): p is Player => !!p && (pos === 'TODOS' || getPlayerPositions(p).includes(pos)))
    .sort((a, b) => b.ovr - a.ovr);
  const picks = [...picksOf(team)].sort((a, b) => a.draft - b.draft);
  const rowStyle = (on: boolean) => ({
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: RADIUS.control,
    backgroundColor: on ? withAlpha(accent, 0.2) : COLORS.surface2, borderWidth: 1, borderColor: on ? accent : 'transparent',
  });
  return (
    <View style={{ width: 300, backgroundColor: COLORS.surface, borderRadius: 16, overflow: 'hidden' }}>
      <View className="flex-row items-center" style={{ paddingVertical: 12, paddingHorizontal: 14, gap: 8, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
        <TeamBadge teamId={team.id} width={30} height={20} />
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.muted, textTransform: 'uppercase' }}>{title}</Text>
        {onSwitch ? (
          <Pressable accessibilityRole="button" onPress={onSwitch} hitSlop={6}>
            <Text style={{ fontFamily: FONT.cond600, fontSize: 12, color: COLORS.dim }}>trocar parceiro ›</Text>
          </Pressable>
        ) : null}
      </View>
      <View className="flex-row flex-wrap" style={{ gap: 6, paddingVertical: 10, paddingHorizontal: 12 }}>
        {POSITION_FILTERS.map((f) => {
          const on = f.id === pos;
          return (
            <Pressable key={f.id} accessibilityRole="tab" aria-selected={on} onPress={() => setPos(f.id)}
              style={{ minHeight: 30, paddingHorizontal: 11, justifyContent: 'center', borderRadius: RADIUS.chip, backgroundColor: on ? COLORS.ctaFill : COLORS.surface2 }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12.5, letterSpacing: 0.9, color: on ? COLORS.ctaInk : COLORS.muted, textTransform: 'uppercase' }}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 10, gap: 6 }}>
        {roster.map((p) => {
          const on = selectedPlayers.includes(p.id);
          return (
            <Pressable key={p.id} accessibilityRole="button" aria-selected={on} accessibilityLabel={p.name} onPress={() => onTogglePlayer(p.id)} onLongPress={() => onInspect(p)} style={rowStyle(on)}>
              <PlayerPhoto player={p} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: COLORS.line }} contentFit="cover" contentPosition="top" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontFamily: FONT.cond600, fontSize: 14.5, color: COLORS.text }}>{p.name}</Text>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 11, color: COLORS.dim }}>{formatPositions(p)} · {money(p.salary)}</Text>
              </View>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 17, color: attributeColor(p.ovr) }}>{p.ovr}</Text>
            </Pressable>
          );
        })}
        {roster.length === 0 ? <BodyText size={12} color={COLORS.dim}>Nenhum jogador nessa posição.</BodyText> : null}
        {picks.length > 0 ? (
          <>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.muted, marginTop: 8 }}>ESCOLHAS DE 1ª RODADA</Text>
            {picks.map((pick) => {
              const on = selectedPicks.includes(pick.id);
              const slot = projectedPickSlot(pick.originalTeamId, teams);
              return (
                <Pressable key={pick.id} accessibilityRole="button" aria-selected={on} onPress={() => onTogglePick(pick.id)} style={rowStyle(on)}>
                  <View style={{ width: 32, height: 32, borderRadius: RADIUS.control, backgroundColor: COLORS.line, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 11, color: COLORS.warn }}>1ª</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: FONT.cond600, fontSize: 14.5, color: COLORS.text }}>1ª rodada {tricodeOf(pick.originalTeamId)}</Text>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 11, color: COLORS.dim }}>Draft {pick.draft} · projetada ~#{slot + 1}</Text>
                  </View>
                </Pressable>
              );
            })}
          </>
        ) : null}
        <BodyText size={11.5} color={COLORS.faint} style={{ marginTop: 6 }}>Segure o clique num jogador para abrir a ficha.</BodyText>
      </ScrollView>
    </View>
  );
};

const OffersInbox: React.FC<{
  offers: TradeOffer[];
  teams: Team[];
  players: { [key: string]: Player };
  currentDraft: number;
  gamesPlayed: number;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onSelectPlayer: (p: Player) => void;
  /** PC: one row per offer, verdict and buttons on the right. */
  wide?: boolean;
}> = ({ offers, teams, players, currentDraft, gamesPlayed, onAccept, onReject, onSelectPlayer, wide }) => {
  if (offers.length === 0) return null;
  const named = (ids: string[]) => ids.map((id) => players[id]).filter(Boolean);

  return (
    <View>
      <SectionLabel>Ofertas recebidas · {offers.length}</SectionLabel>
      <View style={{ marginTop: 4 }}>
        {offers.map((offer) => {
          const from = teams.find((t) => t.id === offer.fromTeamId);
          const give = named(offer.requestIds);
          const get = named(offer.offerIds);
          // Picks the CPU throws in count toward the verdict, or a pick-heavy
          // offer would read as "ruim" no matter how good it is.
          const offeredPicks = from ? picksOf(from).filter((pk) => (offer.offerPickIds ?? []).includes(pk.id)) : [];
          const giveVal = give.reduce((sum, pl) => sum + playerValue(pl), 0);
          const getVal = get.reduce((sum, pl) => sum + playerValue(pl), 0) + picksValue(offeredPicks, teams, currentDraft);
          const ratio = giveVal > 0 ? getVal / giveVal : 1;
          const verdict = ratio >= 1.05
            ? { t: 'Boa', c: COLORS.good }
            : ratio >= 0.95
              ? { t: 'Justa', c: COLORS.textSoft }
              : { t: 'Ruim', c: COLORS.bad };
          const left = offer.day !== undefined
            ? Math.max(1, Math.min(OFFER_TTL - (gamesPlayed - offer.day), tradeDeadlineGame() - gamesPlayed))
            : undefined;

          return (
            <View key={offer.id} style={{ paddingVertical: 10, gap: 9, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}>
              <View className="flex-row items-center" style={{ gap: 10 }}>
                {from ? <TeamBadge teamId={from.id} width={34} height={22} /> : null}
                <View className="flex-1" style={{ minWidth: 0, gap: 2 }}>
                  <Name size={14}>Querem {give.map((pl) => pl.name).join(', ')}</Name>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>
                    Oferecem {[...get.map((pl) => `${pl.name} (${pl.ovr})`), ...(offeredPicks.length ? [`${offeredPicks.length} ${offeredPicks.length === 1 ? 'pick' : 'picks'} de 1ª`] : [])].join(' + ')}
                  </Text>
                  {left !== undefined ? (
                    <Text style={{ fontFamily: FONT.body500, fontSize: 11.5, color: left <= 2 ? COLORS.warn : COLORS.faint }}>
                      {left === 1 ? 'Expira no próximo jogo' : `Expira em ${left} jogos`}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ width: wide ? 44 : undefined, fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: verdict.c, textTransform: 'uppercase' }}>{verdict.t}</Text>
                {wide ? (
                  <>
                    <GhostButton label="Recusar" onPress={() => onReject(offer.id)} style={{ minHeight: 40, paddingHorizontal: 16 }} />
                    <GhostButton filled label="Aceitar" color={COLORS.good} onPress={() => onAccept(offer.id)} style={{ minHeight: 40, paddingHorizontal: 16 }} />
                  </>
                ) : null}
              </View>
              <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {[...give, ...get].map((pl) => (
                  <Chip key={pl.id} onPress={() => onSelectPlayer(pl)}>{[pl.name, pl.ovr, outNote(teams, pl.id)].filter(Boolean).join(' · ')}</Chip>
                ))}
              </View>
              {wide ? null : (
                <View className="flex-row" style={{ gap: 8 }}>
                  <GhostButton label="Recusar" onPress={() => onReject(offer.id)} style={{ flex: 1 }} />
                  <GhostButton filled label="Aceitar" color={COLORS.good} onPress={() => onAccept(offer.id)} style={{ flex: 1 }} />
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
};

export default TradeCenter;
