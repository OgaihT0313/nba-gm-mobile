"""Generate the procedural 3D NBA courtside furniture & broadcast camera GLB asset.

Usage (Blender 5.3, headless):
  blender -b --factory-startup --python scripts/blender/make_courtside.py [-- out.glb]

Units:
  1 unit = 1 FOOT.

Coordinate system:
  Final coordinates in three.js (Y-up, exported via export_yup=True):
    +x: right
    +y: vertical height (floor at y = 0)
    +z: front (facing court for benches, VIP chairs, scorer's table, and camera lens)
  Blender Z-up -> glTF Y-up conversion:
    (x, y, z)_three = (X, Z, -Y)_blender  <=>  (X, Y, Z)_blender = (x, -z, y)_three

Vertex colors (COLOR_0, linear RGBA, exported via export_vertex_color='ACTIVE'
with export_materials='NONE'):
  - bench_chair, vip_chair: linear white (1, 1, 1) on upholstery so instanceColor
    tints the cushion cleanly; dark linear values on frames, seams, and feet.
  - table_body, table_monitors, tv_camera: linear material-like palette applied
    directly over a white Three.js material with vertexColors=True.
  - table_screens, tv_tally: no vertex colors (paired with emissive/basic mats).

Named meshes (all transforms applied at identity, origin at floor center):
  bench_chair    - padded NBA folding bench chair (<= 650 tris)
  vip_chair      - plush courtside VIP armchair with armrests (<= 750 tris)
  table_body     - 20.5x3.0 scorer's table, open back & desk props (<= 2500 tris)
  table_monitors - 3 broadcast monitor housings & stands on table (<= 600 tris)
  table_screens  - 3 rear-facing monitor displays + console readout (<= 40 tris)
  tv_camera      - broadcast box-lens camera on rolling 3-leg tripod (<= 2200 tris)
  tv_tally       - red on-air tally light housing on top of camera (<= 60 tris)
"""

import json
import math
import os
import struct
import sys

import bmesh
import bpy
from mathutils import Vector

# ---------------------------------------------------------------------------
# Budgets & mesh manifest validated against the exported GLB.
# ---------------------------------------------------------------------------
EXPECTED_MESH_NAMES = (
    'bench_chair',
    'vip_chair',
    'table_body',
    'table_monitors',
    'table_screens',
    'tv_camera',
    'tv_tally',
)
COLORED_MESH_NAMES = ('bench_chair', 'vip_chair', 'table_body', 'table_monitors', 'tv_camera')

MAX_TRIS_BY_MESH = {
    'bench_chair': 650,
    'vip_chair': 750,
    'table_body': 2500,
    'table_monitors': 600,
    'table_screens': 40,
    'tv_camera': 2200,
    'tv_tally': 60,
}
MAX_TOTAL_TRIS = 7000
MAX_GLB_BYTES = 350 * 1024

OUT_PATH = (
    sys.argv[sys.argv.index('--') + 1]
    if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1
    else os.path.join('assets', 'models', 'courtside.glb')
)


# ---------------------------------------------------------------------------
# Coordinate, math & linear color utilities.
# ---------------------------------------------------------------------------
def to_bl(x, y, z):
    """Map Three.js (x, y, z) to Blender (X, Y, Z) so export_yup=True recovers (x, y, z)."""
    return Vector((float(x), -float(z), float(y)))


def to_three(v):
    """Map Blender Vector (X, Y, Z) back to Three.js (x, y, z)."""
    return (v.x, v.z, -v.y)


def v3(x, y, z):
    """Create a Three.js-space Vector for geometric calculations."""
    return Vector((float(x), float(y), float(z)))


def clamp(val, lo, hi):
    return lo if val < lo else (hi if val > hi else val)


def lerp(a, b, t):
    return a + (b - a) * t


def srgb_ch_to_linear(c):
    c = clamp(float(c), 0.0, 1.0)
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(hex_str):
    """Convert an sRGB hex string (#rrggbb) to a linear RGBA tuple (r, g, b, 1.0)."""
    h = hex_str.lstrip('#')
    return (
        srgb_ch_to_linear(int(h[0:2], 16) / 255.0),
        srgb_ch_to_linear(int(h[2:4], 16) / 255.0),
        srgb_ch_to_linear(int(h[4:6], 16) / 255.0),
        1.0,
    )


# ---------------------------------------------------------------------------
# Colored BMesh builder container (tracks exact linear face color per face).
# ---------------------------------------------------------------------------
class ColoredMeshBuilder:
    """Wraps a BMesh and a face-indexed linear RGBA color palette."""

    def __init__(self, use_vertex_color=True):
        self.bm = bmesh.new()
        self.use_vertex_color = use_vertex_color
        self.col_layer = self.bm.faces.layers.int.new('col_id') if use_vertex_color else None
        self.palette = []
        self._palette_map = {}

    def color_id(self, rgba):
        if not self.use_vertex_color:
            return 0
        key = tuple(round(float(c), 5) for c in rgba)
        idx = self._palette_map.get(key)
        if idx is None:
            idx = len(self.palette)
            self.palette.append(key)
            self._palette_map[key] = idx
        return idx


# ---------------------------------------------------------------------------
# Watertight BMesh solid builder utilities.
# ---------------------------------------------------------------------------
def _signed_volume(bm):
    """Compute signed volume of a closed BMesh (positive = outward normals)."""
    vol = 0.0
    for f in bm.faces:
        vs = f.verts
        if len(vs) < 3:
            continue
        p0 = vs[0].co
        for i in range(1, len(vs) - 1):
            vol += p0.dot(vs[i].co.cross(vs[i + 1].co))
    return vol / 6.0


def _merge_sub_bm(builder, sub_bm, sub_col_layer, check_closed=True):
    """Finalize normals on sub_bm and append its geometry & face colors into builder."""
    bmesh.ops.remove_doubles(sub_bm, verts=list(sub_bm.verts), dist=1e-6)
    sub_bm.faces.ensure_lookup_table()
    if not sub_bm.faces:
        sub_bm.free()
        return

    if check_closed:
        bmesh.ops.recalc_face_normals(sub_bm, faces=list(sub_bm.faces))
        vol = _signed_volume(sub_bm)
        if vol < -1e-9:
            bmesh.ops.reverse_faces(sub_bm, faces=list(sub_bm.faces))

    dst_bm = builder.bm
    dst_col_layer = builder.col_layer

    vmap = {}
    for v in sub_bm.verts:
        vmap[v] = dst_bm.verts.new(v.co)

    for f in sub_bm.faces:
        new_vs = [vmap[v] for v in f.verts]
        if len(set(new_vs)) < 3:
            continue
        try:
            nf = dst_bm.faces.new(new_vs)
            nf.smooth = True
            if dst_col_layer is not None and sub_col_layer is not None:
                nf[dst_col_layer] = f[sub_col_layer]
        except ValueError:
            pass

    sub_bm.free()


def _cap_ring_fan(bm, ring, center_co, flip, col_layer, cid):
    """Cap a closed ring of BMVerts with a clean triangle fan around center_co."""
    c = bm.verts.new(center_co)
    n = len(ring)
    for i in range(n):
        v0 = ring[i]
        v1 = ring[(i + 1) % n]
        verts = (v1, v0, c) if flip else (v0, v1, c)
        try:
            f = bm.faces.new(verts)
            f.smooth = True
            if col_layer is not None:
                f[col_layer] = cid
        except ValueError:
            pass


def _bridge_ring_pair(bm, r0, r1, col_layer, cid, closed=True):
    """Bridge two equal-length rings with clean quads."""
    n = len(r0)
    count = n if closed else n - 1
    for i in range(count):
        j = (i + 1) % n
        try:
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.smooth = True
            if col_layer is not None:
                f[col_layer] = cid
        except ValueError:
            pass


def rounded_rect_2d(hu, hv, r, segs=2):
    """2D counter-clockwise rounded rectangle centered at (0, 0) with half-extents (hu, hv)."""
    r = clamp(r, 0.0, min(hu, hv) * 0.90)
    if r < 1e-5:
        return [(hu, hv), (-hu, hv), (-hu, -hv), (hu, -hv)]
    pts = []
    corners = [
        (hu - r, hv - r, 0.0, math.pi * 0.5),
        (-hu + r, hv - r, math.pi * 0.5, math.pi),
        (-hu + r, -hv + r, math.pi, math.pi * 1.5),
        (hu - r, -hv + r, math.pi * 1.5, math.pi * 2.0),
    ]
    for cx, cy, a0, a1 in corners:
        for k in range(segs + 1):
            a = lerp(a0, a1, k / segs)
            pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    return pts


def chamfered_rect_2d(hu, hv, bevel):
    """8-point 2D counter-clockwise chamfered rectangle centered at (0, 0)."""
    b = clamp(bevel, 0.0, min(hu, hv) * 0.44)
    if b < 1e-5:
        return [(hu, hv), (-hu, hv), (-hu, -hv), (hu, -hv)]
    return [
        (hu, hv - b),
        (hu - b, hv),
        (-hu + b, hv),
        (-hu, hv - b),
        (-hu, -hv + b),
        (-hu + b, -hv),
        (hu - b, -hv),
        (hu, -hv + b),
    ]


def add_lofted_solid(
    builder,
    rings_three,
    color,
    cap_start=True,
    cap_end=True,
    closed_loop=False,
    band_colors=None,
    cap_start_color=None,
    cap_end_color=None,
):
    """Build a closed solid from equal-length 3D rings in Three.js coordinates."""
    sub = bmesh.new()
    sub_col = sub.faces.layers.int.new('col_id') if builder.use_vertex_color else None
    default_cid = builder.color_id(color)

    bm_rings = [[sub.verts.new(to_bl(p[0], p[1], p[2])) for p in ring] for ring in rings_three]
    n_rings = len(bm_rings)
    for i in range(n_rings - 1):
        cid = builder.color_id(band_colors[i]) if band_colors is not None else default_cid
        _bridge_ring_pair(sub, bm_rings[i], bm_rings[i + 1], sub_col, cid, closed=True)
    if closed_loop:
        cid = builder.color_id(band_colors[-1]) if band_colors is not None else default_cid
        _bridge_ring_pair(sub, bm_rings[-1], bm_rings[0], sub_col, cid, closed=True)
    else:
        if cap_start:
            c0 = sum((v.co for v in bm_rings[0]), Vector()) / len(bm_rings[0])
            cid0 = builder.color_id(cap_start_color) if cap_start_color is not None else default_cid
            _cap_ring_fan(sub, bm_rings[0], c0, True, sub_col, cid0)
        if cap_end:
            c1 = sum((v.co for v in bm_rings[-1]), Vector()) / len(bm_rings[-1])
            cid1 = builder.color_id(cap_end_color) if cap_end_color is not None else default_cid
            _cap_ring_fan(sub, bm_rings[-1], c1, False, sub_col, cid1)

    _merge_sub_bm(builder, sub, sub_col, check_closed=True)


def add_simple_box(builder, cx, cy, cz, sx, sy, sz, color, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    """Lean 8-vertex, 6-quad (12-triangle) closed rectangular box in Three.js coords."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    cx_r, sx_r = math.cos(rot_x), math.sin(rot_x)
    cy_r, sy_r = math.cos(rot_y), math.sin(rot_y)
    cz_r, sz_r = math.cos(rot_z), math.sin(rot_z)

    def place(lx, ly, lz):
        y1 = ly * cx_r - lz * sx_r
        z1 = ly * sx_r + lz * cx_r
        x2 = lx * cz_r - y1 * sz_r
        y2 = lx * sz_r + y1 * cz_r
        x3 = x2 * cy_r + z1 * sy_r
        z3 = -x2 * sy_r + z1 * cy_r
        return to_bl(cx + x3, cy + y2, cz + z3)

    sub = bmesh.new()
    sub_col = sub.faces.layers.int.new('col_id') if builder.use_vertex_color else None
    cid = builder.color_id(color)

    corners = [
        place(-hx, -hy, -hz),
        place(hx, -hy, -hz),
        place(hx, hy, -hz),
        place(-hx, hy, -hz),
        place(-hx, -hy, hz),
        place(hx, -hy, hz),
        place(hx, hy, hz),
        place(-hx, hy, hz),
    ]
    vs = [sub.verts.new(p) for p in corners]
    quads = (
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (0, 4, 7, 3),
        (1, 2, 6, 5),
    )
    for q in quads:
        f = sub.faces.new((vs[q[0]], vs[q[1]], vs[q[2]], vs[q[3]]))
        f.smooth = True
        if sub_col is not None:
            f[sub_col] = cid
    _merge_sub_bm(builder, sub, sub_col, check_closed=True)


def add_simple_oriented_box(builder, center, u_dir, v_dir, n_dir, su, sv, sn, color):
    """Lean 6-quad (12-triangle) closed box aligned to orthonormal Three.js basis."""
    c = v3(*center)
    u = v3(*u_dir).normalized()
    v = v3(*v_dir).normalized()
    n = v3(*n_dir).normalized()
    hu, hv, hn = su * 0.5, sv * 0.5, sn * 0.5

    def place(lu, lv, ln):
        pt = c + u * lu + v * lv + n * ln
        return to_bl(pt.x, pt.y, pt.z)

    sub = bmesh.new()
    sub_col = sub.faces.layers.int.new('col_id') if builder.use_vertex_color else None
    cid = builder.color_id(color)

    corners = [
        place(-hu, -hv, -hn),
        place(hu, -hv, -hn),
        place(hu, hv, -hn),
        place(-hu, hv, -hn),
        place(-hu, -hv, hn),
        place(hu, -hv, hn),
        place(hu, hv, hn),
        place(-hu, hv, hn),
    ]
    vs = [sub.verts.new(p) for p in corners]
    quads = (
        (0, 3, 2, 1),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (0, 4, 7, 3),
        (1, 2, 6, 5),
    )
    for q in quads:
        f = sub.faces.new((vs[q[0]], vs[q[1]], vs[q[2]], vs[q[3]]))
        f.smooth = True
        if sub_col is not None:
            f[sub_col] = cid
    _merge_sub_bm(builder, sub, sub_col, check_closed=True)


def add_chamfered_box(
    builder,
    cx,
    cy,
    cz,
    sx,
    sy,
    sz,
    color,
    bevel=0.025,
    rot_x=0.0,
    rot_y=0.0,
    rot_z=0.0,
    end_bevel=True,
):
    """Closed chamfered rectangular box centered at (cx, cy, cz) in Three.js coords."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    b = clamp(bevel, 0.0, min(hx, hy, hz) * 0.42)
    cx_r, sx_r = math.cos(rot_x), math.sin(rot_x)
    cy_r, sy_r = math.cos(rot_y), math.sin(rot_y)
    cz_r, sz_r = math.cos(rot_z), math.sin(rot_z)

    def place(lx, ly, lz):
        y1 = ly * cx_r - lz * sx_r
        z1 = ly * sx_r + lz * cx_r
        x2 = lx * cz_r - y1 * sz_r
        y2 = lx * sz_r + y1 * cz_r
        x3 = x2 * cy_r + z1 * sy_r
        z3 = -x2 * sy_r + z1 * cy_r
        return (cx + x3, cy + y2, cz + z3)

    prof_full = chamfered_rect_2d(hy, hz, b)
    if end_bevel and b > 1e-4:
        eb = b * 0.65
        prof_in = chamfered_rect_2d(hy - eb, hz - eb, b * 0.5)
        stations = [(-hx, prof_in), (-hx + eb, prof_full), (hx - eb, prof_full), (hx, prof_in)]
    else:
        stations = [(-hx, prof_full), (hx, prof_full)]

    rings = [[place(lx, ly, lz) for (ly, lz) in prof] for (lx, prof) in stations]
    add_lofted_solid(builder, rings, color, cap_start=True, cap_end=True)


def add_cylinder_between(
    builder,
    p0,
    p1,
    r0,
    r1,
    color,
    segs=8,
    end_bevel=0.0,
    cap_start_color=None,
    cap_end_color=None,
):
    """Closed cylinder/frustum connecting Three.js points p0 and p1."""
    a = v3(*p0)
    b_pt = v3(*p1)
    delta = b_pt - a
    length = delta.length
    if length < 1e-5:
        return
    axis = delta / length

    ref = v3(0.0, 1.0, 0.0) if abs(axis.y) < 0.92 else v3(1.0, 0.0, 0.0)
    u_vec = axis.cross(ref).normalized()
    v_vec = axis.cross(u_vec).normalized()

    eb = clamp(end_bevel, 0.0, min(r0, r1, length * 0.25) * 0.5)
    if eb > 1e-4:
        stations = [(0.0, r0 - eb), (eb, r0), (length - eb, r1), (length, r1 - eb)]
    else:
        stations = [(0.0, r0), (length, r1)]

    rings = []
    for s, rad in stations:
        origin = a + axis * s
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            pt = origin + u_vec * (math.cos(ang) * rad) + v_vec * (math.sin(ang) * rad)
            ring.append((pt.x, pt.y, pt.z))
        rings.append(ring)
    add_lofted_solid(
        builder,
        rings,
        color,
        cap_start=True,
        cap_end=True,
        cap_start_color=cap_start_color,
        cap_end_color=cap_end_color,
    )


def add_swept_tube(builder, pts_three, radius, color, segs=6, cap_start=True, cap_end=True):
    """Sweep a circular tube along a 3D polyline using parallel-transport frames."""
    pts = [v3(*p) for p in pts_three]
    m = len(pts)
    if m < 2:
        return

    tangents = []
    for i in range(m):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == m - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized()
            t = t.normalized() if t.length > 1e-5 else (pts[i + 1] - pts[i]).normalized()
        tangents.append(t)

    t0 = tangents[0]
    ref = v3(0.0, 1.0, 0.0) if abs(t0.y) < 0.9 else v3(1.0, 0.0, 0.0)
    u = t0.cross(ref).normalized()
    v = t0.cross(u).normalized()

    rings = []
    for i in range(m):
        ti = tangents[i]
        if i > 0:
            u = u - ti * u.dot(ti)
            if u.length < 1e-5:
                ref = v3(0.0, 1.0, 0.0) if abs(ti.y) < 0.9 else v3(1.0, 0.0, 0.0)
                u = ti.cross(ref)
            u.normalize()
            v = ti.cross(u).normalized()
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            pt = pts[i] + u * (math.cos(ang) * radius) + v * (math.sin(ang) * radius)
            ring.append((pt.x, pt.y, pt.z))
        rings.append(ring)

    add_lofted_solid(builder, rings, color, cap_start=cap_start, cap_end=cap_end)


def add_oriented_box(builder, center, u_dir, v_dir, n_dir, su, sv, sn, color, bevel=0.015, end_bevel=False):
    """Chamfered box aligned to orthonormal Three.js basis (u_dir, v_dir, n_dir)."""
    c = v3(*center)
    u = v3(*u_dir).normalized()
    v = v3(*v_dir).normalized()
    n = v3(*n_dir).normalized()
    hu, hv, hn = su * 0.5, sv * 0.5, sn * 0.5
    b = clamp(bevel, 0.0, min(hu, hv, hn) * 0.42)
    prof_full = chamfered_rect_2d(hu, hv, b)

    if end_bevel and b > 1e-4:
        eb = b * 0.6
        prof_in = chamfered_rect_2d(hu - eb, hv - eb, b * 0.5)
        stations = [(-hn, prof_in), (-hn + eb, prof_full), (hn - eb, prof_full), (hn, prof_in)]
    else:
        stations = [(-hn, prof_full), (hn, prof_full)]

    rings = []
    for ln, prof in stations:
        ring = []
        for lu, lv in prof:
            pt = c + u * lu + v * lv + n * ln
            ring.append((pt.x, pt.y, pt.z))
        rings.append(ring)
    add_lofted_solid(builder, rings, color, cap_start=True, cap_end=True)


def add_single_sided_quad(builder, p0, p1, p2, p3, expected_normal_three):
    """Add a single-sided quad (2 tris) guaranteed to face expected_normal_three."""
    e0 = v3(*p1) - v3(*p0)
    e1 = v3(*p2) - v3(*p0)
    n_calc = e0.cross(e1)
    n_exp = v3(*expected_normal_three)
    pts = (p0, p1, p2, p3) if n_calc.dot(n_exp) >= 0.0 else (p0, p3, p2, p1)

    bm = builder.bm
    vs = [bm.verts.new(to_bl(*p)) for p in pts]
    f = bm.faces.new(vs)
    f.smooth = False


# ---------------------------------------------------------------------------
# 1. BENCH CHAIR (<= 650 tris, target ~592): NBA padded folding bench chair.
# ---------------------------------------------------------------------------
def build_bench_chair():
    """Build padded folding NBA bench chair (width 1.7, seat y~1.48, back y~3.1, no arms)."""
    b = ColoredMeshBuilder(use_vertex_color=True)

    c_pad = (1.0, 1.0, 1.0, 1.0)         # Pure linear white -> receives team/official color
    c_seam = (0.56, 0.56, 0.58, 1.0)     # Subtle recessed stitch crease (tinted by team color)
    c_frame = (0.075, 0.080, 0.090, 1.0) # Dark matte tubular steel frame
    c_hinge = (0.26, 0.27, 0.30, 1.0)    # Brushed steel X-pivot rivets
    c_foot = (0.025, 0.025, 0.028, 1.0)  # Dark rubber floor glides

    # --- A. Upholstered rounded seat cushion (width 1.66, z in [-0.62, +0.74], y in [1.22, 1.48]) ---
    seat_cz = 0.06
    seat_hx = 0.83
    seat_hz = 0.68
    seat_stations = [
        (1.22, 0.90, 0.90, 0.12),
        (1.27, 1.00, 1.00, 0.14),
        (1.35, 0.965, 0.965, 0.14),  # Recessed horizontal welt/stitch seam
        (1.43, 1.00, 1.00, 0.14),
        (1.48, 0.89, 0.89, 0.13),    # Gently crowned seat top
    ]
    seat_rings = []
    for sy, sx_k, sz_k, cr in seat_stations:
        prof = rounded_rect_2d(seat_hx * sx_k, seat_hz * sz_k, cr, segs=2)
        seat_rings.append([(px, sy, seat_cz + pz) for (px, pz) in prof])
    add_lofted_solid(
        b,
        seat_rings,
        c_pad,
        band_colors=[c_pad, c_seam, c_seam, c_pad],
        cap_start_color=c_frame,
        cap_end_color=c_pad,
    )

    # --- B. Upholstered rounded backrest (width 1.66, y in [1.98, 3.10], raked ~9.5 deg) ---
    back_tilt = math.radians(9.5)
    c_t, s_t = math.cos(back_tilt), math.sin(back_tilt)
    back_center = v3(0.0, 2.54, -0.73)
    back_u = v3(1.0, 0.0, 0.0)
    back_v = v3(0.0, c_t, -s_t)  # Up along reclined backrest
    back_n = v3(0.0, s_t, c_t)   # Outward normal facing +z (toward court)

    back_hx = 0.83
    back_hy = 0.56
    back_stations = [
        (-0.115, 0.88, 0.88, 0.15),
        (-0.070, 1.00, 1.00, 0.16),
        (0.000, 0.968, 0.968, 0.16),  # Recessed perimeter stitch seam
        (0.072, 1.00, 1.00, 0.16),
        (0.115, 0.88, 0.88, 0.15),
    ]
    back_rings = []
    for ln, sx_k, sy_k, cr in back_stations:
        prof = rounded_rect_2d(back_hx * sx_k, back_hy * sy_k, cr, segs=2)
        ring = []
        for lx, ly in prof:
            pt = back_center + back_u * lx + back_v * ly + back_n * ln
            ring.append((pt.x, pt.y, pt.z))
        back_rings.append(ring)
    add_lofted_solid(
        b,
        back_rings,
        c_pad,
        band_colors=[c_pad, c_seam, c_seam, c_pad],
        cap_start_color=c_pad,
        cap_end_color=c_pad,
    )

    # --- C. Dark tubular X-frame, cross-stretchers, rubber feet & pivot rivets ---
    # Exact X-intersection at (sx, 0.86, -0.02) where both tubes meet the steel pivot rivet.
    leg_r = 0.042
    for sx in (-0.79, 0.79):
        main_pts = [
            (sx, 0.07, 0.66),
            (sx, 0.86, -0.02),
            (sx, 1.36, -0.44),
            (sx, 2.86, -0.78),
        ]
        add_swept_tube(b, main_pts, leg_r, c_frame, segs=6)
        add_cylinder_between(b, (sx, 0.07, -0.74), (sx, 1.24, 0.33), leg_r, leg_r, c_frame, segs=6)
        add_cylinder_between(b, (sx, 0.00, 0.66), (sx, 0.09, 0.66), 0.062, 0.056, c_foot, segs=5)
        add_cylinder_between(b, (sx, 0.00, -0.74), (sx, 0.09, -0.74), 0.062, 0.056, c_foot, segs=5)
        out_x = sx + (0.048 if sx > 0 else -0.048)
        add_cylinder_between(b, (sx, 0.86, -0.02), (out_x, 0.86, -0.02), 0.074, 0.066, c_hinge, segs=6)

    # 4 horizontal tubular cross-stretchers
    add_cylinder_between(b, (-0.79, 0.36, 0.42), (0.79, 0.36, 0.42), 0.032, 0.032, c_frame, segs=5)
    add_cylinder_between(b, (-0.79, 0.36, -0.48), (0.79, 0.36, -0.48), 0.032, 0.032, c_frame, segs=5)
    add_cylinder_between(b, (-0.79, 1.24, 0.14), (0.79, 1.24, 0.14), 0.036, 0.036, c_frame, segs=5)
    add_cylinder_between(b, (-0.79, 2.48, -0.77), (0.79, 2.48, -0.77), 0.034, 0.034, c_frame, segs=5)

    return b


# ---------------------------------------------------------------------------
# 2. VIP CHAIR (<= 750 tris, target ~664): Plush courtside VIP armchair.
# ---------------------------------------------------------------------------
def build_vip_chair():
    """Build plush VIP courtside armchair (width <= 2.1, seat y~1.5, armrests, metal base)."""
    b = ColoredMeshBuilder(use_vertex_color=True)

    c_pad = (1.0, 1.0, 1.0, 1.0)       # Pure linear white -> tinted by readable graphite #3a4152
    c_seam = (0.52, 0.54, 0.58, 1.0)   # Deepened upholstery stitch crease
    c_metal = (0.16, 0.17, 0.19, 1.0)  # Dark metallic frame (stays visible when tinted by #3a4152)

    # --- A. Plush seat cushion & waterfall front (fits cleanly inside ±0.747 inner arm faces, y in [1.06, 1.50]) ---
    seat_cz = 0.06
    seat_stations = [
        (1.06, 0.68, 0.72, 0.14),
        (1.16, 0.74, 0.80, 0.16),
        (1.30, 0.715, 0.775, 0.16),  # Recessed perimeter stitch seam
        (1.43, 0.74, 0.80, 0.16),
        (1.50, 0.66, 0.70, 0.14),    # Plush crowned seat deck
    ]
    seat_rings = []
    for sy, hx, hz, cr in seat_stations:
        prof = rounded_rect_2d(hx, hz, cr, segs=2)
        seat_rings.append([(px, sy, seat_cz + pz) for (px, pz) in prof])
    add_lofted_solid(
        b,
        seat_rings,
        c_pad,
        band_colors=[c_pad, c_seam, c_seam, c_pad],
        cap_start_color=c_metal,
        cap_end_color=c_pad,
    )

    # --- B. Slightly reclined plush backrest with lumbar crease (y in [1.34, 3.22]) ---
    back_stations = [
        (1.34, -0.64, 0.76, 0.12, 0.10),
        (1.52, -0.66, 0.83, 0.15, 0.12),
        (2.18, -0.78, 0.81, 0.132, 0.12),  # Horizontal lumbar stitch crease
        (2.32, -0.81, 0.84, 0.155, 0.12),
        (3.04, -0.94, 0.82, 0.150, 0.12),  # Plush headrest bolster
        (3.22, -0.97, 0.70, 0.105, 0.09),  # Rounded top crown
    ]
    back_rings = []
    for sy, sz, hx, hz, cr in back_stations:
        prof = rounded_rect_2d(hx, hz, cr, segs=2)
        back_rings.append([(px, sy, sz + pz) for (px, pz) in prof])
    add_lofted_solid(
        b,
        back_rings,
        c_pad,
        band_colors=[c_pad, c_seam, c_seam, c_pad, c_pad],
        cap_start_color=c_pad,
        cap_end_color=c_pad,
    )

    # --- C. Two rounded padded armrests (outer x = ±1.023 -> total width 2.05 <= 2.10) ---
    for sx_sign in (-1.0, 1.0):
        ax = sx_sign * 0.885
        arm_stations = [
            (-0.84, 1.66, 0.105, 0.50, 0.06),
            (-0.68, 1.67, 0.135, 0.58, 0.09),
            (0.05, 1.66, 0.138, 0.58, 0.09),
            (0.66, 1.64, 0.135, 0.56, 0.09),
            (0.79, 1.60, 0.095, 0.44, 0.06),
        ]
        arm_rings = []
        for az, ay, hx, hy, cr in arm_stations:
            prof = chamfered_rect_2d(hx, hy, cr)
            arm_rings.append([(ax + lx, ay + ly, az) for (lx, ly) in prof])
        add_lofted_solid(b, arm_rings, c_pad, cap_start=True, cap_end=True)

    # --- D. Dark metallic sled base & splayed legs (resting cleanly on y = 0.0) ---
    add_chamfered_box(b, 0.0, 1.00, 0.02, 1.62, 0.14, 1.28, c_metal, bevel=0.02, end_bevel=False)
    for sx in (-1.0, 1.0):
        add_cylinder_between(b, (sx * 0.72, 0.96, 0.54), (sx * 0.86, 0.06, 0.72), 0.055, 0.044, c_metal, segs=6)
        add_cylinder_between(b, (sx * 0.72, 0.96, -0.52), (sx * 0.86, 0.06, -0.72), 0.055, 0.044, c_metal, segs=6)
        add_chamfered_box(b, sx * 0.86, 0.04, 0.0, 0.09, 0.08, 1.54, c_metal, bevel=0.015, end_bevel=False)

    add_cylinder_between(b, (-0.86, 0.05, 0.54), (0.86, 0.05, 0.54), 0.032, 0.032, c_metal, segs=6)
    add_cylinder_between(b, (-0.86, 0.05, -0.54), (0.86, 0.05, -0.54), 0.032, 0.032, c_metal, segs=6)

    return b


# ---------------------------------------------------------------------------
# 3 & 4. SCORER'S TABLE: table_body (<= 2500, target ~1964) & table_screens (8).
# ---------------------------------------------------------------------------
MONITOR_XS = (-5.5, 0.0, 5.5)
MONITOR_Z = 0.56
MONITOR_Y = 3.84
MONITOR_TILT = math.radians(10.0)


def _monitor_basis(mx):
    """Shared center and orthonormal basis for monitor housing & table_screens."""
    ct, st = math.cos(MONITOR_TILT), math.sin(MONITOR_TILT)
    center = v3(mx, MONITOR_Y, MONITOR_Z)
    u = v3(1.0, 0.0, 0.0)       # Right
    v = v3(0.0, ct, st)         # Up along tilted screen plane
    n = v3(0.0, st, -ct)        # Outward normal facing -z (toward officials) and slightly up
    return center, u, v, n


def build_scorers_table():
    """Build 20.5x3.0 scorer's table (table_body + table_monitors + table_screens), z <= +1.50, y <= 4.60."""
    body = ColoredMeshBuilder(use_vertex_color=True)
    monitors = ColoredMeshBuilder(use_vertex_color=True)
    screens = ColoredMeshBuilder(use_vertex_color=False)

    c_top = hex_lin('#323846')       # Satin charcoal laminate tabletop
    c_top_edge = hex_lin('#4c5466')  # Lighter bullnose edge trim
    c_front = hex_lin('#222733')     # Dark matte front modesty panel
    c_reveal = hex_lin('#141720')    # Recessed bay divider shadow
    c_frieze = hex_lin('#707b90')    # Brushed aluminum horizontal frieze & scuff trim
    c_frame = hex_lin('#1c202a')     # Steel legs, shelf, grommets
    c_mon_back = hex_lin('#353c4c')  # Monitor sculpted rear shell (visible to TV cam)
    c_mon_bezel = hex_lin('#1a1e28') # Monitor thin front bezel & stand
    c_mon_stand = hex_lin('#4a5366') # Brushed stand neck accent
    c_key_base = hex_lin('#384050')  # Keyboard chassis
    c_keys = hex_lin('#171b24')      # Keycap bed
    c_mic_foam = hex_lin('#181c24')  # Gooseneck mic foam & dark rubber
    c_metal_lt = hex_lin('#8892a4')  # Brushed metal accents (clips, headset rings)
    c_console = hex_lin('#252b38')   # Timekeeper console body
    c_btn_red = hex_lin('#e0342b')   # Horn / stop button
    c_btn_grn = hex_lin('#25a84d')   # Clock start button
    c_btn_amb = hex_lin('#eb9c24')   # Shot clock reset & possession arrow
    c_btn_gry = hex_lin('#556074')   # Console keypad buttons
    c_board = hex_lin('#4a382c')     # Clipboard backing
    c_paper = hex_lin('#dde3ec')     # Crisp stat sheets
    c_cup_org = hex_lin('#e86c1c')   # Arena drink cup (orange)
    c_cup_wht = hex_lin('#cfd6e2')   # White cup / lid

    # --- A. Rounded-edge bullnose tabletop (20.5 x 3.0, y in [2.78, 2.95], z in [-1.50, +1.50]) ---
    top_stations = [
        (2.78, 10.17, 1.42, 0.14),
        (2.815, 10.25, 1.495, 0.18),
        (2.915, 10.25, 1.495, 0.18),
        (2.95, 10.18, 1.43, 0.14),
    ]
    top_rings = []
    for sy, hx, hz, cr in top_stations:
        prof = rounded_rect_2d(hx, hz, cr, segs=2)
        top_rings.append([(px, sy, pz) for (px, pz) in prof])
    add_lofted_solid(
        body,
        top_rings,
        c_top,
        band_colors=[c_top_edge, c_top_edge, c_top_edge],
        cap_start_color=c_frame,
        cap_end_color=c_top,
    )

    # --- B. Front modesty panel with 4 bays, recessed vertical divisions & horizontal frieze ---
    # Strictly z <= +1.48 (clears LED board immediately in front at z_local > +1.50).
    add_simple_box(body, 0.0, 1.46, 1.28, 20.16, 2.64, 0.24, c_reveal)
    for bx in (-7.55, -2.52, 2.52, 7.55):
        add_chamfered_box(body, bx, 1.48, 1.41, 4.86, 2.48, 0.10, c_front, bevel=0.022, end_bevel=False)
    add_simple_box(body, 0.0, 2.52, 1.445, 20.04, 0.13, 0.07, c_frieze)
    add_simple_box(body, 0.0, 0.11, 1.41, 20.10, 0.22, 0.12, c_frieze)

    # --- C. Closed beveled side panels (x = ±10.08, y in [0.0, 2.78], z in [-1.36, +1.44]) ---
    for sx in (-10.08, 10.08):
        add_chamfered_box(body, sx, 1.40, 0.04, 0.26, 2.76, 2.78, c_front, bevel=0.025, end_bevel=False)
        add_simple_box(body, sx, 0.04, 0.04, 0.30, 0.08, 2.66, c_frame)

    # --- D. OPEN rear with internal legs (at x = ±5.10, clear of officials) & forward shelf ---
    for lx in (-5.10, 5.10):
        add_simple_box(body, lx, 1.40, 0.72, 0.22, 2.76, 0.88, c_frame)
        add_simple_box(body, lx, 0.04, 0.72, 0.28, 0.08, 0.96, c_frame)
        add_simple_box(body, lx, 2.66, -0.45, 0.16, 0.22, 1.45, c_frame)
    add_simple_box(body, 0.0, 1.19, 0.76, 19.86, 0.10, 0.76, c_top)
    add_simple_box(body, 0.0, 2.70, -1.24, 19.86, 0.16, 0.14, c_frame)

    # --- E. 4 Recessed cable grommets along tabletop ---
    for gx in (-7.6, -2.6, 2.6, 7.6):
        add_cylinder_between(
            body, (gx, 2.952, 0.56), (gx, 2.976, 0.56), 0.135, 0.115, c_frame,
            segs=8, cap_end_color=c_reveal,
        )

    # --- F. 3 Pro Broadcast Monitors at x = -5.5, 0.0, +5.5 (separate mesh so retro eras hide them) ---
    for mx in MONITOR_XS:
        add_chamfered_box(monitors, mx, 2.982, MONITOR_Z + 0.04, 0.88, 0.064, 0.62, c_mon_bezel, bevel=0.014, end_bevel=False)
        add_cylinder_between(
            monitors, (mx, 3.01, MONITOR_Z + 0.18), (mx, 3.74, MONITOR_Z + 0.11), 0.085, 0.070, c_mon_stand, segs=5,
        )
        add_simple_box(monitors, mx, 3.78, MONITOR_Z + 0.10, 0.44, 0.36, 0.12, c_mon_bezel)

        center, u, v, n = _monitor_basis(mx)
        add_oriented_box(
            monitors, center - n * 0.055, u, v, n, 1.88, 1.10, 0.11, c_mon_back, bevel=0.024, end_bevel=False,
        )
        bezel_d = 0.030
        bezel_c = center + n * (bezel_d * 0.5)
        add_simple_oriented_box(monitors, bezel_c + v * 0.515, u, v, n, 1.88, 0.07, bezel_d, c_mon_bezel)
        add_simple_oriented_box(monitors, bezel_c - v * 0.505, u, v, n, 1.88, 0.09, bezel_d, c_mon_bezel)
        add_simple_oriented_box(monitors, bezel_c - u * 0.905, u, v, n, 0.07, 0.95, bezel_d, c_mon_bezel)
        add_simple_oriented_box(monitors, bezel_c + u * 0.905, u, v, n, 0.07, 0.95, bezel_d, c_mon_bezel)

        # Glowing monitor screen quad in table_screens (proud of backplane at +0.016*n, inside bezel)
        sc = center + n * 0.016
        hw, hh = 0.865, 0.465
        add_single_sided_quad(
            screens,
            sc - u * hw - v * hh,
            sc + u * hw - v * hh,
            sc + u * hw + v * hh,
            sc - u * hw + v * hh,
            n,
        )

    # --- G. 3 Slim Keyboards (in front of each monitor on the -z official side) ---
    for kx in MONITOR_XS:
        add_chamfered_box(body, kx, 2.985, -0.34, 1.34, 0.068, 0.48, c_key_base, bevel=0.012, rot_x=-0.08, end_bevel=False)
        add_simple_box(body, kx, 3.025, -0.34, 1.22, 0.036, 0.36, c_keys, rot_x=-0.08)

    # --- H. 2 Gooseneck Microphones ---
    for mx in (-2.05, 2.05):
        add_cylinder_between(body, (mx, 2.952, 0.34), (mx, 3.03, 0.34), 0.16, 0.13, c_console, segs=6)
        stalk_pts = [
            (mx, 3.02, 0.34),
            (mx, 3.42, 0.30),
            (mx, 3.78, 0.10),
            (mx, 3.80, -0.18),
        ]
        add_swept_tube(body, stalk_pts, 0.020, c_frame, segs=5)
        add_cylinder_between(body, (mx, 3.81, -0.16), (mx, 3.75, -0.34), 0.052, 0.044, c_mic_foam, segs=6)

    # --- I. 2 Broadcast Headsets resting on the desk ---
    for hx, yaw in ((-8.65, 0.35), (8.65, -0.30)):
        cy_h, sy_h = math.cos(yaw), math.sin(yaw)

        def hpt(lx, ly, lz):
            return (hx + lx * cy_h + lz * sy_h, 2.952 + ly, -0.36 - lx * sy_h + lz * cy_h)

        band_local = [
            (-0.24, 0.08, -0.02),
            (-0.20, 0.09, 0.22),
            (0.00, 0.10, 0.31),
            (0.20, 0.09, 0.22),
            (0.24, 0.08, -0.02),
        ]
        add_swept_tube(body, [hpt(*p) for p in band_local], 0.026, c_frame, segs=5)
        for side in (-1.0, 1.0):
            p_in = hpt(side * 0.16, 0.12, -0.06)
            p_out = hpt(side * 0.31, 0.12, -0.06)
            add_cylinder_between(
                body, p_in, p_out, 0.115, 0.102, c_mic_foam, segs=6, cap_end_color=c_metal_lt,
            )
        add_cylinder_between(body, hpt(0.24, 0.10, -0.10), hpt(0.06, 0.07, -0.36), 0.015, 0.012, c_frame, segs=4)

    # --- J. Timekeeper Console with colored tactile buttons + mini glowing readout ---
    con_x = -2.65
    wedge_yz = [
        (2.952, -0.84),
        (2.952, 0.08),
        (3.32, 0.08),
        (3.29, -0.02),
        (3.04, -0.84),
    ]
    w_rings = [
        [(con_x - 0.81, wy, wz) for (wy, wz) in wedge_yz],
        [(con_x + 0.81, wy, wz) for (wy, wz) in wedge_yz],
    ]
    add_lofted_solid(body, w_rings, c_console, cap_start=True, cap_end=True)

    # Exact slope angle & center derived from wedge top-face endpoints so buttons sit flush.
    con_tilt = math.atan2(3.29 - 3.04, -0.02 - (-0.84))
    cc, sc = math.cos(con_tilt), math.sin(con_tilt)
    con_u = v3(1.0, 0.0, 0.0)
    con_v = v3(0.0, sc, cc)    # Up-forward along sloped desk face
    con_n = v3(0.0, cc, -sc)   # Outward normal (up & toward -z official)
    con_face = v3(con_x, 0.5 * (3.04 + 3.29), 0.5 * (-0.84 - 0.02))
    disp_c = con_face + con_u * (-0.34) + con_v * 0.24 + con_n * 0.010
    add_simple_oriented_box(body, disp_c, con_u, con_v, con_n, 0.72, 0.26, 0.020, c_reveal)
    dsc = disp_c + con_n * 0.014
    dhw, dhh = 0.32, 0.095
    add_single_sided_quad(
        screens,
        dsc - con_u * dhw - con_v * dhh,
        dsc + con_u * dhw - con_v * dhh,
        dsc + con_u * dhw + con_v * dhh,
        dsc - con_u * dhw + con_v * dhh,
        con_n,
    )

    console_buttons = (
        (-0.56, -0.14, 0.20, 0.14, c_btn_grn),  # Game clock START
        (-0.30, -0.14, 0.20, 0.14, c_btn_red),  # Game clock STOP / HORN
        (-0.04, -0.14, 0.18, 0.14, c_btn_amb),  # Shot clock 24s reset
        (0.20, -0.14, 0.18, 0.14, c_btn_amb),   # Shot clock 14s reset
        (0.48, 0.18, 0.34, 0.14, c_btn_gry),    # Keypad row top
        (0.48, -0.02, 0.34, 0.14, c_btn_gry),   # Keypad row mid
        (0.48, -0.22, 0.34, 0.14, c_btn_gry),   # Keypad row low
    )
    for du, dv, bw, bh, bcol in console_buttons:
        bc = con_face + con_u * du + con_v * dv + con_n * 0.024
        add_simple_oriented_box(body, bc, con_u, con_v, con_n, bw, bh, 0.042, bcol)

    # --- K. Possession Arrow Box (facing +z toward court & players) ---
    pa_x, pa_z = 2.65, 0.72
    add_chamfered_box(body, pa_x, 3.19, pa_z, 1.24, 0.48, 0.42, c_mon_bezel, bevel=0.024, end_bevel=False)
    add_simple_box(body, pa_x - 0.10, 3.19, pa_z + 0.215, 0.52, 0.12, 0.04, c_btn_amb)
    arrow_pts = [
        (pa_x + 0.14, 3.35),
        (pa_x + 0.44, 3.19),
        (pa_x + 0.14, 3.03),
    ]
    arrow_rings = [
        [(px, py, pa_z + 0.195) for (px, py) in arrow_pts],
        [(px, py, pa_z + 0.238) for (px, py) in arrow_pts],
    ]
    add_lofted_solid(body, arrow_rings, c_btn_amb, cap_start=True, cap_end=True)

    # --- L. 3 Clipboards & Stat Sheet Stacks ---
    for px, pz, yaw in ((-7.45, -0.68, 0.12), (2.75, -0.64, -0.08), (7.55, -0.66, 0.16)):
        add_simple_box(body, px, 2.966, pz, 0.86, 0.026, 1.12, c_board, rot_y=yaw)
        add_simple_box(body, px, 2.988, pz - 0.02, 0.74, 0.020, 0.96, c_paper, rot_y=yaw + 0.03)
        cx_c = px + math.sin(yaw) * 0.47
        cz_c = pz + math.cos(yaw) * 0.47
        add_simple_box(body, cx_c, 3.008, cz_c, 0.30, 0.030, 0.12, c_metal_lt, rot_y=yaw)

    # --- M. 3 Arena Beverage Cups ---
    cup_specs = (
        (-9.15, -0.78, c_cup_org, c_cup_wht),
        (-1.15, -0.82, c_cup_wht, c_cup_org),
        (9.15, -0.78, c_cup_org, c_cup_wht),
    )
    for cx, cz, c_main, c_lid in cup_specs:
        add_cylinder_between(body, (cx, 2.952, cz), (cx, 3.34, cz), 0.105, 0.145, c_main, segs=6)
        add_cylinder_between(body, (cx, 3.33, cz), (cx, 3.385, cz), 0.155, 0.150, c_lid, segs=6)

    return body, monitors, screens


# ---------------------------------------------------------------------------
# 5 & 6. BROADCAST TV CAMERA: tv_camera (<= 2200, target ~1582) & tv_tally (48).
# ---------------------------------------------------------------------------
def build_tv_camera():
    """Build broadcast TV camera on rolling 3-leg tripod (lens +z, y <= 4.6, tripod r <= 1.7)."""
    cam = ColoredMeshBuilder(use_vertex_color=True)
    tally = ColoredMeshBuilder(use_vertex_color=False)

    c_dark = hex_lin('#232833')      # Matte anodized camera body & tripod tubes
    c_body_hi = hex_lin('#3f4859')   # Brushed gunmetal side panels & fluid head
    c_metal = hex_lin('#7e889b')     # Machined aluminum clamps, dials, lens rings
    c_rubber = hex_lin('#151820')    # Caster tires, handgrips, matte-box interior, cable
    c_lens_gl = hex_lin('#1d4478')   # Multi-coated dark bluish front lens glass
    c_lens_in = hex_lin('#2f66ad')   # Subtle inner blue optical glint
    c_vf_scr = hex_lin('#344e6b')    # Recessed viewfinder LCD face
    c_batt = hex_lin('#2d3544')      # Rear V-mount battery brick
    c_accent = hex_lin('#c98c2c')    # Subtle gold/amber battery & servo accent

    # --- A. 3-Leg Dual-Tube Broadcast Tripod, Mid Spreader & Rolling Caster Dolly ---
    leg_angles = (0.0, 2.0 * math.pi / 3.0, 4.0 * math.pi / 3.0)
    r_top = 0.30
    y_top = 2.62
    r_bot = 1.40
    y_bot = 0.24
    y_spread = 0.88
    # Exact leg radius at y_spread so mid-level spreader struts meet the dual-tube legs cleanly.
    r_spread = lerp(r_top, r_bot, (y_top - y_spread) / (y_top - (y_bot + 0.06)))

    add_cylinder_between(cam, (0.0, 0.18, 0.0), (0.0, 0.34, 0.0), 0.20, 0.18, c_metal, segs=6)
    add_cylinder_between(cam, (0.0, y_spread - 0.06, 0.0), (0.0, y_spread + 0.06, 0.0), 0.15, 0.15, c_metal, segs=6)

    for ang in leg_angles:
        sa, ca = math.sin(ang), math.cos(ang)
        rad = v3(sa, 0.0, ca)
        tan = v3(ca, 0.0, -sa)

        for side in (-1.0, 1.0):
            p_hi = rad * r_top + tan * (side * 0.105) + v3(0.0, y_top, 0.0)
            p_lo = rad * r_bot + tan * (side * 0.055) + v3(0.0, y_bot + 0.06, 0.0)
            add_cylinder_between(cam, p_hi, p_lo, 0.036, 0.030, c_dark, segs=5)

        p_mid = rad * lerp(r_top, r_bot, 0.52) + v3(0.0, lerp(y_top, y_bot, 0.52), 0.0)
        add_simple_oriented_box(cam, p_mid, tan, v3(0.0, 1.0, 0.0), rad, 0.25, 0.11, 0.10, c_metal)

        add_cylinder_between(
            cam, (0.0, y_spread, 0.0), rad * r_spread + v3(0.0, y_spread, 0.0), 0.028, 0.026, c_body_hi, segs=5,
        )
        p_arm_end = rad * r_bot + v3(0.0, y_bot, 0.0)
        add_cylinder_between(cam, (0.0, y_bot, 0.0), p_arm_end, 0.048, 0.044, c_body_hi, segs=5)

        add_cylinder_between(
            cam,
            rad * r_bot + v3(0.0, 0.18, 0.0),
            rad * r_bot + v3(0.0, 0.32, 0.0),
            0.095, 0.088, c_metal, segs=6,
        )
        # Industrial rubber caster wheel resting at y = 0.0 with metallic hub sides
        wc = rad * (r_bot + 0.04) + v3(0.0, 0.13, 0.0)
        add_cylinder_between(
            cam, wc - tan * 0.075, wc + tan * 0.075, 0.13, 0.13, c_rubber,
            segs=8, cap_start_color=c_metal, cap_end_color=c_metal,
        )

    # --- B. Tripod Bowl Collar & Heavy Broadcast Fluid Head ---
    add_cylinder_between(cam, (0.0, 2.52, 0.0), (0.0, 2.74, 0.0), 0.36, 0.32, c_body_hi, segs=8)
    add_cylinder_between(cam, (0.0, 2.74, 0.0), (0.0, 2.94, 0.0), 0.26, 0.28, c_dark, segs=8)
    add_chamfered_box(cam, 0.0, 3.08, 0.02, 0.56, 0.32, 0.68, c_body_hi, bevel=0.035, end_bevel=True)
    for sx in (-0.32, 0.32):
        add_cylinder_between(cam, (sx * 0.85, 3.06, 0.06), (sx * 1.18, 3.06, 0.06), 0.10, 0.09, c_metal, segs=6)
    add_chamfered_box(cam, 0.0, 3.26, 0.08, 0.52, 0.09, 0.96, c_metal, bevel=0.015, end_bevel=False)

    # --- C. Broadcast Camera Body, Side Control Panel & Top Carry Handle ---
    add_chamfered_box(cam, 0.0, 3.70, 0.03, 0.72, 0.80, 1.50, c_dark, bevel=0.045, end_bevel=True)
    for sx in (-0.37, 0.37):
        add_simple_box(cam, sx, 3.72, -0.05, 0.05, 0.56, 1.04, c_body_hi)
    add_simple_box(cam, 0.0, 4.18, 0.50, 0.16, 0.18, 0.16, c_body_hi)
    add_simple_box(cam, 0.0, 4.18, -0.46, 0.16, 0.18, 0.16, c_body_hi)
    add_chamfered_box(cam, 0.0, 4.29, 0.02, 0.18, 0.10, 1.14, c_dark, bevel=0.022, end_bevel=False)

    # --- D. Studio Box Broadcast Lens with Flared Hollow Sun Hood & Dark Blue Front Glass ---
    add_chamfered_box(cam, 0.0, 3.68, 1.38, 0.76, 0.72, 1.24, c_dark, bevel=0.045, end_bevel=True)
    add_chamfered_box(cam, 0.0, 3.68, 0.82, 0.80, 0.76, 0.14, c_metal, bevel=0.025, end_bevel=False)
    add_chamfered_box(cam, 0.0, 3.68, 1.54, 0.79, 0.75, 0.16, c_body_hi, bevel=0.025, end_bevel=False)
    add_chamfered_box(cam, 0.44, 3.58, 1.28, 0.18, 0.40, 0.58, c_body_hi, bevel=0.02, end_bevel=False)
    add_simple_box(cam, 0.535, 3.64, 1.28, 0.025, 0.12, 0.28, c_accent)

    # Flared hollow rectangular matte-box sun hood (z in [+1.98, +2.38], mitered closed loop)
    hood_y = 3.68
    hood_sec = [
        (1.98, 0.00),
        (2.38, 0.10),
        (2.38, 0.145),
        (1.98, 0.045),
    ]
    hood_corners = [
        (0.35, 0.33, 1.0, 1.0),
        (-0.35, 0.33, -1.0, 1.0),
        (-0.35, -0.33, -1.0, -1.0),
        (0.35, -0.33, 1.0, -1.0),
    ]
    hood_rings = []
    for hx, hy, sx, sy in hood_corners:
        ring = [(hx + sx * dr, hood_y + hy + sy * dr, pz) for (pz, dr) in hood_sec]
        hood_rings.append(ring)
    add_lofted_solid(cam, hood_rings, c_rubber, cap_start=False, cap_end=False, closed_loop=True)

    # Recessed circular front lens barrel bezel & dark bluish convex optical glass element
    add_cylinder_between(cam, (0.0, hood_y, 1.97), (0.0, hood_y, 2.04), 0.31, 0.30, c_rubber, segs=10)
    lens_rings = [
        [(math.cos(2 * math.pi * k / 10) * 0.275, hood_y + math.sin(2 * math.pi * k / 10) * 0.275, 2.02) for k in range(10)],
        [(math.cos(2 * math.pi * k / 10) * 0.235, hood_y + math.sin(2 * math.pi * k / 10) * 0.235, 2.068) for k in range(10)],
        [(math.cos(2 * math.pi * k / 10) * 0.135, hood_y + math.sin(2 * math.pi * k / 10) * 0.135, 2.095) for k in range(10)],
    ]
    add_lofted_solid(
        cam, lens_rings, c_lens_gl, cap_start=True, cap_end=True,
        band_colors=[c_lens_gl, c_lens_gl], cap_end_color=c_lens_in,
    )

    # --- E. Broadcast Viewfinder Monitor with Shaded Hood (max y = 4.50 <= 4.60) ---
    add_cylinder_between(cam, (0.0, 4.10, -0.58), (0.0, 4.28, -0.78), 0.045, 0.040, c_metal, segs=5)
    add_chamfered_box(cam, 0.0, 4.31, -0.82, 0.54, 0.36, 0.24, c_dark, bevel=0.022, end_bevel=False)
    add_simple_box(cam, 0.0, 4.31, -0.945, 0.44, 0.27, 0.02, c_vf_scr)
    add_simple_box(cam, 0.0, 4.48, -1.01, 0.54, 0.04, 0.18, c_rubber)
    for sx in (-0.255, 0.255):
        add_simple_box(cam, sx, 4.32, -1.00, 0.035, 0.32, 0.16, c_rubber)

    # --- F. Two Pan-Bar Arms with Ribbed Handles & Zoom/Focus Demand Grips ---
    for sx in (-1.0, 1.0):
        arm_pts = [
            (sx * 0.28, 3.06, -0.14),
            (sx * 0.48, 2.98, -0.56),
            (sx * 0.64, 2.86, -1.02),
            (sx * 0.72, 2.74, -1.32),
        ]
        add_swept_tube(cam, arm_pts, 0.026, c_metal, segs=5)
        add_cylinder_between(
            cam, (sx * 0.64, 2.86, -1.02), (sx * 0.73, 2.72, -1.36), 0.044, 0.042, c_rubber, segs=6,
        )
        add_cylinder_between(
            cam, (sx * 0.67, 2.84, -1.16), (sx * 0.79, 2.84, -1.16), 0.055, 0.048, c_body_hi, segs=6,
        )

    # --- G. Rear V-Mount Broadcast Battery Pack ---
    add_chamfered_box(cam, 0.0, 3.68, -0.88, 0.54, 0.62, 0.30, c_batt, bevel=0.028, end_bevel=True)
    add_simple_box(cam, 0.0, 3.92, -1.032, 0.30, 0.06, 0.025, c_accent)

    # --- H. Broadcast Triax / Fiber Cable Sweeping Cleanly Down Rear Leg ---
    cable_pts = [
        (0.20, 3.36, -0.78),
        (0.32, 2.90, -0.86),
        (0.42, 2.24, -0.68),
        (0.72, 1.38, -0.54),
        (1.02, 0.56, -0.60),
        (1.18, 0.08, -0.68),
        (1.24, 0.03, -0.82),
    ]
    add_swept_tube(cam, cable_pts, 0.026, c_rubber, segs=5)

    # --- I. On-Air Red Tally Light (tv_tally, 48 tris <= 60) ---
    add_simple_box(cam, 0.0, 4.06, 1.05, 0.24, 0.06, 0.20, c_dark)
    tally_rings = [
        [(math.cos(2 * math.pi * k / 8) * 0.085, 4.09, 1.05 + math.sin(2 * math.pi * k / 8) * 0.075) for k in range(8)],
        [(math.cos(2 * math.pi * k / 8) * 0.082, 4.17, 1.05 + math.sin(2 * math.pi * k / 8) * 0.072) for k in range(8)],
        [(math.cos(2 * math.pi * k / 8) * 0.048, 4.22, 1.05 + math.sin(2 * math.pi * k / 8) * 0.042) for k in range(8)],
    ]
    add_lofted_solid(tally, tally_rings, (1.0, 0.0, 0.0, 1.0), cap_start=True, cap_end=True)

    return cam, tally


# ---------------------------------------------------------------------------
# Mesh finalization (sharp edges + WeightedNormal + linear COLOR_0).
# ---------------------------------------------------------------------------
def finalize_mesh_object(name, builder, scene, sharp_angle_deg=50.0):
    """Convert ColoredMeshBuilder into a Blender Object with WeightedNormal & COLOR_0."""
    bm = builder.bm
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    degen = [f for f in bm.faces if f.calc_area() < 1e-9]
    if degen:
        bmesh.ops.delete(bm, geom=degen, context='FACES')

    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    threshold = math.radians(sharp_angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) <= threshold
        else:
            e.smooth = False

    face_colors = None
    if builder.use_vertex_color:
        col_layer = builder.col_layer
        face_colors = [builder.palette[f[col_layer]] for f in bm.faces]

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])

    if builder.use_vertex_color and face_colors is not None:
        if len(mesh.polygons) != len(face_colors):
            raise RuntimeError(
                f'Mesh "{name}" polygon count mismatch ({len(mesh.polygons)} vs {len(face_colors)}).'
            )
        color_attr = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='CORNER')
        mesh.color_attributes.active_color_index = 0
        mesh.color_attributes.render_color_index = 0
        data = color_attr.data
        for poly, rgba in zip(mesh.polygons, face_colors):
            for loop_idx in poly.loop_indices:
                data[loop_idx].color = rgba

    obj = bpy.data.objects.new(name, mesh)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    scene.collection.objects.link(obj)

    wn = obj.modifiers.new('WeightedNormal', 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    wn.weight = 50
    return obj


# ---------------------------------------------------------------------------
# Region-restricted geometry & exported GLB validation checks.
# ---------------------------------------------------------------------------
def validate_scene_geometry(objs):
    """Validate dimensions, floor contacts, clearances, and attributes in Three.js space."""
    for name, obj in objs.items():
        mesh = obj.data
        if len(mesh.vertices) == 0 or len(mesh.polygons) == 0:
            raise RuntimeError(f'Mesh "{name}" is empty.')
        if len(mesh.uv_layers) != 0:
            raise RuntimeError(f'Mesh "{name}" must not have UVs.')

        expect_col = name in COLORED_MESH_NAMES
        if expect_col and len(mesh.color_attributes) != 1:
            raise RuntimeError(f'Mesh "{name}" must have exactly 1 color attribute.')
        if not expect_col and len(mesh.color_attributes) != 0:
            raise RuntimeError(f'Mesh "{name}" must not have color attributes.')

        pts = [to_three(v.co) for v in mesh.vertices]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        zs = [p[2] for p in pts]

        if name == 'bench_chair':
            if abs(min(ys)) > 0.02:
                raise RuntimeError(f'bench_chair floor mismatch: min_y={min(ys):.4f}')
            if not (2.95 <= max(ys) <= 3.20):
                raise RuntimeError(f'bench_chair height out of range: max_y={max(ys):.4f}')
            if max(abs(x) for x in xs) > 0.88:
                raise RuntimeError(f'bench_chair too wide for 2.1 pitch: max_|x|={max(abs(x) for x in xs):.4f}')
            if (max(zs) - min(zs)) > 1.82:
                raise RuntimeError(f'bench_chair depth exceeds 1.8: depth={max(zs) - min(zs):.4f}')
            seat_ys = [y for (x, y, z) in pts if abs(x) <= 0.65 and -0.35 <= z <= 0.45 and 1.15 <= y <= 1.70]
            if not seat_ys or not (1.40 <= max(seat_ys) <= 1.60):
                raise RuntimeError(f'bench_chair seat height mismatch: {max(seat_ys) if seat_ys else None}')

        elif name == 'vip_chair':
            if abs(min(ys)) > 0.02:
                raise RuntimeError(f'vip_chair floor mismatch: min_y={min(ys):.4f}')
            if max(abs(x) for x in xs) > 1.06:
                raise RuntimeError(f'vip_chair exceeds 2.1 width: max_|x|={max(abs(x) for x in xs):.4f}')
            seat_ys = [y for (x, y, z) in pts if abs(x) <= 0.55 and -0.30 <= z <= 0.45 and 1.15 <= y <= 1.70]
            if not seat_ys or not (1.40 <= max(seat_ys) <= 1.60):
                raise RuntimeError(f'vip_chair seat height mismatch: {max(seat_ys) if seat_ys else None}')

        elif name == 'table_body':
            if abs(min(ys)) > 0.02:
                raise RuntimeError(f'table_body floor mismatch: min_y={min(ys):.4f}')
            if max(ys) > 4.60 + 1e-4:
                raise RuntimeError(f'table_body exceeds y=4.6: max_y={max(ys):.4f}')
            if max(zs) > 1.505:
                raise RuntimeError(f'table_body front exceeds z=+1.5: max_z={max(zs):.4f}')
            if not (10.15 <= max(abs(x) for x in xs) <= 10.35):
                raise RuntimeError(f'table_body half-width mismatch: max_|x|={max(abs(x) for x in xs):.4f}')
            for ox in (-7.6, -2.7, 2.7, 7.6):
                blocked = [
                    (x, y, z) for (x, y, z) in pts
                    if abs(x - ox) < 0.85 and 0.15 < y < 2.55 and -1.45 < z < -0.10
                ]
                if blocked:
                    raise RuntimeError(f'table_body blocks official knee space at x={ox}: {blocked[0]}')

        elif name == 'table_monitors':
            if min(ys) < 2.90 or max(ys) > 4.60 + 1e-4:
                raise RuntimeError(f'table_monitors height out of range: y in [{min(ys):.3f}, {max(ys):.3f}]')
            if max(zs) > 1.505:
                raise RuntimeError(f'table_monitors front exceeds z=+1.5: max_z={max(zs):.4f}')
            if max(abs(x) for x in xs) > 6.60:
                raise RuntimeError(f'table_monitors width out of range: max_|x|={max(abs(x) for x in xs):.4f}')

        elif name == 'table_screens':
            if max(ys) > 4.55:
                raise RuntimeError(f'table_screens exceeds y=4.55: max_y={max(ys):.4f}')
            monitor_polys = 0
            for poly in mesh.polygons:
                center_t = to_three(poly.center)
                if center_t[1] > 3.6 and any(abs(center_t[0] - mx) < 0.35 for mx in MONITOR_XS):
                    monitor_polys += 1
                    n_t = to_three(poly.normal)
                    if n_t[2] > -0.5:
                        raise RuntimeError(f'Monitor screen normal does not face -z: {n_t}')
            if monitor_polys != 3:
                raise RuntimeError(f'Expected 3 monitor screen faces, found {monitor_polys}')

        elif name == 'tv_camera':
            if abs(min(ys)) > 0.02:
                raise RuntimeError(f'tv_camera floor mismatch: min_y={min(ys):.4f}')
            if max(ys) > 4.60 + 1e-4:
                raise RuntimeError(f'tv_camera exceeds y=4.6: max_y={max(ys):.4f}')
            tripod_r = max(math.hypot(x, z) for (x, y, z) in pts if y < 2.20)
            if tripod_r > 1.70 + 1e-4:
                raise RuntimeError(f'tv_camera tripod radius exceeds 1.7: r={tripod_r:.4f}')
            head_max_z = max(z for (_, y, z) in pts if y > 3.0)
            if head_max_z < 1.80:
                raise RuntimeError(f'tv_camera lens does not extend toward +z: max_z={head_max_z:.4f}')

        elif name == 'tv_tally':
            if max(ys) > 4.60 + 1e-4 or min(ys) < 3.80:
                raise RuntimeError(f'tv_tally height out of range: y in [{min(ys):.3f}, {max(ys):.3f}]')


def _read_color0_minmax(gltf, bin_chunk, acc_idx):
    """Decode COLOR_0 accessor from the GLB BIN chunk and return (min_rgb, max_rgb, min_a)."""
    acc = gltf['accessors'][acc_idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    comp_type = acc['componentType']
    acc_type = acc['type']
    count = acc['count']
    n_comp = 4 if acc_type == 'VEC4' else 3
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)

    if comp_type == 5126:    # FLOAT
        fmt, scale, elem_bytes = f'<{n_comp}f', 1.0, 4 * n_comp
    elif comp_type == 5123:  # UNSIGNED_SHORT (normalized)
        fmt, scale, elem_bytes = f'<{n_comp}H', 1.0 / 65535.0, 2 * n_comp
    elif comp_type == 5121:  # UNSIGNED_BYTE (normalized)
        fmt, scale, elem_bytes = f'<{n_comp}B', 1.0 / 255.0, n_comp
    else:
        raise RuntimeError(f'Unsupported COLOR_0 componentType: {comp_type}')

    stride = bv.get('byteStride', elem_bytes)
    min_rgb, max_rgb, min_a = 1e9, -1e9, 1e9
    for i in range(count):
        vals = struct.unpack_from(fmt, bin_chunk, offset + i * stride)
        r, g, b = vals[0] * scale, vals[1] * scale, vals[2] * scale
        min_rgb = min(min_rgb, r, g, b)
        max_rgb = max(max_rgb, r, g, b)
        min_a = min(min_a, vals[3] * scale if n_comp == 4 else 1.0)
    return min_rgb, max_rgb, min_a


def validate_glb(glb_path):
    """Parse exported GLB JSON + BIN chunks and verify budgets, names, and COLOR_0 data."""
    size_bytes = os.path.getsize(glb_path)
    if size_bytes > MAX_GLB_BYTES:
        raise RuntimeError(f'GLB exceeds {MAX_GLB_BYTES} bytes: {size_bytes} bytes.')

    with open(glb_path, 'rb') as fp:
        raw = fp.read()

    magic, version, _length = struct.unpack_from('<4sII', raw, 0)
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

    if gltf.get('images'):
        raise RuntimeError('GLB must not contain embedded images.')
    if gltf.get('animations'):
        raise RuntimeError('GLB must not contain animations.')
    if gltf.get('cameras'):
        raise RuntimeError('GLB must not contain cameras.')
    if gltf.get('materials'):
        raise RuntimeError('GLB must not contain materials.')
    if 'KHR_draco_mesh_compression' in gltf.get('extensionsUsed', []):
        raise RuntimeError('GLB must not use Draco compression.')

    accessors = gltf.get('accessors', [])
    meshes = gltf.get('meshes', [])
    nodes = gltf.get('nodes', [])

    tris_by_name = {}
    for node in nodes:
        if 'mesh' not in node:
            continue
        name = node.get('name', '')
        mesh_def = meshes[node['mesh']]
        prims = mesh_def.get('primitives', [])
        if len(prims) != 1:
            raise RuntimeError(f'Mesh "{name}" should have 1 primitive, found {len(prims)}.')
        prim = prims[0]
        attrs = prim.get('attributes', {})
        if 'TEXCOORD_0' in attrs:
            raise RuntimeError(f'Mesh "{name}" exported unexpected TEXCOORD_0.')
        if 'NORMAL' not in attrs:
            raise RuntimeError(f'Mesh "{name}" is missing NORMAL attribute.')
        if 'COLOR_1' in attrs:
            raise RuntimeError(f'Mesh "{name}" exported unexpected extra COLOR_1.')

        if name in COLORED_MESH_NAMES:
            if 'COLOR_0' not in attrs:
                raise RuntimeError(f'Mesh "{name}" is missing required COLOR_0 attribute.')
            min_rgb, max_rgb, min_a = _read_color0_minmax(gltf, bin_chunk, attrs['COLOR_0'])
            if min_rgb > 0.25:
                raise RuntimeError(f'Mesh "{name}" COLOR_0 has no dark structure values (min={min_rgb:.3f}).')
            if name in ('bench_chair', 'vip_chair') and max_rgb < 0.98:
                raise RuntimeError(f'Mesh "{name}" COLOR_0 missing pure white upholstery (max={max_rgb:.3f}).')
            if name in ('table_body', 'tv_camera') and max_rgb < 0.20:
                raise RuntimeError(f'Mesh "{name}" COLOR_0 contrast too low (max={max_rgb:.3f}).')
            if name == 'table_monitors' and max_rgb < 0.08:
                raise RuntimeError(f'Mesh "{name}" COLOR_0 contrast too low (max={max_rgb:.3f}).')
            if min_a < 0.99:
                raise RuntimeError(f'Mesh "{name}" COLOR_0 has unexpected alpha < 1.0 ({min_a:.3f}).')
        else:
            if 'COLOR_0' in attrs:
                raise RuntimeError(f'Mesh "{name}" should not export COLOR_0.')

        if 'indices' in prim:
            count = accessors[prim['indices']]['count']
        else:
            count = accessors[attrs['POSITION']]['count']
        tris_by_name[name] = count // 3

    for req in EXPECTED_MESH_NAMES:
        if req not in tris_by_name:
            raise RuntimeError(f'Missing required mesh "{req}" in exported GLB.')
        if tris_by_name[req] > MAX_TRIS_BY_MESH[req]:
            raise RuntimeError(
                f'Mesh "{req}" exceeds budget ({tris_by_name[req]} > {MAX_TRIS_BY_MESH[req]}).'
            )

    total_tris = sum(tris_by_name.values())
    if total_tris > MAX_TOTAL_TRIS:
        raise RuntimeError(f'Total triangles ({total_tris}) exceed limit ({MAX_TOTAL_TRIS}).')

    return tris_by_name, total_tris, size_bytes


# ---------------------------------------------------------------------------
# Entry point.
# ---------------------------------------------------------------------------
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    bench_b = build_bench_chair()
    vip_b = build_vip_chair()
    table_body_b, table_monitors_b, table_screens_b = build_scorers_table()
    tv_cam_b, tv_tally_b = build_tv_camera()

    objs = {
        'bench_chair': finalize_mesh_object('bench_chair', bench_b, scene, sharp_angle_deg=52.0),
        'vip_chair': finalize_mesh_object('vip_chair', vip_b, scene, sharp_angle_deg=54.0),
        'table_body': finalize_mesh_object('table_body', table_body_b, scene, sharp_angle_deg=48.0),
        'table_monitors': finalize_mesh_object('table_monitors', table_monitors_b, scene, sharp_angle_deg=48.0),
        'table_screens': finalize_mesh_object('table_screens', table_screens_b, scene, sharp_angle_deg=45.0),
        'tv_camera': finalize_mesh_object('tv_camera', tv_cam_b, scene, sharp_angle_deg=50.0),
        'tv_tally': finalize_mesh_object('tv_tally', tv_tally_b, scene, sharp_angle_deg=52.0),
    }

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

    tris_by_name, total_tris, size_bytes = validate_glb(OUT_PATH)
    per_mesh = ' '.join(f'{n}={tris_by_name[n]}' for n in EXPECTED_MESH_NAMES)
    print(f'COURTSIDE: {per_mesh} total={total_tris} bytes={size_bytes}')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERROR make_courtside: {exc}', file=sys.stderr)
        sys.exit(1)
