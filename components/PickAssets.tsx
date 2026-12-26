import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Team, DraftPickAsset } from '../types';
import { picksOf } from '../constants';
import { projectedPickSlot } from '../services/draftService';
import { COLORS, FONT, LAYOUT, TYPE } from '../src/theme/tokens';
import { useLandscape } from './ui/useLandscape';

// A team's draft-pick inventory. The number that matters isn't the pick itself
// but where it would land TODAY (projectedPickSlot): a rebuilding team's future
// first is a lottery ticket, a contender's is the 28th pick. Own picks read
// plainly; acquired ones lead with the team whose record decides the slot.

// Palette colors (read at render), so they hold up in the light mode too.
const slotTint = (slot: number) =>
  slot <= 3 ? { label: 'Loteria alta', color: COLORS.good }
    : slot <= 13 ? { label: 'Loteria', color: COLORS.info }
      : slot <= 22 ? { label: 'Meio', color: COLORS.warn }
        : { label: 'Fim', color: COLORS.dim };

export const PickChip: React.FC<{
  pick: DraftPickAsset;
  teams: Team[];
  ownerTeamId: string;
  currentDraft: number;
  onPress?: () => void;
  selected?: boolean;
  accent?: string;
  right?: React.ReactNode;
}> = ({ pick, teams, ownerTeamId, currentDraft, onPress, selected, accent, right }) => {
  const landscape = useLandscape();
  const slot = projectedPickSlot(pick.originalTeamId, teams);
  const tint = slotTint(slot + 1);
  const origin = teams.find((t) => t.id === pick.originalTeamId);
  const own = pick.originalTeamId === ownerTeamId;
  const yearsOut = pick.draft - currentDraft;

  if (landscape) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        disabled={!onPress}
        className="active:opacity-75"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: LAYOUT.touch,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 12,
          borderWidth: 1,
          backgroundColor: selected && accent ? `${accent}33` : COLORS.surface2,
          borderColor: selected && accent ? accent : COLORS.line,
        }}
      >
        <View style={{ alignItems: 'center', width: 46 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 15, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
            #{slot + 1}
          </Text>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, textTransform: 'uppercase', color: tint.color }}>
            proj.
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>
            {own ? 'Sua 1ª rodada' : `1ª rodada do ${origin?.name ?? pick.originalTeamId}`}
          </Text>
          <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.muted }}>
            {yearsOut <= 0 ? 'este draft' : yearsOut === 1 ? 'próximo draft' : `em ${yearsOut} drafts`}
            {' · '}{tint.label}
            {pick.protection ? ` · top ${pick.protection} protegido` : ''}
          </Text>
        </View>
        {right}
      </Pressable>
    );
  }

  return (
    <Pressable accessibilityRole="button"
      onPress={onPress}
      disabled={!onPress}
      className={`flex-row items-center gap-2.5 px-3 py-2 rounded-xl border ${selected ? '' : 'bg-sunken border-line'}`}
      style={selected && accent ? { backgroundColor: `${accent}33`, borderColor: accent } : undefined}
    >
      <View className="items-center w-11">
        <Text className="text-[11px] font-mono-bold text-fg">#{slot + 1}</Text>
        <Text className="text-[7px] font-cond-black uppercase tracking-widest" style={{ color: tint.color }}>proj.</Text>
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-[11px] font-cond text-fg" numberOfLines={1}>
          {own ? 'Sua 1ª rodada' : `1ª rodada do ${origin?.name ?? pick.originalTeamId}`}
        </Text>
        <Text className="text-[9px] font-cond text-fg-dim" numberOfLines={1}>
          {yearsOut <= 0 ? 'este draft' : yearsOut === 1 ? 'próximo draft' : `em ${yearsOut} drafts`}
          {' · '}{tint.label}
          {pick.protection ? ` · top ${pick.protection} protegido` : ''}
        </Text>
      </View>
      {right}
    </Pressable>
  );
};

// Read-only inventory panel (My Team, Team Detail).
const PickAssets: React.FC<{
  team: Team;
  teams: Team[];
  currentDraft: number;
  title?: string;
}> = ({ team, teams, currentDraft, title = 'Picks de draft' }) => {
  const landscape = useLandscape();
  const picks = [...picksOf(team)].sort((a, b) => a.draft - b.draft);
  if (landscape) {
    return (
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[TYPE.label, { color: COLORS.muted }]}>{title}</Text>
          <Text style={[TYPE.label, { color: COLORS.muted }]}>{picks.length}</Text>
        </View>
        {picks.length === 0 ? (
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.dim }}>
            Nenhum pick em mão — todos foram trocados.
          </Text>
        ) : (
          picks.map((p) => (
            <PickChip key={p.id} pick={p} teams={teams} ownerTeamId={team.id} currentDraft={currentDraft} />
          ))
        )}
      </View>
    );
  }
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-xs font-cond-black text-fg-dim uppercase tracking-[0.3em]">{title}</Text>
        <Text className="text-[10px] font-mono-bold text-fg-dim">{picks.length}</Text>
      </View>
      {picks.length === 0 ? (
        <Text className="text-[11px] text-fg-dim italic">
          Nenhum pick em mão — todos foram trocados.
        </Text>
      ) : (
        picks.map((p) => (
          <PickChip key={p.id} pick={p} teams={teams} ownerTeamId={team.id} currentDraft={currentDraft} />
        ))
      )}
    </View>
  );
};

export default PickAssets;
