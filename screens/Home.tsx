import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SALARY_CAP } from '../constants';
import type { GmSlot, SaveTrouble, SlotCard } from '../services/saveService';
import type { OrientationMode } from '../services/prefsService';
import { COLORS, FONT, LAYOUT, SPACE, TYPE, type ThemeMode } from '../src/theme/tokens';
import { CtaButton, BodyText, Dock, Panel } from '../components/ui/kit';
import BrandLogo from '../components/BrandLogo';
import { useDesktop } from '../components/desktop/useDesktop';
import { useLandscape } from '../components/ui/useLandscape';
import { LandscapeFrame, LandscapeColumns, LandscapeCol, LandscapeScrollCol } from '../components/ui/landscape';

// Design 2a ("Transmissão"). No team color yet — black and white, with the two
// conference strokes as the only color. The three GM save slots get a card
// each; "Continuar" (the slot played last) is the light CTA, "Nova carreira"
// the outline under it and goes into the first empty slot.

interface HomeProps {
  /** One entry per slot. */
  slots: SlotCard[];
  activeSlot: GmSlot;
  onOpen: (slot: GmSlot) => void;
  onNew: (slot: GmSlot) => void;
  onDelete: (slot: GmSlot) => void;
  themeMode: ThemeMode;
  onThemeMode: (mode: ThemeMode) => void;
  orientationMode: OrientationMode;
  onOrientationMode: (mode: OrientationMode) => void;
  /** Opens Minha Carreira, the other mode (its own save). */
  onCareer?: () => void;
}

const Home: React.FC<HomeProps> = ({ slots: cards, activeSlot, onOpen, onNew, onDelete, themeMode, onThemeMode, orientationMode, onOrientationMode, onCareer }) => {
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  // Deleting takes a second tap on the same card.
  const [confirming, setConfirming] = useState<GmSlot | null>(null);
  const slots = cards.map((c) => c.summary);
  // A file that won't open still takes its slot: shown as empty, it could be
  // written over without anyone knowing it was there.
  const trouble = cards.map((c) => c.trouble);
  const troubleCard = (n: GmSlot) => (
    <TroubleCard
      key={n}
      slot={n}
      trouble={trouble[n - 1]!}
      sure={confirming === n}
      onDelete={() => { if (confirming === n) { setConfirming(null); onDelete(n); } else setConfirming(n); }}
    />
  );
  const active = slots[activeSlot - 1];
  const firstEmpty = ([1, 2, 3] as GmSlot[]).find((n) => !slots[n - 1] && !trouble[n - 1]);
  const anySave = slots.some(Boolean) || trouble.some(Boolean);

  const slotCards = anySave ? (
    <View style={{ gap: 8 }}>
      <Text style={[TYPE.label, { color: COLORS.muted }]}>Carreiras salvas</Text>
      {([1, 2, 3] as GmSlot[]).map((n) => {
        const s = slots[n - 1];
        if (trouble[n - 1]) return troubleCard(n);
        // Empty slots stay out of the list: "+ Nova carreira" under it is
        // the one way to start (it takes the first free slot).
        if (!s) return null;
        const isActive = n === activeSlot;
        const sure = confirming === n;
        const line = s.rank
          ? `${s.wins}–${s.losses} · ${s.rank}º no ${s.conference === 'East' ? 'Leste' : 'Oeste'}`
          : `${s.wins}–${s.losses} · temporada ${s.seasonNumber}`;
        // The card and its delete button sit side by side: a button inside a
        // button is invalid HTML on the web build.
        return (
          <View
            key={n}
            style={{ backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: isActive ? COLORS.lineStrong : 'transparent', paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Abrir a carreira do ${s.nickname}, espaço ${n}`}
              onPress={() => { setConfirming(null); onOpen(n); }}
              className="active:opacity-80"
              style={{ flex: 1, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}
            >
              <View style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: COLORS.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.text, letterSpacing: 0.4 }}>{s.tricode}</Text>
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.4, color: COLORS.muted }}>
                  ESPAÇO {n} · {s.yearLabel} · DIA {s.gamesPlayed}{s.fired ? ' · DEMITIDO' : ''}
                </Text>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 21, lineHeight: 22, color: COLORS.text, textTransform: 'uppercase' }} numberOfLines={1}>{s.nickname}</Text>
                <BodyText size={12.5}>
                  {line} · {s.titles} {s.titles === 1 ? 'título' : 'títulos'} · dono {s.confidence}%
                </BodyText>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={sure ? `Confirmar: apagar o espaço ${n}` : `Apagar o espaço ${n}`}
              onPress={() => {
                if (sure) { setConfirming(null); onDelete(n); } else setConfirming(n);
              }}
              className="active:opacity-75"
              style={{ minHeight: 40, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center', borderWidth: 1, borderColor: sure ? COLORS.bad : COLORS.line, backgroundColor: sure ? COLORS.bad : 'transparent' }}
            >
              <Text style={[TYPE.label, { color: sure ? '#ffffff' : COLORS.muted }]}>{sure ? 'Apagar?' : 'Apagar'}</Text>
            </Pressable>
          </View>
        );
      })}
      {firstEmpty ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Nova carreira no espaço ${firstEmpty}`}
          onPress={() => onNew(firstEmpty)}
          className="active:opacity-80"
          style={{ minHeight: 52, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: COLORS.lineStrong, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}
        >
          <Text style={[TYPE.headline, { flex: 1, color: COLORS.text, textTransform: 'uppercase' }]}>+ Nova carreira</Text>
          <Text style={[TYPE.label, { color: COLORS.dim }]}>Espaço {firstEmpty}</Text>
        </Pressable>
      ) : (
        <BodyText size={13} color={COLORS.dim}>Os 3 espaços estão ocupados: apague um para começar outra carreira.</BodyText>
      )}
    </View>
  ) : null;

  const big = desktop ? { minHeight: 58 } : undefined;
  // One light button: Continuar when there is a save, Nova carreira when
  // there is none (with saves, starting another lives in the list).
  const actions = active ? (
    <CtaButton label="Continuar" sub={active.nickname} onPress={() => onOpen(activeSlot)} size={desktop ? 21 : 20} style={big} />
  ) : !anySave && firstEmpty ? (
    <CtaButton label="Nova carreira" onPress={() => onNew(firstEmpty)} size={desktop ? 21 : 20} style={big} />
  ) : null;

  // The other mode: a player, not a GM. Its own save, its own screens.
  const careerCard = onCareer ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Minha carreira"
      onPress={onCareer}
      className="active:opacity-80"
      style={{ backgroundColor: COLORS.surface, borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: desktop ? 440 : undefined }}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.muted }}>OUTRO MODO</Text>
        <Text style={{ fontFamily: FONT.cond800, fontSize: 24, lineHeight: 25, color: COLORS.text, textTransform: 'uppercase' }}>Minha carreira</Text>
        <BodyText size={13}>Crie um jogador, vá para o draft e conquiste o seu espaço na liga.</BodyText>
      </View>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 26, color: COLORS.textSoft }}>›</Text>
    </Pressable>
  ) : null;

  const leagueData = (
    <View style={desktop ? { maxWidth: 440 } : undefined}>
      <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.dim, paddingBottom: 6 }}>DADOS DA LIGA</Text>
      <Row label="Elencos e ratings" value="2026-27 reais" />
      <Row label="Teto salarial" value={`$${(SALARY_CAP / 1_000_000).toFixed(1)}M`} />
      <Row label="Franquias" value="30" last />
      <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.dim, paddingTop: 18, paddingBottom: 8 }}>APARÊNCIA</Text>
      <SegmentedSwitch value={themeMode} options={THEME_OPTIONS} onChange={onThemeMode} />
      {Platform.OS !== 'web' ? (
        <>
          <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.dim, paddingTop: 18, paddingBottom: 8 }}>TELA</Text>
          <SegmentedSwitch value={orientationMode} options={ORIENTATION_OPTIONS} onChange={onOrientationMode} />
          <BodyText size={12} color={COLORS.muted} style={{ marginTop: 6 }}>Automático segue a rotação do Android.</BodyText>
        </>
      ) : null}
    </View>
  );

  // PC: the brand on the left, the career on a 520px side panel.
  if (desktop) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: COLORS.bg }}>
        <View style={{ flex: 1, minWidth: 0, paddingTop: 96, paddingHorizontal: 96, paddingBottom: 72, justifyContent: 'space-between' }}>
          <View>
            <BrandLogo size={144} />
            <BodyText size={20} style={{ marginTop: 28 }}>Monte a franquia. Aguente o dono. Ganhe o anel.</BodyText>
          </View>
          <View style={{ gap: 24 }}>
            {careerCard}
            {leagueData}
          </View>
        </View>
        <View style={{ width: 520, backgroundColor: COLORS.navBg, borderLeftWidth: 1, borderLeftColor: COLORS.line, paddingTop: 96, paddingHorizontal: 48, paddingBottom: 72, justifyContent: 'space-between' }}>
          {slotCards ?? <View />}
          {actions ? <View style={{ gap: 8 }}>{actions}</View> : <View />}
        </View>
      </View>
    );
  }

  // Phone landscape: compact brand, tagline, settings, and pinned primary CTA
  // on the left; scrollable saves (or new-career highlight), Minha Carreira,
  // and league info on the right. App.tsx owns left/right/bottom safe insets.
  if (landscape) {
    const narrow = windowWidth < 760;
    const orientationOptions: readonly SegmentOption<OrientationMode>[] = narrow
      ? [
          { id: 'auto', label: 'Auto', accessibilityLabel: 'Tela automática' },
          { id: 'portrait', label: 'Retrato', accessibilityLabel: 'Tela em retrato' },
          { id: 'landscape', label: 'Paisag.', accessibilityLabel: 'Tela em paisagem' },
        ]
      : ORIENTATION_OPTIONS;

    const landscapeSlots = anySave ? (
      <View style={{ gap: 8 }}>
        <Text style={[TYPE.label, { color: COLORS.muted }]}>Carreiras salvas</Text>
        {([1, 2, 3] as GmSlot[]).map((n) => {
          const s = slots[n - 1];
          if (trouble[n - 1]) return troubleCard(n);
          if (!s) return null;
          const isActive = n === activeSlot;
          const sure = confirming === n;
          const line = s.rank
            ? `${s.wins}–${s.losses} · ${s.rank}º no ${s.conference === 'East' ? 'Leste' : 'Oeste'}`
            : `${s.wins}–${s.losses} · ${narrow ? 'temp.' : 'temporada'} ${s.seasonNumber}`;
          return (
            <View
              key={n}
              style={{
                backgroundColor: COLORS.surface,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: isActive ? COLORS.lineStrong : 'transparent',
                paddingRight: 10,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Abrir a carreira do ${s.nickname}, espaço ${n}`}
                onPress={() => { setConfirming(null); onOpen(n); }}
                className="active:opacity-80"
                style={{ flex: 1, minWidth: 0, minHeight: LAYOUT.touch, paddingVertical: 10, paddingLeft: 12, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              >
                <View style={{ width: 42, height: 42, borderRadius: 9, backgroundColor: COLORS.lineStrong, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 15, color: COLORS.text, letterSpacing: 0.4 }}>{s.tricode}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted }}>
                    ESPAÇO {n} · {s.yearLabel} · DIA {s.gamesPlayed}{s.fired ? ' · DEMITIDO' : ''}
                  </Text>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 19, lineHeight: 21, color: COLORS.text, textTransform: 'uppercase' }}>
                    {s.nickname}
                  </Text>
                  <BodyText size={12.5} numberOfLines={2}>
                    {line} · {s.titles} {s.titles === 1 ? 'título' : 'títulos'} · dono {s.confidence}%
                  </BodyText>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sure ? `Confirmar: apagar o espaço ${n}` : `Apagar o espaço ${n}`}
                onPress={() => {
                  if (sure) { setConfirming(null); onDelete(n); } else setConfirming(n);
                }}
                className="active:opacity-75"
                style={{
                  minHeight: LAYOUT.touch,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: sure ? COLORS.bad : COLORS.line,
                  backgroundColor: sure ? COLORS.bad : 'transparent',
                }}
              >
                <Text style={[TYPE.label, { color: sure ? '#ffffff' : COLORS.muted }]}>{sure ? 'Apagar?' : 'Apagar'}</Text>
              </Pressable>
            </View>
          );
        })}
        {firstEmpty ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Nova carreira no espaço ${firstEmpty}`}
            onPress={() => onNew(firstEmpty)}
            className="active:opacity-80"
            style={{
              minHeight: 48,
              borderRadius: 14,
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: COLORS.lineStrong,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
            }}
          >
            <Text numberOfLines={1} style={[TYPE.headline, { flex: 1, minWidth: 0, color: COLORS.text, textTransform: 'uppercase' }]}>+ Nova carreira</Text>
            <Text style={[TYPE.label, { color: COLORS.dim }]}>Espaço {firstEmpty}</Text>
          </Pressable>
        ) : (
          <BodyText size={12.5} color={COLORS.dim}>Os 3 espaços estão ocupados: apague um para começar outra carreira.</BodyText>
        )}
      </View>
    ) : firstEmpty ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Começar nova carreira"
        onPress={() => onNew(firstEmpty)}
        className="active:opacity-85"
        style={{ backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: COLORS.lineStrong, padding: 16, gap: 6, overflow: 'hidden' }}
      >
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: COLORS.ctaFill }} />
        <Text style={[TYPE.label, { color: COLORS.muted }]}>Comece sua franquia</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 24, lineHeight: 26, color: COLORS.text, textTransform: 'uppercase' }}>
              Nova carreira
            </Text>
            <BodyText size={13}>
              Escolha a era — da liga atual aos anos 80 — e assuma o comando de uma franquia.
            </BodyText>
          </View>
          <Text style={{ fontFamily: FONT.cond800, fontSize: 26, color: COLORS.textSoft }}>›</Text>
        </View>
      </Pressable>
    ) : null;

    const landscapeAction = active ? (
      <CtaButton
        label="Continuar"
        sub={active.nickname}
        onPress={() => onOpen(activeSlot)}
        size={narrow ? 16 : 18}
        style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
      />
    ) : !anySave && firstEmpty ? (
      <CtaButton
        label="Nova carreira"
        onPress={() => onNew(firstEmpty)}
        size={narrow ? 16 : 18}
        style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
      />
    ) : null;

    return (
      <LandscapeFrame>
        <LandscapeColumns
          gap={12}
          style={{ paddingTop: Math.max(12, insets.top), paddingBottom: 14 }}
        >
          <LandscapeCol width={narrow ? 252 : 296} gap={10}>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
            >
              <View style={{ gap: 6 }}>
                <BrandLogo size={46} />
                <BodyText size={13}>Monte a franquia. Aguente o dono. Ganhe o anel.</BodyText>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={[TYPE.label, { color: COLORS.dim }]}>Aparência</Text>
                <SegmentedSwitch value={themeMode} options={THEME_OPTIONS} onChange={onThemeMode} landscape />
              </View>

              {Platform.OS !== 'web' ? (
                <View style={{ gap: 6 }}>
                  <Text style={[TYPE.label, { color: COLORS.dim }]}>Tela</Text>
                  <SegmentedSwitch value={orientationMode} options={orientationOptions} onChange={onOrientationMode} landscape />
                  <BodyText size={12} color={COLORS.muted}>Automático segue a rotação do Android.</BodyText>
                </View>
              ) : null}
            </ScrollView>

            {landscapeAction ? <View style={{ flexShrink: 0 }}>{landscapeAction}</View> : null}
          </LandscapeCol>

          <LandscapeScrollCol flex={1} gap={10} contentStyle={{ paddingBottom: 12 }}>
            {landscapeSlots}

            {onCareer ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Minha carreira"
                onPress={onCareer}
                className="active:opacity-80"
                style={{ backgroundColor: COLORS.surface, borderRadius: 14, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: LAYOUT.touch }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={[TYPE.label, { color: COLORS.muted }]}>Outro modo</Text>
                  <Text numberOfLines={1} style={{ fontFamily: FONT.cond800, fontSize: 21, lineHeight: 23, color: COLORS.text, textTransform: 'uppercase' }}>
                    Minha carreira
                  </Text>
                  <BodyText size={12.5} numberOfLines={2}>Crie um jogador, vá para o draft e conquiste o seu espaço na liga.</BodyText>
                </View>
                <Text style={{ fontFamily: FONT.cond800, fontSize: 24, color: COLORS.textSoft }}>›</Text>
              </Pressable>
            ) : null}

            <Panel padding={14} radius={14}>
              <Text style={[TYPE.label, { color: COLORS.dim, paddingBottom: 4 }]}>Dados da liga</Text>
              <Row label="Elencos e ratings" value="2026-27 reais" />
              <Row label="Teto salarial" value={`$${(SALARY_CAP / 1_000_000).toFixed(1)}M`} />
              <Row label="Franquias" value="30" last />
            </Panel>
          </LandscapeScrollCol>
        </LandscapeColumns>
      </LandscapeFrame>
    );
  }

  return (
    <View className="flex-1" style={{ backgroundColor: COLORS.bg }}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingTop: insets.top + SPACE.lg, paddingHorizontal: LAYOUT.gutter, paddingBottom: SPACE.sm, gap: SPACE.lg }}
        showsVerticalScrollIndicator={false}
      >
        {/* 64, not 96: the saves are what this screen is for. */}
        <View className="flex-row items-center" style={{ gap: SPACE.md }}>
          <BrandLogo size={64} />
          <BodyText size={14} style={{ flex: 1 }}>Monte a franquia. Aguente o dono. Ganhe o anel.</BodyText>
        </View>

        {slotCards}
        {careerCard}
        {leagueData}
      </ScrollView>

      {actions ? <Dock>{actions}</Dock> : null}
    </View>
  );
};

const TROUBLE_TEXT: Record<SaveTrouble, string> = {
  damaged: 'O arquivo está danificado e não abre. Ele fica guardado até você apagar.',
  newer: 'Foi salvo numa versão mais nova do jogo. Atualize o jogo para abrir.',
};

/** A slot whose file is there but can't be opened. */
const TroubleCard: React.FC<{ slot: GmSlot; trouble: SaveTrouble; sure: boolean; onDelete: () => void }> = ({ slot, trouble, sure, onDelete }) => (
  <View style={{ backgroundColor: COLORS.surface, borderRadius: 16, borderWidth: 1, borderColor: COLORS.warn, padding: 14, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1, color: COLORS.muted }}>ESPAÇO {slot}</Text>
      <Text style={{ fontFamily: FONT.cond800, fontSize: 19, lineHeight: 21, color: COLORS.text, textTransform: 'uppercase' }}>Save não abriu</Text>
      <BodyText size={12.5}>{TROUBLE_TEXT[trouble]}</BodyText>
    </View>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sure ? `Confirmar: apagar o espaço ${slot}` : `Apagar o espaço ${slot}`}
      onPress={onDelete}
      className="active:opacity-75"
      style={{ minHeight: LAYOUT.touch, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center', borderWidth: 1, borderColor: sure ? COLORS.bad : COLORS.line, backgroundColor: sure ? COLORS.bad : 'transparent' }}
    >
      <Text style={[TYPE.label, { color: sure ? '#ffffff' : COLORS.muted }]}>{sure ? 'Apagar?' : 'Apagar'}</Text>
    </Pressable>
  </View>
);

interface SegmentOption<T extends string> {
  id: T;
  label: string;
  accessibilityLabel: string;
}

const THEME_OPTIONS: readonly SegmentOption<ThemeMode>[] = [
  { id: 'dark', label: 'Escuro', accessibilityLabel: 'Modo escuro' },
  { id: 'light', label: 'Claro', accessibilityLabel: 'Modo claro' },
];

const ORIENTATION_OPTIONS: readonly SegmentOption<OrientationMode>[] = [
  { id: 'auto', label: 'Automático', accessibilityLabel: 'Tela automática' },
  { id: 'portrait', label: 'Retrato', accessibilityLabel: 'Tela em retrato' },
  { id: 'landscape', label: 'Paisagem', accessibilityLabel: 'Tela em paisagem' },
];

/** Shared segmented control used by APARÊNCIA and TELA. */
function SegmentedSwitch<T extends string>({
  value,
  options,
  onChange,
  landscape = false,
}: {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  landscape?: boolean;
}) {
  return (
    <View className="flex-row" style={{ backgroundColor: COLORS.surface2, borderRadius: 12, padding: 4, gap: 4 }}>
      {options.map(({ id, label, accessibilityLabel }) => {
        const active = value === id;
        return (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            aria-selected={active}
            onPress={() => onChange(id)}
            className="active:opacity-75"
            style={{ flex: 1, minWidth: 0, height: landscape ? LAYOUT.touch : 40, paddingHorizontal: landscape ? 4 : 0, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? COLORS.ctaFill : 'transparent' }}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit={landscape} minimumFontScale={0.8} style={{ fontFamily: FONT.cond800, fontSize: landscape ? 13 : 14, letterSpacing: landscape ? 0.6 : 1, textTransform: 'uppercase', color: active ? COLORS.ctaInk : COLORS.muted }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const Row: React.FC<{ label: string; value: string; last?: boolean }> = ({ label, value, last }) => (
  <View className="flex-row justify-between" style={{ paddingVertical: 9, borderBottomWidth: last ? 0 : 1, borderBottomColor: COLORS.lineSoft }}>
    <Text style={{ fontFamily: FONT.body500, fontSize: 14, color: COLORS.muted }}>{label}</Text>
    <Text style={{ fontFamily: FONT.body600, fontSize: 14, color: COLORS.text }}>{value}</Text>
  </View>
);

export default Home;
