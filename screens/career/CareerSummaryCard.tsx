// Minha Carreira, etapa 5: cartão compartilhável do resumo da carreira
// (modelado em components/SeasonSummaryCard.tsx). No celular abre o menu de
// compartilhamento (react-native-view-shot + expo-sharing); na web baixa o PNG.
import React, { useMemo, useRef, useState } from 'react';
import { View, Text, Platform } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';

import { COLORS, FONT, LAYOUT, RADIUS } from '../../src/theme/tokens';
import { getTeamAccent, getTeamNickname, POSITIONS, tricodeOf } from '../../constants';
import type { CareerSeasonLine, CareerState } from '../../services/career/careerTypes';
import { me, myTeam } from '../../services/career/careerLeague';
import { hallOfFameProgress } from '../../services/career/careerLegacy';
import { Panel, GhostButton } from '../../components/ui/kit';
import { Label } from './careerUi';

const fmtInt = (n: number) => Math.round(n).toLocaleString('pt-BR');
const fmtDec = (n: number) => n.toFixed(1).replace('.', ',');

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'carreira';

const bestSeasonOf = (seasons: CareerSeasonLine[]): CareerSeasonLine | null => {
  if (!seasons.length) return null;
  return [...seasons].sort((a, b) =>
    b.ppg - a.ppg || b.ovr - a.ovr || (b.rpg + b.apg) - (a.rpg + a.apg),
  )[0];
};

const CareerSummaryCard: React.FC<{ career: CareerState }> = ({ career }) => {
  const ref = useRef<View>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const summary = useMemo(() => {
    const p = me(career);
    if (!p) return null;
    const ret = career.retirement;
    const c = p.career;
    const st = p.seasonStats;
    const addLive = !p.retired && !!st && st.gp > 0;

    const gp = (c?.gp ?? 0) + (addLive ? st.gp : 0);
    const pts = (c?.pts ?? 0) + (addLive ? Math.round(st.ppg * st.gp) : 0);
    const reb = (c?.reb ?? 0) + (addLive ? Math.round(st.rpg * st.gp) : 0);
    const ast = (c?.ast ?? 0) + (addLive ? Math.round(st.apg * st.gp) : 0);

    const teamIds: string[] = [];
    for (const s of career.seasons) {
      if (!teamIds.includes(s.teamId)) teamIds.push(s.teamId);
    }
    const curTeam = myTeam(career);
    if (!p.retired && curTeam && !teamIds.includes(curTeam.id)) {
      teamIds.push(curTeam.id);
    }
    const teamsText = teamIds.length
      ? teamIds
          .map((id) => {
            const tm = career.league.teams.find((x) => x.id === id);
            return tm ? getTeamNickname(tm) : tricodeOf(id);
          })
          .join(', ')
      : 'Sem time';

    const accentTeamId = teamIds[teamIds.length - 1] ?? curTeam?.id;
    const accent = getTeamAccent(accentTeamId);

    const seasonsCount = ret?.seasons ?? career.seasons.length;
    const seasonsLabel = seasonsCount === 0
      ? '1ª temporada em andamento'
      : seasonsCount === 1
        ? '1 temporada'
        : `${seasonsCount} temporadas`;

    const best = bestSeasonOf(career.seasons);
    const bestSeasonText = best
      ? `${best.label} (${tricodeOf(best.teamId)}): ${fmtDec(best.ppg)} pts · ${fmtDec(best.rpg)} reb · ${fmtDec(best.apg)} ast`
      : addLive
        ? `Temporada atual: ${fmtDec(st.ppg)} pts · ${fmtDec(st.rpg)} reb · ${fmtDec(st.apg)} ast`
        : 'Primeira temporada em andamento.';

    const allHonors = career.seasons.flatMap((s) => s.honors);
    const honorCounts = new Map<string, number>();
    for (const h of allHonors) honorCounts.set(h, (honorCounts.get(h) ?? 0) + 1);
    const honorsText = allHonors.length
      ? [...honorCounts.entries()].map(([h, n]) => (n > 1 ? `${h} ×${n}` : h)).join(' · ')
      : 'Nenhum prêmio registrado.';

    const hof = hallOfFameProgress(career);
    const hofTitle = ret
      ? (ret.inducted ? 'Eleito ao Hall da Fama' : 'Fora do Hall da Fama')
      : hof.label;
    const hofDetail = ret
      ? `${fmtDec(ret.hofScore)} pontos de currículo`
      : `${fmtDec(hof.score)} de ${hof.needed} pontos`;
    const hofGold = ret ? ret.inducted : hof.frac >= 1;

    return {
      name: p.name,
      number: p.number,
      position: POSITIONS[p.pos] ?? p.pos,
      teamsText,
      seasonsLabel,
      gp,
      pts,
      reb,
      ast,
      bestSeasonText,
      honorsText,
      hofTitle,
      hofDetail,
      hofGold,
      accent,
    };
  }, [career]);

  if (!summary) return null;

  const share = async () => {
    if (!ref.current || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const web = Platform.OS === 'web';
      const uri = await captureRef(ref, { format: 'png', quality: 1, result: web ? 'data-uri' : 'tmpfile' });
      if (web) {
        const a = document.createElement('a');
        a.href = uri;
        a.download = `resumo-carreira-${slugify(summary.name)}.png`;
        a.click();
        setNote('Imagem baixada.');
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Resumo da carreira' });
      } else {
        setNote('Este aparelho não tem para onde compartilhar.');
      }
    } catch (e) {
      console.warn('[resumo-carreira] captura falhou', e);
      setNote('Não foi possível gerar a imagem.');
    } finally {
      setBusy(false);
    }
  };

  const actionLabel = busy
    ? 'Gerando imagem'
    : Platform.OS === 'web'
      ? 'Baixar imagem'
      : 'Compartilhar imagem';

  const statRows: [string, string][][] = [
    [
      ['Jogos', fmtInt(summary.gp)],
      ['Pontos', fmtInt(summary.pts)],
    ],
    [
      ['Rebotes', fmtInt(summary.reb)],
      ['Assistências', fmtInt(summary.ast)],
    ],
  ];

  return (
    <Panel padding={14} radius={RADIUS.card} style={{ gap: 12 }}>
      <Label>Imagem do resumo</Label>

      {/* Cartão capturado como PNG: paleta escura fixa para ficar igual em qualquer tema. */}
      <View
        ref={ref}
        collapsable={false}
        style={{ backgroundColor: '#0B0B0D', borderRadius: 14, overflow: 'hidden' }}
      >
        <View style={{ height: 5, backgroundColor: summary.accent.primary }} />
        <View style={{ padding: 16, gap: 12 }}>
          <View style={{ gap: 4 }}>
            <Text
              style={{
                fontFamily: FONT.cond700,
                fontSize: 13,
                letterSpacing: 1.4,
                color: '#9A988F',
                textTransform: 'uppercase',
              }}
            >
              Minha carreira · #{summary.number} · {summary.position}
            </Text>
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: 28,
                lineHeight: 30,
                color: '#F3F1EC',
                textTransform: 'uppercase',
              }}
            >
              {summary.name}
            </Text>
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: 13,
                lineHeight: 18,
                color: '#C9C6C0',
              }}
            >
              {summary.seasonsLabel} · {summary.teamsText}
            </Text>
          </View>

          <View style={{ gap: 8 }}>
            {statRows.map((row, rowIdx) => (
              <View key={rowIdx} style={{ flexDirection: 'row', gap: 8 }}>
                {row.map(([label, val]) => (
                  <View
                    key={label}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      borderRadius: 10,
                      backgroundColor: '#141417',
                      borderWidth: 1,
                      borderColor: '#26262B',
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      gap: 2,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: FONT.cond800,
                        fontSize: 22,
                        lineHeight: 24,
                        color: '#F3F1EC',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {val}
                    </Text>
                    <Text
                      style={{
                        fontFamily: FONT.cond700,
                        fontSize: 13,
                        letterSpacing: 0.8,
                        color: '#9A988F',
                        textTransform: 'uppercase',
                      }}
                    >
                      {label}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>

          <View style={{ borderTopWidth: 1, borderTopColor: '#26262B', paddingTop: 10, gap: 3 }}>
            <Text
              style={{
                fontFamily: FONT.cond700,
                fontSize: 13,
                letterSpacing: 1.1,
                color: '#9A988F',
                textTransform: 'uppercase',
              }}
            >
              Melhor temporada
            </Text>
            <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, lineHeight: 18.5, color: '#F3F1EC' }}>
              {summary.bestSeasonText}
            </Text>
          </View>

          <View style={{ borderTopWidth: 1, borderTopColor: '#26262B', paddingTop: 10, gap: 3 }}>
            <Text
              style={{
                fontFamily: FONT.cond700,
                fontSize: 13,
                letterSpacing: 1.1,
                color: '#9A988F',
                textTransform: 'uppercase',
              }}
            >
              Prêmios
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 18.5, color: '#F3F1EC' }}>
              {summary.honorsText}
            </Text>
          </View>

          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: '#26262B',
              paddingTop: 10,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <View style={{ gap: 2 }}>
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  letterSpacing: 1.1,
                  color: summary.hofGold ? '#E8C26A' : '#9A988F',
                  textTransform: 'uppercase',
                }}
              >
                Hall da Fama
              </Text>
              <Text
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: 18,
                  color: summary.hofGold ? '#E8C26A' : '#F3F1EC',
                  textTransform: 'uppercase',
                }}
              >
                {summary.hofTitle}
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: '#C9C6C0' }}>
              {summary.hofDetail}
            </Text>
          </View>

          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 1.8,
              color: '#77757F',
              textTransform: 'uppercase',
            }}
          >
            NBA Manager
          </Text>
        </View>
      </View>

      <GhostButton
        label={actionLabel}
        onPress={share}
        disabled={busy}
        style={{ minHeight: LAYOUT.touch }}
      />
      {note ? (
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>
          {note}
        </Text>
      ) : null}
    </Panel>
  );
};

export default CareerSummaryCard;
