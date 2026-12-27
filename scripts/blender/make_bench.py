"""Generate the procedural 3D NBA bench players & head coaches GLB asset (v2).

Usage (Blender 5.3, headless):
  blender -b --factory-startup --python scripts/blender/make_bench.py [-- out.glb]

Units:
  1 unit = 1 FOOT. Reference standing height = 6.50 ft, origin at floor (y = 0),
  front = +z, Y-up in glTF (export_yup=True).

Named meshes (2 topology-identical pose triplets, <= 900 tris each, GLB <= 150 KB):
  bench_player_sit      - seated on bench_chair (y~1.48), leaning forward, forearms on thighs
  bench_player_sit_back - seated on bench_chair, leaning back against backrest, hands in lap
  bench_player_up       - standing in front of seat, both arms raised celebrating
  bench_coach_a         - standing, arms crossed flush across chest
  bench_coach_b         - standing, right arm pointing toward the court (+z)
  bench_coach_c         - standing, hands cupped/clapping near mouth shouting plays

Vertex colors (COLOR_0, pure linear part-mask for per-instance shader tinting):
  R = (1, 0, 0, 1) skin (face, ears, neck, forearms/hands, calves)
  G = (0, 1, 0, 1) top garment (warm-up shirt & sleeves, or suit jacket / half-zip)
  B = (0, 0, 1, 1) bottom garment (warm-up shorts, or trousers + jacket V-lapel)
  Black = (0, 0, 0, 1) own dark color (short hair, eyes/brows, center tie/placket, shoes)
"""

import json
import math
import os
import struct
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------
# Budgets & manifest validated against the exported GLB.
# ---------------------------------------------------------------------------
PLAYER_MESHES = ('bench_player_sit', 'bench_player_sit_back', 'bench_player_up')
COACH_MESHES = ('bench_coach_a', 'bench_coach_b', 'bench_coach_c')
EXPECTED_MESH_NAMES = PLAYER_MESHES + COACH_MESHES

MAX_TRIS_PER_MESH = 900
MAX_GLB_BYTES = 150 * 1024
REF_HEIGHT_FT = 6.50

OUT_PATH = (
    sys.argv[sys.argv.index('--') + 1]
    if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1
    else os.path.join('assets', 'models', 'bench.glb')
)

# Pure linear RGB masks (identical in linear and sRGB since components are 0 or 1).
MASK_SKIN = (1.0, 0.0, 0.0, 1.0)
MASK_TOP = (0.0, 1.0, 0.0, 1.0)
MASK_BOT = (0.0, 0.0, 1.0, 1.0)
MASK_DARK = (0.0, 0.0, 0.0, 1.0)


# ---------------------------------------------------------------------------
# Coordinate & math helpers (Three.js Y-up, +x left, +y up, +z front).
# ---------------------------------------------------------------------------
def to_bl(p):
    """Map Three.js (x, y, z) to Blender (X, Y, Z) so export_yup=True recovers (x, y, z)."""
    return Vector((float(p[0]), -float(p[2]), float(p[1])))


def to_three(v):
    """Map Blender Vector (X, Y, Z) back to Three.js (x, y, z)."""
    return (v.x, v.z, -v.y)


def rot_yxz_deg(rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    """Right-handed 3x3 rotation matrix R = Ry @ Rx @ Rz in Three.js coordinates."""
    rx = math.radians(rx_deg)
    ry = math.radians(ry_deg)
    rz = math.radians(rz_deg)
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    mx = Matrix(((1.0, 0.0, 0.0), (0.0, cx, -sx), (0.0, sx, cx)))
    my = Matrix(((cy, 0.0, sy), (0.0, 1.0, 0.0), (-sy, 0.0, cy)))
    mz = Matrix(((cz, -sz, 0.0), (sz, cz, 0.0), (0.0, 0.0, 1.0)))
    return my @ mx @ mz


# ---------------------------------------------------------------------------
# Rest-pose skeleton (16 bones, reference height 6.50 ft, feet on y = 0).
# ---------------------------------------------------------------------------
BONE_ORDER = (
    'hips', 'spine', 'chest', 'head',
    'arm_L', 'fore_L', 'hand_L',
    'arm_R', 'fore_R', 'hand_R',
    'thigh_L', 'shin_L', 'foot_L',
    'thigh_R', 'shin_R', 'foot_R',
)

BONE_PARENT = {
    'hips': None,
    'spine': 'hips',
    'chest': 'spine',
    'head': 'chest',
    'arm_L': 'chest',
    'fore_L': 'arm_L',
    'hand_L': 'fore_L',
    'arm_R': 'chest',
    'fore_R': 'arm_R',
    'hand_R': 'fore_R',
    'thigh_L': 'hips',
    'shin_L': 'thigh_L',
    'foot_L': 'shin_L',
    'thigh_R': 'hips',
    'shin_R': 'thigh_R',
    'foot_R': 'shin_R',
}

BONE_REST = {
    'hips': Vector((0.0, 3.08, 0.0)),
    'spine': Vector((0.0, 3.68, 0.0)),
    'chest': Vector((0.0, 4.42, 0.0)),
    'head': Vector((0.0, 5.42, 0.0)),
    'arm_L': Vector((0.64, 4.90, 0.0)),
    'fore_L': Vector((0.68, 3.88, 0.0)),
    'hand_L': Vector((0.70, 2.98, 0.0)),
    'arm_R': Vector((-0.64, 4.90, 0.0)),
    'fore_R': Vector((-0.68, 3.88, 0.0)),
    'hand_R': Vector((-0.70, 2.98, 0.0)),
    'thigh_L': Vector((0.32, 2.98, 0.0)),
    'shin_L': Vector((0.35, 1.74, 0.0)),
    'foot_L': Vector((0.35, 0.30, 0.0)),
    'thigh_R': Vector((-0.32, 2.98, 0.0)),
    'shin_R': Vector((-0.35, 1.74, 0.0)),
    'foot_R': Vector((-0.35, 0.30, 0.0)),
}


# ---------------------------------------------------------------------------
# Pure-triangle canonical body template (fixed topology across all 3 poses).
# ---------------------------------------------------------------------------
class TemplateMesh:
    """Stores rest-pose vertices, per-vertex bone weights, and explicit triangles."""

    def __init__(self):
        self.verts = []      # list[Vector] in Three.js rest coords
        self.weights = []    # list[list[tuple[str, float]]]
        self.tris = []       # list[tuple[int, int, int]]
        self.tri_colors = [] # list[tuple[float, float, float, float]]

    def add_vert(self, p, weights):
        idx = len(self.verts)
        self.verts.append(Vector((float(p[0]), float(p[1]), float(p[2]))))
        total = sum(w for _, w in weights)
        self.weights.append([(b, w / total) for b, w in weights])
        return idx

    def _add_tri(self, a, b, c, color):
        self.tris.append((a, b, c))
        self.tri_colors.append(color)

    def add_front_tri(self, p0, p1, p2, weights, color):
        """Add a single triangle guaranteed to face +z (for flat flush face/lapel details)."""
        v0, v1, v2 = Vector(p0), Vector(p1), Vector(p2)
        n = (v1 - v0).cross(v2 - v0)
        i0 = self.add_vert(v0, weights)
        i1 = self.add_vert(v1, weights)
        i2 = self.add_vert(v2, weights)
        if n.z >= 0.0:
            self._add_tri(i0, i1, i2, color)
        else:
            self._add_tri(i0, i2, i1, color)

    def add_front_quad(self, p0, p1, p2, p3, weights, color):
        """Add a single-sided quad (2 tris) guaranteed to face +z."""
        self.add_front_tri(p0, p1, p2, weights, color)
        self.add_front_tri(p0, p2, p3, weights, color)

    def add_loft(self, rings, ring_weights, color, cap_start=True, cap_end=True):
        """Add a lofted solid with guaranteed outward winding and fixed triangulation."""
        local_rings = []
        for pts, w in zip(rings, ring_weights):
            local_rings.append([self.add_vert(p, w) for p in pts])

        raw_tris = []
        n_rings = len(local_rings)
        n_cols = len(local_rings[0])
        for r in range(n_rings - 1):
            ra = local_rings[r]
            rb = local_rings[r + 1]
            for k in range(n_cols):
                kn = (k + 1) % n_cols
                raw_tris.append((ra[k], ra[kn], rb[kn]))
                raw_tris.append((ra[k], rb[kn], rb[k]))

        if cap_start:
            c0 = sum((self.verts[i] for i in local_rings[0]), Vector()) / n_cols
            ci = self.add_vert(c0, ring_weights[0])
            r0 = local_rings[0]
            for k in range(n_cols):
                raw_tris.append((r0[(k + 1) % n_cols], r0[k], ci))

        if cap_end:
            c1 = sum((self.verts[i] for i in local_rings[-1]), Vector()) / n_cols
            ci = self.add_vert(c1, ring_weights[-1])
            r1 = local_rings[-1]
            for k in range(n_cols):
                raw_tris.append((r1[k], r1[(k + 1) % n_cols], ci))

        # Verify signed volume around local centroid so every solid has outward normals.
        all_vi = [i for ring in local_rings for i in ring]
        ctr = sum((self.verts[i] for i in all_vi), Vector()) / len(all_vi)
        vol = 0.0
        for a, b, c in raw_tris:
            va = self.verts[a] - ctr
            vb = self.verts[b] - ctr
            vc = self.verts[c] - ctr
            vol += va.dot(vb.cross(vc))
        if vol < 0.0:
            raw_tris = [(a, c, b) for a, b, c in raw_tris]

        for a, b, c in raw_tris:
            self._add_tri(a, b, c, color)

    def add_box(self, cx, cy, cz, sx, sy, sz, weights, color, rot_x=0.0, rot_y=0.0, rot_z=0.0):
        """Add an oriented 12-triangle closed box."""
        hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
        rot = rot_yxz_deg(rot_x, rot_y, rot_z)
        center = Vector((cx, cy, cz))
        corners = [
            (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
            (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
        ]
        vi = [self.add_vert(center + rot @ Vector(p), weights) for p in corners]
        quads = (
            (0, 3, 2, 1), (4, 5, 6, 7),
            (0, 1, 5, 4), (2, 3, 7, 6),
            (0, 4, 7, 3), (1, 2, 6, 5),
        )
        for q0, q1, q2, q3 in quads:
            self._add_tri(vi[q0], vi[q1], vi[q2], color)
            self._add_tri(vi[q0], vi[q2], vi[q3], color)


def oval_ring(cx, cy, cz, rx, rz, n_cols, y_tilt=0.0, sculpt_fn=None):
    """Ring in XZ centered at (cx, cy, cz); col 0 = +z front, col n/2 = -z back."""
    pts = []
    for k in range(n_cols):
        ang = 2.0 * math.pi * k / n_cols
        sa = math.sin(ang)
        ca = math.cos(ang)
        x = cx + sa * rx
        z = cz + ca * rz
        y = cy + ca * y_tilt
        if sculpt_fn is not None:
            x, y, z = sculpt_fn(k, ang, sa, ca, x, y, z)
        pts.append((x, y, z))
    return pts


# ---------------------------------------------------------------------------
# Sculpted low-poly human builder (<= 900 tris, readable at 30 ft).
# ---------------------------------------------------------------------------
def build_person_template(kind):
    """Build rest-pose canonical mesh for 'player' (warm-up) or 'coach' (suit/half-zip)."""
    is_coach = kind == 'coach'
    tm = TemplateMesh()

    # --- 1. Head with readable nose, brow ridge, jaw & chin (120 tris) ---
    n_head = 10
    head_specs = [
        # (y, rx, rz, cz, nose_push, chin_push, brow_push, jaw_taper)
        (5.56, 0.182, 0.215, 0.015, 0.000, 0.054, 0.000, 0.16),  # chin / jaw
        (5.74, 0.236, 0.272, 0.010, 0.008, 0.014, 0.000, 0.05),  # mouth / under-nose
        (5.89, 0.258, 0.298, 0.005, 0.078, 0.000, 0.000, 0.00),  # nose tip / cheeks
        (6.05, 0.264, 0.308, 0.002, 0.030, 0.000, 0.028, 0.00),  # eyes / brow ridge
        (6.25, 0.246, 0.292, -0.004, 0.000, 0.000, 0.000, 0.00), # upper forehead
        (6.44, 0.148, 0.178, -0.006, 0.000, 0.000, 0.000, 0.00), # crown ring
    ]
    head_rings = []
    head_w = [[('head', 1.0)] for _ in head_specs]
    for y, rx, rz, cz, nose_p, chin_p, brow_p, jaw_t in head_specs:
        def _sculpt(k, ang, sa, ca, x, yy, z, np=nose_p, cp=chin_p, bp=brow_p, jt=jaw_t):
            if ca > 0.0:
                x *= 1.0 - jt * (ca * ca)
                if k == 0:
                    z += np + cp + bp
                elif k in (1, n_head - 1):
                    z += bp * 0.72 + cp * 0.24
            return x, yy, z
        head_rings.append(oval_ring(0.0, y, cz, rx, rz, n_head, sculpt_fn=_sculpt))
    tm.add_loft(head_rings, head_w, MASK_SKIN, cap_start=True, cap_end=True)

    # --- 1b. Simple dark eyes & eyebrows (4 tris total, MASK_DARK, +0.017 ft proud of face facet) ---
    head_only = [('head', 1.0)]
    for sx in (-1.0, 1.0):
        # Eyebrow ridge (1 crisp triangle per side, following k0..k1 skull plane)
        tm.add_front_tri(
            (sx * 0.048, 6.070, 0.348),
            (sx * 0.146, 6.065, 0.290),
            (sx * 0.096, 6.102, 0.312),
            head_only, MASK_DARK,
        )
        # Eye socket/iris wedge (1 crisp triangle per side)
        tm.add_front_tri(
            (sx * 0.056, 6.036, 0.350),
            (sx * 0.136, 6.034, 0.298),
            (sx * 0.096, 5.988, 0.320),
            head_only, MASK_DARK,
        )

    # --- 2. Sculpted ears on sides of head (2 x 12 = 24 tris) ---
    for sx in (-1.0, 1.0):
        tm.add_box(sx * 0.268, 5.94, -0.02, 0.055, 0.18, 0.11, head_only, MASK_SKIN, rot_x=-10.0)

    # --- 3. Short hair cap hugging upper skull, temples & nape (60 tris, closed) ---
    hair_rings = [
        oval_ring(0.0, 5.96, -0.016, 0.268, 0.314, n_head, y_tilt=0.14),
        oval_ring(0.0, 6.26, -0.012, 0.260, 0.308, n_head, y_tilt=0.04),
        oval_ring(0.0, REF_HEIGHT_FT, -0.010, 0.145, 0.182, n_head, y_tilt=0.00),
    ]
    tm.add_loft(hair_rings, [head_only] * 3, MASK_DARK, cap_start=True, cap_end=True)

    # --- 4. Athletic short thick neck closing cleanly into jaw & collar (24 tris) ---
    # Exposed neck height 5.32..5.56 (0.24 ft, ~35% shorter); radius ~0.24 (+20% thicker);
    # top ring buries into jaw (y = 5.66) so no dark gap ever opens under the chin.
    neck_rings = [
        oval_ring(0.0, 5.24, -0.01, 0.255, 0.245, 6),
        oval_ring(0.0, 5.44, 0.00, 0.240, 0.236, 6),
        oval_ring(0.0, 5.66, 0.01, 0.230, 0.238, 6),
    ]
    neck_w = [
        [('chest', 0.85), ('head', 0.15)],
        [('chest', 0.30), ('head', 0.70)],
        [('head', 1.0)],
    ]
    tm.add_loft(neck_rings, neck_w, MASK_SKIN, cap_start=False, cap_end=False)

    # --- 5. Torso with curved trapezius slope & collar hugging neck (120 tris) ---
    n_torso = 10
    torso_specs = [
        # (y, rx, rz, cz, weights)
        (3.18 if not is_coach else 2.98, 0.56 if not is_coach else 0.59, 0.34 if not is_coach else 0.38, 0.00, [('hips', 0.70), ('spine', 0.30)]),
        (3.74, 0.55 if not is_coach else 0.58, 0.34 if not is_coach else 0.37, 0.01, [('spine', 0.85), ('hips', 0.15)]),
        (4.36, 0.63 if not is_coach else 0.64, 0.38 if not is_coach else 0.40, 0.01, [('chest', 0.70), ('spine', 0.30)]),
        (4.92, 0.74 if not is_coach else 0.76, 0.37 if not is_coach else 0.39, 0.00, [('chest', 1.0)]),
        (5.16, 0.54 if not is_coach else 0.56, 0.32 if not is_coach else 0.33, -0.005, [('chest', 1.0)]),
        (5.32, 0.262, 0.252, -0.005, [('chest', 1.0)]),  # collar flush against 0.245 neck
    ]
    torso_rings = [oval_ring(0.0, y, cz, rx, rz, n_torso) for (y, rx, rz, cz, _) in torso_specs]
    torso_w = [w for (_, _, _, _, w) in torso_specs]
    tm.add_loft(torso_rings, torso_w, MASK_TOP, cap_start=True, cap_end=True)

    # Coach clean V-lapel bent at chest peak (y=4.92) so it hugs the convex chest without burying (12 tris).
    if is_coach:
        lapel_w = [('chest', 1.0)]
        for sx in (-1.0, 1.0):
            # Upper lapel segment (collar y=5.26 -> chest peak y=4.92)
            tm.add_front_quad(
                (sx * 0.11, 5.26, 0.269),
                (sx * 0.22, 5.24, 0.246),
                (sx * 0.18, 4.92, 0.378),
                (sx * 0.07, 4.92, 0.396),
                lapel_w, MASK_BOT,
            )
            # Lower lapel segment (chest peak y=4.92 -> V-point y=4.46)
            tm.add_front_quad(
                (sx * 0.07, 4.92, 0.396),
                (sx * 0.18, 4.92, 0.378),
                (sx * 0.10, 4.46, 0.404),
                (sx * 0.03, 4.46, 0.418),
                lapel_w, MASK_BOT,
            )
        # Crisp center V shirt/tie (or half-zip placket in 2021+), proud +0.005 over chest curve
        tm.add_front_quad(
            (-0.075, 5.25, 0.284),
            (0.075, 5.25, 0.284),
            (0.045, 4.92, 0.412),
            (-0.045, 4.92, 0.412),
            lapel_w, MASK_DARK,
        )
        tm.add_front_quad(
            (-0.045, 4.92, 0.412),
            (0.045, 4.92, 0.412),
            (0.022, 4.46, 0.428),
            (-0.022, 4.46, 0.428),
            lapel_w, MASK_DARK,
        )

    # --- 6. Pelvis / shorts waist / trousers seat (48 tris) ---
    pelvis_rings = [
        oval_ring(0.0, 2.86, 0.00, 0.50, 0.34, 8),
        oval_ring(0.0, 3.10, 0.00, 0.54, 0.35, 8),
        oval_ring(0.0, 3.38, 0.00, 0.52, 0.34, 8),
    ]
    pelvis_w = [
        [('hips', 1.0)],
        [('hips', 1.0)],
        [('hips', 0.65), ('spine', 0.35)],
    ]
    tm.add_loft(pelvis_rings, pelvis_w, MASK_BOT, cap_start=True, cap_end=True)

    # --- 7. Arms with rounded deltoids inside torso, straight cuffs & hands with thumb ---
    for side, sx in (('L', 1.0), ('R', -1.0)):
        arm_b = f'arm_{side}'
        fore_b = f'fore_{side}'
        hand_b = f'hand_{side}'
        # Shoulder pivot tucked inside torso (0.64 vs torso 0.74); rigid arm_b weight on the
        # entire deltoid dome prevents shoulder-pad spikes and sleeve inversion at -168 deg!
        sh_x = 0.64 * sx
        el_x = 0.68 * sx
        wr_x = 0.70 * sx

        if not is_coach:
            # Rounded shoulder dome + short sleeve with flat straight cuff hem (42 tris)
            sl_rings = [
                oval_ring(sh_x - 0.04 * sx, 5.04, 0.0, 0.15, 0.15, 6),  # rounded deltoid dome inside torso
                oval_ring(sh_x + 0.02 * sx, 4.88, 0.0, 0.215, 0.215, 6),
                oval_ring(sh_x + 0.04 * sx, 4.42, 0.0, 0.210, 0.210, 6), # straight horizontal sleeve hem
                oval_ring(sh_x + 0.04 * sx, 4.42, 0.0, 0.165, 0.165, 6), # clean tucked cuff edge (no teeth)
            ]
            sl_w = [[(arm_b, 1.0)]] * 4
            tm.add_loft(sl_rings, sl_w, MASK_TOP, cap_start=True, cap_end=False)

            # Bare upper-to-lower arm + hand (starts cleanly inside straight sleeve cuff, 60 tris)
            arm_rings = [
                oval_ring(sh_x + 0.04 * sx, 4.46, 0.0, 0.162, 0.162, 6),
                oval_ring(el_x, 3.88, 0.0, 0.158, 0.158, 6),
                oval_ring(wr_x, 2.98, 0.0, 0.112, 0.108, 6),
                oval_ring(wr_x, 2.70, 0.02, 0.132, 0.072, 6),  # palm
                oval_ring(wr_x, 2.44, 0.04, 0.092, 0.046, 6),  # fingertips
            ]
            arm_w = [
                [(arm_b, 1.0)],
                [(arm_b, 0.50), (fore_b, 0.50)],
                [(fore_b, 0.65), (hand_b, 0.35)],
                [(hand_b, 1.0)],
                [(hand_b, 1.0)],
            ]
            tm.add_loft(arm_rings, arm_w, MASK_SKIN, cap_start=True, cap_end=True)
        else:
            # Rounded shoulder dome + full tailored sleeve with straight wrist cuff (54 tris)
            sl_rings = [
                oval_ring(sh_x - 0.04 * sx, 5.04, 0.0, 0.155, 0.155, 6),
                oval_ring(sh_x + 0.02 * sx, 4.88, 0.0, 0.220, 0.220, 6),
                oval_ring(el_x, 3.88, 0.0, 0.192, 0.192, 6),
                oval_ring(wr_x, 2.98, 0.0, 0.148, 0.144, 6),
                oval_ring(wr_x, 2.98, 0.0, 0.112, 0.106, 6),  # tucked straight cuff
            ]
            sl_w = [
                [(arm_b, 1.0)],
                [(arm_b, 1.0)],
                [(arm_b, 0.50), (fore_b, 0.50)],
                [(fore_b, 1.0)],
                [(fore_b, 1.0)],
            ]
            tm.add_loft(sl_rings, sl_w, MASK_TOP, cap_start=True, cap_end=False)

            # Exposed hand from wrist cuff to fingertips (36 tris)
            hd_rings = [
                oval_ring(wr_x, 3.00, 0.0, 0.108, 0.100, 6),
                oval_ring(wr_x, 2.70, 0.02, 0.132, 0.072, 6),
                oval_ring(wr_x, 2.44, 0.04, 0.092, 0.046, 6),
            ]
            hd_w = [
                [(fore_b, 0.50), (hand_b, 0.50)],
                [(hand_b, 1.0)],
                [(hand_b, 1.0)],
            ]
            tm.add_loft(hd_rings, hd_w, MASK_SKIN, cap_start=True, cap_end=True)

        # Thumb angled inward toward body midline and slightly forward (12 tris)
        tm.add_box(
            wr_x - 0.105 * sx, 2.72, 0.075,
            0.072, 0.19, 0.062,
            [(hand_b, 1.0)], MASK_SKIN,
            rot_x=14.0, rot_z=28.0 * sx,
        )

    # --- 8. Legs: straight-hem shorts + bare calves (player) or full trousers (coach) ---
    for side, sx in (('L', 1.0), ('R', -1.0)):
        th_b = f'thigh_{side}'
        sh_b = f'shin_{side}'
        ft_b = f'foot_{side}'
        hx = 0.32 * sx
        kx = 0.35 * sx

        if not is_coach:
            # Basketball warm-up shorts with flat straight horizontal hem at y=2.08 (42 tris)
            sh_rings = [
                oval_ring(hx, 2.98, 0.0, 0.28, 0.28, 6),
                oval_ring(kx, 2.48, 0.0, 0.27, 0.27, 6),
                oval_ring(kx, 2.08, 0.0, 0.262, 0.262, 6),  # straight horizontal hem
                oval_ring(kx, 2.08, 0.0, 0.200, 0.200, 6),  # clean tucked inner hem (no teeth)
            ]
            sh_w = [
                [('hips', 0.45), (th_b, 0.55)],
                [(th_b, 1.0)],
                [(th_b, 1.0)],
                [(th_b, 1.0)],
            ]
            tm.add_loft(sh_rings, sh_w, MASK_BOT, cap_start=True, cap_end=False)

            # Bare knee, calf & ankle starting strictly inside shorts hem (48 tris)
            lg_rings = [
                oval_ring(kx, 2.12, 0.0, 0.196, 0.196, 6),
                oval_ring(kx, 1.74, 0.0, 0.184, 0.184, 6),
                oval_ring(kx, 1.14, -0.02, 0.175, 0.184, 6),
                oval_ring(kx, 0.28, 0.0, 0.135, 0.140, 6),
            ]
            lg_w = [
                [(th_b, 1.0)],
                [(th_b, 0.45), (sh_b, 0.55)],
                [(sh_b, 1.0)],
                [(sh_b, 0.80), (ft_b, 0.20)],
            ]
            tm.add_loft(lg_rings, lg_w, MASK_SKIN, cap_start=True, cap_end=True)
        else:
            # Full tailored trousers down to shoe collar (60 tris)
            pt_rings = [
                oval_ring(hx, 2.98, 0.0, 0.30, 0.30, 6),
                oval_ring(kx, 2.36, 0.0, 0.26, 0.26, 6),
                oval_ring(kx, 1.74, 0.0, 0.23, 0.23, 6),
                oval_ring(kx, 1.02, -0.01, 0.21, 0.21, 6),
                oval_ring(kx, 0.24, 0.01, 0.19, 0.20, 6),
            ]
            pt_w = [
                [('hips', 0.45), (th_b, 0.55)],
                [(th_b, 1.0)],
                [(th_b, 0.45), (sh_b, 0.55)],
                [(sh_b, 1.0)],
                [(sh_b, 0.85), (ft_b, 0.15)],
            ]
            tm.add_loft(pt_rings, pt_w, MASK_BOT, cap_start=True, cap_end=True)

        # --- 9. Sculpted sneaker / dress shoe (MASK_DARK, 36 tris per foot) ---
        foot_w = [(ft_b, 1.0)]
        shoe_w_hw = 0.165 if not is_coach else 0.150
        shoe_h = 0.32 if not is_coach else 0.26
        foot_rings = []
        for z_pos, hw, y_bot, y_top in (
            (-0.20, shoe_w_hw * 0.86, 0.00, shoe_h),
            (0.10, shoe_w_hw * 1.02, 0.00, shoe_h * 0.86),
            (0.44, shoe_w_hw * 0.72, 0.01, shoe_h * 0.42),
        ):
            ym = 0.5 * (y_bot + y_top)
            ring = [
                (kx - hw * 0.88, y_bot, z_pos),
                (kx + hw * 0.88, y_bot, z_pos),
                (kx + hw, ym, z_pos),
                (kx + hw * 0.65, y_top, z_pos),
                (kx - hw * 0.65, y_top, z_pos),
                (kx - hw, ym, z_pos),
            ]
            foot_rings.append(ring)
        tm.add_loft(foot_rings, [foot_w] * 3, MASK_DARK, cap_start=True, cap_end=True)

    return tm


# ---------------------------------------------------------------------------
# Pose definitions (rigid bone transforms + smooth joints, floor-snapped).
# ---------------------------------------------------------------------------
PLAYER_POSES = {
    # Leaning forward with elbows/forearms resting directly on thighs and hands relaxed between knees.
    'bench_player_sit': {
        'root_offset': (0.0, -1.40, -0.18),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (38.0, 0.0, 0.0),
            'chest': (22.0, 0.0, 0.0),
            'head': (-46.0, 0.0, 0.0),
            'arm_L': (-52.0, 0.0, -6.0),
            'fore_L': (-72.0, -40.0, 0.0),
            'hand_L': (42.0, 0.0, 0.0),
            'arm_R': (-52.0, 0.0, 6.0),
            'fore_R': (-72.0, 40.0, 0.0),
            'hand_R': (42.0, 0.0, 0.0),
            'thigh_L': (-92.0, 11.0, 2.0),
            'shin_L': (106.0, 0.0, 0.0),
            'foot_L': (-14.0, 0.0, 0.0),
            'thigh_R': (-92.0, -11.0, -2.0),
            'shin_R': (106.0, 0.0, 0.0),
            'foot_R': (-14.0, 0.0, 0.0),
        },
    },
    # Reclined comfortably against backrest with forearms angled inward and hands resting in lap.
    'bench_player_sit_back': {
        'root_offset': (0.0, -1.40, -0.18),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (-4.0, 0.0, 0.0),
            'chest': (-3.0, 0.0, 0.0),
            'head': (6.0, 0.0, 0.0),
            'arm_L': (-8.0, 0.0, 3.0),
            'fore_L': (-26.0, -48.0, -14.0),
            'hand_L': (18.0, -10.0, -8.0),
            'arm_R': (-8.0, 0.0, -3.0),
            'fore_R': (-26.0, 48.0, 14.0),
            'hand_R': (18.0, 10.0, 8.0),
            'thigh_L': (-92.0, 11.0, 2.0),
            'shin_L': (106.0, 0.0, 0.0),
            'foot_L': (-14.0, 0.0, 0.0),
            'thigh_R': (-92.0, -11.0, -2.0),
            'shin_R': (106.0, 0.0, 0.0),
            'foot_R': (-14.0, 0.0, 0.0),
        },
    },
    # Standing in front of seat cheering, arms raised narrow enough to clear neighbors (|x| <= 1.04).
    'bench_player_up': {
        'root_offset': (0.0, 0.0, 0.72),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (-2.0, 0.0, 0.0),
            'chest': (-3.0, 0.0, 0.0),
            'head': (-5.0, 0.0, 0.0),
            'arm_L': (-168.0, 0.0, 2.0),
            'fore_L': (-6.0, 0.0, -4.0),
            'hand_L': (0.0, 0.0, 0.0),
            'arm_R': (-168.0, 0.0, -2.0),
            'fore_R': (-6.0, 0.0, 4.0),
            'hand_R': (0.0, 0.0, 0.0),
            'thigh_L': (-3.0, 0.0, 2.5),
            'shin_L': (5.0, 0.0, 0.0),
            'foot_L': (-2.0, 0.0, 0.0),
            'thigh_R': (-3.0, 0.0, -2.5),
            'shin_R': (5.0, 0.0, 0.0),
            'foot_R': (-2.0, 0.0, 0.0),
        },
    },
}

COACH_POSES = {
    # Standing with arms folded flush in front of chest (left above right), hands tucked under opposite biceps.
    'bench_coach_a': {
        'root_offset': (0.0, 0.0, 0.0),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (0.0, 0.0, 0.0),
            'chest': (0.0, 0.0, 0.0),
            'head': (0.0, 0.0, 0.0),
            'arm_L': (-28.0, 0.0, 5.0),
            'fore_L': (0.0, 2.0, -98.0),
            'hand_L': (0.0, -24.0, -4.0),
            'arm_R': (-24.0, 0.0, -5.0),
            'fore_R': (0.0, -2.0, 90.0),
            'hand_R': (0.0, 24.0, 4.0),
            'thigh_L': (0.0, 0.0, 2.5),
            'shin_L': (0.0, 0.0, -1.5),
            'foot_L': (0.0, 0.0, -1.0),
            'thigh_R': (0.0, 0.0, -2.5),
            'shin_R': (0.0, 0.0, 1.5),
            'foot_R': (0.0, 0.0, 1.0),
        },
    },
    # Standing with right arm (-x) pointing toward court (+z) and left hand resting near hip.
    'bench_coach_b': {
        'root_offset': (0.0, 0.0, 0.0),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (4.0, 5.0, 0.0),
            'chest': (3.0, 5.0, 0.0),
            'head': (-3.0, -8.0, 0.0),
            'arm_L': (-10.0, 0.0, 10.0),
            'fore_L': (-42.0, -20.0, -14.0),
            'hand_L': (0.0, 0.0, 0.0),
            'arm_R': (-86.0, 8.0, -4.0),
            'fore_R': (-10.0, 0.0, 0.0),
            'hand_R': (0.0, 0.0, 0.0),
            'thigh_L': (-3.0, 0.0, 3.0),
            'shin_L': (4.0, 0.0, -2.0),
            'foot_L': (-1.0, 0.0, -1.0),
            'thigh_R': (2.0, 0.0, -3.0),
            'shin_R': (2.0, 0.0, 2.0),
            'foot_R': (-4.0, 0.0, 1.0),
        },
    },
    # Standing leaning slightly forward, hands cupped/clapping near mouth shouting instructions.
    'bench_coach_c': {
        'root_offset': (0.0, 0.0, 0.0),
        'rots': {
            'hips': (0.0, 0.0, 0.0),
            'spine': (8.0, 0.0, 0.0),
            'chest': (6.0, 0.0, 0.0),
            'head': (-8.0, 0.0, 0.0),
            'arm_L': (-64.0, 0.0, -8.0),
            'fore_L': (-68.0, -30.0, -16.0),
            'hand_L': (0.0, 0.0, 0.0),
            'arm_R': (-64.0, 0.0, 8.0),
            'fore_R': (-68.0, 30.0, 16.0),
            'hand_R': (0.0, 0.0, 0.0),
            'thigh_L': (-4.0, 0.0, 3.0),
            'shin_L': (6.0, 0.0, -2.0),
            'foot_L': (-2.0, 0.0, -1.0),
            'thigh_R': (-4.0, 0.0, -3.0),
            'shin_R': (6.0, 0.0, 2.0),
            'foot_R': (-2.0, 0.0, 1.0),
        },
    },
}


def eval_pose_verts(tm, pose_def):
    """Apply hierarchical bone rotations with LBS smoothing and snap lowest point to y = 0."""
    root_off = Vector(pose_def['root_offset'])
    rots = pose_def['rots']
    r_world = {}
    p_world = {}

    for b in BONE_ORDER:
        rx, ry, rz = rots.get(b, (0.0, 0.0, 0.0))
        r_loc = rot_yxz_deg(rx, ry, rz)
        parent = BONE_PARENT[b]
        if parent is None:
            r_world[b] = r_loc
            p_world[b] = BONE_REST[b] + root_off
        else:
            r_world[b] = r_world[parent] @ r_loc
            p_world[b] = p_world[parent] + r_world[parent] @ (BONE_REST[b] - BONE_REST[parent])

    out = []
    min_y = 1e9
    for v_rest, bw in zip(tm.verts, tm.weights):
        acc = Vector((0.0, 0.0, 0.0))
        for b, w in bw:
            acc += (p_world[b] + r_world[b] @ (v_rest - BONE_REST[b])) * w
        if acc.y < min_y:
            min_y = acc.y
        out.append(acc)

    # Plant shoes cleanly on the floor plane (y = 0).
    for v in out:
        v.y -= min_y
    return out


# ---------------------------------------------------------------------------
# Blender mesh creation (identical vertex/triangle order across all 3 poses).
# ---------------------------------------------------------------------------
def build_pose_object(name, tm, posed_verts, scene):
    """Create a smooth-shaded, pure-triangle Blender mesh with CORNER COLOR_0 mask."""
    bm = bmesh.new()
    bm_verts = [bm.verts.new(to_bl(p)) for p in posed_verts]
    bm.verts.ensure_lookup_table()

    for a, b, c in tm.tris:
        f = bm.faces.new((bm_verts[a], bm_verts[b], bm_verts[c]))
        f.smooth = True

    for e in bm.edges:
        e.smooth = True

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])

    if len(mesh.polygons) != len(tm.tri_colors):
        raise RuntimeError(f'Mesh "{name}" polygon count mismatch ({len(mesh.polygons)} vs {len(tm.tri_colors)}).')

    color_attr = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='CORNER')
    mesh.color_attributes.active_color_index = 0
    mesh.color_attributes.render_color_index = 0
    data = color_attr.data
    for poly, rgba in zip(mesh.polygons, tm.tri_colors):
        for loop_idx in poly.loop_indices:
            data[loop_idx].color = rgba

    obj = bpy.data.objects.new(name, mesh)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    scene.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Geometry & binary GLB validation (hard clearances at BENCH_ROW_Z = -33.6).
# ---------------------------------------------------------------------------
def validate_scene_geometry(objs):
    """Validate proportions, floor contact, seat/LED clearances, and neighbor spacing."""
    for name, obj in objs.items():
        mesh = obj.data
        pts = [to_three(v.co) for v in mesh.vertices]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        zs = [p[2] for p in pts]

        if abs(min(ys)) > 0.02:
            raise RuntimeError(f'"{name}" floor mismatch: min_y={min(ys):.4f}')
        if name in ('bench_player_sit', 'bench_player_sit_back'):
            # Bench chairs sit at z = -33.6, LED cabinet rear at -31.275 (2.325 ft clearance).
            low_zs = [z for (_, y, z) in pts if y <= 2.95]
            if low_zs and max(low_zs) > 2.20:
                raise RuntimeError(f'"{name}" extends into LED board (z > 2.20): max_z={max(low_zs):.4f}')
            back_zs = [z for (_, y, z) in pts if 1.95 <= y <= 3.15]
            if back_zs and min(back_zs) < -0.64:
                raise RuntimeError(f'"{name}" clips chair backrest (z < -0.64): min_z={min(back_zs):.4f}')
            if max(abs(x) for x in xs) > 1.03:
                raise RuntimeError(f'"{name}" too wide for 2.1 ft seat pitch: max_|x|={max(abs(x) for x in xs):.4f}')
        elif name == 'bench_player_up':
            low_zs = [z for (_, y, z) in pts if y <= 2.95]
            if low_zs and max(low_zs) > 2.20:
                raise RuntimeError(f'"{name}" extends into LED board (z > 2.20): max_z={max(low_zs):.4f}')
            if max(abs(x) for x in xs) > 1.04:
                raise RuntimeError(f'"{name}" raised arms clip neighbor seat: max_|x|={max(abs(x) for x in xs):.4f}')
        else:
            # Standing coaches: reference height ~6.50 ft.
            if not (6.20 <= max(ys) <= 6.75):
                raise RuntimeError(f'"{name}" standing height out of range: max_y={max(ys):.4f}')


def _read_indices(gltf, bin_chunk, acc_idx):
    """Read raw index list from a glTF accessor for exact topology equality validation."""
    acc = gltf['accessors'][acc_idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    comp = acc['componentType']
    count = acc['count']
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    if comp == 5123:    # UNSIGNED_SHORT
        fmt, step = '<H', 2
    elif comp == 5125:  # UNSIGNED_INT
        fmt, step = '<I', 4
    elif comp == 5121:  # UNSIGNED_BYTE
        fmt, step = '<B', 1
    else:
        raise RuntimeError(f'Unsupported index componentType: {comp}')
    stride = bv.get('byteStride', step)
    return [struct.unpack_from(fmt, bin_chunk, offset + i * stride)[0] for i in range(count)]


def _check_color0_mask(gltf, bin_chunk, acc_idx, name):
    """Ensure COLOR_0 exports all 4 mask channels (R=skin, G=top, B=bottom, dark=black)."""
    acc = gltf['accessors'][acc_idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    comp = acc['componentType']
    n_comp = 4 if acc['type'] == 'VEC4' else 3
    count = acc['count']
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    if comp == 5126:
        fmt, scale, elem = f'<{n_comp}f', 1.0, 4 * n_comp
    elif comp == 5123:
        fmt, scale, elem = f'<{n_comp}H', 1.0 / 65535.0, 2 * n_comp
    elif comp == 5121:
        fmt, scale, elem = f'<{n_comp}B', 1.0 / 255.0, n_comp
    else:
        raise RuntimeError(f'Unsupported COLOR_0 componentType: {comp}')
    stride = bv.get('byteStride', elem)
    seen = {'r': 0, 'g': 0, 'b': 0, 'k': 0}
    for i in range(count):
        vals = struct.unpack_from(fmt, bin_chunk, offset + i * stride)
        r, g, b = vals[0] * scale, vals[1] * scale, vals[2] * scale
        if r > 0.8 and g < 0.2 and b < 0.2:
            seen['r'] += 1
        elif g > 0.8 and r < 0.2 and b < 0.2:
            seen['g'] += 1
        elif b > 0.8 and r < 0.2 and g < 0.2:
            seen['b'] += 1
        elif r < 0.2 and g < 0.2 and b < 0.2:
            seen['k'] += 1
    if any(v == 0 for v in seen.values()):
        raise RuntimeError(f'Mesh "{name}" COLOR_0 mask missing part channel(s): {seen}')


def validate_glb(glb_path):
    """Verify GLB size, budgets, COLOR_0 masks, and exact vertex/index parity per pose group."""
    size_bytes = os.path.getsize(glb_path)
    if size_bytes > MAX_GLB_BYTES:
        raise RuntimeError(f'GLB exceeds {MAX_GLB_BYTES} bytes: {size_bytes} bytes.')

    with open(glb_path, 'rb') as fp:
        raw = fp.read()

    magic, version, _ = struct.unpack_from('<4sII', raw, 0)
    if magic != b'glTF' or version != 2:
        raise RuntimeError('Exported file is not a valid GLB v2.')

    pos = 12
    json_len, json_type = struct.unpack_from('<I4s', raw, pos)
    if json_type != b'JSON':
        raise RuntimeError('First GLB chunk is not JSON.')
    pos += 8
    gltf = json.loads(raw[pos:pos + json_len].decode('utf-8'))
    pos += json_len

    bin_chunk = b''
    if pos + 8 <= len(raw):
        bin_len, bin_type = struct.unpack_from('<I4s', raw, pos)
        if bin_type == b'BIN\x00':
            pos += 8
            bin_chunk = raw[pos:pos + bin_len]

    for forbidden in ('images', 'animations', 'cameras', 'materials', 'skins'):
        if gltf.get(forbidden):
            raise RuntimeError(f'GLB must not contain {forbidden}.')
    if 'KHR_draco_mesh_compression' in gltf.get('extensionsUsed', []):
        raise RuntimeError('GLB must not use Draco compression.')

    accessors = gltf.get('accessors', [])
    meshes = gltf.get('meshes', [])
    nodes = gltf.get('nodes', [])

    info = {}
    for node in nodes:
        if 'mesh' not in node:
            continue
        name = node.get('name', '')
        prims = meshes[node['mesh']].get('primitives', [])
        if len(prims) != 1:
            raise RuntimeError(f'Mesh "{name}" should have 1 primitive, found {len(prims)}.')
        prim = prims[0]
        attrs = prim.get('attributes', {})
        if 'POSITION' not in attrs or 'NORMAL' not in attrs or 'COLOR_0' not in attrs:
            raise RuntimeError(f'Mesh "{name}" missing POSITION, NORMAL, or COLOR_0.')
        if 'TEXCOORD_0' in attrs:
            raise RuntimeError(f'Mesh "{name}" exported unexpected TEXCOORD_0.')
        if 'indices' not in prim:
            raise RuntimeError(f'Mesh "{name}" missing index buffer.')

        _check_color0_mask(gltf, bin_chunk, attrs['COLOR_0'], name)
        v_count = accessors[attrs['POSITION']]['count']
        indices = _read_indices(gltf, bin_chunk, prim['indices'])
        tris = len(indices) // 3
        if tris > MAX_TRIS_PER_MESH:
            raise RuntimeError(f'Mesh "{name}" exceeds budget ({tris} > {MAX_TRIS_PER_MESH}).')
        info[name] = {'verts': v_count, 'tris': tris, 'indices': indices}

    for req in EXPECTED_MESH_NAMES:
        if req not in info:
            raise RuntimeError(f'Missing required mesh "{req}" in exported GLB.')

    # Exact vertex count and index list equality within each 3-pose morph group.
    for group in (PLAYER_MESHES, COACH_MESHES):
        ref_name = group[0]
        ref = info[ref_name]
        for other_name in group[1:]:
            other = info[other_name]
            if other['verts'] != ref['verts']:
                raise RuntimeError(
                    f'Vertex count mismatch between "{ref_name}" ({ref["verts"]}) and "{other_name}" ({other["verts"]}).'
                )
            if other['indices'] != ref['indices']:
                raise RuntimeError(f'Index list mismatch between "{ref_name}" and "{other_name}".')

    return info, size_bytes


# ---------------------------------------------------------------------------
# Entry point.
# ---------------------------------------------------------------------------
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    player_tm = build_person_template('player')
    coach_tm = build_person_template('coach')

    objs = {}
    for name in PLAYER_MESHES:
        verts = eval_pose_verts(player_tm, PLAYER_POSES[name])
        objs[name] = build_pose_object(name, player_tm, verts, scene)
    for name in COACH_MESHES:
        verts = eval_pose_verts(coach_tm, COACH_POSES[name])
        objs[name] = build_pose_object(name, coach_tm, verts, scene)

    validate_scene_geometry(objs)

    out_dir = os.path.dirname(os.path.abspath(OUT_PATH))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format='GLB',
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials='NONE',
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_extras=False,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
        export_yup=True,
    )

    info, size_bytes = validate_glb(OUT_PATH)
    summary = ' '.join(f'{n}={info[n]["tris"]}t/{info[n]["verts"]}v' for n in EXPECTED_MESH_NAMES)
    print(f'BENCH: {summary} bytes={size_bytes}')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERROR make_bench: {exc}', file=sys.stderr)
        sys.exit(1)
