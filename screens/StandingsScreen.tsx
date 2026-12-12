import React, { useState } from 'react';

import { SeasonState } from '../types';
import { teamGamesPlayed, seasonGamesOf } from '../services/scheduleService';
import { isRival } from '../services/rivalryService';
import { COLORS, SPACE } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import { BodyText, Panel, TabHeader, FilterRow } from '../components/ui/kit';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DTitle, DLabel, Cols, Col } from '../components/desktop/kit';
import StandingsTable from '../components/StandingsTable';

// Design 4a ("Transmissão"), now unified inside Liga: West / East on mobile,
// side by side on PC. Every team row opens TeamDetail (or Meu Time).

const confTabs = (): { id: 'West' | 'East'; label: string; color: string }[] => [
  { id: 'West', label: 'Oeste', color: COLORS.west },
  { id: 'East', label: 'Leste', color: COLORS.east },
];

const StandingsScreen: React.FC<{ season: SeasonState }> = ({ season }) => {
  const userTeam = season.teams.find((t) => t.id === season.userTeamId);
  const [conf, setConf] = useState<'West' | 'East'>(userTeam?.conference ?? 'West');
  const desktop = useDesktop();
  const rivalIds = season.teams.filter((x) => isRival(season.rivalries, x.id)).map((x) => x.id);

  if (desktop) {
    return (
      <DPage>
        <DTitle eyebrow={`Jogo ${teamGamesPlayed(userTeam)} de ${seasonGamesOf(season.schedule)}`} title="Classificação" />
        <Cols style={{ marginTop: 22 }}>
          {(['West', 'East'] as const).map((c) => (
            <Col key={c}>
              <Panel padding={0} style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
                <DLabel size={12} color={c === 'West' ? COLORS.west : COLORS.east} style={{ marginBottom: 8 }}>{c === 'West' ? 'Oeste' : 'Leste'}</DLabel>
                <StandingsTable
                  teams={season.teams}
                  conference={c}
                  schedule={season.schedule}
                  userTeamId={season.userTeamId}
                  rivalIds={rivalIds}
                  rowHeight={42}
                />
              </Panel>
            </Col>
          ))}
        </Cols>
        <BodyText size={12.5} color={COLORS.dim} style={{ marginTop: 14 }}>
          Clique em qualquer franquia para abrir elenco, comparação e negociação. Ordenada pelos critérios reais de desempate da NBA.
        </BodyText>
      </DPage>
    );
  }

  return (
    <Screen heroHeight={100}>
      <TabHeader eyebrow={`Jogo ${teamGamesPlayed(userTeam)} de ${seasonGamesOf(season.schedule)}`} title="Classificação por conferência" />

      <Body top={SPACE.sm}>
        <FilterRow items={confTabs().map((t) => ({ id: t.id, label: t.label }))} value={conf} onChange={(id) => setConf(id as 'West' | 'East')} />

        <StandingsTable
          teams={season.teams}
          conference={conf}
          schedule={season.schedule}
          userTeamId={season.userTeamId}
          rivalIds={rivalIds}
        />

        <BodyText size={12} color={COLORS.dim}>
          Toque em qualquer time para ver elenco, comparação e trocas. Ordenada pelos critérios reais de desempate da NBA.
        </BodyText>
      </Body>
    </Screen>
  );
};

export default StandingsScreen;
