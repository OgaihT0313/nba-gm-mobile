import React from 'react';
import { View, Text, Modal, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT } from '../src/theme/tokens';
import { CtaButton, GhostButton, BodyText } from './ui/kit';
import { useDesktop } from './desktop/useDesktop';
import { useLandscape } from './ui/useLandscape';

// Design 5e ("Transmissão"). A red stroke, "VOCÊ FOI DEMITIDO" at 88px, the
// owner's reason, the record of the tenure — and the way back in.

interface FiredOverlayProps {
  visible: boolean;
  note?: string;
  seasons: number;
  titles: number;
  onRestart: () => void;
  /** Back to Home, where the other save slots are. */
  onHome?: () => void;
}

const FiredOverlay: React.FC<FiredOverlayProps> = ({ visible, note, seasons, titles, onRestart, onHome }) => {
  const insets = useSafeAreaInsets();
  const desktop = useDesktop();
  const landscape = useLandscape();
  const { width: windowWidth } = useWindowDimensions();
  const record = (
    <View style={{ borderTopWidth: 1, borderTopColor: COLORS.line }}>
      {[
        ['Temporadas no cargo', String(seasons)],
        ['Títulos', String(titles)],
      ].map(([k, v], i) => (
        <View key={k} className="flex-row justify-between" style={{ paddingVertical: desktop ? 16 : 12, borderBottomWidth: i === 0 ? 1 : 0, borderBottomColor: COLORS.line }}>
          <Text style={{ fontFamily: FONT.body500, fontSize: desktop ? 16 : 15, color: COLORS.muted }}>{k}</Text>
          <Text style={{ fontFamily: FONT.cond700, fontSize: desktop ? 22 : 16, color: COLORS.text }}>{v}</Text>
        </View>
      ))}
    </View>
  );

  // PC: the verdict huge on the left, the tenure and the way back on a 480px panel.
  if (desktop) {
    return (
      <Modal visible={visible} animationType="fade" transparent>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: COLORS.bg }}>
          <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', paddingHorizontal: 96, gap: 28 }}>
            <View style={{ height: 8, width: 80, backgroundColor: COLORS.bad }} />
            <Text style={{ fontFamily: FONT.cond800, fontSize: 168, lineHeight: 140, color: COLORS.text, textTransform: 'uppercase' }}>
              Você foi{'\n'}demitido
            </Text>
            {note ? <BodyText size={20} style={{ maxWidth: 760 }}>{note}</BodyText> : null}
          </View>
          <View style={{ width: 480, backgroundColor: COLORS.navBg, borderLeftWidth: 1, borderLeftColor: COLORS.line, paddingHorizontal: 48, paddingVertical: 96, justifyContent: 'space-between' }}>
            {record}
            <View style={{ gap: 8 }}>
              <CtaButton label="Procurar outro time" onPress={onRestart} size={21} style={{ minHeight: 58 }} />
              {onHome ? <GhostButton label="Voltar ao início" onPress={onHome} style={{ minHeight: 48 }} /> : null}
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  // Phone landscape: verdict on the left, tenure record and actions on the
  // right, sized to fit 640x340..930x430 without scrolling while respecting
  // all four safe-area insets.
  if (landscape) {
    const narrow = windowWidth < 760;
    return (
      <Modal visible={visible} animationType="fade" transparent statusBarTranslucent>
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            backgroundColor: COLORS.bg,
            paddingTop: Math.max(14, insets.top + 8),
            paddingBottom: Math.max(14, insets.bottom + 8),
            paddingLeft: Math.max(18, insets.left + 12),
            paddingRight: Math.max(18, insets.right + 12),
            gap: narrow ? 16 : 24,
          }}
        >
          <View style={{ flex: 1.15, minWidth: 0, justifyContent: 'center', gap: narrow ? 10 : 14 }}>
            <View style={{ height: 6, width: 56, backgroundColor: COLORS.bad }} />
            <Text
              numberOfLines={2}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={{
                fontFamily: FONT.cond800,
                fontSize: narrow ? 52 : 66,
                lineHeight: narrow ? 46 : 58,
                color: COLORS.text,
                textTransform: 'uppercase',
              }}
            >
              Você foi{'\n'}demitido
            </Text>
            {note ? <BodyText size={narrow ? 13.5 : 15} numberOfLines={4}>{note}</BodyText> : null}
          </View>

          <View
            style={{
              width: narrow ? 244 : 296,
              flexShrink: 0,
              backgroundColor: COLORS.navBg,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: COLORS.line,
              padding: narrow ? 14 : 18,
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <View style={{ borderTopWidth: 1, borderTopColor: COLORS.line }}>
              {[
                ['Temporadas no cargo', String(seasons)],
                ['Títulos', String(titles)],
              ].map(([k, v], i) => (
                <View
                  key={k}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingVertical: 11,
                    borderBottomWidth: i === 0 ? 1 : 0,
                    borderBottomColor: COLORS.line,
                    gap: 8,
                  }}
                >
                  <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: FONT.body500, fontSize: 14, color: COLORS.muted }}>{k}</Text>
                  <Text style={{ fontFamily: FONT.cond700, fontSize: 20, color: COLORS.text, fontVariant: ['tabular-nums'] }}>{v}</Text>
                </View>
              ))}
            </View>

            <View style={{ gap: 8 }}>
              <CtaButton
                label="Procurar outro time"
                onPress={onRestart}
                size={narrow ? 15 : 17}
                style={{ minHeight: LAYOUT.touch, height: 48, borderRadius: 12 }}
              />
              {onHome ? (
                <GhostButton
                  label="Voltar ao início"
                  onPress={onHome}
                  size={14}
                  style={{ minHeight: LAYOUT.touch, height: 44 }}
                />
              ) : null}
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} animationType="fade" transparent statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: COLORS.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 22, gap: 22 }}>
          <View style={{ height: 6, width: 60, backgroundColor: COLORS.bad }} />
          <Text style={{ fontFamily: FONT.cond800, fontSize: 88, lineHeight: 74, color: COLORS.text, textTransform: 'uppercase' }} adjustsFontSizeToFit numberOfLines={2}>
            Você foi{'\n'}demitido
          </Text>
          {note ? <BodyText size={16}>{note}</BodyText> : null}
          {record}
        </View>
        <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 22, gap: 8 }}>
          <CtaButton label="Procurar outro time" onPress={onRestart} size={20} />
          {onHome ? <GhostButton label="Voltar ao início" onPress={onHome} /> : null}
        </View>
      </View>
    </Modal>
  );
};

export default FiredOverlay;
