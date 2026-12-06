"""Build historical eras (2020-21 .. 2024-25, ROADMAP E5) directly from nba_api.

No manual Basketball-Reference HTML downloads required. For each season it writes:
  - data/eras/<era_id>/players.json      (calibrated team-neutral v2 model, aligned 60-99 OFF/DEF/OVR)
  - data/eras/<era_id>/teams.json        (end-of-season rosters, real head coaches, powerRank, style)
  - data/eras/<prev_id>/offseason_moves.json  (roster diff connecting previous era -> this era)
  - data/eras/<prev_id>/draft_class.json      (official NBA Draft entering before this era)
  - scripts/fixtures/era_records.json    (official team win totals for check_eras.ts)

Usage:
    python pipeline/build_era_nba.py              # builds all 5 E5 eras (2020-21 .. 2024-25)
    python pipeline/build_era_nba.py --dry-run    # preview without writing files
    python pipeline/build_era_nba.py --seasons 2020-21 2021-22
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import os
import random
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))

import ids
import nba_client as client
import nba_model as model
from stats import mean

ROOT = client.ROOT
ERAS_DIR = os.path.join(ROOT, 'data', 'eras')
ERA_RECORDS_PATH = os.path.join(ROOT, 'scripts', 'fixtures', 'era_records.json')

MAX_ROSTER = 18
POS_SIZE = {'PG': (188, 86), 'SG': (196, 93), 'SF': (201, 100), 'PF': (206, 108), 'C': (211, 113)}
VALID_POS = {'PG', 'SG', 'SF', 'PF', 'C'}

# The 5 E5 eras bridging bubble-2019-20 -> live league.
E5_ERAS: list[dict] = [
    {
        'season': '2020-21',
        'id': 'bucks-giannis-2020-21',
        'prev_id': 'bubble-2019-20',
        'prev_season': '2019-20',
        'draft_year': 2020,
    },
    {
        'season': '2021-22',
        'id': 'warriors-fourth-ring-2021-22',
        'prev_id': 'bucks-giannis-2020-21',
        'prev_season': '2020-21',
        'draft_year': 2021,
    },
    {
        'season': '2022-23',
        'id': 'nuggets-jokic-2022-23',
        'prev_id': 'warriors-fourth-ring-2021-22',
        'prev_season': '2021-22',
        'draft_year': 2022,
    },
    {
        'season': '2023-24',
        'id': 'celtics-banner-18-2023-24',
        'prev_id': 'nuggets-jokic-2022-23',
        'prev_season': '2022-23',
        'draft_year': 2023,
    },
    {
        'season': '2024-25',
        'id': 'thunder-champions-2024-25',
        'prev_id': 'celtics-banner-18-2023-24',
        'prev_season': '2023-24',
        'draft_year': 2024,
    },
]


def prev_season_str(season: str) -> str:
    y = int(season.split('-')[0]) - 1
    return f'{y}-{str(y + 1)[-2:]}'


def parse_height_cm(h_str: str | None) -> int | None:
    if not h_str:
        return None
    m = re.match(r'^(\d+)-(\d+)$', str(h_str).strip())
    return round((int(m.group(1)) * 12 + int(m.group(2))) * 2.54) if m else None


def parse_weight_kg(w_val) -> int | None:
    if w_val is None:
        return None
    try:
        n = float(str(w_val).strip())
        return round(n * 0.453592) if n > 100 else None
    except ValueError:
        return None


def parse_jersey(j_val, fallback: int = 0) -> int:
    if j_val is None:
        return fallback
    s = str(j_val).strip()
    return int(s) if s.isdigit() else fallback


def infer_positions(known: dict | None, nba_pos: str | None, height_cm: int, ast_pct: float) -> tuple[str, list[str]]:
    if known and known.get('pos') in VALID_POS:
        pos = known['pos']
        positions = [p for p in (known.get('positions') or [pos]) if p in VALID_POS] or [pos]
        return pos, positions
    np = (nba_pos or 'F').strip().upper()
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
    if height_cm <= 202:
        return 'SF', ['SF', 'PF'] if height_cm >= 200 else ['SF']
    return 'PF', ['PF', 'C'] if height_cm >= 208 else ['PF', 'SF']


def choose_team_style(team_adv: dict | None, def_rank: int, pace_rank: int) -> str:
    if not team_adv:
        return 'Balanced'
    if def_rank <= 8 and pace_rank >= 16:
        return 'Grit and Grind'
    if def_rank <= 10:
        return 'Defense First'
    return 'Balanced'


def build_known_index() -> tuple[dict[int, tuple[str, dict]], dict[str, tuple[str, dict]]]:
    """Index every known player across all existing eras + live league (newest wins)."""
    known = ids.all_known_players()
    by_nba: dict[int, tuple[str, dict]] = {}
    by_key: dict[str, tuple[str, dict]] = {}
    for pid, p in known.items():
        if p.get('nbaId'):
            by_nba[int(p['nbaId'])] = (pid, p)
        by_key[ids.match_key(p.get('name', pid))] = (pid, p)
    return by_nba, by_key


def build_draft_class(draft_year: int, by_nba: dict, by_key: dict, refresh: bool = False) -> dict:
    raw = client.fetch_draft_history(draft_year, refresh=refresh)
    raw.sort(key=lambda r: int(r.get('OVERALL_PICK') or 999))
    picks = []
    for r in raw:
        pick_num = int(r.get('OVERALL_PICK') or 0)
        if pick_num <= 0 or pick_num > 60:
            continue
        nba_id = int(r['PERSON_ID']) if r.get('PERSON_ID') else None
        name = (r.get('PLAYER_NAME') or '').strip()
        if not name:
            continue
        match = (by_nba.get(nba_id) if nba_id else None) or by_key.get(ids.match_key(name))
        pid = match[0] if match else ids.app_id(name)
        pname = match[1]['name'] if match else name
        picks.append({
            'overallPick': pick_num,
            'playerId': pid,
            'playerName': pname,
        })
    return {'draftYear': str(draft_year), 'picks': picks}


def build_one_era(
    spec: dict,
    params: dict,
    by_nba: dict[int, tuple[str, dict]],
    by_key: dict[str, tuple[str, dict]],
    photo_cache: dict,
    refresh: bool = False,
    fetch_coaches: bool = True,
) -> tuple[dict[str, dict], list[dict], dict, dict[str, int]]:
    season = spec['season']
    start_year = int(season.split('-')[0])
    p1_season = prev_season_str(season)
    p2_season = prev_season_str(p1_season)

    print(f'\n--- Building {spec["id"]} ({season}) ---', flush=True)
    cur_base = client.fetch_player_stats(season, 'Base', refresh=refresh)
    cur_adv = client.fetch_player_stats(season, 'Advanced', refresh=refresh)
    cur_team_adv = client.fetch_team_stats(season, refresh=refresh)

    p1_base = client.fetch_player_stats(p1_season, 'Base', refresh=refresh)
    p1_adv = client.fetch_player_stats(p1_season, 'Advanced', refresh=refresh)
    p1_team_adv = client.fetch_team_stats(p1_season, refresh=refresh)

    p2_base = client.fetch_player_stats(p2_season, 'Base', refresh=refresh)
    p2_adv = client.fetch_player_stats(p2_season, 'Advanced', refresh=refresh)
    p2_team_adv = client.fetch_team_stats(p2_season, refresh=refresh)

    standings = client.fetch_standings(season, refresh=refresh)
    p_index = client.fetch_player_index(season, refresh=refresh)
    pidx_by_id = {int(r['PERSON_ID']): r for r in p_index if r.get('PERSON_ID')}

    # Optional: fetch real historical coaches + jersey/height/weight via CommonTeamRoster
    coaches_by_team: dict[str, str] = {}
    roster_bio_by_id: dict[int, dict] = {}
    if fetch_coaches:
        for app_id, nba_tid, *_ in client.NBA_TEAMS:
            r = client.fetch_nba_team_roster(nba_tid, season, refresh=refresh)
            hc = next(
                (c.get('COACH_NAME') for c in r.get('coaches', []) if c.get('COACH_TYPE') == 'Head Coach'),
                None,
            )
            if hc:
                coaches_by_team[app_id] = hc
            for p_row in r.get('roster', []):
                if p_row.get('PLAYER_ID'):
                    roster_bio_by_id[int(p_row['PLAYER_ID'])] = p_row

    cur_base_map = {int(r['PLAYER_ID']): r for r in cur_base}
    cur_adv_map = {int(r['PLAYER_ID']): r for r in cur_adv}
    cur_team_by_id = {int(r['TEAM_ID']): r for r in cur_team_adv}

    p1_base_map = {int(r['PLAYER_ID']): r for r in p1_base}
    p1_adv_map = {int(r['PLAYER_ID']): r for r in p1_adv}
    p1_team_by_id = {int(r['TEAM_ID']): r for r in p1_team_adv}

    p2_base_map = {int(r['PLAYER_ID']): r for r in p2_base}
    p2_adv_map = {int(r['PLAYER_ID']): r for r in p2_adv}
    p2_team_by_id = {int(r['TEAM_ID']): r for r in p2_team_adv}

    # Every player who logged minutes in this season, assigned to their final team (TEAM_ID in LeagueDashPlayerStats).
    candidates: list[dict] = []
    used_pids: set[str] = set()

    for nba_id, cb in cur_base_map.items():
        team_id = client.NBA_ID_TO_APP.get(int(cb.get('TEAM_ID') or 0))
        if not team_id:
            team_id = client.NBA_ABBR_TO_APP.get(cb.get('TEAM_ABBREVIATION') or '')
        if not team_id or (cb.get('MIN') or 0) <= 0:
            continue

        name = (cb.get('PLAYER_NAME') or '').strip()
        mk = ids.match_key(name)
        known_pair = by_nba.get(nba_id) or by_key.get(mk)
        if known_pair and known_pair[0] not in used_pids:
            pid, old_p = known_pair
        else:
            pid = ids.app_id(name)
            if pid in used_pids:
                pid = f'{pid}_{nba_id}'
            old_p = None
        used_pids.add(pid)

        ca = cur_adv_map.get(nba_id)
        pb = p1_base_map.get(nba_id)
        pa = p1_adv_map.get(nba_id)
        p2b = p2_base_map.get(nba_id)
        p2a = p2_adv_map.get(nba_id)

        cur_mp, cur_feats = model.extract_season_features(cb, ca, cur_team_by_id)
        p1_mp, p1_feats = model.extract_season_features(pb, pa, p1_team_by_id)
        p2_mp, p2_feats = model.extract_season_features(p2b, p2a, p2_team_by_id)

        pi = pidx_by_id.get(nba_id) or {}
        rb = roster_bio_by_id.get(nba_id) or {}

        h_cm = parse_height_cm(rb.get('HEIGHT') or pi.get('HEIGHT'))
        w_kg = parse_weight_kg(rb.get('WEIGHT') or pi.get('WEIGHT'))
        ast_pct = cur_feats['ast_pct'] if cur_mp > 60 else 12.0
        pos, positions = infer_positions(
            old_p,
            rb.get('POSITION') or pi.get('POSITION'),
            h_cm or (old_p.get('heightCm') if old_p else 198),
            ast_pct,
        )
        default_h, default_w = POS_SIZE[pos]
        h_cm = h_cm or (old_p.get('heightCm') if old_p else default_h)
        w_kg = w_kg or (old_p.get('weightKg') if old_p else default_w)

        age = int(round(float(cb.get('AGE') or rb.get('AGE') or 24)))
        jersey = parse_jersey(rb.get('NUM') or pi.get('JERSEY_NUMBER'), fallback=int(old_p['number']) if old_p and old_p.get('number') is not None else 0)

        candidates.append({
            'pid': pid,
            'nba_id': nba_id,
            'name': old_p['name'] if old_p else name,
            'team_id': team_id,
            'old_player': old_p,
            'cur_mp': cur_mp,
            'cur_feats': cur_feats,
            'p1_mp': p1_mp,
            'p1_feats': p1_feats,
            'p2_mp': p2_mp,
            'p2_feats': p2_feats,
            'team_net_rtg': (cur_team_by_id.get(int(cb.get('TEAM_ID') or 0)) or {}).get('NET_RATING', 0.0),
            'age': age,
            'pos': pos,
            'positions': positions,
            'h_cm': h_cm,
            'w_kg': w_kg,
            'jersey': jersey,
            'draft_year': pi.get('DRAFT_YEAR'),
            'draft_round': pi.get('DRAFT_ROUND'),
            'draft_number': pi.get('DRAFT_NUMBER'),
        })

    # Score full season (scale = 1.0, or 82/72 for shortened 2020-21 season)
    s_scale = (82.0 / 72.0) if season == '2020-21' else 1.0
    scores = model.score_league(candidates, params, season_start_year=start_year, season_scale=s_scale, completed_season=True)

    # Parallel HEAD checks for exact team-season headshots on NBA CDN
    def _probe_season_photo(c: dict) -> tuple[str, str, bool]:
        nba_tid = client.APP_TO_NBA_ID[c['team_id']]
        url = f'https://cdn.nba.com/headshots/nba/{nba_tid}/{start_year}/1040x760/{c["nba_id"]}.png'
        sk = f'ts:{nba_tid}:{start_year}:{c["nba_id"]}'
        if sk in photo_cache:
            return sk, url, bool(photo_cache[sk])
        ok = False
        try:
            r = client._HTTP.head(url, timeout=12)
            ok = r.status_code == 200
        except Exception:
            ok = False
        return sk, url, ok

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for sk, url, ok in ex.map(_probe_season_photo, candidates):
            photo_cache[sk] = ok

    team_buckets: dict[str, list[tuple[dict, dict]]] = defaultdict(list)
    for c, sc in zip(candidates, scores):
        pid = c['pid']
        nba_id = c['nba_id']
        old_p = c['old_player']
        espn_id = old_p.get('espnId') if old_p else None
        rng = random.Random(int(hashlib.md5(f'{pid}:{season}'.encode()).hexdigest()[:8], 16))

        # Photo: prefer exact team-season headshot on NBA CDN, fallback to latest/ESPN
        nba_tid = client.APP_TO_NBA_ID[c['team_id']]
        season_url = f'https://cdn.nba.com/headshots/nba/{nba_tid}/{start_year}/1040x760/{nba_id}.png'
        photo_url = None
        photo_year = None
        photo_missing = False

        sk = f'ts:{nba_tid}:{start_year}:{nba_id}'
        if photo_cache.get(sk):
            photo_url = season_url
            photo_year = start_year
        elif old_p and old_p.get('photoUrl') and not old_p.get('photoMissing'):
            photo_url = old_p['photoUrl']
        else:
            photo_url, photo_missing = client.resolve_player_photo(nba_id, espn_id, photo_cache)

        if old_p and old_p.get('skinTone') and old_p.get('skinTone') != '#b87b61':
            skin_tone = old_p['skinTone']
        else:
            skin_tone = client.sample_skin_tone(photo_url, cache=photo_cache) if not photo_missing else '#b87b61'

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
            'number': c['jersey'],
            'potential': model.potential_grade(c['age'], sc['ovr'], draft_num),
            'salary': model.synthetic_salary(sc['ovr'], f'{pid}:{season}'),
            'contractYears': rng.randint(1, 5),
            'usage': sc['usage'],
            'ts': sc['ts'],
            'heightCm': c['h_cm'],
            'weightKg': c['w_kg'],
            'skinTone': skin_tone,
        }
        if photo_year is not None:
            rec['photoYear'] = photo_year
        if photo_missing:
            rec['photoMissing'] = True

        team_buckets[c['team_id']].append((c, rec))

    # Team styles from LeagueDashTeamStats
    team_adv_map = {client.NBA_ID_TO_APP[int(r['TEAM_ID'])]: r for r in cur_team_adv if int(r.get('TEAM_ID') or 0) in client.NBA_ID_TO_APP}
    def_order = sorted(team_adv_map, key=lambda t: float(team_adv_map[t].get('DEF_RATING') or 115.0))
    pace_order = sorted(team_adv_map, key=lambda t: -float(team_adv_map[t].get('PACE') or 99.0))
    def_rank_map = {t: i + 1 for i, t in enumerate(def_order)}
    pace_rank_map = {t: i + 1 for i, t in enumerate(pace_order)}

    final_players: dict[str, dict] = {}
    final_teams: list[dict] = []

    for app_id, nba_tid, abbr, _, name, conf in client.NBA_TEAMS:
        bucket = team_buckets.get(app_id, [])
        # Keep top MAX_ROSTER players by minutes (matching build_season.py), then sort roster by OVR
        bucket_by_min = sorted(bucket, key=lambda item: -item[0]['cur_mp'])[:MAX_ROSTER]
        kept = sorted(bucket_by_min, key=lambda item: (-item[1]['ovr'], -item[0]['cur_mp']))
        roster_ids = [rec['id'] for _, rec in kept]
        for _, rec in kept:
            final_players[rec['id']] = rec

        sixth = bucket_by_min[5][1]['id'] if len(bucket_by_min) > 5 else (roster_ids[-1] if roster_ids else None)
        final_teams.append({
            'id': app_id,
            'name': name,
            'conference': conf,
            'logoUrl': f'https://cdn.nba.com/logos/nba/{nba_tid}/global/L/logo.svg',
            'roster': roster_ids,
            'coach': coaches_by_team.get(app_id, 'TBD'),
            'powerRank': 15,
            'sixthMan': sixth,
            'style': choose_team_style(team_adv_map.get(app_id), def_rank_map.get(app_id, 15), pace_rank_map.get(app_id, 15)),
        })

    strength = {
        t['id']: mean(sorted((final_players[p]['ovr'] for p in t['roster']), reverse=True)[:8])
        for t in final_teams
    }
    for rank, tid in enumerate(sorted(strength, key=lambda k: -strength[k]), start=1):
        next(t for t in final_teams if t['id'] == tid)['powerRank'] = rank

    # Real standings record {teamId: wins}
    record: dict[str, int] = {}
    for row in standings:
        tid = client.NBA_ID_TO_APP.get(int(row.get('TeamID') or 0))
        if tid:
            record[tid] = int(row.get('WINS') or 0)

    # Offseason moves for the PREVIOUS era -> THIS era
    prev_dir = os.path.join(ERAS_DIR, spec['prev_id'])
    prev_teams = ids.load_json(os.path.join(prev_dir, 'teams.json'))
    prev_players = ids.load_json(os.path.join(prev_dir, 'players.json'))
    cur_team_of = {pid: t['id'] for t in final_teams for pid in t['roster']}
    moves = []
    for pt in prev_teams:
        for pid in pt['roster']:
            nxt = cur_team_of.get(pid)
            if nxt and nxt != pt['id']:
                moves.append({
                    'playerId': pid,
                    'playerName': prev_players.get(pid, {}).get('name', pid),
                    'fromTeamId': pt['id'],
                    'toTeamId': nxt,
                })
    offseason = {'fromSeason': spec['prev_season'], 'toSeason': season, 'moves': moves}

    top5 = sorted(final_players.values(), key=lambda p: (-p['ovr'], -p['off']))[:5]
    top_t = sorted(final_teams, key=lambda t: t['powerRank'])[:3]
    exact_photos = sum(1 for p in final_players.values() if p.get('photoYear') == start_year)
    print(f"  Players: {len(final_players)} | Exact {start_year} photos: {exact_photos}/{len(final_players)} | Offseason moves from {spec['prev_season']}: {len(moves)}")
    print('  Top 5:', ', '.join(f"{p['name']} ({p['ovr']})" for p in top5))
    print('  Top 3 teams:', ', '.join(f"#{t['powerRank']} {t['id'].upper()} ({t['coach']})" for t in top_t))

    return final_players, final_teams, offseason, record


def main() -> None:
    ap = argparse.ArgumentParser(description='Build E5 eras (2020-21 .. 2024-25) from nba_api.')
    ap.add_argument('--seasons', nargs='*', help='Specific seasons to build (default: all 5 E5 eras)')
    ap.add_argument('--refresh', action='store_true', help='Ignore .api-cache and refetch from nba_api')
    ap.add_argument('--skip-coaches', action='store_true', help='Skip CommonTeamRoster calls (coaches stay TBD)')
    ap.add_argument('--dry-run', action='store_true', help='Preview without writing files')
    args = ap.parse_args()

    if not os.path.exists(model.PARAMS_FILE):
        raise SystemExit(f'Missing {model.PARAMS_FILE}. Run sync_live_league.py --calibrate first.')
    params = ids.load_json(model.PARAMS_FILE)
    by_nba, by_key = build_known_index()
    photo_cache = client._load_photo_status_cache()
    era_records = ids.load_json(ERA_RECORDS_PATH) if os.path.exists(ERA_RECORDS_PATH) else {}

    specs = [s for s in E5_ERAS if not args.seasons or s['season'] in args.seasons]
    for spec in specs:
        players, teams, offseason, record = build_one_era(
            spec,
            params,
            by_nba,
            by_key,
            photo_cache,
            refresh=args.refresh,
            fetch_coaches=not args.skip_coaches,
        )
        # Update known index with newly seen players so subsequent eras & drafts share exact IDs.
        for pid, p in players.items():
            if p.get('nbaId'):
                by_nba[int(p['nbaId'])] = (pid, p)
            by_key[ids.match_key(p['name'])] = (pid, p)

        draft = build_draft_class(spec['draft_year'], by_nba, by_key, refresh=args.refresh)
        print(f"  Draft {spec['draft_year']}: {len(draft['picks'])} picks (top 3: {', '.join(p['playerName'] for p in draft['picks'][:3])})")

        if not args.dry_run:
            era_dir = os.path.join(ERAS_DIR, spec['id'])
            prev_dir = os.path.join(ERAS_DIR, spec['prev_id'])
            ids.write_json(os.path.join(era_dir, 'players.json'), players)
            ids.write_json(os.path.join(era_dir, 'teams.json'), teams)
            ids.write_json(os.path.join(prev_dir, 'offseason_moves.json'), offseason)
            ids.write_json(os.path.join(prev_dir, 'draft_class.json'), draft)
            if record:
                era_records[spec['id']] = record

    # For the last E5 era (2024-25), also write its 2025 draft class and empty offseason_moves
    # (linking cleanly toward the 2025-26/2026-27 modern era).
    if any(s['season'] == '2024-25' for s in specs):
        draft_2025 = build_draft_class(2025, by_nba, by_key, refresh=args.refresh)
        print(f"\n  Draft 2025 (for thunder-champions-2024-25): {len(draft_2025['picks'])} picks (top 3: {', '.join(p['playerName'] for p in draft_2025['picks'][:3])})")
        if not args.dry_run:
            last_dir = os.path.join(ERAS_DIR, 'thunder-champions-2024-25')
            ids.write_json(os.path.join(last_dir, 'draft_class.json'), draft_2025)
            ids.write_json(os.path.join(last_dir, 'offseason_moves.json'), {'fromSeason': '2024-25', 'toSeason': '2025-26', 'moves': []})

    client._save_photo_status_cache(photo_cache)
    if not args.dry_run:
        # Sync probed team-season URLs into scripts/fixtures/photo_probe.json so
        # scripts/build_photo_index.js includes 2020-2024 headshots in data/photos.json.
        probe_path = os.path.join(ROOT, 'scripts', 'fixtures', 'photo_probe.json')
        probe = ids.load_json(probe_path) if os.path.exists(probe_path) else {}
        added_probes = 0
        for sk, ok in photo_cache.items():
            if not sk.startswith('ts:'):
                continue
            _, tid_s, yr_s, nid_s = sk.split(':')
            u = f'https://cdn.nba.com/headshots/nba/{tid_s}/{yr_s}/1040x760/{nid_s}.png'
            if u not in probe:
                probe[u] = bool(ok)
                added_probes += 1
        if added_probes:
            ids.write_json(probe_path, probe, indent=None)
            print(f'Added {added_probes} team-season photo probes to {probe_path}')
        ids.write_json(ERA_RECORDS_PATH, dict(sorted(era_records.items())), indent=1)
        print(f'\nUpdated {ERA_RECORDS_PATH} ({len(era_records)} eras).')
    else:
        print('\n[--dry-run] No files written.')


if __name__ == '__main__':
    main()
