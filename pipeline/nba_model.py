"""Rating model driven by official nba_api (Base + Advanced) statistics.

Design principles (refined 2026-12):
  1. Team-context neutralization: uses team-relative OFF/DEF/NET ratings
     (player rating minus team average — an on/off proxy) instead of raw team
     ratings so role players on juggernauts aren't inflated and stars on
     rebuilding teams aren't penalized.
  2. 3-season Bayesian shrinkage (t, t-1, t-2): stabilizes early-season sample
     sizes AND protects stars returning from full-season injuries (e.g. Achilles
     recovery) without letting multi-year DNP veterans keep peak ratings.
  3. Strict rookie-only draft priors: draft pick anchors apply ONLY to actual
     rookies (`draft_year >= season_start_year`), never to DNP veterans.
  4. Coherent 60-99 OFF / DEF / OVR scale:
     - `off` (62-98) reflects offensive creation, scoring volume & efficiency.
     - `def` (62-98) blends team-relative defensive impact with role-aware
       defensive skills (`perimeterD` for guards/wings, `interiorD + rebounding`
       for bigs) so elite perimeter stoppers and rim protectors rate fairly.
     - `ovr` (65-96) is built coherently from `off`, `def`, elite ceiling, and
       overall impact, mapped onto clear GM tiers:
         Superstars / MVP (94-96) > All-NBA (89-93) > All-Stars (85-88) >
         Quality Starters (80-84) > Rotation (75-79) > Bench (65-74).
"""
from __future__ import annotations

import math
import os
import random

from stats import lstsq, mae, pearson, predict, quantile_map, spearman

PARAMS_FILE = os.path.join(os.path.dirname(__file__), 'nba_params.json')

ATTRS = ['shooting', 'finishing', 'playmaking', 'perimeterD', 'interiorD', 'rebounding', 'athleticism']

# Individual & team-relative features (no raw team-polluted OFF/DEF/NET_RATING).
CORE_FEATURES = [
    'pie', 'rel_off_rtg', 'rel_def_rtg', 'rel_net_rtg', 'usg', 'ts', 'efg',
    'fg3_pct', 'fg3a_rate', 'ft_pct', 'fta_rate', 'fg2_pct',
    'ast_pct', 'oreb_pct', 'dreb_pct', 'reb_pct', 'tov_pct',
    'pts36', 'reb36', 'ast36', 'stl36', 'blk36', 'tov36',
    'mpg', 'log_mp',
]

PRIOR_MEANS = {
    'pie': 0.082, 'rel_off_rtg': -1.0, 'rel_def_rtg': -0.5, 'rel_net_rtg': -1.5,
    'usg': 17.5, 'ts': 0.555, 'efg': 0.525,
    'fg3_pct': 0.345, 'fg3a_rate': 0.38, 'ft_pct': 0.77, 'fta_rate': 0.24, 'fg2_pct': 0.52,
    'ast_pct': 12.0, 'oreb_pct': 4.5, 'dreb_pct': 13.5, 'reb_pct': 9.0, 'tov_pct': 11.5,
    'pts36': 14.5, 'reb36': 6.0, 'ast36': 3.2, 'stl36': 1.0, 'blk36': 0.65, 'tov36': 1.9,
    'mpg': 14.0, 'log_mp': math.log1p(250.0),
}

# Target GM tier curves (rank percentiles from worst=0.0 to best=1.0).
# Preserves league mean ~75.5 (compatible with salary cap & contract economy)
# while opening clear separation between MVP (95-96), All-NBA (90-93),
# All-Star (85-88), Starter (79-84), Rotation (74-78), Bench (65-73).
OVR_TIER_ANCHORS: list[tuple[float, float]] = [
    (0.000, 65.0),
    (0.100, 68.5),
    (0.250, 71.5),
    (0.450, 74.5),
    (0.650, 77.5),
    (0.800, 81.0),
    (0.890, 84.5),
    (0.945, 87.5),
    (0.975, 90.5),
    (0.990, 93.5),
    (0.997, 95.2),
    (1.000, 96.0),
]

# Full 60-99 visual/simulation scales for OFF and DEF (centered ~76 / ~75).
OFF_TIER_ANCHORS: list[tuple[float, float]] = [
    (0.000, 64.0),
    (0.100, 68.0),
    (0.250, 71.5),
    (0.500, 75.5),
    (0.750, 80.5),
    (0.880, 85.0),
    (0.950, 89.5),
    (0.985, 94.0),
    (0.996, 97.0),
    (1.000, 98.0),
]

DEF_TIER_ANCHORS: list[tuple[float, float]] = [
    (0.000, 64.0),
    (0.100, 68.0),
    (0.250, 71.0),
    (0.500, 75.0),
    (0.750, 79.5),
    (0.880, 84.0),
    (0.950, 88.5),
    (0.985, 93.0),
    (0.996, 96.0),
    (1.000, 98.0),
]


def build_curve(anchors: list[tuple[float, float]], n: int = 526) -> list[float]:
    """Sample a smooth monotone target distribution of length `n` from piecewise anchors."""
    out: list[float] = []
    for i in range(n):
        q = i / (n - 1) if n > 1 else 0.5
        val = anchors[-1][1]
        for (q0, v0), (q1, v1) in zip(anchors, anchors[1:]):
            if q <= q1:
                t = (q - q0) / (q1 - q0) if q1 > q0 else 0.0
                val = v0 + (v1 - v0) * t
                break
        out.append(val)
    return out


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _f(d: dict | None, key: str, default: float = 0.0) -> float:
    if not d:
        return default
    v = d.get(key)
    return float(v) if v is not None else default


def _team_baseline(team_adv_by_id: dict[int, dict] | None, row: dict | None) -> tuple[float, float, float]:
    """Return (team_off_rtg, team_def_rtg, team_net_rtg) for a player's team, or league avg."""
    if team_adv_by_id and row and row.get('TEAM_ID') in team_adv_by_id:
        t = team_adv_by_id[row['TEAM_ID']]
        to = _f(t, 'OFF_RATING', 113.5)
        td = _f(t, 'DEF_RATING', 113.5)
        return to, td, _f(t, 'NET_RATING', to - td)
    return 113.5, 113.5, 0.0


def extract_season_features(
    base: dict | None,
    adv: dict | None,
    team_adv_by_id: dict[int, dict] | None = None,
) -> tuple[float, dict[str, float]]:
    """Convert raw nba_api Base (Totals) + Advanced rows into team-neutral features + total minutes."""
    if not base and not adv:
        return 0.0, dict(PRIOR_MEANS)

    mp = _f(base, 'MIN', 0.0)
    gp = max(_f(base, 'GP', _f(adv, 'GP', 0.0)), 1.0)
    if mp <= 0.0 and adv:
        mp = _f(adv, 'MIN', 0.0) * gp
    mpg = mp / gp if mp > 0 else 0.0
    m36 = 36.0 / max(mp, 1.0)

    fga = _f(base, 'FGA', 0.0)
    fgm = _f(base, 'FGM', 0.0)
    fg3a = _f(base, 'FG3A', 0.0)
    fg3m = _f(base, 'FG3M', 0.0)
    fta = _f(base, 'FTA', 0.0)
    ftm = _f(base, 'FTM', 0.0)
    fg2a = max(fga - fg3a, 0.0)
    fg2m = max(fgm - fg3m, 0.0)

    # Empirical-Bayes shrunk shooting percentages so small samples stay realistic.
    fg3_pct = (fg3m + 40.0 * 0.345) / (fg3a + 40.0)
    ft_pct = (ftm + 25.0 * 0.77) / (fta + 25.0)
    fg2_pct = (fg2m + 40.0 * 0.52) / (fg2a + 40.0)
    fg3a_rate = (fg3a + 20.0 * 0.38) / (fga + 20.0)
    fta_rate = (fta + 20.0 * 0.24) / (fga + 20.0)

    usg_raw = _f(adv, 'USG_PCT', 0.175)
    usg = usg_raw * 100.0 if usg_raw <= 1.0 else usg_raw

    ast_raw = _f(adv, 'AST_PCT', 0.12)
    ast_pct = ast_raw * 100.0 if ast_raw <= 1.0 else ast_raw

    oreb_raw = _f(adv, 'OREB_PCT', 0.045)
    oreb_pct = oreb_raw * 100.0 if oreb_raw <= 1.0 else oreb_raw

    dreb_raw = _f(adv, 'DREB_PCT', 0.135)
    dreb_pct = dreb_raw * 100.0 if dreb_raw <= 1.0 else dreb_raw

    reb_raw = _f(adv, 'REB_PCT', 0.09)
    reb_pct = reb_raw * 100.0 if reb_raw <= 1.0 else reb_raw

    # Team-relative ratings (on-court minus team average) heavily shrunk by minutes
    # because raw on/off is noisy below ~700 minutes.
    t_off, t_def, t_net = _team_baseline(team_adv_by_id, adv or base)
    p_off = _f(adv, 'OFF_RATING', t_off)
    p_def = _f(adv, 'DEF_RATING', t_def)
    p_net = _f(adv, 'NET_RATING', t_net)
    rtg_trust = mp / (mp + 700.0)
    # Positive rel_def_rtg means LOWER points allowed than team baseline (better defense).
    rel_off = clamp(p_off - t_off, -16.0, 16.0) * rtg_trust
    rel_def = clamp(t_def - p_def, -16.0, 16.0) * rtg_trust
    rel_net = clamp(p_net - t_net, -20.0, 20.0) * rtg_trust

    feats = {
        'pie': _f(adv, 'PIE', PRIOR_MEANS['pie']),
        'rel_off_rtg': rel_off,
        'rel_def_rtg': rel_def,
        'rel_net_rtg': rel_net,
        'usg': usg,
        'ts': _f(adv, 'TS_PCT', PRIOR_MEANS['ts']),
        'efg': _f(adv, 'EFG_PCT', PRIOR_MEANS['efg']),
        'fg3_pct': fg3_pct,
        'fg3a_rate': fg3a_rate,
        'ft_pct': ft_pct,
        'fta_rate': fta_rate,
        'fg2_pct': fg2_pct,
        'ast_pct': ast_pct,
        'oreb_pct': oreb_pct,
        'dreb_pct': dreb_pct,
        'reb_pct': reb_pct,
        'tov_pct': _f(adv, 'TM_TOV_PCT', PRIOR_MEANS['tov_pct']),
        'pts36': _f(base, 'PTS', 0.0) * m36 if mp > 0 else PRIOR_MEANS['pts36'],
        'reb36': _f(base, 'REB', 0.0) * m36 if mp > 0 else PRIOR_MEANS['reb36'],
        'ast36': _f(base, 'AST', 0.0) * m36 if mp > 0 else PRIOR_MEANS['ast36'],
        'stl36': _f(base, 'STL', 0.0) * m36 if mp > 0 else PRIOR_MEANS['stl36'],
        'blk36': _f(base, 'BLK', 0.0) * m36 if mp > 0 else PRIOR_MEANS['blk36'],
        'tov36': _f(base, 'TOV', 0.0) * m36 if mp > 0 else PRIOR_MEANS['tov36'],
        'mpg': mpg,
        'log_mp': math.log1p(mp),
    }
    return mp, feats


def blend_3season_features(
    cur_mp: float,
    cur_feats: dict[str, float] | None,
    p1_mp: float = 0.0,
    p1_feats: dict[str, float] | None = None,
    p2_mp: float = 0.0,
    p2_feats: dict[str, float] | None = None,
    w1: float = 0.45,
    w2: float = 0.16,
    shrink_k: float = 320.0,
    season_scale: float = 1.0,
) -> tuple[float, dict[str, float]]:
    """Blend up to 3 seasons (t, t-1, t-2) weighted by minutes + league-average shrinkage.

    When a player missed t-1 due to a full-season injury (p1_mp == 0, e.g. Haliburton),
    t-2 automatically steps up (w2_eff = 0.38) so their returning baseline stays fair.
    """
    eff0 = cur_mp if cur_feats and cur_mp > 0 else 0.0
    eff1 = p1_mp * w1 if p1_feats and p1_mp > 0 else 0.0
    w2_eff = 0.38 if (p1_mp < 100 and p2_mp >= 400) else w2
    eff2 = p2_mp * w2_eff if p2_feats and p2_mp > 0 else 0.0
    denom = eff0 + eff1 + eff2 + shrink_k

    blended: dict[str, float] = {}
    for k in CORE_FEATURES:
        if k == 'log_mp':
            proj0 = eff0 * season_scale
            num_m = proj0 * eff0 + p1_mp * eff1 + (p2_mp * 0.85) * eff2
            den_m = eff0 + eff1 + eff2
            comb_mp = (num_m / den_m) if den_m > 0 else 0.0
            blended[k] = math.log1p(max(comb_mp, 0.0))
            continue
        v0 = cur_feats[k] if (cur_feats and cur_mp > 0) else PRIOR_MEANS[k]
        v1 = p1_feats[k] if (p1_feats and p1_mp > 0) else PRIOR_MEANS[k]
        v2 = p2_feats[k] if (p2_feats and p2_mp > 0) else PRIOR_MEANS[k]
        blended[k] = (v0 * eff0 + v1 * eff1 + v2 * eff2 + PRIOR_MEANS[k] * shrink_k) / denom

    return eff0 + eff1 + eff2, blended


def feature_vector(feats: dict[str, float]) -> list[float]:
    return [1.0] + [float(feats.get(k, PRIOR_MEANS[k])) for k in CORE_FEATURES]


def calibrate_from_existing(
    existing_players: dict[str, dict],
    base_rows: list[dict],
    adv_rows: list[dict],
    team_adv_rows: list[dict] | None = None,
    prior_base_rows: list[dict] | None = None,
    prior_adv_rows: list[dict] | None = None,
    prior_team_adv_rows: list[dict] | None = None,
) -> dict:
    """Fit standardized Ridge weights from team-neutral nba_api stats -> validated 2025-26 ratings."""
    by_nba_id = {p['nbaId']: p for p in existing_players.values() if p.get('nbaId')}
    base_map = {r['PLAYER_ID']: r for r in base_rows}
    adv_map = {r['PLAYER_ID']: r for r in adv_rows}
    t_map = {r['TEAM_ID']: r for r in (team_adv_rows or [])}
    p_base_map = {r['PLAYER_ID']: r for r in (prior_base_rows or [])}
    p_adv_map = {r['PLAYER_ID']: r for r in (prior_adv_rows or [])}
    pt_map = {r['TEAM_ID']: r for r in (prior_team_adv_rows or [])}

    X_all, y_ovr, y_off, y_def = [], [], [], []
    X_attr = []
    y_attrs: dict[str, list[float]] = {a: [] for a in ATTRS}

    matched = 0
    for nba_id, p in by_nba_id.items():
        b = base_map.get(nba_id)
        a = adv_map.get(nba_id)
        if not b and not a:
            continue
        mp, feats = extract_season_features(b, a, t_map)
        pmp, pfeats = extract_season_features(p_base_map.get(nba_id), p_adv_map.get(nba_id), pt_map)
        _, bf = blend_3season_features(mp, feats, pmp, pfeats if pmp > 0 else None, w1=0.25, shrink_k=300.0, season_scale=1.0)
        vec = feature_vector(bf)
        X_all.append(vec)
        y_ovr.append(float(p['ovr']))
        y_off.append(float(p['off']))
        y_def.append(float(p['def']))
        matched += 1
        if mp >= 250.0 and p.get('attributes'):
            X_attr.append(vec)
            for attr in ATTRS:
                y_attrs[attr].append(float(p['attributes'][attr]))

    n_feat = len(CORE_FEATURES)
    means = [sum(row[j + 1] for row in X_all) / len(X_all) for j in range(n_feat)]
    stds = [
        math.sqrt(sum((row[j + 1] - means[j]) ** 2 for row in X_all) / len(X_all)) or 1.0
        for j in range(n_feat)
    ]

    def _fit_std(X_rows: list[list[float]], y_vals: list[float], ridge: float = 20.0) -> list[float]:
        y_mean = sum(y_vals) / len(y_vals)
        Xs = [[(row[j + 1] - means[j]) / stds[j] for j in range(n_feat)] for row in X_rows]
        yc = [y - y_mean for y in y_vals]
        ws = lstsq(Xs, yc, ridge=ridge)
        w_orig = [ws[j] / stds[j] for j in range(n_feat)]
        intercept = y_mean - sum(w_orig[j] * means[j] for j in range(n_feat))
        return [intercept] + w_orig

    w_ovr = _fit_std(X_all, y_ovr, ridge=25.0)
    w_off = _fit_std(X_all, y_off, ridge=25.0)
    w_def = _fit_std(X_all, y_def, ridge=25.0)
    w_attrs = {attr: _fit_std(X_attr, y_attrs[attr], ridge=20.0) for attr in ATTRS}

    pred_ovr_raw = [predict(w_ovr, x) for x in X_all]
    pred_ovr_q = [round(v) for v in quantile_map(pred_ovr_raw, y_ovr)]
    pred_off = [predict(w_off, x) for x in X_all]
    pred_def = [predict(w_def, x) for x in X_all]

    metrics = {
        'matched': matched,
        'attr_rows': len(X_attr),
        'ovr_spearman': round(spearman(pred_ovr_raw, y_ovr), 4),
        'ovr_mae': round(mae(pred_ovr_q, y_ovr), 2),
        'off_r': round(pearson(pred_off, y_off), 4),
        'off_mae': round(mae(pred_off, y_off), 2),
        'def_r': round(pearson(pred_def, y_def), 4),
        'def_mae': round(mae(pred_def, y_def), 2),
    }
    for attr in ATTRS:
        pa = [predict(w_attrs[attr], x) for x in X_attr]
        metrics[f'{attr}_r'] = round(pearson(pa, y_attrs[attr]), 4)
        metrics[f'{attr}_mae'] = round(mae(pa, y_attrs[attr]), 2)

    return {
        'version': 2,
        'features': CORE_FEATURES,
        'ovr': [round(v, 6) for v in w_ovr],
        'off': [round(v, 6) for v in w_off],
        'def': [round(v, 6) for v in w_def],
        'attrs': {a: [round(v, 6) for v in w] for a, w in w_attrs.items()},
        'metrics': metrics,
    }


def draft_prior_ovr(draft_round: float | int | None, draft_number: float | int | None) -> float:
    """Starting OVR prior ONLY for actual rookies with low NBA minutes."""
    if not draft_number or draft_number <= 0:
        return 68.5
    pick = int(draft_number)
    if pick == 1:
        return 78.5
    if pick <= 3:
        return 76.5
    if pick <= 6:
        return 75.0
    if pick <= 14:
        return 73.5
    if pick <= 30:
        return 71.5
    return 69.5


def _pos_group(pos: str) -> str:
    if pos in ('PG', 'SG'):
        return 'G'
    if pos in ('SF', 'PF'):
        return 'W'
    return 'C'


def score_league(
    player_entries: list[dict],
    params: dict,
    season_start_year: int,
    season_scale: float = 1.0,
    completed_season: bool = False,
) -> list[dict]:
    """Compute aligned 60-99 OFF, DEF, OVR (65-96 tiers), attributes, usage, and ts.

    Each entry in `player_entries` contains:
      cur_mp, cur_feats, p1_mp, p1_feats, p2_mp, p2_feats,
      old_player (dict|None), pos, age, draft_year, draft_round, draft_number
    """
    n = len(player_entries)
    off_raws: list[float] = []
    def_raws: list[float] = []
    impact_raws: list[float] = []
    groups: list[str] = []
    attrs_list: list[dict[str, int]] = []
    usage_ts_list: list[tuple[float, float]] = []
    penalties: list[float] = []
    rookie_anchors: list[float | None] = []
    mp_eff_list: list[float] = []

    for e in player_entries:
        cur_mp = e['cur_mp']
        p1_mp = e['p1_mp']
        p2_mp = e['p2_mp']
        age = e['age']
        pos = e.get('pos', 'SF')
        group = _pos_group(pos)
        groups.append(group)
        dy = int(e['draft_year']) if e.get('draft_year') else None
        is_rookie = (dy is not None and dy >= season_start_year) or (
            dy == season_start_year - 1 and age <= 21 and p1_mp == 0 and p2_mp == 0
        )

        eff_mp, bf = blend_3season_features(
            cur_mp,
            e['cur_feats'] if cur_mp > 0 else None,
            p1_mp,
            e['p1_feats'] if p1_mp > 0 else None,
            p2_mp,
            e['p2_feats'] if p2_mp > 0 else None,
            w1=0.15 if completed_season else 0.45,
            w2=0.0 if completed_season else 0.16,
            shrink_k=360.0 if completed_season else 320.0,
            season_scale=season_scale,
        )
        vec = feature_vector(bf)
        mp_eff_list.append(bf['mpg'])

        # 1. Attributes (7 skills on 55-99 scale)
        total_recent_mp = cur_mp + p1_mp + p2_mp * 0.5
        if total_recent_mp < 160:
            base_a = 70 if is_rookie else 66
            attrs = {a: base_a for a in ATTRS}
        else:
            attrs = {
                a: int(round(clamp(predict(params['attrs'][a], vec), 55, 99)))
                for a in ATTRS
            }
        attrs_list.append(attrs)

        # 2. Raw offensive score: combines calibrated offense model with scoring/creation volume
        #    so low-usage rim-runners (13% USG) don't masquerade as 86-OFF creators.
        pred_off = predict(params['off'], vec)
        off_skill = attrs['shooting'] * 0.34 + attrs['finishing'] * 0.34 + attrs['playmaking'] * 0.32
        volume_bonus = clamp((bf['usg'] - 17.5) * 0.18 + (bf['pts36'] - 15.0) * 0.14 + (bf['mpg'] - 20.0) * 0.08, -3.5, 4.5)
        off_raw = 0.70 * pred_off + 0.30 * (off_skill * 0.16 + 64.0) + volume_bonus

        # 3. Raw defensive score: role-aware skill + heavily shrunk team-relative defense + minutes.
        #    Uses STL/BLK/perimeterD/interiorD by role instead of uncontested guard rebounds.
        pred_def = predict(params['def'], vec)
        if group == 'G':
            role_def_skill = 0.72 * attrs['perimeterD'] + 0.10 * attrs['interiorD'] + 0.18 * attrs['athleticism']
            box_def = (bf['stl36'] - 1.1) * 1.4 + (bf['blk36'] - 0.3) * 0.6 + bf['rel_def_rtg'] * 0.45
        elif group == 'W':
            role_def_skill = 0.50 * attrs['perimeterD'] + 0.28 * attrs['interiorD'] + 0.12 * attrs['rebounding'] + 0.10 * attrs['athleticism']
            box_def = (bf['stl36'] - 1.0) * 1.2 + (bf['blk36'] - 0.5) * 0.9 + bf['rel_def_rtg'] * 0.45
        else:  # 'C'
            role_def_skill = 0.18 * attrs['perimeterD'] + 0.56 * attrs['interiorD'] + 0.26 * attrs['rebounding']
            box_def = (bf['blk36'] - 1.1) * 1.1 + (bf['stl36'] - 0.7) * 0.8 + bf['rel_def_rtg'] * 0.45
        min_def_factor = clamp((bf['mpg'] - 18.0) * 0.035, -1.2, 0.5)
        def_raw = 0.28 * pred_def + 0.47 * (role_def_skill * 0.16 + 62.0) + 0.25 * (74.0 + box_def) + min_def_factor

        # 4. Calibrated overall impact score (with low-usage & low-minute guardrails)
        pred_ovr = predict(params['ovr'], vec)
        if bf['mpg'] < 20.0 and not is_rookie:
            pred_ovr -= (20.0 - bf['mpg']) * 0.22
        if bf['usg'] < 15.0:
            pred_ovr -= (15.0 - bf['usg']) * 0.35

        # In completed 82-game historical eras, team-season net rating (shrunk by
        # minutes) captures real lineup synergy/defense across a full season, and
        # severe season-long injury absences (<900 min) gently taper era impact.
        if completed_season and cur_mp > 0:
            team_net_s = float(e.get('team_net_rtg') or 0.0)
            net_trust = cur_mp / (cur_mp + 900.0)
            team_ctx = clamp(team_net_s, -12.0, 12.0) * 0.24 * net_trust
            off_raw += team_ctx * 0.45
            def_raw += team_ctx * 0.45
            pred_ovr += team_ctx * 1.15
            if cur_mp < 900.0:
                pred_ovr -= (900.0 - cur_mp) / 900.0 * 2.2

        # 5. Absence / age realism adjustments (fixes Ben Simmons 82 & 37yo 0-GP veterans)
        penalty = 0.0
        if cur_mp == 0 and not is_rookie:
            if p1_mp == 0 and p2_mp < 200:
                penalty = -8.0
            elif p1_mp == 0:
                penalty = -3.0 - max(0, age - 30) * 0.4
            elif age >= 31:
                penalty = -min(3.5, (age - 30) * 0.45)

        r_anchor = None
        if is_rookie and cur_mp < 120:
            r_anchor = draft_prior_ovr(e.get('draft_round'), e.get('draft_number'))

        off_raws.append(off_raw + penalty * 0.45)
        def_raws.append(def_raw + penalty * 0.45)
        impact_raws.append(pred_ovr + penalty)
        penalties.append(penalty)
        rookie_anchors.append(r_anchor)

        # Usage and TS% regressed cleanly to league mean by minutes.
        cur_f = e['cur_feats'] if cur_mp > 0 else None
        p1_f = e['p1_feats'] if p1_mp > 0 else None
        p2_f = e['p2_feats'] if p2_mp > 0 else None
        w2_u = 0.35 if (p1_mp < 100 and p2_mp >= 400) else 0.12
        u_num = (
            (cur_f['usg'] * cur_mp if cur_f else 0.0)
            + (p1_f['usg'] * p1_mp * 0.45 if p1_f else 0.0)
            + (p2_f['usg'] * p2_mp * w2_u if p2_f else 0.0)
            + 17.5 * 120.0
        )
        u_den = cur_mp + p1_mp * 0.45 + p2_mp * w2_u + 120.0
        usage = round(clamp(u_num / u_den, 10.0, 38.0), 1)

        t_num = (
            (cur_f['ts'] * cur_mp if cur_f else 0.0)
            + (p1_f['ts'] * p1_mp * 0.45 if p1_f else 0.0)
            + (p2_f['ts'] * p2_mp * w2_u if p2_f else 0.0)
            + 0.555 * 160.0
        )
        t_den = cur_mp + p1_mp * 0.45 + p2_mp * w2_u + 160.0
        ts = round(clamp(t_num / t_den, 0.42, 0.72), 3)
        usage_ts_list.append((usage, ts))

    # Partially de-bias def_raw across positional groups (guards vs wings vs centers)
    # while preserving a small realistic rim-protector premium for elite bigs (+0.35).
    overall_def_mean = sum(def_raws) / max(1, n)
    group_means = {}
    for g in ('G', 'W', 'C'):
        vals = [d for d, gr in zip(def_raws, groups) if gr == g]
        group_means[g] = (sum(vals) / len(vals)) if vals else overall_def_mean
    group_target_offset = {'G': -0.15, 'W': 0.0, 'C': 0.25}
    def_raws_balanced = [
        d - 0.75 * (group_means[gr] - overall_def_mean) + group_target_offset[gr]
        for d, gr in zip(def_raws, groups)
    ]

    # Map OFF and DEF onto full, visually coherent 64-98 scales.
    off_curve = build_curve(OFF_TIER_ANCHORS, n)
    def_curve = build_curve(DEF_TIER_ANCHORS, n)
    off_mapped = [int(round(clamp(v, 60, 98))) for v in quantile_map(off_raws, off_curve)]
    def_mapped = [int(round(clamp(v, 60, 98))) for v in quantile_map(def_raws_balanced, def_curve)]

    # Build OVR coherently from OFF, DEF, elite offensive ceiling, and calibrated overall impact.
    ovr_curve = build_curve(OVR_TIER_ANCHORS, n)
    impact_mapped = quantile_map(impact_raws, ovr_curve)

    ovr_composite: list[float] = []
    for i, e in enumerate(player_entries):
        o = float(off_mapped[i])
        d = float(def_mapped[i])
        # Offense scales significantly higher than individual defense in NBA value;
        # star ceiling rewards elite offensive creation + true two-way dominance.
        star_ceil = 0.16 * max(0.0, o - 78.0) + 0.06 * max(0.0, d - 82.0)
        two_way = 0.66 * o + 0.34 * d + star_ceil
        score = 0.55 * two_way + 0.45 * impact_mapped[i]
        if rookie_anchors[i] is not None:
            w_live = e['cur_mp'] / (e['cur_mp'] + 180.0)
            score = w_live * score + (1.0 - w_live) * rookie_anchors[i]
        ovr_composite.append(score)

    ovr_mapped = [int(round(clamp(v, 65, 96))) for v in quantile_map(ovr_composite, ovr_curve)]

    # Final sanity alignment: for low-minute rookies with anchor, align OFF/DEF around their OVR
    # so a #1 pick with 0 GP doesn't show OVR 78 | OFF 68 | DEF 68.
    results = []
    for i, e in enumerate(player_entries):
        ovr = ovr_mapped[i]
        off = off_mapped[i]
        dfn = def_mapped[i]
        attrs = attrs_list[i]
        if rookie_anchors[i] is not None and e['cur_mp'] < 60:
            off = int(round(clamp(ovr + (off - dfn) * 0.25, 64, 86)))
            dfn = int(round(clamp(ovr - (off - dfn) * 0.25, 64, 86)))
            base_a = int(round(clamp(ovr - 2, 64, 82)))
            attrs = {a: base_a for a in ATTRS}

        results.append({
            'ovr': ovr,
            'off': off,
            'def': dfn,
            'attributes': attrs,
            'usage': usage_ts_list[i][0],
            'ts': usage_ts_list[i][1],
        })
    return results


def potential_grade(age: int, ovr: int, draft_number: int | None = None) -> str:
    if age <= 22:
        if ovr >= 76 or (draft_number and draft_number <= 5) or age <= 20:
            return 'A'
        return 'B'
    if age <= 24:
        return 'A' if ovr >= 82 else 'B'
    if age <= 29:
        return 'C'
    return 'D'


def synthetic_salary(ovr: int, seed_str: str) -> int:
    """Fallback salary on the 2026-27 cap scale when ESPN has no contract listed."""
    rng = random.Random(seed_str)
    base = 1_400_000 * math.exp(0.116 * (ovr - 65))
    val = clamp(base * rng.uniform(0.92, 1.08), 1_200_000, 56_000_000)
    return int(round(val / 1000.0) * 1000)
