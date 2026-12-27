import React from 'react';
import { Text, useWindowDimensions } from 'react-native';

import { SeasonState } from '../types';
import { allStarGame } from '../services/seasonRunner';
import { teamGamesPlayed, seasonGamesOf } from '../services/scheduleService';
import { COLORS, FONT } from '../src/theme/tokens';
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
  const { width: windowWidth } = useWindowDimensions();
  const narrow = windowWidth < 760;
  const playoffsLive = season.status === 'playoffs_idle' || season.status === 'playoffs_simulating';
  const hasAllStar = !!season.allStar;
  const userTeam = season.teams.find((t) => t.id === season.userTeamId);
  const gamesPlayed = teamGamesPlayed(userTeam);
  const totalGames = seasonGamesOf(season.schedule);
  const seasonNumber = season.gmLegacy.seasons + 1;

  const tabs: HubTabItem[] = [
    { id: 'standings', label: 'Classificação' },
    { id: 'playoffs', label: 'Playoffs', dotColor: playoffsLive ? COLORS.gold : undefined },
    { id: 'leaders', label: 'Líderes' },
    { id: 'allstar', label: 'All-Star', dotColor: hasAllStar ? COLORS.east : undefined },
  ];

  // Compact right-side context for the landscape HubShell top bar; ignored in portrait and desktop.
  const contextLabel = activeTab === 'standings'
    ? (narrow ? `J${gamesPlayed}/${totalGames}` : `Jogo ${gamesPlayed} de ${totalGames}`)
    : activeTab === 'playoffs'
      ? `Temp. ${seasonNumber}`
      : activeTab === 'allstar'
        ? (narrow ? `Temp. ${seasonNumber}` : 'Meio da temporada')
        : null;
  const contextA11y = activeTab === 'standings'
    ? `Jogo ${gamesPlayed} de ${totalGames}`
    : activeTab === 'playoffs'
      ? `Temporada ${seasonNumber}`
      : activeTab === 'allstar'
        ? 'Meio da temporada'
        : undefined;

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
    <HubShell
      tabs={tabs}
      value={activeTab}
      onChange={(id) => onChangeTab(id as LeagueTab)}
      landscapeRight={contextLabel ? (
        <Text
          numberOfLines={1}
          accessibilityLabel={contextA11y}
          style={{
            fontFamily: FONT.cond700,
            fontSize: 12,
            letterSpacing: 1.1,
            color: COLORS.muted,
            textTransform: 'uppercase',
          }}
        >
          {contextLabel}
        </Text>
      ) : undefined}
    >
      {renderBody()}
    </HubShell>
  );
};

export default LeagueHub;
