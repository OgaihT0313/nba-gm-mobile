// Q10: one short tip the first time each main screen opens, dismissed for good
// with "Entendi" (prefsService.seenTips). There was no tutorial at all, and an
// era save drops the user in a league whose rules he may not know.
import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { COLORS, FONT, LAYOUT, SPACE, TYPE } from '../src/theme/tokens';
import { hasSeenTip, markTipSeen } from '../services/prefsService';
import { useLandscape } from './ui/useLandscape';

export interface Tip { id: string; title: string; body: string }

/** The tip for this screen, if it has one. `eraSave`: the season replays real history. */
export const tipFor = (view: string, eraSave: boolean): Tip | null => {
  switch (view) {
    case 'simulation':
      return eraSave
        ? {
            id: 'era-save',
            title: 'Save de era',
            body: 'A liga segue a história real entre as temporadas: as transferências, o draft, as expansões, as aposentadorias e as voltas daquele verão. O que você faz no seu time vale; o resto da liga tenta seguir o roteiro. Os playoffs têm o formato da época.',
          }
        : {
            id: 'simulation',
            title: 'A temporada',
            body: 'Avance com +1 dia, +7 dias ou Simular temporada. A simulação para sozinha quando algo pede sua decisão, e o painel "Precisa da sua atenção" leva direto à tela certa.',
          };
    case 'my-team':
      return {
        id: 'my-team',
        title: 'Meu time',
        body: 'Elenco, rotação, staff e análise. Toque num titular na quadra para trocá-lo; "Melhor cinco" devolve a escalação ao automático. Na aba Staff ficam o técnico, os quatro profissionais e o orçamento deles.',
      };
    case 'market':
    case 'trade':
      return {
        id: 'trade',
        title: 'Mercado e trocas',
        body: 'Trocas, scout, agência livre e draft num só lugar. Monte uma oferta e veja na hora se o outro GM aceita, ou abra qualquer jogador da liga para propor troca direto da ficha.',
      };
    case 'league':
      return {
        id: 'league',
        title: 'A liga',
        body: 'Classificação, playoffs, líderes e All-Star. Toque em qualquer franquia na tabela ou na chave para ver elenco e abrir negociação, ou em qualquer jogador para ver a ficha completa.',
      };
    case 'draft':
      return {
        id: 'draft',
        title: 'Draft',
        body: 'A faixa de cada recruta é a leitura da liga. Os relatórios do seu olheiro estreitam a faixa e revelam o potencial; os recrutas mais nebulosos escondem os achados e as furadas.',
      };
    case 'free-agency':
      return {
        id: 'free-agency',
        title: 'Agência livre',
        body: 'Abaixo do teto você contrata à vontade. Acima dele, só com a exceção de nível médio, contratos mínimos ou a preferência pelos seus próprios jogadores (os que eram do seu time).',
      };
    case 'playoffs':
      return {
        id: 'playoffs',
        title: 'Playoffs',
        body: 'Simule rodada a rodada. Se uma série do seu time chegar ao jogo decisivo, ele é jogado na quadra 3D, com a tática de cada quarto nas suas mãos.',
      };
    case 'history':
    case 'legacy':
      return {
        id: 'legacy',
        title: 'História e legado',
        body: 'Prêmios da temporada, conquistas, histórico da franquia, recordes e Hall da Fama — tudo o que a sua carreira acumula.',
      };
    default:
      return null;
  }
};

// Layout pass (2026-12): the tip opens folded, one line above the dock, and
// unfolds on a tap. Open, it covered the dock's button and half the screen the
// first time the player saw each one. It lives in NotificationContainer's
// bottom stack, under any toast.
const ScreenTip: React.FC<{ tip: Tip | null }> = ({ tip }) => {
  // Read once per tip: the prefs file is small and read synchronously.
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState(false);
  const landscape = useLandscape();
  if (!tip || dismissed[tip.id] || hasSeenTip(tip.id)) return null;
  const close = () => {
    markTipSeen(tip.id);
    setDismissed((d) => ({ ...d, [tip.id]: true }));
  };
  return (
    <View
      style={{
        backgroundColor: COLORS.panel, borderRadius: 14, borderWidth: 1, borderColor: COLORS.lineStrong, overflow: 'hidden',
        shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6,
      }}
    >
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Dica: ${tip.title}`}
          aria-expanded={open}
          onPress={() => setOpen((o) => !o)}
          className="flex-1 flex-row items-center active:opacity-70"
          style={{ minWidth: 0, minHeight: LAYOUT.touch, paddingLeft: landscape ? SPACE.sm : SPACE.md, gap: SPACE.xs }}
        >
          <Text style={[TYPE.label, { flexShrink: 0, color: COLORS.warn }]}>Dica</Text>
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: FONT.cond700, fontSize: 16, color: COLORS.text }}>{tip.title}</Text>
          <Text style={[TYPE.label, { flexShrink: 0, color: COLORS.muted }]}>{open ? 'Fechar' : 'Ler'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dispensar a dica"
          onPress={close}
          className="active:opacity-70"
          style={{ width: LAYOUT.touch, height: LAYOUT.touch, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ fontFamily: FONT.cond800, fontSize: 20, color: COLORS.muted }}>×</Text>
        </Pressable>
      </View>
      {open ? (
        <View style={{ paddingHorizontal: SPACE.md, paddingBottom: SPACE.md, gap: SPACE.sm }}>
          {landscape ? (
            <ScrollView style={{ maxHeight: 110 }} showsVerticalScrollIndicator={false}>
              <Text style={{ fontFamily: FONT.body500, fontSize: 13.5, lineHeight: 19, color: COLORS.textSoft }}>{tip.body}</Text>
            </ScrollView>
          ) : (
            <Text style={{ fontFamily: FONT.body500, fontSize: 14, lineHeight: 20, color: COLORS.textSoft }}>{tip.body}</Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={close}
            className="active:opacity-70"
            style={{ alignSelf: 'flex-end', minHeight: landscape ? LAYOUT.touch : 40, justifyContent: 'center', paddingHorizontal: SPACE.md, borderRadius: 10, backgroundColor: COLORS.ctaFill }}
          >
            <Text style={{ fontFamily: FONT.cond800, fontSize: 14, color: COLORS.ctaInk, textTransform: 'uppercase' }}>Entendi</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
};

export default ScreenTip;
