"""Unified NBA API (stats.nba.com), ESPN API, and NBA CDN client with disk cache.

All responses are cached under `.api-cache/` (git-ignored) so re-runs and rating
re-calibrations happen offline in under a second. Pass `refresh=True` to pull
fresh data from the live APIs.
"""
from __future__ import annotations

import io
import json
import os
import re
import time
from typing import Any

import requests

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), '..'))
CACHE_DIR = os.path.join(ROOT, '.api-cache')

# Canonical mapping of the 30 current NBA franchises.
# (app_id, nba_team_id, nba_abbr, espn_abbr, full_name, conference)
NBA_TEAMS: list[tuple[str, int, str, str, str, str]] = [
    ('atl', 1610612737, 'ATL', 'ATL', 'Atlanta Hawks', 'East'),
    ('bkn', 1610612751, 'BKN', 'BKN', 'Brooklyn Nets', 'East'),
    ('bos', 1610612738, 'BOS', 'BOS', 'Boston Celtics', 'East'),
    ('cha', 1610612766, 'CHA', 'CHA', 'Charlotte Hornets', 'East'),
    ('chi', 1610612741, 'CHI', 'CHI', 'Chicago Bulls', 'East'),
    ('cle', 1610612739, 'CLE', 'CLE', 'Cleveland Cavaliers', 'East'),
    ('dal', 1610612742, 'DAL', 'DAL', 'Dallas Mavericks', 'West'),
    ('den', 1610612743, 'DEN', 'DEN', 'Denver Nuggets', 'West'),
    ('det', 1610612765, 'DET', 'DET', 'Detroit Pistons', 'East'),
    ('gsw', 1610612744, 'GSW', 'GS', 'Golden State Warriors', 'West'),
    ('hou', 1610612745, 'HOU', 'HOU', 'Houston Rockets', 'West'),
    ('ind', 1610612754, 'IND', 'IND', 'Indiana Pacers', 'East'),
    ('lac', 1610612746, 'LAC', 'LAC', 'LA Clippers', 'West'),
    ('lal', 1610612747, 'LAL', 'LAL', 'Los Angeles Lakers', 'West'),
    ('mem', 1610612763, 'MEM', 'MEM', 'Memphis Grizzlies', 'West'),
    ('mia', 1610612748, 'MIA', 'MIA', 'Miami Heat', 'East'),
    ('mil', 1610612749, 'MIL', 'MIL', 'Milwaukee Bucks', 'East'),
    ('min', 1610612750, 'MIN', 'MIN', 'Minnesota Timberwolves', 'West'),
    ('nop', 1610612740, 'NOP', 'NO', 'New Orleans Pelicans', 'West'),
    ('nyk', 1610612752, 'NYK', 'NY', 'New York Knicks', 'East'),
    ('okc', 1610612760, 'OKC', 'OKC', 'Oklahoma City Thunder', 'West'),
    ('orl', 1610612753, 'ORL', 'ORL', 'Orlando Magic', 'East'),
    ('phi', 1610612755, 'PHI', 'PHI', 'Philadelphia 76ers', 'East'),
    ('phx', 1610612756, 'PHX', 'PHX', 'Phoenix Suns', 'West'),
    ('por', 1610612757, 'POR', 'POR', 'Portland Trail Blazers', 'West'),
    ('sac', 1610612758, 'SAC', 'SAC', 'Sacramento Kings', 'West'),
    ('sas', 1610612759, 'SAS', 'SA', 'San Antonio Spurs', 'West'),
    ('tor', 1610612761, 'TOR', 'TOR', 'Toronto Raptors', 'East'),
    ('uta', 1610612762, 'UTA', 'UTAH', 'Utah Jazz', 'West'),
    ('was', 1610612764, 'WAS', 'WSH', 'Washington Wizards', 'East'),
]

NBA_ID_TO_APP = {nba_id: app_id for app_id, nba_id, *_ in NBA_TEAMS}
NBA_ABBR_TO_APP = {abbr: app_id for app_id, _, abbr, *_ in NBA_TEAMS}
ESPN_ABBR_TO_APP = {espn: app_id for app_id, _, _, espn, *_ in NBA_TEAMS}
ESPN_ABBR_TO_APP.update({abbr: app_id for app_id, _, abbr, *_ in NBA_TEAMS})
APP_TO_NBA_ID = {app_id: nba_id for app_id, nba_id, *_ in NBA_TEAMS}
APP_TEAM_META = {
    app_id: {
        'id': app_id,
        'nbaTeamId': nba_id,
        'abbr': abbr,
        'name': name,
        'conference': conf,
        'logoUrl': f'https://cdn.nba.com/logos/nba/{nba_id}/global/L/logo.svg',
    }
    for app_id, nba_id, abbr, _, name, conf in NBA_TEAMS
}

SILHOUETTE_BYTES = 4937
_HTTP = requests.Session()
_HTTP.headers.update({'User-Agent': 'Mozilla/5.0 (nba-gm-mobile pipeline/1.0)'})


def _cache_path(name: str) -> str:
    os.makedirs(CACHE_DIR, exist_ok=True)
    safe = re.sub(r'[^a-zA-Z0-9_.-]+', '_', name)
    return os.path.join(CACHE_DIR, f'{safe}.json')


def _read_cache(name: str, refresh: bool = False) -> Any | None:
    if refresh:
        return None
    p = _cache_path(name)
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    return None


def _write_cache(name: str, data: Any) -> None:
    p = _cache_path(name)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False)


def _df_to_records(df) -> list[dict]:
    """Convert a pandas DataFrame from nba_api into JSON-safe dicts (NaN -> None)."""
    records = df.to_dict(orient='records')
    clean = []
    for row in records:
        item = {}
        for k, v in row.items():
            if v != v:  # NaN check
                item[k] = None
            elif hasattr(v, 'item'):
                item[k] = v.item()
            else:
                item[k] = v
        clean.append(item)
    return clean


def _retry(fn, label: str, attempts: int = 3, delay: float = 1.5):
    last_err = None
    for i in range(attempts):
        try:
            return fn()
        except Exception as e:
            last_err = e
            if i < attempts - 1:
                wait = delay * (i + 1)
                print(f'  [retry {i+1}/{attempts}] {label}: {e} (waiting {wait:.1f}s)', flush=True)
                time.sleep(wait)
    raise RuntimeError(f'Failed after {attempts} attempts ({label}): {last_err}') from last_err


# --- nba_api (stats.nba.com) ---------------------------------------------------

def fetch_player_index(season: str, refresh: bool = False) -> list[dict]:
    key = f'nba_player_index_{season}'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import playerindex

    def _call():
        time.sleep(0.6)
        res = playerindex.PlayerIndex(season=season, timeout=30)
        return _df_to_records(res.get_data_frames()[0])

    data = _retry(_call, f'PlayerIndex {season}')
    _write_cache(key, data)
    return data


def fetch_player_stats(season: str, measure_type: str = 'Base', refresh: bool = False) -> list[dict]:
    """Fetch LeagueDashPlayerStats ('Base' or 'Advanced') for Regular Season Totals."""
    key = f'nba_player_stats_{season}_{measure_type.lower()}'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import leaguedashplayerstats

    def _call():
        time.sleep(0.7)
        res = leaguedashplayerstats.LeagueDashPlayerStats(
            season=season,
            measure_type_detailed_defense=measure_type,
            per_mode_detailed='Totals',
            timeout=30,
        )
        return _df_to_records(res.get_data_frames()[0])

    data = _retry(_call, f'LeagueDashPlayerStats {season} {measure_type}')
    _write_cache(key, data)
    return data


def fetch_team_stats(season: str, refresh: bool = False) -> list[dict]:
    """Fetch LeagueDashTeamStats Advanced for all 30 teams."""
    key = f'nba_team_stats_{season}_advanced'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import leaguedashteamstats

    def _call():
        time.sleep(0.6)
        res = leaguedashteamstats.LeagueDashTeamStats(
            season=season,
            measure_type_detailed_defense='Advanced',
            timeout=30,
        )
        return _df_to_records(res.get_data_frames()[0])

    data = _retry(_call, f'LeagueDashTeamStats {season}')
    _write_cache(key, data)
    return data


def fetch_nba_team_roster(nba_team_id: int, season: str, refresh: bool = False) -> dict:
    """Fetch CommonTeamRoster (roster + coaches) for a single team."""
    key = f'nba_roster_{season}_{nba_team_id}'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import commonteamroster

    def _call():
        time.sleep(0.5)
        res = commonteamroster.CommonTeamRoster(team_id=nba_team_id, season=season, timeout=30)
        dfs = res.get_data_frames()
        return {
            'roster': _df_to_records(dfs[0]),
            'coaches': _df_to_records(dfs[1]) if len(dfs) > 1 else [],
        }

    data = _retry(_call, f'CommonTeamRoster {nba_team_id} {season}')
    _write_cache(key, data)
    return data


def fetch_draft_history(draft_year: int, refresh: bool = False) -> list[dict]:
    """Fetch official NBA Draft picks (overall pick, person_id, player_name) for a draft year."""
    key = f'nba_draft_{draft_year}'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import drafthistory

    def _call():
        time.sleep(0.6)
        res = drafthistory.DraftHistory(season_year_nullable=str(draft_year), timeout=30)
        return _df_to_records(res.get_data_frames()[0])

    data = _retry(_call, f'DraftHistory {draft_year}')
    _write_cache(key, data)
    return data


def fetch_standings(season: str, refresh: bool = False) -> list[dict]:
    """Fetch official regular-season standings (team wins/losses) for a season."""
    key = f'nba_standings_{season}'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached
    from nba_api.stats.endpoints import leaguestandingsv3

    def _call():
        time.sleep(0.6)
        res = leaguestandingsv3.LeagueStandingsV3(season=season, timeout=30)
        return _df_to_records(res.get_data_frames()[0])

    data = _retry(_call, f'LeagueStandingsV3 {season}')
    _write_cache(key, data)
    return data


# --- ESPN Public API -----------------------------------------------------------

def fetch_espn_teams(refresh: bool = False) -> list[dict]:
    key = 'espn_teams'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached

    def _call():
        r = _HTTP.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams?limit=40', timeout=20)
        r.raise_for_status()
        raw = r.json()['sports'][0]['leagues'][0]['teams']
        out = []
        for entry in raw:
            t = entry['team']
            abbr = t.get('abbreviation', '')
            app_id = ESPN_ABBR_TO_APP.get(abbr)
            if app_id:
                out.append({
                    'appId': app_id,
                    'espnTeamId': t['id'],
                    'abbr': abbr,
                    'displayName': t.get('displayName'),
                })
        return out

    data = _retry(_call, 'ESPN teams')
    _write_cache(key, data)
    return data


def fetch_espn_all_rosters(refresh: bool = False) -> dict[str, dict]:
    """Return {app_id: {season, coach, athletes: [...]}} for all 30 NBA teams."""
    key = 'espn_rosters_all'
    cached = _read_cache(key, refresh)
    if cached is not None:
        return cached

    teams = fetch_espn_teams(refresh=refresh)
    out: dict[str, dict] = {}
    for t in teams:
        espn_id = t['espnTeamId']
        app_id = t['appId']

        def _call(eid=espn_id):
            time.sleep(0.15)
            r = _HTTP.get(f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{eid}/roster', timeout=20)
            r.raise_for_status()
            return r.json()

        rj = _retry(_call, f'ESPN roster {app_id}')
        coaches = rj.get('coach') or []
        head_coach = None
        if coaches:
            c0 = coaches[0]
            head_coach = f"{c0.get('firstName', '')} {c0.get('lastName', '')}".strip() or None

        athletes = []
        for a in rj.get('athletes') or []:
            contract = a.get('contract') or {}
            pos = (a.get('position') or {}).get('abbreviation')
            headshot = (a.get('headshot') or {}).get('href')
            athletes.append({
                'espnId': int(a['id']) if str(a.get('id', '')).isdigit() else None,
                'fullName': a.get('fullName') or a.get('displayName') or '',
                'age': a.get('age'),
                'jersey': a.get('jersey'),
                'heightIn': a.get('height'),
                'weightLb': a.get('weight'),
                'pos': pos,
                'salary': contract.get('salary'),
                'yearsRemaining': contract.get('yearsRemaining'),
                'headshot': headshot,
                'experience': (a.get('experience') or {}).get('years'),
                'debutYear': a.get('debutYear'),
            })
        out[app_id] = {
            'season': (rj.get('season') or {}).get('displayName'),
            'coach': head_coach,
            'athletes': athletes,
        }
    _write_cache(key, out)
    return out


# --- NBA CDN Headshots & Skin Tone Sampler -------------------------------------

def _load_photo_status_cache() -> dict[str, Any]:
    return _read_cache('photo_checks', refresh=False) or {}


def _save_photo_status_cache(cache: dict[str, Any]) -> None:
    _write_cache('photo_checks', cache)


def resolve_player_photo(nba_id: int | None, espn_id: int | None, cache: dict[str, Any]) -> tuple[str, bool]:
    """Return (photoUrl, photoMissing). Checks NBA CDN silhouette first, then ESPN headshot."""
    if nba_id:
        ck = f'nba:{nba_id}'
        if ck not in cache:
            try:
                r = _HTTP.get(f'https://cdn.nba.com/headshots/nba/latest/260x190/{nba_id}.png', timeout=15)
                cache[ck] = r.status_code == 200 and len(r.content) != SILHOUETTE_BYTES
            except Exception:
                cache[ck] = False
        if cache[ck]:
            return f'https://cdn.nba.com/headshots/nba/latest/1040x760/{nba_id}.png', False

    if espn_id:
        ek = f'espn:{espn_id}'
        if ek not in cache:
            try:
                r = _HTTP.head(f'https://a.espncdn.com/i/headshots/nba/players/full/{espn_id}.png', timeout=15)
                cache[ek] = r.status_code == 200
            except Exception:
                cache[ek] = False
        if cache[ek]:
            return f'https://a.espncdn.com/i/headshots/nba/players/full/{espn_id}.png', False

    fallback = f'https://cdn.nba.com/headshots/nba/latest/1040x760/{nba_id}.png' if nba_id else ''
    return fallback, True


def sample_skin_tone(photo_url: str, cache: dict[str, Any] | None = None, fallback: str = '#b87b61') -> str:
    """Sample median face skin hex color from a player headshot (used by 3D bodies)."""
    if not photo_url:
        return fallback
    sk = f'skin:{photo_url}'
    if cache is not None and sk in cache:
        return cache[sk]
    try:
        from PIL import Image
    except ImportError:
        return fallback
    # Use smaller 260x190 variant on NBA CDN to save bandwidth.
    fetch_url = photo_url.replace('/1040x760/', '/260x190/')
    try:
        r = _HTTP.get(fetch_url, timeout=15)
        if r.status_code != 200 or len(r.content) == SILHOUETTE_BYTES:
            return fallback
        im = Image.open(io.BytesIO(r.content)).convert('RGBA')
        w, h = im.size
        # Forehead / cheek center box in NBA/ESPN studio headshots.
        x0, x1 = int(w * 0.42), int(w * 0.58)
        y0, y1 = int(h * 0.28), int(h * 0.48)
        rs, gs, bs = [], [], []
        px = im.load()
        for y in range(y0, y1):
            for x in range(x0, x1):
                rv, gv, bv, av = px[x, y]
                if av < 200:
                    continue
                # Filter out near-white background and very dark hair/beard pixels.
                if rv > 245 and gv > 245 and bv > 245:
                    continue
                if rv < 45 and gv < 35 and bv < 30:
                    continue
                # Basic skin chroma check (red channel leads blue).
                if rv >= gv - 10 and rv > bv + 10:
                    rs.append(rv)
                    gs.append(gv)
                    bs.append(bv)
        if len(rs) < 12:
            return fallback
        rs.sort()
        gs.sort()
        bs.sort()
        mid = len(rs) // 2
        hex_tone = f'#{rs[mid]:02x}{gs[mid]:02x}{bs[mid]:02x}'
        if cache is not None:
            cache[sk] = hex_tone
        return hex_tone
    except Exception:
        return fallback
