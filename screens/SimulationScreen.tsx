import React from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';

import { SeasonState, Team } from '../types';
import { getTeamNickname, getTeamCity, conferenceLabel, getTeamAccent, tricodeOf } from '../constants';
import { MANDATE_META, ZONE_META, confidenceZone } from '../services/ownerService';
import { PROMISE_LABEL, PROMISE_KEPT, PROMISE_BROKEN } from '../services/pressService';
import { headlines } from '../services/headlineService';
import { isRival, rivalryReason, revengePlayers, REVENGE_BOOST, RIVAL_WIN_MORALE, RIVAL_LOSS_MORALE } from '../services/rivalryService';
import { currentStreak, nextGame, winProbability, teamResults } from '../services/formService';
import { sortStandings, seasonDays, teamGamesPlayed, seasonGamesOf } from '../services/scheduleService';
import SeasonSummaryCard from '../components/SeasonSummaryCard';
import { nextStop } from '../services/seasonRunner';
import { attentionItems, type AttentionTarget } from '../services/attentionService';
import { COLORS, RADIUS, FONT, LAYOUT, SPACE, TYPE, withAlpha, visibleTeamColor, colorDistance, onAccent } from '../src/theme/tokens';
import { PROMISE_MPG } from '../services/developmentService';
import Screen, { Body } from '../components/ui/Screen';
import {
  Panel, MonoLabel, HeroTitle, Stat, Meter, CtaButton, GhostButton, SectionLabel,
  TeamBadge, Tag, Name, BodyText, Dock, ContextBar, SplitCta,
} from '../components/ui/kit';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeFrame, LandscapeTopBar, LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';
import { currentEra } from '../data/eras';
import { seasonStartYearOf, hasCup } from '../src/eraYear';
import CupPanel from '../components/CupPanel';
import StandingsTable from '../components/StandingsTable';
import { useDesktop } from '../components/desktop/useDesktop';
import { DPage, DDock, DCta, DStep, DLabel, Cols, Col, Hover } from '../components/desktop/kit';
import { useLeague } from '../components/LeagueContext';

// The season screen — design 1b of the "Transmissão" redesign. A TV
// scoreboard: who you are and the record, all 82 games as a strip, the next
// game with its stakes, the owner's two numbers, the front page — and a dock
// whose one light button moves time forward.

interface SimulationScreenProps {
  season: SeasonState;
  isSimulating: boolean;
  onAdvance: (target: number) => void;
  /** Opens the 3D "Assistir ao Jogo" screen for the user's next fixture. */
  onWatchGame?: (opponent: Team, atHome: boolean) => void;
  /** Opens the screen the season is waiting on once the 82 games are over. */
  onGoToPhase?: (view: PhaseView) => void;
  /** Opens the screen that settles an attention item. */
  onOpen?: (target: AttentionTarget) => void;
  /** Mobile quick link back to Home (save slots, theme toggle, Minha Carreira). */
  onHome?: () => void;
  /** Opens the full standings (Liga). */
  onOpenStandings?: () => void;
  /** The full calendar (screens/CalendarScreen). */
  onOpenCalendar?: () => void;
}

type PhaseView = 'playoffs' | 'awards' | 'draft' | 'free-agency';

/**
 * Where the save is once the regular season is over, and the dock's way
 * there. The dock used to sit on a disabled "Temporada encerrada" through the
 * playoffs, the draft and free agency: no button led anywhere, and the tab read
 * as broken (device audit, 2026-10-18).
 */
const phaseOf = (season: SeasonState): { view: PhaseView; label: string; note: string; eyebrow: string } | null => {
  const draftYear = seasonStartYearOf(season);
  switch (season.status) {
    case 'playoffs_idle':
    case 'playoffs_simulating':
      return { view: 'playoffs', label: 'Ir para os playoffs', note: 'Temporada regular encerrada.', eyebrow: 'Playoffs' };
    case 'champion':
    case 'awards':
    case 'offseason':
      return { view: 'awards', label: 'Abrir a offseason', note: 'Temporada encerrada.', eyebrow: 'Fim de temporada' };
    case 'draft':
      return { view: 'draft', label: `Ir para o Draft de ${draftYear}`, note: 'Offseason: o draft está aberto.', eyebrow: `Offseason · Draft de ${draftYear}` };
    case 'free_agency':
      return { view: 'free-agency', label: 'Ir para a agência livre', note: 'Offseason: o mercado está aberto.', eyebrow: 'Offseason · Agência livre' };
    default:
      return null;
  }
};

// A function, not a constant: COLORS changes with the light/dark mode.
const zoneColorOf = (zone: 'safe' | 'warm' | 'hot') => ({ safe: COLORS.good, warm: COLORS.warn, hot: COLORS.bad })[zone];

// A function, not a constant: COLORS changes with the light/dark mode.
const headlineTone = (): Record<'good' | 'warn' | 'bad' | 'info', string> => ( {
  good: COLORS.good, warn: COLORS.warn, bad: COLORS.bad, info: COLORS.gold,
});

/** "Jaren Jackson Jr." → "Jackson". */
const surname = (name: string) =>
  name.split(' ').filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).slice(-1)[0] ?? name;

const SimulationScreen: React.FC<SimulationScreenProps> = ({
  season, isSimulating, onAdvance, onWatchGame, onGoToPhase, onOpen, onHome, onOpenStandings, onOpenCalendar,
}) => {
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const league = useLeague();
  // The feed is the user's own team only: league-wide it was mostly other
  // teams' injuries, and everything league-level that matters has its own panel.
  // Era changes belong to every save, so they stay.
  const myEvents = season.events.filter((e) => e.type === 'era' || e.teamIds?.includes(season.userTeamId));
  const userTeam = season.teams.find((t) => t.id === season.userTeamId);
  // Three clocks that only agree in an even league: `gp` is the calendar day
  // (what the advance buttons move), `played` is your team's games (what the
  // labels and the pace read) and `days` is how long this calendar runs -- an
  // odd league plays a few extra days so every team still gets 82.
  const gp = season.gamesPlayed;
  const played = teamGamesPlayed(userTeam);
  const days = seasonDays(season.schedule);
  // 82, or a short season's (1998-99: 50).
  const GAMES_PER_SEASON = seasonGamesOf(season.schedule);
  const remaining = Math.max(0, GAMES_PER_SEASON - played);
  const over = season.status !== 'active';
  const phase = over ? phaseOf(season) : null;
  // In the draft and free agency the save is already on next season's year
  // while the record and the 82-game strip are still last season's: the
  // header names the phase instead of "Temporada 6 · 1995-96" over a 50-32.
  const offseason = season.status === 'draft' || season.status === 'free_agency';
  const seasonNumber = season.gmLegacy.seasons + 1;
  // Derived from eraChainIndex, so it tracks where the save is now rather than
  // where it started — undefined for a live save.
  const era = currentEra(season.eraChainIndex);
  // Did this save just cross into a new era? Derived by comparing the current
  // chain position against the previous one, so it needs no stored flag and
  // can't be flushed the way a feed event can. Shown only before the first
  // game of the season, i.e. exactly when the player arrives from the
  // offseason. seasonNumber > 1: a save STARTED on the first season of a group
  // would otherwise claim the player crossed an era they never played.
  const previousEra = currentEra(season.eraChainIndex !== undefined ? season.eraChainIndex - 1 : undefined);
  const justCrossedEra =
    seasonNumber > 1 && season.gamesPlayed === 0
    && !!era && !!previousEra && era.groupId !== previousEra.groupId;
  // Real NBA offseason moves replayed on the way into this season (era saves
  // only). Read from state, shown here because the events feed can't carry them.
  const offseasonMoves = season.gamesPlayed === 0 ? (season.lastOffseasonMoves ?? []) : [];
  // The season just finished, as an image (Q11): from the title to opening night.
  const lastRecord = season.seasonHistory?.[season.seasonHistory.length - 1];
  const summaryPanel = lastRecord && (season.status !== 'active' || season.gamesPlayed === 0)
    ? <SeasonSummaryCard season={season} record={lastRecord} />
    : null;
  // Retirements worth naming: anyone who still mattered, and any of yours.
  const retirements = season.gamesPlayed === 0
    ? (season.lastRetirements ?? []).filter((r) => r.ovr >= 74 || r.teamId === season.userTeamId)
    : [];

  const streak = userTeam ? currentStreak(season.schedule, userTeam.id) : 0;
  const fixture = userTeam ? nextGame(season.schedule, userTeam.id) : null;
  const opponent = fixture
    ? season.teams.find((t) => t.id === (fixture.homeTeamId === season.userTeamId ? fixture.awayTeamId : fixture.homeTeamId))
    : undefined;
  const atHome = fixture?.homeTeamId === season.userTeamId;
  const winPct = userTeam && opponent ? winProbability(userTeam, opponent, season.players, !!atHome) : 0.5;
  // What makes the next game more than a game: a rival, or someone facing the
  // team he left.
  const front = headlines(season);
  const rival = opponent && isRival(season.rivalries, opponent.id) ? season.rivalries![opponent.id] : undefined;
  const revenge = userTeam && opponent ? revengePlayers(season, userTeam, opponent).slice(0, 2) : [];

  const zone = confidenceZone(season.owner.confidence);
  const zoneColor = zoneColorOf(zone);
  const mandate = MANDATE_META[season.owner.mandate];
  const wins = userTeam?.wins ?? 0;
  const losses = userTeam?.losses ?? 0;
  // What is waiting on the GM (offers, a starter out, contracts, the tax...),
  // each with a tap to the screen that settles it.
  const attention = attentionItems(season);

  // Pace against the owner's win target, capped at 100% — the same number the
  // owner judges you on at season end.
  const paceWins = played > 0 ? (wins / played) * GAMES_PER_SEASON : 0;
  const targetProgress = season.owner.targetWins > 0 ? Math.min(1, paceWins / season.owner.targetWins) : 0;

  const busy = isSimulating || over;
  // The third step button: the next checkpoint of the calendar (rival game,
  // Cup, deadline, All-Star...), so getting there is one tap, not day counting.
  const stop = nextStop(season);

  // The season year: an era save reads it off the era chain; the live save
  // started in 2026-27 and moves one year per season.
  const yearLabel = era?.seasonLabel ?? (() => {
    const y = 2026 + seasonNumber - 1;
    return `${y}-${String(y + 1).slice(-2)}`;
  })();
  const conf = userTeam
    ? sortStandings(season.teams.filter((t) => t.conference === userTeam.conference), season.schedule)
    : [];
  const confRank = userTeam ? conf.findIndex((t) => t.id === userTeam.id) + 1 : 0;
  // Every one of the user's 82 games, in order: won / lost / still to play.
  const results = userTeam ? teamResults(season.schedule, userTeam.id) : [];
  const strip: ('w' | 'l' | 'n')[] = Array.from({ length: GAMES_PER_SEASON }, (_, i) =>
    i < results.length ? (results[i].won ? 'w' : 'l') : 'n');

  // Win-chance bar colors. Two blue teams (Knicks vs Magic) made one solid
  // bar, so the opponent falls back to its secondary, then to neutral grey.
  const userBar = visibleTeamColor(getTeamAccent(userTeam?.id).primary, getTeamAccent(userTeam?.id).secondary);
  const oppAccent = getTeamAccent(opponent?.id);
  const oppMain = visibleTeamColor(oppAccent.primary, oppAccent.secondary);
  const oppBar = colorDistance(userBar, oppMain) >= 110 ? oppMain
    : colorDistance(userBar, oppAccent.secondary) >= 110 ? oppAccent.secondary : COLORS.muted;

  // Cards both layouts share: one column on the phone, the left column on PC.
  const eraPanel = justCrossedEra && era ? (
    <Panel bar={COLORS.gold}>
      <SectionLabel color={COLORS.gold}>Nova era</SectionLabel>
      <Name size={18} style={{ marginTop: 6 }}>Começa a {era.label}</Name>
      <BodyText style={{ marginTop: 4 }}>
        {era.seasonLabel
          ? `Sua carreira atravessou da ${previousEra?.label} para a ${era.label}. A liga entra em ${era.seasonLabel}, com os elencos reais daquela temporada.`
          : `A história real acaba aqui. Daqui para a frente é a ${era.label}, e a liga segue só pelo que você fizer dela.`}
      </BodyText>
    </Panel>
  ) : null;

  const attentionPanel = attention.length > 0 ? (
    <Panel padding={SPACE.md} bar={attention.some((a) => a.tone === 'bad') ? COLORS.bad : COLORS.warn} style={{ gap: 2 }}>
      <SectionLabel right={<Text style={{ fontFamily: FONT.cond800, fontSize: 15, color: COLORS.text }}>{attention.length}</Text>}>Precisa da sua atenção</SectionLabel>
      {attention.map((a, i) => {
        const tone = a.tone === 'bad' ? COLORS.bad : a.tone === 'warn' ? COLORS.warn : COLORS.east;
        return (
          <Pressable
            key={a.id}
            accessibilityRole="button"
            accessibilityLabel={`${a.title}. ${a.detail}`}
            onPress={onOpen ? () => onOpen(a.target) : undefined}
            disabled={!onOpen}
            className="active:opacity-75"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: LAYOUT.touch, paddingVertical: SPACE.xs, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: COLORS.lineSoft }}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone }} />
            <View style={{ flex: 1, gap: 1 }}>
              <Name size={16}>{a.title}</Name>
              <BodyText size={13}>{a.detail}</BodyText>
            </View>
            {onOpen ? <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.dim }}>›</Text> : null}
          </Pressable>
        );
      })}
    </Panel>
  ) : null;

  const notesPanel = season.owner.note || season.owner.press?.promise ? (
    <Panel style={{ gap: 9 }}>
      {season.owner.note ? <BodyText>{season.owner.note}</BodyText> : null}
      {/* The one thing said at a press conference that outlives it. */}
      {season.owner.press?.promise ? (
        <View className="flex-row" style={{ gap: 10 }}>
          <MonoLabel size={9} color={COLORS.warn}>Promessa</MonoLabel>
          <BodyText size={12.5} style={{ flex: 1 }}>
            Na coletiva do dia {season.owner.press.promise.day}, você prometeu {PROMISE_LABEL[season.owner.press.promise.kind]}.
            {' '}Cumprida: +{PROMISE_KEPT} de confiança no fim; quebrada: {PROMISE_BROKEN}.
          </BodyText>
        </View>
      ) : null}
    </Panel>
  ) : null;

  const movesPanel = offseasonMoves.length > 0 ? (
    <Panel>
      <SectionLabel>Offseason real · {offseasonMoves.length} movimentações</SectionLabel>
      <View style={{ gap: 7, marginTop: 9 }}>
        {offseasonMoves.slice(0, 8).map((m, i) => (
          <View key={i} className="flex-row items-center" style={{ gap: 8 }}>
            <Name size={14} style={{ flex: 1 }}>{m.playerName}</Name>
            <TeamBadge teamId={m.fromTeamId} />
            <Text style={{ color: COLORS.dim }}>›</Text>
            <TeamBadge teamId={m.toTeamId} />
          </View>
        ))}
      </View>
      {offseasonMoves.length > 8 ? (
        <BodyText size={12} color={COLORS.dim} style={{ marginTop: 8 }}>e mais {offseasonMoves.length - 8} pela liga.</BodyText>
      ) : null}
    </Panel>
  ) : null;

  // Last season's minutes promise, settled in the offseason.
  const promise = season.gamesPlayed === 0 ? season.lastMinutesPromise : undefined;
  const promisePanel = promise ? (
    <Panel bar={promise.kept ? COLORS.good : COLORS.bad}>
      <SectionLabel color={promise.kept ? COLORS.good : COLORS.bad}>{promise.kept ? 'Promessa cumprida' : 'Promessa quebrada'}</SectionLabel>
      <BodyText style={{ marginTop: 6 }}>
        {promise.kept
          ? `${promise.name} jogou ${promise.mpg.toFixed(1)} min por jogo, como você prometeu. Chega mais motivado e evoluiu mais rápido nas férias.`
          : `${promise.name} jogou só ${promise.mpg.toFixed(1)} min por jogo; você prometeu ${PROMISE_MPG}. O ânimo dele despencou`
            + (promise.expiring ? ' e ele não quer renovar.' : ' e um pedido de troca pode vir.')}
      </BodyText>
    </Panel>
  ) : null;

  const retirementsPanel = retirements.length > 0 ? (
    <Panel>
      <SectionLabel>Aposentadorias · {retirements.length}</SectionLabel>
      <View style={{ gap: 7, marginTop: 9 }}>
        {retirements.slice(0, 6).map((r) => (
          <View key={r.playerId} className="flex-row items-center" style={{ gap: 8 }}>
            <Name size={14} style={{ flex: 1 }}>{r.name}</Name>
            <BodyText size={12} color={r.teamId === season.userTeamId ? COLORS.warn : COLORS.dim}>{r.age} anos · {r.ovr}</BodyText>
            {r.teamId ? <TeamBadge teamId={r.teamId} /> : null}
          </View>
        ))}
      </View>
      {retirements.length > 6 ? (
        <BodyText size={12} color={COLORS.dim} style={{ marginTop: 8 }}>e mais {retirements.length - 6}.</BodyText>
      ) : null}
    </Panel>
  ) : null;

  if (desktop) {
    const winP = Math.round(winPct * 100);
    return (
      <DPage
        footer={
          <DDock note={over ? (phase?.note ?? 'Temporada regular encerrada.') : opponent && fixture ? `Próximo: ${getTeamNickname(opponent)} ${atHome ? 'em casa' : 'fora'}, dia ${fixture.day}.` : undefined}>
            {over ? null : (
              <>
                <DStep label="+1 dia" onPress={() => onAdvance(gp + 1)} disabled={busy} />
                <DStep label="+7 dias" onPress={() => onAdvance(Math.min(days, gp + 7))} disabled={busy} />
                {stop ? <DStep label={stop.label} onPress={() => onAdvance(stop.target)} disabled={busy} /> : null}
              </>
            )}
            {over && phase && onGoToPhase ? (
              <DCta label={phase.label} onPress={() => onGoToPhase(phase.view)} />
            ) : (
              <DCta
                label={isSimulating ? 'Simulando…' : over ? 'Temporada encerrada' : 'Simular temporada'}
                sub={over ? undefined : `${remaining} ${remaining === 1 ? 'jogo' : 'jogos'}`}
                onPress={() => onAdvance(days)}
                disabled={busy}
              />
            )}
          </DDock>
        }
      >
        {/* ------------------------------------------------------- scoreboard */}
        <View style={{ gap: 18 }}>
          <View className="flex-row items-center justify-between">
            <DLabel size={13} style={{ letterSpacing: 1.8 }}>{offseason && phase ? phase.eyebrow : `Temporada ${seasonNumber} · ${yearLabel}`}</DLabel>
            <View className="flex-row items-center" style={{ gap: 6, borderWidth: 1, borderColor: withAlpha(zoneColor, 0.35), paddingHorizontal: 12, paddingVertical: 4, borderRadius: RADIUS.pill }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: zoneColor }} />
              <DLabel size={12} color={zoneColor}>{ZONE_META[zone].label}</DLabel>
            </View>
          </View>
          <View className="flex-row items-end" style={{ gap: 18 }}>
            {userTeam ? <TeamBadge teamId={userTeam.id} width={76} height={76} /> : null}
            <View className="flex-1" style={{ gap: 4 }}>
              <HeroTitle size={44} numberOfLines={1}>{getTeamNickname(userTeam)}</HeroTitle>
              <BodyText size={15} numberOfLines={1}>
                {gp > 0
                  ? `${confRank}º no ${userTeam?.conference === 'East' ? 'Leste' : 'Oeste'}`
                  : `${getTeamCity(userTeam)} · ${conferenceLabel(userTeam)}`}
                {streak !== 0 ? (
                  <Text style={{ fontFamily: FONT.body600, color: streak > 0 ? COLORS.good : COLORS.bad }}>
                    {' · '}{Math.abs(streak)} {streak > 0 ? (streak === 1 ? 'vitória' : 'vitórias seguidas') : (streak === -1 ? 'derrota' : 'derrotas seguidas')}
                  </Text>
                ) : null}
              </BodyText>
            </View>
            <Text style={{ fontFamily: FONT.cond800, fontSize: 84, lineHeight: 72, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
              {wins}–{losses}
            </Text>
          </View>
          {/* All 82 games in one row. */}
          <View style={{ gap: 8 }}>
            <View className="flex-row justify-between">
              <DLabel>Jogo {played} de {GAMES_PER_SEASON}</DLabel>
              <View className="flex-row items-center" style={{ gap: 16 }}>
                <DLabel>{remaining} restantes</DLabel>
                {onOpenCalendar ? (
                  <Hover onPress={onOpenCalendar} accessibilityLabel="Ver o calendário completo" hoverStyle={{ opacity: 0.7 }}>
                    <Text style={[TYPE.label, { color: COLORS.text }]}>Calendário ›</Text>
                  </Hover>
                ) : null}
              </View>
            </View>
            <View className="flex-row" style={{ gap: 3 }}>
              {strip.map((r, i) => (
                <View key={i} style={{ flex: 1, height: 18, borderRadius: 2, backgroundColor: r === 'w' ? COLORS.good : r === 'l' ? COLORS.bad : COLORS.line }} />
              ))}
            </View>
          </View>
        </View>

        <Cols style={{ marginTop: 26 }}>
          <Col>
            {eraPanel}
            {attentionPanel}
            {opponent && fixture && userTeam ? (
              <Panel padding={20} radius={18} style={{ gap: 16 }}>
                <View className="flex-row justify-between">
                  <DLabel>Próximo jogo</DLabel>
                  <DLabel>Dia {fixture.day} · {atHome ? 'Em casa' : 'Fora'}</DLabel>
                </View>
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center" style={{ gap: 14 }}>
                    <TeamBadge teamId={userTeam.id} width={56} height={56} />
                    <View>
                      <HeroTitle size={24} style={{ lineHeight: 24 }}>{getTeamNickname(userTeam)}</HeroTitle>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.textSoft, marginTop: 2 }}>{wins}–{losses}</Text>
                    </View>
                  </View>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 14, letterSpacing: 2.8, color: COLORS.faint }}>VS</Text>
                  <Hover
                    onPress={league?.openTeam ? () => league.openTeam!(opponent.id) : undefined}
                    accessibilityLabel={`Ver ${getTeamNickname(opponent)}`}
                    hoverStyle={{ opacity: 0.78 }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 12, padding: 4 }}
                  >
                    <View style={{ alignItems: 'flex-end' }}>
                      <HeroTitle size={24} style={{ lineHeight: 24 }}>{getTeamNickname(opponent)}</HeroTitle>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.textSoft, marginTop: 2 }}>
                        {opponent.wins ?? 0}–{opponent.losses ?? 0}{' '}
                        <Text style={{ fontFamily: FONT.cond700, fontSize: 11.5, color: COLORS.dim }}>· VER TIME ›</Text>
                      </Text>
                    </View>
                    <TeamBadge teamId={opponent.id} width={56} height={56} />
                  </Hover>
                </View>
                <View style={{ gap: 6 }}>
                  <View className="flex-row" style={{ height: 8, borderRadius: 4, overflow: 'hidden', gap: 2 }}>
                    <View style={{ width: `${winP}%`, backgroundColor: userBar }} />
                    <View style={{ flex: 1, backgroundColor: oppBar }} />
                  </View>
                  <View className="flex-row justify-between items-center">
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>{winP}%</Text>
                    <DLabel size={10} color={COLORS.faint}>Chance de vitória</DLabel>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.muted }}>{100 - winP}%</Text>
                  </View>
                </View>
                <View className="flex-row items-center justify-between" style={{ gap: 16 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
                    {rival || revenge.length ? (
                      <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {rival ? <Tag color={COLORS.west}>Rival · {rivalryReason(rival)}</Tag> : null}
                        {revenge.map((p) => (
                          <Tag key={p.id} color={COLORS.textSoft}>{surname(p.name)} volta · +{REVENGE_BOOST}</Tag>
                        ))}
                      </View>
                    ) : null}
                    {rival ? (
                      <BodyText size={12.5} color={COLORS.dim}>
                        Vencer o rival dá ânimo (+{RIVAL_WIN_MORALE}) e embalo; perder pesa ({RIVAL_LOSS_MORALE}).
                      </BodyText>
                    ) : null}
                  </View>
                  {onWatchGame ? (
                    <GhostButton label="Assistir ao jogo" onPress={() => onWatchGame(opponent, !!atHome)} disabled={busy} style={{ minHeight: 42, paddingHorizontal: 20 }} />
                  ) : null}
                </View>
              </Panel>
            ) : null}

            <View className="flex-row" style={{ gap: 14 }}>
              <Panel padding={16} className="flex-1" style={{ gap: 8 }}>
                <DLabel>Meta · {season.owner.targetWins} V</DLabel>
                <Stat size={24}>{played < 5 ? mandate.label : `Ritmo ${Math.round(paceWins)}`}</Stat>
                <Meter
                  value={played === 0 ? 0 : targetProgress}
                  height={5}
                  color={played === 0 ? COLORS.neutral : targetProgress >= 0.95 ? COLORS.good : targetProgress >= 0.7 ? COLORS.warn : COLORS.bad}
                />
              </Panel>
              <Panel padding={16} className="flex-1" style={{ gap: 8 }}>
                <DLabel>Confiança do dono</DLabel>
                <Stat size={24}>{season.owner.confidence}%</Stat>
                <Meter value={season.owner.confidence / 100} height={5} color={zoneColor} />
              </Panel>
            </View>

            {notesPanel}

            {front.length > 0 ? (
              <Panel padding={0}>
                {front.map((h, i) => (
                  <View key={h.id} style={{ gap: 3, paddingHorizontal: 18, paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft }}>
                    <DLabel color={headlineTone()[h.tone]} numberOfLines={1}>{h.kicker}</DLabel>
                    <Text style={{ fontFamily: FONT.body600, fontSize: 15, lineHeight: 20, color: COLORS.text }}>{h.title}</Text>
                    {h.sub ? <BodyText size={12.5} color={COLORS.dim}>{h.sub}</BodyText> : null}
                  </View>
                ))}
              </Panel>
            ) : null}

            {promisePanel}
            {summaryPanel}
            {movesPanel}
            {retirementsPanel}

            {myEvents.length > 0 ? (
              <Panel padding={0} style={{ paddingHorizontal: 18, paddingVertical: 16 }}>
                <DLabel style={{ letterSpacing: 1.65 }}>Seu time</DLabel>
                <View style={{ gap: 10, marginTop: 10 }}>
                  {myEvents.slice(0, 6).map((e, i) => (
                    <View key={i} className="flex-row" style={{ gap: 10 }}>
                      <View style={{ width: 3, borderRadius: 2, backgroundColor: e.type === 'injury' ? COLORS.warn : e.type === 'trade' ? COLORS.east : COLORS.good }} />
                      <BodyText size={13} color={COLORS.textSoft} style={{ flex: 1 }}>{e.message}</BodyText>
                    </View>
                  ))}
                </View>
              </Panel>
            ) : null}

            {hasCup(season) ? <CupPanel cup={season.cup} teams={season.teams} /> : null}
          </Col>

          <Col width={440}>
            <Panel padding={0} style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
              <DLabel color={COLORS.west} style={{ marginBottom: 8 }}>Oeste</DLabel>
              <StandingsTable teams={season.teams} conference="West" schedule={season.schedule} userTeamId={season.userTeamId} limit={8} />
            </Panel>
            <Panel padding={0} style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
              <DLabel color={COLORS.east} style={{ marginBottom: 8 }}>Leste</DLabel>
              <StandingsTable teams={season.teams} conference="East" schedule={season.schedule} userTeamId={season.userTeamId} limit={8} />
            </Panel>
          </Col>
        </Cols>
      </DPage>
    );
  }

  // ------------------------------------------------------------------ phone
  // Layout pass (2026-12), in the order a GM reads it: what needs a decision,
  // the next game, the owner's target, the calendar, then the context. The
  // team and the record moved into the fixed bar on top (they used to scroll
  // away with a 260px scoreboard), and the dock is one row: the main step with
  // the others behind its "▾".
  const confName = userTeam?.conference === 'East' ? 'Leste' : 'Oeste';
  const barMeta = offseason && phase
    ? phase.eyebrow
    : `${wins}–${losses}${gp > 0 ? ` · ${confRank}º ${confName}` : ''} · Jogo ${played}/${GAMES_PER_SEASON}`;
  const recent = results.slice(-5);
  const upcoming = userTeam
    ? season.schedule
      .filter((g) => !g.played && (g.homeTeamId === userTeam.id || g.awayTeamId === userTeam.id))
      .sort((a, b) => a.day - b.day)
      .slice(0, 5)
    : [];
  const sevenDays = Math.min(days, gp + 7);

  if (landscape) {
    const narrow = windowWidth < 760;
    const winP = Math.round(winPct * 100);
    const userPrimary = getTeamAccent(userTeam?.id).primary;
    const oppPrimary = getTeamAccent(opponent?.id).primary;
    const headerMeta = offseason && phase
      ? phase.eyebrow
      : gp > 0
        ? `${wins}–${losses} · ${confRank}º ${confName} · Jogo ${played}/${GAMES_PER_SEASON}`
        : `${wins}–${losses} · Jogo ${played} de ${GAMES_PER_SEASON}`;

    // Three-row neighborhood around the user's team for the right-column preview.
    const hasConfGames = conf.some((t) => (t.wins || 0) + (t.losses || 0) > 0);
    const rankedConf = hasConfGames ? conf : [...conf].sort((a, b) => a.powerRank - b.powerRank);
    const userConfIdx = rankedConf.findIndex((t) => t.id === season.userTeamId);
    const startIdx = userConfIdx >= 0 ? Math.max(0, Math.min(userConfIdx - 1, Math.max(0, rankedConf.length - 3))) : 0;
    const neighborRows = rankedConf.slice(startIdx, startIdx + 3);

    const simOptions = [
      { label: '+1 dia', sub: `dia ${gp + 1}`, onPress: () => onAdvance(gp + 1) },
      ...(stop ? [{ label: stop.label, sub: `dia ${stop.target}`, onPress: () => onAdvance(stop.target) }] : []),
      {
        label: 'Simular temporada',
        sub: remaining > 0
          ? `${remaining} ${remaining === 1 ? 'jogo' : 'jogos'}`
          : `${Math.max(1, days - gp)} ${days - gp === 1 ? 'dia' : 'dias'}`,
        onPress: () => onAdvance(days),
      },
    ];

    const phaseMessage = isSimulating
      ? `Simulando a temporada… Jogo ${played} de ${GAMES_PER_SEASON}.`
      : phase
        ? phase.note
        : `Seus ${GAMES_PER_SEASON} jogos terminaram. Restam ${Math.max(0, days - gp)} ${days - gp === 1 ? 'dia' : 'dias'} no calendário da liga.`;

    const recentOnLeft = (over || !(upcoming.length > 0 && userTeam)) && recent.length > 0;
    const showRecentOnRight = !recentOnLeft && recent.length > 0;

    return (
      <LandscapeFrame
        topBar={
          <LandscapeTopBar
            left={(
              <>
                {onHome ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Início e saves"
                    onPress={onHome}
                    className="active:opacity-70"
                    style={{ width: LAYOUT.touch, height: LAYOUT.touch, marginLeft: -10, marginRight: -4, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 28, lineHeight: 30, color: COLORS.text }}>‹</Text>
                  </Pressable>
                ) : null}
                {userTeam ? (
                  <TeamBadge teamId={userTeam.id} width={38} height={24} style={{ borderRadius: 5 }} />
                ) : null}
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: FONT.cond800, fontSize: 20, lineHeight: 23, color: COLORS.text, textTransform: 'uppercase', flexShrink: 0 }}
                >
                  {getTeamNickname(userTeam)}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted, flexShrink: 1, minWidth: 0 }}
                >
                  {headerMeta}
                </Text>
              </>
            )}
            right={(
              <View
                accessibilityLabel={`Confiança do dono ${season.owner.confidence}%, ${ZONE_META[zone].label}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 7,
                  borderWidth: 1,
                  borderColor: withAlpha(zoneColor, 0.45),
                  borderRadius: RADIUS.pill,
                  paddingVertical: 5,
                  paddingHorizontal: 12,
                }}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: zoneColor }} />
                <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                  Dono
                </Text>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 18, color: zoneColor }}>
                  {season.owner.confidence}%
                </Text>
              </View>
            )}
          />
        }
      >
        <LandscapeColumns>
          {/* ---------------------------------------------- left column (1.35) */}
          <LandscapeCol flex={1.35} gap={10}>
            <View
              style={{
                flex: 1,
                minHeight: 0,
                backgroundColor: COLORS.surface,
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 14,
                gap: 10,
              }}
            >
              {/* Scrollable top portion guarantees buttons stay visible on 340dp height or with rival/revenge tags. */}
              <ScrollView
                style={{ flex: 1, minHeight: 0 }}
                contentContainerStyle={{ flexGrow: 1, justifyContent: 'space-between', gap: 8 }}
                showsVerticalScrollIndicator={false}
              >
                {!over && opponent && fixture && userTeam ? (
                  <>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                        Próximo jogo
                      </Text>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                        Dia {fixture.day} · {atHome ? 'em casa' : 'fora'}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      {narrow ? (
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <View
                              style={{
                                minWidth: 44,
                                height: 28,
                                borderRadius: 5,
                                paddingHorizontal: 5,
                                backgroundColor: userPrimary,
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 15, color: onAccent(userPrimary) }}>
                                {tricodeOf(userTeam.id)}
                              </Text>
                            </View>
                            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                              {wins}–{losses}
                            </Text>
                          </View>
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.75}
                            style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 19, color: COLORS.text, textTransform: 'uppercase' }}
                          >
                            {getTeamNickname(userTeam)}
                          </Text>
                        </View>
                      ) : (
                        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <View
                            style={{
                              minWidth: 54,
                              height: 40,
                              borderRadius: 5,
                              paddingHorizontal: 6,
                              backgroundColor: userPrimary,
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 20, color: onAccent(userPrimary) }}>
                              {tricodeOf(userTeam.id)}
                            </Text>
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text
                              numberOfLines={1}
                              style={{ fontFamily: FONT.cond800, fontSize: 19, lineHeight: 22, color: COLORS.text, textTransform: 'uppercase' }}
                            >
                              {getTeamNickname(userTeam)}
                            </Text>
                            <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                              {wins}–{losses}
                            </Text>
                          </View>
                        </View>
                      )}

                      <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.muted, flexShrink: 0 }}>VS</Text>

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Ver ${getTeamNickname(opponent)}`}
                        onPress={league?.openTeam ? () => league.openTeam!(opponent.id) : undefined}
                        disabled={!league?.openTeam}
                        className="active:opacity-75"
                        style={narrow
                          ? { flex: 1, minWidth: 0, minHeight: LAYOUT.touch, alignItems: 'flex-end', justifyContent: 'center', gap: 2 }
                          : { flex: 1, minWidth: 0, minHeight: LAYOUT.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}
                      >
                        {narrow ? (
                          <>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                                {opponent.wins ?? 0}–{opponent.losses ?? 0}
                              </Text>
                              <View
                                style={{
                                  minWidth: 44,
                                  height: 28,
                                  borderRadius: 5,
                                  paddingHorizontal: 5,
                                  backgroundColor: oppPrimary,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 15, color: onAccent(oppPrimary) }}>
                                  {tricodeOf(opponent.id)}
                                </Text>
                              </View>
                            </View>
                            <Text
                              numberOfLines={1}
                              adjustsFontSizeToFit
                              minimumFontScale={0.75}
                              style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 19, color: COLORS.text, textTransform: 'uppercase', textAlign: 'right' }}
                            >
                              {getTeamNickname(opponent)}
                            </Text>
                          </>
                        ) : (
                          <>
                            <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
                              <Text
                                numberOfLines={1}
                                style={{ fontFamily: FONT.cond800, fontSize: 19, lineHeight: 22, color: COLORS.text, textTransform: 'uppercase' }}
                              >
                                {getTeamNickname(opponent)}
                              </Text>
                              <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                                {opponent.wins ?? 0}–{opponent.losses ?? 0}
                              </Text>
                            </View>
                            <View
                              style={{
                                minWidth: 54,
                                height: 40,
                                borderRadius: 5,
                                paddingHorizontal: 6,
                                backgroundColor: oppPrimary,
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 20, color: onAccent(oppPrimary) }}>
                                {tricodeOf(opponent.id)}
                              </Text>
                            </View>
                          </>
                        )}
                      </Pressable>
                    </View>

                    <View style={{ gap: 5 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 18, lineHeight: 20, color: COLORS.text }}>{winP}%</Text>
                        <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                          Chance de vitória
                        </Text>
                        <Text style={{ fontFamily: FONT.cond800, fontSize: 18, lineHeight: 20, color: COLORS.text }}>{100 - winP}%</Text>
                      </View>
                      <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', gap: 2 }}>
                        <View style={{ width: `${winP}%`, backgroundColor: userBar }} />
                        <View style={{ flex: 1, backgroundColor: oppBar }} />
                      </View>
                    </View>

                    {!narrow && (rival || revenge.length > 0) ? (
                      <View style={{ gap: 4 }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {rival ? <Tag color={COLORS.west}>Rival · {rivalryReason(rival)}</Tag> : null}
                          {revenge.map((p) => (
                            <Tag key={p.id} color={COLORS.textSoft}>{surname(p.name)} volta · +{REVENGE_BOOST}</Tag>
                          ))}
                        </View>
                        {rival ? (
                          <BodyText size={12.5} color={COLORS.dim}>
                            Vencer o rival dá ânimo (+{RIVAL_WIN_MORALE}) e embalo; perder pesa ({RIVAL_LOSS_MORALE}).
                          </BodyText>
                        ) : null}
                      </View>
                    ) : null}
                  </>
                ) : (
                  <>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                        {phase ? phase.eyebrow : `Temporada ${seasonNumber}`}
                      </Text>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                        {yearLabel}
                      </Text>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      {userTeam ? (
                        <View
                          style={{
                            minWidth: 58,
                            height: 44,
                            borderRadius: 6,
                            paddingHorizontal: 6,
                            backgroundColor: userPrimary,
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 21, color: onAccent(userPrimary) }}>
                            {tricodeOf(userTeam.id)}
                          </Text>
                        </View>
                      ) : null}
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: COLORS.text, textTransform: 'uppercase' }}>
                          {getTeamNickname(userTeam)}
                        </Text>
                        <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>
                          {wins}–{losses}{gp > 0 ? ` · ${confRank}º no ${confName}` : ''} · Jogo {played} de {GAMES_PER_SEASON}
                        </Text>
                      </View>
                    </View>

                    <View style={{ gap: 6 }}>
                      <BodyText size={13.5} color={COLORS.textSoft}>{phaseMessage}</BodyText>
                      <Meter
                        value={isSimulating || !over ? played / Math.max(1, GAMES_PER_SEASON) : 1}
                        height={6}
                        color={over ? COLORS.gold : userBar}
                      />
                    </View>
                  </>
                )}
              </ScrollView>

              {/* Pinned primary actions: always visible regardless of phase or screen height. */}
              <View style={{ flexDirection: 'row', gap: narrow ? 6 : 8, flexShrink: 0 }}>
                {over && phase && onGoToPhase ? (
                  <CtaButton
                    label={narrow
                      ? (phase.view === 'playoffs' ? 'Playoffs'
                        : phase.view === 'awards' ? 'Offseason'
                          : phase.view === 'draft' ? `Draft ${seasonStartYearOf(season)}`
                            : 'Agência livre')
                      : phase.label}
                    accessibilityLabel={phase.label}
                    onPress={() => onGoToPhase(phase.view)}
                    size={narrow ? 14 : 16}
                    style={{ flex: 1, minHeight: LAYOUT.touch, height: LAYOUT.touch, borderRadius: 12, paddingHorizontal: narrow ? 10 : 18 }}
                  />
                ) : busy ? (
                  <CtaButton
                    label={isSimulating ? 'Simulando…' : narrow ? 'Encerrada' : 'Temporada encerrada'}
                    accessibilityLabel={isSimulating ? 'Simulando…' : 'Temporada encerrada'}
                    onPress={() => {}}
                    disabled
                    size={narrow ? 14 : 16}
                    style={{ flex: 1, minHeight: LAYOUT.touch, height: LAYOUT.touch, borderRadius: 12, paddingHorizontal: narrow ? 10 : 18 }}
                  />
                ) : (
                  <>
                    {opponent && fixture && onWatchGame ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Assistir ao jogo"
                        onPress={() => onWatchGame(opponent, !!atHome)}
                        className="active:opacity-75"
                        style={{
                          flex: narrow ? 0.8 : 1,
                          height: LAYOUT.touch,
                          borderRadius: 12,
                          paddingHorizontal: narrow ? 6 : 10,
                          backgroundColor: COLORS.surface2,
                          borderWidth: 1,
                          borderColor: COLORS.ghostBorder,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                          style={{ fontFamily: FONT.cond800, fontSize: narrow ? 14 : 16, letterSpacing: narrow ? 0.5 : 0.8, color: COLORS.text, textTransform: 'uppercase' }}
                        >
                          {narrow ? 'Assistir' : 'Assistir ao jogo'}
                        </Text>
                      </Pressable>
                    ) : null}
                    <SplitCta
                      compact
                      label={narrow ? 'Simular 7d' : 'Simular 7 dias'}
                      accessibilityLabel="Simular 7 dias"
                      size={narrow ? 14 : 16}
                      paddingHorizontal={narrow ? 8 : 12}
                      onPress={() => onAdvance(sevenDays)}
                      menuLabel="Outras opções de simulação"
                      options={simOptions}
                      style={{ flex: opponent && fixture && onWatchGame ? (narrow ? 1.6 : 1.25) : 1 }}
                    />
                  </>
                )}
              </View>
            </View>

            {/* Next 5 days strip (or last 5 games once regular season ends). */}
            {!over && upcoming.length > 0 && userTeam ? (
              <View style={{ flexDirection: 'row', gap: 6, height: 52, flexShrink: 0 }}>
                {upcoming.map((g) => {
                  const home = g.homeTeamId === userTeam.id;
                  const opp = home ? g.awayTeamId : g.homeTeamId;
                  const isRivalGame = isRival(season.rivalries, opp);
                  return (
                    <Pressable
                      key={g.day}
                      accessibilityRole={onOpenCalendar ? 'button' : undefined}
                      accessibilityLabel={`Dia ${g.day}, ${home ? 'em casa contra' : 'fora contra'} ${tricodeOf(opp)}${isRivalGame ? ', rival' : ''}`}
                      onPress={onOpenCalendar}
                      disabled={!onOpenCalendar}
                      className="active:opacity-75"
                      style={{
                        flex: 1,
                        height: 52,
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 2,
                        backgroundColor: COLORS.surface,
                        borderRadius: 10,
                        borderWidth: isRivalGame ? 1 : 0,
                        borderColor: isRivalGame ? withAlpha(COLORS.west, 0.65) : 'transparent',
                      }}
                    >
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase' }}>
                        Dia {g.day}
                      </Text>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 18, color: COLORS.text }}>
                        {home ? '' : '@'}{tricodeOf(opp)}
                      </Text>
                    </Pressable>
                  );
                })}
                {Array.from({ length: 5 - upcoming.length }, (_, i) => (
                  <View key={`u${i}`} style={{ flex: 1 }} />
                ))}
              </View>
            ) : recent.length > 0 ? (
              <View style={{ flexDirection: 'row', gap: 6, height: 52, flexShrink: 0 }}>
                {recent.map((r) => (
                  <Pressable
                    key={r.day}
                    accessibilityRole={onOpenCalendar ? 'button' : undefined}
                    accessibilityLabel={`${r.won ? 'Vitória' : 'Derrota'} ${r.home ? 'contra' : 'no'} ${tricodeOf(r.opponentId)}, ${r.pf} a ${r.pa}`}
                    onPress={onOpenCalendar}
                    disabled={!onOpenCalendar}
                    className="active:opacity-75"
                    style={{
                      flex: 1,
                      height: 52,
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 1,
                      backgroundColor: COLORS.surface,
                      borderRadius: 10,
                      borderBottomWidth: 3,
                      borderBottomColor: r.won ? COLORS.good : COLORS.bad,
                    }}
                  >
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.text }}>
                      {r.home ? '' : '@'}{tricodeOf(r.opponentId)}
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, color: r.won ? COLORS.good : COLORS.bad }}>
                      {r.won ? 'V' : 'D'} {r.pf}-{r.pa}
                    </Text>
                  </Pressable>
                ))}
                {Array.from({ length: 5 - recent.length }, (_, i) => (
                  <View key={`r${i}`} style={{ flex: 1 }} />
                ))}
              </View>
            ) : null}
          </LandscapeCol>

          {/* ---------------------------------------------- right column (1) */}
          <LandscapeScrollCol flex={1} gap={10}>
            {eraPanel}

            {attention.length > 0 ? (
              <View style={{ backgroundColor: COLORS.surface, borderRadius: 14, paddingTop: 10, paddingHorizontal: 14, paddingBottom: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 6 }}>
                  <Text
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: 12,
                      letterSpacing: 1.1,
                      textTransform: 'uppercase',
                      color: attention.some((a) => a.tone === 'bad') ? COLORS.bad : COLORS.warn,
                    }}
                  >
                    Precisa da sua atenção
                  </Text>
                  <Text style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 18, color: COLORS.text }}>
                    {attention.length}
                  </Text>
                </View>
                {attention.map((a) => (
                  <Pressable
                    key={a.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${a.title}. ${a.detail}`}
                    onPress={onOpen ? () => onOpen(a.target) : undefined}
                    disabled={!onOpen}
                    className="active:opacity-75"
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: COLORS.lineStrong,
                      paddingVertical: 7,
                      minHeight: LAYOUT.touch,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 16, lineHeight: 18, color: COLORS.text }}>
                        {a.title}
                      </Text>
                      <Text numberOfLines={1} style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 17, color: COLORS.muted }}>
                        {a.detail}
                      </Text>
                    </View>
                    {onOpen ? <Text style={{ fontFamily: FONT.cond700, fontSize: 20, lineHeight: 22, color: COLORS.muted }}>›</Text> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* Owner target / pace / mandate summary */}
            <View style={{ backgroundColor: COLORS.surface, borderRadius: 14, paddingVertical: 9, paddingHorizontal: 14, gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ gap: 2 }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                    Meta
                  </Text>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 17, lineHeight: 20, color: COLORS.text }}>
                    {season.owner.targetWins} V
                  </Text>
                </View>
                <View style={{ gap: 2, alignItems: narrow ? 'flex-end' : 'flex-start' }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                    Ritmo
                  </Text>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 17, lineHeight: 20, color: played < 5 ? COLORS.muted : COLORS.text }}>
                    {played < 5 ? '—' : `${Math.round(paceWins)} V`}
                  </Text>
                </View>
                {narrow ? null : (
                  <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end', gap: 2 }}>
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                      Mandato
                    </Text>
                    <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 17, lineHeight: 20, color: COLORS.text }}>
                      {mandate.label}
                    </Text>
                  </View>
                )}
              </View>
              {narrow ? (
                <View style={{ gap: 2 }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                    Mandato
                  </Text>
                  <Text numberOfLines={2} style={{ fontFamily: FONT.cond800, fontSize: 16, lineHeight: 19, color: COLORS.text }}>
                    {mandate.label}
                  </Text>
                </View>
              ) : null}
              {played > 0 ? (
                <Meter
                  value={targetProgress}
                  height={4}
                  color={targetProgress >= 0.95 ? COLORS.good : targetProgress >= 0.7 ? COLORS.warn : COLORS.bad}
                />
              ) : null}
            </View>

            {/* Conference standings preview (3 neighbors) */}
            {userTeam && neighborRows.length > 0 ? (
              <View style={{ backgroundColor: COLORS.surface, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 6 }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.muted }}>
                    {confName}
                  </Text>
                  {onOpenStandings ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Ver a classificação completa"
                      onPress={onOpenStandings}
                      className="active:opacity-70"
                      style={{ minHeight: LAYOUT.touch, marginVertical: -13, paddingLeft: 8, justifyContent: 'center' }}
                    >
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.1, textTransform: 'uppercase', color: COLORS.text }}>
                        Tabela ›
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {neighborRows.map((t) => {
                  const seed = rankedConf.indexOf(t) + 1;
                  const isUserRow = t.id === season.userTeamId;
                  return (
                    <Pressable
                      key={t.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${seed}º ${getTeamNickname(t)}, ${t.wins ?? 0} vitórias e ${t.losses ?? 0} derrotas`}
                      onPress={league?.openTeam ? () => league.openTeam!(t.id) : undefined}
                      disabled={!league?.openTeam}
                      className="active:opacity-75"
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        minHeight: LAYOUT.touch,
                        borderTopWidth: 1,
                        borderTopColor: COLORS.lineStrong,
                        backgroundColor: isUserRow ? withAlpha(getTeamAccent(t.id).primary, 0.14) : 'transparent',
                        marginHorizontal: isUserRow ? -6 : 0,
                        paddingHorizontal: isUserRow ? 6 : 0,
                        borderRadius: isUserRow ? 6 : 0,
                      }}
                    >
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.muted, width: 18 }}>{seed}</Text>
                      <TeamBadge teamId={t.id} width={38} height={24} style={{ borderRadius: 5 }} />
                      <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text, flex: 1, minWidth: 0 }}>
                        {getTeamNickname(t)}
                      </Text>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
                        {t.wins ?? 0}–{t.losses ?? 0}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {/* Recent games + link to full calendar (skip recent strip when already shown on left) */}
            {showRecentOnRight || onOpenCalendar ? (
              <Panel padding={12} radius={14} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={[TYPE.label, { color: COLORS.muted }]}>{showRecentOnRight ? 'Últimos jogos' : 'Calendário'}</Text>
                  {onOpenCalendar ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Ver o calendário completo"
                      onPress={onOpenCalendar}
                      className="active:opacity-70"
                      style={{ minHeight: LAYOUT.touch, marginVertical: -13, paddingLeft: 8, justifyContent: 'center' }}
                    >
                      <Text style={[TYPE.label, { color: COLORS.text }]}>Ver tudo ›</Text>
                    </Pressable>
                  ) : null}
                </View>
                {showRecentOnRight ? (
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {recent.map((r) => (
                      <View
                        key={r.day}
                        accessibilityLabel={`${r.won ? 'Vitória' : 'Derrota'} ${r.home ? 'contra' : 'no'} ${tricodeOf(r.opponentId)}, ${r.pf} a ${r.pa}`}
                        style={{
                          flex: 1,
                          minHeight: LAYOUT.touch,
                          borderRadius: RADIUS.tag + 2,
                          backgroundColor: COLORS.surface2,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderBottomWidth: 3,
                          borderBottomColor: r.won ? COLORS.good : COLORS.bad,
                        }}
                      >
                        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.text }}>
                          {r.home ? '' : '@'}{tricodeOf(r.opponentId)}
                        </Text>
                        <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, color: r.won ? COLORS.good : COLORS.bad }}>
                          {r.won ? 'V' : 'D'} {r.pf}-{r.pa}
                        </Text>
                      </View>
                    ))}
                    {Array.from({ length: 5 - recent.length }, (_, i) => (
                      <View key={`lr${i}`} style={{ flex: 1 }} />
                    ))}
                  </View>
                ) : null}
              </Panel>
            ) : null}

            {notesPanel}

            {front.length > 0 ? (
              <Panel padding={0} radius={14}>
                {front.map((h, i) => (
                  <View
                    key={h.id}
                    style={{ gap: 2, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft }}
                  >
                    <Text numberOfLines={1} style={[TYPE.label, { color: headlineTone()[h.tone] }]}>{h.kicker}</Text>
                    <Text style={{ fontFamily: FONT.body600, fontSize: 14, lineHeight: 19, color: COLORS.text }}>{h.title}</Text>
                    {h.sub ? <BodyText size={12.5} color={COLORS.dim}>{h.sub}</BodyText> : null}
                  </View>
                ))}
              </Panel>
            ) : null}

            {promisePanel}
            {summaryPanel}
            {movesPanel}
            {retirementsPanel}

            {myEvents.length > 0 ? (
              <Panel padding={12} radius={14}>
                <SectionLabel>Seu time</SectionLabel>
                <View style={{ gap: 8, marginTop: 8 }}>
                  {myEvents.slice(0, 6).map((e, i) => (
                    <View key={i} style={{ flexDirection: 'row', gap: 9 }}>
                      <View
                        style={{
                          width: 3,
                          borderRadius: 2,
                          backgroundColor: e.type === 'injury' ? COLORS.warn : e.type === 'trade' ? COLORS.east : COLORS.good,
                        }}
                      />
                      <BodyText size={13} color={COLORS.textSoft} style={{ flex: 1 }}>{e.message}</BodyText>
                    </View>
                  ))}
                </View>
              </Panel>
            ) : null}

            {hasCup(season) ? <CupPanel cup={season.cup} teams={season.teams} /> : null}
          </LandscapeScrollCol>
        </LandscapeColumns>
      </LandscapeFrame>
    );
  }

  const phoneDock = (
    <Dock>
      {/* No sub: the bar on top already names the phase, and the note was cut. */}
      {over && phase && onGoToPhase ? (
        <CtaButton label={phase.label} onPress={() => onGoToPhase(phase.view)} />
      ) : busy ? (
        <CtaButton label={isSimulating ? 'Simulando…' : 'Temporada encerrada'} onPress={() => {}} disabled />
      ) : (
        <SplitCta
          label="Simular 7 dias"
          sub={`até o dia ${sevenDays}`}
          onPress={() => onAdvance(sevenDays)}
          menuLabel="Outros passos da simulação"
          options={[
            { label: '+1 dia', sub: `dia ${gp + 1}`, onPress: () => onAdvance(gp + 1) },
            ...(stop ? [{ label: stop.label, sub: `dia ${stop.target}`, onPress: () => onAdvance(stop.target) }] : []),
            { label: 'Simular temporada', sub: `${remaining} ${remaining === 1 ? 'jogo' : 'jogos'}`, onPress: () => onAdvance(days) },
          ]}
        />
      )}
    </Dock>
  );

  return (
    <Screen
      header={
        <ContextBar
          title={getTeamNickname(userTeam)}
          meta={barMeta}
          onBack={onHome}
          backA11y="Início e saves"
          lead={userTeam ? <TeamBadge teamId={userTeam.id} width={32} height={22} /> : null}
          right={
            <View
              accessibilityLabel={`Confiança do dono ${season.owner.confidence}%, ${ZONE_META[zone].label}`}
              className="flex-row items-center"
              style={{ gap: 6, borderWidth: 1, borderColor: withAlpha(zoneColor, 0.4), paddingHorizontal: 10, height: 30, borderRadius: RADIUS.pill }}
            >
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: zoneColor }} />
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Dono</Text>
              <Text style={{ fontFamily: FONT.cond800, fontSize: 15, color: zoneColor }}>{season.owner.confidence}%</Text>
            </View>
          }
        />
      }
      footer={phoneDock}
    >
      <Body top={0}>
        {eraPanel}
        {attentionPanel}

        {/* ------------------------------------------------------- next game */}
        {opponent && fixture && userTeam ? (
          <Panel padding={SPACE.md} style={{ gap: SPACE.sm }}>
            <View className="flex-row justify-between">
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Próximo jogo</Text>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Dia {fixture.day} · {atHome ? 'Em casa' : 'Fora'}</Text>
            </View>
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center" style={{ gap: 10 }}>
                <TeamBadge teamId={userTeam.id} width={44} height={44} />
                <Text style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.textSoft }}>{wins}–{losses}</Text>
              </View>
              <Text style={[TYPE.label, { letterSpacing: 2.4, color: COLORS.faint }]}>VS</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ver ${getTeamNickname(opponent)}`}
                onPress={league?.openTeam ? () => league.openTeam!(opponent.id) : undefined}
                disabled={!league?.openTeam}
                className="flex-row items-center active:opacity-70"
                style={{ gap: 10, minHeight: LAYOUT.touch }}
              >
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 16, color: COLORS.textSoft }}>
                    {opponent.wins ?? 0}–{opponent.losses ?? 0}
                  </Text>
                  <Text style={[TYPE.label, { color: COLORS.dim }]}>Ver time ›</Text>
                </View>
                <TeamBadge teamId={opponent.id} width={44} height={44} />
              </Pressable>
            </View>
            <View style={{ gap: 5 }}>
              <View className="flex-row" style={{ height: 8, borderRadius: 4, overflow: 'hidden', gap: 2 }}>
                <View style={{ width: `${Math.round(winPct * 100)}%`, backgroundColor: userBar }} />
                <View style={{ flex: 1, backgroundColor: oppBar }} />
              </View>
              <View className="flex-row justify-between items-center">
                <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.text }}>{Math.round(winPct * 100)}%</Text>
                <Text style={[TYPE.label, { color: COLORS.faint }]}>Chance de vitória</Text>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 15, color: COLORS.muted }}>{100 - Math.round(winPct * 100)}%</Text>
              </View>
            </View>
            {rival || revenge.length ? (
              <View style={{ gap: SPACE.xs }}>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                  {rival ? <Tag color={COLORS.west}>Rival · {rivalryReason(rival)}</Tag> : null}
                  {revenge.map((p) => (
                    <Tag key={p.id} color={COLORS.textSoft}>{surname(p.name)} volta · +{REVENGE_BOOST}</Tag>
                  ))}
                </View>
                {rival ? (
                  <BodyText size={13} color={COLORS.dim}>
                    Vencer o rival dá ânimo (+{RIVAL_WIN_MORALE}) e embalo; perder pesa ({RIVAL_LOSS_MORALE}).
                  </BodyText>
                ) : null}
              </View>
            ) : null}
            {onWatchGame ? (
              <GhostButton label="Assistir ao jogo" onPress={() => onWatchGame(opponent, !!atHome)} disabled={busy} />
            ) : null}
          </Panel>
        ) : null}

        {/* -------------------------------------------------- the owner's bar */}
        {/* Three short columns and a meter. The mandate is a phrase, so it gets
            two lines of its own instead of a big number cut at "Brigar pelo tít…". */}
        <Panel padding={SPACE.md} style={{ gap: SPACE.sm }}>
          <View className="flex-row" style={{ gap: SPACE.sm }}>
            <View style={{ width: 64 }}>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Meta</Text>
              <Stat size={20}>{season.owner.targetWins} V</Stat>
            </View>
            <View style={{ width: 76 }}>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Ritmo</Text>
              {/* A pace off one or two games ("82 V" after a 1-0 start) is noise. */}
              <Stat size={20} color={played < 5 ? COLORS.dim : COLORS.text}>{played < 5 ? '—' : `${Math.round(paceWins)} V`}</Stat>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Mandato</Text>
              <Text numberOfLines={2} style={[TYPE.headline, { color: COLORS.text, marginTop: 2 }]}>{mandate.label}</Text>
            </View>
          </View>
          <Meter
            value={played === 0 ? 0 : targetProgress}
            height={5}
            color={played === 0 ? COLORS.neutral : targetProgress >= 0.95 ? COLORS.good : targetProgress >= 0.7 ? COLORS.warn : COLORS.bad}
          />
        </Panel>

        {/* -------------------------------------------------------- calendar */}
        {/* The last five and the next five, readable; it replaces the strip of
            82 slivers that said "you lost some" and nothing about whom. */}
        {recent.length > 0 || upcoming.length > 0 ? (
          <Panel padding={SPACE.md} style={{ gap: SPACE.sm }}>
            <View className="flex-row items-center justify-between">
              <Text style={[TYPE.label, { color: COLORS.muted }]}>Calendário</Text>
              {onOpenCalendar ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Ver o calendário completo" onPress={onOpenCalendar} className="active:opacity-70" style={{ minHeight: LAYOUT.touch, marginVertical: -14, paddingLeft: 16, justifyContent: 'center' }}>
                  <Text style={[TYPE.label, { color: COLORS.text }]}>Ver tudo ›</Text>
                </Pressable>
              ) : null}
            </View>
            {recent.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={[TYPE.label, { color: COLORS.dim }]}>Últimos</Text>
                <View className="flex-row" style={{ gap: 6 }}>
                  {recent.map((r) => (
                    <View
                      key={r.day}
                      accessibilityLabel={`${r.won ? 'Vitória' : 'Derrota'} ${r.home ? 'contra' : 'no'} ${tricodeOf(r.opponentId)}, ${r.pf} a ${r.pa}`}
                      style={{ flex: 1, minHeight: LAYOUT.touch, borderRadius: RADIUS.tag + 2, backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: r.won ? COLORS.good : COLORS.bad }}
                    >
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text }}>{r.home ? '' : '@'}{tricodeOf(r.opponentId)}</Text>
                      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, color: r.won ? COLORS.good : COLORS.bad }}>{r.won ? 'V' : 'D'} {r.pf}-{r.pa}</Text>
                    </View>
                  ))}
                  {Array.from({ length: 5 - recent.length }, (_, i) => <View key={`r${i}`} style={{ flex: 1 }} />)}
                </View>
              </View>
            ) : null}
            {upcoming.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={[TYPE.label, { color: COLORS.dim }]}>Próximos</Text>
                <View className="flex-row" style={{ gap: 6 }}>
                  {upcoming.map((g) => {
                    const home = g.homeTeamId === userTeam!.id;
                    const opp = home ? g.awayTeamId : g.homeTeamId;
                    const isRivalGame = isRival(season.rivalries, opp);
                    return (
                      <View
                        key={g.day}
                        accessibilityLabel={`Dia ${g.day}, ${home ? 'em casa contra' : 'fora contra'} ${tricodeOf(opp)}${isRivalGame ? ', rival' : ''}`}
                        style={{ flex: 1, minHeight: LAYOUT.touch, borderRadius: RADIUS.tag + 2, borderWidth: 1, borderColor: isRivalGame ? withAlpha(COLORS.west, 0.6) : COLORS.line, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Text style={{ fontFamily: FONT.cond700, fontSize: 14, color: COLORS.text }}>{home ? '' : '@'}{tricodeOf(opp)}</Text>
                        <Text style={{ fontFamily: FONT.cond600, fontSize: 12, color: COLORS.dim }}>Dia {g.day}</Text>
                      </View>
                    );
                  })}
                  {Array.from({ length: 5 - upcoming.length }, (_, i) => <View key={`u${i}`} style={{ flex: 1 }} />)}
                </View>
              </View>
            ) : null}
          </Panel>
        ) : null}

        {notesPanel}

        {/* ------------------------------------------------------ headlines */}
        {front.length > 0 ? (
          <Panel padding={0}>
            {front.map((h, i) => (
              <View
                key={h.id}
                style={{ gap: 2, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.lineSoft }}
              >
                <Text numberOfLines={1} style={[TYPE.label, { color: headlineTone()[h.tone] }]}>{h.kicker}</Text>
                <Text style={{ fontFamily: FONT.body600, fontSize: 15, lineHeight: 20, color: COLORS.text }}>{h.title}</Text>
                {h.sub ? <BodyText size={13} color={COLORS.dim}>{h.sub}</BodyText> : null}
              </View>
            ))}
          </Panel>
        ) : null}

        {promisePanel}
        {summaryPanel}
        {movesPanel}
        {retirementsPanel}

        {/* ------------------------------------------------ your team's news */}
        {myEvents.length > 0 ? (
          <Panel padding={SPACE.md}>
            <SectionLabel>Seu time</SectionLabel>
            <View style={{ gap: SPACE.xs, marginTop: SPACE.xs }}>
              {myEvents.slice(0, 6).map((e, i) => (
                <View key={i} className="flex-row" style={{ gap: 9 }}>
                  <View
                    style={{
                      width: 3, borderRadius: 2,
                      backgroundColor: e.type === 'injury' ? COLORS.warn : e.type === 'trade' ? COLORS.east : COLORS.good,
                    }}
                  />
                  <BodyText size={13} color={COLORS.textSoft} style={{ flex: 1 }}>{e.message}</BodyText>
                </View>
              ))}
            </View>
          </Panel>
        ) : null}

        {hasCup(season) ? <CupPanel cup={season.cup} teams={season.teams} /> : null}

        {/* ----------------------------------------------------- standings */}
        {/* Your neighbors only; the whole table is one tap away in Liga. */}
        {userTeam ? (
          <Panel padding={SPACE.md}>
            <View className="flex-row items-center justify-between" style={{ marginBottom: SPACE.xxs }}>
              <Text style={[TYPE.label, { color: userTeam.conference === 'East' ? COLORS.east : COLORS.west }]}>{confName}</Text>
              {onOpenStandings ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Ver a classificação completa" onPress={onOpenStandings} hitSlop={{ top: 10, bottom: 10 }} className="active:opacity-70">
                  <Text style={[TYPE.label, { color: COLORS.text }]}>Tabela completa ›</Text>
                </Pressable>
              ) : null}
            </View>
            <StandingsTable teams={season.teams} conference={userTeam.conference} schedule={season.schedule} userTeamId={season.userTeamId} around={2} />
          </Panel>
        ) : null}
      </Body>
    </Screen>
  );
};

export default SimulationScreen;
