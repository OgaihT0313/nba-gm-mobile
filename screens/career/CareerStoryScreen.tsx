// Tela cheia de História e Coletiva (etapa 3 de Minha Carreira).
// Desenho aprovado: .desenho/carreira-1.jpg (tela inferior direita).
//   - Esquerda (deitado/PC) ou topo (em pé): jogador em 3D com uniforme real.
//   - Direita: capítulo, título, texto e escolhas grandes com efeitos reais
//     (verde com +, vermelho com −, âmbar para risco, ouro para promessa).
//   - Depois de escolher: o que aconteceu + números de antes e depois + "Continuar".
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, RADIUS, withAlpha } from '../../src/theme/tokens';
import { getTeamAccent } from '../../constants';
import { personalityOf } from '../../services/personalityService';
import type { CareerState } from '../../services/career/careerTypes';
import { lookFromSeed, normalizeCareerLook } from '../../services/career/careerLook';
import { pressLossMultiplier } from '../../services/career/careerOrigin';
import { relationsOf, type CareerPress, type PressAnswer } from '../../services/career/careerLife';
import {
  effectBadgesOf,
  formatUsdShort,
  meOf,
  myTeamOf,
  type ActiveStory,
  type ResolvedStoryChoice,
  type StatChange,
  type StoryEffectBadge,
  type StoryResolution,
} from '../../services/career/careerStories';
import PlayerPreview from '../../components/court3d/PlayerPreview';
import { useDesktop } from '../../components/desktop/useDesktop';
import { useLandscape } from '../../components/ui/useLandscape';
import { Cta } from './careerUi';

const round1 = (v: number) => Math.round(v * 10) / 10;

const fmtStatValue = (val: number, unit: StatChange['unit']): string => {
  if (unit === 'usd') return formatUsdShort(val);
  if (unit === 'pct') return `${Math.round(val)}%`;
  return Number.isInteger(val) ? `${val}` : val.toFixed(1).replace('.', ',');
};

const fmtDelta = (delta: number, unit: StatChange['unit']): string => {
  const sign = delta > 0 ? '+' : '−';
  const abs = Math.abs(delta);
  if (unit === 'usd') return `${sign}${formatUsdShort(abs)}`;
  if (unit === 'pct') return `${sign}${Math.round(abs)}%`;
  return `${sign}${Number.isInteger(abs) ? `${abs}` : abs.toFixed(1).replace('.', ',')}`;
};

const badgeColor = (tone: StoryEffectBadge['tone']): string => {
  switch (tone) {
    case 'good': return COLORS.good;
    case 'bad': return COLORS.bad;
    case 'warn': return COLORS.warn;
    case 'gold': return COLORS.gold;
  }
};

/** Converte uma resposta de coletiva no mesmo formato de escolha com efeitos reais. */
const pressChoiceFromAnswer = (
  a: PressAnswer,
  career: CareerState,
): ResolvedStoryChoice => {
  const lossMult = pressLossMultiplier(career.creation.origin);
  const p = career.league.players[career.meId];
  const starTax = p && personalityOf(p).id === 'estrela' && a.locker > 0 ? 0.5 : 1;
  const scaleLoss = (d: number) => (d < 0 ? round1(d * lossMult) : d);
  const locker = a.locker > 0 ? round1(a.locker * starTax) : scaleLoss(a.locker);
  return {
    id: a.id,
    label: a.label,
    effects: {
      trust: scaleLoss(a.trust) || undefined,
      locker: locker || undefined,
      front: scaleLoss(a.front) || undefined,
    },
    outcome: `Você respondeu aos repórteres: "${a.label}"`,
  };
};

const PRESS_TITLE: Record<CareerPress['topic'], string> = {
  role: 'Pergunta sobre seus minutos',
  slump: 'Cobrança pela fase difícil',
  hot: 'Elogios na sala de imprensa',
  contract: 'Pergunta sobre seu futuro',
  losing: 'Pressão sobre a campanha',
};

interface CareerStoryScreenProps {
  career: CareerState;
  mode: 'story' | 'press';
  /** Executa a escolha de história no estado e devolve o resumo (antes/depois). */
  onChooseStory: (choiceId: string) => StoryResolution;
  /** Executa a resposta da coletiva no estado. */
  onAnswerPress: (answerId: string) => void;
  /** Fecha a tela após o usuário tocar em "Continuar" (ou voltar se ainda não decidiu). */
  onDone: () => void;
}

const CareerStoryScreen: React.FC<CareerStoryScreenProps> = ({
  career,
  mode,
  onChooseStory,
  onAnswerPress,
  onDone,
}) => {
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const sideBySide = landscape || desktop;

  // Guarda o conteúdo inicial da história/coletiva para continuar exibindo
  // na tela de resultado (antes/depois) mesmo após `career.story`/`career.press` limpar.
  const [snapshot] = useState<{ story?: ActiveStory; press?: CareerPress }>(() => ({
    story: career.story,
    press: career.press,
  }));
  const [result, setResult] = useState<StoryResolution | null>(null);

  const p = meOf(career);
  const team = myTeamOf(career);
  const accent = getTeamAccent(team?.id);
  const look = useMemo(
    () => (p?.look ? normalizeCareerLook(p.look) : lookFromSeed(p?.id ?? career.meId)),
    [p?.look, p?.id, career.meId],
  );

  const activeStory = snapshot.story;
  const activePress = snapshot.press;

  const eyebrow = mode === 'story'
    ? (activeStory?.eyebrow ?? 'História')
    : 'Coletiva de imprensa';
  const title = mode === 'story'
    ? (activeStory?.title ?? '')
    : (activePress ? PRESS_TITLE[activePress.topic] : 'Coletiva');
  const body = mode === 'story'
    ? (activeStory?.text ?? '')
    : (activePress?.question ?? '');

  const choices: ResolvedStoryChoice[] = useMemo(() => {
    if (mode === 'story') return activeStory?.choices ?? [];
    if (!activePress) return [];
    return activePress.answers.map((a) => pressChoiceFromAnswer(a, career));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, activeStory, activePress]);

  const handlePick = (choice: ResolvedStoryChoice) => {
    if (result) return;
    if (mode === 'story') {
      const res = onChooseStory(choice.id);
      setResult(res);
      return;
    }
    // Coletiva: calcula antes/depois exato a partir do mesmo multiplicador aplicado por answerPress.
    const rBefore = relationsOf(career);
    const beforeTrust = round1(career.trust);
    const beforeLocker = round1(rBefore.locker);
    const beforeFront = round1(rBefore.front);
    const afterTrust = Math.max(0, Math.min(100, round1(beforeTrust + (choice.effects.trust ?? 0))));
    const afterLocker = Math.max(0, Math.min(100, round1(beforeLocker + (choice.effects.locker ?? 0))));
    const afterFront = Math.max(0, Math.min(100, round1(beforeFront + (choice.effects.front ?? 0))));
    onAnswerPress(choice.id);
    const changes: StatChange[] = [];
    if (afterTrust !== beforeTrust) {
      changes.push({ key: 'trust', label: 'Técnico', before: beforeTrust, after: afterTrust, delta: round1(afterTrust - beforeTrust), unit: 'plain' });
    }
    if (afterLocker !== beforeLocker) {
      changes.push({ key: 'locker', label: 'Vestiário', before: beforeLocker, after: afterLocker, delta: round1(afterLocker - beforeLocker), unit: 'plain' });
    }
    if (afterFront !== beforeFront) {
      changes.push({ key: 'front', label: 'Diretoria', before: beforeFront, after: afterFront, delta: round1(afterFront - beforeFront), unit: 'plain' });
    }
    setResult({
      storyId: 'press',
      title,
      choiceId: choice.id,
      choiceLabel: choice.label,
      outcome: choice.outcome,
      riskTriggered: false,
      changes,
    });
  };

  const previewNode = p ? (
    <View
      style={{
        flex: sideBySide ? 0.88 : undefined,
        height: sideBySide ? undefined : 220,
        maxWidth: desktop ? 440 : undefined,
        backgroundColor: '#1c2428',
        overflow: 'hidden',
      }}
    >
      <PlayerPreview
        name={p.name}
        number={p.number}
        heightCm={p.heightCm ?? career.creation.heightCm}
        weightKg={p.weightKg ?? career.creation.weightKg}
        skinTone={p.skinTone ?? career.creation.skinTone}
        look={look}
        focus="card"
        kit={accent}
      />
    </View>
  ) : null;

  const contentPadH = desktop ? 36 : landscape ? 16 : 16;
  const contentPadTop = sideBySide ? Math.max(8, insets.top + 4) : 14;
  const contentPadBottom = landscape ? Math.max(8, insets.bottom + 4) : Math.max(14, insets.bottom + 8);

  const useTwoColChanges = landscape && (result?.changes.length ?? 0) >= 3;

  const rightContent = (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: COLORS.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: contentPadH,
          paddingTop: contentPadTop,
          paddingBottom: result ? 8 : contentPadBottom,
          gap: landscape ? 8 : 14,
          maxWidth: desktop ? 640 : undefined,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Capítulo + Título (+ Texto apenas antes de escolher, para caber sem rolar no resultado) */}
        <View style={{ gap: landscape ? 2 : 6 }}>
          <Text
            style={{
              fontFamily: FONT.cond700,
              fontSize: 13,
              letterSpacing: 1.2,
              color: COLORS.warn,
              textTransform: 'uppercase',
            }}
          >
            {eyebrow}
          </Text>
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: desktop ? 32 : landscape ? (result ? 22 : 24) : 28,
              lineHeight: desktop ? 34 : landscape ? (result ? 24 : 26) : 30,
              color: COLORS.text,
              textTransform: 'uppercase',
            }}
          >
            {title}
          </Text>
          {!result ? (
            <Text
              style={{
                fontFamily: FONT.body500,
                fontSize: landscape ? 14 : 15,
                lineHeight: landscape ? 20 : 22,
                color: COLORS.textSoft,
              }}
            >
              {body}
            </Text>
          ) : null}
        </View>

        {/* Antes de escolher: botões grandes com efeitos reais */}
        {!result ? (
          <View style={{ gap: landscape ? 8 : 10, marginTop: 2 }}>
            {choices.map((c) => {
              const badges = effectBadgesOf(c);
              const badgeSummary = badges.map((b) => b.text).join(', ');
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityLabel={badgeSummary ? `${c.label}. Efeitos: ${badgeSummary}` : c.label}
                  onPress={() => handlePick(c)}
                  className="active:opacity-75"
                  style={{
                    minHeight: landscape ? 56 : 62,
                    borderRadius: RADIUS.control,
                    backgroundColor: COLORS.surface,
                    borderWidth: 1,
                    borderColor: COLORS.lineStrong,
                    paddingHorizontal: 14,
                    paddingVertical: landscape ? 9 : 12,
                    justifyContent: 'center',
                    gap: 4,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: FONT.cond800,
                      fontSize: landscape ? 16 : 17,
                      letterSpacing: 0.5,
                      color: COLORS.text,
                      textTransform: 'uppercase',
                    }}
                  >
                    {c.label}
                  </Text>
                  {badges.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                      {badges.map((b, idx) => (
                        <Text
                          key={`${c.id}_b_${idx}`}
                          style={{
                            fontFamily: FONT.body600,
                            fontSize: 13,
                            lineHeight: 17,
                            color: badgeColor(b.tone),
                          }}
                        >
                          {b.text}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <Text style={{ fontFamily: FONT.body500, fontSize: 13, color: COLORS.muted }}>
                      Sem mudança imediata nos números
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        ) : (
          /* Depois de escolher: consequência + antes e depois (2 colunas deitado c/ 3+ efeitos) + Continuar fixo */
          <View style={{ gap: landscape ? 7 : 12 }}>
            <View
              style={{
                borderRadius: RADIUS.control,
                backgroundColor: COLORS.surface,
                borderLeftWidth: 3,
                borderLeftColor: result.riskTriggered ? COLORS.warn : COLORS.good,
                paddingHorizontal: 12,
                paddingVertical: landscape ? 8 : 12,
                gap: landscape ? 3 : 6,
              }}
            >
              <Text
                style={{
                  fontFamily: FONT.cond700,
                  fontSize: 13,
                  letterSpacing: 1,
                  color: COLORS.muted,
                  textTransform: 'uppercase',
                }}
              >
                Sua escolha: {result.choiceLabel}
              </Text>
              <Text
                style={{
                  fontFamily: FONT.body500,
                  fontSize: landscape ? 13.5 : 14.5,
                  lineHeight: landscape ? 18 : 20,
                  color: COLORS.text,
                }}
              >
                {result.outcome}
              </Text>
              {result.riskTriggered && result.riskOutcome ? (
                <Text
                  style={{
                    fontFamily: FONT.body600,
                    fontSize: 13,
                    lineHeight: 17,
                    color: COLORS.warn,
                  }}
                >
                  Risco aconteceu: {result.riskOutcome}
                </Text>
              ) : null}
            </View>

            {result.changes.length > 0 ? (
              <View
                style={{
                  borderRadius: RADIUS.control,
                  backgroundColor: COLORS.surface,
                  paddingHorizontal: 12,
                  paddingVertical: landscape ? 7 : 10,
                  gap: landscape ? 5 : 6,
                }}
              >
                <Text
                  style={{
                    fontFamily: FONT.cond700,
                    fontSize: 13,
                    letterSpacing: 1,
                    color: COLORS.muted,
                    textTransform: 'uppercase',
                  }}
                >
                  O que mudou
                </Text>
                {useTwoColChanges ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {result.changes.map((ch) => {
                      const pos = ch.delta > 0;
                      return (
                        <View
                          key={ch.key}
                          style={{
                            width: '48%',
                            backgroundColor: COLORS.surface2,
                            borderRadius: 8,
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            gap: 1,
                          }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                            <Text style={{ fontFamily: FONT.body600, fontSize: 13, color: COLORS.textSoft }}>
                              {ch.label}
                            </Text>
                            <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: pos ? COLORS.good : COLORS.bad }}>
                              {fmtDelta(ch.delta, ch.unit)}
                            </Text>
                          </View>
                          <Text style={{ fontFamily: FONT.cond700, fontSize: 13, color: COLORS.muted }}>
                            {fmtStatValue(ch.before, ch.unit)} → {fmtStatValue(ch.after, ch.unit)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  result.changes.map((ch) => {
                    const pos = ch.delta > 0;
                    return (
                      <View
                        key={ch.key}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: landscape ? 2 : 3,
                          borderTopWidth: 1,
                          borderTopColor: COLORS.lineSoft,
                        }}
                      >
                        <Text style={{ fontFamily: FONT.body600, fontSize: 13.5, color: COLORS.textSoft }}>
                          {ch.label}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ fontFamily: FONT.cond700, fontSize: 13.5, color: COLORS.muted }}>
                            {fmtStatValue(ch.before, ch.unit)} → {fmtStatValue(ch.after, ch.unit)}
                          </Text>
                          <Text
                            style={{
                              fontFamily: FONT.cond800,
                              fontSize: 14,
                              color: pos ? COLORS.good : COLORS.bad,
                              minWidth: 52,
                              textAlign: 'right',
                            }}
                          >
                            {fmtDelta(ch.delta, ch.unit)}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            ) : null}

            {result.promiseCreated ? (
              <View
                style={{
                  borderRadius: RADIUS.control,
                  backgroundColor: withAlpha(COLORS.gold, 0.12),
                  borderWidth: 1,
                  borderColor: withAlpha(COLORS.gold, 0.55),
                  paddingHorizontal: 11,
                  paddingVertical: landscape ? 6 : 10,
                  gap: 1,
                }}
              >
                <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 1, color: COLORS.gold, textTransform: 'uppercase' }}>
                  Compromisso: {result.promiseCreated.label}
                </Text>
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

      {/* Rodapé fixo: o botão Continuar nunca fica fora da tela em 740x360 */}
      {result ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: COLORS.line,
            backgroundColor: COLORS.bg,
            paddingHorizontal: contentPadH,
            paddingTop: landscape ? 6 : 8,
            paddingBottom: contentPadBottom,
          }}
        >
          <View style={{ maxWidth: desktop ? 604 : undefined }}>
            {landscape ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continuar"
                onPress={onDone}
                className="active:opacity-75"
                style={{
                  height: 44,
                  borderRadius: 12,
                  backgroundColor: COLORS.ctaFill,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontFamily: FONT.cond800, fontSize: 17, letterSpacing: 1, color: COLORS.ctaInk, textTransform: 'uppercase' }}>
                  Continuar
                </Text>
              </Pressable>
            ) : (
              <Cta label="Continuar" onPress={onDone} />
            )}
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <View
      style={{
        flex: 1,
        flexDirection: sideBySide ? 'row' : 'column',
        backgroundColor: COLORS.bg,
      }}
    >
      {previewNode}
      {rightContent}
    </View>
  );
};

export default CareerStoryScreen;
