// Minha Carreira, etapa 5: tela Vida (Pessoas / Contrato / Patrocínio) e os
// cartões de coletiva, extensão e ofertas que aparecem na aba Hoje.
// Desenho aprovado: .desenho/carreira-2.jpg (quadro de cima à direita).
//   - Abas no topo: Pessoas / Contrato / Patrocínio, Fama à direita.
//   - Deitado (832x384 e 740x360): cada aba cabe sem rolar a página; listas
//     longas rolam dentro do próprio cartão.
//   - Em pé (384x832): blocos empilhados com rolagem normal.
//   - PC (1366x768): aproveita até 1120 px.
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT, RADIUS, withAlpha } from '../../src/theme/tokens';
import { getTeamNickname } from '../../constants';
import { useLandscape } from '../../components/ui/useLandscape';
import { useDesktop } from '../../components/desktop/useDesktop';
import type { CareerState } from '../../services/career/careerTypes';
import { me, myTeam } from '../../services/career/careerLeague';
import {
  tradeRequestBlock,
  tradeAcceptChance,
  extensionOffer,
  EXTENSION_GAME,
  contractEnding,
  agentPick,
  type ContractOffer,
} from '../../services/career/careerLife';
import { fameOf, moneyOf } from '../../services/career/careerStories';
import {
  MAX_ACTIVE_SPONSORS,
  OFF_COURT_PURCHASES,
  SPONSOR_BRANDS,
  SPONSOR_PAY_DAYS,
  activeSponsorsOf,
  formatExactUsd,
  freeTimeConfirmationOf,
  freeTimeCooldownLeft,
  freeTimeOptionsOf,
  peopleSummaryOf,
  purchaseStatus,
  rivalSummaryOf,
  sponsorBrandById,
  sponsorBrandStatus,
  type BandTone,
  type FreeTimeChoice,
  type OffCourtPurchaseId,
  type SponsorBrandId,
  type SponsorMode,
} from '../../services/career/careerOffCourt';
import { buzzSuccess } from '../../services/haptics';
import { Label, Body, Box, Option, Cta, Ghost } from './careerUi';

type LifeSubTab = 'people' | 'contract' | 'sponsor';

const LIFE_TABS: { id: LifeSubTab; label: string }[] = [
  { id: 'people', label: 'Pessoas' },
  { id: 'contract', label: 'Contrato' },
  { id: 'sponsor', label: 'Patrocínio' },
];

const moneyM = (v: number) => `$${(v / 1_000_000).toFixed(1).replace('.', ',')}M`;
const fmtDec = (v: number, d = 1) => v.toFixed(d).replace('.', ',');

const toneColor = (tone: BandTone): string => {
  if (tone === 'good') return COLORS.good;
  if (tone === 'warn') return COLORS.warn;
  if (tone === 'bad') return COLORS.bad;
  return COLORS.dim;
};

export interface LifeActions {
  answerPress: (id: string) => void;
  requestTrade: () => void;
  acceptExtension: () => void;
  declineExtension: () => void;
  loadOffers: () => void;
  signOffer: (o: ContractOffer) => void;
  chooseFreeTime: (choice: FreeTimeChoice) => void;
  signSponsor: (brandId: SponsorBrandId, mode: SponsorMode) => void;
  buyOffCourtItem: (itemId: OffCourtPurchaseId) => void;
}

/** The extension talk is open: your last year, past the midpoint, not answered yet this season. */
export const extensionOpen = (c: CareerState) =>
  c.league.status === 'active'
  && c.league.gamesPlayed >= EXTENSION_GAME
  && c.extensionAnswered !== c.league.gmLegacy.seasons
  && !!extensionOffer(c);

/** The press question, on top of "Hoje". */
export const PressCard: React.FC<{ career: CareerState; actions: LifeActions }> = ({ career, actions }) => {
  const q = career.press;
  if (!q) return null;
  return (
    <Box highlight={COLORS.warn}>
      <Label color={COLORS.warn}>Coletiva de imprensa</Label>
      <Text style={{ fontFamily: FONT.body600, fontSize: 15, lineHeight: 21, color: COLORS.text }}>{q.question}</Text>
      <View style={{ gap: 6 }}>
        {q.answers.map((a) => (
          <Option key={a.id} label={a.label} active={false} onPress={() => actions.answerPress(a.id)} />
        ))}
      </View>
    </Box>
  );
};

/** The extension offer, on top of "Hoje" while it is open. */
export const ExtensionCard: React.FC<{ career: CareerState; actions: LifeActions }> = ({ career, actions }) => {
  if (!extensionOpen(career)) return null;
  const o = extensionOffer(career)!;
  const t = myTeam(career);
  return (
    <Box highlight={COLORS.gold}>
      <Label color={COLORS.gold}>Proposta de extensão</Label>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text, textTransform: 'uppercase' }}>
        {o.years} anos · {moneyM(o.salary)}/ano
      </Text>
      <Body>
        O {t ? getTeamNickname(t) : 'seu time'} quer você antes do mercado abrir. Recusar é apostar que vale mais lá fora.
      </Body>
      <View className="flex-row" style={{ gap: 8 }}>
        <Ghost label="Assinar" onPress={actions.acceptExtension} style={{ flex: 1 }} />
        <Ghost label="Recusar" onPress={actions.declineExtension} style={{ flex: 1 }} />
      </View>
    </Box>
  );
};

/** At the end of your deal: the market, before the summer runs. */
export const OffersCard: React.FC<{ career: CareerState; actions: LifeActions }> = ({ career, actions }) => {
  if (career.league.status !== 'offseason' || !contractEnding(career)) return null;
  if (!career.offers) {
    return (
      <Box highlight={COLORS.gold}>
        <Label color={COLORS.gold}>Fim de contrato</Label>
        <Body color={COLORS.text}>Seu contrato acabou. Antes do verão, veja quem quer você.</Body>
        <Cta label="Ver ofertas" onPress={actions.loadOffers} />
      </Box>
    );
  }
  const pick = agentPick(career.offers);
  return (
    <Box highlight={COLORS.gold}>
      <Label color={COLORS.gold}>Agência livre · escolha o seu time</Label>
      {pick ? <Body color={COLORS.text}>Seu agente: “{pick.why}”</Body> : null}
      <View style={{ gap: 6 }}>
        {career.offers.map((o) => {
          const t = career.league.teams.find((x) => x.id === o.teamId);
          const star = pick?.teamId === o.teamId;
          return (
            <Option
              key={o.teamId}
              label={`${t ? getTeamNickname(t) : o.teamId}${star ? ' · agente recomenda' : ''}`}
              sub={`${o.years} anos · ${moneyM(o.salary)}/ano · ${o.roleLabel} · ${o.contender >= 0.8 ? 'candidato ao título' : o.contender >= 0.5 ? 'time de playoff' : 'em construção'} · ${o.note}`}
              active={star}
              onPress={() => actions.signOffer(o)}
            />
          );
        })}
      </View>
    </Box>
  );
};

/* ------------------------------------------------------------------ */
/* Aba Vida                                                            */
/* ------------------------------------------------------------------ */

export const LifeTab: React.FC<{ career: CareerState; actions: LifeActions }> = ({ career, actions }) => {
  const insets = useSafeAreaInsets();
  const landscape = useLandscape();
  const desktop = useDesktop();
  const { width: viewportW } = useWindowDimensions();
  const narrowLand = landscape && viewportW < 780;

  const [subTab, setSubTab] = useState<LifeSubTab>('people');
  const [freeTimeNote, setFreeTimeNote] = useState<string | null>(null);
  const [sponsorNote, setSponsorNote] = useState<string | null>(null);

  const p = me(career);
  const team = myTeam(career);
  const fame = fameOf(career);
  const offCourtMoney = moneyOf(career);

  const people = useMemo(() => peopleSummaryOf(career), [career]);
  const rival = useMemo(() => rivalSummaryOf(career), [career]);
  const freeTimeOpts = useMemo(() => freeTimeOptionsOf(career), [career]);
  const freeTimeDaysLeft = useMemo(() => freeTimeCooldownLeft(career), [career]);
  const freeTimeConfirm = useMemo(() => freeTimeConfirmationOf(career), [career]);
  const activeSponsors = useMemo(() => activeSponsorsOf(career), [career]);
  const brandStatuses = useMemo(
    () => SPONSOR_BRANDS.map((b) => sponsorBrandStatus(career, b.id)),
    [career],
  );
  const purchases = useMemo(
    () => OFF_COURT_PURCHASES.map((it) => purchaseStatus(career, it.id)),
    [career],
  );
  const block = useMemo(() => tradeRequestBlock(career), [career]);
  const tradeChancePct = useMemo(() => Math.round(tradeAcceptChance(career) * 100), [career]);
  const ext = useMemo(() => extensionOffer(career), [career]);
  const extIsOpen = extensionOpen(career);

  const handleFreeTime = (choice: FreeTimeChoice) => {
    const opt = freeTimeOpts.find((o) => o.id === choice);
    if (!opt || !opt.canChoose) return;
    actions.chooseFreeTime(choice);
    buzzSuccess();
    setFreeTimeNote(`Confirmado: ${opt.effectText} Volta em 7 dias.`);
  };

  const handleSignSponsor = (brandId: SponsorBrandId, mode: SponsorMode) => {
    const st = brandStatuses.find((x) => x.brand.id === brandId);
    if (!st || !st.canSign) return;
    actions.signSponsor(brandId, mode);
    buzzSuccess();
    const modeLabel = mode === 'guaranteed' ? 'garantido' : 'por desempenho';
    setSponsorNote(`Contrato assinado com ${st.brand.name} (${modeLabel}).`);
  };

  const handlePurchase = (itemId: OffCourtPurchaseId) => {
    const st = purchases.find((x) => x.item.id === itemId);
    if (!st || !st.canBuy) return;
    actions.buyOffCourtItem(itemId);
    buzzSuccess();
    setSponsorNote(`${st.item.label} aplicado: ${st.item.effectLabel}.`);
  };

  /* --- Barra de sub-abas no topo com Fama à direita --- */
  const topBar = (
    <View
      style={{
        paddingTop: desktop ? 0 : insets.top,
        backgroundColor: COLORS.bg,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.line,
        flexShrink: 0,
      }}
    >
      <View
        style={{
          height: 45,
          width: '100%',
          maxWidth: desktop ? 1120 : undefined,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: desktop ? 24 : landscape ? 12 : 10,
          gap: 8,
        }}
      >
        <View
          accessibilityRole="tablist"
          accessibilityLabel="Abas da tela Vida"
          style={{ flexDirection: 'row', alignItems: 'center', gap: desktop ? 10 : landscape ? 4 : 2 }}
        >
          {LIFE_TABS.map((t) => {
            const active = subTab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityLabel={`${t.label}, ${active ? 'selecionada' : 'aba'}`}
                accessibilityState={{ selected: active }}
                aria-selected={active}
                onPress={() => setSubTab(t.id)}
                className="active:opacity-75"
                style={{
                  minHeight: LAYOUT.touch,
                  height: 44,
                  paddingHorizontal: desktop ? 12 : landscape ? 10 : 8,
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: desktop ? 16 : landscape ? 15 : 14,
                    letterSpacing: 0.7,
                    textTransform: 'uppercase',
                    color: active ? COLORS.text : COLORS.muted,
                  }}
                >
                  {t.label}
                </Text>
                <View
                  style={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: 0,
                    height: 3,
                    borderRadius: 1.5,
                    backgroundColor: active ? COLORS.good : 'transparent',
                  }}
                />
              </Pressable>
            );
          })}
        </View>

        <View
          accessible
          accessibilityLabel={`Fama ${Math.round(fame)} de 100`}
          style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, flexShrink: 0 }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: desktop ? 21 : 19,
              color: COLORS.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {Math.round(fame)}
          </Text>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 0.6,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            Fama
          </Text>
        </View>
      </View>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Aba 1: Pessoas (Quem está com você + Rival + Tempo livre)        */
  /* ---------------------------------------------------------------- */

  const renderPeopleList = (compact: boolean) => (
    <View style={{ gap: compact ? 6 : 10 }}>
      {people.map((row, idx) => {
        const col = toneColor(row.tone);
        const pct = row.available ? Math.max(0, Math.min(100, row.value)) : 0;
        const a11y = row.available
          ? `${row.title}, ${row.label}, ${Math.round(row.value)} de 100. ${row.phrase}`
          : `${row.title}, ${row.phrase}`;
        return (
          <View
            key={row.id}
            accessible
            accessibilityLabel={a11y}
            style={{
              borderTopWidth: idx === 0 ? 0 : 1,
              borderTopColor: COLORS.lineSoft,
              paddingTop: idx === 0 ? 0 : compact ? 6 : 9,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: compact ? 14.5 : 16,
                  lineHeight: compact ? 17 : 19,
                  color: COLORS.text,
                }}
              >
                {row.title}
              </Text>
              <Text
                style={{
                  fontFamily: FONT.body500,
                  fontSize: 13,
                  lineHeight: compact ? 16.5 : 18,
                  color: COLORS.muted,
                }}
              >
                {row.phrase}
              </Text>
            </View>

            <View style={{ width: compact ? 84 : 96, flexShrink: 0, alignItems: 'flex-end', gap: 4 }}>
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  lineHeight: 15,
                  color: col,
                  textAlign: 'right',
                }}
              >
                {row.label}
              </Text>
              <View
                style={{
                  width: '100%',
                  height: 5,
                  borderRadius: 2.5,
                  backgroundColor: COLORS.sunken,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 2.5,
                    backgroundColor: col,
                  }}
                />
              </View>
            </View>
          </View>
        );
      })}

      {career.promises?.length ? (
        <View
          style={{
            marginTop: compact ? 4 : 6,
            borderRadius: 12,
            backgroundColor: withAlpha(COLORS.gold, 0.1),
            borderWidth: 1,
            borderColor: withAlpha(COLORS.gold, 0.45),
            paddingHorizontal: 10,
            paddingVertical: 8,
            gap: 4,
          }}
        >
          <Label color={COLORS.gold}>Promessas em andamento</Label>
          {career.promises.map((pr) => (
            <Text
              key={pr.id}
              style={{
                fontFamily: FONT.body500,
                fontSize: 13,
                lineHeight: 17.5,
                color: COLORS.text,
              }}
            >
              {pr.label}
              {pr.gamesNeeded > 1 ? ` (${pr.gamesDone}/${pr.gamesNeeded})` : ''}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );

  const renderPeopleCard = (compact: boolean) => (
    <View
      style={{
        flex: compact ? 1.25 : desktop ? 1.25 : undefined,
        minWidth: 0,
        minHeight: compact ? 0 : undefined,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: compact ? (narrowLand ? 10 : 12) : 16,
        gap: compact ? 6 : 10,
      }}
    >
      <Label>Quem está com você</Label>
      {compact ? (
        <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
          {renderPeopleList(true)}
        </ScrollView>
      ) : (
        renderPeopleList(false)
      )}
    </View>
  );

  const renderRivalContent = (compact: boolean) => {
    if (!rival) {
      return (
        <View style={{ gap: 4 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: compact ? 16 : 18,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            Sem rival definido
          </Text>
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              lineHeight: 18,
              color: COLORS.muted,
            }}
          >
            Nenhum jogador próximo da sua escolha de draft está ativo na liga no momento.
          </Text>
        </View>
      );
    }

    return (
      <View
        accessible
        accessibilityLabel={`Seu rival, ${rival.player.name}, escolha ${rival.pick} do seu draft, ${rival.teamName}. Você ${fmtDec(rival.myPpg)} pontos por jogo, ele ${fmtDec(rival.rivalPpg)} pontos por jogo. ${rival.duelLine}`}
        style={{ gap: compact ? 6 : 10 }}
      >
        <View style={{ gap: 2 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: compact ? 18 : 22,
              lineHeight: compact ? 20 : 24,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {rival.player.name}
          </Text>
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              lineHeight: 17,
              color: COLORS.muted,
            }}
          >
            Escolha {rival.pick} do seu draft · {rival.teamName}
          </Text>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: COLORS.lineSoft,
            paddingVertical: compact ? 6 : 10,
            gap: 8,
          }}
        >
          <View style={{ alignItems: 'flex-start' }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>
              Você
            </Text>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: compact ? 24 : 28,
                lineHeight: compact ? 26 : 30,
                color: COLORS.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {fmtDec(rival.myPpg)}
            </Text>
          </View>

          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              color: COLORS.muted,
              textAlign: 'center',
              flexShrink: 1,
            }}
          >
            pontos por jogo
          </Text>

          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>
              Ele
            </Text>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: compact ? 24 : 28,
                lineHeight: compact ? 26 : 30,
                color: COLORS.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {fmtDec(rival.rivalPpg)}
            </Text>
          </View>
        </View>

        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13,
            lineHeight: 17.5,
            color: COLORS.textSoft,
          }}
        >
          {rival.duelLine}
        </Text>
      </View>
    );
  };

  const renderRivalCard = (compact: boolean) => (
    <View
      style={{
        flex: compact ? 1 : undefined,
        minHeight: compact ? 0 : undefined,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: compact ? (narrowLand ? 10 : 12) : 16,
        gap: compact ? 5 : 8,
      }}
    >
      <Label color={COLORS.bad}>Seu rival</Label>
      {compact ? (
        <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
          {renderRivalContent(true)}
        </ScrollView>
      ) : (
        renderRivalContent(false)
      )}
    </View>
  );

  const renderFreeTimeCard = (compact: boolean) => {
    const inRegular = career.phase === 'season' && career.league.status === 'active';
    const headerRight = !inRegular
      ? 'Fora da temporada regular'
      : freeTimeDaysLeft > 0
        ? `Volta em ${freeTimeDaysLeft} ${freeTimeDaysLeft === 1 ? 'dia' : 'dias'}`
        : 'Escolha 1';
    const activeConfirmation = freeTimeDaysLeft > 0 ? (freeTimeConfirm ?? freeTimeNote) : null;

    return (
      <View
        style={{
          flexShrink: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? (narrowLand ? 9 : 11) : 16,
          gap: compact ? 6 : 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <Label>Tempo livre</Label>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              color: freeTimeDaysLeft > 0 || !inRegular ? COLORS.muted : COLORS.good,
              textTransform: 'uppercase',
            }}
          >
            {headerRight}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', gap: compact ? 6 : 8 }}>
          {freeTimeOpts.map((opt) => {
            const disabled = !opt.canChoose;
            const picked = freeTimeDaysLeft > 0 && career.offCourt?.lastFreeTimeChoice === opt.id;
            const a11yState = disabled
              ? `indisponível, ${opt.blockedReason ?? ''}`
              : `disponível, ${opt.effectText}`;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                accessibilityLabel={`Tempo livre ${opt.label}, ${a11yState}`}
                accessibilityState={{ disabled }}
                aria-disabled={disabled}
                onPress={disabled ? undefined : () => handleFreeTime(opt.id)}
                className="active:opacity-75"
                style={{
                  flex: 1,
                  minHeight: LAYOUT.touch,
                  borderRadius: 10,
                  backgroundColor: picked
                    ? withAlpha(COLORS.good, 0.16)
                    : disabled
                      ? COLORS.sunken
                      : COLORS.surface2,
                  borderWidth: 1,
                  borderColor: picked
                    ? COLORS.good
                    : disabled
                      ? COLORS.line
                      : COLORS.lineStrong,
                  paddingHorizontal: compact ? 6 : 10,
                  paddingVertical: compact ? 6 : 9,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  opacity: disabled && !picked ? 0.55 : 1,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: compact ? 14 : 15,
                    lineHeight: 16,
                    color: picked ? COLORS.good : COLORS.text,
                    textAlign: 'center',
                  }}
                >
                  {opt.label}
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    lineHeight: 15,
                    color: picked ? COLORS.good : disabled ? COLORS.dim : COLORS.textSoft,
                    textAlign: 'center',
                  }}
                >
                  {opt.shortEffect}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {activeConfirmation ? (
          <Text
            style={{
              fontFamily: FONT.body600,
              fontSize: 13,
              lineHeight: 17,
              color: COLORS.good,
            }}
          >
            {activeConfirmation}
          </Text>
        ) : !inRegular ? (
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
            Uma escolha a cada 7 dias na temporada regular, sem acumular.
          </Text>
        ) : !compact ? (
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
            1 escolha a cada 7 dias da liga, sem acumular. Mentor dá +1 evolução a cada 4 visitas.
          </Text>
        ) : null}
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Aba 2: Contrato (dois cartões com as mesmas regras)              */
  /* ---------------------------------------------------------------- */

  const renderContractCard = (compact: boolean) => {
    const content = (
      <View style={{ gap: compact ? 8 : 10 }}>
        <Label>Contrato atual</Label>
        {p ? (
          <>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>
              {team ? getTeamNickname(team) : 'Sem time'}
            </Text>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: compact ? 22 : 26,
                lineHeight: compact ? 24 : 28,
                color: COLORS.text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {moneyM(p.salary)}/ano · {p.contractYears} {p.contractYears === 1 ? 'ano restante' : 'anos restantes'}
            </Text>

            {p.nextSalary !== undefined ? (
              <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 18.5, color: COLORS.good }}>
                Extensão assinada: {moneyM(p.nextSalary)}/ano a partir da próxima temporada.
              </Text>
            ) : null}

            {ext && p.contractYears === 1 ? (
              <View style={{ gap: 8 }}>
                {career.league.gamesPlayed < EXTENSION_GAME ? (
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.muted }}>
                    Último ano. A conversa sobre extensão vem no meio da temporada (jogo {EXTENSION_GAME}).
                  </Text>
                ) : career.extensionAnswered === career.league.gmLegacy.seasons ? (
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.muted }}>
                    Você recusou a extensão: no fim da temporada, o mercado decide.
                  </Text>
                ) : (
                  <View
                    style={{
                      borderRadius: 12,
                      backgroundColor: withAlpha(COLORS.gold, 0.1),
                      borderWidth: 1,
                      borderColor: withAlpha(COLORS.gold, 0.45),
                      padding: 10,
                      gap: 8,
                    }}
                  >
                    <Label color={COLORS.gold}>Proposta de extensão aberta</Label>
                    <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text }}>
                      {ext.years} anos · {moneyM(ext.salary)}/ano
                    </Text>
                    <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.textSoft }}>
                      Há uma proposta de extensão esperando também na aba Hoje.
                    </Text>
                    {extIsOpen ? (
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <Ghost label="Assinar" onPress={actions.acceptExtension} style={{ flex: 1 }} />
                        <Ghost label="Recusar" onPress={actions.declineExtension} style={{ flex: 1 }} />
                      </View>
                    ) : null}
                  </View>
                )}
              </View>
            ) : null}

            {contractEnding(career) && career.league.status === 'offseason' ? (
              <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 19, color: COLORS.gold }}>
                Seu contrato acabou. Veja as ofertas de agência livre na aba Hoje antes do verão.
              </Text>
            ) : null}
          </>
        ) : (
          <Body>Sem contrato ativo.</Body>
        )}
      </View>
    );

    return (
      <View
        style={{
          flex: compact || desktop ? 1 : undefined,
          minWidth: 0,
          minHeight: compact ? 0 : undefined,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? 12 : 16,
        }}
      >
        {compact ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </View>
    );
  };

  const renderTradeCard = (compact: boolean) => {
    const tradeA11y = block
      ? `Pedir para ser trocado, bloqueado: ${block}`
      : `Pedir para ser trocado, chance de aceitarem hoje ${tradeChancePct}%`;
    const content = (
      <View style={{ gap: compact ? 8 : 10, flex: compact ? 1 : undefined, justifyContent: 'space-between' }}>
        <View style={{ gap: compact ? 6 : 8 }}>
          <Label>Pedido de troca</Label>
          <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.muted }}>
            Uma vez por temporada, se o técnico te esqueceu no banco. A diretoria aceita ou não pelo quanto você vale para ela.
          </Text>
          {block ? (
            <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.textSoft }}>
              {block}
            </Text>
          ) : (
            <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 19, color: COLORS.text }}>
              Chance de aceitarem hoje: {tradeChancePct}%. Se recusarem, técnico e diretoria não esquecem.
            </Text>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tradeA11y}
          accessibilityState={{ disabled: !!block }}
          aria-disabled={!!block}
          onPress={block ? undefined : actions.requestTrade}
          className="active:opacity-75"
          style={{
            minHeight: LAYOUT.touch,
            borderRadius: 12,
            backgroundColor: block ? COLORS.sunken : COLORS.surface2,
            borderWidth: 1,
            borderColor: block ? COLORS.line : COLORS.ghostBorder,
            paddingHorizontal: 14,
            paddingVertical: 10,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: block ? 0.55 : 1,
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 15,
              letterSpacing: 0.6,
              color: block ? COLORS.dim : COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            Pedir para ser trocado
          </Text>
        </Pressable>
      </View>
    );

    return (
      <View
        style={{
          flex: compact || desktop ? 1 : undefined,
          minWidth: 0,
          minHeight: compact ? 0 : undefined,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? 12 : 16,
        }}
      >
        {compact ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Aba 3: Patrocínio (contratos + 6 marcas + uso do dinheiro)       */
  /* ---------------------------------------------------------------- */

  const renderSponsorsListContent = (compact: boolean) => (
    <View style={{ gap: compact ? 8 : 10 }}>
      {sponsorNote ? (
        <Text style={{ fontFamily: FONT.body600, fontSize: 13, lineHeight: 17.5, color: COLORS.good }}>
          {sponsorNote}
        </Text>
      ) : null}

      {activeSponsors.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Label color={COLORS.good}>Contratos ativos ({activeSponsors.length}/{MAX_ACTIVE_SPONSORS})</Label>
          {activeSponsors.map((sp) => {
            const brand = sponsorBrandById(sp.brandId);
            const nextPayIn = Math.max(1, SPONSOR_PAY_DAYS - sp.daysSincePay);
            const modeText = sp.mode === 'guaranteed'
              ? `Garantido · ${formatExactUsd(sp.weeklyPay)} por semana`
              : `Por desempenho · meta ${sp.targetPpg} pts (1,6x ou 0,5x de ${formatExactUsd(sp.weeklyPay)})`;
            return (
              <View
                key={sp.brandId}
                accessible
                accessibilityLabel={`Patrocínio ativo ${brand?.name ?? sp.brandId}, ${modeText}, faltam ${sp.gamesLeft} de ${sp.gamesTotal} jogos, próximo pagamento em ${nextPayIn} dias`}
                style={{
                  borderRadius: 12,
                  backgroundColor: withAlpha(COLORS.good, 0.1),
                  borderWidth: 1,
                  borderColor: withAlpha(COLORS.good, 0.42),
                  padding: compact ? 9 : 12,
                  gap: 3,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, textTransform: 'uppercase' }}>
                    {brand?.name ?? sp.brandId}
                  </Text>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.good, fontVariant: ['tabular-nums'] }}>
                    Faltam {sp.gamesLeft} {sp.gamesLeft === 1 ? 'jogo' : 'jogos'}
                  </Text>
                </View>
                <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17.5, color: COLORS.textSoft }}>
                  {modeText}
                </Text>
                <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                  Próximo pagamento em {nextPayIn} {nextPayIn === 1 ? 'dia' : 'dias'} · pago até agora: {formatExactUsd(sp.totalPaid)}
                </Text>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.muted }}>
          Você pode manter até {MAX_ACTIVE_SPONSORS} contratos de 41 jogos. O pagamento cai a cada 7 dias da liga e entra no resumo.
        </Text>
      )}

      <View style={{ gap: 6 }}>
        <Label>Marcas disponíveis</Label>
        {brandStatuses.map((st) => (
          <View
            key={st.brand.id}
            style={{
              borderRadius: 12,
              backgroundColor: st.isActive ? withAlpha(COLORS.good, 0.08) : COLORS.surface2,
              borderWidth: 1,
              borderColor: st.isActive ? withAlpha(COLORS.good, 0.35) : COLORS.line,
              padding: compact ? 9 : 12,
              gap: 6,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, textTransform: 'uppercase' }}>
                {st.brand.name}
              </Text>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: fame >= st.brand.minFame ? COLORS.textSoft : COLORS.warn }}>
                Fama {st.brand.minFame}+
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17.5, color: COLORS.muted }}>
              {st.brand.category} · {formatExactUsd(st.weeklyPay)}/semana (total ~{formatExactUsd(st.estTotal)} em 41 jogos)
            </Text>

            {st.canSign ? (
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Assinar ${st.brand.name} no plano Garantido, ${formatExactUsd(st.weeklyPay)} fixo por semana`}
                  onPress={() => handleSignSponsor(st.brand.id, 'guaranteed')}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    minHeight: LAYOUT.touch,
                    borderRadius: 10,
                    backgroundColor: COLORS.ctaFill,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 1,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                    Garantido
                  </Text>
                  <Text style={{ fontFamily: FONT.body600, fontSize: 13, color: COLORS.ctaInk, textAlign: 'center' }}>
                    {formatExactUsd(st.weeklyPay)}/sem
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Assinar ${st.brand.name} Por desempenho, meta de ${st.targetPpg} pontos por jogo, paga ${formatExactUsd(st.perfHitPay)} se bater ou ${formatExactUsd(st.perfMissPay)} se não bater`}
                  onPress={() => handleSignSponsor(st.brand.id, 'performance')}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    minHeight: LAYOUT.touch,
                    borderRadius: 10,
                    backgroundColor: COLORS.surface,
                    borderWidth: 1,
                    borderColor: COLORS.ghostBorder,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 1,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.text, textTransform: 'uppercase' }}>
                    Por desempenho
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.textSoft, textAlign: 'center' }}>
                    Meta {st.targetPpg} pts (1,6x / 0,5x)
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View
                accessible
                accessibilityLabel={`${st.brand.name}, bloqueada: ${st.blockedReason ?? ''}`}
                style={{
                  minHeight: LAYOUT.touch,
                  borderRadius: 10,
                  backgroundColor: COLORS.sunken,
                  borderWidth: 1,
                  borderColor: COLORS.line,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  justifyContent: 'center',
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    lineHeight: 17,
                    color: st.isActive ? COLORS.good : COLORS.muted,
                  }}
                >
                  {st.blockedReason}
                </Text>
              </View>
            )}
          </View>
        ))}
      </View>
    </View>
  );

  const renderSponsorsCard = (compact: boolean) => (
    <View
      style={{
        flex: compact ? 1.35 : desktop ? 1.35 : undefined,
        minWidth: 0,
        minHeight: compact ? 0 : undefined,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: compact ? (narrowLand ? 10 : 12) : 16,
        gap: compact ? 6 : 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Label>Patrocínios</Label>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft, textTransform: 'uppercase' }}>
          {activeSponsors.length}/{MAX_ACTIVE_SPONSORS} ativos
        </Text>
      </View>
      {compact ? (
        <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
          {renderSponsorsListContent(true)}
        </ScrollView>
      ) : (
        renderSponsorsListContent(false)
      )}
    </View>
  );

  const renderMoneyUseContent = (compact: boolean) => (
    <View style={{ gap: compact ? 8 : 10 }}>
      <View
        accessible
        accessibilityLabel={`Dinheiro fora do contrato: ${formatExactUsd(offCourtMoney)}. Fama ${Math.round(fame)} de 100.`}
        style={{
          borderRadius: 12,
          backgroundColor: COLORS.surface2,
          borderWidth: 1,
          borderColor: COLORS.line,
          padding: compact ? 10 : 12,
          gap: 2,
        }}
      >
        <Label>Dinheiro fora do contrato</Label>
        <Text
          style={{
            fontFamily: FONT.cond800,
            fontSize: compact ? 24 : 28,
            lineHeight: compact ? 26 : 30,
            color: COLORS.good,
            fontVariant: ['tabular-nums'],
          }}
        >
          {formatExactUsd(offCourtMoney)}
        </Text>
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
          Fama {Math.round(fame)}/100 · aumenta o valor semanal dos patrocínios.
        </Text>
      </View>

      {purchases.map((st) => {
        const disabled = !st.canBuy;
        const a11y = disabled
          ? `${st.item.label}, custa ${formatExactUsd(st.item.cost)}, ${st.item.effectLabel}, bloqueado: ${st.blockedReason ?? ''}`
          : `${st.item.label}, custa ${formatExactUsd(st.item.cost)}, ${st.item.effectLabel}, disponível`;
        return (
          <View
            key={st.item.id}
            style={{
              borderRadius: 12,
              backgroundColor: COLORS.surface2,
              borderWidth: 1,
              borderColor: COLORS.line,
              padding: compact ? 9 : 12,
              gap: 6,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 15.5, color: COLORS.text, textTransform: 'uppercase' }}>
                {st.item.label}
              </Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.good }}>
                {st.item.effectLabel}
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17.5, color: COLORS.muted }}>
              {st.item.description} {formatExactUsd(st.item.cost)} · 1x a cada {st.item.cooldownDays} dias.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={a11y}
              accessibilityState={{ disabled }}
              aria-disabled={disabled}
              onPress={disabled ? undefined : () => handlePurchase(st.item.id)}
              className="active:opacity-75"
              style={{
                minHeight: LAYOUT.touch,
                borderRadius: 10,
                backgroundColor: disabled ? COLORS.sunken : COLORS.ctaFill,
                borderWidth: disabled ? 1 : 0,
                borderColor: COLORS.line,
                paddingHorizontal: 10,
                paddingVertical: 8,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  fontFamily: disabled ? FONT.body500 : FONT.cond800,
                  fontSize: disabled ? 13 : 14.5,
                  lineHeight: 17,
                  color: disabled ? COLORS.muted : COLORS.ctaInk,
                  textAlign: 'center',
                  textTransform: disabled ? 'none' : 'uppercase',
                }}
              >
                {disabled ? (st.blockedReason ?? 'Indisponível') : `Usar · ${formatExactUsd(st.item.cost)}`}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );

  const renderMoneyUseCard = (compact: boolean) => (
    <View
      style={{
        flex: compact ? 0.95 : desktop ? 0.95 : undefined,
        minWidth: 0,
        minHeight: compact ? 0 : undefined,
        borderRadius: RADIUS.card,
        backgroundColor: COLORS.surface,
        borderWidth: 1,
        borderColor: COLORS.line,
        padding: compact ? (narrowLand ? 10 : 12) : 16,
        gap: compact ? 6 : 10,
      }}
    >
      <Label>Usar dinheiro</Label>
      {compact ? (
        <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}>
          {renderMoneyUseContent(true)}
        </ScrollView>
      ) : (
        renderMoneyUseContent(false)
      )}
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Layout Deitado (832x384 e 740x360): sem rolar a página           */
  /* ---------------------------------------------------------------- */
  if (landscape) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        <View
          key={subTab}
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            flexDirection: 'row',
            gap: 10,
            paddingTop: 6,
            paddingBottom: Math.max(8, insets.bottom),
            paddingLeft: 10,
            paddingRight: 12,
          }}
        >
          {subTab === 'people' ? (
            <>
              {renderPeopleCard(true)}
              <View style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 8 }}>
                {renderRivalCard(true)}
                {renderFreeTimeCard(true)}
              </View>
            </>
          ) : subTab === 'contract' ? (
            <>
              {renderContractCard(true)}
              {renderTradeCard(true)}
            </>
          ) : (
            <>
              {renderSponsorsCard(true)}
              {renderMoneyUseCard(true)}
            </>
          )}
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout PC (1366x768, até 1120 px)                                */
  /* ---------------------------------------------------------------- */
  if (desktop) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        <ScrollView
          key={subTab}
          style={{ flex: 1 }}
          contentContainerStyle={{
            width: '100%',
            maxWidth: 1120,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingVertical: 18,
            gap: 14,
          }}
          showsVerticalScrollIndicator={false}
        >
          {subTab === 'people' ? (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
              {renderPeopleCard(false)}
              <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
                {renderRivalCard(false)}
                {renderFreeTimeCard(false)}
              </View>
            </View>
          ) : subTab === 'contract' ? (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
              {renderContractCard(false)}
              {renderTradeCard(false)}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
              {renderSponsorsCard(false)}
              {renderMoneyUseCard(false)}
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout Em pé (384x832): blocos empilhados, rolagem normal        */
  /* ---------------------------------------------------------------- */
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
      {topBar}
      <ScrollView
        key={subTab}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 12,
          paddingTop: 12,
          paddingBottom: 24,
          gap: 12,
        }}
        showsVerticalScrollIndicator={false}
      >
        {subTab === 'people' ? (
          <>
            {renderPeopleCard(false)}
            {renderRivalCard(false)}
            {renderFreeTimeCard(false)}
          </>
        ) : subTab === 'contract' ? (
          <>
            {renderContractCard(false)}
            {renderTradeCard(false)}
          </>
        ) : (
          <>
            {renderMoneyUseCard(false)}
            {renderSponsorsCard(false)}
          </>
        )}
      </ScrollView>
    </View>
  );
};
