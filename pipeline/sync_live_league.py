"""Unified NBA API + ESPN + NBA CDN pipeline for the live league (`data/players.json`, `data/teams.json`).

Usage:
    python pipeline/sync_live_league.py --season 2026-27 --calibrate --dry-run
    python pipeline/sync_live_league.py --season 2026-27
    python pipeline/sync_live_league.py --season 2026-27 --refresh

What it does:
  1. Fetches official active rosters & bios from nba_api (`PlayerIndex`).
  2. Fetches 3 seasons (t, t-1, t-2) of Base + Advanced player stats AND team
     Advanced stats (`LeagueDashPlayerStats`, `LeagueDashTeamStats`) for
     team-context neutralization (on/off proxy) and injury recovery memory.
  3. Fetches all 30 ESPN rosters (`site.api.espn.com`) for head coaches, `espnId`,
     live salaries, contract years, and fallback headshots.
  4. Calibrates (when `--calibrate` or `nba_params.json` is missing) against a
     validated baseline `players.json` (or `--calibrate-ref <file>`).
  5. Writes updated `data/players.json` and `data/teams.json` with coherent
     60-99 OFF / DEF / OVR tiers (65-96), preserved career totals, `formerTeam`
     tags, verified headshots, and sampled `skinTone` for new players.
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))

import ids
import nba_client as client
import nba_model as model
from stats import mean

ROOT = client.ROOT
DATA_DIR = os.path.join(ROOT, 'data')
PLAYERS_PATH = os.path.join(DATA_DIR, 'players.json')
TEAMS_PATH = os.path.join(DATA_DIR, 'teams.json')

MAX_ROSTER = 18
POS_SIZE = {'PG': (188, 86), 'SG': (196, 93), 'SF': (201, 100), 'PF': (206, 108), 'C': (211, 113)}
VALID_POS = {'PG', 'SG', 'SF', 'PF', 'C'}


def prev_season_str(season: str) -> str:
    y = int(season.split('-')[0]) - 1
    return f'{y}-{str(y + 1)[-2:]}'


def parse_height_cm(h_str: str | None, h_in: float | None = None) -> int | None:
    if h_str:
        m = re.match(r'^(\d+)-(\d+)$', str(h_str).strip())
        if m:
            return round((int(m.group(1)) * 12 + int(m.group(2))) * 2.54)
    if h_in and float(h_in) > 50:
        return round(float(h_in) * 2.54)
    return None


def parse_weight_kg(w_val: str | int | float | None, w_lb: float | None = None) -> int | None:
    for v in (w_val, w_lb):
        if v is None:
            continue
        s = str(v).strip()
        try:
            num = float(s)
            if num > 100:
                return round(num * 0.453592)
        except ValueError:
            pass
    return None


def parse_jersey(j_val: str | int | None, fallback: int = 0) -> int:
    if j_val is None:
        return fallback
    s = str(j_val).strip()
    if s.isdigit():
        return int(s)
    return fallback


def infer_positions(
    old_player: dict | None,
    espn_pos: str | None,
    nba_pos: str | None,
    height_cm: int,
    ast_pct: float,
) -> tuple[str, list[str]]:
    if old_player and old_player.get('pos') in VALID_POS:
        pos = old_player['pos']
        positions = [p for p in (old_player.get('positions') or [pos]) if p in VALID_POS] or [pos]
        return pos, positions

    ep = (espn_pos or '').strip().upper()
    if ep in VALID_POS:
        return ep, [ep]

    np = (nba_pos or ep or 'F').strip().upper()
    if np == 'C':
        return 'C', ['C']
    if np in ('C-F', 'F-C'):
        return ('C', ['C', 'PF']) if height_cm >= 210 else ('PF', ['PF', 'C'])
    if np in ('G-F', 'F-G'):
        return ('SG', ['SG', 'SF']) if height_cm <= 199 else ('SF', ['SF', 'SG'])
    if np == 'G':
        if height_cm <= 192 or ast_pct >= 21.0:
            return 'PG', ['PG', 'SG'] if height_cm >= 191 else ['PG']
        return 'SG', ['SG', 'PG'] if ast_pct >= 15.0 else ['SG']
    # Forward ('F')
    if height_cm <= 202:
        return 'SF', ['SF', 'PF'] if height_cm >= 200 else ['SF']
    return 'PF', ['PF', 'C'] if height_cm >= 208 else ['PF', 'SF']


def empty_career(ovr: int) -> dict:
    return {
        'seasons': 0, 'gp': 0, 'pts': 0, 'reb': 0, 'ast': 0, 'stl': 0, 'blk': 0,
        'peakOvr': ovr, 'titles': 0, 'mvp': 0, 'dpoy': 0, 'roy': 0, 'smoy': 0,
        'mip': 0, 'allStar': 0, 'allNba': 0, 'finalsMvp': 0, 'seeded': True,
    }


def update_career(old_player: dict | None, prev_base: dict | None, ovr: int, advance_career: bool) -> dict:
    if old_player and old_player.get('career'):
        c = dict(old_player['career'])
        if advance_career and prev_base and (prev_base.get('GP') or 0) > 0:
            c['seasons'] = int(c.get('seasons', 0)) + 1
            c['gp'] = int(c.get('gp', 0)) + int(prev_base.get('GP') or 0)
            c['pts'] = int(c.get('pts', 0)) + int(round(prev_base.get('PTS') or 0))
            c['reb'] = int(c.get('reb', 0)) + int(round(prev_base.get('REB') or 0))
            c['ast'] = int(c.get('ast', 0)) + int(round(prev_base.get('AST') or 0))
            c['stl'] = int(c.get('stl', 0)) + int(round(prev_base.get('STL') or 0))
            c['blk'] = int(c.get('blk', 0)) + int(round(prev_base.get('BLK') or 0))
        c['peakOvr'] = max(int(c.get('peakOvr', ovr)), ovr)
        c['seeded'] = True
        return c

    c = empty_career(ovr)
    if prev_base and (prev_base.get('GP') or 0) > 0:
        c['seasons'] = 1
        c['gp'] = int(prev_base.get('GP') or 0)
        c['pts'] = int(round(prev_base.get('PTS') or 0))
        c['reb'] = int(round(prev_base.get('REB') or 0))
        c['ast'] = int(round(prev_base.get('AST') or 0))
        c['stl'] = int(round(prev_base.get('STL') or 0))
        c['blk'] = int(round(prev_base.get('BLK') or 0))
    return c


def estimate_season_scale(cur_base_rows: list[dict]) -> float:
    """Estimate 82 / avg_team_games_played so mid-season minutes project cleanly onto 82 games."""
    gps = sorted((int(r.get('GP') or 0) for r in cur_base_rows if (r.get('GP') or 0) > 0), reverse=True)
    if not gps:
        return 1.0
    max_gp = gps[min(len(gps) - 1, max(0, int(len(gps) * 0.05)))]
    return max(1.0, min(8.0, 82.0 / max(max_gp, 1)))


def choose_team_style(team_adv: dict | None, def_rank: int, pace_rank: int) -> str:
    if not team_adv:
        return 'Balanced'
    if def_rank <= 8 and pace_rank >= 16:
        return 'Grit and Grind'
    if def_rank <= 10:
        return 'Defense First'
    return 'Balanced'


def main() -> None:
    ap = argparse.ArgumentParser(description='Sync live NBA league data from nba_api + ESPN + NBA CDN.')
    ap.add_argument('--season', default='2026-27', help='Target NBA season (e.g. 2026-27)')
    ap.add_argument('--calibrate', action='store_true', help='Re-calibrate nba_params.json against baseline players.json')
    ap.add_argument('--calibrate-ref', default=None, help='Path to reference players.json for --calibrate (defaults to data/players.json)')
    ap.add_argument('--refresh', action='store_true', help='Ignore .api-cache and pull fresh responses from live APIs')
    ap.add_argument('--advance-career', action='store_true', help='Fold prior-season totals into existing career totals (use once when bumping season)')
    ap.add_argument('--dry-run', action='store_true', help='Compute and print report without writing data/players.json or data/teams.json')
    args = ap.parse_args()

    season = args.season
    season_start_year = int(season.split('-')[0])
    prev_season = prev_season_str(season)
    prev2_season = prev_season_str(prev_season)

    print(f'=== NBA Manager Live Sync ({season}, window={season}/{prev_season}/{prev2_season}) ===', flush=True)

    existing_players: dict[str, dict] = ids.load_json(PLAYERS_PATH)
    existing_teams: list[dict] = ids.load_json(TEAMS_PATH)
    existing_by_nba = {p['nbaId']: (pid, p) for pid, p in existing_players.items() if p.get('nbaId')}
    existing_by_key = {ids.match_key(p.get('name', pid)): (pid, p) for pid, p in existing_players.items()}
    existing_team_by_pid = {pid: t['id'] for t in existing_teams for pid in t.get('roster', [])}
    existing_team_map = {t['id']: t for t in existing_teams}

    # 1. Fetch 3-season NBA API datasets (player Base+Adv + team Adv for team-neutral on/off)
    print('1. Fetching nba_api datasets (3-season window)...', flush=True)
    p_index = client.fetch_player_index(season, refresh=args.refresh)
    cur_base = client.fetch_player_stats(season, 'Base', refresh=args.refresh)
    cur_adv = client.fetch_player_stats(season, 'Advanced', refresh=args.refresh)
    cur_team_adv = client.fetch_team_stats(season, refresh=args.refresh)

    prev_base = client.fetch_player_stats(prev_season, 'Base', refresh=args.refresh)
    prev_adv = client.fetch_player_stats(prev_season, 'Advanced', refresh=args.refresh)
    prev_team_adv = client.fetch_team_stats(prev_season, refresh=args.refresh)

    prev2_base = client.fetch_player_stats(prev2_season, 'Base', refresh=args.refresh)
    prev2_adv = client.fetch_player_stats(prev2_season, 'Advanced', refresh=args.refresh)
    prev2_team_adv = client.fetch_team_stats(prev2_season, refresh=args.refresh)

    print(
        f'   PlayerIndex={len(p_index)} | {season}={len(cur_base)} | {prev_season}={len(prev_base)} | {prev2_season}={len(prev2_base)}',
        flush=True,
    )

    # 2. Calibrate or load params
    need_cal = args.calibrate or not os.path.exists(model.PARAMS_FILE)
    if not need_cal:
        loaded = ids.load_json(model.PARAMS_FILE)
        if loaded.get('version') != 2 or loaded.get('features') != model.CORE_FEATURES:
            need_cal = True

    if need_cal:
        ref_players = ids.load_json(args.calibrate_ref) if args.calibrate_ref else existing_players
        print(f'2. Calibrating team-neutral nba_model v2 using {prev_season} stats...', flush=True)
        params = model.calibrate_from_existing(
            ref_players,
            prev_base, prev_adv, prev_team_adv,
            prev2_base, prev2_adv, prev2_team_adv,
        )
        params['calibratedFromSeason'] = prev_season
        ids.write_json(model.PARAMS_FILE, params)
        m = params['metrics']
        print(
            f"   Matched {m['matched']} players ({m['attr_rows']} attrs) | "
            f"OVR Spearman={m['ovr_spearman']} MAE={m['ovr_mae']} | "
            f"OFF r={m['off_r']} MAE={m['off_mae']} | DEF r={m['def_r']} MAE={m['def_mae']}",
            flush=True,
        )
        print('   Attrs r: ' + ', '.join(f"{a}={m[f'{a}_r']}" for a in model.ATTRS), flush=True)
    else:
        params = ids.load_json(model.PARAMS_FILE)
        print(f'2. Loaded calibrated params v2 from {model.PARAMS_FILE}', flush=True)

    # 3. Fetch ESPN rosters
    print('3. Fetching ESPN rosters for all 30 teams...', flush=True)
    espn_rosters = client.fetch_espn_all_rosters(refresh=args.refresh)
    espn_by_team_key: dict[tuple[str, str], dict] = {}
    espn_by_key: dict[str, tuple[str, dict]] = {}
    for tid, info in espn_rosters.items():
        for a in info['athletes']:
            mk = ids.match_key(a['fullName'])
            espn_by_team_key[(tid, mk)] = a
            espn_by_key.setdefault(mk, (tid, a))
    print(f'   Loaded {len(espn_rosters)} ESPN teams, {len(espn_by_team_key)} athletes', flush=True)

    # Index stats by PLAYER_ID and TEAM_ID
    cur_base_map = {r['PLAYER_ID']: r for r in cur_base}
    cur_adv_map = {r['PLAYER_ID']: r for r in cur_adv}
    cur_team_by_id = {r['TEAM_ID']: r for r in cur_team_adv}

    prev_base_map = {r['PLAYER_ID']: r for r in prev_base}
    prev_adv_map = {r['PLAYER_ID']: r for r in prev_adv}
    prev_team_by_id = {r['TEAM_ID']: r for r in prev_team_adv}

    prev2_base_map = {r['PLAYER_ID']: r for r in prev2_base}
    prev2_adv_map = {r['PLAYER_ID']: r for r in prev2_adv}
    prev2_team_by_id = {r['TEAM_ID']: r for r in prev2_team_adv}

    season_scale = estimate_season_scale(cur_base)
    print(f'4. Merging active rosters (in-season minute projection scale={season_scale:.2f}x)...', flush=True)

    candidates: list[dict] = []
    seen_nba_ids: set[int] = set()
    used_pids: set[str] = set()

    for row in p_index:
        status = row.get('ROSTER_STATUS')
        nba_team_id = row.get('TEAM_ID')
        team_id = client.NBA_ID_TO_APP.get(nba_team_id)
        if status != 1.0 or not team_id:
            continue
        nba_id = int(row['PERSON_ID'])
        if nba_id in seen_nba_ids:
            continue
        seen_nba_ids.add(nba_id)

        full_name = f"{row.get('PLAYER_FIRST_NAME', '')} {row.get('PLAYER_LAST_NAME', '')}".strip()
        mk = ids.match_key(full_name)

        old_pair = existing_by_nba.get(nba_id) or existing_by_key.get(mk)
        if old_pair and old_pair[0] not in used_pids:
            pid, old_p = old_pair
        else:
            pid = ids.app_id(full_name)
            if pid in used_pids:
                pid = f'{pid}_{nba_id}'
            old_p = None
        used_pids.add(pid)

        espn_a = espn_by_team_key.get((team_id, mk))
        if not espn_a and mk in espn_by_key:
            espn_a = espn_by_key[mk][1]

        cb = cur_base_map.get(nba_id)
        ca = cur_adv_map.get(nba_id)
        pb = prev_base_map.get(nba_id)
        pa = prev_adv_map.get(nba_id)
        p2b = prev2_base_map.get(nba_id)
        p2a = prev2_adv_map.get(nba_id)

        cur_mp, cur_feats = model.extract_season_features(cb, ca, cur_team_by_id)
        p1_mp, p1_feats = model.extract_season_features(pb, pa, prev_team_by_id)
        p2_mp, p2_feats = model.extract_season_features(p2b, p2a, prev2_team_by_id)

        age = None
        if espn_a and espn_a.get('age'):
            age = int(espn_a['age'])
        elif cb and cb.get('AGE'):
            age = int(round(float(cb['AGE'])))
        elif old_p and old_p.get('age'):
            age = int(old_p['age']) + (1 if args.advance_career else 0)
        else:
            age = 22

        h_cm = parse_height_cm(row.get('HEIGHT'), espn_a.get('heightIn') if espn_a else None)
        w_kg = parse_weight_kg(row.get('WEIGHT'), espn_a.get('weightLb') if espn_a else None)
        ast_pct = cur_feats['ast_pct'] if cur_mp > 60 else (p1_feats['ast_pct'] if p1_mp > 60 else 12.0)
        pos, positions = infer_positions(
            old_p,
            espn_a.get('pos') if espn_a else None,
            row.get('POSITION'),
            h_cm or (old_p.get('heightCm') if old_p else 198),
            ast_pct,
        )
        default_h, default_w = POS_SIZE[pos]
        h_cm = h_cm or (old_p.get('heightCm') if old_p else default_h)
        w_kg = w_kg or (old_p.get('weightKg') if old_p else default_w)

        candidates.append({
            'pid': pid,
            'nba_id': nba_id,
            'name': old_p['name'] if old_p else full_name,
            'team_id': team_id,
            'row': row,
            'old_player': old_p,
            'espn': espn_a,
            'cb': cb,
            'pb': pb,
            'cur_mp': cur_mp,
            'cur_feats': cur_feats,
            'p1_mp': p1_mp,
            'p1_feats': p1_feats,
            'p2_mp': p2_mp,
            'p2_feats': p2_feats,
            'age': age,
            'pos': pos,
            'positions': positions,
            'h_cm': h_cm,
            'w_kg': w_kg,
            'draft_year': row.get('DRAFT_YEAR'),
            'draft_round': row.get('DRAFT_ROUND'),
            'draft_number': row.get('DRAFT_NUMBER'),
        })

    scores = model.score_league(
        candidates,
        params,
        season_start_year=season_start_year,
        season_scale=season_scale,
    )

    photo_cache = client._load_photo_status_cache()
    team_buckets: dict[str, list[tuple[dict, dict]]] = defaultdict(list)
    new_skin_sampled = 0
    espn_salary_hits = 0
    former_team_count = 0

    for c, sc in zip(candidates, scores):
        pid = c['pid']
        nba_id = c['nba_id']
        old_p = c['old_player']
        espn_a = c['espn']
        row = c['row']
        team_id = c['team_id']

        espn_id = (espn_a.get('espnId') if espn_a else None) or (old_p.get('espnId') if old_p else None)
        jersey = parse_jersey(
            row.get('JERSEY_NUMBER') or (espn_a.get('jersey') if espn_a else None),
            fallback=int(old_p['number']) if old_p and old_p.get('number') is not None else 0,
        )

        espn_sal = espn_a.get('salary') if espn_a else None
        espn_yrs = espn_a.get('yearsRemaining') if espn_a else None
        next_salary = None
        if espn_sal and int(espn_sal) >= 50_000:
            sal = int(round(int(espn_sal) / 1000.0) * 1000)
            yrs = max(1, min(5, int(espn_yrs))) if espn_yrs and int(espn_yrs) > 0 else 1
            espn_salary_hits += 1
        elif old_p and old_p.get('salary'):
            old_yrs = int(old_p.get('contractYears', 1))
            if args.advance_career and old_yrs == 1 and old_p.get('nextSalary'):
                sal = int(old_p['nextSalary'])
                yrs = 4
            else:
                sal = int(old_p['salary'])
                yrs = max(1, old_yrs - (1 if args.advance_career else 0))
                if old_p.get('nextSalary') and yrs == 1:
                    next_salary = int(old_p['nextSalary'])
        else:
            sal = model.synthetic_salary(sc['ovr'], pid)
            dr = c.get('draft_round')
            yrs = 4 if dr == 1 else (2 if dr == 2 else 1)

        if old_p and old_p.get('photoUrl') and not old_p.get('photoMissing'):
            photo_url = old_p['photoUrl']
            photo_missing = False
        else:
            photo_url, photo_missing = client.resolve_player_photo(nba_id, espn_id, photo_cache)

        if old_p and old_p.get('skinTone') and old_p.get('skinTone') != '#b87b61':
            skin_tone = old_p['skinTone']
        else:
            skin_tone = client.sample_skin_tone(photo_url, cache=photo_cache) if not photo_missing else '#b87b61'
            new_skin_sampled += 1

        former_team = None
        prev_tid = existing_team_by_pid.get(pid)
        if not prev_tid and c['pb'] and c['pb'].get('TEAM_ABBREVIATION'):
            prev_tid = client.NBA_ABBR_TO_APP.get(c['pb']['TEAM_ABBREVIATION'])
        if prev_tid and prev_tid != team_id:
            former_team = {'teamId': prev_tid, 'season': -1}
            former_team_count += 1
        elif old_p and old_p.get('formerTeam') and old_p['formerTeam'].get('teamId') != team_id:
            former_team = old_p['formerTeam']

        draft_num = int(c['draft_number']) if c.get('draft_number') else None
        rec: dict = {
            'id': pid,
            'name': c['name'],
            'pos': c['pos'],
            'positions': c['positions'],
            'ovr': sc['ovr'],
            'off': sc['off'],
            'def': sc['def'],
            'attributes': sc['attributes'],
            'espnId': espn_id,
            'nbaId': nba_id,
            'photoUrl': photo_url,
            'age': c['age'],
            'number': jersey,
            'potential': model.potential_grade(c['age'], sc['ovr'], draft_num),
            'salary': sal,
            'contractYears': yrs,
        }
        if photo_missing:
            rec['photoMissing'] = True
        if next_salary:
            rec['nextSalary'] = next_salary
        if former_team:
            rec['formerTeam'] = former_team
        rec['career'] = update_career(old_p, c['pb'], sc['ovr'], advance_career=args.advance_career)
        rec['usage'] = sc['usage']
        rec['ts'] = sc['ts']
        rec['heightCm'] = c['h_cm']
        rec['weightKg'] = c['w_kg']
        rec['skinTone'] = skin_tone

        team_buckets[team_id].append((c, rec))

    client._save_photo_status_cache(photo_cache)

    team_adv_map = {client.NBA_ID_TO_APP[r['TEAM_ID']]: r for r in cur_team_adv if r.get('TEAM_ID') in client.NBA_ID_TO_APP}
    def_order = sorted(team_adv_map, key=lambda t: float(team_adv_map[t].get('DEF_RATING') or 115.0))
    pace_order = sorted(team_adv_map, key=lambda t: -float(team_adv_map[t].get('PACE') or 99.0))
    def_rank_map = {t: i + 1 for i, t in enumerate(def_order)}
    pace_rank_map = {t: i + 1 for i, t in enumerate(pace_order)}

    final_players: dict[str, dict] = {}
    final_teams: list[dict] = []

    for app_id, nba_tid, abbr, _, name, conf in client.NBA_TEAMS:
        bucket = team_buckets.get(app_id, [])
        bucket.sort(key=lambda item: (-item[1]['ovr'], -(item[0]['cur_mp'] * season_scale + item[0]['p1_mp'] * 0.45)))
        kept = bucket[:MAX_ROSTER]

        roster_ids = [rec['id'] for _, rec in kept]
        for _, rec in kept:
            final_players[rec['id']] = rec

        sixth = roster_ids[5] if len(roster_ids) > 5 else None
        espn_coach = (espn_rosters.get(app_id) or {}).get('coach')
        old_t = existing_team_map.get(app_id) or {}
        coach = espn_coach or old_t.get('coach') or 'Head Coach'

        style = choose_team_style(
            team_adv_map.get(app_id),
            def_rank_map.get(app_id, 15),
            pace_rank_map.get(app_id, 15),
        )

        final_teams.append({
            'id': app_id,
            'name': name,
            'conference': conf,
            'logoUrl': f'https://cdn.nba.com/logos/nba/{nba_tid}/global/L/logo.svg',
            'roster': roster_ids,
            'coach': coach,
            'powerRank': 15,
            'sixthMan': sixth,
            'style': style,
        })

    strength = {
        t['id']: mean(sorted((final_players[p]['ovr'] for p in t['roster']), reverse=True)[:8])
        for t in final_teams
    }
    for rank, tid in enumerate(sorted(strength, key=lambda k: -strength[k]), start=1):
        next(t for t in final_teams if t['id'] == tid)['powerRank'] = rank

    top_players = sorted(final_players.values(), key=lambda p: (-p['ovr'], -p['off']))[:25]
    top_teams = sorted(final_teams, key=lambda t: t['powerRank'])[:10]
    missing_photos = sum(1 for p in final_players.values() if p.get('photoMissing'))

    print('\n=== SYNC SUMMARY ===')
    print(f'Season: {season} | Teams: {len(final_teams)} | Players: {len(final_players)}')
    print(f'ESPN real salaries: {espn_salary_hits}/{len(final_players)} | New skinTones: {new_skin_sampled} | Missing photos: {missing_photos}')
    print('\nTop 25 Players:')
    for i, p in enumerate(top_players, 1):
        tid = next(t['id'] for t in final_teams if p['id'] in t['roster'])
        print(f"  {i:2d}. {p['ovr']:2d} OVR | {p['name']:<24s} ({tid.upper()} {p['pos']:<2s}) | OFF {p['off']:2d} DEF {p['def']:2d} | USG {p['usage']:4.1f} TS {p['ts']:.3f} | ${p['salary']/1e6:4.1f}M")

    print('\nSpot checks (previously distorted players):')
    for pid in ['ben_simmons', 'tyrese_haliburton', 'devin_booker', 'donovan_clingan', 'darius_acuff_jr', 'jimmy_butler', 'jimmy_butler_iii', 'rudy_gobert', 'dyson_daniels']:
        if pid in final_players:
            p = final_players[pid]
            tid = next(t['id'] for t in final_teams if p['id'] in t['roster'])
            print(f"  {p['ovr']:2d} OVR | {p['name']:<24s} ({tid.upper()} {p['pos']:<2s}) | OFF {p['off']:2d} DEF {p['def']:2d} | age {p['age']}")

    print('\nTop 10 Teams (Power Rank):')
    for t in top_teams:
        print(f"  #{t['powerRank']:2d} {t['name']:<25s} ({len(t['roster'])} players) | Coach: {t['coach']:<20s} | {t['style']}")

    if args.dry_run:
        print('\n[--dry-run] No files written.')
        return

    ids.write_json(PLAYERS_PATH, final_players)
    ids.write_json(TEAMS_PATH, final_teams)
    print(f'\nWrote {PLAYERS_PATH} ({len(final_players)} players) and {TEAMS_PATH} ({len(final_teams)} teams).')


if __name__ == '__main__':
    main()
