import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import type { Moment, MomentOption, MomentResult } from '../../services/career/careerMoments';
import {
  ACTION_PREP_MS,
  difficultyOf,
  executionInstruction,
  judgeExecution,
  resultCardCopy,
  ringButtonLabel,
  touchFeedbackLabel,
  type ExecutionGrade,
  type LeanSide,
  type TimingSpec,
} from '../../services/career/momentTiming';
import { buzzSuccess } from '../../services/haptics';
import { COLORS, FONT, withAlpha } from '../../src/theme/tokens';

const nowMs = (): number =>
  (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const HARD_CORAL = '#FF7A7F';

/** Zone-width bar + Fácil/Médio/Difícil tag (+ optional active skill badge) shown inside each moment choice card. */
export const OptionDifficultyRow: React.FC<{ chance: number; skillTags?: string[] }> = ({ chance, skillTags }) => {
  const { tier, label, width } = difficultyOf(chance);
  const color = tier === 'easy' ? COLORS.good : tier === 'medium' ? COLORS.warn : HARD_CORAL;
  const pct = Math.round(width * 100);
  const leftPct = Math.round(((1 - width) / 2) * 100);
  const tagText = skillTags && skillTags.length > 0 ? skillTags.slice(0, 2).join(' · ') : null;
  return (
    <View style={{ gap: 3 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <View
          style={{
            width: 78,
            height: 9,
            borderRadius: 5,
            backgroundColor: '#4A4A52',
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
              backgroundColor: color,
            }}
          />
        </View>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 14, lineHeight: 16, color }}>
          {label}
        </Text>
      </View>
      {tagText ? (
        <Text style={{ fontFamily: FONT.cond700, fontSize: 13, lineHeight: 15, color: COLORS.good }}>
          {tagText}
        </Text>
      ) : null}
    </View>
  );
};

/** Brief timing-only callout shown right on release/tap without spoiling make/miss. */
export const TouchGradePill: React.FC<{
  grade: ExecutionGrade;
  /** Short note when a skill rescued the timing error (e.g. Troca de mão). */
  note?: string;
  style?: StyleProp<ViewStyle>;
}> = ({ grade, note, style }) => {
  const color = grade === 'perfect' ? COLORS.good : grade === 'close' ? COLORS.warn : HARD_CORAL;
  return (
    <View
      pointerEvents="none"
      style={[
        {
          minHeight: 40,
          borderRadius: 12,
          paddingVertical: 7,
          paddingHorizontal: 14,
          backgroundColor: withAlpha(COLORS.bg, 0.92),
          borderWidth: 1.5,
          borderColor: color,
          justifyContent: 'center',
          alignItems: 'center',
          gap: 1,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          fontFamily: FONT.cond800,
          fontSize: 20,
          lineHeight: 23,
          color,
          textTransform: 'uppercase',
        }}
      >
        {touchFeedbackLabel(grade)}
      </Text>
      {note ? (
        <Text
          style={{
            fontFamily: FONT.cond700,
            fontSize: 13,
            lineHeight: 15,
            color: COLORS.good,
          }}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
};

/** Non-blocking result toast shown when the ball arrives; dismisses on tap or ~2.5 s timer. */
export const MomentResultCard: React.FC<{
  moment: Moment;
  result: MomentResult;
  onDismiss: () => void;
  style?: StyleProp<ViewStyle>;
}> = ({ moment, result, onDismiss, style }) => {
  const copy = resultCardCopy(moment.kind, result);
  const eyebrowColor = copy.tone === 'good' ? COLORS.good : copy.tone === 'bad' ? HARD_CORAL : COLORS.warn;
  const skillsLine = result.skillsUsed && result.skillsUsed.length > 0 ? result.skillsUsed.join(' · ') : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${copy.eyebrow}. ${copy.headline}. ${copy.body}${skillsLine ? `. Habilidade: ${skillsLine}` : ''}. Toque para fechar`}
      onPress={onDismiss}
      className="active:opacity-85"
      style={[
        {
          minHeight: 44,
          width: 270,
          borderRadius: 14,
          paddingVertical: 11,
          paddingHorizontal: 16,
          backgroundColor: withAlpha(COLORS.bg, 0.92),
          gap: 2,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          fontFamily: FONT.cond700,
          fontSize: 13,
          lineHeight: 16,
          letterSpacing: 1.0,
          color: eyebrowColor,
          textTransform: 'uppercase',
        }}
      >
        {copy.eyebrow}
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        style={{
          fontFamily: FONT.cond800,
          fontSize: 30,
          lineHeight: 34,
          color: COLORS.text,
          textTransform: 'uppercase',
        }}
      >
        {copy.headline}
      </Text>
      <Text
        numberOfLines={2}
        style={{
          fontFamily: FONT.body500,
          fontSize: 13,
          lineHeight: 17,
          color: COLORS.text,
        }}
      >
        {copy.body}
      </Text>
      {skillsLine ? (
        <Text
          style={{
            marginTop: 2,
            fontFamily: FONT.cond700,
            fontSize: 13,
            lineHeight: 16,
            color: COLORS.good,
          }}
        >
          {skillsLine}
        </Text>
      ) : null}
    </Pressable>
  );
};

export interface MomentActionProps {
  option: MomentOption;
  spec: TimingSpec;
  layout: 'landscape' | 'portrait' | 'desktop';
  insets: EdgeInsets;
  /** Top offset so the instruction card sits cleanly beneath the scoreboard. */
  topOffset: number;
  /** Screen-space projection of the 3D court target once the moment camera settles. */
  anchorPoint?: { x: number; y: number } | null;
  onComplete: (grade: ExecutionGrade) => void;
}

const MomentAction: React.FC<MomentActionProps> = ({
  option,
  spec,
  layout,
  insets,
  topOffset,
  anchorPoint = null,
  onComplete,
}) => {
  const { width: winW, height: winH } = useWindowDimensions();
  const isLandscape = layout === 'landscape';
  const isDesktop = layout === 'desktop';
  const padL = Math.max(36, insets.left);
  const padR = Math.max(36, insets.right);
  const padB = Math.max(20, 16 + insets.bottom);
  const cardBg = withAlpha(COLORS.bg, 0.92);

  // Single-resolution guard and wall-clock refs (judging never reads animated values).
  const resolvedRef = useRef(false);
  const holdingRef = useRef(false);
  const readyRef = useRef(spec.kind === 'meter');
  const startMsRef = useRef<number | null>(null);
  const prepTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const interruptedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const [attemptId, setAttemptId] = useState(0);
  const [holding, setHolding] = useState(false);

  // Native-driver animation values (zero per-frame React state).
  const progressAnim = useRef(new Animated.Value(0)).current;
  const leanAnim = useRef(new Animated.Value(0)).current;
  const hintOpacity = useRef(new Animated.Value(0)).current;

  const stopPending = useCallback(() => {
    if (prepTimeoutRef.current) {
      clearTimeout(prepTimeoutRef.current);
      prepTimeoutRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (animRef.current) {
      animRef.current.stop();
      animRef.current = null;
    }
    readyRef.current = spec.kind === 'meter';
  }, [spec.kind]);

  const finish = useCallback((grade: ExecutionGrade) => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    holdingRef.current = false;
    stopPending();
    if (grade === 'perfect') buzzSuccess();
    onCompleteRef.current(grade);
  }, [stopPending]);

  // System interruptions (backgrounding, orientation flip, touch cancel) restart cleanly without penalizing.
  const restartAttempt = useCallback(() => {
    if (resolvedRef.current) return;
    stopPending();
    holdingRef.current = false;
    startMsRef.current = null;
    setHolding(false);
    progressAnim.setValue(0);
    leanAnim.setValue(0);
    hintOpacity.setValue(0);
    setAttemptId((n) => n + 1);
  }, [stopPending, progressAnim, leanAnim, hintOpacity]);

  // App background/inactive interruption.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (resolvedRef.current) return;
      if (state !== 'active') {
        interruptedRef.current = true;
        stopPending();
        holdingRef.current = false;
        setHolding(false);
      } else if (interruptedRef.current) {
        interruptedRef.current = false;
        restartAttempt();
      }
    });
    return () => sub.remove();
  }, [stopPending, restartAttempt]);

  // Orientation change interruption.
  const isWide = winW > winH;
  const prevWideRef = useRef(isWide);
  useEffect(() => {
    if (prevWideRef.current !== isWide) {
      prevWideRef.current = isWide;
      restartAttempt();
    }
  }, [isWide, restartAttempt]);

  // Clean up on unmount.
  useEffect(() => () => stopPending(), [stopPending]);

  // --- Meter: hold to start, release to judge; waits indefinitely until touched. ---
  const startMeterHold = useCallback(() => {
    if (resolvedRef.current || holdingRef.current || spec.kind !== 'meter') return;
    holdingRef.current = true;
    setHolding(true);
    startMsRef.current = nowMs();
    progressAnim.setValue(0);
    const anim = Animated.timing(progressAnim, {
      toValue: 1,
      duration: spec.durationMs,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    animRef.current = anim;
    anim.start();
    timeoutRef.current = setTimeout(() => finish('late'), spec.timeoutMs);
  }, [spec, progressAnim, finish]);

  const releaseMeterHold = useCallback(() => {
    if (resolvedRef.current || !holdingRef.current || startMsRef.current === null || spec.kind !== 'meter') return;
    const elapsedMs = nowMs() - startMsRef.current;
    finish(judgeExecution(spec, { elapsedMs }));
  }, [spec, finish]);

  const cancelMeterHold = useCallback(() => {
    if (resolvedRef.current || !holdingRef.current || spec.kind !== 'meter') return;
    restartAttempt();
  }, [spec.kind, restartAttempt]);

  // --- Side & Ring: pause ACTION_PREP_MS (~700 ms) so the camera settles and the
  // finger reaches the button before the real timing clock starts. ---
  useEffect(() => {
    if (resolvedRef.current || spec.kind === 'meter') return;
    readyRef.current = false;
    startMsRef.current = null;
    progressAnim.setValue(0);
    leanAnim.setValue(0);
    hintOpacity.setValue(0);

    prepTimeoutRef.current = setTimeout(() => {
      prepTimeoutRef.current = null;
      if (resolvedRef.current) return;
      readyRef.current = true;
      startMsRef.current = nowMs();

      if (spec.kind === 'ring') {
        const anim = Animated.timing(progressAnim, {
          toValue: 1,
          duration: spec.durationMs,
          easing: Easing.linear,
          useNativeDriver: true,
        });
        animRef.current = anim;
        anim.start();
      } else {
        const telegraphAt = spec.telegraphAtMs ?? 200;
        const leanDur = Math.max(120, spec.perfectStartMs - telegraphAt);
        const anim = Animated.parallel([
          Animated.timing(progressAnim, {
            toValue: 1,
            duration: spec.durationMs,
            easing: Easing.linear,
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(telegraphAt),
            Animated.parallel([
              Animated.timing(leanAnim, {
                toValue: 1,
                duration: leanDur,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }),
              Animated.timing(hintOpacity, {
                toValue: 1,
                duration: 120,
                easing: Easing.linear,
                useNativeDriver: true,
              }),
            ]),
          ]),
        ]);
        animRef.current = anim;
        anim.start();
      }

      timeoutRef.current = setTimeout(() => finish('late'), spec.timeoutMs);
    }, ACTION_PREP_MS);

    return () => stopPending();
  }, [spec, attemptId, progressAnim, leanAnim, hintOpacity, finish, stopPending]);

  const triggerSide = useCallback((side: LeanSide) => {
    // Ignore inputs during preparation so reaching the button early never counts as an error.
    if (resolvedRef.current || !readyRef.current || spec.kind !== 'side' || startMsRef.current === null) return;
    const elapsedMs = nowMs() - startMsRef.current;
    finish(judgeExecution(spec, { elapsedMs, side }));
  }, [spec, finish]);

  const triggerRing = useCallback(() => {
    if (resolvedRef.current || !readyRef.current || spec.kind !== 'ring' || startMsRef.current === null) return;
    const elapsedMs = nowMs() - startMsRef.current;
    finish(judgeExecution(spec, { elapsedMs }));
  }, [spec, finish]);

  // PC keyboard controls (Space for meter hold/release or ring tap, Left/Right arrows for side) + window blur recovery.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (resolvedRef.current) return;
      if (spec.kind === 'meter' && e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) startMeterHold();
      } else if (spec.kind === 'ring' && (e.code === 'Space' || e.code === 'Enter')) {
        e.preventDefault();
        if (!e.repeat) triggerRing();
      } else if (spec.kind === 'side') {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
          e.preventDefault();
          if (!e.repeat) triggerSide('left');
        } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
          e.preventDefault();
          if (!e.repeat) triggerSide('right');
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (resolvedRef.current) return;
      if (spec.kind === 'meter' && e.code === 'Space') {
        e.preventDefault();
        releaseMeterHold();
      }
    };
    const onBlur = () => {
      if (resolvedRef.current) return;
      restartAttempt();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [spec.kind, startMeterHold, releaseMeterHold, triggerRing, triggerSide, restartAttempt]);

  const cardLeft = isLandscape ? padL : isDesktop ? 24 : 14;
  const cardMaxW = isLandscape ? Math.min(236, Math.round(winW * 0.34)) : isDesktop ? 280 : winW - 28;
  const cardClearRight = cardLeft + cardMaxW + 10;
  const cardClearBottom = topOffset + 88;

  const instructionCard = (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: cardLeft,
        top: topOffset,
        maxWidth: cardMaxW,
        borderRadius: 12,
        paddingVertical: 10,
        paddingHorizontal: 14,
        backgroundColor: cardBg,
        gap: 2,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          fontFamily: FONT.cond700,
          fontSize: 13,
          lineHeight: 16,
          letterSpacing: 1.0,
          color: COLORS.warn,
          textTransform: 'uppercase',
        }}
      >
        {option.label}
      </Text>
      <Text style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 19, color: COLORS.text }}>
        {executionInstruction(option.id, isDesktop)}
      </Text>
    </View>
  );

  /* ---------------------------------------------------------------- */
  /* 1. Hold & Release Vertical Meter                                 */
  /* ---------------------------------------------------------------- */
  if (spec.kind === 'meter') {
    const btnSize = 132;
    const meterH = Math.max(150, Math.min(240, winH - topOffset - padB - 20));
    const meterInnerH = meterH - 4; // 2px border top & bottom
    const cursorH = 5;
    const cursorTranslateY = progressAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, -(meterInnerH - cursorH)],
    });
    // Placed right of center next to the action button so it never covers the player or basket.
    const meterRight = padR + btnSize + (isLandscape || isDesktop ? 26 : 18);
    const meterBottom = Math.max(padB, Math.round((winH - topOffset - meterH) / 2));

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {instructionCard}

        <View
          pointerEvents="none"
          accessibilityLabel="Medidor do arremesso"
          style={{
            position: 'absolute',
            right: meterRight,
            bottom: meterBottom,
            width: 26,
            height: meterH,
            borderRadius: 13,
            backgroundColor: cardBg,
            borderWidth: 2,
            borderColor: COLORS.text,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: `${spec.closeStartFrac * 100}%`,
              height: `${(spec.closeEndFrac - spec.closeStartFrac) * 100}%`,
              backgroundColor: COLORS.warn,
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: `${spec.perfectStartFrac * 100}%`,
              height: `${(spec.perfectEndFrac - spec.perfectStartFrac) * 100}%`,
              backgroundColor: COLORS.good,
            }}
          />
          <Animated.View
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: cursorH,
              backgroundColor: COLORS.text,
              transform: [{ translateY: cursorTranslateY }],
            }}
          />
        </View>

        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={holding ? 'Solte agora' : 'Segure para arremessar'}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => true}
          onResponderGrant={startMeterHold}
          onResponderRelease={releaseMeterHold}
          onResponderTerminate={cancelMeterHold}
          style={{
            position: 'absolute',
            right: padR,
            bottom: padB,
            width: btnSize,
            height: btnSize,
            borderRadius: btnSize / 2,
            borderWidth: 3,
            borderColor: COLORS.text,
            backgroundColor: COLORS.bg,
            padding: 4,
          }}
        >
          <View
            style={{
              flex: 1,
              borderRadius: (btnSize - 14) / 2,
              backgroundColor: holding ? COLORS.warn : COLORS.ctaFill,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
            }}
          >
            <Text
              selectable={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={{
                fontFamily: FONT.cond800,
                fontSize: 21,
                color: COLORS.ctaInk,
                textTransform: 'uppercase',
              }}
            >
              {holding ? 'Solte' : 'Segure'}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* 2. Side Cut (Left / Right)                                       */
  /* ---------------------------------------------------------------- */
  if (spec.kind === 'side') {
    const compactPortrait = !isLandscape && !isDesktop && winW < 420;
    const btnSize = compactPortrait ? 116 : 132;
    const sideMarginL = compactPortrait ? Math.max(20, insets.left) : padL;
    const sideMarginR = compactPortrait ? Math.max(20, insets.right) : padR;
    const leanDir = spec.lean === 'left' ? -1 : 1;
    const stripW = Math.min(
      300,
      Math.max(180, winW - (isLandscape ? padL + padR + btnSize * 2 + 24 : 40)),
    );
    const barW = stripW - 28;
    const needleTranslateX = progressAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, Math.max(0, barW - 4)],
    });
    const arrowTranslateX = leanAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0, leanDir * 22],
    });
    // Non-crossing sequential fade so "Observe..." disappears completely before the lean hint appears.
    const preOpacity = hintOpacity.interpolate({
      inputRange: [0, 0.42, 0.45, 1],
      outputRange: [1, 0, 0, 0],
    });
    const leanTextOpacity = hintOpacity.interpolate({
      inputRange: [0, 0.55, 0.58, 1],
      outputRange: [0, 0, 0.05, 1],
    });
    const leanText = spec.lean === 'left'
      ? 'Dica: ele pende para a esquerda'
      : 'Dica: ele pende para a direita';

    // Keep lean arrows anchored near the defender in open court, clear of HUD/buttons.
    const cueHalfW = 46;
    const cueMinX = sideMarginL + (isLandscape ? btnSize + 14 : 16) + cueHalfW;
    const cueMaxX = Math.max(cueMinX, winW - sideMarginR - (isLandscape ? btnSize + 14 : 16) - cueHalfW);
    const cueMinY = topOffset + 18;
    const cueMaxY = Math.max(cueMinY, winH - padB - (compactPortrait ? btnSize + 76 : 74));
    let cueX = anchorPoint ? clamp(anchorPoint.x, cueMinX, cueMaxX) : Math.round((cueMinX + cueMaxX) / 2);
    let cueY = anchorPoint ? clamp(anchorPoint.y - 44, cueMinY, cueMaxY) : Math.round(cueMinY + (cueMaxY - cueMinY) * 0.36);
    if (cueX - cueHalfW < cardClearRight && cueY < cardClearBottom) {
      cueY = clamp(cardClearBottom + 8, cueMinY, cueMaxY);
    }

    const stripBottom = compactPortrait ? padB + btnSize + 14 : padB;

    return (
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {instructionCard}

        {/* Visual lean cue projected near the defender (displaces toward his lean side) */}
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: cueX - cueHalfW,
            top: cueY - 18,
            width: cueHalfW * 2,
            height: 36,
            borderRadius: 10,
            backgroundColor: cardBg,
            borderWidth: 1.5,
            borderColor: COLORS.warn,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            opacity: leanTextOpacity,
            transform: [{ translateX: arrowTranslateX }],
          }}
        >
          <Text
            style={{
              fontFamily: FONT.cond800,
              fontSize: 18,
              color: COLORS.warn,
              letterSpacing: 1,
            }}
          >
            {spec.lean === 'left' ? '◀◀◀' : '▶▶▶'}
          </Text>
        </Animated.View>

        {/* Low slim strip below the player's feet between both buttons */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: stripBottom,
            alignItems: 'center',
          }}
        >
          <View
            style={{
              width: stripW,
              borderRadius: 12,
              paddingVertical: 7,
              paddingHorizontal: 14,
              backgroundColor: cardBg,
              alignItems: 'center',
              gap: 5,
            }}
          >
            <View
              style={{
                width: barW,
                height: 6,
                borderRadius: 3,
                backgroundColor: '#3A3A42',
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${spec.closeStartFrac * 100}%`,
                  width: `${(spec.closeEndFrac - spec.closeStartFrac) * 100}%`,
                  backgroundColor: COLORS.warn,
                }}
              />
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${spec.perfectStartFrac * 100}%`,
                  width: `${(spec.perfectEndFrac - spec.perfectStartFrac) * 100}%`,
                  backgroundColor: COLORS.good,
                }}
              />
              <Animated.View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 0,
                  width: 4,
                  backgroundColor: COLORS.text,
                  transform: [{ translateX: needleTranslateX }],
                }}
              />
            </View>

            <View style={{ height: 20, justifyContent: 'center', alignItems: 'center', width: '100%' }}>
              <Animated.Text
                numberOfLines={1}
                style={{
                  position: 'absolute',
                  fontFamily: FONT.cond700,
                  fontSize: 14,
                  color: COLORS.textSoft,
                  textTransform: 'uppercase',
                  opacity: preOpacity,
                }}
              >
                Observe o marcador…
              </Animated.Text>
              <Animated.Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{
                  fontFamily: FONT.cond800,
                  fontSize: 15,
                  color: COLORS.text,
                  textTransform: 'uppercase',
                  opacity: leanTextOpacity,
                }}
              >
                {leanText}
              </Animated.Text>
            </View>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cortar para a esquerda"
          onPressIn={() => triggerSide('left')}
          className="active:opacity-80"
          style={{
            position: 'absolute',
            left: sideMarginL,
            bottom: padB,
            width: btnSize,
            height: btnSize,
            borderRadius: btnSize / 2,
            borderWidth: 3,
            borderColor: COLORS.text,
            backgroundColor: cardBg,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
          }}
        >
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Path d="M19 12H5M11 6l-6 6 6 6" stroke={COLORS.text} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
          <Text selectable={false} style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, textTransform: 'uppercase' }}>
            Esquerda
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cortar para a direita"
          onPressIn={() => triggerSide('right')}
          className="active:opacity-80"
          style={{
            position: 'absolute',
            right: sideMarginR,
            bottom: padB,
            width: btnSize,
            height: btnSize,
            borderRadius: btnSize / 2,
            borderWidth: 3,
            borderColor: COLORS.text,
            backgroundColor: cardBg,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
          }}
        >
          <Svg width={36} height={36} viewBox="0 0 24 24" fill="none">
            <Path d="M5 12h14M13 6l6 6-6 6" stroke={COLORS.text} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
          <Text selectable={false} style={{ fontFamily: FONT.cond800, fontSize: 17, color: COLORS.text, textTransform: 'uppercase' }}>
            Direita
          </Text>
        </Pressable>
      </View>
    );
  }

  /* ---------------------------------------------------------------- */
  /* 3. Closing Ring (projected onto the real 3D target)              */
  /* ---------------------------------------------------------------- */
  const btnSize = 132;
  const targetDiameter = 56;
  const ringScaleSlope = 1.85;
  const startScale = 1 + spec.perfectCenterFrac * ringScaleSlope;
  const endScale = Math.max(0.35, 1 - (1 - spec.perfectCenterFrac) * ringScaleSlope);
  const ringScale = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [startScale, endScale],
  });
  const closeOuterDiameter = Math.round(
    targetDiameter * (1 + (spec.perfectCenterFrac - spec.closeStartFrac) * ringScaleSlope),
  );
  const label = ringButtonLabel(option.id);
  const ringBoxSize = Math.ceil(targetDiameter * startScale) + 12;

  // Light edge-only clamp: the moment camera frames the real 3D target inside the viewport,
  // so keep the ring on the target rather than shoving it far onto empty court or the stanchion.
  const edgePad = Math.ceil(targetDiameter / 2) + 8;
  const minX = edgePad;
  const maxX = Math.max(minX, winW - edgePad);
  const minY = topOffset + edgePad;
  const maxY = Math.max(minY, winH - padB - edgePad);
  const fallbackX = Math.round(minX + (maxX - minX) * 0.48);
  const fallbackY = Math.round(minY + (maxY - minY) * 0.52);

  let ringCx = anchorPoint ? clamp(anchorPoint.x, minX, maxX) : fallbackX;
  let ringCy = anchorPoint ? clamp(anchorPoint.y, minY, maxY) : fallbackY;
  // Only nudge clear if the ring center sits directly under the bottom-right action button.
  const btnLeft = winW - padR - btnSize - 8;
  const btnTop = winH - padB - btnSize - 8;
  if (ringCx + edgePad > btnLeft && ringCy + edgePad > btnTop) {
    ringCx = Math.max(minX, btnLeft - edgePad);
  }

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {instructionCard}

      <View
        pointerEvents="none"
        accessibilityLabel="Anel fechando na zona certa"
        style={{
          position: 'absolute',
          left: Math.round(ringCx - ringBoxSize / 2),
          top: Math.round(ringCy - ringBoxSize / 2),
          width: ringBoxSize,
          height: ringBoxSize,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: closeOuterDiameter,
            height: closeOuterDiameter,
            borderRadius: closeOuterDiameter / 2,
            borderWidth: 2,
            borderColor: withAlpha(COLORS.warn, 0.55),
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: targetDiameter,
            height: targetDiameter,
            borderRadius: targetDiameter / 2,
            borderWidth: 5,
            borderColor: COLORS.good,
            backgroundColor: withAlpha(COLORS.bg, 0.45),
          }}
        />
        <Animated.View
          style={{
            position: 'absolute',
            width: targetDiameter,
            height: targetDiameter,
            borderRadius: targetDiameter / 2,
            borderWidth: 4,
            borderColor: COLORS.text,
            transform: [{ scale: ringScale }],
          }}
        />
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPressIn={triggerRing}
        className="active:opacity-80"
        style={{
          position: 'absolute',
          right: padR,
          bottom: padB,
          width: btnSize,
          height: btnSize,
          borderRadius: btnSize / 2,
          borderWidth: 3,
          borderColor: COLORS.text,
          backgroundColor: COLORS.bg,
          padding: 4,
        }}
      >
        <View
          style={{
            flex: 1,
            borderRadius: (btnSize - 14) / 2,
            backgroundColor: COLORS.ctaFill,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 8,
          }}
        >
          <Text
            selectable={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={{
              fontFamily: FONT.cond800,
              fontSize: 23,
              color: COLORS.ctaInk,
              textTransform: 'uppercase',
            }}
          >
            {label}
          </Text>
        </View>
      </Pressable>
    </View>
  );
};

export default MomentAction;
