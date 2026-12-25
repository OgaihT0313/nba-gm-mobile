// PLANO-FOTOS-ERAS fase 2: the photo follows the save. data/photos.json lists
// every official team-season headshot there is (2015-16 on); for the season on
// screen, this always picks the most recent season that isn't from the future.
// The player's team in the save only breaks ties within that same season, so a
// trade can never jump back to an older photo. Before 2015-16 there are none,
// and the player's photoUrl (phases 1 and 3) stays.
import photos from '../data/photos.json';
import type { Player } from '../types';
import { teamsData } from '../constants';

const INDEX = photos as unknown as Record<string, [number, number][]>;
export const FIRST_PHOTO_SEASON = 2015;

// The season on screen, by its first year (2019 = 2019-20). Set by App and
// CareerApp, like src/eraIdentity's year.
let photoSeason: number | null = null;
export const setPhotoSeason = (startYear: number | null) => { photoSeason = startYear; };

const NBA_TEAM: Record<string, number> = {};
teamsData.forEach((t) => {
  const m = /\/logos\/nba\/(\d+)\//.exec(t.logoUrl || '');
  if (m) NBA_TEAM[t.id] = Number(m[1]);
});

const urlOf = (year: number, team: number, nbaId: number) =>
  `https://cdn.nba.com/headshots/nba/${team}/${year}/1040x760/${nbaId}.png`;

/** The headshot for this season (latest <= startYear; team only breaks ties within that year); null when none exists. */
export const seasonPhoto = (
  p: Pick<Player, 'nbaId'> | undefined,
  teamId?: string,
  startYear: number | null = photoSeason,
): { url: string; year: number } | null => {
  if (!p?.nbaId || startYear === null || startYear < FIRST_PHOTO_SEASON) return null;
  const entries = INDEX[String(p.nbaId)];
  if (!entries?.length) return null;
  const upTo = entries.filter(([y]) => y <= startYear);
  if (!upTo.length) return null;
  const latestYear = upTo.reduce((max, [y]) => (y > max ? y : max), -Infinity);
  const latest = upTo.filter(([y]) => y === latestYear);
  const team = teamId ? NBA_TEAM[teamId] : undefined;
  const match = team ? latest.find(([, t]) => t === team) : undefined;
  const [year, t] = match ?? latest[latest.length - 1];
  return { url: urlOf(year, t, p.nbaId), year };
};
