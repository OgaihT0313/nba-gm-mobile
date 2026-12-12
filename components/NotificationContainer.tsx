import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Notification as NotificationType } from '../types';
import { COLORS, FONT, LAYOUT, SPACE, TYPE } from '../src/theme/tokens';
import FadeInView from './FadeInView';
import { useDesktop } from './desktop/useDesktop';
import SaveProblemBar from './SaveProblemBar';

// Toast overlay for the sim's events (injuries, trades, deadline, owner
// warnings), above the screen content but below any Modal (RN Modals render in
// their own layer).
//
// Layout pass (2026-12): the stack sits at the BOTTOM, just above a screen's
// dock, and shows one toast at a time. Three stacked at the top covered the
// title and the record -- the two things a player looks at after a sim. The
// undo bar and the screen tip come in as `children`, under the toast, so the
// three never land on top of each other.
//
// "Transmissão" style: the same lower-third as the 3D HUD's play toast — a dark
// card, a colored inset stroke, a condensed caps kicker over the sentence.
// A function, not a constant: COLORS changes with the light/dark mode.
const toneColors = (): Record<string, string> => ( {
  trade: COLORS.east,
  error: COLORS.bad,
  info: COLORS.muted,
});

/** Messages arrive as "🏆 COPA NBA! O Miami venceu…": drop the emoji and lift
 *  the shouted lead-in into the kicker. Anything else is all body. */
function split(message: string): { kicker?: string; body: string } {
  const clean = message.replace(/^[^A-Za-z0-9À-ÿ]+/, '').trim();
  const m = clean.match(/^([A-Z0-9À-ÖØ-Þ '’.\-]{3,40}[!:])\s+([\s\S]+)$/);
  return m ? { kicker: m[1].replace(/[!:]$/, ''), body: m[2] } : { body: clean };
}

/** Room left under the stack for a screen's dock (54 CTA + 12/12 padding + hairline). */
const DOCK_CLEARANCE = 80;

const NotificationContainer: React.FC<{ notifications: NotificationType[]; onRemove: (id: number) => void; children?: React.ReactNode }> = ({ notifications, onRemove, children }) => {
  // PC: a 380px column in the bottom-right corner instead of a full-width band.
  const desktop = useDesktop();
  // Always mounted (it lets touches through): the save warning lives in this
  // stack and comes and goes on its own (services/saveHealth).
  const latest = notifications[notifications.length - 1];
  const waiting = notifications.length - 1;
  return (
    <View
      style={{
        pointerEvents: 'box-none', position: 'absolute', bottom: DOCK_CLEARANCE + SPACE.xs, zIndex: 50, gap: SPACE.xs,
        ...(desktop ? { right: SPACE.lg, width: 380 } : { left: LAYOUT.gutter - 4, right: LAYOUT.gutter - 4 }),
      }}
    >
      <SaveProblemBar />
      {latest ? (() => {
        const color = toneColors()[latest.type] || toneColors().info;
        const { kicker, body } = split(latest.message);
        return (
          <FadeInView key={latest.id}>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Toque para dispensar"
              onPress={() => onRemove(latest.id)}
              className="active:opacity-80"
              style={{
                backgroundColor: COLORS.panel, borderRadius: 12, borderWidth: 1, borderColor: COLORS.lineStrong,
                paddingVertical: 10, paddingLeft: 15, paddingRight: 12, overflow: 'hidden', gap: 2,
                shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6,
              }}
            >
              <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: color }} />
              {kicker || waiting > 0 ? (
                <View className="flex-row items-center justify-between" style={{ gap: SPACE.xs }}>
                  <Text numberOfLines={1} style={[TYPE.label, { flexShrink: 1, color: kicker ? color : COLORS.muted }]}>{kicker ?? 'Aviso'}</Text>
                  {waiting > 0 ? <Text style={[TYPE.label, { color: COLORS.dim }]}>+{waiting}</Text> : null}
                </View>
              ) : null}
              <Text numberOfLines={3} style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 19, color: COLORS.text }}>{body}</Text>
            </Pressable>
          </FadeInView>
        );
      })() : null}
      {children}
    </View>
  );
};

export default NotificationContainer;
