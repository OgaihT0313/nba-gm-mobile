import React from 'react';

import { SeasonState } from '../types';
import { allStarGame } from '../services/seasonRunner';
import { COLORS } from '../src/theme/tokens';
import HubShell, { type HubTabItem } from '../components/ui/HubTabs';
import StandingsScreen from './StandingsScreen';
import PlayoffsScreen from './PlayoffsScreen';
import LeagueLeaders from './LeagueLeaders';
import AllStarWeekend from './AllStarWeekend';

export type LeagueTab = 'standings' | 'playoffs' | 'leaders' | 'allstar';

interface LeagueHubProps {
  season: SeasonState;
  activeTab: LeagueTab;
  onChangeTab: (tab: LeagueTab) => void;
  onAdvancePlayoffRound: () => void;
  onPlayDecider: () => void;
}

const LeagueHub: React.FC<LeagueHubProps> = ({
  season,
  activeTab,
  onChangeTab,
  onAdvancePlayoffRound,
  onPlayDecider,
}) => {
  const playoffsLive = season.status === 'playoffs_idle' || season.status === 'playoffs_simulating';
  const hasAllStar = !!season.allStar;

  const tabs: HubTabItem[] = [
    { id: 'standings', label: 'Classificação' },
    { id: 'playoffs', label: 'Playoffs', dotColor: playoffsLive ? COLORS.gold : undefined },
    { id: 'leaders', label: 'Líderes' },
    { id: 'allstar', label: 'All-Star', dotColor: hasAllStar ? COLORS.east : undefined },
  ];

  const renderBody = () => {
    if (activeTab === 'playoffs') {
      return (
        <PlayoffsScreen
          season={season}
          onAdvanceRound={onAdvancePlayoffRound}
          onPlayDecider={onPlayDecider}
        />
      );
    }
    if (activeTab === 'leaders') {
      return (
        <LeagueLeaders
          players={season.players}
          teams={season.teams}
          userTeamId={season.userTeamId}
        />
      );
    }
    if (activeTab === 'allstar') {
      return (
        <AllStarWeekend
          userTeamId={season.userTeamId}
          allStar={season.allStar}
          players={season.players}
          teams={season.teams}
          allStarGame={allStarGame()}
        />
      );
    }
    return <StandingsScreen season={season} />;
  };

  return (
    <HubShell tabs={tabs} value={activeTab} onChange={(id) => onChangeTab(id as LeagueTab)}>
      {renderBody()}
    </HubShell>
  );
};

export default LeagueHub;
