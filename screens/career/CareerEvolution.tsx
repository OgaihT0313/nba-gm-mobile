// Minha Carreira, etapa 4: tela Evolução (Habilidades / Atributos / Treino).
// Desenho aprovado: .desenho/carreira-2.jpg (quadro de cima à esquerda).
//   - Abas no topo no lugar do cabeçalho: Habilidades / Atributos / Treino, pontos à direita.
//   - Deitado (832x384 e 740x360): as três abas cabem sem rolar.
//   - Em pé (384x832): 3 colunas estreitas com painel embaixo alcançável.
//   - PC (1366x768): aproveita até 1120 px.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT, RADIUS, darken, withAlpha } from '../../src/theme/tokens';
import type { PlayerAttributes } from '../../types';
import { useLandscape } from '../../components/ui/useLandscape';
import { useDesktop } from '../../components/desktop/useDesktop';
import type { CareerState, WeeklyTraining } from '../../services/career/careerTypes';
import { me } from '../../services/career/careerLeague';
import { styleById } from '../../services/career/careerCreate';
import {
  canSpend,
  daysToNextTraining,
  pointCost,
  ratingProgress,
  standoutGamesThisWeek,
  weeklyTrainingPreview,
} from '../../services/career/careerTrust';
import {
  CAREER_SKILLS,
  SKILL_COLUMNS,
  columnRating,
  skillById,
  skillStatus,
  skillZonePreview,
  type SkillId,
} from '../../services/career/careerSkills';
import { staminaOf } from '../../services/career/careerStories';
import { buzzSuccess } from '../../services/haptics';

type EvoTab = 'skills' | 'attributes' | 'training';

const EVO_TABS: { id: EvoTab; label: string }[] = [
  { id: 'skills', label: 'Habilidades' },
  { id: 'attributes', label: 'Atributos' },
  { id: 'training', label: 'Treino' },
];

const ATTR_LABEL: Record<keyof PlayerAttributes, string> = {
  shooting: 'Arremesso',
  finishing: 'Finalização',
  playmaking: 'Armação',
  perimeterD: 'Def. perímetro',
  interiorD: 'Def. interior',
  rebounding: 'Rebote',
  athleticism: 'Atletismo',
};

const LEFT_ATTRS: (keyof PlayerAttributes)[] = ['shooting', 'finishing', 'playmaking', 'athleticism'];
const RIGHT_ATTRS: (keyof PlayerAttributes)[] = ['perimeterD', 'interiorD', 'rebounding'];
const ALL_ATTRS: (keyof PlayerAttributes)[] = [
  'shooting',
  'finishing',
  'playmaking',
  'perimeterD',
  'interiorD',
  'rebounding',
  'athleticism',
];

export interface EvolutionActions {
  openSkill: (id: SkillId) => void;
  spend: (k: keyof PlayerAttributes) => void;
  setTraining: (t: WeeklyTraining) => void;
}

const pointsWord = (n: number) => (n === 1 ? 'ponto' : 'pontos');

/** Escolhe a primeira habilidade disponível (ou a próxima desbloqueável) ao abrir a aba. */
const pickInitialSkill = (career: CareerState): SkillId => {
  for (const col of SKILL_COLUMNS) {
    for (const id of col.skills) {
      if (skillStatus(career, id).state === 'available') return id;
    }
  }
  for (const col of SKILL_COLUMNS) {
    for (const id of col.skills) {
      if (skillStatus(career, id).state === 'no_points') return id;
    }
  }
  for (const col of SKILL_COLUMNS) {
    for (const id of col.skills) {
      if (skillStatus(career, id).state === 'locked') return id;
    }
  }
  return CAREER_SKILLS[0].id;
};

/* ------------------------------------------------------------------ */
/* Peças auxiliares                                                    */
/* ------------------------------------------------------------------ */

const ZoneBar: React.FC<{
  label: string;
  widthFrac: number;
  highlight?: boolean;
}> = ({ label, widthFrac, highlight = false }) => {
  const pct = Math.max(4, Math.min(100, widthFrac * 100));
  const leftPct = (100 - pct) / 2;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text
        style={{
          width: 48,
          fontFamily: FONT.body500,
          fontSize: 13,
          lineHeight: 16,
          color: highlight ? COLORS.textSoft : COLORS.muted,
        }}
      >
        {label}
      </Text>
      <View
        style={{
          flex: 1,
          height: 10,
          borderRadius: 5,
          backgroundColor: COLORS.sunken,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${leftPct}%`,
            width: `${pct}%`,
            borderRadius: 3,
            backgroundColor: highlight ? COLORS.good : withAlpha(COLORS.good, 0.55),
          }}
        />
      </View>
    </View>
  );
};

const FourSteps: React.FC<{ done: number; color: string }> = ({ done, color }) => (
  <View style={{ flexDirection: 'row', gap: 3 }}>
    {[0, 1, 2, 3].map((i) => (
      <View
        key={i}
        style={{
          flex: 1,
          height: 5,
          borderRadius: 2.5,
          backgroundColor: i < done ? color : COLORS.sunken,
        }}
      />
    ))}
  </View>
);

/* ------------------------------------------------------------------ */
/* CareerEvolution                                                     */
/* ------------------------------------------------------------------ */

const CareerEvolution: React.FC<{
  career: CareerState;
  actions: EvolutionActions;
}> = ({ career, actions }) => {
  const insets = useSafeAreaInsets();
  const landscape = useLandscape();
  const desktop = useDesktop();
  const { width: viewportW } = useWindowDimensions();
  const narrowLand = landscape && viewportW < 780;

  const [subTab, setSubTab] = useState<EvoTab>('skills');
  const [selectedId, setSelectedId] = useState<SkillId>(() => pickInitialSkill(career));
  const [justOpenedId, setJustOpenedId] = useState<SkillId | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const p = me(career);
  const style = styleById(career.creation.style);
  const selectedSkill = skillById(selectedId) ?? CAREER_SKILLS[0];
  const selectedStatus = skillStatus(career, selectedSkill.id);
  const selectedPreview = useMemo(() => skillZonePreview(selectedSkill.id, p), [selectedSkill.id, p]);
  const selectedCol = SKILL_COLUMNS.find((c) => c.id === selectedSkill.column) ?? SKILL_COLUMNS[0];

  const handleOpenSkill = (id: SkillId) => {
    if (skillStatus(career, id).state !== 'available') return;
    actions.openSkill(id);
    buzzSuccess();
    setJustOpenedId(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => {
      flashTimer.current = null;
      setJustOpenedId(null);
    }, 1600);
  };

  /* --- Faixa do topo (no lugar do cabeçalho) --- */
  const topBar = (
    <View
      style={{
        paddingTop: desktop ? 0 : insets.top,
        backgroundColor: COLORS.bg,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.line,
        flexShrink: 0,
      }}
    >
      <View
        style={{
          height: 46,
          width: '100%',
          maxWidth: desktop ? 1120 : undefined,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: desktop ? 24 : landscape ? 12 : 10,
          gap: 8,
        }}
      >
        <View
          accessibilityRole="tablist"
          accessibilityLabel="Abas de evolução"
          style={{ flexDirection: 'row', alignItems: 'center', gap: desktop ? 10 : landscape ? 4 : 2 }}
        >
          {EVO_TABS.map((t) => {
            const active = subTab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityLabel={`${t.label}, ${active ? 'selecionada' : 'aba'}`}
                aria-selected={active}
                onPress={() => setSubTab(t.id)}
                className="active:opacity-75"
                style={{
                  minHeight: LAYOUT.touch,
                  height: 45,
                  paddingHorizontal: desktop ? 12 : landscape ? 10 : 8,
                  justifyContent: 'center',
                  alignItems: 'center',
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: desktop ? 16 : landscape ? 15 : 14,
                    letterSpacing: 0.7,
                    textTransform: 'uppercase',
                    color: active ? COLORS.text : COLORS.muted,
                  }}
                >
                  {t.label}
                </Text>
                <View
                  style={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: 0,
                    height: 3,
                    borderRadius: 1.5,
                    backgroundColor: active ? COLORS.good : 'transparent',
                  }}
                />
              </Pressable>
            );
          })}
        </View>

        <View
          accessible
          accessibilityLabel={`${career.devPoints} ${pointsWord(career.devPoints)} de evolução disponíveis`}
          style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, flexShrink: 0 }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: desktop ? 21 : 19,
              color: COLORS.warn,
              fontVariant: ['tabular-nums'],
            }}
          >
            {career.devPoints}
          </Text>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 0.6,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            {career.devPoints === 1 ? 'ponto' : 'pontos'}
          </Text>
        </View>
      </View>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* Aba 1: Habilidades                                               */
  /* ---------------------------------------------------------------- */
  const renderSkillCard = (id: SkillId, compact: boolean, portrait: boolean) => {
    const def = skillById(id)!;
    const st = skillStatus(career, id);
    const selected = selectedSkill.id === id;
    const isFresh = justOpenedId === id;

    let bg = COLORS.surface;
    let borderColor = COLORS.line;
    let borderWidth = 1;
    let titleColor = COLORS.textSoft;
    let subColor = COLORS.dim;
    let subText = 'Bloqueada';
    let a11yState = `bloqueada, ${st.reason ?? ''}`;

    if (st.state === 'open') {
      bg = isFresh ? withAlpha(COLORS.good, 0.34) : withAlpha(COLORS.good, 0.22);
      borderColor = selected || isFresh ? COLORS.good : withAlpha(COLORS.good, 0.42);
      borderWidth = selected || isFresh ? 2 : 1;
      titleColor = COLORS.text;
      subColor = COLORS.good;
      subText = isFresh ? 'Aberta!' : 'Aberta';
      a11yState = 'aberta';
    } else if (st.state === 'available') {
      if (selected) {
        bg = COLORS.ctaFill;
        borderColor = COLORS.ctaFill;
        borderWidth = 2;
        titleColor = COLORS.ctaInk;
        subColor = darken(COLORS.warn, 0.42);
      } else {
        bg = COLORS.surface2;
        borderColor = withAlpha(COLORS.warn, 0.55);
        borderWidth = 1.5;
        titleColor = COLORS.text;
        subColor = COLORS.warn;
      }
      subText = `${def.cost} ${pointsWord(def.cost)}`;
      a11yState = `disponível, custa ${def.cost} ${pointsWord(def.cost)}`;
    } else if (st.state === 'no_points') {
      bg = selected ? COLORS.surface2 : COLORS.surface;
      borderColor = selected ? COLORS.text : COLORS.lineStrong;
      borderWidth = selected ? 2 : 1;
      titleColor = COLORS.text;
      subColor = COLORS.muted;
      subText = `${def.cost} ${pointsWord(def.cost)}`;
      a11yState = `faltam pontos, ${st.reason ?? ''}`;
    } else if (selected) {
      bg = COLORS.surface2;
      borderColor = COLORS.textSoft;
      borderWidth = 2;
    }

    return (
      <Pressable
        key={id}
        accessibilityRole="button"
        accessibilityLabel={`${def.name}, ${a11yState}`}
        aria-selected={selected}
        onPress={() => setSelectedId(id)}
        className="active:opacity-80"
        style={{
          flex: compact ? 1 : undefined,
          minHeight: compact ? LAYOUT.touch : portrait ? 56 : 70,
          borderRadius: compact ? 10 : 12,
          backgroundColor: bg,
          borderWidth,
          borderColor,
          paddingHorizontal: portrait ? 7 : compact ? 9 : 12,
          paddingVertical: compact ? 5 : 8,
          justifyContent: 'center',
          gap: 1,
        }}
      >
        <Text
          style={{
            fontFamily: FONT.cond800,
            fontSize: portrait ? 13 : compact ? (narrowLand ? 13.5 : 14.5) : 16,
            lineHeight: portrait ? 15 : compact ? 16 : 19,
            color: titleColor,
          }}
        >
          {def.name}
        </Text>
        <Text
          style={{
            fontFamily: FONT.body500,
            fontSize: 13,
            lineHeight: 15,
            color: subColor,
          }}
        >
          {subText}
        </Text>
      </Pressable>
    );
  };

  const renderSkillColumns = (compact: boolean, portrait: boolean) => (
    <View
      style={{
        flex: compact || desktop ? 1.65 : undefined,
        flexDirection: 'row',
        gap: portrait ? 6 : compact ? 7 : 12,
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {SKILL_COLUMNS.map((col) => {
        const rating = columnRating(p, col.id);
        return (
          <View
            key={col.id}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              gap: compact ? 5 : 8,
            }}
          >
            <View
              accessible
              accessibilityLabel={`${col.label}, nota ${rating}`}
              style={{
                flexDirection: 'row',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                paddingHorizontal: 2,
                gap: 4,
              }}
            >
              <Text
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: portrait ? 13 : compact ? 13.5 : 15,
                  letterSpacing: 0.6,
                  color: COLORS.text,
                  textTransform: 'uppercase',
                }}
              >
                {col.label}
              </Text>
              <Text
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: portrait ? 14 : compact ? 15 : 17,
                  color: COLORS.textSoft,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {rating}
              </Text>
            </View>
            <View style={{ flex: compact ? 1 : undefined, gap: compact ? 5 : 8 }}>
              {col.skills.map((id) => renderSkillCard(id, compact, portrait))}
            </View>
          </View>
        );
      })}
    </View>
  );

  const renderDetailPanel = (compact: boolean) => {
    const beforePct = Math.round(selectedPreview.beforeChance * 100);
    const afterPct = Math.round(selectedPreview.afterChance * 100);
    const justOpened = justOpenedId === selectedSkill.id;
    const btnText = `Abrir · ${selectedSkill.cost} ${pointsWord(selectedSkill.cost)}`;

    return (
      <View
        style={{
          width: compact ? (narrowLand ? 236 : 268) : desktop ? 344 : undefined,
          flexShrink: 0,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: justOpened ? COLORS.good : COLORS.line,
          padding: compact ? (narrowLand ? 10 : 12) : 16,
          justifyContent: 'space-between',
          gap: compact ? 6 : 12,
        }}
      >
        <View style={{ gap: compact ? 3 : 6 }}>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 0.9,
              color: COLORS.muted,
              textTransform: 'uppercase',
            }}
          >
            {selectedCol.label} · nota {selectedSkill.minRating}
          </Text>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: compact ? 20 : 24,
              lineHeight: compact ? 22 : 26,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {selectedSkill.name}
          </Text>
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: compact ? 13 : 14,
              lineHeight: compact ? 17 : 20,
              color: COLORS.textSoft,
            }}
          >
            {selectedSkill.description}
          </Text>
        </View>

        <View style={{ gap: compact ? 5 : 8 }}>
          {selectedPreview.changesZone ? (
            <View style={{ gap: compact ? 4 : 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 13,
                    letterSpacing: 0.8,
                    color: COLORS.muted,
                    textTransform: 'uppercase',
                  }}
                >
                  Zona certa
                </Text>
                <Text
                  style={{
                    fontFamily: FONT.cond800,
                    fontSize: 13.5,
                    color: COLORS.good,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {beforePct}% → {afterPct}%
                </Text>
              </View>
              <ZoneBar label="Antes" widthFrac={selectedPreview.beforeWidth} />
              <ZoneBar label="Depois" widthFrac={selectedPreview.afterWidth} highlight />
              {selectedPreview.extraLines.map((line, i) => (
                <Text
                  key={i}
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    lineHeight: 16.5,
                    color: COLORS.textSoft,
                  }}
                >
                  {line}
                </Text>
              ))}
            </View>
          ) : (
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  letterSpacing: 0.8,
                  color: COLORS.muted,
                  textTransform: 'uppercase',
                }}
              >
                Efeito no lance
              </Text>
              {selectedPreview.extraLines.map((line, i) => (
                <Text
                  key={i}
                  style={{
                    fontFamily: FONT.body500,
                    fontSize: 13,
                    lineHeight: 17,
                    color: COLORS.textSoft,
                  }}
                >
                  {line}
                </Text>
              ))}
            </View>
          )}
          <Text
            style={{
              fontFamily: FONT.body500,
              fontSize: 13,
              lineHeight: 16,
              color: COLORS.muted,
            }}
          >
            Valem nos lances jogados em quadra.
          </Text>
        </View>

        {selectedStatus.state === 'available' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Abrir ${selectedSkill.name}, custa ${selectedSkill.cost} ${pointsWord(selectedSkill.cost)}`}
            onPress={() => handleOpenSkill(selectedSkill.id)}
            className="active:opacity-75"
            style={{
              minHeight: LAYOUT.touch,
              height: compact ? 44 : 48,
              borderRadius: 12,
              backgroundColor: COLORS.ctaFill,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 12,
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: compact ? 15 : 16,
                letterSpacing: 0.8,
                color: COLORS.ctaInk,
                textTransform: 'uppercase',
              }}
            >
              {btnText}
            </Text>
          </Pressable>
        ) : selectedStatus.state === 'open' ? (
          <View
            accessible
            accessibilityLabel={`${selectedSkill.name}, habilidade aberta`}
            style={{
              minHeight: LAYOUT.touch,
              borderRadius: 12,
              backgroundColor: justOpened ? withAlpha(COLORS.good, 0.25) : withAlpha(COLORS.good, 0.14),
              borderWidth: 1,
              borderColor: justOpened ? COLORS.good : withAlpha(COLORS.good, 0.45),
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            <Text
              style={{
                fontFamily: FONT.cond800,
                fontSize: 14,
                letterSpacing: 0.8,
                color: COLORS.good,
                textTransform: 'uppercase',
              }}
            >
              {justOpened ? '✓ Habilidade aberta' : 'Aberta'}
            </Text>
          </View>
        ) : (
          <View
            accessible
            accessibilityLabel={`${selectedSkill.name}, ${selectedStatus.reason ?? 'bloqueada'}`}
            style={{
              minHeight: LAYOUT.touch,
              borderRadius: 12,
              backgroundColor: COLORS.surface2,
              borderWidth: 1,
              borderColor: COLORS.lineStrong,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
              paddingVertical: 6,
            }}
          >
            <Text
              style={{
                fontFamily: FONT.body600,
                fontSize: 13,
                lineHeight: 16.5,
                color: selectedStatus.state === 'no_points' ? COLORS.warn : COLORS.textSoft,
                textAlign: 'center',
              }}
            >
              {selectedStatus.reason}
            </Text>
          </View>
        )}
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Aba 2: Atributos                                                 */
  /* ---------------------------------------------------------------- */
  const prog = useMemo(() => ratingProgress(career), [career]);
  const atCeiling = !!p && p.ovr >= career.ceiling;

  const renderAttrRow = (k: keyof PlayerAttributes, compact: boolean) => {
    const v = Math.round(p?.attributes?.[k] ?? 60);
    const ok = canSpend(career, k);
    const cost = pointCost(v);
    const barColor = style.strengths.includes(k)
      ? COLORS.good
      : k === style.weakness
        ? COLORS.warn
        : COLORS.text;
    const fillPct = Math.max(0, Math.min(1, (v - 40) / (99 - 40))) * 100;
    const statusText = ok.ok
      ? `disponível por ${cost} ${pointsWord(cost)}`
      : (ok.reason ?? 'bloqueado');

    return (
      <View
        key={k}
        style={{
          flex: compact ? 1 : undefined,
          minHeight: compact ? LAYOUT.touch : 52,
          borderRadius: 12,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          paddingHorizontal: compact ? 10 : 12,
          paddingVertical: compact ? 4 : 6,
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 8 : 10,
        }}
      >
        <Text
          style={{
            width: compact ? 92 : 108,
            fontFamily: FONT.cond700,
            fontSize: 13.5,
            color: COLORS.textSoft,
            textTransform: 'uppercase',
          }}
        >
          {ATTR_LABEL[k]}
        </Text>
        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: COLORS.sunken, overflow: 'hidden' }}>
          <View style={{ width: `${fillPct}%`, height: '100%', backgroundColor: barColor }} />
        </View>
        <Text
          style={{
            width: 26,
            textAlign: 'right',
            fontFamily: FONT.cond800,
            fontSize: 16,
            color: COLORS.text,
            fontVariant: ['tabular-nums'],
          }}
        >
          {v}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Melhorar ${ATTR_LABEL[k]}, valor ${v}, ${statusText}`}
          aria-disabled={!ok.ok}
          onPress={ok.ok ? () => actions.spend(k) : undefined}
          className="active:opacity-75"
          style={{
            minWidth: 68,
            minHeight: LAYOUT.touch,
            borderRadius: 10,
            paddingHorizontal: 10,
            backgroundColor: ok.ok ? COLORS.ctaFill : COLORS.sunken,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 14,
              color: ok.ok ? COLORS.ctaInk : COLORS.dim,
              fontVariant: ['tabular-nums'],
            }}
          >
            +1 · {cost}
          </Text>
        </Pressable>
      </View>
    );
  };

  const renderAttrSummary = (compact: boolean) => {
    const offNeed = prog.offLeft === 1 ? 'Falta 1 ponto para +1' : `Faltam ${prog.offLeft} pontos para +1`;
    const defNeed = prog.defLeft === 1 ? 'Falta 1 ponto para +1' : `Faltam ${prog.defLeft} pontos para +1`;
    return (
      <View
        style={{
          flexDirection: 'row',
          gap: compact ? 8 : 12,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          paddingHorizontal: compact ? 12 : 16,
          paddingVertical: compact ? 8 : 12,
          alignItems: 'center',
        }}
      >
        <View
          accessible
          accessibilityLabel={`Geral ${p?.ovr ?? 0}`}
          style={{ minWidth: compact ? 64 : 84, alignItems: 'flex-start' }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>
            Geral
          </Text>
          <Text style={{ fontFamily: FONT.cond800, fontSize: compact ? 24 : 28, lineHeight: compact ? 26 : 30, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
            {p?.ovr ?? 0}
          </Text>
        </View>

        <View
          accessible
          accessibilityLabel={`Ataque ${p?.off ?? 0}. ${offNeed}`}
          style={{ flex: 1, gap: 3, borderLeftWidth: 1, borderLeftColor: COLORS.line, paddingLeft: compact ? 10 : 14 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>
              Ataque
            </Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: compact ? 18 : 20, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
              {p?.off ?? 0}
            </Text>
          </View>
          <FourSteps done={prog.offDone} color={COLORS.good} />
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 15, color: COLORS.muted }}>
            {compact ? `${prog.offLeft} p/ +1 Ataque` : offNeed}
          </Text>
        </View>

        <View
          accessible
          accessibilityLabel={`Defesa ${p?.def ?? 0}. ${defNeed}`}
          style={{ flex: 1, gap: 3, borderLeftWidth: 1, borderLeftColor: COLORS.line, paddingLeft: compact ? 10 : 14 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted, textTransform: 'uppercase' }}>
              Defesa
            </Text>
            <Text style={{ fontFamily: FONT.cond800, fontSize: compact ? 18 : 20, color: COLORS.text, fontVariant: ['tabular-nums'] }}>
              {p?.def ?? 0}
            </Text>
          </View>
          <FourSteps done={prog.defDone} color={COLORS.info} />
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 15, color: COLORS.muted }}>
            {compact ? `${prog.defLeft} p/ +1 Defesa` : defNeed}
          </Text>
        </View>
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Aba 3: Treino                                                    */
  /* ---------------------------------------------------------------- */
  const focuses = useMemo(() => weeklyTrainingPreview(career), [career]);
  const nextDays = daysToNextTraining(career);
  const standoutWeek = standoutGamesThisWeek(career);
  const stamina = staminaOf(career);

  const renderTrainingStatus = (compact: boolean) => {
    const countdown = nextDays > 0
      ? `Próximo treino em ${nextDays} ${nextDays === 1 ? 'dia' : 'dias'}`
      : 'Treino semanal volta na temporada regular';
    const standoutText = standoutWeek > 0
      ? `+${standoutWeek} ${pointsWord(standoutWeek)} por destaque esta semana`
      : 'Jogo de destaque dá +1 ponto';

    return (
      <View
        style={{
          flexDirection: compact || desktop ? 'row' : 'column',
          alignItems: compact || desktop ? 'center' : 'flex-start',
          justifyContent: 'space-between',
          gap: compact ? 10 : 6,
          borderRadius: RADIUS.card,
          backgroundColor: COLORS.surface,
          borderWidth: 1,
          borderColor: COLORS.line,
          paddingHorizontal: compact ? 12 : 16,
          paddingVertical: compact ? 9 : 12,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 15, color: COLORS.text, textTransform: 'uppercase' }}>
            {countdown}
          </Text>
          <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.textSoft }}>
            Fôlego {stamina}% · Confiança {Math.round(career.trust)}
          </Text>
        </View>
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: standoutWeek > 0 ? COLORS.good : COLORS.muted }}>
          {standoutText}
        </Text>
      </View>
    );
  };

  const renderFocusCard = (item: (typeof focuses)[number], compact: boolean) => {
    const active = career.training === item.id;
    const rewardColor = item.devPoints > 0 ? COLORS.warn : item.trustDelta > 0 ? COLORS.info : COLORS.good;
    return (
      <Pressable
        key={item.id}
        accessibilityRole="button"
        accessibilityLabel={`${item.label}, ${item.weeklyLine}, ${active ? 'ativo' : 'disponível'}`}
        aria-selected={active}
        onPress={() => actions.setTraining(item.id as WeeklyTraining)}
        className="active:opacity-80"
        style={{
          flex: compact ? 1 : undefined,
          minHeight: compact ? LAYOUT.touch : 74,
          borderRadius: 12,
          backgroundColor: active ? COLORS.surface2 : COLORS.surface,
          borderWidth: active ? 2 : 1,
          borderColor: active ? COLORS.good : COLORS.line,
          paddingHorizontal: compact ? 11 : 14,
          paddingVertical: compact ? 7 : 10,
          justifyContent: 'center',
          gap: 2,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: compact ? 15.5 : 17,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {item.label}
          </Text>
          {active ? (
            <Text style={{ fontFamily: FONT.cond800, fontSize: 13, color: COLORS.good, textTransform: 'uppercase' }}>
              ✓ Ativo
            </Text>
          ) : null}
        </View>
        <Text style={{ fontFamily: FONT.body600, fontSize: 13, lineHeight: 16.5, color: rewardColor }}>
          {item.weeklyLine}
        </Text>
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 16.5, color: COLORS.muted }}>
          {item.extraLine}
        </Text>
      </Pressable>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Layout Deitado (832x384 e 740x360): rola quando nao cabe         */
  /* ---------------------------------------------------------------- */
  if (landscape) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        {subTab === 'skills' ? (
          <View
            style={{
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              flexDirection: 'row',
              gap: 10,
              paddingTop: 6,
              paddingBottom: Math.max(8, insets.bottom),
              paddingLeft: 10,
              paddingRight: 12,
            }}
          >
            {renderSkillColumns(true, false)}
            {renderDetailPanel(true)}
          </View>
        ) : subTab === 'attributes' ? (
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              flexGrow: 1,
              gap: 7,
              paddingTop: 6,
              paddingBottom: Math.max(8, insets.bottom),
              paddingLeft: 10,
              paddingRight: 12,
            }}
          >
            {renderAttrSummary(true)}
            <View style={{ flexGrow: 1, flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                {LEFT_ATTRS.map((k) => renderAttrRow(k, true))}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                {RIGHT_ATTRS.map((k) => renderAttrRow(k, true))}
                <View
                  style={{
                    flex: 1,
                    minHeight: LAYOUT.touch,
                    borderRadius: 12,
                    backgroundColor: atCeiling ? withAlpha(COLORS.warn, 0.12) : COLORS.surface,
                    borderWidth: 1,
                    borderColor: atCeiling ? COLORS.warn : COLORS.line,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    justifyContent: 'center',
                  }}
                >
                  <Text
                    style={{
                      fontFamily: FONT.body500,
                      fontSize: 13,
                      lineHeight: 16.5,
                      color: atCeiling ? COLORS.warn : COLORS.muted,
                    }}
                  >
                    {atCeiling
                      ? 'Você chegou ao teto do seu talento por enquanto. Os pontos ficam guardados.'
                      : 'Cada 4 pontos gastos sobem Ataque ou Defesa. Atletismo conta nos dois.'}
                  </Text>
                </View>
              </View>
            </View>
          </ScrollView>
        ) : (
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              flexGrow: 1,
              gap: 7,
              paddingTop: 6,
              paddingBottom: Math.max(8, insets.bottom),
              paddingLeft: 10,
              paddingRight: 12,
            }}
          >
            {renderTrainingStatus(true)}
            <View style={{ flexGrow: 1, flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                {focuses.slice(0, 3).map((item) => renderFocusCard(item, true))}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                {focuses.slice(3, 5).map((item) => renderFocusCard(item, true))}
                <View
                  style={{
                    flex: 1,
                    minHeight: LAYOUT.touch,
                    borderRadius: 12,
                    backgroundColor: COLORS.surface,
                    borderWidth: 1,
                    borderColor: COLORS.line,
                    paddingHorizontal: 11,
                    paddingVertical: 7,
                    justifyContent: 'center',
                    gap: 2,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft, textTransform: 'uppercase' }}>
                    Como funciona
                  </Text>
                  <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 16.5, color: COLORS.muted }}>
                    Aplica a cada 7 dias na temporada. Jogos muito acima do esperado somam +1 ponto extra.
                  </Text>
                </View>
              </View>
            </View>
          </ScrollView>
        )}
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout PC (1366x768, até 1120 px)                                */
  /* ---------------------------------------------------------------- */
  if (desktop) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
        {topBar}
        <ScrollView
          key={subTab}
          style={{ flex: 1 }}
          contentContainerStyle={{
            width: '100%',
            maxWidth: 1120,
            alignSelf: 'center',
            paddingHorizontal: 24,
            paddingVertical: 18,
            gap: 14,
          }}
          showsVerticalScrollIndicator={false}
        >
          {subTab === 'skills' ? (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
              {renderSkillColumns(false, false)}
              {renderDetailPanel(false)}
            </View>
          ) : subTab === 'attributes' ? (
            <>
              {renderAttrSummary(false)}
              <View style={{ flexDirection: 'row', gap: 14, alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 8 }}>
                  {LEFT_ATTRS.map((k) => renderAttrRow(k, false))}
                </View>
                <View style={{ flex: 1, gap: 8 }}>
                  {RIGHT_ATTRS.map((k) => renderAttrRow(k, false))}
                  <View
                    style={{
                      borderRadius: 12,
                      backgroundColor: atCeiling ? withAlpha(COLORS.warn, 0.12) : COLORS.surface,
                      borderWidth: 1,
                      borderColor: atCeiling ? COLORS.warn : COLORS.line,
                      padding: 14,
                    }}
                  >
                    <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: atCeiling ? COLORS.warn : COLORS.muted }}>
                      {atCeiling
                        ? 'Você chegou ao teto do seu talento por enquanto. Os pontos ficam guardados.'
                        : 'Cada ponto de atributo custa mais quanto melhor você já é nele. A cada 4 pontos gastos, sobe o seu ataque ou a sua defesa (Atletismo conta nos dois).'}
                    </Text>
                  </View>
                </View>
              </View>
            </>
          ) : (
            <>
              {renderTrainingStatus(false)}
              <View style={{ flexDirection: 'row', gap: 14, alignItems: 'stretch' }}>
                <View style={{ flex: 1, gap: 10 }}>
                  {focuses.slice(0, 3).map((item) => renderFocusCard(item, false))}
                </View>
                <View style={{ flex: 1, gap: 10 }}>
                  {focuses.slice(3, 5).map((item) => renderFocusCard(item, false))}
                  <View
                    style={{
                      borderRadius: 12,
                      backgroundColor: COLORS.surface,
                      borderWidth: 1,
                      borderColor: COLORS.line,
                      padding: 14,
                      gap: 4,
                    }}
                  >
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.textSoft, textTransform: 'uppercase' }}>
                      Como funciona
                    </Text>
                    <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.muted }}>
                      O treino semanal roda a cada 7 dias na temporada regular. Jogos muito acima do esperado somam +1 ponto de evolução extra na semana.
                    </Text>
                  </View>
                </View>
              </View>
            </>
          )}
        </ScrollView>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Layout Em pé (384x832)                                           */
  /* ---------------------------------------------------------------- */
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
      {topBar}
      <ScrollView
        key={subTab}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 12,
          paddingTop: 12,
          paddingBottom: 24,
          gap: 12,
        }}
        showsVerticalScrollIndicator={false}
      >
        {subTab === 'skills' ? (
          <>
            {renderSkillColumns(false, true)}
            {renderDetailPanel(false)}
          </>
        ) : subTab === 'attributes' ? (
          <>
            {renderAttrSummary(false)}
            <View style={{ gap: 8 }}>
              {ALL_ATTRS.map((k) => renderAttrRow(k, false))}
            </View>
            <View
              style={{
                borderRadius: 12,
                backgroundColor: atCeiling ? withAlpha(COLORS.warn, 0.12) : COLORS.surface,
                borderWidth: 1,
                borderColor: atCeiling ? COLORS.warn : COLORS.line,
                padding: 12,
              }}
            >
              <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: atCeiling ? COLORS.warn : COLORS.muted }}>
                {atCeiling
                  ? 'Você chegou ao teto do seu talento por enquanto. Os pontos ficam guardados.'
                  : 'Cada ponto de atributo custa mais quanto melhor você já é nele. A cada 4 pontos gastos, sobe o seu ataque ou a sua defesa (Atletismo conta nos dois).'}
              </Text>
            </View>
          </>
        ) : (
          <>
            {renderTrainingStatus(false)}
            <View style={{ gap: 8 }}>
              {focuses.map((item) => renderFocusCard(item, false))}
            </View>
            <View
              style={{
                borderRadius: 12,
                backgroundColor: COLORS.surface,
                borderWidth: 1,
                borderColor: COLORS.line,
                padding: 12,
              }}
            >
              <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.muted }}>
                O treino semanal roda a cada 7 dias na temporada regular. Jogos muito acima do esperado somam +1 ponto de evolução extra na semana.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
};

export default CareerEvolution;
