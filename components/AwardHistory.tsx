import React from 'react';
import { View, Text } from 'react-native';
import { Image } from 'expo-image';
import { Player, SeasonAwardRecord } from '../types';
import { teamsData, getTeamLogoUrl } from '../constants';
import { COLORS, FONT } from '../src/theme/tokens';
import { SectionLabel } from './ui/kit';
import { useLandscape } from './ui/useLandscape';

type PlayerMap = { [key: string]: Player };

const NBA_FALLBACK = 'https://a.espncdn.com/i/teamlogos/nba/500/nba.png';

// Franchise award ledger — every completed season's champion + headline
// winners, newest first.
const AwardHistory: React.FC<{ history: SeasonAwardRecord[]; players: PlayerMap; gold?: boolean }> = ({ history, players, gold }) => {
  const landscape = useLandscape();
  if (!history.length) return null;
  const name = (id?: string) => (id && players[id]?.name) || '—';

  if (landscape) {
    const useGold = !!gold;
    const labelColor = useGold ? COLORS.goldMeta : COLORS.dim;
    const lineColor = useGold ? COLORS.goldLine : COLORS.line;
    return (
      <View style={{ gap: 8 }}>
        <SectionLabel color={useGold ? COLORS.goldMeta : undefined}>Histórico de campeões</SectionLabel>
        <View
          style={{
            backgroundColor: useGold ? COLORS.goldPanel : COLORS.surface,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: lineColor,
            overflow: 'hidden',
          }}
        >
          {[...history].reverse().map((rec, i) => {
            const champ = teamsData.find((t) => t.id === rec.championId);
            return (
              <View
                key={rec.season}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  gap: 6,
                  borderTopWidth: i > 0 ? 1 : 0,
                  borderTopColor: lineColor,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 13, color: labelColor }}>T{rec.season}</Text>
                  {champ ? <Image source={{ uri: getTeamLogoUrl(champ) }} placeholder={{ uri: NBA_FALLBACK }} style={{ width: 22, height: 22 }} contentFit="contain" /> : null}
                  <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, textTransform: 'uppercase' }}>
                    {champ?.name || '—'}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.textSoft }}>
                    <Text style={{ fontFamily: FONT.cond800, color: COLORS.gold }}>MVP </Text>{name(rec.mvp)}
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.textSoft }}>
                    <Text style={{ fontFamily: FONT.cond800, color: labelColor }}>FINAIS </Text>{name(rec.finalsMvp)}
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.textSoft }}>
                    <Text style={{ fontFamily: FONT.cond800, color: labelColor }}>DPOY </Text>{name(rec.dpoy)}
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.textSoft }}>
                    <Text style={{ fontFamily: FONT.cond800, color: labelColor }}>ROY </Text>{name(rec.roy)}
                  </Text>
                  {rec.mip ? (
                    <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.textSoft }}>
                      <Text style={{ fontFamily: FONT.cond800, color: labelColor }}>MIP </Text>{name(rec.mip)}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View className="gap-3">
      <Text className="text-xs font-cond-black text-fg-dim uppercase tracking-[0.3em]">Histórico de campeões</Text>
      <View className="bg-panel rounded-card border border-line overflow-hidden">
        {[...history].reverse().map((rec, i) => {
          const champ = teamsData.find((t) => t.id === rec.championId);
          return (
            <View key={rec.season} className={`p-4 gap-2 ${i > 0 ? 'border-t border-line' : ''}`}>
              <View className="flex-row items-center gap-2.5">
                <Text className="text-xs font-cond-black text-fg-dim">T{rec.season}</Text>
                {champ ? <Image source={{ uri: getTeamLogoUrl(champ) }} placeholder={{ uri: NBA_FALLBACK }} style={{ width: 24, height: 24 }} contentFit="contain" /> : null}
                <Text className="text-sm font-cond-black text-fg uppercase italic tracking-tight flex-1" numberOfLines={1}>{champ?.name || '—'}</Text>
              </View>
              <View className="flex-row flex-wrap gap-x-4 gap-y-1">
                <Text className="text-fg-soft text-xs"><Text className="font-cond-black" style={{ color: COLORS.gold }}>MVP</Text> {name(rec.mvp)}</Text>
                <Text className="text-fg-soft text-xs"><Text className="text-fg-dim font-cond-black">FINAIS</Text> {name(rec.finalsMvp)}</Text>
                <Text className="text-fg-soft text-xs"><Text className="text-fg-dim font-cond-black">DPOY</Text> {name(rec.dpoy)}</Text>
                <Text className="text-fg-soft text-xs"><Text className="text-fg-dim font-cond-black">ROY</Text> {name(rec.roy)}</Text>
                {rec.mip ? <Text className="text-fg-soft text-xs"><Text className="text-fg-dim font-cond-black">MIP</Text> {name(rec.mip)}</Text> : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
};

export default AwardHistory;
