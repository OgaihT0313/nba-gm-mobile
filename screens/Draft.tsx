import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, FlatList, useWindowDimensions } from 'react-native';

import { SeasonState, ScoutReport } from '../types';
import { formatPositions, getTeamAccent, playerLastName, tricodeOf } from '../constants';
import { consensusValue, draftVerdict, PROJECTION_FLOOR, PROJECTION_CEIL } from '../services/draftService';
import { scoutBudgetFor, NEUTRAL_RATING, TRAITS } from '../services/staffService';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, withAlpha } from '../src/theme/tokens';
import Screen, { Body } from '../components/ui/Screen';
import {
  Panel, MonoLabel, CtaButton, GhostButton, FilterRow, SectionLabel, Tag, TeamBadge, BodyText, Name, Dock, Well,
} from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DStep, DTitle, Cols, Col } from '../components/desktop/kit';
import { seasonStartYearOf } from '../src/eraYear';

// Design 3c ("Transmissão"). Nobody knows what these kids become: the number is
// a projection, not the truth. The prospect in focus gets the 60-99 rail with
// his projected range lit on it; every row on the board carries a mini rail, so
// the uncertain ones — where the steals and the busts live — read at a glance.
// Scouting narrows a range, and the scouting budget is the real constraint.

interface DraftProps {
  season: SeasonState;
  onPick: (playerId: string) => void;
  onAutoPick: () => void;
  onFinish: () => void;
  onScout: (playerId: string) => void;
}

const POSITION_FILTERS = [
  { id: 'TODOS', label: 'Todos' }, { id: 'PG', label: 'PG' }, { id: 'SG', label: 'SG' },
  { id: 'SF', label: 'SF' }, { id: 'PF', label: 'PF' }, { id: 'C', label: 'C' },
];

const RAIL_MIN = PROJECTION_FLOOR;
const RAIL_MAX = PROJECTION_CEIL;

const CONFIDENCE = (u: number) =>
  u === 0 ? { label: 'Definido', color: COLORS.good }
    : u <= 3 ? { label: 'Confiável', color: COLORS.good }
      : u <= 6 ? { label: 'Incerto', color: COLORS.warn }
        : { label: 'Nebuloso', color: COLORS.bad };

const lo = (r: ScoutReport) => Math.max(PROJECTION_FLOOR, r.estimate - r.uncertainty);
const hi = (r: ScoutReport) => Math.min(PROJECTION_CEIL, r.estimate + r.uncertainty);
const bandText = (r: ScoutReport) => (r.uncertainty === 0 ? `${r.estimate}` : `${lo(r)}–${hi(r)}`);
const pct = (v: number) => Math.max(0, Math.min(1, (v - RAIL_MIN) / (RAIL_MAX - RAIL_MIN)));

/** The 60→99 rail, gridded every 10, with the projected range lit on it. */
const ProjectionRail: React.FC<{ report: ScoutReport; tickSize?: number }> = ({ report, tickSize = 11 }) => {
  const conf = CONFIDENCE(report.uncertainty);
  const l = pct(lo(report));
  const w = Math.max(0.025, pct(hi(report)) - l);
  const ticks = [70, 80, 90];
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 16, borderRadius: 4, backgroundColor: COLORS.surface2 }}>
        {ticks.map((t) => (
          <View key={t} style={{ position: 'absolute', left: `${pct(t) * 100}%`, top: 0, bottom: 0, width: 1, backgroundColor: COLORS.line }} />
        ))}
        <View
          style={{
            position: 'absolute', left: `${l * 100}%`, width: `${w * 100}%`, top: 0, bottom: 0, borderRadius: 4,
            backgroundColor: withAlpha(conf.color, 0.35), borderWidth: 1, borderColor: conf.color,
          }}
        />
      </View>
      <View className="flex-row justify-between">
        {[RAIL_MIN, 70, 80, 90, RAIL_MAX].map((t) => (
          <Text key={t} style={{ fontFamily: FONT.cond600, fontSize: tickSize, color: COLORS.faint }}>{t}</Text>
        ))}
      </View>
    </View>
  );
};

/** The board's mini rail: green when tight, warn when loose, grey when it is anyone's guess. */
const MiniRail: React.FC<{ report?: ScoutReport }> = ({ report }) => {
  if (!report) return <View style={{ flex: 1, height: 8, borderRadius: 3, backgroundColor: COLORS.surface2 }} />;
  const width = hi(report) - lo(report);
  const color = width <= 8 ? COLORS.good : width <= 14 ? COLORS.warn : '#4A4950';
  const l = pct(lo(report));
  return (
    <View style={{ flex: 1, height: 8, borderRadius: 3, backgroundColor: COLORS.surface2 }}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, borderRadius: 3, left: `${l * 100}%`, width: `${Math.max(0.03, pct(hi(report)) - l) * 100}%`, backgroundColor: color }} />
    </View>
  );
};

const Draft: React.FC<DraftProps> = ({ season, onPick, onAutoPick, onFinish, onScout }) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const [posFilter, setPosFilter] = useState('TODOS');
  const [focusId, setFocusId] = useState<string | null>(null);
  const { teams, players, userTeamId, draft } = season;
  const userTeam = teams.find((t) => t.id === userTeamId);

  const available = useMemo(
    () =>
      draft
        ? draft.available
            .map((id) => players[id])
            .filter(Boolean)
            .sort((a, b) => consensusValue(draft.reports[b.id]) - consensusValue(draft.reports[a.id]))
        : [],
    [draft, players],
  );

  if (!draft || !userTeam) return null;

  const onClockSlot = draft.complete ? null : draft.order[draft.picks.length];
  const userOnClock = onClockSlot?.teamId === userTeamId;
  const overallPick = draft.picks.length + 1;
  // The user's next slot on the board, and how far away it is.
  const nextUserIndex = draft.order.findIndex((slot, i) => i >= draft.picks.length && slot.teamId === userTeamId);
  const picksAway = nextUserIndex === -1 ? -1 : nextUserIndex - draft.picks.length;

  const filtered = posFilter === 'TODOS'
    ? available
    : available.filter((p) => (p.positions || [p.pos]).includes(posFilter));

  const focus = filtered.find((p) => p.id === focusId) ?? filtered[0];
  const focusReport = focus ? draft.reports[focus.id] : undefined;
  const focusRank = focus ? available.findIndex((p) => p.id === focus.id) + 1 : 0;
  const conf = CONFIDENCE(focusReport?.uncertainty ?? 9);

  const queue = draft.order
    .map((slot, i) => ({ slot, number: i + 1 }))
    .slice(Math.max(0, draft.picks.length - 2), draft.picks.length + 4);

  const subtitle = draft.complete
    ? `Encerrado · ${draft.picks.length} recrutas selecionados`
    : userOnClock
      ? `Sua vez · ${overallPick}ª escolha`
      : nextUserIndex === -1
        ? 'Você não tem mais escolhas neste draft'
        : `Você escolhe na ${nextUserIndex + 1}ª · faltam ${picksAway}`;

  // Who is on the clock, and who's next.
  const queueChips = (
    <>
      <View className="flex-row flex-wrap" style={{ gap: 5 }}>
        {queue.map(({ slot, number }) => {
          const onClock = number === overallPick;
          const mine = slot.teamId === userTeamId;
          return (
            <View
              key={number}
              className="flex-row items-center"
              style={{
                gap: 5, paddingHorizontal: 8, height: 28, borderRadius: 8,
                backgroundColor: onClock ? COLORS.ctaFill : COLORS.surface2,
                borderWidth: mine && !onClock ? 1 : 0, borderColor: getTeamAccent(userTeamId).primary,
                opacity: number < overallPick ? 0.45 : 1,
              }}
            >
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, color: onClock ? COLORS.ctaInk : COLORS.muted }}>{number}</Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 12, color: onClock ? COLORS.ctaInk : COLORS.text }}>{tricodeOf(slot.teamId)}</Text>
            </View>
          );
        })}
      </View>
    </>
  );

  // The prospect under the microscope.
  const focusCard = (
    <>
      {focus ? (
        <Panel padding={16} radius={20} style={{ gap: 12 }}>
          <View className="flex-row justify-between items-start" style={{ gap: 10 }}>
            <View style={{ flex: 1, gap: 3 }}>
              <MonoLabel size={9}>#{focusRank} no board · {formatPositions(focus)} · {focus.age} anos</MonoLabel>
              <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: 28, lineHeight: 28, color: COLORS.text, textTransform: 'uppercase' }}>{focus.name}</Text>
              <BodyText size={13}>
                Potencial {focusReport?.potentialGuess ?? '?'}{focusReport?.potentialKnown ? '' : '?'}
              </BodyText>
            </View>
            <Tag color={conf.color}>{conf.label}</Tag>
          </View>

          {focusReport ? (
            <View style={{ gap: 6 }}>
              <View className="flex-row justify-between items-baseline">
                <MonoLabel size={9}>Projeção</MonoLabel>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>{bandText(focusReport)}</Text>
              </View>
              <ProjectionRail report={focusReport} />
            </View>
          ) : null}

          {focusReport?.notes.length ? (
            <Well style={{ gap: 3 }}>
              {focusReport.notes.map((n, i) => (
                <BodyText key={i} size={12.5} color={COLORS.textSoft}>“{n}”</BodyText>
              ))}
            </Well>
          ) : (
            <BodyText size={12.5} color={COLORS.dim}>Nenhum olheiro foi vê-lo ainda. A faixa é o palpite do consenso.</BodyText>
          )}

          <View className="flex-row" style={{ gap: 8 }}>
            <GhostButton
              label={focusReport?.potentialKnown ? 'Avaliado ✓' : draft.scoutBudget <= 0 ? 'Sem olheiros' : 'Observar (–1)'}
              // Pin the focus first: scouting moves his projected range,
              // the board re-sorts, and an unpinned focus (board #1)
              // would jump to someone else right under the Escolher button.
              onPress={() => { setFocusId(focus.id); onScout(focus.id); }}
              disabled={draft.scoutBudget <= 0 || !!focusReport?.potentialKnown}
              style={{ flex: 1 }}
            />
            <CtaButton
              label={userOnClock ? `Escolher ${playerLastName(focus.name)}` : 'Aguarde a vez'}
              onPress={() => onPick(focus.id)}
              disabled={!userOnClock}
              size={16}
              style={{ flex: 1.3, minHeight: 46 }}
            />
          </View>
        </Panel>
      ) : (
        <BodyText color={COLORS.dim}>Nenhum recruta nessa posição.</BodyText>
      )}
    </>
  );

  // The board.
  const boardList = (
    <>
      <View>
        <SectionLabel>Board da liga · {available.length}</SectionLabel>
        <View style={{ marginTop: 4 }}>
          {filtered.map((p) => {
            const r = draft.reports[p.id];
            const on = p.id === focus?.id;
            const row = (
              <Pressable
                key={p.id}
                accessibilityRole="button"
                aria-expanded={on}
                onPress={() => setFocusId(p.id)}
                className="flex-row items-center active:opacity-75"
                style={{ minHeight: 50, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft, backgroundColor: on ? COLORS.surface : 'transparent' }}
              >
                <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 14, color: COLORS.dim }}>
                  {available.findIndex((x) => x.id === p.id) + 1}
                </Text>
                <View style={{ width: desktop ? 220 : 128, minWidth: 0, gap: 1 }}>
                  <Name size={15.5}>{p.name}</Name>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>{formatPositions(p)} · {p.age}a</Text>
                </View>
                <MiniRail report={r} />
                <Text style={{ width: 46, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 14, color: COLORS.textSoft }}>{r ? bandText(r) : '—'}</Text>
              </Pressable>
            );
            // Phone: the prospect opens inside the board, under his own row,
            // so the board starts above the fold instead of under a big card.
            return !desktop && on ? <View key={p.id} style={{ gap: SPACE.xs, paddingBottom: SPACE.xs }}>{row}{focusCard}</View> : row;
          })}
        </View>
      </View>
    </>
  );

  // The picks so far.
  const picksList = (
    <>
      <View>
        <SectionLabel>Escolhas · {draft.picks.length}/{draft.order.length}</SectionLabel>
        <View style={{ marginTop: 4 }}>
          {[...draft.picks].reverse().map((pick) => {
            const p = players[pick.playerId];
            const mine = pick.teamId === userTeamId;
            const surprise = p?.draftInfo ? draftVerdict(p.ovr, p.draftInfo.projected, p.draftInfo.band) : null;
            return (
              <View
                key={pick.pick}
                className="flex-row items-center"
                style={{
                  height: 46, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORS.lineSoft,
                  backgroundColor: mine ? withAlpha(getTeamAccent(userTeamId).primary, 0.14) : 'transparent',
                }}
              >
                <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 14, color: COLORS.dim }}>{pick.pick}</Text>
                <TeamBadge teamId={pick.teamId} width={34} height={20} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Name size={14.5}>{p?.name}</Name>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 11.5, color: COLORS.dim }}>
                    {p ? formatPositions(p) : ''}{p?.draftInfo ? ` · proj. ${p.draftInfo.projected}` : ''}{pick.viaTeamId ? ` · via ${tricodeOf(pick.viaTeamId)}` : ''}
                  </Text>
                </View>
                {surprise === 'steal' ? <Tag color={COLORS.good}>Achado</Tag> : surprise === 'bust' ? <Tag color={COLORS.bad}>Furada</Tag> : null}
                <Text style={{ width: 28, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text }}>{p?.ovr}</Text>
              </View>
            );
          })}
          {draft.picks.length === 0 ? <BodyText color={COLORS.dim} style={{ paddingVertical: 10 }}>O draft ainda não começou.</BodyText> : null}
        </View>
      </View>
    </>
  );

  // PC: the queue and the scouting budget up top; the board on the left, the
  // prospect in focus and the picks so far in a 460px column.
  if (desktop) {
    return (
      <DPage
        footer={
          <DDock note={subtitle}>
            {draft.complete ? (
              <DCta label="Agência livre" sub="Próxima fase" onPress={onFinish} />
            ) : (
              <DStep label="Deixar o staff escolher" onPress={onAutoPick} disabled={!userOnClock} width={300} />
            )}
          </DDock>
        }
      >
        <DTitle
          title={`Draft de ${seasonStartYearOf(season)}`}
          right={
            !draft.complete ? (
              <View className="flex-row items-end" style={{ gap: 24 }}>
                {queueChips}
                <View className="items-end">
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 36, lineHeight: 36, color: draft.scoutBudget > 0 ? COLORS.text : COLORS.bad }}>{draft.scoutBudget}</Text>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.muted }}>RELATÓRIOS</Text>
                </View>
              </View>
            ) : undefined
          }
        />
        <BodyText size={15} style={{ marginTop: 6 }}>{subtitle}</BodyText>
        <Cols style={{ marginTop: 22 }}>
          <Col>
            {!draft.complete ? (
              <>
                <FilterRow items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />
                {boardList}
              </>
            ) : (
              picksList
            )}
            <BodyText size={12.5} color={COLORS.dim}>
              Ninguém sabe o que esses garotos vão virar — o número é projeção, não verdade. Cada relatório de olheiro
              ({scoutBudgetFor(draft.scoutRating ?? NEUTRAL_RATING)} por draft com o seu olheiro-chefe nota {draft.scoutRating ?? NEUTRAL_RATING}{draft.scoutTrait ? `, ${TRAITS[draft.scoutTrait].label.toLowerCase()}` : ''}) estreita a faixa de um recruta, e é nos nebulosos que moram os achados e as furadas.
            </BodyText>
          </Col>
          <Col width={460}>
            {!draft.complete ? focusCard : null}
            {!draft.complete ? picksList : null}
          </Col>
        </Cols>
      </DPage>
    );
  }

  // Phone landscape: scrollable prospect board on the left; ~270dp right column
  // with current pick, focused prospect/scout, pick order, and pinned main CTA.
  if (landscape) {
    const narrow = windowWidth < 760;
    const rightWidth = narrow ? 236 : 270;
    const rankById = new Map<string, number>();
    available.forEach((p, idx) => rankById.set(p.id, idx + 1));
    const userAccent = getTeamAccent(userTeamId).primary;
    const scoutNote = (
      <BodyText size={12} color={COLORS.dim}>
        Ninguém sabe o que esses garotos vão virar — o número é projeção, não verdade. Cada relatório de olheiro
        ({scoutBudgetFor(draft.scoutRating ?? NEUTRAL_RATING)} por draft com o seu olheiro-chefe nota {draft.scoutRating ?? NEUTRAL_RATING}{draft.scoutTrait ? `, ${TRAITS[draft.scoutTrait].label.toLowerCase()}` : ''}) estreita a faixa de um recruta, e é nos nebulosos que moram os achados e as furadas.
      </BodyText>
    );

    const landscapePicksList = (
      <View style={{ gap: 4 }}>
        <SectionLabel>Escolhas · {draft.picks.length}/{draft.order.length}</SectionLabel>
        <View style={{ marginTop: 2 }}>
          {[...draft.picks].reverse().map((pick) => {
            const p = players[pick.playerId];
            const mine = pick.teamId === userTeamId;
            const surprise = p?.draftInfo ? draftVerdict(p.ovr, p.draftInfo.projected, p.draftInfo.band) : null;
            return (
              <View
                key={pick.pick}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: 46,
                  gap: 8,
                  paddingHorizontal: 4,
                  borderBottomWidth: 1,
                  borderBottomColor: COLORS.lineSoft,
                  backgroundColor: mine ? withAlpha(userAccent, 0.14) : 'transparent',
                }}
              >
                <Text style={{ width: 20, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 13.5, color: COLORS.dim }}>{pick.pick}</Text>
                <TeamBadge teamId={pick.teamId} width={34} height={20} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Name size={14.5}>{p?.name}</Name>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>
                    {p ? formatPositions(p) : ''}{p?.draftInfo ? ` · proj. ${p.draftInfo.projected}` : ''}{pick.viaTeamId ? ` · via ${tricodeOf(pick.viaTeamId)}` : ''}
                  </Text>
                </View>
                {surprise === 'steal' ? <Tag color={COLORS.good}>Achado</Tag> : surprise === 'bust' ? <Tag color={COLORS.bad}>Furada</Tag> : null}
                <Text style={{ width: 28, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{p?.ovr}</Text>
              </View>
            );
          })}
          {draft.picks.length === 0 ? <BodyText size={12.5} color={COLORS.dim} style={{ paddingVertical: 8 }}>O draft ainda não começou.</BodyText> : null}
        </View>
      </View>
    );

    if (draft.complete) {
      const myPicks = draft.picks.filter((pk) => pk.teamId === userTeamId);
      return (
        <LandscapeColumns>
          <LandscapeScrollCol flex={1} gap={10}>
            <Panel padding={12} radius={14}>
              {landscapePicksList}
            </Panel>
            {scoutNote}
          </LandscapeScrollCol>

          <LandscapeCol width={rightWidth} gap={8}>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 10, paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
            >
              <Panel padding={12} radius={14} bar={COLORS.gold} style={{ gap: 4 }}>
                <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>
                  Draft de {seasonStartYearOf(season)}
                </Text>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 18, lineHeight: 20, color: COLORS.text }}>
                  {subtitle}
                </Text>
              </Panel>

              <Panel padding={12} radius={14} style={{ gap: 8 }}>
                <Text style={[TYPE.label, { color: COLORS.muted }]}>
                  Suas escolhas · {myPicks.length}
                </Text>
                {myPicks.length === 0 ? (
                  <BodyText size={12.5} color={COLORS.dim}>Você não teve escolhas neste draft.</BodyText>
                ) : (
                  myPicks.map((pick) => {
                    const p = players[pick.playerId];
                    const surprise = p?.draftInfo ? draftVerdict(p.ovr, p.draftInfo.projected, p.draftInfo.band) : null;
                    return (
                      <View
                        key={pick.pick}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 8,
                          paddingVertical: 6,
                          borderTopWidth: 1,
                          borderTopColor: COLORS.lineSoft,
                        }}
                      >
                        <Text style={{ width: 22, fontFamily: FONT.cond800, fontSize: 14, color: COLORS.muted }}>#{pick.pick}</Text>
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <Name size={14.5}>{p?.name}</Name>
                          <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>
                            {p ? formatPositions(p) : ''}{p?.draftInfo ? ` · proj. ${p.draftInfo.projected}` : ''}
                          </Text>
                        </View>
                        {surprise === 'steal' ? <Tag color={COLORS.good}>Achado</Tag> : surprise === 'bust' ? <Tag color={COLORS.bad}>Furada</Tag> : null}
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 18, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{p?.ovr}</Text>
                      </View>
                    );
                  })
                )}
              </Panel>
            </ScrollView>

            <View style={{ flexShrink: 0 }}>
              <CtaButton
                label="Agência livre"
                sub="Próxima fase"
                onPress={onFinish}
                size={narrow ? 14 : 15}
                style={{ minHeight: LAYOUT.touch, borderRadius: 12, paddingHorizontal: 12 }}
              />
            </View>
          </LandscapeCol>
        </LandscapeColumns>
      );
    }

    const canScoutFocus = !!focus && draft.scoutBudget > 0 && !focusReport?.potentialKnown;
    return (
      <LandscapeColumns>
        {/* Left: position filters + scrollable prospect board */}
        <LandscapeCol flex={1} gap={6}>
          <View style={{ flexShrink: 0, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.textSoft }]}>
                Board da liga · {available.length}
              </Text>
              <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>
                Draft de {seasonStartYearOf(season)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 5, rowGap: 0 }}>
              {POSITION_FILTERS.map((it) => {
                const active = it.id === posFilter;
                return (
                  <Pressable
                    key={it.id}
                    accessibilityRole="tab"
                    accessibilityLabel={`Posição: ${it.label}`}
                    aria-selected={active}
                    onPress={() => setPosFilter(it.id)}
                    className="active:opacity-75"
                    style={{ minHeight: LAYOUT.touch, justifyContent: 'center' }}
                  >
                    <View
                      style={{
                        height: 36,
                        minWidth: LAYOUT.touch,
                        paddingHorizontal: 6,
                        borderRadius: 9,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 12.5, color: active ? COLORS.ctaInk : COLORS.muted, textTransform: 'uppercase' }}>
                        {it.label}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ flex: 1, minHeight: 0, backgroundColor: COLORS.surface, borderRadius: 14, overflow: 'hidden' }}>
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.id}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 8 }}
              initialNumToRender={16}
              windowSize={8}
              showsVerticalScrollIndicator={false}
              renderItem={({ item: p }) => {
                const r = draft.reports[p.id];
                const on = p.id === focus?.id;
                const rank = rankById.get(p.id) ?? 0;
                return (
                  <Pressable
                    accessibilityRole="button"
                    aria-selected={on}
                    accessibilityLabel={`#${rank} ${p.name}, ${formatPositions(p)}, ${p.age} anos, projeção ${r ? bandText(r) : 'indefinida'}`}
                    onPress={() => setFocusId(p.id)}
                    className="active:opacity-75"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      minHeight: 48,
                      gap: narrow ? 6 : 8,
                      paddingHorizontal: narrow ? 8 : 10,
                      borderBottomWidth: 1,
                      borderBottomColor: COLORS.lineSoft,
                      backgroundColor: on ? COLORS.surface2 : 'transparent',
                    }}
                  >
                    {on ? <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: userAccent }} /> : null}
                    <Text style={{ width: 22, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 13.5, color: COLORS.dim, fontVariant: ['tabular-nums'] }}>
                      {rank}
                    </Text>
                    <View style={{ flex: 1.4, minWidth: 92, gap: 1 }}>
                      <Name size={narrow ? 14 : 15}>{p.name}</Name>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 12, color: COLORS.dim }}>
                        {formatPositions(p)} · {p.age}a
                      </Text>
                    </View>
                    <View style={{ flex: 0.8, minWidth: 44 }}>
                      <MiniRail report={r} />
                    </View>
                    <Text style={{ width: 44, textAlign: 'right', fontFamily: FONT.cond700, fontSize: 13.5, color: COLORS.textSoft, fontVariant: ['tabular-nums'] }}>
                      {r ? bandText(r) : '—'}
                    </Text>
                  </Pressable>
                );
              }}
              ListEmptyComponent={<BodyText color={COLORS.dim} style={{ padding: 12 }}>Nenhum recruta nessa posição.</BodyText>}
              ListFooterComponent={<View style={{ padding: 10 }}>{scoutNote}</View>}
            />
          </View>
        </LandscapeCol>

        {/* Right: current pick, focused prospect & scouting, pick order, pinned primary CTA */}
        <LandscapeCol width={rightWidth} gap={8}>
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
            showsVerticalScrollIndicator={false}
          >
            <Panel padding={10} radius={12} bar={userOnClock ? COLORS.good : COLORS.gold}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>
                    {userOnClock ? 'No relógio' : 'Sua escolha'}
                  </Text>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.cond700, fontSize: 15, lineHeight: 18, color: userOnClock ? COLORS.good : COLORS.text }}>
                    {subtitle}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: draft.scoutBudget > 0 ? COLORS.text : COLORS.bad, fontVariant: ['tabular-nums'] }}>
                    {draft.scoutBudget}
                  </Text>
                  <Text style={[TYPE.label, { color: COLORS.muted }]}>Relatórios</Text>
                </View>
              </View>
            </Panel>

            {focus ? (
              <Panel padding={12} radius={14} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>
                      #{focusRank} · {formatPositions(focus)} · {focus.age}a
                    </Text>
                    <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: narrow ? 20 : 22, lineHeight: narrow ? 21 : 23, color: COLORS.text, textTransform: 'uppercase' }}>
                      {focus.name}
                    </Text>
                    <BodyText size={12.5}>
                      Potencial {focusReport?.potentialGuess ?? '?'}{focusReport?.potentialKnown ? '' : '?'}
                    </BodyText>
                  </View>
                  <Tag color={conf.color}>{conf.label}</Tag>
                </View>

                {focusReport ? (
                  <View style={{ gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
                      <Text style={[TYPE.label, { color: COLORS.muted }]}>Projeção</Text>
                      <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                        {bandText(focusReport)}
                      </Text>
                    </View>
                    <ProjectionRail report={focusReport} tickSize={12} />
                  </View>
                ) : null}

                {focusReport?.notes.length ? (
                  <Well style={{ gap: 3 }}>
                    {focusReport.notes.map((n, i) => (
                      <BodyText key={i} size={12} color={COLORS.textSoft}>“{n}”</BodyText>
                    ))}
                  </Well>
                ) : (
                  <BodyText size={12} color={COLORS.dim}>Nenhum olheiro foi vê-lo ainda. A faixa é o palpite do consenso.</BodyText>
                )}

                {!canScoutFocus ? (
                  <GhostButton
                    label={focusReport?.potentialKnown ? 'Avaliado ✓' : 'Sem olheiros'}
                    onPress={() => {}}
                    disabled
                    size={13}
                    style={{ minHeight: LAYOUT.touch }}
                  />
                ) : null}

                {userOnClock ? (
                  <GhostButton
                    filled
                    label="Deixar o staff escolher"
                    onPress={onAutoPick}
                    size={13}
                    style={{ minHeight: LAYOUT.touch }}
                  />
                ) : null}
              </Panel>
            ) : (
              <Panel padding={12} radius={14}>
                <BodyText size={12.5} color={COLORS.dim}>Nenhum recruta nessa posição.</BodyText>
              </Panel>
            )}

            <Panel padding={10} radius={12} style={{ gap: 6 }}>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Ordem das escolhas</Text>
              {queueChips}
            </Panel>

            {draft.picks.length > 0 ? (
              <Panel padding={10} radius={12}>
                {landscapePicksList}
              </Panel>
            ) : null}
          </ScrollView>

          <View style={{ flexShrink: 0, gap: 6 }}>
            {canScoutFocus && focus ? (
              <GhostButton
                label="Observar (–1)"
                onPress={() => { setFocusId(focus.id); onScout(focus.id); }}
                size={13}
                padding={8}
                style={{ minHeight: LAYOUT.touch }}
              />
            ) : null}
            {userOnClock ? (
              <CtaButton
                label={focus ? `Escolher ${playerLastName(focus.name)}` : 'Sem prospecto'}
                onPress={() => { if (focus) onPick(focus.id); }}
                disabled={!focus}
                size={narrow ? 14 : 15}
                style={{ minHeight: LAYOUT.touch, borderRadius: 12, paddingHorizontal: 12 }}
              />
            ) : (
              <CtaButton
                label="Aguarde a vez"
                sub={picksAway > 0 ? `Faltam ${picksAway}` : undefined}
                onPress={() => {}}
                disabled
                size={narrow ? 14 : 15}
                style={{ minHeight: LAYOUT.touch, borderRadius: 12, paddingHorizontal: 12 }}
              />
            )}
          </View>
        </LandscapeCol>
      </LandscapeColumns>
    );
  }

  return (
    <Screen
      heroHeight={110}
      footer={
        <Dock>
          {draft.complete ? (
            <CtaButton label="Agência livre" sub="Próxima fase" onPress={onFinish} />
          ) : (
            // The staff picks for you (the CPU runs the board up to your slot on
            // its own, so you are on the clock whenever the draft is open).
            <GhostButton filled label="Deixar o staff escolher" onPress={onAutoPick} disabled={!userOnClock} />
          )}
        </Dock>
      }
    >
      {/* The tab says "Draft": one line of context instead of a 34px title. */}
      <View className="flex-row items-center justify-between" style={{ paddingHorizontal: LAYOUT.gutter, paddingTop: SPACE.sm, gap: SPACE.sm }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[TYPE.label, { color: COLORS.muted }]}>Draft de {seasonStartYearOf(season)}</Text>
          <Text numberOfLines={1} style={[TYPE.headline, { color: userOnClock ? COLORS.good : COLORS.text }]}>{subtitle}</Text>
        </View>
        {!draft.complete ? (
          <View className="items-end">
            <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: draft.scoutBudget > 0 ? COLORS.text : COLORS.bad }}>{draft.scoutBudget}</Text>
            <Text style={[TYPE.label, { color: COLORS.muted }]}>Relatórios</Text>
          </View>
        ) : null}
      </View>

      <Body top={SPACE.sm}>
        {!draft.complete ? (
          <>
            {queueChips}

            <FilterRow items={POSITION_FILTERS} value={posFilter} onChange={setPosFilter} />

            {boardList}
          </>
        ) : null}

        {picksList}

        <BodyText size={12} color={COLORS.dim}>
          Ninguém sabe o que esses garotos vão virar — o número é projeção, não verdade. Cada relatório de olheiro
          ({scoutBudgetFor(draft.scoutRating ?? NEUTRAL_RATING)} por draft com o seu olheiro-chefe nota {draft.scoutRating ?? NEUTRAL_RATING}{draft.scoutTrait ? `, ${TRAITS[draft.scoutTrait].label.toLowerCase()}` : ''}) estreita a faixa de um recruta, e é nos nebulosos que moram os achados e as furadas.
        </BodyText>
      </Body>
    </Screen>
  );
};

export default Draft;
