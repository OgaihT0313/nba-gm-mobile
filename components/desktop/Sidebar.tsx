import React from 'react';
import { View, Text, ScrollView } from 'react-native';

import { COLORS, FONT } from '../../src/theme/tokens';
import { useTheme } from '../../src/theme/ThemeProvider';
import { TeamBadge } from '../ui/kit';
import { Ball } from '../BrandLogo';
import { Hover } from './kit';
import type { NavPillar, NavBadges } from '../BottomNav';

// PC Sidebar: the five cohesive pillars laid out as a fixed 232px column,
// matching BottomNav 1:1 with live badges, quick-save access, and a clickable
// franchise card that jumps straight to Meu Time.

interface PillarDef {
  id: NavPillar;
  label: string;
  hint: string;
}

const PILLARS: PillarDef[] = [
  { id: 'simulation', label: 'Temporada', hint: 'Jogos e decisões' },
  { id: 'my-team', label: 'Meu time', hint: 'Elenco, rotação e staff' },
  { id: 'market', label: 'Mercado', hint: 'Trocas, scout, FA e draft' },
  { id: 'league', label: 'Liga', hint: 'Tabela, playoffs e líderes' },
  { id: 'history', label: 'História', hint: 'Prêmios, recordes e legado' },
];

interface SidebarProps {
  activePillar: NavPillar;
  onNavigate: (pillar: NavPillar) => void;
  onHome: () => void;
  badges?: NavBadges;
  teamId: string;
  nickname: string;
  /** "JOGO 50/82", "DRAFT", "AGÊNCIA LIVRE"... */
  caption: string;
  /** The owner's confidence zone color. */
  zoneColor: string;
}

const Sidebar: React.FC<SidebarProps> = ({
  activePillar,
  onNavigate,
  onHome,
  badges,
  teamId,
  nickname,
  caption,
  zoneColor,
}) => {
  const { accent } = useTheme();

  const badgeOf = (id: NavPillar): { count?: number; dot?: string } => {
    if (!badges) return {};
    if (id === 'simulation') return { dot: badges.attentionDot };
    if (id === 'market') return { count: badges.offersCount, dot: badges.marketDot };
    if (id === 'league') return { dot: badges.leagueDot };
    if (id === 'history') return { dot: badges.historyDot };
    return {};
  };

  return (
    <View style={{ width: 232, flexShrink: 0, backgroundColor: COLORS.navBg, borderRightWidth: 1, borderRightColor: COLORS.line }}>
      {/* BrandLogo at 0.48 — clicking returns to Home / Save slots */}
      <Hover onPress={onHome} hoverStyle={{ opacity: 0.85 }} accessibilityLabel="Voltar ao início" style={{ paddingTop: 28, paddingHorizontal: 24, paddingBottom: 24 }}>
        <View style={{ flexDirection: 'row', gap: 2 }}>
          <View style={{ width: 15, height: 3, backgroundColor: COLORS.west }} />
          <View style={{ width: 15, height: 3, backgroundColor: COLORS.east }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 7 }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 46, lineHeight: 40, letterSpacing: -0.46, color: COLORS.text }}>NBA</Text>
          <Ball size={34} />
        </View>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 12.5, lineHeight: 12.5, letterSpacing: 4.5, color: COLORS.text, marginTop: 5 }}>MANAGER</Text>
      </Hover>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, gap: 4 }}>
        {PILLARS.map((item) => {
          const active = activePillar === item.id;
          const { count, dot } = badgeOf(item.id);
          return (
            <Hover
              key={item.id}
              onPress={() => onNavigate(item.id)}
              selected={active}
              accessibilityLabel={item.label}
              hoverStyle={{ backgroundColor: COLORS.surface }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: active ? COLORS.surface : 'transparent',
              }}
            >
              <View style={{ width: 3, height: 24, borderRadius: 2, backgroundColor: active ? accent.primary : 'transparent' }} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 16, letterSpacing: 1.2, color: active ? COLORS.text : COLORS.dim, textTransform: 'uppercase' }}>
                  {item.label}
                </Text>
                <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 11.5, color: active ? COLORS.muted : COLORS.faint }}>
                  {item.hint}
                </Text>
              </View>
              {count && count > 0 ? (
                <View
                  style={{
                    minWidth: 20,
                    height: 20,
                    borderRadius: 10,
                    paddingHorizontal: 6,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: accent.primary,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 11, color: '#ffffff' }}>{count}</Text>
                </View>
              ) : dot ? (
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} />
              ) : null}
            </Hover>
          );
        })}
      </ScrollView>

      <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
        <Hover
          onPress={onHome}
          accessibilityLabel="Início e saves"
          hoverStyle={{ backgroundColor: COLORS.surface }}
          style={{
            height: 36,
            paddingHorizontal: 12,
            borderRadius: 10,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: 12.5, letterSpacing: 1.2, color: COLORS.muted, textTransform: 'uppercase' }}>
            ‹ Início · Saves
          </Text>
        </Hover>

        <Hover
          onPress={() => onNavigate('my-team')}
          accessibilityLabel={`Abrir ${nickname}`}
          hoverStyle={{ backgroundColor: COLORS.surface2 }}
          style={{
            backgroundColor: COLORS.surface,
            borderRadius: 14,
            padding: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <TeamBadge teamId={teamId} width={34} height={22} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond600, fontSize: 16, lineHeight: 17.6, color: COLORS.text }}>{nickname}</Text>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.3, color: COLORS.muted, textTransform: 'uppercase' }}>{caption}</Text>
          </View>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: zoneColor }} />
        </Hover>
      </View>
    </View>
  );
};

export default Sidebar;
