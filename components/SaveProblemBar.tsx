// The warning that the game is not being saved (services/saveHealth). It stays
// up while saves keep failing -- a toast would vanish in five seconds and the
// player would go on trusting a save that stopped hours ago. Closing it hides
// this problem; a different one (another save, another cause) shows again.
// Rendered first in NotificationContainer's stack, so it never covers a toast.
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { COLORS, FONT } from '../src/theme/tokens';
import { onSaveProblem, saveProblem, describeSaveProblem, type SaveProblem } from '../services/saveHealth';

const keyOf = (p: SaveProblem) => `${p.slot}:${p.kind}`;

const SaveProblemBar: React.FC = () => {
  const [problem, setProblem] = useState<SaveProblem | null>(saveProblem);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => onSaveProblem(setProblem), []);
  if (!problem || dismissed === keyOf(problem)) return null;
  const { title, detail } = describeSaveProblem(problem);
  return (
    <View
      accessibilityRole="alert"
      className="flex-row items-start"
      style={{
        backgroundColor: 'rgba(20,20,23,0.96)', borderRadius: 12, borderWidth: 1, borderColor: COLORS.bad,
        paddingVertical: 9, paddingLeft: 15, paddingRight: 4, overflow: 'hidden', gap: 8,
      }}
    >
      <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: COLORS.bad }} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontFamily: FONT.cond700, fontSize: 10.5, letterSpacing: 1.3, color: COLORS.bad, textTransform: 'uppercase' }}>{title}</Text>
        <Text style={{ fontFamily: FONT.body500, fontSize: 13, lineHeight: 18, color: COLORS.text }}>{detail}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Fechar aviso" onPress={() => setDismissed(keyOf(problem))}
        className="active:opacity-70" style={{ paddingHorizontal: 8, paddingVertical: 2 }}>
        <Text style={{ fontFamily: FONT.cond800, fontSize: 16, color: COLORS.muted }}>×</Text>
      </Pressable>
    </View>
  );
};

export default SaveProblemBar;
