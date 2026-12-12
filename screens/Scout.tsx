import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, FlatList, TextInput, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Player, Team } from '../types';
import { getPlayerPositions, formatPositions, tricodeOf } from '../constants';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, ovrColor } from '../src/theme/tokens';
import { TabHeader, BodyText, Name, PlayerFace } from '../components/ui/kit';
import { useInHub } from '../components/ui/HubTabs';
import PlayerDetailModal from '../components/PlayerDetailModal';
import ScoutAdvisor from '../components/ScoutAdvisor';
import { useDesktop } from '../components/desktop/useDesktop';
import { useWatchList } from '../components/WatchListContext';
import { DTitle, DTh, Hover, PAGE_X, PAGE_Y } from '../components/desktop/kit';

// Kept on FlatList rather than moved to <Screen>: this list is every player in
// the league (~530 rows), and the virtualisation is the reason it scrolls at
// all. The hero band is painted behind it manually so the screen still opens
// the way every other one does.

interface ScoutProps {
  players: { [key: string]: Player };
  teams: Team[];
  userTeamId: string;
  /** Opened as "Buscar jogador": the cursor starts in the search box. */
  autoFocusSearch?: boolean;
}

const POSITION_FILTERS = [
  { id: 'TODOS', label: 'Todos' }, { id: 'PG', label: 'PG' }, { id: 'SG', label: 'SG' },
  { id: 'SF', label: 'SF' }, { id: 'PF', label: 'PF' }, { id: 'C', label: 'C' },
];
// Each row's "no filter" chip is labelled "Todas/Todos", never with the row's
// own name: labelling it "Idade" made the active chip read as a section header
// that happened to be highlighted, so the row looked like a title rather than a
// choice. The row name lives in the mono label above it instead.
const AGE_FILTERS = [
  { id: 'TODOS', label: 'Todas' }, { id: '<25', label: '<25' }, { id: '25-30', label: '25-30' }, { id: '30+', label: '30+' },
];
const OVR_FILTERS = [
  { id: 'TODOS', label: 'Todos' }, { id: '90+', label: '90+' }, { id: '80-89', label: '80-89' },
  { id: '70-79', label: '70-79' }, { id: '<70', label: '<70' },
];

const matchesAge = (age: number, f: string) =>
  f === '<25' ? age < 25 : f === '25-30' ? age >= 25 && age <= 30 : f === '30+' ? age > 30 : true;
const matchesOvr = (ovr: number, f: string) =>
  f === '90+' ? ovr >= 90 : f === '80-89' ? ovr >= 80 && ovr <= 89 : f === '70-79' ? ovr >= 70 && ovr <= 79 : f === '<70' ? ovr < 70 : true;

// Combining-diacritics range, written as escapes so the source stays ASCII.
const DIACRITICS = /[̀-ͯ]/g;

// Accent-insensitive so "jokic" finds "Jokić" — half the league's names carry
// diacritics the user won't type on a phone keyboard.
const normalize = (s: string) => s.normalize('NFD').replace(DIACRITICS, '').toLowerCase();

const Scout: React.FC<ScoutProps> = ({ players, teams, userTeamId, autoFocusSearch }) => {
  const insets = useSafeAreaInsets();
  const inHub = useInHub();
  const topInset = inHub ? 0 : insets.top;
  const desktop = useDesktop();
  const [query, setQuery] = useState('');
  const [posFilter, setPosFilter] = useState('TODOS');
  // "Observados": only the watch list (which may hold a retired name too).
  const [listFilter, setListFilter] = useState('TODOS');
  const watchList = useWatchList();
  const watchedCount = watchList?.watched.size ?? 0;
  const LIST_FILTERS = [{ id: 'TODOS', label: 'Todos' }, { id: 'OBS', label: `Observados (${watchedCount})` }];
  const [ageFilter, setAgeFilter] = useState('TODOS');
  const [ovrFilter, setOvrFilter] = useState('TODOS');
  const [selected, setSelected] = useState<Player | null>(null);
  // Phone: the four filter lines fold behind one button, so the list starts
  // above the fold. They open on their own while any of them is set.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = [listFilter, posFilter, ageFilter, ovrFilter].filter((f) => f !== 'TODOS').length;

  const userTeam = teams.find((t) => t.id === userTeamId);

  const teamByPlayerId = useMemo(() => {
    const map = new Map<string, Team>();
    teams.forEach((t) => t.roster.forEach((pId) => map.set(pId, t)));
    return map;
  }, [teams]);

  // An undrafted prospect's real rating is still under scouting fog — this
  // screen would hand it over for free, so it's excluded from the list AND
  // from the headline count.
  const visible = (p: Player) => !p.prospect;

  // Active players only: the retired are kept in `players` for the records.
  const activeCount = useMemo(
    () => (Object.values(players) as Player[]).filter((p) => visible(p) && !p.retired).length,
    [players],
  );

  const results = useMemo(() => {
    const q = normalize(query.trim());
    return (Object.entries(players) as [string, Player][])
      .filter(([, p]) => visible(p))
      // A retired player shows up only when searched by name -- this is the
      // league's scouting list, and he used to sit in it as a free agent.
      .filter(([, p]) => !p.retired || q !== '' || listFilter === 'OBS')
      .filter(([, p]) => listFilter !== 'OBS' || !!watchList?.watched.has(p.id))
      .filter(([, p]) => q === '' || normalize(p.name).includes(q))
      .filter(([, p]) => posFilter === 'TODOS' || getPlayerPositions(p).includes(posFilter))
      .filter(([, p]) => matchesAge(p.age, ageFilter))
      .filter(([, p]) => matchesOvr(p.ovr, ovrFilter))
      .sort(([, a], [, b]) => b.ovr - a.ovr)
      .map(([id, p]) => ({ ...p, id, team: teamByPlayerId.get(id) }));
  }, [players, query, posFilter, ageFilter, ovrFilter, teamByPlayerId, listFilter, watchList]);

  const searchBox = (
    <View className="flex-row items-center" style={{ height: 46, borderRadius: 12, backgroundColor: COLORS.surface, paddingHorizontal: 14, gap: 8 }}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Buscar jogador…"
        placeholderTextColor={COLORS.faint}
        autoCorrect={false}
        autoCapitalize="none"
        autoFocus={autoFocusSearch}
        style={{ flex: 1, fontFamily: FONT.body500, fontSize: 15, color: COLORS.text, paddingVertical: 10, outlineStyle: 'none' } as object}
      />
      {query.length > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Limpar busca" onPress={() => setQuery('')} hitSlop={8}>
          <Text style={{ color: COLORS.dim, fontSize: 18 }}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );

  // PC: filters and the advisor (always open) in a 340px column; the league
  // as a real table on the right.
  if (desktop) {
    const th = (label: string, width?: number, align: 'left' | 'right' = 'left') => <DTh width={width} flex={width ? undefined : 1} align={align}>{label}</DTh>;
    return (
      <View style={{ flex: 1, backgroundColor: COLORS.bg, paddingTop: PAGE_Y, paddingHorizontal: PAGE_X }}>
        <DTitle title="Scout" />
        <BodyText size={15} style={{ marginTop: 6 }}>Olho na liga · {activeCount} jogadores</BodyText>
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 24, marginTop: 20 }}>
          <ScrollView style={{ width: 340, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 28 }}>
            {searchBox}
            <View style={{ gap: 7 }}>
              <FilterLine label="Lista" items={LIST_FILTERS} value={listFilter} onChange={setListFilter} />
              <FilterLine label="Posição" items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />
              <FilterLine label="Idade" items={AGE_FILTERS} value={ageFilter} onChange={setAgeFilter} />
              <FilterLine label="Overall" items={OVR_FILTERS} value={ovrFilter} onChange={setOvrFilter} />
            </View>
            {userTeam ? <ScoutAdvisor userTeam={userTeam} teams={teams} players={players} onSelectPlayer={setSelected} alwaysOpen /> : null}
          </ScrollView>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View className="flex-row items-center" style={{ height: 30, gap: 12, borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingHorizontal: 8 }}>
              {th(`${results.length} ${results.length === 1 ? 'jogador' : 'jogadores'}`)}{th('Time', 70)}{th('Pos', 70)}{th('Idade', 56)}{th('Salário', 80)}{th('OVR', 40, 'right')}
            </View>
            <FlatList
              data={results}
              keyExtractor={(item) => item.id}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 28 }}
              initialNumToRender={20}
              windowSize={10}
              renderItem={({ item }) => (
                <Hover
                  onPress={() => setSelected(item)}
                  hoverStyle={{ backgroundColor: COLORS.surface }}
                  style={{ flexDirection: 'row', alignItems: 'center', height: 54, gap: 12, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}
                >
                  <View className="flex-row items-center" style={{ flex: 1, minWidth: 0, gap: 12 }}>
                    <PlayerFace player={item} teamId={item.team?.id} size={36} />
                    <Name size={16} style={{ flex: 1 }}>{item.name}</Name>
                  </View>
                  <Text style={{ width: 70, fontFamily: FONT.cond700, fontSize: 14, color: item.team ? COLORS.textSoft : item.retired ? COLORS.dim : COLORS.good }}>
                    {item.team ? tricodeOf(item.team.id) : item.retired ? 'APOS.' : 'LIVRE'}
                  </Text>
                  <Text numberOfLines={1} style={{ width: 70, fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>{formatPositions(item)}</Text>
                  <Text style={{ width: 56, fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>{item.age}</Text>
                  <Text style={{ width: 80, fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>{money(item.salary)}</Text>
                  <Text style={{ width: 40, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 22, color: ovrColor(item.ovr) }}>{item.ovr}</Text>
                </Hover>
              )}
              ListEmptyComponent={<BodyText color={COLORS.dim} style={{ paddingTop: 12 }}>Nenhum jogador encontrado.</BodyText>}
            />
          </View>
        </View>
        {selected ? <PlayerDetailModal player={selected} teamId={teamByPlayerId.get(selected.id)?.id} onClose={() => setSelected(null)} /> : null}
      </View>
    );
  }

  const header = (
    <View style={{ paddingTop: topInset }}>
      <TabHeader eyebrow={`Olho na liga · ${activeCount} jogadores`} title="Busque qualquer jogador" />

      <View style={{ paddingHorizontal: LAYOUT.gutter, marginTop: SPACE.sm, gap: SPACE.xs }}>
        <View className="flex-row" style={{ gap: SPACE.xs }}>
          <View style={{ flex: 1 }}>{searchBox}</View>
          <Pressable
            accessibilityRole="button"
            aria-expanded={filtersOpen}
            accessibilityLabel={activeFilters ? `Filtros, ${activeFilters} ativos` : 'Filtros'}
            onPress={() => setFiltersOpen((o) => !o)}
            className="flex-row items-center active:opacity-75"
            style={{ gap: 6, paddingHorizontal: 14, minHeight: LAYOUT.touch, borderRadius: 12, backgroundColor: activeFilters ? COLORS.ctaFill : COLORS.surface2 }}
          >
            <Text style={[TYPE.label, { color: activeFilters ? COLORS.ctaInk : COLORS.text }]}>
              Filtros{activeFilters ? ` · ${activeFilters}` : ''}
            </Text>
            <Text style={{ fontSize: 10, color: activeFilters ? COLORS.ctaInk : COLORS.muted }}>{filtersOpen ? '▲' : '▼'}</Text>
          </Pressable>
        </View>

        {filtersOpen ? (
          <View style={{ gap: 7 }}>
            <FilterLine label="Lista" items={LIST_FILTERS} value={listFilter} onChange={setListFilter} />
            <FilterLine label="Posição" items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />
            <FilterLine label="Idade" items={AGE_FILTERS} value={ageFilter} onChange={setAgeFilter} />
            <FilterLine label="Overall" items={OVR_FILTERS} value={ovrFilter} onChange={setOvrFilter} />
          </View>
        ) : null}

        {userTeam ? <ScoutAdvisor userTeam={userTeam} teams={teams} players={players} onSelectPlayer={setSelected} /> : null}

        <View className="flex-row justify-between" style={{ paddingTop: SPACE.xxs, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: COLORS.line }}>
          <Text style={[TYPE.label, { color: COLORS.muted }]}>
            {results.length} {results.length === 1 ? 'jogador' : 'jogadores'}
          </Text>
          <Text style={[TYPE.label, { color: COLORS.muted }]}>Idade · salário · OVR</Text>
        </View>
      </View>
    </View>
  );

  return (
    <View className="flex-1" style={{ backgroundColor: COLORS.bg }}>
      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 24 }}
        initialNumToRender={14}
        windowSize={8}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelected(item)}
            className="flex-row items-center active:opacity-75"
            style={{ minHeight: 56, gap: 10, marginHorizontal: LAYOUT.gutter, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft }}
          >
            <PlayerFace player={item} teamId={item.team?.id} size={36} />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Name size={15.5}>{item.name}</Name>
              <Text style={{ fontFamily: FONT.body500, fontSize: 12.5, color: COLORS.dim }}>
                {formatPositions(item)} ·{' '}
                {item.team
                  ? <Text style={{ fontFamily: FONT.cond700, color: COLORS.textSoft }}>{tricodeOf(item.team.id)}</Text>
                  : item.retired
                    ? <Text style={{ fontFamily: FONT.cond700, color: COLORS.dim }}>APOSENTADO</Text>
                    : <Text style={{ fontFamily: FONT.cond700, color: COLORS.good }}>LIVRE</Text>}
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.cond600, fontSize: 13.5, color: COLORS.muted }}>{item.age}a · {money(item.salary)}</Text>
            <Text style={{ width: 28, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 20, color: ovrColor(item.ovr) }}>{item.ovr}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<BodyText color={COLORS.dim} style={{ paddingHorizontal: 20, paddingTop: 10 }}>Nenhum jogador encontrado.</BodyText>}
      />

      {selected ? <PlayerDetailModal player={selected} teamId={teamByPlayerId.get(selected.id)?.id} onClose={() => setSelected(null)} /> : null}
    </View>
  );
};

const money = (v: number) => `$${(v / 1_000_000).toFixed(1)}M`;

/** One filter line: label on the left, the chips in a row. */
const FilterLine: React.FC<{
  label: string;
  items: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}> = ({ label, items, value, onChange }) => (
  <View className="flex-row items-center" style={{ gap: 6 }}>
    <Text style={{ width: 58, fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.4, color: COLORS.dim, textTransform: 'uppercase' }}>{label}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {items.map((it) => {
        const on = it.id === value;
        return (
          <Pressable
            key={it.id}
            accessibilityRole="tab"
            aria-selected={on}
            onPress={() => onChange(it.id)}
            className="active:opacity-75"
            style={{ height: 32, paddingHorizontal: 11, borderRadius: 9, justifyContent: 'center', backgroundColor: on ? COLORS.ctaFill : COLORS.surface2 }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 12.5, color: on ? COLORS.ctaInk : COLORS.muted, textTransform: 'uppercase' }}>{it.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  </View>
);

export default Scout;
