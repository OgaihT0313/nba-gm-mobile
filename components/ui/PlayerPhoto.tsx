import React from 'react';
import { View, Text, StyleSheet, type StyleProp, type ImageStyle, type ViewStyle } from 'react-native';
import { Image, type ImageContentFit, type ImageContentPosition } from 'expo-image';
import type { Player } from '../../types';
import { getPlayerImageUrl, PLAYER_PLACEHOLDER_SVG } from '../../constants';
import { seasonPhoto } from '../../src/seasonPhoto';
import { useLeague } from '../LeagueContext';
import { FONT } from '../../src/theme/tokens';

// Every player headshot in the app goes through here.
//
// When data/photos.json has an official headshot for the season on screen
// (2015-16 on), that one wins; otherwise it falls back to the player's
// photoUrl / ESPN headshot, or an initials avatar when `photoMissing` is set.

interface Props {
  player?: Player;
  style?: StyleProp<ImageStyle>;
  contentFit?: ImageContentFit;
  contentPosition?: ImageContentPosition;
  /** Fade-in on load, ms (expo-image). */
  transition?: number;
}

// For a player with no photo anywhere (photoMissing): his initials and number
// over a color of his own -- a face card rather than the NBA's grey silhouette,
// which a whole 1980 roster used to share.
const AVATAR_TONES = ['#3b4a6b', '#5a3d5c', '#2f5d50', '#6b4a2f', '#41526b', '#5d3a3a', '#3d5a6b', '#4f4a2a'];
const toneOf = (id: string) => AVATAR_TONES[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length];
const initialsOf = (name: string) => {
  const parts = name.split(' ').filter((w) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w));
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

const Avatar: React.FC<{ player: Player; style?: StyleProp<ImageStyle> }> = ({ player, style }) => {
  const flat = (StyleSheet.flatten(style) ?? {}) as ImageStyle;
  const side = Math.min(typeof flat.width === 'number' ? flat.width : 120, typeof flat.height === 'number' ? flat.height : 120);
  const big = Math.max(11, Math.round(side * 0.36));
  return (
    <View style={[flat as ViewStyle, { overflow: 'hidden', backgroundColor: toneOf(player.id), alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ fontFamily: FONT.cond800, fontSize: big, color: 'rgba(255,255,255,0.92)', letterSpacing: 1 }}>{initialsOf(player.name)}</Text>
      {side >= 56 ? <Text style={{ position: 'absolute', bottom: Math.round(side * 0.08), fontFamily: FONT.cond700, fontSize: Math.round(side * 0.12), color: 'rgba(255,255,255,0.55)' }}>#{player.number}</Text> : null}
    </View>
  );
};

export const PlayerPhoto: React.FC<Props> = ({ player, style, contentFit = 'cover', contentPosition, transition }) => {
  // The photo follows the save (PLANO-FOTOS-ERAS fase 2): the season on
  // screen, with his team in the save breaking ties within that same season.
  const league = useLeague();
  const found = seasonPhoto(player, player ? league?.teamOf(player.id) : undefined);
  if (player?.photoMissing && !found) return <Avatar player={player} style={style} />;
  return (
    <Image
      source={{ uri: found?.url ?? getPlayerImageUrl(player) }}
      placeholder={{ uri: PLAYER_PLACEHOLDER_SVG }}
      style={style}
      contentFit={contentFit}
      contentPosition={contentPosition}
      transition={transition}
    />
  );
};

export default PlayerPhoto;
