"""Generate the procedural 3D NBA basketball stanchion & hoop GLB asset.

Usage (Blender 5.3, headless):
  blender -b --factory-startup --python scripts/blender/make_hoop.py -- assets/models/hoop.glb

Units:
  1 unit = 1 FOOT.

Coordinate system:
  Final coordinates in three.js (Y-up, exported via export_yup=True) match
  Hoop3D.tsx for the +x basket:
    +x: outward away from center court (baseline x=47, board face x=43)
    +y: vertical height (hardwood floor y=0, rim y=10)
    +z: court width (center z=0, backboard z in [-3, +3])
  Blender Z-up -> glTF Y-up conversion:
    (x, y, z)_three = (X, Z, -Y)_blender  <=>  (X, Y, Z)_blender = (x, -z, y)_three

Named meshes (one per material, transforms applied at identity):
  pad    - team-colored matte vinyl padding (quilted base, boom sleeve, board U-pad)
  trim   - secondary-color inlaid accent stripe recessed into the base padding
  steel  - graphite steel chassis, casters/feet, counterweight, rectangular mast &
           double-parallelogram boom, articulation cheek plates, H-spider,
           shot-clock housing with recessed bezels/fins/arms, and boom conduit cable
  chrome - twin hydraulic cylinders & rods, hinge pins, and hex bolt heads
  alum   - brushed aluminum mitered U-channel backboard frame
  rim    - breakaway rim in LOCAL rim coords (origin at rim center, +x toward glass,
           +y up): 0.052 ft tube ring, C-plate with 4 bolts, chamfered spring box,
           two wrap-around gusset arms, and 12 under-rim wire net hooks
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
# Immutable court & hoop dimensions (feet) — physics & animations depend on these.
# ---------------------------------------------------------------------------
HALF_L = 47.0
BOARD_FACE = 43.0
RIM_X = 41.75
RIM_Y = 10.0
RIM_RADIUS = 0.75
RIM_TUBE_R = 0.052
TO_BOARD = BOARD_FACE - RIM_X  # 1.25 ft

SHOT_CLOCK_X = BOARD_FACE
SHOT_CLOCK_Y = 13.65
SHOT_CLOCK_SCREEN_DX = 0.49
SHOT_CLOCK_SCREEN_W = 2.55
SHOT_CLOCK_SCREEN_H = 0.92

# Hard budgets validated against the exported GLB.
MAX_TOTAL_TRIS = 14000
MAX_GLB_BYTES = 450 * 1024
EXPECTED_MESH_NAMES = ('pad', 'trim', 'steel', 'chrome', 'alum', 'rim')

OUT_PATH = (
    sys.argv[sys.argv.index('--') + 1]
    if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1
    else os.path.join('assets', 'models', 'hoop.glb')
)


# ---------------------------------------------------------------------------
# Coordinate & vector utilities.
# ---------------------------------------------------------------------------
def to_bl(x, y, z):
    """Map Three.js (x, y, z) to Blender (X, Y, Z) so export_yup=True recovers (x, y, z)."""
    return Vector((float(x), -float(z), float(y)))


def to_three(v):
    """Map Blender Vector (X, Y, Z) back to Three.js (x, y, z)."""
    return (v.x, v.z, -v.y)


def v3(x, y, z):
    """Create a Three.js-space Vector for intermediate geometric calculations."""
    return Vector((float(x), float(y), float(z)))


def clamp(val, lo, hi):
    return lo if val < lo else (hi if val > hi else val)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    if abs(e1 - e0) < 1e-8:
        return 1.0 if x >= e1 else 0.0
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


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


def _merge_sub_bm(dst_bm, sub_bm, check_closed=True):
    """Finalize normals on sub_bm and append its geometry cleanly into dst_bm."""
    bmesh.ops.remove_doubles(sub_bm, verts=list(sub_bm.verts), dist=1e-6)
    sub_bm.faces.ensure_lookup_table()
    if not sub_bm.faces:
        sub_bm.free()
        return

    bmesh.ops.recalc_face_normals(sub_bm, faces=list(sub_bm.faces))
    if check_closed:
        vol = _signed_volume(sub_bm)
        if vol < -1e-9:
            bmesh.ops.reverse_faces(sub_bm, faces=list(sub_bm.faces))

    vmap = {}
    for v in sub_bm.verts:
        vmap[v] = dst_bm.verts.new(v.co)

    for f in sub_bm.faces:
        new_vs = [vmap[v] for v in f.verts]
        # Skip degenerate faces with repeated vertices or zero area.
        if len(set(new_vs)) < 3:
            continue
        try:
            nf = dst_bm.faces.new(new_vs)
            nf.smooth = True
        except ValueError:
            pass

    sub_bm.free()


def _cap_ring_fan(bm, ring, center_co, flip=False):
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
        except ValueError:
            pass


def _bridge_ring_pair(bm, r0, r1, closed=True):
    """Bridge two equal-length rings with clean quads."""
    n = len(r0)
    count = n if closed else n - 1
    for i in range(count):
        j = (i + 1) % n
        try:
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.smooth = True
        except ValueError:
            pass


def rounded_rect_2d(hu, hv, r, segs=3):
    """2D counter-clockwise rounded rectangle centered at (0, 0) with half-extents (hu, hv)."""
    r = clamp(r, 0.0, min(hu, hv) * 0.92)
    pts = []
    if r < 1e-5:
        return [(hu, hv), (-hu, hv), (-hu, -hv), (hu, -hv)]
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
    b = clamp(bevel, 0.0, min(hu, hv) * 0.45)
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


def add_lofted_solid(dst_bm, rings_three, cap_start=True, cap_end=True, closed_loop=False):
    """Build a closed solid from a list of equal-length 3D rings in Three.js coordinates."""
    sub = bmesh.new()
    bm_rings = [[sub.verts.new(to_bl(p[0], p[1], p[2])) for p in ring] for ring in rings_three]
    n_rings = len(bm_rings)
    for i in range(n_rings - 1):
        _bridge_ring_pair(sub, bm_rings[i], bm_rings[i + 1], closed=True)
    if closed_loop:
        _bridge_ring_pair(sub, bm_rings[-1], bm_rings[0], closed=True)
    else:
        if cap_start:
            c0 = sum((v.co for v in bm_rings[0]), Vector()) / len(bm_rings[0])
            _cap_ring_fan(sub, bm_rings[0], c0, flip=True)
        if cap_end:
            c1 = sum((v.co for v in bm_rings[-1]), Vector()) / len(bm_rings[-1])
            _cap_ring_fan(sub, bm_rings[-1], c1, flip=False)
    _merge_sub_bm(dst_bm, sub, check_closed=True)


def add_chamfered_box(dst_bm, cx, cy, cz, sx, sy, sz, bevel=0.03, rot_z=0.0, end_bevel=True):
    """Closed chamfered rectangular box centered at (cx, cy, cz) in Three.js coords."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    b = clamp(bevel, 0.0, min(hx, hy, hz) * 0.42)
    cz_r, sz_r = math.cos(rot_z), math.sin(rot_z)

    def place(lx, ly, lz):
        rx = lx * cz_r - ly * sz_r
        ry = lx * sz_r + ly * cz_r
        return (cx + rx, cy + ry, cz + lz)

    prof_full = chamfered_rect_2d(hy, hz, b)
    if end_bevel and b > 1e-4:
        prof_in = chamfered_rect_2d(hy - b * 0.65, hz - b * 0.65, b * 0.5)
        stations = [
            (-hx, prof_in),
            (-hx + b * 0.65, prof_full),
            (hx - b * 0.65, prof_full),
            (hx, prof_in),
        ]
    else:
        stations = [(-hx, prof_full), (hx, prof_full)]

    rings = [[place(lx, ly, lz) for (ly, lz) in prof] for (lx, prof) in stations]
    add_lofted_solid(dst_bm, rings, cap_start=True, cap_end=True)


def add_chamfered_beam(dst_bm, p0, p1, depth_y, width_z, bevel=0.04, end_chamfer=True):
    """Rectangular chamfered hollow-section steel beam between Three.js points p0 and p1."""
    a = v3(*p0)
    b_pt = v3(*p1)
    delta = b_pt - a
    length = delta.length
    if length < 1e-5:
        return
    axis = delta / length

    # Construct orthogonal frame: side lies horizontally when beam runs in XY plane.
    world_y = v3(0.0, 1.0, 0.0)
    side = axis.cross(world_y)
    if side.length < 1e-4:
        side = v3(0.0, 0.0, 1.0)
    else:
        side.normalize()
    up = side.cross(axis).normalized()

    hy = depth_y * 0.5
    hz = width_z * 0.5
    ch = clamp(bevel, 0.0, min(hy, hz) * 0.42)
    prof_full = chamfered_rect_2d(hy, hz, ch)

    if end_chamfer and ch > 1e-4 and length > ch * 2.5:
        eb = ch * 0.55
        prof_end = chamfered_rect_2d(hy - eb, hz - eb, ch * 0.45)
        stations = [
            (0.0, prof_end),
            (eb, prof_full),
            (length - eb, prof_full),
            (length, prof_end),
        ]
    else:
        stations = [(0.0, prof_full), (length, prof_full)]

    rings = []
    for s, prof in stations:
        origin = a + axis * s
        ring = []
        for u, v in prof:
            pt = origin + up * u + side * v
            ring.append((pt.x, pt.y, pt.z))
        rings.append(ring)
    add_lofted_solid(dst_bm, rings, cap_start=True, cap_end=True)


def add_cylinder_between(dst_bm, p0, p1, r0, r1=None, segs=12, end_bevel=0.0):
    """Closed smooth cylinder connecting Three.js points p0 and p1."""
    if r1 is None:
        r1 = r0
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
        stations = [
            (0.0, r0 - eb),
            (eb, r0),
            (length - eb, r1),
            (length, r1 - eb),
        ]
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
    add_lofted_solid(dst_bm, rings, cap_start=True, cap_end=True)


def add_hex_bolt(dst_bm, pos, normal_dir, radius=0.042, height=0.036):
    """Six-sided chamfered hex bolt head oriented along normal_dir in Three.js coords."""
    p0 = v3(*pos)
    n = v3(*normal_dir).normalized()
    p1 = p0 + n * height
    add_cylinder_between(dst_bm, p0, p1, radius, radius, segs=6, end_bevel=min(radius, height) * 0.28)


def add_extruded_poly_z(dst_bm, poly_xy, z_center, thickness, bevel=0.015):
    """Extrude a convex/simple 2D polygon in Three.js XY along Z with chamfered rims."""
    n = len(poly_xy)
    cx = sum(p[0] for p in poly_xy) / n
    cy = sum(p[1] for p in poly_xy) / n
    hz = thickness * 0.5
    b = clamp(bevel, 0.0, hz * 0.45)

    def inset_poly(amt):
        out = []
        for x, y in poly_xy:
            dx, dy = x - cx, y - cy
            d = math.hypot(dx, dy)
            if d > 1e-5:
                scale = max(0.1, (d - amt) / d)
                out.append((cx + dx * scale, cy + dy * scale))
            else:
                out.append((x, y))
        return out

    if b > 1e-4:
        p_in = inset_poly(b * 0.85)
        stations = [
            (z_center - hz, p_in),
            (z_center - hz + b, poly_xy),
            (z_center + hz - b, poly_xy),
            (z_center + hz, p_in),
        ]
    else:
        stations = [(z_center - hz, poly_xy), (z_center + hz, poly_xy)]

    rings = [[(x, y, z) for (x, y) in poly] for (z, poly) in stations]
    add_lofted_solid(dst_bm, rings, cap_start=True, cap_end=True)


def add_swept_cable(dst_bm, pts_three, radius=0.04, segs=6):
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
            t = ((pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized())
            t = t.normalized() if t.length > 1e-5 else (pts[i + 1] - pts[i]).normalized()
        tangents.append(t)

    # Initial frame perpendicular to first tangent.
    t0 = tangents[0]
    ref = v3(0.0, 1.0, 0.0) if abs(t0.y) < 0.9 else v3(1.0, 0.0, 0.0)
    u = t0.cross(ref).normalized()
    v = t0.cross(u).normalized()

    rings = []
    for i in range(m):
        ti = tangents[i]
        if i > 0:
            # Parallel transport previous normal onto plane perpendicular to ti.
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

    add_lofted_solid(dst_bm, rings, cap_start=True, cap_end=True)


# ---------------------------------------------------------------------------
# 1. PAD & TRIM: Sculpted quilted base pad, inlaid trim, boom sleeve, board U-pad.
# ---------------------------------------------------------------------------
def _base_front_x(y):
    """Slightly raked modern NBA stanchion front face (strictly >= 49.65)."""
    # Bottom skirt at y=0.46 -> x=49.68, gentle backward lean to x=50.00 at y=4.20,
    # then curving smoothly back over the top shoulder.
    t_lin = clamp((y - 0.46) / (4.20 - 0.46), 0.0, 1.0)
    x = lerp(49.68, 50.00, t_lin)
    if y > 4.20:
        s = clamp((y - 4.20) / (4.94 - 4.20), 0.0, 1.0)
        x += 0.68 * (1.0 - math.sqrt(max(0.0, 1.0 - s * s)))
    return x


def _base_back_x(y):
    """Tapered rear profile of the base padding (leaves room for rear counterweight)."""
    x = 55.82
    if y > 3.55:
        s = clamp((y - 3.55) / (4.94 - 3.55), 0.0, 1.0)
        x -= 0.72 * (s * s)
    return x


def _base_perimeter_xz(x_front, x_back, half_w, corner_r=0.24, groove_depth=0.038,
                       front_recess=0.0, side_recess=0.0):
    """Return an ordered counter-clockwise loop of (x, z) points around the base pad.

    Includes crisp vertical quilt seam grooves on the front corners and both sides,
    plus optional horizontal channel recess on the front & sides for the inlaid trim.
    """
    xf = x_front + front_recess
    hw = half_w - side_recess
    xb = x_back
    r = clamp(corner_r, 0.06, min((xb - xf) * 0.25, hw * 0.4))

    # Build the +z half (from front-center z=0 around +z corner to back-center z=0),
    # then mirror symmetrically for -z so the perimeter is 100% symmetric and ordered.
    # Seam locations:
    #   Front vertical bolster seams at z = ±2.18
    #   Side vertical quilt seams at x = 51.72 and x = 53.78
    g = groove_depth
    gw = 0.048

    pts = []

    # --- Front face (z from -hw+r to +hw-r, x = xf) ---
    front_zs = [
        -hw + r,
        -2.22 - gw, -2.22, -2.22 + gw,
        0.0,
        2.22 - gw, 2.22, 2.22 + gw,
        hw - r,
    ]
    for z in front_zs:
        is_seam = abs(abs(z) - 2.22) < 1e-4
        pts.append((xf + (g if is_seam else 0.0), z))

    # --- Front +z rounded corner (3 segments) ---
    for k in range(1, 4):
        ang = lerp(math.pi, math.pi * 0.5, k / 3.0)
        pts.append((xf + r + math.cos(ang) * r, hw - r + math.sin(ang) * r))

    # --- +z side face (x from xf+r to xb-r, z = +hw) ---
    side_xs = [
        51.72 - gw, 51.72, 51.72 + gw,
        53.78 - gw, 53.78, 53.78 + gw,
    ]
    for sx in side_xs:
        if xf + r + 0.05 < sx < xb - r - 0.05:
            is_seam = (abs(sx - 51.72) < 1e-4) or (abs(sx - 53.78) < 1e-4)
            pts.append((sx, hw - (g if is_seam else 0.0)))

    # --- Rear +z rounded corner (3 segments) ---
    for k in range(0, 4):
        ang = lerp(math.pi * 0.5, 0.0, k / 3.0)
        pts.append((xb - r + math.cos(ang) * r, hw - r + math.sin(ang) * r))

    # --- Rear face (z from +hw-r to -hw+r, x = xb) ---
    pts.append((xb, 1.35))
    pts.append((xb, 0.0))
    pts.append((xb, -1.35))

    # --- Rear -z rounded corner (3 segments) ---
    for k in range(0, 4):
        ang = lerp(0.0, -math.pi * 0.5, k / 3.0)
        pts.append((xb - r + math.cos(ang) * r, -hw + r + math.sin(ang) * r))

    # --- -z side face (x from xb-r back to xf+r, z = -hw) ---
    for sx in reversed(side_xs):
        if xf + r + 0.05 < sx < xb - r - 0.05:
            is_seam = (abs(sx - 51.72) < 1e-4) or (abs(sx - 53.78) < 1e-4)
            pts.append((sx, -hw + (g if is_seam else 0.0)))

    # --- Front -z rounded corner (3 segments: k=0..2; k=3 is front_zs[0]) ---
    for k in range(0, 3):
        ang = lerp(-math.pi * 0.5, -math.pi, k / 3.0)
        pts.append((xf + r + math.cos(ang) * r, -hw + r + math.sin(ang) * r))

    return pts


def build_base_pad_and_trim(pad_bm, trim_bm):
    """Build the sculpted quilted stanchion base pad (with top mast cutout) and inlaid trim."""
    # Y stations from bottom skirt clearance (y=0.46) up to shoulder rim (y=4.88).
    # Tuple: (y, half_w_inset, front_recess, side_recess, seam_groove_depth)
    # Recessed horizontal quilt seams at y=1.32 and y=3.62 (~0.04 ft deep).
    # Recessed trim inlay channel at y in [2.12, 2.72] (~0.048 ft deep).
    stations = [
        (0.46, 0.14, 0.14, 0.14, 0.010),  # Bottom tucked skirt bevel
        (0.56, 0.04, 0.04, 0.04, 0.025),
        (0.68, 0.00, 0.00, 0.00, 0.038),
        # Lower horizontal quilt seam groove (y=1.32)
        (1.27, 0.00, 0.00, 0.00, 0.038),
        (1.32, 0.00, 0.040, 0.040, 0.038),
        (1.37, 0.00, 0.00, 0.00, 0.038),
        # Recessed trim channel (y=2.12..2.72)
        (2.08, 0.00, 0.00, 0.00, 0.038),
        (2.12, 0.00, 0.050, 0.050, 0.005),
        (2.72, 0.00, 0.050, 0.050, 0.005),
        (2.76, 0.00, 0.00, 0.00, 0.038),
        # Upper horizontal quilt seam groove (y=3.62)
        (3.57, 0.00, 0.00, 0.00, 0.038),
        (3.62, 0.00, 0.040, 0.040, 0.038),
        (3.67, 0.00, 0.00, 0.00, 0.038),
        # Upper rounded shoulder transitioning into top deck
        (4.20, 0.00, 0.00, 0.00, 0.036),
        (4.56, 0.04, 0.00, 0.00, 0.026),
        (4.80, 0.14, 0.00, 0.00, 0.016),
    ]

    half_w_base = 2.88  # Total width 5.76 ft <= 6.0 ft

    sub = bmesh.new()
    bm_rings = []
    for y, hw_in, fr, sr, gdepth in stations:
        xf = _base_front_x(y)
        xb = _base_back_x(y)
        hw = half_w_base - hw_in
        loop_xz = _base_perimeter_xz(
            xf, xb, hw, corner_r=0.24, groove_depth=gdepth,
            front_recess=fr, side_recess=sr,
        )
        # Gentle rearward slope on the top shoulder above y=4.20 so the front brow stands proud.
        ring = []
        for x, z in loop_xz:
            y_local = y
            if y > 4.20:
                t_back = clamp((x - 50.6) / 4.6, 0.0, 1.0)
                t_hi = clamp((y - 4.20) / 0.60, 0.0, 1.0)
                y_local -= 0.26 * t_back * t_hi
            ring.append(sub.verts.new(to_bl(x, y_local, z)))
        bm_rings.append(ring)

    for i in range(len(bm_rings) - 1):
        _bridge_ring_pair(sub, bm_rings[i], bm_rings[i + 1], closed=True)

    # Bottom flat cap at y=0.46.
    c_bot = sum((v.co for v in bm_rings[0]), Vector()) / len(bm_rings[0])
    _cap_ring_fan(sub, bm_rings[0], c_bot, flip=True)

    # Top deck with recessed central mast/hydraulic cutout well (x in [51.05, 55.02], |z| <= 1.15).
    # Use 4 nested concentric rings stepping cleanly inward to the well rim, down into the
    # cutout floor at y=4.14, and closing smoothly with zero booleans!
    top_outer = bm_rings[-1]
    top_outer_three = [to_three(v.co) for v in top_outer]

    # Map each outer perimeter point toward the rectangular mast well boundary.
    well_x0, well_x1 = 51.05, 55.02
    well_hw = 1.15
    cx_well = 0.5 * (well_x0 + well_x1)

    def well_proj(x, z):
        """Project (x, z) radially onto the chamfered mast-well rectangle boundary."""
        dx = x - cx_well
        dz = z
        tx = abs(dx) / (0.5 * (well_x1 - well_x0)) if abs(dx) > 1e-5 else 0.0
        tz = abs(dz) / well_hw if abs(dz) > 1e-5 else 0.0
        m = max(tx, tz, 1e-5)
        px = cx_well + dx / m
        pz = dz / m
        return px, pz

    well_pts = [well_proj(x, z) for (x, _, z) in top_outer_three]

    # 3 top-deck rings: crown shoulder -> well lip -> recessed well floor (y=4.14).
    crown_ring = []
    lip_ring = []
    floor_ring = []
    for (ox, oy, oz), (wx, wz) in zip(top_outer_three, well_pts):
        # Crown ring: slightly inward and peaking smoothly (~4.92 front, ~4.65 rear)
        cx_p = lerp(ox, wx, 0.35)
        cz_p = lerp(oz, wz, 0.35)
        t_back = clamp((cx_p - 50.6) / 4.6, 0.0, 1.0)
        cy_p = lerp(4.92, 4.64, t_back)
        crown_ring.append(sub.verts.new(to_bl(cx_p, cy_p, cz_p)))

        # Well inner lip (beveled inward edge at top of cutout)
        lx_p = lerp(ox, wx, 0.92)
        lz_p = lerp(oz, wz, 0.92)
        ly_p = lerp(4.84, 4.56, clamp((lx_p - 50.6) / 4.6, 0.0, 1.0))
        lip_ring.append(sub.verts.new(to_bl(lx_p, ly_p, lz_p)))

        # Well cavity floor at y=4.14 (mast, hydraulics, and rear struts emerge here)
        floor_ring.append(sub.verts.new(to_bl(wx, 4.14, wz)))

    _bridge_ring_pair(sub, top_outer, crown_ring, closed=True)
    _bridge_ring_pair(sub, crown_ring, lip_ring, closed=True)
    _bridge_ring_pair(sub, lip_ring, floor_ring, closed=True)
    _cap_ring_fan(sub, floor_ring, to_bl(cx_well, 4.14, 0.0), flip=False)

    _merge_sub_bm(pad_bm, sub, check_closed=True)

    # --- Inlaid secondary-color trim stripe sitting inside the y=2.12..2.72 channel ---
    # Wraps across the raked front face and continues around the rounded corners along both
    # sides back to x=55.40 (tapered bevel ends). Evaluates _base_front_x(y) per vertex height
    # so the trim matches the front rake angle exactly and stays uniformly 0.022 ft recessed!
    def build_trim_path(recess_amt, y_val):
        """Open U-shaped path in XZ along the -z side, raked front face, and +z side."""
        xf = _base_front_x(y_val) + recess_amt
        hw = half_w_base - recess_amt
        r = 0.22
        x_end = 55.40
        pts = []
        # -z side from rear x_end forward to front corner
        pts.extend([
            (x_end, -hw),
            (53.78, -hw),
            (51.72, -hw),
            (xf + r, -hw),
        ])
        # Front -z corner (4 steps)
        for k in range(1, 4):
            ang = lerp(-math.pi * 0.5, -math.pi, k / 4.0)
            pts.append((xf + r + math.cos(ang) * r, -hw + r + math.sin(ang) * r))
        # Front face
        pts.extend([
            (xf, -hw + r),
            (xf, -2.22),
            (xf, 0.0),
            (xf, 2.22),
            (xf, hw - r),
        ])
        # Front +z corner (4 steps)
        for k in range(1, 4):
            ang = lerp(math.pi, math.pi * 0.5, k / 4.0)
            pts.append((xf + r + math.cos(ang) * r, hw - r + math.sin(ang) * r))
        # +z side from front corner back to x_end
        pts.extend([
            (xf + r, hw),
            (51.72, hw),
            (53.78, hw),
            (x_end, hw),
        ])
        return pts

    # Sweep a beveled rectangular strip profile along the open U-path (closed caps at rear ends).
    y_lo_base = 2.145
    y_hi_base = 2.695
    bev = 0.032
    path_in_lo = build_trim_path(0.056, y_lo_base)
    path_out_lo = build_trim_path(0.022, y_lo_base + bev)
    path_out_hi = build_trim_path(0.022, y_hi_base - bev)
    path_in_hi = build_trim_path(0.056, y_hi_base)

    trim_rings = []
    n_path = len(path_in_lo)
    for i in range(n_path):
        ix0, iz0 = path_in_lo[i]
        ox0, oz0 = path_out_lo[i]
        ox1, oz1 = path_out_hi[i]
        ix1, iz1 = path_in_hi[i]
        # Subtle vertical taper at both rear ends.
        t_tip = 1.0 if (i == 0 or i == n_path - 1) else 0.0
        y_lo = y_lo_base + 0.04 * t_tip
        y_hi = y_hi_base - 0.04 * t_tip
        mx0, mz0 = lerp(ix0, ox0, 0.55), lerp(iz0, oz0, 0.55)
        mx1, mz1 = lerp(ix1, ox1, 0.55), lerp(iz1, oz1, 0.55)
        ring = [
            (ix0, y_lo, iz0),
            (mx0, y_lo, mz0),
            (ox0, y_lo + bev, oz0),
            (ox1, y_hi - bev, oz1),
            (mx1, y_hi, mz1),
            (ix1, y_hi, iz1),
        ]
        trim_rings.append(ring)

    add_lofted_solid(trim_bm, trim_rings, cap_start=True, cap_end=True)


def build_boom_pad_sleeve(pad_bm):
    """Protective foam wrap following the real upper boom inclination with rounded section & seams."""
    p_knee = v3(49.75, 12.60, 0.0)
    p_front = v3(43.82, 11.42, 0.0)
    axis = (p_front - p_knee).normalized()
    length = (p_front - p_knee).length
    side = v3(0.0, 0.0, 1.0)
    up = side.cross(axis).normalized()

    # Covers t in [0.14, 0.86] of the upper boom, leaving steel knee & front knuckles visible.
    s0 = length * 0.14
    s1 = length * 0.86
    span = s1 - s0

    # Longitudinal stations with 3 circumferential seam grooves (~0.035 ft deep) & rounded ends.
    # Tuple: (frac_along_sleeve, scale_y, scale_z)
    sleeve_stations = [
        (0.000, 0.78, 0.78),
        (0.028, 0.96, 0.96),
        (0.060, 1.00, 1.00),
        # Seam 1
        (0.235, 1.00, 1.00),
        (0.250, 0.93, 0.93),
        (0.265, 1.00, 1.00),
        # Seam 2 (center)
        (0.485, 1.00, 1.00),
        (0.500, 0.93, 0.93),
        (0.515, 1.00, 1.00),
        # Seam 3
        (0.735, 1.00, 1.00),
        (0.750, 0.93, 0.93),
        (0.765, 1.00, 1.00),
        # Front tapered cap
        (0.940, 1.00, 1.00),
        (0.972, 0.96, 0.96),
        (1.000, 0.78, 0.78),
    ]

    # Rounded stadium cross-section (16 points) enveloping the 0.70 x 0.64 steel boom.
    hy_base = 0.51
    hz_base = 0.48
    cr_base = 0.20

    rings = []
    for frac, sy, sz in sleeve_stations:
        origin = p_knee + axis * (s0 + frac * span)
        prof = rounded_rect_2d(hy_base * sy, hz_base * sz, cr_base * min(sy, sz), segs=3)
        ring = []
        for u, v in prof:
            pt = origin + up * u + side * v
            ring.append((pt.x, pt.y, pt.z))
        rings.append(ring)

    add_lofted_solid(pad_bm, rings, cap_start=True, cap_end=True)


def build_backboard_u_pad(pad_bm):
    """Molded rounded U-pad wrapping the bottom edge of the glass and rising ~14 in up the sides."""
    # Backboard glass: y in [9.0, 12.5], z in [-3.0, +3.0], x in [42.945, 43.055].
    # Red LED perimeter strip: y in [8.915, 9.00], |z| in [3.00, 3.085].
    # U-pad stays strictly x >= 42.908 (never invading x < 42.9), clears the LED strip,
    # and rises to y = 10.17 (~14 in above y = 9.0) with molded rounded outer corners!
    x_center = 43.074
    hx = 0.166  # x in [42.908, 43.240]
    r_in = 0.120   # inward from path centerline toward glass
    r_out = 0.146  # outward from path centerline
    r_arc = 0.125  # corner arc radius (> r_in so inner corner never self-intersects)

    y_corner = 8.910
    z_corner = 3.085
    y_top = 10.17

    # Rounded rectangular section in (dx, dr): dr positive = outward away from glass.
    # Center dr shifted slightly so inner face sits at -r_in and outer face at +r_out.
    dr_mid = 0.5 * (r_out - r_in)
    hr = 0.5 * (r_out + r_in)
    base_prof = rounded_rect_2d(hx, hr, 0.055, segs=2)

    # Path stations: (y, z, ny, nz, scale_x, scale_r) where (ny, nz) points OUTWARD.
    path = []
    # +z side top rounded cap
    path.append((y_top + 0.045, z_corner + r_arc, 0.0, 1.0, 0.72, 0.72))
    path.append((y_top + 0.020, z_corner + r_arc, 0.0, 1.0, 0.94, 0.94))
    path.append((y_top, z_corner + r_arc, 0.0, 1.0, 1.00, 1.00))
    path.append((9.55, z_corner + r_arc, 0.0, 1.0, 1.00, 1.00))

    # Bottom +z molded corner arc (5 steps from +z outward to -y downward)
    for k in range(6):
        ang = lerp(0.0, math.pi * 0.5, k / 5.0)
        ny = -math.sin(ang)
        nz = math.cos(ang)
        py = y_corner + ny * r_arc
        pz = z_corner + nz * r_arc
        path.append((py, pz, ny, nz, 1.00, 1.00))

    # Bottom horizontal cushion (extra stations for crisp silhouette)
    for zb in (2.0, 0.0, -2.0):
        path.append((y_corner - r_arc, zb, -1.0, 0.0, 1.00, 1.00))

    # Bottom -z molded corner arc (5 steps from -y downward to -z outward)
    for k in range(6):
        ang = lerp(math.pi * 0.5, math.pi, k / 5.0)
        ny = -math.sin(ang)
        nz = math.cos(ang)
        py = y_corner + ny * r_arc
        pz = -z_corner + nz * r_arc
        path.append((py, pz, ny, nz, 1.00, 1.00))

    # -z side rising up to top rounded cap
    path.append((9.55, -(z_corner + r_arc), 0.0, -1.0, 1.00, 1.00))
    path.append((y_top, -(z_corner + r_arc), 0.0, -1.0, 1.00, 1.00))
    path.append((y_top + 0.020, -(z_corner + r_arc), 0.0, -1.0, 0.94, 0.94))
    path.append((y_top + 0.045, -(z_corner + r_arc), 0.0, -1.0, 0.72, 0.72))

    rings = []
    for py, pz, ny, nz, sx, sr in path:
        ring = []
        for dx, dr0 in base_prof:
            dr = dr_mid + dr0 * sr
            x = x_center + dx * sx
            y = py + ny * dr
            z = pz + nz * dr
            ring.append((x, y, z))
        rings.append(ring)

    add_lofted_solid(pad_bm, rings, cap_start=True, cap_end=True)


# ---------------------------------------------------------------------------
# 2. STEEL: Chassis, casters, counterweight, mast, double-parallelogram boom,
#    cheek plates, H-spider, shot-clock housing & cable.
# ---------------------------------------------------------------------------
def build_steel_structure(steel_bm):
    """Build all graphite-steel structural components into steel_bm."""
    # --- A. Floor chassis, leveling feet, swivel casters & rear counterweight ---
    # Heavy perimeter steel chassis tucked beneath the padded base skirt (y=0.22..0.52).
    add_chamfered_box(steel_bm, 52.95, 0.37, 0.0, 6.10, 0.30, 5.28, bevel=0.035)
    # Recessed lower steel wheel-skirt rail.
    add_chamfered_box(steel_bm, 52.95, 0.19, 0.0, 5.65, 0.12, 4.78, bevel=0.02)

    # 4 corner leveling anchor feet resting cleanly on y = 0.0.
    for fx in (50.35, 55.55):
        for fz in (-2.30, 2.30):
            # Floor foot pad
            add_chamfered_box(steel_bm, fx, 0.055, fz, 0.62, 0.11, 0.62, bevel=0.02)
            # Threaded leveling leg post
            add_cylinder_between(steel_bm, (fx, 0.10, fz), (fx, 0.28, fz), 0.11, 0.13, segs=8)

    # 4 industrial swivel caster assemblies (wheel drum + steel yoke fork).
    for cx in (51.30, 54.60):
        for cz in (-2.05, 2.05):
            # Wide industrial caster wheel (resting at y=0.0..0.30)
            add_cylinder_between(
                steel_bm, (cx, 0.15, cz - 0.11), (cx, 0.15, cz + 0.11),
                0.15, 0.15, segs=12, end_bevel=0.025,
            )
            # Caster fork cheeks & top swivel plate
            add_chamfered_box(steel_bm, cx, 0.24, cz - 0.145, 0.22, 0.20, 0.05, bevel=0.008)
            add_chamfered_box(steel_bm, cx, 0.24, cz + 0.145, 0.22, 0.20, 0.05, bevel=0.008)
            add_chamfered_box(steel_bm, cx, 0.34, cz, 0.34, 0.06, 0.36, bevel=0.01)

    # Rear ballast counterweight block (x in [55.72, 56.30] <= 56.40) with stacked plate steps.
    add_chamfered_box(steel_bm, 56.00, 1.38, 0.0, 0.56, 2.10, 4.42, bevel=0.045)
    add_chamfered_box(steel_bm, 56.14, 0.72, 0.0, 0.32, 0.72, 4.68, bevel=0.035)
    # Rear steel tie-down bars & counterweight retention straps.
    for tz in (-1.65, 1.65):
        add_chamfered_box(steel_bm, 56.26, 1.48, tz, 0.10, 1.92, 0.18, bevel=0.015)

    # Dark steel floor liner & mounting deck inside the base top mast cutout (y=4.14..4.22).
    add_chamfered_box(steel_bm, 53.02, 4.18, 0.0, 3.82, 0.10, 2.16, bevel=0.02)

    # --- B. Rectangular chamfered mast & double-parallelogram boom linkage ---
    p_mast_bot = (53.15, 3.92, 0.0)
    p_knee = (49.75, 12.60, 0.0)
    p_boom_front = (43.82, 11.42, 0.0)
    p_lo_rear = (50.28, 10.68, 0.0)
    p_lo_front = (43.86, 9.52, 0.0)

    # Main heavy angled rectangular mast column (0.86 x 0.76 chamfered RHS).
    add_chamfered_beam(steel_bm, p_mast_bot, p_knee, 0.86, 0.76, bevel=0.065)

    # Twin angled rear tension struts (rectangular RHS) + horizontal yoke tie bar.
    for sz in (-1.0, 1.0):
        add_chamfered_beam(
            steel_bm,
            (54.52, 4.10, sz * 0.84),
            (50.56, 10.72, sz * 0.46),
            0.24, 0.22, bevel=0.03,
        )
    add_chamfered_beam(steel_bm, (50.56, 10.72, -0.58), (50.56, 10.72, 0.58), 0.30, 0.26, bevel=0.03)

    # Upper main cantilever boom arm (heavy rectangular RHS, 0.70 x 0.64 chamfered).
    add_chamfered_beam(steel_bm, p_knee, p_boom_front, 0.70, 0.64, bevel=0.055)

    # Lower parallel boom link (completing the true NBA double-parallelogram linkage).
    add_chamfered_beam(steel_bm, p_lo_rear, p_lo_front, 0.30, 0.36, bevel=0.035)

    # Diagonal internal web brace connecting lower mast yoke up to upper boom rear.
    add_chamfered_beam(steel_bm, (50.15, 10.75, 0.0), (48.95, 12.35, 0.0), 0.24, 0.24, bevel=0.025)

    # --- C. Articulation cheek plates, clevis brackets & base collars ---
    # Main upper knee cheek plates (paired sculpted steel gussets flanking the pivot).
    knee_poly = [
        (48.85, 12.95),
        (50.32, 13.22),
        (50.62, 12.18),
        (50.05, 11.72),
        (48.85, 11.98),
    ]
    for kz in (-0.425, 0.425):
        add_extruded_poly_z(steel_bm, knee_poly, kz, 0.11, bevel=0.018)

    # Lower mast pivot clevis cheek plates (anchoring lower parallelogram link).
    lo_mast_poly = [
        (49.68, 11.10),
        (50.76, 11.15),
        (50.85, 10.22),
        (49.72, 10.28),
    ]
    for lz in (-0.36, 0.36):
        add_extruded_poly_z(steel_bm, lo_mast_poly, lz, 0.10, bevel=0.015)

    # Upper hydraulic cylinder clevis brackets welded to mast flanks.
    for hz in (-0.54, 0.54):
        add_chamfered_box(steel_bm, 50.02, 11.48, hz, 0.52, 0.42, 0.26, bevel=0.025)

    # Lower hydraulic cylinder clevis anchor blocks on the well deck.
    for hz in (-0.76, 0.76):
        add_chamfered_box(steel_bm, 51.55, 4.30, hz, 0.48, 0.26, 0.34, bevel=0.025)

    # Front upper & lower boom-to-spider knuckle clevis plates.
    up_knuckle_poly = [
        (43.52, 11.90),
        (44.30, 11.86),
        (44.28, 10.96),
        (43.52, 10.92),
    ]
    for uz in (-0.39, 0.39):
        add_extruded_poly_z(steel_bm, up_knuckle_poly, uz, 0.10, bevel=0.015)

    lo_knuckle_poly = [
        (43.52, 9.86),
        (44.22, 9.84),
        (44.22, 9.20),
        (43.52, 9.22),
    ]
    for lz in (-0.25, 0.25):
        add_extruded_poly_z(steel_bm, lo_knuckle_poly, lz, 0.09, bevel=0.014)

    # --- D. Backboard rear H-frame steel spider with corner plates & gussets ---
    bx = BOARD_FACE
    # Twin vertical H-rails behind the aluminum frame (x in [43.18, 43.42]).
    for hz in (-2.34, 2.34):
        add_chamfered_box(steel_bm, bx + 0.30, 10.75, hz, 0.24, 3.16, 0.24, bevel=0.028)

    # Upper & lower horizontal H-crossbars spanning between the vertical rails.
    add_chamfered_box(steel_bm, bx + 0.38, 12.12, 0.0, 0.26, 0.26, 4.94, bevel=0.028)
    add_chamfered_box(steel_bm, bx + 0.38, 9.38, 0.0, 0.26, 0.26, 4.94, bevel=0.028)

    # 4 corner mounting flange plates pressing cleanly onto the rear of the frame.
    for cy in (12.12, 9.38):
        for cz in (-2.34, 2.34):
            add_chamfered_box(steel_bm, bx + 0.215, cy, cz, 0.08, 0.50, 0.50, bevel=0.016)

    # Central vertical load-transfer spine box receiving both parallelogram boom knuckles.
    add_chamfered_box(steel_bm, bx + 0.44, 10.60, 0.0, 0.48, 2.52, 0.92, bevel=0.04)
    # Direct-mount steel transfer block directly behind the rim bolts (x in [43.07, 43.34]).
    add_chamfered_box(steel_bm, bx + 0.205, 9.76, 0.0, 0.27, 0.86, 0.96, bevel=0.025)
    # Diagonal lateral spider gusset braces from center spine out to vertical H-rails.
    for sz in (-1.0, 1.0):
        add_chamfered_beam(
            steel_bm,
            (bx + 0.46, 10.62, sz * 0.42),
            (bx + 0.36, 11.98, sz * 2.20),
            0.14, 0.16, bevel=0.02,
        )
        add_chamfered_beam(
            steel_bm,
            (bx + 0.46, 10.22, sz * 0.42),
            (bx + 0.36, 9.48, sz * 2.20),
            0.14, 0.16, bevel=0.02,
        )

    # --- E. Shot clock housing with recessed bezels, side louver fins & twin arms ---
    # Screens in Hoop3D.tsx sit at x = 43 ± 0.49, size 2.55 (z) x 0.92 (y), centered y = 13.65.
    # Top LED bar sits at (43, 14.38, 0), size 0.26 x 0.10 x 2.60 (y in [14.33, 14.43]).
    # Core housing strictly within x in [42.55, 43.45] -> 0.04 ft behind each screen plane!
    add_chamfered_box(steel_bm, SHOT_CLOCK_X, SHOT_CLOCK_Y, 0.0, 0.90, 1.24, 2.92, bevel=0.03)

    # Recessed front (-x) and rear (+x) mitered bezel frames around the 2.55 x 0.92 aperture.
    # Inner window: z in [-1.29, +1.29], y in [13.175, 14.125] (0.015 ft margin around screen).
    # Outer bezel:  z in [-1.47, +1.47], y in [13.005, 14.295].
    win_hz = 1.29
    win_hy = 0.475
    frame_w = 0.18
    for side_x in (-1.0, 1.0):
        # Projecting from core face (43 ± 0.45) outward to 43 ± 0.56 (0.07 ft proud of screen).
        x_in = SHOT_CLOCK_X + side_x * 0.45
        x_out = SHOT_CLOCK_X + side_x * 0.56
        x_mid = SHOT_CLOCK_X + side_x * 0.535

        # Build the closed mitered bezel frame loop around the 4 corners.
        # Cross-section in (x, dr) where dr=0 is aperture edge, dr=frame_w is outer edge.
        sec = [
            (x_in, 0.0),
            (x_mid, 0.0),
            (x_out, 0.025),
            (x_out, frame_w - 0.025),
            (x_mid, frame_w),
            (x_in, frame_w),
        ]
        # 4 mitered corners in YZ (counter-clockwise looking from +x).
        corners_yz = [
            (SHOT_CLOCK_Y + win_hy, win_hz, 1.0, 1.0),
            (SHOT_CLOCK_Y + win_hy, -win_hz, 1.0, -1.0),
            (SHOT_CLOCK_Y - win_hy, -win_hz, -1.0, -1.0),
            (SHOT_CLOCK_Y - win_hy, win_hz, -1.0, 1.0),
        ]
        rings = []
        for cy, cz, sy, sz in corners_yz:
            ring = []
            for px, dr in sec:
                ring.append((px, cy + sy * dr, cz + sz * dr))
            rings.append(ring)
        add_lofted_solid(steel_bm, rings, cap_start=False, cap_end=False, closed_loop=True)

    # Top glare-hood visor brow & LED bar pedestal cradle (stopping at y=14.325 < 14.33).
    add_chamfered_box(steel_bm, SHOT_CLOCK_X, 14.285, 0.0, 1.20, 0.08, 2.98, bevel=0.02)
    add_chamfered_box(steel_bm, SHOT_CLOCK_X, 13.015, 0.0, 1.14, 0.08, 2.98, bevel=0.02)

    # Side cooling louver fins on both end caps (4 crisp horizontal fins per side).
    for sz in (-1.0, 1.0):
        for fy in (13.30, 13.53, 13.77, 14.00):
            add_chamfered_box(
                steel_bm, SHOT_CLOCK_X, fy, sz * 1.485, 0.72, 0.055, 0.06,
                bevel=0.012, end_bevel=False,
            )

    # Twin square-tube gooseneck mounting arms rising cleanly behind the glass (x >= 43.0).
    for sz in (-0.92, 0.92):
        add_chamfered_beam(
            steel_bm, (bx + 0.38, 12.18, sz), (bx + 0.36, 12.76, sz),
            0.16, 0.16, bevel=0.022,
        )
        add_chamfered_beam(
            steel_bm, (bx + 0.36, 12.74, sz), (SHOT_CLOCK_X + 0.06, 13.03, sz),
            0.16, 0.16, bevel=0.022,
        )
        # Small top & bottom bracket flanges
        add_chamfered_box(steel_bm, SHOT_CLOCK_X + 0.04, 13.01, sz, 0.34, 0.06, 0.28, bevel=0.01)
        add_chamfered_box(steel_bm, bx + 0.38, 12.26, sz, 0.28, 0.14, 0.28, bevel=0.015)

    # --- F. Discrete power/shot-clock conduit cable routed along the boom arm ---
    cable_pts = [
        (52.45, 4.12, 0.42),
        (51.80, 6.20, 0.42),
        (51.05, 8.45, 0.38),
        (50.32, 10.35, 0.26),
        (48.80, 10.12, 0.24),
        (46.80, 9.76, 0.24),
        (44.80, 9.40, 0.24),
        (43.92, 9.42, 0.34),
        (43.56, 10.65, 0.56),
        (43.46, 12.05, 0.82),
        (43.24, 12.88, 0.88),
        (43.08, 13.06, 0.84),
    ]
    add_swept_cable(steel_bm, cable_pts, radius=0.038, segs=6)
    # 3 discrete cable guide clamps along the lower boom link.
    for cx, cy in ((48.80, 10.22), (46.80, 9.86), (44.80, 9.50)):
        add_chamfered_box(steel_bm, cx, cy, 0.22, 0.10, 0.14, 0.12, bevel=0.015, end_bevel=False)


# ---------------------------------------------------------------------------
# 3. CHROME: Twin hydraulic cylinders & rods, hinge pins, hex bolt heads.
# ---------------------------------------------------------------------------
def build_chrome_hardware(chrome_bm):
    """Build polished chrome hydraulic lift cylinders, pins, and bolt heads."""
    # Twin hydraulic lift cylinders flanking the main mast (z = ±0.76 -> ±0.54).
    for sz in (-1.0, 1.0):
        p_bot = v3(51.55, 4.30, sz * 0.76)
        p_top = v3(50.02, 11.48, sz * 0.54)
        axis = (p_top - p_bot).normalized()
        total_len = (p_top - p_bot).length
        p_gland = p_bot + axis * (total_len * 0.56)

        # Lower clevis eye & base collar
        add_cylinder_between(
            chrome_bm, p_bot - v3(0.0, 0.0, 0.19), p_bot + v3(0.0, 0.0, 0.19),
            0.095, 0.095, segs=10, end_bevel=0.018,
        )
        # Hydraulic outer barrel sleeve
        add_cylinder_between(chrome_bm, p_bot + axis * 0.10, p_gland, 0.145, 0.145, segs=12, end_bevel=0.02)
        # Machined gland seal collar at sleeve top
        add_cylinder_between(
            chrome_bm, p_gland - axis * 0.22, p_gland + axis * 0.06,
            0.172, 0.165, segs=12, end_bevel=0.022,
        )
        # Polished slender inner chrome piston rod
        add_cylinder_between(chrome_bm, p_gland, p_top - axis * 0.08, 0.082, 0.082, segs=12, end_bevel=0.01)
        # Upper clevis pin
        add_cylinder_between(
            chrome_bm, p_top - v3(0.0, 0.0, 0.17), p_top + v3(0.0, 0.0, 0.17),
            0.088, 0.088, segs=10, end_bevel=0.016,
        )

    # Major articulation hinge pins with machined retaining end-caps.
    hinge_pins = [
        # (x, y, half_length, radius)
        (49.75, 12.60, 0.56, 0.155),  # Main upper boom knee pin
        (50.28, 10.68, 0.49, 0.115),  # Lower mast parallelogram pivot pin
        (43.82, 11.42, 0.50, 0.125),  # Front upper spider knuckle pin
        (43.86, 9.52, 0.36, 0.095),   # Front lower spider knuckle pin
    ]
    for px, py, hl, rad in hinge_pins:
        add_cylinder_between(
            chrome_bm, (px, py, -hl), (px, py, hl), rad, rad, segs=12, end_bevel=0.022,
        )
        # Retaining collar washers
        for sz in (-1.0, 1.0):
            add_cylinder_between(
                chrome_bm,
                (px, py, sz * (hl - 0.07)),
                (px, py, sz * (hl - 0.02)),
                rad * 1.24, rad * 1.24, segs=10, end_bevel=0.0,
            )

    # Hexagonal bolt heads on H-frame corner plates (8 bolts), direct-mount spine (4),
    # and rear counterweight straps (4).
    bx = BOARD_FACE
    for cy in (12.12, 9.38):
        for cz in (-2.34, 2.34):
            for dy in (-0.15, 0.15):
                add_hex_bolt(chrome_bm, (bx + 0.25, cy + dy, cz + (0.14 if cz > 0 else -0.14)), (1.0, 0.0, 0.0), 0.042, 0.036)

    for dy in (-0.28, 0.28):
        for dz in (-0.32, 0.32):
            add_hex_bolt(chrome_bm, (bx + 0.68, 10.60 + dy, dz), (1.0, 0.0, 0.0), 0.048, 0.042)

    for cy in (0.85, 2.05):
        for cz in (-1.65, 1.65):
            add_hex_bolt(chrome_bm, (56.30, cy, cz), (1.0, 0.0, 0.0), 0.052, 0.042)


# ---------------------------------------------------------------------------
# 4. ALUM: Brushed aluminum mitered U-channel backboard frame.
# ---------------------------------------------------------------------------
def build_aluminum_frame(alum_bm):
    """Build a mitered chamfered U-channel frame cleanly outside the glass & LED strip."""
    # Backboard glass: y in [9.0, 12.5], z in [-3.0, +3.0], x in [42.945, 43.055].
    # Red LED strip:   y in [8.915, 9.00] & [12.50, 12.585], |z| in [3.00, 3.085], x in [42.925, 43.035].
    # U-pad wraps lower sides up to y = 10.17.
    # Outer U-channel starts at y = 10.14 on both sides (tucked 0.03 ft inside the U-pad top),
    # rises to the 45°-mitered top corners, and crosses the top cleanly outside the LED strip.
    bx = BOARD_FACE
    y_bot_side = 10.14
    y_inner_top = 12.588
    z_inner_side = 3.088

    # Chamfered U-channel cross-section in (dx, dr):
    #   dr = 0 at inner edge (just outside LED strip); dr = 0.125 at outer perimeter.
    #   Rear glazing flange steps inward to dr = -0.095 behind the glass (dx in [0.062, 0.170]).
    #   Front face at dx = -0.085 -> x = 42.915 >= 42.90!
    u_sec = [
        (-0.085, 0.000),
        (-0.085, 0.095),
        (-0.055, 0.125),
        (0.140, 0.125),
        (0.170, 0.095),
        (0.170, -0.095),
        (0.062, -0.095),
        (0.062, 0.000),
    ]

    # Exact 45°-mitered path along +z arm -> top-left miter -> top-right miter -> -z arm.
    # Each station maps (dx, dr) -> (bx + dx, y0 + ky * dr, z0 + kz * dr).
    stations = [
        (y_bot_side, z_inner_side, 0.0, 1.0),    # +z lower end (inside top of U-pad)
        (y_inner_top, z_inner_side, 1.0, 1.0),   # +z top 45° miter corner
        (y_inner_top, -z_inner_side, 1.0, -1.0), # -z top 45° miter corner
        (y_bot_side, -z_inner_side, 0.0, -1.0),  # -z lower end (inside top of U-pad)
    ]

    rings = []
    for y0, z0, ky, kz in stations:
        ring = [(bx + dx, y0 + ky * dr, z0 + kz * dr) for (dx, dr) in u_sec]
        rings.append(ring)
    add_lofted_solid(alum_bm, rings, cap_start=True, cap_end=True)

    # Continuous rear glazing rail behind the lower glass edges (y < 10.14, x in [43.065, 43.165]),
    # cleanly inside the glass/pad boundary with zero overlap with the U-pad or LED strip.
    rear_sec = [
        (0.065, 0.000),
        (0.165, 0.000),
        (0.165, -0.095),
        (0.065, -0.095),
    ]
    y_inner_bot = 8.920
    rear_stations = [
        (y_bot_side + 0.01, z_inner_side - 0.015, 0.0, 1.0),
        (y_inner_bot, z_inner_side - 0.015, -1.0, 1.0),
        (y_inner_bot, -(z_inner_side - 0.015), -1.0, -1.0),
        (y_bot_side + 0.01, -(z_inner_side - 0.015), 0.0, -1.0),
    ]
    rear_rings = []
    for y0, z0, ky, kz in rear_stations:
        ring = [(bx + dx, y0 + ky * dr, z0 + kz * dr) for (dx, dr) in rear_sec]
        rear_rings.append(ring)
    add_lofted_solid(alum_bm, rear_rings, cap_start=True, cap_end=True)


# ---------------------------------------------------------------------------
# 5. RIM (LOCAL SPACE: origin at rim center (41.75, 10, 0), +x toward glass).
# ---------------------------------------------------------------------------
def build_rim_local(rim_bm):
    """Build the breakaway rim ring, C-plate with 4 bolts, spring box, arms & 12 hooks."""
    # --- A. Rim ring tube (R = 0.75 ft, tube r = 0.052 ft, 14 x 36 <= 16 x 40) ---
    major_segs = 36
    minor_segs = 14
    ring_rings = []
    for i in range(major_segs):
        a = 2.0 * math.pi * i / major_segs
        ca, sa = math.cos(a), math.sin(a)
        sec = []
        for k in range(minor_segs):
            b = 2.0 * math.pi * k / minor_segs
            cb, sb = math.cos(b), math.sin(b)
            r_tot = RIM_RADIUS + cb * RIM_TUBE_R
            sec.append((ca * r_tot, sb * RIM_TUBE_R, sa * r_tot))
        ring_rings.append(sec)
    add_lofted_solid(rim_bm, ring_rings, cap_start=False, cap_end=False, closed_loop=True)

    # --- B. C-shaped backboard mounting plate + 4 hex bolt heads ---
    # Backboard glass front face is at x_world = 42.945 -> x_local = 1.195.
    x_plate_back = 1.195
    x_plate_front = 1.115
    x_plate_mid = 0.5 * (x_plate_back + x_plate_front)
    plate_thick = x_plate_back - x_plate_front

    # Main vertical back flange of the C-plate (0.82 tall x 0.92 wide).
    add_chamfered_box(rim_bm, x_plate_mid, -0.25, 0.0, plate_thick, 0.82, 0.92, bevel=0.016)
    # Upper and lower horizontal C-flange return lips projecting forward (inset 0.005 in y/z to avoid coplanarity).
    add_chamfered_box(rim_bm, 1.060, 0.112, 0.0, 0.125, 0.086, 0.908, bevel=0.014)
    add_chamfered_box(rim_bm, 1.060, -0.612, 0.0, 0.125, 0.086, 0.908, bevel=0.014)
    # 4 beveled hex bolts in standard NBA mounting pattern.
    for by in (-0.01, -0.49):
        for bz in (-0.33, 0.33):
            add_hex_bolt(rim_bm, (x_plate_front, by, bz), (-1.0, 0.0, 0.0), radius=0.044, height=0.042)

    # --- C. Chamfered breakaway spring housing box ---
    # Tapered underside silhouette (deeper at back near plate, sleeker under the ring).
    # Stops at x = 0.785 so the i=0 wire net hook at x = 0.745, y = -0.055 hangs completely free!
    spring_poly_xy = [
        (0.785, -0.008),
        (1.125, -0.008),
        (1.125, -0.420),
        (0.955, -0.420),
        (0.785, -0.205),
    ]
    add_extruded_poly_z(rim_bm, spring_poly_xy, 0.0, 0.52, bevel=0.028)
    # Transverse breakaway pivot pin housing protruding slightly on both sides of spring box.
    add_cylinder_between(
        rim_bm, (0.97, -0.26, -0.305), (0.97, -0.26, 0.305),
        0.055, 0.055, segs=10, end_bevel=0.014,
    )

    # --- D. Two wrap-around gusset arms embracing the ring ---
    # Each arm leaves the front-side of the spring box and curves snugly along the rim arc
    # from ±16° around to ±42° hugging the outer/underside of the tube!
    for sz in (-1.0, 1.0):
        arm_rings = []
        # Station 0 anchored inside front cheek of spring box, oriented smoothly toward ±14°.
        a0 = sz * math.radians(14.0)
        arm_stations = [
            (0.84, -0.062, sz * 0.21, 0.056, 0.050, math.cos(a0), math.sin(a0)),
        ]
        for k in range(5):
            ang = sz * math.radians(lerp(18.0, 42.0, k / 4.0))
            ca, sa = math.cos(ang), math.sin(ang)
            r_arm = RIM_RADIUS + 0.028
            taper = lerp(1.0, 0.62, k / 4.0)
            arm_stations.append((
                ca * r_arm,
                -0.048 * taper - 0.010,
                sa * r_arm,
                0.046 * taper,
                0.040 * taper,
                ca,
                sa,
            ))

        for ax, ay, az, hr, hy, rdx, rdz in arm_stations:
            rad_v = v3(rdx, 0.0, rdz).normalized()
            prof = chamfered_rect_2d(hy, hr, min(hy, hr) * 0.35)
            ring = []
            for u, v in prof:
                pt = v3(ax, ay, az) + v3(0.0, u, 0.0) + rad_v * v
                ring.append((pt.x, pt.y, pt.z))
            arm_rings.append(ring)
        add_lofted_solid(rim_bm, arm_rings, cap_start=True, cap_end=True)

    # --- E. 12 welded wire net hooks matching Hoop3D's woven net knots ---
    # Net knots sit at angles i*30°, r = 0.74, y in [-0.02, -0.06].
    # Each hook is a closed welded teardrop wire loop welded to the bottom of the rim tube,
    # centered at r = 0.746, y = -0.056 (spanning y in [-0.088, -0.026]), lying in the
    # tangential plane so the radial net knot interlocks cleanly through the hook!
    wire_r = 0.0105
    wire_segs = 4
    loop_segs = 8
    loop_rz = 0.028
    loop_ry = 0.026

    for i in range(12):
        a = (i / 12.0) * 2.0 * math.pi
        rad_dir = v3(math.cos(a), 0.0, math.sin(a))
        tan_dir = v3(-math.sin(a), 0.0, math.cos(a))
        up_dir = v3(0.0, 1.0, 0.0)
        center = rad_dir * 0.746 + up_dir * (-0.056)

        hook_rings = []
        for j in range(loop_segs):
            th = (j / loop_segs) * 2.0 * math.pi
            ct, st = math.cos(th), math.sin(th)
            # Point on the closed wire loop (slightly pinched at top where welded to rim).
            pinch = 0.78 if st > 0.0 else 1.0
            p_loop = center + tan_dir * (ct * loop_rz * pinch) + up_dir * (st * loop_ry)
            # Outward normal in the loop plane (tan, up) and binormal along rad_dir.
            n_out = (tan_dir * (ct / max(0.3, loop_rz * pinch)) + up_dir * (st / loop_ry)).normalized()
            sec = []
            for k in range(wire_segs):
                phi = (k / wire_segs) * 2.0 * math.pi
                pt = p_loop + n_out * (math.cos(phi) * wire_r) + rad_dir * (math.sin(phi) * wire_r)
                sec.append((pt.x, pt.y, pt.z))
            hook_rings.append(sec)
        add_lofted_solid(rim_bm, hook_rings, cap_start=False, cap_end=False, closed_loop=True)


# ---------------------------------------------------------------------------
# Mesh finalization (sharp edges + WeightedNormal) & scene assembly.
# ---------------------------------------------------------------------------
def finalize_mesh_object(name, bm, scene, sharp_angle_deg=52.0):
    """Convert BMesh to a Blender Object with clean sharp edges and WeightedNormal modifier."""
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    threshold = math.radians(sharp_angle_deg)
    for f in bm.faces:
        f.smooth = True

    for e in bm.edges:
        if len(e.link_faces) == 2:
            ang = e.calc_face_angle(0.0)
            e.smooth = ang <= threshold
        else:
            e.smooth = False

    # Validate no zero-area faces before writing mesh data.
    degen = [f for f in bm.faces if f.calc_area() < 1e-9]
    if degen:
        bmesh.ops.delete(bm, geom=degen, context='FACES')

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    # Ensure strictly zero UVs and zero vertex color attributes.
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])

    obj = bpy.data.objects.new(name, mesh)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    scene.collection.objects.link(obj)

    # Apply face-area-weighted normals respecting sharp creases (flat faces stay crisp,
    # chamfers & rounded pads catch clean specular highlights).
    wn = obj.modifiers.new('WeightedNormal', 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    wn.weight = 50
    return obj


# ---------------------------------------------------------------------------
# Strict geometry & GLB validation checks.
# ---------------------------------------------------------------------------
def validate_scene_geometry(objs):
    """Check immutable dimensions, court clearances, and mesh hygiene in Three.js space."""
    for name, obj in objs.items():
        mesh = obj.data
        if len(mesh.vertices) == 0 or len(mesh.polygons) == 0:
            raise RuntimeError(f'Mesh "{name}" is empty.')
        if len(mesh.uv_layers) != 0:
            raise RuntimeError(f'Mesh "{name}" must not have UVs.')
        if len(mesh.color_attributes) != 0:
            raise RuntimeError(f'Mesh "{name}" must not have vertex colors.')

        pts = [to_three(v.co) for v in mesh.vertices]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        zs = [p[2] for p in pts]

        if name == 'rim':
            # Local rim coordinates: ring centered at (0, 0, 0), radius 0.75 + tube 0.052.
            if abs(min(xs) - (-(RIM_RADIUS + RIM_TUBE_R))) > 0.02:
                raise RuntimeError(f'Rim front edge mismatch: min_x={min(xs):.4f}')
            if max(xs) > TO_BOARD + 0.01:
                raise RuntimeError(f'Rim mount penetrates behind glass face: max_x={max(xs):.4f}')
            continue

        # Global clearance: nothing except rim/mount and shot-clock housing may cross x < 42.9.
        for x, y, z in pts:
            if x < 42.90 - 1e-4:
                is_shot_clock = (name == 'steel' and y >= 12.95)
                if not is_shot_clock:
                    raise RuntimeError(
                        f'Mesh "{name}" invades x < 42.9 at ({x:.3f}, {y:.3f}, {z:.3f})'
                    )

        # Base footprint checks (below backboard height y < 6.0):
        # front >= 49.5, back <= 56.4, width <= 6.0 (|z| <= 3.0).
        base_pts = [(x, y, z) for (x, y, z) in pts if y < 6.0]
        if base_pts:
            b_min_x = min(p[0] for p in base_pts)
            b_max_x = max(p[0] for p in base_pts)
            b_max_z = max(abs(p[2]) for p in base_pts)
            if b_min_x < 49.50 - 1e-4:
                raise RuntimeError(f'Base "{name}" closer than x=49.5: min_x={b_min_x:.3f}')
            if b_max_x > 56.40 + 1e-4:
                raise RuntimeError(f'Base "{name}" exceeds x=56.4: max_x={b_max_x:.3f}')
            if b_max_z > 3.00 + 1e-4:
                raise RuntimeError(f'Base "{name}" wider than 6 ft: max_|z|={b_max_z:.3f}')

        # Shot clock screen aperture check: steel must not intersect the 2.55 x 0.92 display planes.
        if name == 'steel':
            for x, y, z in pts:
                in_screen_yz = (
                    abs(y - SHOT_CLOCK_Y) < SHOT_CLOCK_SCREEN_H * 0.5 - 0.005
                    and abs(z) < SHOT_CLOCK_SCREEN_W * 0.5 - 0.005
                )
                if in_screen_yz and SHOT_CLOCK_SCREEN_DX - 0.02 < abs(x - SHOT_CLOCK_X) < 0.80:
                    raise RuntimeError(
                        f'Shot clock housing obstructs display plane at ({x:.3f}, {y:.3f}, {z:.3f})'
                    )


def validate_glb(glb_path):
    """Parse the exported GLB header/JSON and verify mesh names, budgets, and stripped attributes."""
    size_bytes = os.path.getsize(glb_path)
    if size_bytes > MAX_GLB_BYTES:
        raise RuntimeError(f'GLB exceeds {MAX_GLB_BYTES} bytes: {size_bytes} bytes.')

    with open(glb_path, 'rb') as fp:
        magic, version, _length = struct.unpack('<4sII', fp.read(12))
        if magic != b'glTF' or version != 2:
            raise RuntimeError('Exported file is not a valid GLB v2.')
        chunk_len, chunk_type = struct.unpack('<I4s', fp.read(8))
        if chunk_type != b'JSON':
            raise RuntimeError('First GLB chunk is not JSON.')
        gltf = json.loads(fp.read(chunk_len).decode('utf-8'))

    if gltf.get('images'):
        raise RuntimeError('GLB must not contain embedded images.')
    if gltf.get('animations'):
        raise RuntimeError('GLB must not contain animations.')
    if gltf.get('cameras'):
        raise RuntimeError('GLB must not contain cameras.')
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
        if 'COLOR_0' in attrs:
            raise RuntimeError(f'Mesh "{name}" exported unexpected COLOR_0.')
        if 'NORMAL' not in attrs:
            raise RuntimeError(f'Mesh "{name}" is missing NORMAL attribute.')
        if 'indices' in prim:
            count = accessors[prim['indices']]['count']
        else:
            count = accessors[attrs['POSITION']]['count']
        tris_by_name[name] = count // 3

    for req in EXPECTED_MESH_NAMES:
        if req not in tris_by_name:
            raise RuntimeError(f'Missing required mesh "{req}" in exported GLB.')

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

    pad_bm = bmesh.new()
    trim_bm = bmesh.new()
    steel_bm = bmesh.new()
    chrome_bm = bmesh.new()
    alum_bm = bmesh.new()
    rim_bm = bmesh.new()

    build_base_pad_and_trim(pad_bm, trim_bm)
    build_boom_pad_sleeve(pad_bm)
    build_backboard_u_pad(pad_bm)
    build_steel_structure(steel_bm)
    build_chrome_hardware(chrome_bm)
    build_aluminum_frame(alum_bm)
    build_rim_local(rim_bm)

    objs = {
        'pad': finalize_mesh_object('pad', pad_bm, scene, sharp_angle_deg=56.0),
        'trim': finalize_mesh_object('trim', trim_bm, scene, sharp_angle_deg=54.0),
        'steel': finalize_mesh_object('steel', steel_bm, scene, sharp_angle_deg=50.0),
        'chrome': finalize_mesh_object('chrome', chrome_bm, scene, sharp_angle_deg=50.0),
        'alum': finalize_mesh_object('alum', alum_bm, scene, sharp_angle_deg=50.0),
        'rim': finalize_mesh_object('rim', rim_bm, scene, sharp_angle_deg=50.0),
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
    print(f'HOOP: {per_mesh} total={total_tris} bytes={size_bytes}')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERROR make_hoop: {exc}', file=sys.stderr)
        sys.exit(1)
