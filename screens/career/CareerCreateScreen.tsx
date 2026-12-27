// Minha Carreira, criação do jogador em 4 passos:
//   1. Seu visual (prévia 3D ao vivo: rosto, corpo, uniforme, tênis)
//   2. De onde você veio? (origem com efeitos reais no jogo)
//   3. Como você joga (posição, estilo e atributos ao vivo com a origem)
//   4. Quem é você (nome, sobrenome, personalidade e resumo)
//
// Estado único: voltar passos ou girar o celular nunca perde escolhas.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT, RADIUS, SPACE, TYPE, withAlpha } from '../../src/theme/tokens';
import { PERSONALITIES, type PersonalityId } from '../../services/personalityService';
import {
  CAREER_STYLES,
  HEIGHT_RANGE,
  SKIN_CHOICES,
  attributesFor,
  defaultWeight,
  startingOvrFor,
  styleById,
} from '../../services/career/careerCreate';
import {
  ACCESSORY_COLOR_OPTIONS,
  BEARD_OPTIONS,
  DEFAULT_CAREER_LOOK,
  HAIR_COLOR_OPTIONS,
  HAIR_OPTIONS,
  HEADBAND_OPTIONS,
  LEGWEAR_OPTIONS,
  SHOE_OPTIONS,
  SLEEVE_OPTIONS,
  WRISTBAND_OPTIONS,
  beardLabel,
  hairColorLabel,
  randomCareerLook,
  resolveAccessoryHex,
  resolveHairHex,
  resolveShoeHex,
  type AccessoryColor,
  type CareerLook,
  type HairStyleIdx,
} from '../../services/career/careerLook';
import {
  CAREER_ORIGINS,
  originById,
  type CareerOriginId,
} from '../../services/career/careerOrigin';
import type { CareerCreation, CareerStyleId } from '../../services/career/careerTypes';
import type { PlayerAttributes } from '../../types';
import { useDesktop } from '../../components/desktop/useDesktop';
import { useLandscape } from '../../components/ui/useLandscape';
import PlayerPreview, { PREVIEW_KIT, type PreviewFocus } from '../../components/court3d/PlayerPreview';
import { Bar } from './careerUi';

type Step = 1 | 2 | 3 | 4;
type AttrKey = keyof PlayerAttributes;

const POSITIONS: CareerCreation['position'][] = ['PG', 'SG', 'SF', 'PF', 'C'];
const POS_LABEL: Record<CareerCreation['position'], string> = {
  PG: 'Armador',
  SG: 'Ala-armador',
  SF: 'Ala',
  PF: 'Ala-pivô',
  C: 'Pivô',
};
const POS_SHORT_LABEL: Record<CareerCreation['position'], string> = {
  PG: 'Armador',
  SG: 'Ala-arm.',
  SF: 'Ala',
  PF: 'Ala-pivô',
  C: 'Pivô',
};

const SHORT_STYLE_BLURB: Record<CareerStyleId, string> = {
  shooter: 'Chuta de longe e abre a quadra.',
  slasher: 'Ataca o aro e finaliza forte.',
  playmaker: 'Lê o jogo e serve os colegas.',
  three_d: 'Marca forte e acerta de três.',
  wing: 'Faz de tudo, sem ponto fraco.',
  rim_protector: 'Toco, rebote e proteção do aro.',
  post: 'Força no garrafão de costas.',
};

const SHORT_PERSONALITY_BLURB: Record<PersonalityId, string> = {
  lider: 'Puxa o time e nunca pede troca.',
  estrela: 'Quer vencer e cobra resultado.',
  guerreiro: 'Aguenta carga e joga no limite.',
  imprevisivel: 'Humor vira o dobro mais rápido.',
  prodigio: 'Evolui mais a cada minuto.',
};

const ATTR_LABEL: Record<AttrKey, string> = {
  shooting: 'Arremesso',
  finishing: 'Finalização',
  playmaking: 'Armação',
  perimeterD: 'Def. perímetro',
  interiorD: 'Def. interior',
  rebounding: 'Rebote',
  athleticism: 'Atletismo',
};

const VISUAL_TABS: readonly { id: PreviewFocus; label: string }[] = [
  { id: 'face', label: 'Rosto' },
  { id: 'body', label: 'Corpo' },
  { id: 'uniform', label: 'Uniforme' },
  { id: 'shoes', label: 'Tênis' },
];

const ORIGIN_EFFECT_NOTE: Record<CareerOriginId, { pro: string; con: string }> = {
  street: { pro: 'armação +3, finalização +3', con: 'técnico começa em 44' },
  legacy: { pro: 'diretoria começa em 62', con: 'perdas na imprensa +25%' },
  college: { pro: '+2 de geral, 22 anos', con: 'teto −2' },
  abroad: { pro: 'armação +4, def. perím. +2', con: 'vestiário começa em 38' },
};

// Static requires for the 8 real rig hair photos in assets/career/hair/.
const HAIR_PHOTOS: Record<HairStyleIdx, ImageSourcePropType> = {
  0: require('../../assets/career/hair/careca.jpg'),
  1: require('../../assets/career/hair/raspado.jpg'),
  2: require('../../assets/career/hair/corte-alto.jpg'),
  3: require('../../assets/career/hair/afro.jpg'),
  4: require('../../assets/career/hair/cachos.jpg'),
  5: require('../../assets/career/hair/tranca.jpg'),
  6: require('../../assets/career/hair/dreads.jpg'),
  7: require('../../assets/career/hair/de-lado.jpg'),
};

const formatMeters = (cm: number) => `${(cm / 100).toFixed(2).replace('.', ',')} m`;

const formatFeetAndMeters = (cm: number) => {
  const inches = Math.round(cm / 2.54);
  return `${formatMeters(cm)} · ${Math.floor(inches / 12)}'${inches % 12}"`;
};

const accColorLabel = (role: AccessoryColor) =>
  ACCESSORY_COLOR_OPTIONS.find((o) => o.id === role)?.label ?? 'Branco';

const nextAccColor = (cur: AccessoryColor): AccessoryColor => {
  const idx = ACCESSORY_COLOR_OPTIONS.findIndex((o) => o.id === cur);
  return ACCESSORY_COLOR_OPTIONS[(idx + 1) % ACCESSORY_COLOR_OPTIONS.length].id;
};

/** Compact single-line stepper row: label on the left, ‹ option › in the middle, optional color swatch on the right. */
function InlineCycleRow<T extends string>({
  label,
  options,
  value,
  onChange,
  color,
  onColorChange,
  showColorText,
  desktop,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  color?: AccessoryColor;
  onColorChange?: (c: AccessoryColor) => void;
  showColorText?: boolean;
  desktop?: boolean;
}) {
  const idx = Math.max(0, options.findIndex((o) => o.id === value));
  const current = options[idx] ?? options[0];
  const prev = () => onChange(options[(idx + options.length - 1) % options.length].id);
  const next = () => onChange(options[(idx + 1) % options.length].id);
  const colorHex = color ? resolveAccessoryHex(color, PREVIEW_KIT) : undefined;
  const rowH = desktop ? 48 : 44;

  return (
    <View
      style={{
        minHeight: rowH,
        borderRadius: RADIUS.control,
        backgroundColor: COLORS.surface,
        paddingLeft: 10,
        paddingRight: 4,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          width: desktop ? 104 : 84,
          fontFamily: FONT.cond700,
          fontSize: desktop ? 14 : 13,
          letterSpacing: 0.7,
          color: COLORS.muted,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>

      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: opção anterior`}
          onPress={prev}
          className="active:opacity-70"
          style={{
            width: LAYOUT.touch,
            height: rowH,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: COLORS.text }}>‹</Text>
        </Pressable>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          style={{
            flex: 1,
            textAlign: 'center',
            fontFamily: FONT.cond700,
            fontSize: desktop ? 15.5 : 14,
            color: COLORS.text,
          }}
        >
          {current.label}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: próxima opção`}
          onPress={next}
          className="active:opacity-70"
          style={{
            width: LAYOUT.touch,
            height: rowH,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: FONT.cond800, fontSize: 22, lineHeight: 24, color: COLORS.text }}>›</Text>
        </Pressable>
      </View>

      {color && onColorChange && colorHex ? (
        showColorText ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 4 }}>
            {ACCESSORY_COLOR_OPTIONS.map((opt) => {
              const active = opt.id === color;
              const hex = resolveAccessoryHex(opt.id, PREVIEW_KIT);
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${label}: cor ${opt.label}`}
                  aria-selected={active}
                  onPress={() => onColorChange(opt.id)}
                  className="active:opacity-75"
                  style={{
                    width: LAYOUT.touch,
                    height: rowH,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      backgroundColor: hex,
                      borderWidth: active ? 2.5 : 1,
                      borderColor: active ? COLORS.text : 'rgba(128,128,128,0.45)',
                    }}
                  />
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}: cor ${accColorLabel(color)}. Toque para trocar`}
            onPress={() => onColorChange(nextAccColor(color))}
            className="active:opacity-75"
            style={{
              minWidth: LAYOUT.touch,
              height: rowH,
              paddingHorizontal: 8,
              borderRadius: 10,
              backgroundColor: COLORS.surface2,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <View
              style={{
                width: 18,
                height: 18,
                borderRadius: 9,
                backgroundColor: colorHex,
                borderWidth: 1.5,
                borderColor: 'rgba(255,255,255,0.4)',
              }}
            />
          </Pressable>
        )
      ) : (
        <View style={{ width: showColorText ? LAYOUT.touch * 4 + 16 : LAYOUT.touch }} />
      )}
    </View>
  );
}

/** Compact single-line numeric stepper (Altura, Peso, Camisa). */
const InlineNumberRow: React.FC<{
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  a11yUnit: string;
  desktop?: boolean;
  compact?: boolean;
  labelWidth?: number;
  valueMinWidth?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ label, value, onMinus, onPlus, a11yUnit, desktop, compact, labelWidth, valueMinWidth, style }) => {
  const rowH = desktop ? 50 : 44;
  return (
    <View
      style={[
        {
          minHeight: rowH,
          borderRadius: RADIUS.control,
          backgroundColor: COLORS.surface,
          paddingLeft: compact ? 8 : 10,
          paddingRight: compact ? 2 : 4,
          flexDirection: 'row',
          alignItems: 'center',
          gap: compact ? 0 : 4,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          width: labelWidth ?? (desktop ? 90 : 64),
          fontFamily: FONT.cond700,
          fontSize: desktop ? 14 : 13,
          letterSpacing: 0.6,
          color: COLORS.muted,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Diminuir ${a11yUnit}`}
        onPress={onMinus}
        className="active:opacity-70"
        style={{ width: LAYOUT.touch, height: rowH, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>−</Text>
      </Pressable>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={{
          flex: 1,
          minWidth: valueMinWidth ?? 44,
          textAlign: 'center',
          fontFamily: FONT.cond800,
          fontSize: desktop ? 20 : compact ? 16 : 17,
          color: COLORS.text,
        }}
      >
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Aumentar ${a11yUnit}`}
        onPress={onPlus}
        className="active:opacity-70"
        style={{ width: LAYOUT.touch, height: rowH, borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ fontFamily: FONT.cond800, fontSize: 22, color: COLORS.text }}>+</Text>
      </Pressable>
    </View>
  );
};

/** Compact tap-to-cycle pill with optional 44x44 color swatch (used on 2-up landscape Uniforme rows). */
function CompactAccessoryPill<T extends string>({
  label,
  options,
  value,
  onChange,
  color,
  onColorChange,
  flex = 1,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  color?: AccessoryColor;
  onColorChange?: (c: AccessoryColor) => void;
  flex?: number;
}) {
  const idx = Math.max(0, options.findIndex((o) => o.id === value));
  const current = options[idx] ?? options[0];
  const cycle = () => onChange(options[(idx + 1) % options.length].id);
  const colorHex = color ? resolveAccessoryHex(color, PREVIEW_KIT) : undefined;

  return (
    <View
      style={{
        flex,
        flexBasis: 0,
        minWidth: 0,
        minHeight: LAYOUT.touch,
        borderRadius: RADIUS.control,
        backgroundColor: COLORS.surface,
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: colorHex ? 2 : 0,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current.label}. Toque para trocar`}
        onPress={cycle}
        className="active:opacity-75"
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: LAYOUT.touch,
          paddingHorizontal: 8,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            fontFamily: FONT.cond700,
            fontSize: 13,
            letterSpacing: 0.5,
            color: COLORS.muted,
            textTransform: 'uppercase',
          }}
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={{
            flexShrink: 1,
            fontFamily: FONT.cond700,
            fontSize: 13.5,
            color: COLORS.text,
            textAlign: 'right',
          }}
        >
          {current.label}
        </Text>
      </Pressable>
      {color && onColorChange && colorHex ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: cor ${accColorLabel(color)}. Toque para trocar`}
          onPress={() => onColorChange(nextAccColor(color))}
          className="active:opacity-75"
          style={{
            width: LAYOUT.touch,
            height: LAYOUT.touch,
            borderRadius: 10,
            backgroundColor: COLORS.surface2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: colorHex,
              borderWidth: 1.5,
              borderColor: 'rgba(255,255,255,0.4)',
            }}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const ActionButton: React.FC<{
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  compact?: boolean;
  desktop?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({ label, onPress, primary, disabled, compact, desktop, style }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    aria-disabled={!!disabled}
    onPress={disabled ? undefined : onPress}
    className="active:opacity-75"
    style={[
      {
        minHeight: compact ? 44 : desktop ? 50 : 48,
        paddingHorizontal: compact ? 14 : 18,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? (disabled ? COLORS.surface2 : COLORS.ctaFill) : COLORS.surface2,
        opacity: disabled ? 0.55 : 1,
      },
      style,
    ]}
  >
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.78}
      style={{
        fontFamily: FONT.cond800,
        fontSize: compact ? 15 : desktop ? 18 : 17,
        letterSpacing: 0.9,
        color: primary ? (disabled ? COLORS.dim : COLORS.ctaInk) : COLORS.text,
        textTransform: 'uppercase',
      }}
    >
      {label}
    </Text>
  </Pressable>
);

const CareerCreateScreen: React.FC<{ onDone: (c: CareerCreation) => void; onBack: () => void }> = ({
  onDone,
  onBack,
}) => {
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width, height } = useWindowDimensions();
  const sideBySide = desktop || landscape;
  const compact = landscape && height < 420;
  const narrow = landscape && width < 760;

  // Single unified state preserved across all 4 steps and orientation changes.
  const [step, setStep] = useState<Step>(1);
  const [visualTab, setVisualTab] = useState<PreviewFocus>('face');
  const [look, setLook] = useState<CareerLook>(DEFAULT_CAREER_LOOK);
  const [skinTone, setSkinTone] = useState<string>(SKIN_CHOICES[4]);
  const [position, setPosition] = useState<CareerCreation['position']>('SF');
  const [style, setStyle] = useState<CareerStyleId>('wing');
  const [heightCm, setHeightCm] = useState<number>(203);
  const [weightKg, setWeightKg] = useState<number>(() => defaultWeight(203));
  const [number, setNumber] = useState<number>(13);
  const [origin, setOrigin] = useState<CareerOriginId>('street');
  const [firstName, setFirstName] = useState<string>('');
  const [lastName, setLastName] = useState<string>('');
  const [personality, setPersonality] = useState<PersonalityId>('guerreiro');
  const [heightNotice, setHeightNotice] = useState<string | null>(null);

  const lastNameRef = useRef<TextInput>(null);
  const step3ScrollRef = useRef<ScrollView>(null);
  const stylesCardYRef = useRef<number>(0);
  const styleRowYRef = useRef<Record<number, number>>({});

  const stylesForPos = useMemo(
    () => CAREER_STYLES.filter((s) => s.positions.includes(position)),
    [position],
  );

  // Only scroll Step 3 on compact landscape when a 3rd style row (e.g. 5th SG style) is selected.
  useEffect(() => {
    if (step !== 3 || !landscape) return;
    const idx = stylesForPos.findIndex((s) => s.id === style);
    const rowIdx = idx >= 0 ? Math.floor(idx / 2) : 0;
    if (rowIdx < 2) {
      step3ScrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const t = setTimeout(() => {
      const cardY = stylesCardYRef.current || 74;
      const rowY = styleRowYRef.current[rowIdx] ?? rowIdx * 54;
      step3ScrollRef.current?.scrollTo({ y: Math.max(0, cardY + rowY - 70), animated: false });
    }, 40);
    return () => clearTimeout(t);
  }, [step, position, landscape, stylesForPos, style]);

  // Changing position only adjusts height when the current height falls outside
  // the new position's range, and explains the change in one line.
  const pickPosition = (nextPos: CareerCreation['position']) => {
    setPosition(nextPos);
    const [lo, hi] = HEIGHT_RANGE[nextPos];
    if (heightCm < lo) {
      setHeightCm(lo);
      setWeightKg((w) => w + (defaultWeight(lo) - defaultWeight(heightCm)));
      setHeightNotice(`Altura ajustada para ${formatMeters(lo)} (mínimo de ${POS_LABEL[nextPos]}).`);
    } else if (heightCm > hi) {
      setHeightCm(hi);
      setWeightKg((w) => w + (defaultWeight(hi) - defaultWeight(heightCm)));
      setHeightNotice(`Altura ajustada para ${formatMeters(hi)} (máximo de ${POS_LABEL[nextPos]}).`);
    } else {
      setHeightNotice(null);
    }
    if (!styleById(style).positions.includes(nextPos)) {
      setStyle(CAREER_STYLES.find((s) => s.positions.includes(nextPos))!.id);
    }
  };

  const setHeight = (h: number) => {
    const [lo, hi] = HEIGHT_RANGE[position];
    const next = Math.max(lo, Math.min(hi, h));
    setWeightKg((w) => w + (defaultWeight(next) - defaultWeight(heightCm)));
    setHeightCm(next);
    setHeightNotice(null);
  };

  const randomizeLook = () => {
    setLook(randomCareerLook());
    setSkinTone(SKIN_CHOICES[Math.floor(Math.random() * SKIN_CHOICES.length)]);
  };

  const cycleBeard = () => {
    const idx = BEARD_OPTIONS.findIndex((b) => b.id === look.beard);
    const next = BEARD_OPTIONS[(idx + 1) % BEARD_OPTIONS.length].id;
    setLook((prev) => ({ ...prev, beard: next }));
  };

  const cycleHairColor = () => {
    const idx = HAIR_COLOR_OPTIONS.findIndex((c) => c.id === look.hairColor);
    const next = HAIR_COLOR_OPTIONS[(idx + 1) % HAIR_COLOR_OPTIONS.length].id;
    setLook((prev) => ({ ...prev, hairColor: next }));
  };

  const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();

  const creation: CareerCreation = useMemo(
    () => ({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      number,
      position,
      style,
      heightCm,
      weightKg,
      skinTone,
      personality,
      look,
      origin,
    }),
    [firstName, lastName, number, position, style, heightCm, weightKg, skinTone, personality, look, origin],
  );

  const startOvr = useMemo(() => startingOvrFor(creation), [creation]);
  const previewAttrs = useMemo(() => attributesFor(creation, startOvr, true), [creation, startOvr]);
  const activeOrigin = originById(origin);
  const ready = creation.firstName.length > 0 && creation.lastName.length > 0;

  // Outer spacing: in landscape App.tsx owns left/right/bottom SafeAreaView,
  // so pad the difference to keep at least 36 dp from the physical edge.
  // On PC, cap height to ~640 and center the whole layout cleanly.
  const padL = landscape ? Math.max(12, 36 - insets.left) : desktop ? 36 : SPACE.md;
  const padR = landscape ? Math.max(12, 36 - insets.right) : desktop ? 36 : SPACE.md;
  const padTop = landscape ? Math.max(4, insets.top) : desktop ? 20 : insets.top + 8;
  const padBottom = landscape ? 6 : desktop ? 20 : 12;

  const containerStyle: ViewStyle = desktop
    ? {
        width: '100%',
        maxWidth: 1120,
        height: '100%',
        maxHeight: 640,
      }
    : {
        flex: 1,
        width: '100%',
      };

  const hairHex = resolveHairHex(look.hairColor);
  const activeStyle = styleById(style);
  const titleSize = compact ? 22 : desktop ? 32 : 26;
  const subSize = desktop ? 15 : 13;
  const stepLabelSize = desktop ? 14 : 13;

  const handleBack = () => {
    if (step === 1) onBack();
    else setStep((s) => (s - 1) as Step);
  };
  // Android's back button does what "Voltar" does: one step, not the whole creation.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 1) onBack(); else setStep((step - 1) as Step);
      return true;
    });
    return () => sub.remove();
  }, [step, onBack]);

  /* ---------------------------------------------------------------- */
  /* Step 1: Seu visual (3D preview + Rosto / Corpo / Uniforme / Tênis) */
  /* ---------------------------------------------------------------- */
  const renderStep1 = () => {
    const faceGrid = (
      <View style={{ gap: compact ? 5 : desktop ? 12 : 10 }}>
        {/* 4x2 hairstyle grid with 16:9 photos shown in full and anchored at the top */}
        <View style={{ gap: compact ? 5 : desktop ? 10 : 8 }}>
          {[HAIR_OPTIONS.slice(0, 4), HAIR_OPTIONS.slice(4, 8)].map((row, ri) => (
            <View key={ri} style={{ flexDirection: 'row', gap: compact ? 5 : desktop ? 10 : 8 }}>
              {row.map((opt) => {
                const selected = look.hair === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Cabelo ${opt.label}`}
                    aria-selected={selected}
                    onPress={() => setLook((prev) => ({ ...prev, hair: opt.id }))}
                    className="active:opacity-80"
                    style={{
                      flex: 1,
                      flexBasis: 0,
                      minWidth: 0,
                      justifyContent: 'flex-start',
                      borderRadius: 10,
                      overflow: 'hidden',
                      backgroundColor: COLORS.surface,
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? COLORS.text : COLORS.lineStrong,
                    }}
                  >
                    <View style={{ width: '100%', aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: '#25312e' }}>
                      <Image
                        source={HAIR_PHOTOS[opt.id]}
                        resizeMode="contain"
                        style={{ width: '100%', height: '100%' }}
                      />
                    </View>
                    <View style={{ paddingVertical: compact ? 2 : 5, paddingHorizontal: 3, alignItems: 'center', backgroundColor: selected ? COLORS.surface2 : COLORS.surface }}>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                        style={{
                          fontFamily: selected ? FONT.cond700 : FONT.body500,
                          fontSize: desktop ? 14.5 : 13,
                          lineHeight: desktop ? 18 : 16,
                          color: selected ? COLORS.text : COLORS.textSoft,
                        }}
                      >
                        {opt.label}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {/* 7 skin tone circles */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          {SKIN_CHOICES.map((tone, i) => {
            const active = skinTone === tone;
            const dotSize = narrow ? 30 : compact ? 32 : desktop ? 40 : 36;
            return (
              <Pressable
                key={tone}
                accessibilityRole="button"
                accessibilityLabel={`Tom de pele ${i + 1}`}
                aria-selected={active}
                onPress={() => setSkinTone(tone)}
                className="active:opacity-75"
                style={{ flex: 1, minHeight: LAYOUT.touch, alignItems: 'center', justifyContent: 'center' }}
              >
                <View
                  style={{
                    width: dotSize,
                    height: dotSize,
                    borderRadius: dotSize / 2,
                    backgroundColor: tone,
                    borderWidth: active ? 2.5 : 1,
                    borderColor: active ? COLORS.text : 'rgba(255,255,255,0.16)',
                  }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>
    );

    const bodyControls = (
      <View style={{ gap: compact ? 8 : 12 }}>
        <View style={{ gap: 4 }}>
          <InlineNumberRow
            label="Altura"
            value={formatFeetAndMeters(heightCm)}
            onMinus={() => setHeight(heightCm - 2)}
            onPlus={() => setHeight(heightCm + 2)}
            a11yUnit="altura"
            desktop={desktop}
          />
          <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 14 : 13, lineHeight: desktop ? 20 : 17, color: COLORS.muted, paddingHorizontal: 4 }}>
            Mais alto: rebote e defesa interior sobem; arremesso e atletismo caem.
          </Text>
        </View>

        <View style={{ gap: 4 }}>
          <InlineNumberRow
            label="Peso"
            value={`${weightKg} kg`}
            onMinus={() => setWeightKg((w) => Math.max(defaultWeight(heightCm) - 15, w - 2))}
            onPlus={() => setWeightKg((w) => Math.min(defaultWeight(heightCm) + 18, w + 2))}
            a11yUnit="peso"
            desktop={desktop}
          />
          <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 14 : 13, lineHeight: desktop ? 20 : 17, color: COLORS.muted, paddingHorizontal: 4 }}>
            Muda o porte físico do jogador na quadra.
          </Text>
        </View>
      </View>
    );

    // Compact Uniforme controls: 4 rows of 44 dp in landscape (188 px total -> zero scroll on 740x360 and 832x384).
    const socksHex = resolveAccessoryHex(look.socks, PREVIEW_KIT);
    const uniformControls = landscape ? (
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          <InlineNumberRow
            label="Camisa"
            value={`#${number}`}
            onMinus={() => setNumber((n) => (n + 99) % 100)}
            onPlus={() => setNumber((n) => (n + 1) % 100)}
            a11yUnit="número da camisa"
            compact
            labelWidth={48}
            valueMinWidth={40}
            style={{ flex: 1.08, flexBasis: 0, minWidth: 0 }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Meia: ${accColorLabel(look.socks)}. Toque para trocar`}
            onPress={() => setLook((p) => ({ ...p, socks: nextAccColor(p.socks) }))}
            className="active:opacity-75"
            style={{
              flex: 0.92,
              flexBasis: 0,
              minWidth: 0,
              minHeight: LAYOUT.touch,
              borderRadius: RADIUS.control,
              backgroundColor: COLORS.surface,
              paddingHorizontal: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.5, color: COLORS.muted, textTransform: 'uppercase' }}>
              Meia
            </Text>
            <View
              style={{
                width: 16,
                height: 16,
                borderRadius: 8,
                backgroundColor: socksHex,
                borderWidth: 1,
                borderColor: 'rgba(128,128,128,0.45)',
              }}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 13.5, color: COLORS.text }}
            >
              {accColorLabel(look.socks)}
            </Text>
          </Pressable>
        </View>

        <InlineCycleRow
          label="Manga"
          options={SLEEVE_OPTIONS}
          value={look.sleeve.style}
          onChange={(st) => setLook((p) => ({ ...p, sleeve: { ...p.sleeve, style: st } }))}
          color={look.sleeve.style !== 'none' ? look.sleeve.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, sleeve: { ...p.sleeve, color } }))}
        />

        <InlineCycleRow
          label="Perna"
          options={LEGWEAR_OPTIONS}
          value={look.legwear.style}
          onChange={(st) => setLook((p) => ({ ...p, legwear: { ...p.legwear, style: st } }))}
          color={look.legwear.style !== 'none' ? look.legwear.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, legwear: { ...p.legwear, color } }))}
        />

        <View style={{ flexDirection: 'row', gap: 4 }}>
          <CompactAccessoryPill
            label="Faixa"
            options={HEADBAND_OPTIONS}
            value={look.headband.style}
            onChange={(st) => setLook((p) => ({ ...p, headband: { ...p.headband, style: st } }))}
            color={look.headband.style !== 'none' ? look.headband.color : undefined}
            onColorChange={(color) => setLook((p) => ({ ...p, headband: { ...p.headband, color } }))}
            flex={0.92}
          />
          <CompactAccessoryPill
            label="Munhequeira"
            options={WRISTBAND_OPTIONS}
            value={look.wristband.style}
            onChange={(st) => setLook((p) => ({ ...p, wristband: { ...p.wristband, style: st } }))}
            color={look.wristband.style !== 'none' ? look.wristband.color : undefined}
            onColorChange={(color) => setLook((p) => ({ ...p, wristband: { ...p.wristband, color } }))}
            flex={1.08}
          />
        </View>
      </View>
    ) : (
      <View style={{ gap: 8 }}>
        <InlineNumberRow
          label="Camisa"
          value={`#${number}`}
          onMinus={() => setNumber((n) => (n + 99) % 100)}
          onPlus={() => setNumber((n) => (n + 1) % 100)}
          a11yUnit="número da camisa"
          desktop={desktop}
        />

        <InlineCycleRow
          label="Faixa"
          options={HEADBAND_OPTIONS}
          value={look.headband.style}
          onChange={(st) => setLook((p) => ({ ...p, headband: { ...p.headband, style: st } }))}
          color={look.headband.style !== 'none' ? look.headband.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, headband: { ...p.headband, color } }))}
          showColorText={desktop}
          desktop={desktop}
        />

        <InlineCycleRow
          label="Manga"
          options={SLEEVE_OPTIONS}
          value={look.sleeve.style}
          onChange={(st) => setLook((p) => ({ ...p, sleeve: { ...p.sleeve, style: st } }))}
          color={look.sleeve.style !== 'none' ? look.sleeve.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, sleeve: { ...p.sleeve, color } }))}
          showColorText={desktop}
          desktop={desktop}
        />

        <InlineCycleRow
          label="Munhequeira"
          options={WRISTBAND_OPTIONS}
          value={look.wristband.style}
          onChange={(st) => setLook((p) => ({ ...p, wristband: { ...p.wristband, style: st } }))}
          color={look.wristband.style !== 'none' ? look.wristband.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, wristband: { ...p.wristband, color } }))}
          showColorText={desktop}
          desktop={desktop}
        />

        <InlineCycleRow
          label="Perna"
          options={LEGWEAR_OPTIONS}
          value={look.legwear.style}
          onChange={(st) => setLook((p) => ({ ...p, legwear: { ...p.legwear, style: st } }))}
          color={look.legwear.style !== 'none' ? look.legwear.color : undefined}
          onColorChange={(color) => setLook((p) => ({ ...p, legwear: { ...p.legwear, color } }))}
          showColorText={desktop}
          desktop={desktop}
        />

        <View
          style={{
            minHeight: desktop ? 48 : 44,
            borderRadius: RADIUS.control,
            backgroundColor: COLORS.surface,
            paddingLeft: 10,
            paddingRight: 6,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 14 : 13, letterSpacing: 0.7, color: COLORS.muted, textTransform: 'uppercase' }}>
            Meia
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {ACCESSORY_COLOR_OPTIONS.map((opt) => {
              const active = opt.id === look.socks;
              const hex = resolveAccessoryHex(opt.id, PREVIEW_KIT);
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Meia: ${opt.label}`}
                  aria-selected={active}
                  onPress={() => setLook((p) => ({ ...p, socks: opt.id }))}
                  className="active:opacity-75"
                  style={{
                    minWidth: LAYOUT.touch,
                    height: desktop ? 48 : 44,
                    paddingHorizontal: desktop ? 8 : 4,
                    borderRadius: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    backgroundColor: active && !desktop ? COLORS.surface2 : 'transparent',
                  }}
                >
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      backgroundColor: hex,
                      borderWidth: active ? 2.5 : 1,
                      borderColor: active ? COLORS.text : 'rgba(128,128,128,0.45)',
                    }}
                  />
                  {desktop ? (
                    <Text style={{ fontFamily: FONT.cond700, fontSize: 13.5, color: active ? COLORS.text : COLORS.muted }}>
                      {opt.label}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    );

    const shoeCols = sideBySide ? 3 : 2;
    const shoeRows: (typeof SHOE_OPTIONS[number])[][] = [];
    for (let i = 0; i < SHOE_OPTIONS.length; i += shoeCols) {
      shoeRows.push(SHOE_OPTIONS.slice(i, i + shoeCols));
    }

    const shoeControls = (
      <View style={{ gap: compact ? 6 : 8 }}>
        {shoeRows.map((row, ri) => (
          <View key={ri} style={{ flexDirection: 'row', gap: compact ? 6 : 8 }}>
            {row.map((opt) => {
              const active = look.shoe === opt.id;
              const swatch = resolveShoeHex(opt.id, PREVIEW_KIT);
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Tênis ${opt.label}`}
                  aria-selected={active}
                  onPress={() => setLook((p) => ({ ...p, shoe: opt.id }))}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    flexBasis: 0,
                    minWidth: 0,
                    minHeight: desktop ? 48 : LAYOUT.touch,
                    paddingHorizontal: compact ? 8 : 10,
                    borderRadius: RADIUS.control,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 7,
                    backgroundColor: active ? COLORS.ctaFill : COLORS.surface,
                    borderWidth: 1,
                    borderColor: active ? COLORS.ctaFill : COLORS.lineStrong,
                  }}
                >
                  <View
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 8,
                      backgroundColor: swatch,
                      borderWidth: 1,
                      borderColor: 'rgba(128,128,128,0.45)',
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    style={{
                      flex: 1,
                      fontFamily: FONT.cond700,
                      fontSize: desktop ? 14.5 : 13,
                      color: active ? COLORS.ctaInk : COLORS.text,
                      textTransform: 'uppercase',
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
            {/* Match flexBasis: 0 & minWidth: 0 so solo items like Roxo have identical width */}
            {row.length < shoeCols
              ? Array.from({ length: shoeCols - row.length }).map((_, k) => (
                  <View key={`pad_${k}`} style={{ flex: 1, flexBasis: 0, minWidth: 0 }} />
                ))
              : null}
          </View>
        ))}
      </View>
    );

    const tabBody =
      visualTab === 'face'
        ? faceGrid
        : visualTab === 'body'
          ? bodyControls
          : visualTab === 'uniform'
            ? uniformControls
            : shoeControls;

    // On landscape and PC, all 4 tabs fit without scrolling; portrait scrolls the panel with fixed CTA.
    const shouldScrollPanel = !sideBySide;
    const previewHeightPortrait = Math.max(220, Math.min(340, Math.round(height * 0.39)));

    const faceSecondaryControls = (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Cor do cabelo: ${hairColorLabel(look.hairColor)}. Toque para trocar`}
          onPress={cycleHairColor}
          className="active:opacity-75"
          style={{
            minHeight: desktop ? 50 : LAYOUT.touch,
            minWidth: !sideBySide ? 110 : 72,
            paddingHorizontal: narrow ? 9 : 12,
            borderRadius: 12,
            backgroundColor: COLORS.surface2,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          <View
            style={{
              width: 14,
              height: 14,
              borderRadius: 7,
              backgroundColor: hairHex,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.38)',
            }}
          />
          <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: desktop ? 15 : 13.5, color: COLORS.text, textTransform: 'uppercase' }}>
            {!sideBySide ? `Cor: ${hairColorLabel(look.hairColor).split(' ')[0]}` : 'Cor'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Barba: ${beardLabel(look.beard)}. Toque para trocar`}
          onPress={cycleBeard}
          className="active:opacity-75"
          style={{
            flex: !sideBySide ? 1 : 1.25,
            minHeight: desktop ? 50 : LAYOUT.touch,
            paddingHorizontal: 10,
            borderRadius: 12,
            backgroundColor: COLORS.surface2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
            style={{ fontFamily: FONT.cond800, fontSize: desktop ? 15.5 : 14, letterSpacing: 0.5, color: COLORS.text, textTransform: 'uppercase' }}
          >
            Barba: {beardLabel(look.beard)}
          </Text>
        </Pressable>
      </>
    );

    return (
      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: sideBySide ? 'row' : 'column',
          gap: sideBySide ? (narrow ? 10 : desktop ? 20 : 14) : 10,
        }}
      >
        {/* 3D Preview: kept in the same tree position across rotations so the canvas never remounts */}
        <View
          style={
            sideBySide
              ? { flex: narrow ? 0.42 : 0.45, minWidth: 0, minHeight: 0, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.line }
              : { height: previewHeightPortrait, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.line }
          }
        >
          <PlayerPreview
            name={fullName}
            number={number}
            heightCm={heightCm}
            weightKg={weightKg}
            skinTone={skinTone}
            look={look}
            focus={visualTab}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Voltar"
              onPress={handleBack}
              className="active:opacity-75"
              style={{
                position: 'absolute',
                top: 8,
                left: 8,
                width: LAYOUT.touch,
                height: LAYOUT.touch,
                borderRadius: 12,
                backgroundColor: 'rgba(11,11,13,0.72)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: FONT.cond700, fontSize: 28, lineHeight: 30, color: '#F3F1EC' }}>‹</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sortear visual"
              onPress={randomizeLook}
              className="active:opacity-75"
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                minHeight: LAYOUT.touch,
                paddingHorizontal: 12,
                borderRadius: 12,
                backgroundColor: 'rgba(11,11,13,0.72)',
                borderWidth: 1,
                borderColor: 'rgba(243,241,236,0.16)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: FONT.cond700, fontSize: 13, letterSpacing: 0.9, color: '#F3F1EC', textTransform: 'uppercase' }}>
                Sortear
              </Text>
            </Pressable>

            {/* Bottom-left identity badge hidden on Tênis so sneakers stay completely clear */}
            {visualTab !== 'shoes' ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 10,
                  bottom: 8,
                  maxWidth: '86%',
                  backgroundColor: 'rgba(11,11,13,0.82)',
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: FONT.cond800, fontSize: compact ? 17 : 20, lineHeight: compact ? 18 : 21, color: '#F3F1EC', textTransform: 'uppercase' }}
                >
                  {fullName || 'Seu jogador'}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 16, color: '#C9C6C0', marginTop: 1 }}
                >
                  {POS_LABEL[position]} · {formatMeters(heightCm)} · camisa {number}
                </Text>
              </View>
            ) : null}
          </PlayerPreview>
        </View>

        {/* Right (or bottom in portrait) customization panel */}
        <View style={{ flex: sideBySide ? (narrow ? 0.58 : 0.55) : 1, minWidth: 0, minHeight: 0, gap: compact ? 4 : desktop ? 12 : 10 }}>
          {/* Header */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ fontFamily: FONT.cond800, fontSize: titleSize, lineHeight: titleSize, color: COLORS.text, textTransform: 'uppercase' }}
              >
                Seu visual
              </Text>
              <Text style={{ fontFamily: FONT.body500, fontSize: subSize, lineHeight: subSize + 4, color: COLORS.muted }}>
                O que você escolhe aparece na quadra
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.cond700, fontSize: stepLabelSize, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase', paddingTop: 2 }}>
              Passo 1 de 4
            </Text>
          </View>

          {/* 4 visual tabs */}
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {VISUAL_TABS.map((t) => {
              const active = visualTab === t.id;
              return (
                <Pressable
                  key={t.id}
                  accessibilityRole="tab"
                  accessibilityLabel={t.label}
                  aria-selected={active}
                  onPress={() => setVisualTab(t.id)}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    minHeight: desktop ? 46 : LAYOUT.touch,
                    borderRadius: RADIUS.chip,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    style={{
                      fontFamily: FONT.cond700,
                      fontSize: desktop ? 15 : 13.5,
                      color: active ? COLORS.ctaInk : COLORS.textSoft,
                    }}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Active tab content */}
          {shouldScrollPanel ? (
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ paddingBottom: 6 }}
              showsVerticalScrollIndicator={false}
            >
              {tabBody}
            </ScrollView>
          ) : (
            <View style={{ flex: 1, minHeight: 0, justifyContent: 'center' }}>{tabBody}</View>
          )}

          {/* Fixed bottom action area: portrait stacks Cor/Barba above Continuar so Barba never truncates */}
          {!sideBySide && visualTab === 'face' ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>{faceSecondaryControls}</View>
              <ActionButton label="Continuar" primary onPress={() => setStep(2)} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              {visualTab === 'face' ? faceSecondaryControls : null}
              <ActionButton
                label="Continuar"
                primary
                compact={compact}
                desktop={desktop}
                onPress={() => setStep(2)}
                style={{ flex: visualTab === 'face' ? 1.05 : 1 }}
              />
            </View>
          )}
        </View>
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Step 2: De onde você veio? (4 origin cards)                       */
  /* ---------------------------------------------------------------- */
  const renderStep2 = () => {
    const renderOriginCard = (o: (typeof CAREER_ORIGINS)[number]) => {
      const id = o.id as CareerOriginId;
      const selected = origin === id;
      const note = ORIGIN_EFFECT_NOTE[id];
      const bg = selected ? COLORS.ctaFill : COLORS.surface;
      const ink = selected ? COLORS.ctaInk : COLORS.text;
      const subInk = selected ? withAlpha(COLORS.ctaInk, 0.78) : COLORS.muted;
      const proCol = selected ? '#127A45' : COLORS.good;
      const conCol = selected ? '#C53030' : COLORS.bad;

      return (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          accessibilityLabel={`${o.title}. ${o.blurb} ${o.pro}, ${note.pro}. ${o.con}, ${note.con}.`}
          aria-selected={selected}
          onPress={() => setOrigin(id)}
          className="active:opacity-85"
          style={{
            flex: sideBySide ? 1 : undefined,
            flexBasis: sideBySide ? 0 : undefined,
            minWidth: 0,
            minHeight: compact ? 104 : desktop ? 168 : 124,
            borderRadius: RADIUS.card,
            backgroundColor: bg,
            borderWidth: 1,
            borderColor: selected ? COLORS.ctaFill : COLORS.lineStrong,
            paddingHorizontal: compact ? 12 : desktop ? 22 : 16,
            paddingVertical: compact ? 10 : desktop ? 20 : 14,
            justifyContent: 'center',
            gap: compact ? 6 : desktop ? 12 : 10,
          }}
        >
          <View style={{ gap: desktop ? 4 : 2 }}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              style={{ fontFamily: FONT.cond800, fontSize: compact ? 18 : desktop ? 26 : 22, lineHeight: compact ? 20 : desktop ? 28 : 23, color: ink, textTransform: 'uppercase' }}
            >
              {o.title}
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 15 : 13, lineHeight: desktop ? 21 : 17, color: subInk }}>
              {o.blurb}
            </Text>
          </View>
          <View style={{ gap: desktop ? 4 : 2 }}>
            <Text
              numberOfLines={sideBySide ? 1 : undefined}
              adjustsFontSizeToFit={sideBySide}
              minimumFontScale={0.82}
              style={{ fontFamily: FONT.body600, fontSize: desktop ? 14.5 : 13, lineHeight: desktop ? 20 : 17, color: proCol }}
            >
              {o.pro} ({note.pro})
            </Text>
            <Text
              numberOfLines={sideBySide ? 1 : undefined}
              adjustsFontSizeToFit={sideBySide}
              minimumFontScale={0.82}
              style={{ fontFamily: FONT.body600, fontSize: desktop ? 14.5 : 13, lineHeight: desktop ? 20 : 17, color: conCol }}
            >
              {o.con} ({note.con})
            </Text>
          </View>
        </Pressable>
      );
    };

    // Never use flex: 0 on desktop rows (in RN Web flex: 0 collapses flex-basis to 0 and overlaps rows).
    const grid = sideBySide ? (
      <View style={{ flex: 1, minHeight: 0, gap: compact ? 8 : 14, justifyContent: 'center' }}>
        <View style={{ flex: desktop ? undefined : 1, width: '100%', flexDirection: 'row', gap: compact ? 8 : 14 }}>
          {renderOriginCard(CAREER_ORIGINS[0])}
          {renderOriginCard(CAREER_ORIGINS[1])}
        </View>
        <View style={{ flex: desktop ? undefined : 1, width: '100%', flexDirection: 'row', gap: compact ? 8 : 14 }}>
          {renderOriginCard(CAREER_ORIGINS[2])}
          {renderOriginCard(CAREER_ORIGINS[3])}
        </View>
      </View>
    ) : (
      <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 10, paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
        {CAREER_ORIGINS.map(renderOriginCard)}
      </ScrollView>
    );

    return (
      <View style={{ flex: 1, minHeight: 0, gap: compact ? 8 : desktop ? 18 : 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: titleSize, lineHeight: titleSize + 1, color: COLORS.text, textTransform: 'uppercase' }}>
              De onde você veio?
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: subSize, lineHeight: subSize + 5, color: COLORS.muted }}>
              A origem muda seus atributos, as histórias e quem te cobra
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond700, fontSize: stepLabelSize, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase', paddingTop: 2 }}>
            Passo 2 de 4
          </Text>
        </View>

        {grid}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <ActionButton label="Voltar" compact={compact} desktop={desktop} onPress={() => setStep(1)} style={{ minWidth: 112 }} />
          <ActionButton
            label="Continuar"
            primary
            compact={compact}
            desktop={desktop}
            onPress={() => setStep(3)}
            style={sideBySide ? { minWidth: 220 } : { flex: 1 }}
          />
        </View>
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Step 3: Como você joga (2-col styles, PT position labels, attrs)  */
  /* ---------------------------------------------------------------- */
  const renderStep3 = () => {
    const styleRows: (typeof stylesForPos)[] = [];
    for (let i = 0; i < stylesForPos.length; i += 2) {
      styleRows.push(stylesForPos.slice(i, i + 2));
    }

    const positionAndStyle = (
      <View style={{ gap: compact ? 5 : 12 }}>
        <View style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 6 : 14, gap: compact ? 4 : 6 }}>
          <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Posição</Text>
          <View style={{ flexDirection: 'row', gap: compact ? 4 : 6 }}>
            {POSITIONS.map((p) => {
              const active = position === p;
              return (
                <Pressable
                  key={p}
                  accessibilityRole="button"
                  accessibilityLabel={`${p} ${POS_LABEL[p]}`}
                  aria-selected={active}
                  onPress={() => pickPosition(p)}
                  className="active:opacity-75"
                  style={{
                    flex: 1,
                    flexBasis: 0,
                    minWidth: 0,
                    minHeight: desktop ? 54 : LAYOUT.touch,
                    paddingHorizontal: 3,
                    paddingVertical: compact ? 2 : 4,
                    borderRadius: RADIUS.chip,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active ? COLORS.ctaFill : COLORS.surface2,
                  }}
                >
                  <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 16 : 14, lineHeight: desktop ? 18 : 15, color: active ? COLORS.ctaInk : COLORS.text }}>
                    {p}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={{
                      fontFamily: FONT.body500,
                      fontSize: 13,
                      lineHeight: 14,
                      color: active ? withAlpha(COLORS.ctaInk, 0.78) : COLORS.muted,
                    }}
                  >
                    {POS_SHORT_LABEL[p]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {heightNotice ? (
            <Text style={{ fontFamily: FONT.body600, fontSize: 13, lineHeight: 16, color: COLORS.warn }}>
              {heightNotice}
            </Text>
          ) : null}
        </View>

        <View
          onLayout={(e) => {
            stylesCardYRef.current = e.nativeEvent.layout.y;
          }}
          style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 6 : 14, gap: compact ? 4 : 6 }}
        >
          <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Estilo de jogo</Text>
          <View style={{ gap: compact ? 5 : 6 }}>
            {styleRows.map((row, ri) => (
              <View
                key={ri}
                onLayout={(e) => {
                  styleRowYRef.current[ri] = e.nativeEvent.layout.y;
                }}
                style={{ flexDirection: 'row', gap: compact ? 5 : 6 }}
              >
                {row.map((s) => {
                  const active = style === s.id;
                  return (
                    <Pressable
                      key={s.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${s.label}. ${SHORT_STYLE_BLURB[s.id]}`}
                      aria-selected={active}
                      onPress={() => setStyle(s.id)}
                      className="active:opacity-75"
                      style={{
                        flex: 1,
                        flexBasis: 0,
                        minWidth: 0,
                        minHeight: compact ? 48 : desktop ? 74 : 62,
                        paddingHorizontal: compact ? 8 : 12,
                        paddingVertical: compact ? 4 : 8,
                        borderRadius: RADIUS.control,
                        backgroundColor: active ? COLORS.surface2 : COLORS.sunken,
                        borderWidth: 1.5,
                        borderColor: active ? COLORS.text : 'transparent',
                        justifyContent: 'center',
                        gap: 1,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.82}
                          style={{ flex: 1, fontFamily: FONT.cond800, fontSize: desktop ? 16.5 : 14.5, color: COLORS.text, textTransform: 'uppercase' }}
                        >
                          {s.label}
                        </Text>
                        {active ? <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.text }}>✓</Text> : null}
                      </View>
                      <Text
                        style={{ fontFamily: FONT.body500, fontSize: desktop ? 13.5 : 13, lineHeight: desktop ? 18 : 15, color: COLORS.muted }}
                      >
                        {SHORT_STYLE_BLURB[s.id]}
                      </Text>
                    </Pressable>
                  );
                })}
                {row.length < 2 ? <View style={{ flex: 1, flexBasis: 0, minWidth: 0 }} /> : null}
              </View>
            ))}
          </View>
        </View>
      </View>
    );

    const attrBox = (
      <View style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 8 : desktop ? 18 : 14, gap: compact ? 4 : 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Atributos iniciais</Text>
          <Text style={{ fontFamily: FONT.cond800, fontSize: desktop ? 17 : 15, color: activeOrigin.ovrDelta > 0 ? COLORS.good : COLORS.text, textTransform: 'uppercase' }}>
            Geral {startOvr} · {activeOrigin.title}
          </Text>
        </View>
        <View style={{ gap: compact ? 3 : desktop ? 10 : 7 }}>
          {(Object.keys(ATTR_LABEL) as AttrKey[]).map((k) => {
            const val = previewAttrs[k];
            const bonus = activeOrigin.attrDeltas[k] ?? 0;
            const barColor = activeStyle.strengths.includes(k)
              ? COLORS.good
              : k === activeStyle.weakness
                ? COLORS.warn
                : COLORS.text;
            return (
              <Bar
                key={k}
                label={ATTR_LABEL[k]}
                value={val}
                color={barColor}
                right={
                  bonus > 0 ? (
                    <Text style={{ width: 28, textAlign: 'right', fontFamily: FONT.cond800, fontSize: 13.5, color: COLORS.good }}>
                      +{bonus}
                    </Text>
                  ) : (
                    <View style={{ width: 28 }} />
                  )
                }
              />
            );
          })}
        </View>
        <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 14 : 13, lineHeight: desktop ? 19 : 17, color: COLORS.muted }}>
          Já inclui a sua origem. O potencial verdadeiro só aparece com o tempo.
        </Text>
      </View>
    );

    return (
      <View style={{ flex: 1, minHeight: 0, gap: compact ? 5 : desktop ? 16 : 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: FONT.cond800, fontSize: titleSize, lineHeight: titleSize + 1, color: COLORS.text, textTransform: 'uppercase' }}>
              Como você joga
            </Text>
            <Text style={{ fontFamily: FONT.body500, fontSize: subSize, lineHeight: subSize + 5, color: COLORS.muted }}>
              Posição e estilo definem seus pontos fortes e fracos
            </Text>
          </View>
          <Text style={{ fontFamily: FONT.cond700, fontSize: stepLabelSize, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase', paddingTop: 2 }}>
            Passo 3 de 4
          </Text>
        </View>

        {sideBySide ? (
          <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: desktop ? 18 : 12 }}>
            <ScrollView
              ref={step3ScrollRef}
              style={{ flex: 1.12, minHeight: 0 }}
              contentContainerStyle={{ paddingBottom: 6 }}
              showsVerticalScrollIndicator={false}
            >
              {positionAndStyle}
            </ScrollView>
            <ScrollView style={{ flex: 0.88, minHeight: 0 }} contentContainerStyle={{ paddingBottom: 6 }} showsVerticalScrollIndicator={false}>
              {attrBox}
            </ScrollView>
          </View>
        ) : (
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 12, paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
            {positionAndStyle}
            {attrBox}
          </ScrollView>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <ActionButton label="Voltar" compact={compact} desktop={desktop} onPress={() => setStep(2)} style={{ minWidth: 112 }} />
          <ActionButton
            label="Continuar"
            primary
            compact={compact}
            desktop={desktop}
            onPress={() => setStep(4)}
            style={sideBySide ? { minWidth: 220 } : { flex: 1 }}
          />
        </View>
      </View>
    );
  };

  /* ---------------------------------------------------------------- */
  /* Step 4: Quem é você (name, surname, 2-col personality, summary)   */
  /* ---------------------------------------------------------------- */
  const renderStep4 = () => {
    const personalityIds = Object.keys(PERSONALITIES) as PersonalityId[];
    const personalityRows: PersonalityId[][] = [];
    for (let i = 0; i < personalityIds.length; i += 2) {
      personalityRows.push(personalityIds.slice(i, i + 2));
    }

    const nameInputs = (
      <View style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 10 : desktop ? 16 : 14, gap: 8 }}>
        <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Nome e sobrenome</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput
            accessibilityLabel="Nome"
            value={firstName}
            onChangeText={(v) => setFirstName(v.slice(0, 18))}
            placeholder="Nome"
            placeholderTextColor={COLORS.dim}
            autoCapitalize="words"
            returnKeyType="next"
            onSubmitEditing={() => lastNameRef.current?.focus()}
            style={{
              flex: 1,
              minWidth: 0,
              height: desktop ? 50 : 46,
              borderRadius: 12,
              backgroundColor: COLORS.sunken,
              paddingHorizontal: 12,
              fontFamily: FONT.cond700,
              fontSize: desktop ? 19 : 17,
              color: COLORS.text,
            }}
          />
          <TextInput
            ref={lastNameRef}
            accessibilityLabel="Sobrenome"
            value={lastName}
            onChangeText={(v) => setLastName(v.slice(0, 18))}
            placeholder="Sobrenome"
            placeholderTextColor={COLORS.dim}
            autoCapitalize="words"
            returnKeyType="done"
            style={{
              flex: 1,
              minWidth: 0,
              height: desktop ? 50 : 46,
              borderRadius: 12,
              backgroundColor: COLORS.sunken,
              paddingHorizontal: 12,
              fontFamily: FONT.cond700,
              fontSize: desktop ? 19 : 17,
              color: COLORS.text,
            }}
          />
        </View>
        {!ready ? (
          <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 14 : 13, color: COLORS.muted }}>
            Preencha nome e sobrenome para ir ao combine.
          </Text>
        ) : null}
      </View>
    );

    const summaryCard = (
      <View style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 10 : desktop ? 16 : 14, gap: 6 }}>
        <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Resumo</Text>
        <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: desktop ? 24 : 20, color: COLORS.text, textTransform: 'uppercase' }}>
          {fullName || 'Seu jogador'} · #{number}
        </Text>
        <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 15 : 13.5, lineHeight: desktop ? 21 : 19, color: COLORS.textSoft }}>
          {POS_LABEL[position]} · {activeStyle.label} · {formatMeters(heightCm)} · {weightKg} kg
        </Text>
        <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 15 : 13.5, lineHeight: desktop ? 21 : 19, color: COLORS.muted }}>
          Origem: {activeOrigin.title} · {activeOrigin.startAge} anos · Geral {startOvr} · {PERSONALITIES[personality].label}
        </Text>
      </View>
    );

    const personalityBox = (
      <View style={{ backgroundColor: COLORS.surface, borderRadius: RADIUS.tile, padding: compact ? 8 : desktop ? 16 : 14, gap: compact ? 6 : 8 }}>
        <Text style={[TYPE.label, { fontSize: desktop ? 14 : 13, color: COLORS.muted }]}>Personalidade</Text>
        <View style={{ gap: compact ? 5 : 6 }}>
          {personalityRows.map((row, ri) => (
            <View key={ri} style={{ flexDirection: 'row', gap: compact ? 5 : 6 }}>
              {row.map((id) => {
                const p = PERSONALITIES[id];
                const blurb = SHORT_PERSONALITY_BLURB[id];
                const active = personality === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={`${p.label}. ${blurb}`}
                    aria-selected={active}
                    onPress={() => setPersonality(id)}
                    className="active:opacity-75"
                    style={{
                      flex: 1,
                      flexBasis: 0,
                      minWidth: 0,
                      minHeight: compact ? 52 : desktop ? 74 : 60,
                      paddingHorizontal: compact ? 9 : 12,
                      paddingVertical: compact ? 5 : 8,
                      borderRadius: RADIUS.control,
                      backgroundColor: active ? COLORS.surface2 : COLORS.sunken,
                      borderWidth: 1.5,
                      borderColor: active ? COLORS.text : 'transparent',
                      justifyContent: 'center',
                      gap: 1,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.82}
                        style={{ flex: 1, fontFamily: FONT.cond800, fontSize: desktop ? 16.5 : 15, color: COLORS.text, textTransform: 'uppercase' }}
                      >
                        {p.label}
                      </Text>
                      {active ? <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.text }}>✓</Text> : null}
                    </View>
                    <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 13.5 : 13, lineHeight: desktop ? 18 : 16, color: COLORS.muted }}>
                      {blurb}
                    </Text>
                  </Pressable>
                );
              })}
              {/* Match flexBasis: 0 & minWidth: 0 so Prodígio keeps the exact same width */}
              {row.length < 2 ? <View style={{ flex: 1, flexBasis: 0, minWidth: 0 }} /> : null}
            </View>
          ))}
        </View>
      </View>
    );

    return (
      <KeyboardAvoidingView
        style={{ flex: 1, minHeight: 0 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={{ flex: 1, minHeight: 0, gap: compact ? 8 : desktop ? 16 : 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: FONT.cond800, fontSize: titleSize, lineHeight: titleSize + 1, color: COLORS.text, textTransform: 'uppercase' }}>
                Quem é você
              </Text>
              <Text style={{ fontFamily: FONT.body500, fontSize: subSize, lineHeight: subSize + 5, color: COLORS.muted }}>
                Nome na camisa e postura no vestiário
              </Text>
            </View>
            <Text style={{ fontFamily: FONT.cond700, fontSize: stepLabelSize, letterSpacing: 1.1, color: COLORS.muted, textTransform: 'uppercase', paddingTop: 2 }}>
              Passo 4 de 4
            </Text>
          </View>

          {sideBySide ? (
            <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: desktop ? 18 : 12 }}>
              <ScrollView
                style={{ flex: 0.92, minHeight: 0 }}
                contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {nameInputs}
                {summaryCard}
              </ScrollView>
              <ScrollView
                style={{ flex: 1.08, minHeight: 0 }}
                contentContainerStyle={{ paddingBottom: 8 }}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {personalityBox}
              </ScrollView>
            </View>
          ) : (
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 12, paddingBottom: 12 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {nameInputs}
              {personalityBox}
              {summaryCard}
            </ScrollView>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <ActionButton label="Voltar" compact={compact} desktop={desktop} onPress={() => setStep(3)} style={{ minWidth: 112 }} />
            <ActionButton
              label="Ir para o combine"
              primary
              disabled={!ready}
              compact={compact}
              desktop={desktop}
              onPress={() => onDone(creation)}
              style={sideBySide ? { minWidth: 230 } : { flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    );
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.bg,
        paddingLeft: padL,
        paddingRight: padR,
        paddingTop: padTop,
        paddingBottom: padBottom,
        alignItems: desktop ? 'center' : undefined,
        justifyContent: desktop ? 'center' : undefined,
      }}
    >
      <View style={containerStyle}>
        {step === 1 ? renderStep1() : step === 2 ? renderStep2() : step === 3 ? renderStep3() : renderStep4()}
      </View>
    </View>
  );
};

export default CareerCreateScreen;
