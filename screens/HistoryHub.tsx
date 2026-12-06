import React from 'react';

import { SeasonState } from '../types';
import { COLORS } from '../src/theme/tokens';
import HubShell, { type HubTabItem } from '../components/ui/HubTabs';
import AwardsScreen from './AwardsScreen';
import LegacyScreen, { type LegacyTab } from './LegacyScreen';

export type HistoryTab = 'awards' | LegacyTab;

interface HistoryHubProps {
  season: SeasonState;
  activeTab: HistoryTab;
  onChangeTab: (tab: HistoryTab) => void;
  onGoToPlayoffs: () => void;
  onStartNewSeason: () => void;
  onRetireJersey: (playerId: string) => void;
}

const HistoryHub: React.FC<HistoryHubProps> = ({
  season,
  activeTab,
  onChangeTab,
  onGoToPlayoffs,
  onStartNewSeason,
  onRetireJersey,
}) => {
  const hasChampion = !!season.playoff?.champion;
  const goldChrome = activeTab === 'awards' && hasChampion;

  const tabs: HubTabItem[] = [
    { id: 'awards', label: 'Prêmios', dotColor: hasChampion || season.awards ? COLORS.gold : undefined },
    { id: 'achievements', label: 'Conquistas' },
    { id: 'seasons', label: 'Temporadas' },
    { id: 'records', label: 'Recordes' },
    { id: 'hall', label: 'Hall da Fama' },
  ];

  const renderBody = () => {
    if (activeTab === 'awards') {
      return (
        <AwardsScreen
          season={season}
          onGoToPlayoffs={onGoToPlayoffs}
          onStartNewSeason={onStartNewSeason}
        />
      );
    }
    return (
      <LegacyScreen
        season={season}
        onRetireJersey={onRetireJersey}
        controlledTab={activeTab}
      />
    );
  };

  return (
    <HubShell tabs={tabs} value={activeTab} onChange={(id) => onChangeTab(id as HistoryTab)} gold={goldChrome}>
      {renderBody()}
    </HubShell>
  );
};

export default HistoryHub;
