import React, { useMemo } from 'react';
import { View, Text, Pressable, useWindowDimensions } from 'react-native';

import { SeasonState, Player } from '../types';
import { formatPositions, getTeamSalary } from '../constants';
import { getFreeAgents } from '../services/freeAgencyService';
import { tradeDeadlineGame } from '../services/tradeService';
import { COLORS, SPACE, FONT, ovrColor } from '../src/theme/tokens';
import HubShell, { type HubTabItem } from '../components/ui/HubTabs';
import Screen, { Body } from '../components/ui/Screen';
import { Panel, TabHeader, SectionLabel, BodyText, Name, PlayerFace, GhostButton, Tag } from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeScrollCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DTitle, Hover, Cols, Col } from '../components/desktop/kit';
import { useLeague } from '../components/LeagueContext';
import PickAssets from '../components/PickAssets';
import TradeCenter from './TradeCenter';
import Scout from './Scout';
import FreeAgency from './FreeAgency';
import Draft from './Draft';

export type MarketTab = 'trade' | 'scout' | 'free-agency' | 'draft';

interface MarketHubProps {
  season: SeasonState;
  activeTab: MarketTab;
  onChangeTab: (tab: MarketTab) => void;
  currentDraft: number;
  autoFocusSearch?: boolean;
  initialPartnerId?: string;
  initialPlayerId?: string;
  onTradeExecute: (
    userTeamId: string,
    partnerTeamId: string,
    userAssets: string[],
    partnerAssets: string[],
    userPickIds: string[],
    partnerPickIds: string[],
    protections: { [pickId: string]: number },
  ) => void;
  onAcceptOffer: (offerId: string) => void;
  onRejectOffer: (offerId: string) => void;
  onToggleTradeBlock: (playerId: string) => void;
  onDraftPick: (playerId: string) => void;
  onDraftAutoPick: () => void;
  onDraftFinish: () => void;
  onScoutProspect: (playerId: string) => void;
  onSignFreeAgent: (playerId: string) => void;
  onStartSeason: () => void;
}

const money = (v: number) => `$${(v / 1_000_000).toFixed(1)}M`;

const MarketHub: React.FC<MarketHubProps> = ({
  season,
  activeTab,
  onChangeTab,
  currentDraft,
  autoFocusSearch,
  initialPartnerId,
  initialPlayerId,
  onTradeExecute,
  onAcceptOffer,
  onRejectOffer,
  onToggleTradeBlock,
  onDraftPick,
  onDraftAutoPick,
  onDraftFinish,
  onScoutProspect,
  onSignFreeAgent,
  onStartSeason,
}) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const narrow = windowWidth < 760;
  const league = useLeague();
  const offersCount = season.gamesPlayed < tradeDeadlineGame() && season.status === 'active'
    ? (season.tradeOffers?.length ?? 0)
    : 0;
  const faOpen = season.status === 'free_agency';
  const draftOpen = season.status === 'draft' && !!season.draft;
  const userTeam = season.teams.find((t) => t.id === season.userTeamId);

  const tabs: HubTabItem[] = [
    { id: 'trade', label: 'Trocas', badge: offersCount > 0 ? offersCount : undefined },
    { id: 'scout', label: 'Scout' },
    { id: 'free-agency', label: 'Agência livre', dotColor: faOpen ? COLORS.good : undefined },
    { id: 'draft', label: 'Draft', dotColor: draftOpen ? COLORS.gold : undefined },
  ];

  // Preview of current unsigned free agents when the offseason window is closed.
  const freeAgentsPreview = useMemo<Player[]>(
    () => (activeTab === 'free-agency' && !faOpen ? getFreeAgents(season.teams, season.players).slice(0, 20) : []),
    [activeTab, faOpen, season.teams, season.players],
  );

  const renderClosedFreeAgency = () => {
    const intro = (
      <>
        <Panel bar={COLORS.east}>
          <SectionLabel color={COLORS.east}>Janela fechada</SectionLabel>
          <BodyText style={{ marginTop: 6 }}>
            As contratações na agência livre abrem na offseason, logo após o Draft. Enquanto isso, você pode acompanhar os jogadores sem contrato abaixo e marcar quem quer observar.
          </BodyText>
          <View style={{ flexDirection: landscape ? 'column' : 'row', gap: 8, marginTop: 12 }}>
            <GhostButton filled label="Ir para Trocas" onPress={() => onChangeTab('trade')} style={landscape ? undefined : { flex: 1 }} />
            <GhostButton filled label="Abrir Scout" onPress={() => onChangeTab('scout')} style={landscape ? undefined : { flex: 1 }} />
          </View>
        </Panel>

      </>
    );
    const faList = (
      <>
        <Panel padding={14}>
          <SectionLabel right={<Tag>{freeAgentsPreview.length}</Tag>}>Principais agentes livres agora</SectionLabel>
          <View style={{ marginTop: 8 }}>
            {freeAgentsPreview.length === 0 ? (
              <BodyText color={COLORS.dim}>Nenhum agente livre disponível no momento.</BodyText>
            ) : freeAgentsPreview.map((p, i) => {
              const RowWrap = desktop ? Hover : Pressable;
              return (
                <RowWrap
                  key={p.id}
                  onPress={() => league?.openPlayer?.(p.id)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    height: desktop ? 50 : 44,
                    gap: 10,
                    paddingHorizontal: 6,
                    borderTopWidth: i === 0 ? 0 : 1,
                    borderTopColor: COLORS.lineSoft,
                  }}
                >
                  <PlayerFace player={p} size={desktop ? 34 : 28} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Name size={desktop ? 15.5 : 14}>{p.name}</Name>
                    <BodyText size={12} color={COLORS.dim}>{formatPositions(p)} · {p.age} anos · {money(p.salary)}</BodyText>
                  </View>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 20 : 18, color: ovrColor(p.ovr) }}>{p.ovr}</Text>
                </RowWrap>
              );
            })}
          </View>
        </Panel>
      </>
    );
    const list = (
      <View style={{ gap: 10 }}>
        {intro}
        {faList}
      </View>
    );

    if (desktop) {
      return (
        <DPage>
          <DTitle eyebrow="Offseason · Contratações" title="Agência livre" />
          {/* 8/4: the market on the left, why it is closed on the right. */}
          <Cols style={{ marginTop: 20, maxWidth: 1200 }}>
            <Col>{faList}</Col>
            <Col width={380}>{intro}</Col>
          </Cols>
        </DPage>
      );
    }
    if (landscape) {
      return (
        <LandscapeColumns>
          <LandscapeScrollCol flex={1}>{faList}</LandscapeScrollCol>
          <LandscapeScrollCol width={narrow ? 225 : 260}>{intro}</LandscapeScrollCol>
        </LandscapeColumns>
      );
    }
    return (
      <Screen>
        <TabHeader eyebrow="Agência livre" title="Abre na offseason" />
        <Body top={SPACE.sm}>{list}</Body>
      </Screen>
    );
  };

  // After the deadline nothing can be traded: say so and when it reopens,
  // instead of a builder whose every button ends in "o prazo já passou".
  const renderClosedTrades = () => {
    const notice = (
      <Panel bar={COLORS.bad}>
        <SectionLabel color={COLORS.bad}>Prazo encerrado</SectionLabel>
        <BodyText style={{ marginTop: 6 }}>
          As trocas desta temporada acabaram no jogo {tradeDeadlineGame()}. Elas voltam na offseason, com o Draft. Até lá, o elenco é este: dá para mudar a rotação e observar jogadores para o verão.
        </BodyText>
        <View style={{ flexDirection: landscape ? 'column' : 'row', gap: 8, marginTop: 12 }}>
          <GhostButton filled label="Abrir Scout" onPress={() => onChangeTab('scout')} style={landscape ? undefined : { flex: 1 }} />
        </View>
      </Panel>
    );
    const picks = userTeam ? <PickAssets team={userTeam} teams={season.teams} currentDraft={currentDraft} /> : null;
    if (desktop) {
      return (
        <DPage>
          <DTitle eyebrow="Mercado" title="Trocas" />
          <Cols style={{ marginTop: 20, maxWidth: 1200 }}>
            <Col>{picks}</Col>
            <Col width={380}>{notice}</Col>
          </Cols>
        </DPage>
      );
    }
    if (landscape) {
      return (
        <LandscapeColumns>
          <LandscapeScrollCol flex={1}>{picks ? <Panel padding={14}>{picks}</Panel> : null}</LandscapeScrollCol>
          <LandscapeScrollCol width={narrow ? 225 : 260}>{notice}</LandscapeScrollCol>
        </LandscapeColumns>
      );
    }
    return (
      <Screen>
        <TabHeader eyebrow="Trocas" title="Voltam na offseason" />
        <Body top={SPACE.sm}><View style={{ gap: 12 }}>{notice}{picks}</View></Body>
      </Screen>
    );
  };

  const renderClosedDraft = () => {
    const nextDraft = (
      <>
        <Panel bar={COLORS.gold}>
          <SectionLabel color={COLORS.gold}>Próximo Draft</SectionLabel>
          <BodyText style={{ marginTop: 6 }}>
            O Draft abre na offseason, assim que a temporada e os prêmios forem encerrados. Abaixo está o seu capital atual de escolhas de 1ª rodada para planejar trocas ou reconstrução.
          </BodyText>
          <View className="flex-row" style={{ gap: 8, marginTop: 12 }}>
            {landscape ? (
              // Shorter label fits the 225-260dp side column while preserving the full a11y label.
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Negociar escolhas em Trocas"
                onPress={() => onChangeTab('trade')}
                className="active:opacity-75"
                style={{
                  flex: 1,
                  minHeight: 46,
                  borderRadius: 12,
                  paddingVertical: 12,
                  paddingHorizontal: 12,
                  backgroundColor: COLORS.surface2,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 16.675,
                    letterSpacing: 1.1,
                    color: COLORS.text,
                    textTransform: 'uppercase',
                  }}
                >
                  Ir para Trocas
                </Text>
              </Pressable>
            ) : (
              <GhostButton filled label="Negociar escolhas em Trocas" onPress={() => onChangeTab('trade')} style={{ flex: 1 }} />
            )}
          </View>
        </Panel>

      </>
    );
    const picks = (
      <>
        {userTeam ? (
          <PickAssets team={userTeam} teams={season.teams} currentDraft={currentDraft} />
        ) : null}
      </>
    );
    const content = (
      <View style={{ gap: 12 }}>
        {nextDraft}
        {picks}
      </View>
    );

    if (desktop) {
      return (
        <DPage>
          <DTitle eyebrow="Offseason · Recrutamento" title="Draft" />
          <Cols style={{ marginTop: 20, maxWidth: 1200 }}>
            <Col>{picks}</Col>
            <Col width={380}>{nextDraft}</Col>
          </Cols>
        </DPage>
      );
    }
    if (landscape) {
      return (
        <LandscapeColumns>
          <LandscapeScrollCol flex={1}>
            {userTeam ? (
              <Panel padding={14}>{picks}</Panel>
            ) : null}
          </LandscapeScrollCol>
          <LandscapeScrollCol width={narrow ? 225 : 260}>{nextDraft}</LandscapeScrollCol>
        </LandscapeColumns>
      );
    }
    return (
      <Screen>
        <TabHeader eyebrow="Draft" title="Abre na offseason" />
        <Body top={SPACE.sm}>{content}</Body>
      </Screen>
    );
  };

  const tradeDaysLeft = Math.max(0, tradeDeadlineGame() - season.gamesPlayed);
  const tradeOffseason = season.status === 'draft' || season.status === 'free_agency';

  const renderBody = () => {
    if (activeTab === 'scout') {
      return (
        <Scout
          players={season.players}
          teams={season.teams}
          userTeamId={season.userTeamId}
          autoFocusSearch={autoFocusSearch}
        />
      );
    }
    if (activeTab === 'free-agency') {
      if (faOpen) {
        return <FreeAgency season={season} onSign={onSignFreeAgent} onStartSeason={onStartSeason} />;
      }
      return renderClosedFreeAgency();
    }
    if (activeTab === 'draft') {
      if (draftOpen) {
        return (
          <Draft
            season={season}
            onPick={onDraftPick}
            onAutoPick={onDraftAutoPick}
            onFinish={onDraftFinish}
            onScout={onScoutProspect}
          />
        );
      }
      return renderClosedDraft();
    }
    if (!tradeOffseason && tradeDaysLeft === 0) return renderClosedTrades();
    return (
      <TradeCenter
        teams={season.teams}
        players={season.players}
        userTeamId={season.userTeamId}
        gamesPlayed={season.gamesPlayed}
        offseason={tradeOffseason}
        currentDraft={currentDraft}
        onTradeExecute={onTradeExecute}
        offers={season.tradeOffers || []}
        onAcceptOffer={onAcceptOffer}
        onRejectOffer={onRejectOffer}
        initialPartnerId={initialPartnerId}
        initialPlayerId={initialPlayerId}
        onToggleTradeBlock={onToggleTradeBlock}
        key={`${initialPartnerId ?? 'none'}:${initialPlayerId ?? 'none'}`}
      />
    );
  };

  const tradeDeadlineShort = tradeOffseason
    ? 'Trocas na offseason'
    : tradeDaysLeft > 0
      ? `Prazo em ${tradeDaysLeft} ${tradeDaysLeft === 1 ? 'dia' : 'dias'}`
      : 'Prazo encerrado';
  const tradeDeadlineColor = tradeOffseason ? COLORS.good : tradeDaysLeft > 0 ? COLORS.warn : COLORS.bad;
  const userPayroll = userTeam ? money(getTeamSalary(userTeam, season.players)) : '';

  return (
    <HubShell
      tabs={tabs}
      value={activeTab}
      onChange={(id) => onChangeTab(id as MarketTab)}
      landscapeRight={activeTab === 'trade' ? (
        <View style={{ alignItems: 'flex-end' }}>
          <Text
            numberOfLines={1}
            style={{
              fontFamily: FONT.cond700,
              fontSize: 12,
              lineHeight: 14,
              letterSpacing: 1.1,
              color: tradeDeadlineColor,
              textTransform: 'uppercase',
            }}
          >
            {tradeDeadlineShort}
          </Text>
          {userPayroll ? (
            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
              Folha {userPayroll}
            </Text>
          ) : null}
        </View>
      ) : undefined}
    >
      {renderBody()}
    </HubShell>
  );
};

export default MarketHub;
