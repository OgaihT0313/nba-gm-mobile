// Photo selection never jumps back in time when a player changes teams
// (src/seasonPhoto.ts): the most recent season <= the season on screen always
// wins, and the current team only breaks ties within that same season.
//
// Run like diagnose_season, then:
//   node .check/scripts/check_photos.js
import './harness';
import photos from '../data/photos.json';
import { teamsData } from '../constants';
import { seasonPhoto } from '../src/seasonPhoto';

const INDEX = photos as unknown as Record<string, [number, number][]>;

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); }
};

const luka = { nbaId: 1629029 };
const lukaLal2026 = seasonPhoto(luka, 'lal', 2026);
const lukaDal2026 = seasonPhoto(luka, 'dal', 2026);
check(
  'Luka em 2026: foto é de 2026 no LAL',
  lukaLal2026?.year === 2026,
  `year=${lukaLal2026?.year} url=${lukaLal2026?.url}`,
);
check(
  'Luka em 2026: mesma foto no LAL e no DAL',
  !!lukaLal2026 && !!lukaDal2026 && lukaLal2026.year === 2026 && lukaLal2026.url === lukaDal2026.url,
  `lal=${lukaLal2026?.year}/${lukaLal2026?.url} dal=${lukaDal2026?.year}/${lukaDal2026?.url}`,
);

const lukaDal2023 = seasonPhoto(luka, 'dal', 2023);
const lukaLal2023 = seasonPhoto(luka, 'lal', 2023);
check(
  'Luka em 2023: foto é de 2023 no DAL',
  lukaDal2023?.year === 2023,
  `year=${lukaDal2023?.year} url=${lukaDal2023?.url}`,
);
check(
  'Luka em 2023: foto é de 2023 no LAL',
  lukaLal2023?.year === 2023,
  `year=${lukaLal2023?.year} url=${lukaLal2023?.url}`,
);

// Across every player in data/photos.json and every season 2015..2026,
// changing the player's team can never change the photo's year.
const teamIds = teamsData.map((t) => t.id);
const nbaIds = Object.keys(INDEX).map(Number);
let yearMismatches = 0;
let firstMismatch = '';
for (const nbaId of nbaIds) {
  const p = { nbaId };
  for (let year = 2015; year <= 2026; year++) {
    const base = seasonPhoto(p, undefined, year);
    if (base && base.year > year) {
      yearMismatches++;
      if (!firstMismatch) firstMismatch = `nbaId=${nbaId} season=${year}: foto futura ${base.year}`;
    }
    for (const teamId of teamIds) {
      const got = seasonPhoto(p, teamId, year);
      if (got?.year !== base?.year) {
        yearMismatches++;
        if (!firstMismatch) {
          firstMismatch = `nbaId=${nbaId} season=${year} team=${teamId}: base=${base?.year} got=${got?.year}`;
        }
      }
    }
  }
}
check(
  `nenhum time muda o ano da foto (${nbaIds.length} jogadores × 12 temporadas × ${teamIds.length} times)`,
  yearMismatches === 0,
  `${yearMismatches} divergências (${firstMismatch})`,
);

console.log(`Verificados ${nbaIds.length} jogadores em 2015-2026 (${teamIds.length} times).`);
console.log(failures ? `\n${failures} falhas.` : '\nSem falhas.');
