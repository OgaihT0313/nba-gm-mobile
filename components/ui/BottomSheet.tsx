import React from 'react';
import { View, Pressable, ScrollView, Modal, Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT, LAYOUT } from '../../src/theme/tokens';
import { useDesktop } from '../desktop/useDesktop';
import { useLandscape } from './useLandscape';

// The one bottom sheet. Every list-in-a-sheet goes through here because the
// pattern everyone reaches for first is broken on Android: a sheet that is a
// Pressable nested inside the backdrop Pressable (stopPropagation to keep taps
// inside from closing it) takes every touch, so the ScrollView inside never
// gets the drag and the list cannot be scrolled. The backdrop here is a
// SIBLING of the sheet instead.

const BottomSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  title?: string;
  /** Fraction of the screen the sheet may take. */
  maxHeight?: `${number}%`;
  /** Optional footer pinned below the scrolling body (e.g. multi-select "Pronto"). */
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ visible, onClose, title, maxHeight = '78%', footer, children }) => {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // PC: no bottom sheets — the same list in a centered panel over the veil.
  const desktop = useDesktop();
  const landscape = useLandscape();
  if (desktop) {
    return (
      <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: 'rgba(5,5,6,0.72)' }}>
          <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
          <View style={{ width: 520, maxWidth: '100%', maxHeight: '86%', backgroundColor: COLORS.navBg, borderRadius: 20, borderWidth: 1, borderColor: COLORS.line, padding: 18 }}>
            <View className="flex-row items-center justify-between" style={{ marginBottom: 12 }}>
              <Text style={{ fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.6, color: COLORS.muted, textTransform: 'uppercase' }}>
                {title ?? ''}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={onClose} hitSlop={8}>
                <Text style={{ fontSize: 20, lineHeight: 20, color: COLORS.muted }}>×</Text>
              </Pressable>
            </View>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 4 }} showsVerticalScrollIndicator>
              {children}
            </ScrollView>
            {footer ? <View style={{ paddingTop: 10 }}>{footer}</View> : null}
          </View>
        </View>
      </Modal>
    );
  }
  if (landscape) {
    // Landscape: full-height side drawer on the right (~380dp usable width).
    // Modals render outside App's SafeAreaView, so top/right/bottom insets are
    // applied here directly. Backdrop stays a SIBLING so Android dragging works.
    const panelWidth = Math.min(380 + insets.right, Math.round(width * 0.78));
    return (
      <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', backgroundColor: 'rgba(5,5,6,0.72)' }}>
          <Pressable
            accessible={false}
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
            onPress={onClose}
          />
          <View
            style={{
              width: panelWidth,
              height: '100%',
              backgroundColor: COLORS.navBg,
              borderLeftWidth: 1,
              borderLeftColor: COLORS.line,
              paddingTop: Math.max(8, insets.top),
              paddingBottom: Math.max(12, insets.bottom),
              paddingLeft: 14,
              paddingRight: 14 + insets.right,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: LAYOUT.touch, marginBottom: 6 }}>
              <Text
                numberOfLines={1}
                style={{ flex: 1, fontFamily: FONT.cond700, fontSize: 12, letterSpacing: 1.5, color: COLORS.muted, textTransform: 'uppercase' }}
              >
                {title ?? ''}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fechar"
                onPress={onClose}
                className="active:opacity-70"
                style={{ width: LAYOUT.touch, height: LAYOUT.touch, marginRight: -10, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ fontFamily: FONT.cond700, fontSize: 22, lineHeight: 24, color: COLORS.muted }}>×</Text>
              </Pressable>
            </View>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
            {footer ? <View style={{ paddingTop: 10 }}>{footer}</View> : null}
          </View>
        </View>
      </Modal>
    );
  }
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(5,5,6,0.72)' }}>
        <Pressable accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} onPress={onClose} />
        <View
          style={{
            maxHeight, backgroundColor: COLORS.navBg, borderTopLeftRadius: 24, borderTopRightRadius: 24,
            paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 + insets.bottom,
          }}
        >
          <View className="self-center" style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: COLORS.lineStrong, marginBottom: 12 }} />
          {title ? (
            <Text style={{ fontFamily: FONT.cond700, fontSize: 11, letterSpacing: 1.5, color: COLORS.muted, textTransform: 'uppercase', marginBottom: 10 }}>
              {title}
            </Text>
          ) : null}
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 4 }} showsVerticalScrollIndicator>
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingTop: 10 }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
};

export default BottomSheet;
