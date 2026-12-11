// The season on screen, told to the modules that read it as a global: team
// names and colors (src/eraIdentity), the day-numbered milestones of a short
// season (services/scheduleService), and the player photos (src/seasonPhoto).
//
// They are globals on purpose: a crest or a deadline label deep in any screen
// asks for "this season" without every component threading the save through
// props. What made it fragile was that App and CareerApp each set the three by
// hand, in different orders and with different rules, and a fourth one would
// have been easy to forget. This is the one place that sets them.
//
// Called during render, before the children render, on purpose: a useEffect
// would run after them, so the first frame of a new save would draw the
// previous save's names. All three setters are plain assignments, cheap and
// idempotent, so calling it on every render is safe.
import type { SeasonState } from '../types';
import { setEraYear } from './eraIdentity';
import { setPhotoSeason } from './seasonPhoto';
import { eraEndYearOf, seasonStartYearOf } from './eraYear';
import { seasonGamesOf, setSeasonGames } from '../services/scheduleService';

/**
 * `season` is the save on screen (null = none open). While a new save is being
 * picked, `pickingEraYear` is the end year of the era being looked at (null =
 * the live league): names follow it, and no save's photos show.
 */
export const showSeason = (season: SeasonState | null | undefined, picking?: { eraYear: number | null }): void => {
  setEraYear(picking ? picking.eraYear : eraEndYearOf(season));
  setSeasonGames(seasonGamesOf(season?.schedule ?? []));
  setPhotoSeason(season && !picking ? seasonStartYearOf(season) : null);
};
