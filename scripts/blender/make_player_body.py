"""Fase 1, passo 1 do PLANO-3D-V2: gera o corpo base genérico do jogador em GLB.

Uso (Blender 5.3, sem janela):
  blender -b --factory-startup --python scripts/blender/make_player_body.py -- assets/models/player-body.glb

Constrói uma malha única, fechada, simétrica em X e soldada (tronco, trapézio,
pescoço, cabeça esculpida com orelhas discretas, ombros arredondados, braços,
mãos com polegar separado e sulcos nos dedos, bermuda larga com barra solta,
pernas, meias e tênis de cano médio com biqueira arredondada e sola) por anéis
de seção transversal (loft), sem modificador Skin.

Sistema de coordenadas no Blender:
  +X = lado esquerdo do jogador (_L)
  -Y = frente do jogador (+Z no glTF com export_yup=True)
  +Z = para cima (+Y no glTF), pés apoiados em z = 0, altura total = 1,96 m.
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
# Dicionário do atlas UV único (também gravado em `extras` do objeto GLB).
# Cada retângulo segue [u_min, v_min, u_max, v_max].
# - Metade superior (v 0,5..1,0): camisa cilíndrica (u=0,25 peito, u=0,75 costas).
# - Metade inferior (v 0,0..0,5): ilhas próprias sem sobreposição (margem >= 0,01).
# ---------------------------------------------------------------------------
UV_ATLAS = {
    'camisa':  [0.00, 0.50, 1.00, 1.00],
    'bermuda': [0.01, 0.26, 0.32, 0.48],
    'pele':    [0.34, 0.26, 0.66, 0.48],
    'cabeca':  [0.68, 0.26, 0.99, 0.48],
    'meia':    [0.01, 0.01, 0.32, 0.23],
    'tenis':   [0.34, 0.01, 0.66, 0.23],
    'sola':    [0.68, 0.01, 0.99, 0.23],
}

# Centros UV do rosto na ilha `cabeca` e escala UV/metro na frente do rosto
# (atualizados exatamente a partir dos vértices reais da cabeça e gravados em `extras`).
FACE_UV = {
    'eye_L':    [0.8532, 0.3641],
    'eye_R':    [0.8168, 0.3641],
    'brow_L':   [0.8508, 0.3844],
    'brow_R':   [0.8192, 0.3844],
    'mouth':    [0.8350, 0.3047],
    'uv_per_m': [0.5113, 0.8480],
}

# Distribuição angular não-uniforme das 24 colunas na cabeça (concentra malha na frente!).
# col 6 = frente centro (0°); col 18 = nuca centro (±180°); simétrica em X.
# Frente: 0°, ±7°, ±15° (asas do nariz / canto olho / canto boca), ±25° (centro olho),
#         ±37° (canto externo / maçã), ±52° (têmpora), ±72° (lateral), ±94° e ±112° (orelha).
_HEAD_HALF_DEG = [0.0, 7.0, 15.0, 25.0, 37.0, 52.0, 72.0, 94.0, 112.0, 130.0, 147.0, 164.0, 180.0]
HEAD_COL_DEG = [0.0] * 24
for _k, _deg in enumerate(_HEAD_HALF_DEG):
    HEAD_COL_DEG[(6 + _k) % 24] = _deg
    if 0 < _k < 12:
        HEAD_COL_DEG[(6 - _k) % 24] = -_deg

# Limites obrigatórios validados ao final do script.
MIN_TRIS = 6000
MAX_TRIS = 8000
MAX_BONES = 30
MAX_GLB_BYTES = 600 * 1024
ALTURA_ALVO = 1.96

# Caminho padrão de saída (ou argumento após "--").
OUT_PATH = (
    sys.argv[sys.argv.index('--') + 1]
    if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1
    else os.path.join('assets', 'models', 'player-body.glb')
)

N_TORSO = 24
N_LIMB = 16


# ---------------------------------------------------------------------------
# Funções matemáticas auxiliares.
# ---------------------------------------------------------------------------
def clamp(v, lo, hi):
    return lo if v < lo else (hi if v > hi else v)


def smoothstep(edge0, edge1, x):
    if abs(edge1 - edge0) < 1e-8:
        return 1.0 if x >= edge1 else 0.0
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def bump(v, center, width):
    d = (v - center) / width
    return math.exp(-d * d)


def bump2(x, z, x0, z0, wx, wz):
    """Gaussiana 2D localizada em (x, z) em metros, com queda suave nas duas direções."""
    dx = (x - x0) / wx
    dz = (z - z0) / wz
    return math.exp(-(dx * dx + dz * dz))


def lerp(a, b, t):
    return a + (b - a) * t


def vlerp(a, b, t):
    return a.lerp(b, t)


# ---------------------------------------------------------------------------
# Juntas anatômicas do atleta (1,96 m, pose A com braços a 40° abaixo da
# horizontal e pernas levemente afastadas).
# ---------------------------------------------------------------------------
def build_joints():
    j = {
        'hips': Vector((0.0, 0.006, 0.975)),
        'spine': Vector((0.0, 0.008, 1.140)),
        'chest': Vector((0.0, 0.008, 1.325)),
        'neck': Vector((0.0, 0.008, 1.622)),
        'head': Vector((0.0, 0.002, 1.712)),
        'head_top': Vector((0.0, 0.002, ALTURA_ALVO)),
    }
    # Braços a 40° abaixo da horizontal; pivô glenoumeral ~7 cm abaixo do acrômio.
    ang_arm = math.radians(40.0)
    ca = math.cos(ang_arm)
    sa = math.sin(ang_arm)

    for s, sx in (('L', 1.0), ('R', -1.0)):
        clav = Vector((0.052 * sx, -0.008, 1.545))
        sh = Vector((0.218 * sx, 0.010, 1.516))
        # Úmero 0,320 m, antebraço 0,280 m, mão 0,192 m.
        el = sh + Vector((0.320 * ca * sx, 0.014, -0.320 * sa))
        wr = el + Vector((0.280 * 0.745 * sx, -0.048, -0.280 * 0.646))
        hd = wr + Vector((0.192 * 0.720 * sx, -0.036, -0.192 * 0.668))

        j[f'clavicle_{s}'] = clav
        j[f'shoulder_{s}'] = sh
        j[f'elbow_{s}'] = el
        j[f'wrist_{s}'] = wr
        j[f'hand_tip_{s}'] = hd

        # Pernas levemente afastadas (pose A), pé pousado em z = 0.
        j[f'hip_{s}'] = Vector((0.104 * sx, 0.000, 0.955))
        j[f'knee_{s}'] = Vector((0.118 * sx, -0.008, 0.525))
        j[f'ankle_{s}'] = Vector((0.132 * sx, 0.015, 0.095))
        j[f'toe_{s}'] = Vector((0.144 * sx, -0.205, 0.024))
    return j


# ---------------------------------------------------------------------------
# Perfis anatômicos de seção transversal (tronco, pescoço e cabeça em 24 col).
# Convenção angular phi para coluna i em 0..23:
#   phi = -pi/2 + 2*pi * i / 24
#   x = +sin(phi) * rx   (i=0 -> -X lateral dir; i=6 -> frente -Y; i=12 -> +X; i=18 -> costas +Y)
#   y = -cos(phi) * ry
# ---------------------------------------------------------------------------
def head_base_radii(z):
    """Curva oval analítica C2-suave (rx, ry, cy) do crânio, sem degraus laterais."""
    h = clamp((z - 1.710) / (ALTURA_ALVO - 1.710), 0.0, 1.0)
    if h >= 0.60:
        t = (h - 0.60) / 0.40
        dome = math.sqrt(max(0.0, 1.0 - t * t))
        return 0.0785 * dome, 0.1025 * dome, 0.004
    u = (0.60 - h) / 0.60
    rx = 0.0785 * (1.0 - 0.16 * (u * u) - 0.15 * (u ** 4))
    ry = 0.1025 * (1.0 - 0.10 * (u * u) - 0.15 * (u ** 4))
    cy = 0.004 - 0.011 * (u ** 1.6)
    return rx, ry, cy


def ear_oval_yz(theta, r_scale=1.0):
    """Curva oval paramétrica da orelha em (y, z): ~6,2 cm altura x ~3,4 cm largura,
    mais larga em cima, lóbulo estreito embaixo e inclinada 10° para trás."""
    y_c = 0.0185
    z_c = 1.8160
    a_y = 0.0182   # ~3,4 cm de largura no contorno externo
    a_z = 0.0315   # ~6,2 cm de altura total
    u = math.cos(theta)  # -1 frente, +1 trás
    v = math.sin(theta)  # -1 lóbulo (base), +1 hélice (topo)
    # Mais larga no terço superior e mais estreita no lóbulo inferior.
    w_scale = 0.88 + 0.22 * v
    dy0 = a_y * u * w_scale
    dz0 = a_z * v
    # Inclinação de 10° para trás (topo recua em +Y, lóbulo avança em -Y).
    tilt = math.radians(10.0)
    ct, st = math.cos(tilt), math.sin(tilt)
    dy = dy0 * ct + dz0 * st
    dz = -dy0 * st + dz0 * ct
    return y_c + r_scale * dy, z_c + r_scale * dz


def skull_lateral_x(y, z):
    """Return |x| on the smooth lateral cranium matching torso_point (including occiput and jaw taper)."""
    rx, ry, cy = head_base_radii(z)
    h = clamp((z - 1.710) / (ALTURA_ALVO - 1.710), 0.0, 1.0)
    if y > cy:
        occiput_amp = 0.010 * bump(h, 0.48, 0.22)
        nape_amp = 0.016 * smoothstep(0.28, 0.04, h)
        eff_ry = max(1e-5, ry + occiput_amp - nape_amp)
        cb = clamp((y - cy) / eff_ry, 0.0, 0.96)
        return rx * math.sqrt(max(0.05, 1.0 - cb * cb))
    cf = clamp((cy - y) / max(1e-5, ry), 0.0, 0.96)
    jaw_taper = smoothstep(0.42, 0.02, h) * (cf ** 1.35)
    return rx * math.sqrt(max(0.05, 1.0 - cf * cf)) * (1.0 - 0.24 * jaw_taper)


def skull_lateral_normal(sx, y, z):
    """Compute the exact smooth outward unit normal of the lateral cranium at (sx*|x|, y, z)."""
    eps = 0.001
    dx_dy = (skull_lateral_x(y + eps, z) - skull_lateral_x(y - eps, z)) / (2.0 * eps)
    dx_dz = (skull_lateral_x(y, z + eps) - skull_lateral_x(y, z - eps)) / (2.0 * eps)
    return Vector((sx, -dx_dy, -dx_dz)).normalized()


def torso_point(col, z, rx, ry, cy=0.0, shape='torso', extra=None):
    """Calcula a posição 3D de um ponto no anel de 24 colunas do tronco/cabeça."""
    if shape == 'head':
        rx, ry, cy = head_base_radii(z)
        # Redistribui as colunas da cabeça concentrando densidade na frente do rosto.
        # Em torno do pescoço (neck_top = uniforme) faz mistura suave via `head_ang_blend`.
        unif_deg = ((col - 6 + 12) % N_TORSO - 12) * (360.0 / N_TORSO)
        target_deg = HEAD_COL_DEG[col]
        if col == 18:
            unif_deg = 180.0
            target_deg = 180.0
        ang_blend = extra.get('head_ang_blend', 1.0) if extra else 1.0
        phi = math.radians(lerp(unif_deg, target_deg, ang_blend))
    else:
        phi = -math.pi * 0.5 + 2.0 * math.pi * (col / N_TORSO)
    sx = math.sin(phi)   # -1 em col=0 (-X), 0 em col=6/18, +1 em col=12 (+X)
    cf = math.cos(phi)   # +1 na frente (col=6, -Y), -1 nas costas (col=18, +Y)
    abs_sx = abs(sx)

    x = sx * rx
    y = cy - cf * ry

    if shape == 'torso':
        # Escultura atlética do tronco: peitoral, sulco do esterno, dorsais e lombar.
        pec_z = bump(z, 1.430, 0.095)
        waist_z = bump(z, 1.155, 0.110)
        lat_z = bump(z, 1.405, 0.125)
        scap_z = bump(z, 1.460, 0.105)
        abs_z = bump(z, 1.220, 0.115)

        # Silhueta em V nas dorsais e cintura firme.
        x *= 1.0 + 0.060 * lat_z * (abs_sx ** 1.3) - 0.032 * waist_z * (abs_sx ** 1.5)

        if cf > 0.0:
            sternum_cleft = bump(sx, 0.0, 0.24)
            pec = pec_z * (0.021 - 0.011 * sternum_cleft) * (cf ** 0.9)
            ab = abs_z * (0.005 - 0.003 * bump(sx, 0.0, 0.18)) * (cf ** 1.1)
            y -= pec + ab
        else:
            cb = -cf
            spine_groove = bump(sx, 0.0, 0.22)
            scap = scap_z * (0.017 - 0.011 * spine_groove) * (cb ** 0.9)
            lumbar = waist_z * (0.015 * bump(sx, 0.0, 0.45)) * (cb ** 1.0)
            y += scap - lumbar

        y += cf * ry * 0.055 * (cf * cf)

    elif shape == 'shorts_waist':
        # Quadril contínuo sem degrau lateral e volume glúteo suave atrás.
        glute_z = bump(z, 0.950, 0.085)
        if cf < 0.0:
            cb = -cf
            cleft = bump(sx, 0.0, 0.22)
            y += glute_z * (0.011 - 0.005 * cleft) * (cb ** 0.95)
        else:
            y += 0.004 * (cf ** 2)

    elif shape == 'neck':
        # Pescoço atlético mais curto com base alargada no trapézio e esternocleidomastoideos.
        trap_base = smoothstep(1.680, 1.618, z)
        # Trapézio lateral e posterior alargando a base do pescoço até os ombros.
        x *= 1.0 + 0.18 * trap_base * (abs_sx ** 1.4)
        if cf < 0.0:
            y += 0.016 * trap_base * ((-cf) ** 1.1)
        else:
            # Tendões esternocleidomastoideos sutis na frente-lateral.
            scm = bump(abs_sx, 0.48, 0.22) * cf * bump(z, 1.662, 0.036)
            y -= 0.0045 * scm

    elif shape == 'head':
        # Cabeça oval C2-suave com relevos faciais 2D estritamente anulados além de
        # |x| = 5,5 cm (superfície lateral completamente lisa sem sombras horizontais).
        h = clamp((z - 1.710) / (ALTURA_ALVO - 1.710), 0.0, 1.0)

        if cf > 0.0:
            # Afinamento suave da mandíbula frontal até o queixo.
            jaw_taper = smoothstep(0.42, 0.02, h) * (cf ** 1.35)
            x *= 1.0 - 0.24 * jaw_taper

            ax = abs(x)
            # Máscara estrita: qualquer relevo facial zera suavemente antes de |x| = 5,5 cm.
            lat_mask = (1.0 - smoothstep(0.041, 0.055, ax)) * smoothstep(0.28, 0.58, cf)
            if lat_mask > 1e-6:
                # 1. Duas órbitas separadas (x = ±3,2 cm, z = 1,829 m) + globo ocular convexo.
                orbit_socket = bump2(ax, z, 0.032, 1.829, 0.0145, 0.0120) * lat_mask
                eyeball_lid = bump2(ax, z, 0.032, 1.828, 0.0098, 0.0062) * lat_mask
                y += 0.0115 * orbit_socket
                y -= 0.0066 * eyeball_lid

                # 2. Arcos das sobrancelhas separados.
                z_brow_curve = 1.849 + 0.0038 * bump(ax, 0.034, 0.014)
                brow_arch = bump2(ax, z, 0.030, z_brow_curve, 0.0160, 0.0072) * lat_mask
                y -= 0.0072 * brow_arch

                # 3. Nariz estreito com ponta arredondada embaixo (sem quina no perfil) e asas ~3,5 cm.
                nasion = bump2(ax, z, 0.0, 1.837, 0.0090, 0.0070) * lat_mask
                nose_bridge = bump2(ax, z, 0.0, 1.819, 0.0080, 0.0200) * lat_mask
                nose_tip = bump2(ax, z, 0.0, 1.799, 0.0102, 0.0112) * lat_mask
                nose_wing = bump2(ax, z, 0.0135, 1.794, 0.0062, 0.0068) * lat_mask
                subnasale = bump2(ax, z, 0.0, 1.783, 0.0130, 0.0058) * lat_mask
                y += 0.0028 * nasion + 0.0016 * subnasale
                y -= 0.0112 * nose_bridge + 0.0185 * nose_tip + 0.0092 * nose_wing

                # 4. Boca suave no perfil: lábios de 4 a 4,5 mm, sulco <= 2 mm, curva suave ao queixo.
                upper_lip = bump2(ax, z, 0.0, 1.7645, 0.0195, 0.0056) * lat_mask
                philtrum = bump2(ax, z, 0.0, 1.772, 0.0045, 0.0050) * lat_mask
                mouth_line = bump2(ax, z, 0.0, 1.758, 0.0210, 0.0035) * lat_mask
                mouth_corner = bump2(ax, z, 0.0240, 1.758, 0.0055, 0.0048) * lat_mask
                lower_lip = bump2(ax, z, 0.0, 1.7515, 0.0175, 0.0056) * lat_mask
                mento_groove = bump2(ax, z, 0.0, 1.740, 0.0175, 0.0072) * lat_mask
                y -= 0.0044 * upper_lip + 0.0041 * lower_lip
                y += 0.0012 * philtrum + 0.0018 * mouth_line + 0.0020 * mouth_corner + 0.0025 * mento_groove

                # 5. Maçãs do rosto suaves dentro de |x| < 5,5 cm e queixo arredondado.
                cheekbone = bump2(ax, z, 0.042, 1.806, 0.0110, 0.0130) * lat_mask
                chin = bump2(ax, z, 0.0, 1.729, 0.0210, 0.0110) * lat_mask
                if ax > 1e-4:
                    x += math.copysign(0.0035 * cheekbone, sx)
                y -= 0.0042 * cheekbone + 0.0052 * chin

            # Testa suave recuando para o topo arredondado (restrita à frente).
            forehead_slope = smoothstep(0.60, 0.90, h) * (cf ** 1.4)
            y += 0.009 * forehead_slope
        else:
            cb = -cf
            occiput = bump(h, 0.48, 0.22) * (cb ** 1.0)
            nape_tuck = smoothstep(0.28, 0.04, h) * (cb ** 1.1)
            y += 0.010 * occiput - 0.016 * nape_tuck

    z_out = z
    if extra:
        # Depressão na gola da regata (decote em U atlético).
        if 'collar_dip' in extra:
            dip_front = extra['collar_dip'] * max(0.0, cf) ** 1.6
            dip_back = extra.get('collar_dip_back', 0.012) * max(0.0, -cf) ** 1.6
            z_out -= dip_front + dip_back
        # Elevação sutil do trapézio na base lateral do pescoço.
        if 'trap_lift' in extra:
            z_out += extra['trap_lift'] * (abs_sx ** 1.5)
        # Curvatura oval da cava da regata (elimina o recorte reto em L!).
        if 'cava_oval_dz' in extra:
            # Aplica apenas nos cantos da cava (cols 10, 11, 13, 14 e espelho 22, 23, 1, 2).
            c_sym = col if col <= 12 else (24 - col)
            # No lado L, centro da cava é col=12; bordas são col=10 e col=14 (distância 2).
            dist_c = abs(col - 12) if 10 <= col <= 14 else (
                min(col, 24 - col) if (col <= 2 or col >= 22) else 99
            )
            if dist_c == 2:
                z_out += extra['cava_oval_dz']
                # Puxa os cantos suavemente para dentro do oval no eixo Y.
                y_dir = 1.0 if cf > 0.0 else -1.0
                y += y_dir * extra.get('cava_oval_dy', 0.0)
            elif dist_c == 1:
                z_out += extra['cava_oval_dz'] * 0.34
                y_dir = 1.0 if cf > 0.0 else -1.0
                y += y_dir * extra.get('cava_oval_dy', 0.0) * 0.25

    return Vector((x, y, z_out))


# ---------------------------------------------------------------------------
# Construção da malha em BMesh (soldada, fechada e simétrica em X).
# ---------------------------------------------------------------------------
class MeshBuilder:
    """Auxiliar para construir anéis, faces, áreas UV e domínios de peso."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv_layer = self.bm.loops.layers.uv.new('UVMap')
        self.v_meta = {}
        self.f_area = {}
        # Mapa {BMVert: (u, v)} por face: imune a inversões em recalc_face_normals.
        self.f_vert_uv = {}

    def add_vert(self, co, domain, side=0, axial=0.0, area='pele', radial_k=-1):
        v = self.bm.verts.new(co)
        self.v_meta[v] = {
            'domain': domain,
            'side': side,          # +1 (_L), -1 (_R), 0 (central)
            'axial': axial,        # coordenada auxiliar ao longo do membro
            'area': area,
            'radial_k': radial_k,  # índice angular (para diferenciar topo do ombro vs axila)
        }
        return v

    def add_face(self, verts, area, uvs=None):
        try:
            f = self.bm.faces.new(verts)
        except ValueError:
            return None
        f.smooth = True
        self.f_area[f] = area
        if uvs is not None and len(uvs) == len(verts):
            self.f_vert_uv[f] = dict(zip(verts, uvs))
        return f

    def bridge_rings(self, ring_a, ring_b, area, uv_fn=None, closed=True, flip=False):
        """Liga dois anéis de mesmo tamanho com quads limpos."""
        n = len(ring_a)
        count = n if closed else n - 1
        faces = []
        for i in range(count):
            j = (i + 1) % n
            if not flip:
                quad = (ring_a[i], ring_a[j], ring_b[j], ring_b[i])
            else:
                quad = (ring_a[j], ring_a[i], ring_b[i], ring_b[j])
            uvs = uv_fn(i, j, n, flip) if uv_fn else None
            f = self.add_face(quad, area, uvs=uvs)
            if f is not None:
                faces.append(f)
        return faces


# ---------------------------------------------------------------------------
# Mapeamento UV dentro de cada ilha do atlas.
# ---------------------------------------------------------------------------
def atlas_uv(area, u_loc, v_loc):
    """Mapeia (u_loc, v_loc) em [0, 1] para o retângulo da ilha com margem interna."""
    u0, v0, u1, v1 = UV_ATLAS[area]
    if area == 'camisa':
        return (
            clamp(u_loc, 0.0, 1.0),
            clamp(lerp(v0, v1, clamp(v_loc, 0.0, 1.0)), v0, v1),
        )
    pad = 0.004
    return (
        lerp(u0 + pad, u1 - pad, clamp(u_loc, 0.0, 1.0)),
        lerp(v0 + pad, v1 - pad, clamp(v_loc, 0.0, 1.0)),
    )


def make_jersey_ring_uv_fn(ring_a, ring_b, z_min, z_max):
    """UV cilíndrica da camisa por vértice: u=i/24 (costura em i=0 -> 0 e 1), v linear em z."""
    def fn(i, j, n, flip):
        u0 = i / n
        u1 = (i + 1) / n  # quando i == n-1, u1 == 1.0 (jamais cruza para 0.0!)
        va0 = clamp((ring_a[i].co.z - z_min) / (z_max - z_min), 0.0, 1.0)
        va1 = clamp((ring_a[j].co.z - z_min) / (z_max - z_min), 0.0, 1.0)
        vb1 = clamp((ring_b[j].co.z - z_min) / (z_max - z_min), 0.0, 1.0)
        vb0 = clamp((ring_b[i].co.z - z_min) / (z_max - z_min), 0.0, 1.0)
        pts = [
            atlas_uv('camisa', u0, va0),
            atlas_uv('camisa', u1, va1),
            atlas_uv('camisa', u1, vb1),
            atlas_uv('camisa', u0, vb0),
        ]
        if flip:
            return [pts[1], pts[0], pts[3], pts[2]]
        return pts

    return fn


def make_island_ring_uv_fn(area, v_a, v_b, u_offset=0.0):
    """UV de anel contínua dentro de uma ilha da metade inferior do atlas."""
    def fn(i, j, n, flip):
        u0 = (i / n + u_offset)
        u1 = ((i + 1) / n + u_offset)
        if u0 >= 1.0:
            u0 -= 1.0
            u1 -= 1.0
        elif u1 > 1.0:
            u0 = clamp(u0, 0.0, 1.0)
            u1 = 1.0
        pts = [
            atlas_uv(area, u0, v_a),
            atlas_uv(area, u1, v_a),
            atlas_uv(area, u1, v_b),
            atlas_uv(area, u0, v_b),
        ]
        if flip:
            return [pts[1], pts[0], pts[3], pts[2]]
        return pts

    return fn


def shorts_outer_u_from_y(y):
    """Mapeia a posição física y da lateral externa da bermuda para u_loc.

    Garante a MESMA largura física (em metros) da faixa lateral centrada em u=0,50
    na pelve e nas pernas da bermuda, sem degrau logo abaixo do cós.
    """
    return clamp(0.50 + (y - 0.006) / 0.42, 0.18, 0.82)


def make_shorts_pelvis_uv_fn(ra, rb, v_a, v_b):
    """UV da cintura da bermuda em escala física de y (lateral externa em u=0,50)."""
    def fn(i, j, n, flip):
        ua0 = shorts_outer_u_from_y(ra[i].co.y)
        ua1 = shorts_outer_u_from_y(ra[j].co.y)
        ub1 = shorts_outer_u_from_y(rb[j].co.y)
        ub0 = shorts_outer_u_from_y(rb[i].co.y)
        pts = [
            atlas_uv('bermuda', ua0, v_a),
            atlas_uv('bermuda', ua1, v_a),
            atlas_uv('bermuda', ub1, v_b),
            atlas_uv('bermuda', ub0, v_b),
        ]
        if flip:
            return [pts[1], pts[0], pts[3], pts[2]]
        return pts

    return fn


def make_shorts_leg_uv_fn(ra, rb, v_a, v_b):
    """UV da perna da bermuda (16 cols): escala física de y no lado externo (u=0,50), costura em col 14."""
    def leg_u_for(col, y, closing_14=False):
        if col == 14:
            return 1.00 if closing_14 else 0.00
        if col == 15:
            return 0.06
        if col == 0:
            return 0.13
        if 1 <= col <= 11:
            return shorts_outer_u_from_y(y)
        if col == 12:
            return 0.87
        return 0.94  # col 13

    def fn(i, j, n, flip):
        closing = (i == 13 and j == 14)
        ua0 = leg_u_for(i, ra[i].co.y, closing_14=False)
        ua1 = leg_u_for(j, ra[j].co.y, closing_14=closing)
        ub1 = leg_u_for(j, rb[j].co.y, closing_14=closing)
        ub0 = leg_u_for(i, rb[i].co.y, closing_14=False)
        pts = [
            atlas_uv('bermuda', ua0, v_a),
            atlas_uv('bermuda', ua1, v_a),
            atlas_uv('bermuda', ub1, v_b),
            atlas_uv('bermuda', ub0, v_b),
        ]
        if flip:
            return [pts[1], pts[0], pts[3], pts[2]]
        return pts

    return fn


def head_uv_for_co(co, seam_side=0):
    """UV contínua da ilha `cabeca`: frente em u_loc=0,50, costura só na nuca (col 18).

    seam_side = +1 força phi=+pi (u_loc=1,0) na borda esquerda da costura;
    seam_side = -1 força phi=-pi (u_loc=0,0) na borda direita da costura.
    """
    if seam_side > 0:
        phi = math.pi
    elif seam_side < 0:
        phi = -math.pi
    else:
        phi = math.atan2(co.x, -co.y)
    u_loc = 0.50 + phi / (2.0 * math.pi)
    v_loc = clamp((co.z - 1.710) / (ALTURA_ALVO - 1.710), 0.0, 1.0)
    return atlas_uv('cabeca', u_loc, v_loc)


def make_head_ring_uv_fn(ra, rb):
    """UV de baixa distorção para a cabeça: sem costura na frente, costura apenas em col 18."""
    def fn(i, j, n, flip):
        s_i = -1 if i == 18 else 0
        s_j = 1 if j == 18 else 0
        pts = [
            head_uv_for_co(ra[i].co, seam_side=s_i),
            head_uv_for_co(ra[j].co, seam_side=s_j),
            head_uv_for_co(rb[j].co, seam_side=s_j),
            head_uv_for_co(rb[i].co, seam_side=s_i),
        ]
        if flip:
            return [pts[1], pts[0], pts[3], pts[2]]
        return pts

    return fn


# ---------------------------------------------------------------------------
# Construção completa da anatomia soldada.
# ---------------------------------------------------------------------------
def build_body_mesh(joints):
    mb = MeshBuilder()

    # =======================================================================
    # 1. TRONCO, TRAPÉZIO, PESCOÇO E CABEÇA (anéis de 24 colunas).
    # =======================================================================
    Z_JERSEY_MIN = 1.042
    Z_JERSEY_MAX = 1.635

    torso_specs = [
        # Pelvis / cintura da bermuda com caimento lateral contínuo (sem degrau!).
        ('pelvis_bot',   0.938, 0.193, 0.122,  0.007, 'shorts_waist', None,      'torso', None),
        ('pelvis_mid',   0.972, 0.186, 0.121,  0.007, 'shorts_waist', 'bermuda', 'torso', None),
        ('pelvis_top',   1.008, 0.178, 0.118,  0.006, 'shorts_waist', 'bermuda', 'torso', None),
        ('waist_under',  1.042, 0.169, 0.114,  0.005, 'shorts_waist', 'bermuda', 'torso', None),
        # Barra da regata com espessura discreta.
        ('jersey_lip',   1.044, 0.174, 0.119,  0.005, 'torso',        'camisa',  'torso', None),
        ('jersey_hem',   1.052, 0.175, 0.120,  0.005, 'torso',        'camisa',  'torso', None),
        # Tronco atlético em V até a axila.
        ('j_ab1',        1.095, 0.169, 0.117,  0.005, 'torso',        'camisa',  'torso', None),
        ('j_waist',      1.145, 0.164, 0.115,  0.006, 'torso',        'camisa',  'torso', None),
        ('j_oblique',    1.198, 0.170, 0.118,  0.006, 'torso',        'camisa',  'torso', None),
        ('j_rib_lo',     1.252, 0.179, 0.123,  0.006, 'torso',        'camisa',  'torso', None),
        ('j_rib_hi',     1.305, 0.190, 0.128,  0.006, 'torso',        'camisa',  'torso', None),
        ('j_lat_lo',     1.358, 0.198, 0.132,  0.007, 'torso',        'camisa',  'torso', None),
        # Cava oval da regata / ombro (5 anéis -> contorno oval de 16 vértices!).
        ('arm_r0',       1.406, 0.200, 0.132,  0.008, 'torso',        'camisa',  'torso',
         {'cava_oval_dz': 0.024, 'cava_oval_dy': 0.012}),
        ('arm_r1',       1.452, 0.203, 0.132,  0.009, 'torso',        'camisa',  'torso',
         {'cava_oval_dz': 0.004, 'cava_oval_dy': 0.004}),
        ('arm_r2',       1.498, 0.202, 0.128,  0.010, 'torso',        'camisa',  'torso', None),
        ('arm_r3',       1.544, 0.192, 0.117,  0.010, 'torso',        'camisa',  'torso',
         {'collar_dip': 0.016, 'collar_dip_back': 0.004, 'cava_oval_dz': -0.005, 'cava_oval_dy': 0.004}),
        ('arm_r4',       1.588, 0.172, 0.099,  0.010, 'torso',        'camisa',  'torso',
         {'collar_dip': 0.036, 'collar_dip_back': 0.008, 'cava_oval_dz': -0.018, 'cava_oval_dy': 0.012}),
        # Alça da regata e trapézio contínuo subindo até a base do pescoço.
        ('j_strap',      1.612, 0.132, 0.084,  0.009, 'torso',        'camisa',  'torso',
         {'collar_dip': 0.044, 'collar_dip_back': 0.010}),
        ('j_collar',     1.632, 0.092, 0.075,  0.008, 'torso',        'camisa',  'torso',
         {'collar_dip': 0.052, 'collar_dip_back': 0.014}),
        # Borda interna da gola (pequena espessura da regata).
        ('j_collar_in',  1.630, 0.086, 0.070,  0.008, 'neck',         'camisa',  'neck_head',
         {'collar_dip': 0.050, 'collar_dip_back': 0.014}),
        # Pescoço atlético mais curto com base larga no trapézio.
        ('neck_0',       1.644, 0.072, 0.066,  0.008, 'neck',         'pele',    'neck_head',
         {'collar_dip': 0.028, 'collar_dip_back': 0.006, 'trap_lift': 0.008}),
        ('neck_1',       1.662, 0.063, 0.062,  0.007, 'neck',         'pele',    'neck_head',
         {'collar_dip': 0.010, 'collar_dip_back': 0.002}),
        ('neck_2',       1.682, 0.059, 0.060,  0.006, 'neck',         'pele',    'neck_head', None),
        ('neck_3',       1.698, 0.058, 0.060,  0.005, 'neck',         'pele',    'neck_head', None),
        ('neck_top',     1.710, 0.057, 0.062,  0.003, 'neck',         'pele',    'neck_head', None),
        # Cabeça oval C2-suave (raios calculados por head_base_radii) com 7 anéis entre a
        # base do nariz e o queixo para lábios suaves e ponta do nariz arredondada.
        # `neck_top` acima (z=1,710) permanece 100% inalterado!
        ('h_submental',   1.716, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', {'head_ang_blend': 0.45}),
        ('h_chin_lo',     1.723, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', {'head_ang_blend': 0.80}),
        ('h_chin_mid',    1.731, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_mento',       1.739, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_lip_lo_base', 1.746, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_lip_lo',      1.752, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_mouth_line',  1.758, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_lip_hi',      1.764, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_lip_hi_top',  1.770, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_philtrum',    1.777, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_subnasal',    1.784, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_nose_under',  1.789, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_nose_wing',   1.795, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear0
        ('h_nose_tip',    1.803, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear1
        ('h_cheek_eye',   1.812, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear2
        ('h_eye_lo',      1.821, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear3
        ('h_eye_mid',     1.828, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear4
        ('h_eye_hi',      1.836, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),  # r_ear5
        ('h_brow_lo',     1.844, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_brow_arch',   1.853, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_forehead1',   1.868, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_forehead2',   1.885, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_forehead3',   1.903, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_skull1',      1.920, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_skull2',      1.935, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_skull3',      1.947, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_skull4',      1.955, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
        ('h_crown_ring',  1.959, 0.0, 0.0, 0.0, 'head', 'cabeca', 'neck_head', None),
    ]

    # Vértices estritamente internos da cava (não usados por nenhuma face -> não criar!).
    armhole_interior_tags = {'arm_r1', 'arm_r2', 'arm_r3'}
    armhole_interior_cols = {11, 12, 13, 23, 0, 1}

    rings = {}
    ring_order = []
    for spec in torso_specs:
        tag, z, rx, ry, cy, shape, area_below, domain, extra = spec
        ring = []
        v_area = area_below if area_below else 'bermuda'
        for c in range(N_TORSO):
            if tag in armhole_interior_tags and c in armhole_interior_cols:
                ring.append(None)
                continue
            pt = torso_point(c, z, rx, ry, cy=cy, shape=shape, extra=extra)
            v = mb.add_vert(pt, domain=domain, side=0, axial=z, area=v_area)
            ring.append(v)
        rings[tag] = ring
        ring_order.append(spec)

    # Colunas omitidas nas cavas (esquerda: 10..13; direita: 22, 23, 0, 1).
    armhole_tags = {'arm_r0', 'arm_r1', 'arm_r2', 'arm_r3'}
    armhole_omit_cols = {10, 11, 12, 13, 22, 23, 0, 1}

    # Colunas omitidas nas orelhas (5 faixas verticais x 1 coluna -> contorno de 12 vértices).
    # Na distribuição da cabeça: col 13 (+94°) -> col 14 (+112°) à esquerda; col 22 -> 23 à direita.
    ear_tags = {'h_nose_wing', 'h_nose_tip', 'h_cheek_eye', 'h_eye_lo', 'h_eye_mid'}
    ear_omit_cols = {13, 22}

    # Liga os anéis consecutivos do tronco, pescoço e cabeça.
    for idx in range(len(ring_order) - 1):
        spec_a = ring_order[idx]
        spec_b = ring_order[idx + 1]
        tag_a, z_a = spec_a[0], spec_a[1]
        tag_b, z_b = spec_b[0], spec_b[1]
        area = spec_b[6]
        ra = rings[tag_a]
        rb = rings[tag_b]

        omit = set()
        if tag_a in armhole_tags:
            omit |= armhole_omit_cols
        if tag_a in ear_tags:
            omit |= ear_omit_cols

        if area == 'camisa':
            uv_fn = make_jersey_ring_uv_fn(ra, rb, Z_JERSEY_MIN, Z_JERSEY_MAX)
        elif area == 'bermuda':
            va = clamp((z_a - 0.572) / (1.042 - 0.572), 0.0, 1.0)
            vb = clamp((z_b - 0.572) / (1.042 - 0.572), 0.0, 1.0)
            uv_fn = make_shorts_pelvis_uv_fn(ra, rb, va, vb)
        elif area == 'pele':
            va = clamp((z_a - 1.620) / (1.712 - 1.620), 0.0, 1.0)
            vb = clamp((z_b - 1.620) / (1.712 - 1.620), 0.0, 1.0)
            uv_fn = make_island_ring_uv_fn('pele', va, vb)
        else:  # cabeca (UV contínua na frente, costura só em col 18)
            uv_fn = make_head_ring_uv_fn(ra, rb)

        for c in range(N_TORSO):
            if c in omit:
                continue
            cn = (c + 1) % N_TORSO
            uvs = uv_fn(c, cn, N_TORSO, False)
            mb.add_face((ra[c], ra[cn], rb[cn], rb[c]), area, uvs=uvs)

    # Fecha o topo arredondado do crânio (z = 1,960 m) respeitando a costura em col 18.
    crown_center = mb.add_vert(
        Vector((0.0, 0.003, ALTURA_ALVO)),
        domain='neck_head', side=0, axial=ALTURA_ALVO, area='cabeca'
    )
    crown_ring = rings['h_crown_ring']
    for c in range(N_TORSO):
        cn = (c + 1) % N_TORSO
        s_c = -1 if c == 18 else 0
        s_cn = 1 if cn == 18 else 0
        uv_c = head_uv_for_co(crown_ring[c].co, seam_side=s_c)
        uv_cn = head_uv_for_co(crown_ring[cn].co, seam_side=s_cn)
        uv_mid = (0.5 * (uv_c[0] + uv_cn[0]), atlas_uv('cabeca', 0.5, 1.0)[1])
        mb.add_face((crown_ring[c], crown_ring[cn], crown_center), 'cabeca', uvs=[uv_c, uv_cn, uv_mid])

    # =======================================================================
    # 2. ORELHAS OVAIS PARAMETRIZADAS POR ÂNGULO EM (y, z) — ZERO CANTOS RETOS!
    # =======================================================================
    # 12 angles around the oval. Slightly wider top/bottom angular spread on `loop0`
    # plus relaxed immediate skull neighbors eliminate sheared sliver quads around the
    # lobe and temple; exact analytic skull normals on `loop0` and neighbors remove
    # shading creases across the surrounding lateral skin.
    ear_rows = ['h_nose_wing', 'h_nose_tip', 'h_cheek_eye', 'h_eye_lo', 'h_eye_mid', 'h_eye_hi']
    ear_thetas_deg = [
        -105.0, -135.0, -165.0,  165.0,  135.0,  105.0,  # 0..5 front (lobe -> top)
          75.0,   45.0,   15.0,  -15.0,  -45.0,  -75.0,  # 6..11 back (top -> lobe)
    ]
    loop0_thetas_deg = [
        -114.0, -139.0, -165.0,  165.0,  139.0,  114.0,  # 0..5 front (lobe -> top)
          66.0,   41.0,   15.0,  -15.0,  -41.0,  -66.0,  # 6..11 back (top -> lobe)
    ]
    # Track BMVerts whose final custom normals are aligned to the smooth lateral skull.
    skull_smooth_verts = {}  # {BMVert: (sx, blend_weight)}
    moved_skull_verts = set()

    for s, sx in (('L', 1.0), ('R', -1.0)):
        c_front, c_back = (13, 14) if sx > 0 else (23, 22)
        loop0 = [rings[r][c_front] for r in ear_rows] + [rings[r][c_back] for r in reversed(ear_rows)]

        # Place the 12 skull boundary vertices on a smooth oval tangent to the cranium,
        # using the exact torso_point-matched lateral surface (zero occiput step).
        for k, v0 in enumerate(loop0):
            th = math.radians(loop0_thetas_deg[k])
            ey_full, ez_full = ear_oval_yz(th, r_scale=1.0)
            ey = lerp(0.0185, ey_full, 0.96)
            ez = lerp(1.8160, ez_full, 0.78)
            ex = sx * skull_lateral_x(ey, ez)
            v0.co = Vector((ex, ey, ez))
            skull_smooth_verts[v0] = (sx, 1.0)
            moved_skull_verts.add(v0)

        # Relax immediate skull neighbors below and above the ear along the exact skull
        # surface to eliminate sheared sliver quads behind the lobe and above the helix.
        neighbor_targets = [
            (rings['h_nose_under'][c_front], 0.0085, 1.7865, 0.85),
            (rings['h_nose_under'][c_back],  0.0255, 1.7865, 0.85),
            (rings['h_subnasal'][c_back],    0.0345, 1.7825, 0.50),
            (rings['h_brow_lo'][c_front],    0.0115, 1.8450, 0.85),
            (rings['h_brow_lo'][c_back],     0.0315, 1.8450, 0.85),
        ]
        for v_nb, ny, nz, n_blend in neighbor_targets:
            nx = sx * skull_lateral_x(ny, nz)
            v_nb.co = Vector((nx, ny, nz))
            skull_smooth_verts[v_nb] = (sx, n_blend)
            moved_skull_verts.add(v_nb)

        # Flush transition collar just inside loop0 (~0.4 mm off the skull) so all faces
        # incident to loop0 stay coplanar with the cranium.
        loop_collar = []
        for k in range(12):
            th = math.radians(ear_thetas_deg[k])
            ey_full, ez_full = ear_oval_yz(th, r_scale=1.0)
            ey = lerp(0.0185, ey_full, 0.78)
            ez = lerp(1.8160, ez_full, 0.66)
            ex = sx * (skull_lateral_x(ey, ez) + 0.0004)
            vc = mb.add_vert(
                Vector((ex, ey, ez)),
                domain='neck_head', side=int(sx), axial=ez, area='cabeca'
            )
            loop_collar.append(vc)
            skull_smooth_verts[vc] = (sx, 0.55)

        def collar_uv_fn(i, j, n, flip, _pa=loop0, _pb=loop_collar):
            pts = [
                head_uv_for_co(_pa[i].co),
                head_uv_for_co(_pa[j].co),
                head_uv_for_co(_pb[j].co),
                head_uv_for_co(_pb[i].co),
            ]
            return [pts[1], pts[0], pts[3], pts[2]] if flip else pts

        mb.bridge_rings(loop0, loop_collar, 'cabeca', uv_fn=collar_uv_fn, closed=True, flip=(sx > 0))

        # 4 oval pinna layers rising from loop_collar: smooth root -> rounded outer helix
        # (~1.8 cm max at back, ~0.55 cm at front) -> rolled rim -> shallow oval concha.
        ear_layers = [
            # (r_scale_front, r_scale_back, dx_max, recess_max)
            (0.84, 0.95, 0.0115, 0.0000),  # 0: smooth front tragus & rounded back root
            (0.98, 1.02, 0.0180, 0.0000),  # 1: outer helix rim (6.2 cm x 3.4 cm, max 1.8 cm)
            (0.84, 0.86, 0.0170, 0.0000),  # 2: rolled inner helix rim
            (0.54, 0.54, 0.0180, 0.0046),  # 3: shallow oval concha wall (<= 5.5 mm depth)
        ]
        prev_loop = loop_collar
        layer3_dxs = []
        for r_sc_f, r_sc_b, dx_max, recess in ear_layers:
            cur_loop = []
            for k in range(12):
                th = math.radians(ear_thetas_deg[k])
                u = math.cos(th)  # -1 front, +1 back
                v = math.sin(th)  # -1 lobe, +1 helix top
                r_sc = lerp(r_sc_f, r_sc_b, smoothstep(-1.0, 1.0, u))
                ey, ez = ear_oval_yz(th, r_scale=r_sc)
                base_x = skull_lateral_x(ey, ez)
                # Greater lateral projection at back (~1.8 cm) than front (~0.55 cm) and lobe.
                back_f = 0.32 + 0.68 * smoothstep(-1.0, 1.0, u)
                lobe_f = 0.68 + 0.32 * smoothstep(-1.0, 0.35, v)
                recess_loc = recess * (0.45 + 0.55 * back_f)
                dx = max(0.0028, dx_max * back_f * lobe_f - recess_loc)
                if recess > 0.0:
                    layer3_dxs.append(dx)
                pt = Vector((sx * (base_x + dx), ey, ez))
                cur_loop.append(mb.add_vert(
                    pt, domain='neck_head', side=int(sx), axial=ez, area='cabeca'
                ))

            def ear_uv_fn(i, j, n, flip, _pa=prev_loop, _pb=cur_loop):
                pts = [
                    head_uv_for_co(_pa[i].co),
                    head_uv_for_co(_pa[j].co),
                    head_uv_for_co(_pb[j].co),
                    head_uv_for_co(_pb[i].co),
                ]
                return [pts[1], pts[0], pts[3], pts[2]] if flip else pts

            mb.bridge_rings(prev_loop, cur_loop, 'cabeca', uv_fn=ear_uv_fn, closed=True, flip=(sx > 0))
            prev_loop = cur_loop

        # Fecha a concavidade oval rasa em leque suave para um vértice central (~1,2 mm abaixo
        # do plano médio da camada 3 -> concavidade total ~5,5 mm, sem fundo plano quadrado!).
        cy_e, cz_e = ear_oval_yz(0.0, r_scale=0.0)
        dx_center = (sum(layer3_dxs) / len(layer3_dxs)) - 0.0012
        cx_e = sx * (skull_lateral_x(cy_e, cz_e) + dx_center)
        concha_center = mb.add_vert(
            Vector((cx_e, cy_e, cz_e)),
            domain='neck_head', side=int(sx), axial=cz_e, area='cabeca'
        )
        uv_cc = head_uv_for_co(concha_center.co)
        for k in range(12):
            kn = (k + 1) % 12
            tri = (prev_loop[k], prev_loop[kn], concha_center) if sx < 0 else (prev_loop[kn], prev_loop[k], concha_center)
            uvs = [head_uv_for_co(v.co) for v in tri]
            mb.add_face(tri, 'cabeca', uvs=uvs)

    # Refresh UVs on head faces incident to moved ear-junction/neighbor vertices so UV
    # mapping stays continuous across the skull-to-ear boundary.
    for v_mv in moved_skull_verts:
        new_uv = head_uv_for_co(v_mv.co)
        for f in v_mv.link_faces:
            if mb.f_area.get(f) == 'cabeca' and f in mb.f_vert_uv:
                mb.f_vert_uv[f][v_mv] = new_uv

    # Atualiza FACE_UV com as posições reais medidas diretamente nos vértices do rosto!
    v_eye_l = rings['h_eye_mid'][9].co
    v_eye_r = rings['h_eye_mid'][3].co
    v_brow_l = rings['h_brow_arch'][9].co
    v_brow_r = rings['h_brow_arch'][3].co
    v_mouth = rings['h_mouth_line'][6].co
    uv_eye_l = head_uv_for_co(v_eye_l)
    uv_eye_r = head_uv_for_co(v_eye_r)
    uv_brow_l = head_uv_for_co(v_brow_l)
    uv_brow_r = head_uv_for_co(v_brow_r)
    uv_mouth = head_uv_for_co(v_mouth)
    # Escala UV/metro medida diretamente entre os dois olhos (du/dx) e entre boca e olhos (dv/dz).
    du_per_m = abs(uv_eye_l[0] - uv_eye_r[0]) / max(1e-5, abs(v_eye_l.x - v_eye_r.x))
    dv_per_m = abs(uv_eye_l[1] - uv_mouth[1]) / max(1e-5, abs(v_eye_l.z - v_mouth.z))
    FACE_UV['eye_L'] = [round(uv_eye_l[0], 5), round(uv_eye_l[1], 5)]
    FACE_UV['eye_R'] = [round(uv_eye_r[0], 5), round(uv_eye_r[1], 5)]
    FACE_UV['brow_L'] = [round(uv_brow_l[0], 5), round(uv_brow_l[1], 5)]
    FACE_UV['brow_R'] = [round(uv_brow_r[0], 5), round(uv_brow_r[1], 5)]
    FACE_UV['mouth'] = [round(uv_mouth[0], 5), round(uv_mouth[1], 5)]
    FACE_UV['uv_per_m'] = [round(du_per_m, 4), round(dv_per_m, 4)]

    # =======================================================================
    # 3. OMBROS ARREDONDADOS, BRAÇOS ATLÉTICOS E MÃOS SOLDADAS (16 colunas).
    # =======================================================================
    for s, sx in (('L', 1.0), ('R', -1.0)):
        sh = joints[f'shoulder_{s}']
        el = joints[f'elbow_{s}']
        wr = joints[f'wrist_{s}']
        hd = joints[f'hand_tip_{s}']

        def mcol(c):
            return c if sx > 0 else (12 - c) % N_TORSO

        # Perímetro oval de 16 vértices da cava do tronco (k=0 frente, 4 topo, 8 costas, 12 axila).
        armhole_cols = [
            ('arm_r2', 10),  # 0: frente centro
            ('arm_r3', 10),  # 1: frente-alto
            ('arm_r4', 10),  # 2: frente-topo
            ('arm_r4', 11),  # 3: topo-frente
            ('arm_r4', 12),  # 4: topo centro (acrômio)
            ('arm_r4', 13),  # 5: topo-trás
            ('arm_r4', 14),  # 6: trás-topo
            ('arm_r3', 14),  # 7: trás-alto
            ('arm_r2', 14),  # 8: trás centro
            ('arm_r1', 14),  # 9: trás-baixo
            ('arm_r0', 14),  # 10: trás-axila
            ('arm_r0', 13),  # 11: axila-trás
            ('arm_r0', 12),  # 12: axila centro
            ('arm_r0', 11),  # 13: axila-frente
            ('arm_r0', 10),  # 14: frente-axila
            ('arm_r1', 10),  # 15: frente-baixo
        ]
        armhole_loop = [rings[rtag][mcol(c)] for rtag, c in armhole_cols]

        t_up = (el - sh).normalized()
        t_lo = (wr - el).normalized()
        t_hd = (hd - wr).normalized()

        def arm_frame(t_vec):
            u_raw = Vector((0.0, -1.0, 0.0))
            u = (u_raw - t_vec * u_raw.dot(t_vec)).normalized()
            v = (u.cross(t_vec) if sx > 0 else t_vec.cross(u)).normalized()
            return t_vec, u, v

        _, u_up, v_up = arm_frame(t_up)
        _, u_lo, v_lo = arm_frame(t_lo)
        _, u_hd, v_hd = arm_frame(t_hd)

        # Borda discreta da cava (espessura de 2,5 mm) com domínio próprio `cava_S`
        # (ancorada em chest na axila para jamais virar aba ao levantar o braço!).
        hole_center = sum((v.co for v in armhole_loop), Vector((0, 0, 0))) / N_LIMB
        cava_in_ring = []
        for k, v0 in enumerate(armhole_loop):
            inward = (hole_center - v0.co).normalized()
            pt = v0.co + inward * 0.0028 + Vector((0.002 * sx, 0.0, 0.0))
            cava_in_ring.append(mb.add_vert(
                pt, domain=f'cava_{s}', side=int(sx), axial=-0.055, area='camisa', radial_k=k
            ))

        # UV da borda da cava acompanha a coluna real do tronco (sem pintar toda a cava de amarelo).
        def cava_u_for(c_orig):
            c_real = mcol(c_orig)
            # Evita cruzar a costura em c=0 usando 0,0 na frente (c=1,2) e 1,0 atrás (c=22,23).
            if sx < 0:
                if c_real >= 20:
                    return c_real / N_TORSO
                if c_real == 0:
                    return 0.015
                return c_real / N_TORSO
            return c_real / N_TORSO

        for k in range(N_LIMB):
            kn = (k + 1) % N_LIMB
            u0_c = cava_u_for(armhole_cols[k][1])
            u1_c = cava_u_for(armhole_cols[kn][1])
            # Evita qualquer face da borda fina cruzar u=0/1 no lado direito.
            if abs(u1_c - u0_c) > 0.5:
                u0_c = 0.015 if u0_c < 0.5 else 0.985
                u1_c = u0_c
            v_a0 = clamp((armhole_loop[k].co.z - Z_JERSEY_MIN) / (Z_JERSEY_MAX - Z_JERSEY_MIN), 0.0, 1.0)
            v_a1 = clamp((armhole_loop[kn].co.z - Z_JERSEY_MIN) / (Z_JERSEY_MAX - Z_JERSEY_MIN), 0.0, 1.0)
            uvs = [
                atlas_uv('camisa', u0_c, v_a0),
                atlas_uv('camisa', u1_c, v_a1),
                atlas_uv('camisa', u1_c, v_a1),
                atlas_uv('camisa', u0_c, v_a0),
            ]
            if sx < 0:
                quad = (armhole_loop[k], armhole_loop[kn], cava_in_ring[kn], cava_in_ring[k])
            else:
                quad = (armhole_loop[kn], armhole_loop[k], cava_in_ring[k], cava_in_ring[kn])
                uvs = [uvs[1], uvs[0], uvs[3], uvs[2]]
            mb.add_face(quad, 'camisa', uvs=uvs)

        def make_arm_ring(center, u_vec, v_vec, ru, rv, axial, bulge_fn=None, domain_name=None):
            ring = []
            dom = domain_name if domain_name else f'arm_{s}'
            for k in range(N_LIMB):
                ang = 2.0 * math.pi * (k / N_LIMB)
                cu = math.cos(ang)  # +1 frente/polegar, -1 costas/mindinho
                sv = math.sin(ang)  # +1 topo/dorsal, -1 baixo/axila/palma
                du = cu * ru
                dv = sv * rv
                dt = 0.0
                if bulge_fn is not None:
                    du, dv, dt = bulge_fn(k, cu, sv, du, dv)
                pt = center + u_vec * du + v_vec * dv + t_up * dt
                ring.append(mb.add_vert(
                    pt, domain=dom, side=int(sx), axial=axial, area='pele', radial_k=k
                ))
            return ring

        len_up = (el - sh).length
        len_lo = (wr - el).length

        arm_rings = [cava_in_ring]

        # 6 anéis contínuos no ombro/deltoide: topo do deltoide SEMPRE igual ou abaixo
        # do acrômio (z <= 1,584), descendo em curva arredondada com volume lateral!
        v_vert = Vector((0.0, 0.0, 1.0))
        u_vert = Vector((0.0, -1.0, 0.0))
        shoulder_specs = [
            # (center_pt, blend_frame, d_axial, ru, rv, cap_round)
            (Vector((0.200 * sx, 0.009, 1.500)), 0.14, -0.028, 0.064, 0.075, 0.000),  # saída da cava
            (Vector((0.219 * sx, 0.010, 1.503)), 0.36, -0.006, 0.066, 0.070, 0.003),  # acrômio -> deltoide
            (sh + t_up * 0.026,                  0.58,  0.026, 0.066, 0.067, 0.004),  # cúpula lateral do deltoide
            (sh + t_up * 0.056,                  0.80,  0.056, 0.064, 0.064, 0.003),  # deltoide médio
            (sh + t_up * 0.088,                  0.94,  0.088, 0.060, 0.060, 0.001),  # deltoide inferior
            (sh + t_up * 0.120,                  1.00,  0.120, 0.058, 0.058, 0.000),  # inserção deltoide
        ]
        for c_pt, bf, d_sh, ru, rv, cap_r in shoulder_specs:
            u_cur = vlerp(u_vert, u_up, bf).normalized()
            v_cur = vlerp(v_vert, v_up, bf).normalized()

            def sh_bulge(k, cu, sv, du, dv, _cap=cap_r):
                # Volume suave nas faces anterior/posterior do deltoide, sem criar ponta em +Z.
                if sv > 0.0:
                    dv += _cap * (sv ** 1.5)
                return du, dv, 0.0

            arm_rings.append(make_arm_ring(c_pt, u_cur, v_cur, ru, rv, d_sh, sh_bulge))

        # Úmero com bíceps/tríceps atléticos mais cheios + 4 anéis no cotovelo.
        upper_specs = [
            (0.155, 0.059, 0.059, 0.011, 0.010),  # bíceps / tríceps superior
            (0.195, 0.059, 0.059, 0.012, 0.010),  # pico bíceps / tríceps
            (0.236, 0.055, 0.054, 0.007, 0.007),
            (0.270, 0.050, 0.049, 0.003, 0.003),
            # 4 anéis em volta do cotovelo (len_up = 0,320)
            (len_up - 0.034, 0.048, 0.046, 0.000, 0.004),
            (len_up - 0.011, 0.047, 0.045, -0.002, 0.007),  # olécrano atrás
            (len_up + 0.012, 0.048, 0.046, 0.001, 0.005),
            (len_up + 0.038, 0.052, 0.049, 0.006, 0.003),   # braquiorradial
        ]
        for d_s, ru, rv, bic, tri in upper_specs:
            if d_s <= len_up:
                c_pt = sh + t_up * d_s
                u_cur, v_cur = u_up, v_up
            else:
                d_lo = d_s - len_up
                t_blend = clamp(d_lo / 0.045, 0.0, 1.0)
                c_pt = el + t_lo * d_lo
                u_cur = vlerp(u_up, u_lo, t_blend).normalized()
                v_cur = vlerp(v_up, v_lo, t_blend).normalized()

            def u_bulge(k, cu, sv, du, dv, _bic=bic, _tri=tri):
                if cu > 0.0:
                    du += _bic * (cu ** 1.25)
                else:
                    du -= _tri * ((-cu) ** 1.25)
                return du, dv, 0.0

            arm_rings.append(make_arm_ring(c_pt, u_cur, v_cur, ru, rv, d_s, u_bulge))

        # Antebraço musculoso afinando proporcionalmente até o punho.
        forearm_specs = [
            (0.072, 0.053, 0.049),  # pico braquiorradial
            (0.114, 0.048, 0.044),
            (0.158, 0.042, 0.038),
            (0.202, 0.037, 0.033),
            (0.244, 0.034, 0.028),
            (len_lo, 0.035, 0.025),
        ]
        for d_lo, ru, rv in forearm_specs:
            c_pt = el + t_lo * d_lo
            t_b = smoothstep(len_lo - 0.05, len_lo, d_lo)
            u_cur = vlerp(u_lo, u_hd, t_b).normalized()
            v_cur = vlerp(v_lo, v_hd, t_b).normalized()
            arm_rings.append(make_arm_ring(c_pt, u_cur, v_cur, ru, rv, len_up + d_lo))

        # Liga todos os anéis do braço (da borda da cava até o punho).
        total_arm_len = len_up + len_lo
        for r_i in range(len(arm_rings) - 1):
            va = clamp(r_i / len(arm_rings), 0.05, 0.90)
            vb = clamp((r_i + 1) / len(arm_rings), 0.05, 0.90)
            uv_fn = make_island_ring_uv_fn('pele', va, vb)
            mb.bridge_rings(
                arm_rings[r_i], arm_rings[r_i + 1], 'pele',
                uv_fn=uv_fn, closed=True, flip=(sx > 0)
            )

        # -------------------------------------------------------------------
        # MÃO SOLDADA NO PUNHO (palma + polegar separado + 4 dedos com sulcos).
        # -------------------------------------------------------------------
        wrist_ring = arm_rings[-1]

        def make_hand_ring(d_hd, width_half, thick_half, finger_mode=False,
                           groove_depth=0.0, len_cascade=0.0, skip_k0=False):
            c_pt = wr + t_hd * d_hd
            ring = []
            u_table = [
                1.00, 0.78, 0.50, 0.22, -0.06, -0.34, -0.62, -0.84,
                -1.00, -0.84, -0.62, -0.34, -0.06, 0.22, 0.50, 0.78,
            ]
            finger_len = [
                -0.008, -0.003, -0.006, 0.008, -0.004, 0.000, -0.012, -0.018,
                -0.022, -0.018, -0.012, 0.000, -0.004, 0.008, -0.006, -0.003,
            ]
            for k in range(N_LIMB):
                if skip_k0 and k == 0:
                    # Vértice interno da abertura do polegar: não criar (evita vértice solto!).
                    ring.append(None)
                    continue
                pu = u_table[k]
                pv = 0.0 if k in (0, 8) else (1.0 if 1 <= k <= 7 else -1.0)
                t_thick = thick_half * (0.85 + 0.15 * (1.0 - pu * pu))
                if finger_mode and k in (2, 4, 6, 10, 12, 14):
                    t_thick *= (1.0 - groove_depth)
                if not finger_mode and k in (14, 15) and d_hd < 0.070:
                    t_thick *= 1.25

                dt = finger_len[k] * len_cascade if finger_mode else 0.0
                dv_curl = -0.014 * (len_cascade ** 1.4) * (1.0 - 0.15 * abs(pu)) if finger_mode else 0.0
                pt = (
                    c_pt
                    + u_hd * (pu * width_half)
                    + v_hd * (pv * t_thick + dv_curl)
                    + t_hd * dt
                )
                ring.append(mb.add_vert(
                    pt, domain=f'hand_{s}', side=int(sx), axial=total_arm_len + d_hd, area='pele'
                ))
            return ring

        palm_0 = make_hand_ring(0.026, 0.042, 0.019, finger_mode=False)
        palm_1 = make_hand_ring(0.058, 0.046, 0.017, finger_mode=False, skip_k0=True)
        palm_2 = make_hand_ring(0.094, 0.046, 0.015, finger_mode=True, groove_depth=0.14, len_cascade=0.15)
        fing_0 = make_hand_ring(0.125, 0.044, 0.012, finger_mode=True, groove_depth=0.42, len_cascade=0.55)
        fing_1 = make_hand_ring(0.155, 0.041, 0.010, finger_mode=True, groove_depth=0.50, len_cascade=0.85)
        fing_2 = make_hand_ring(0.180, 0.036, 0.0075, finger_mode=True, groove_depth=0.45, len_cascade=1.00)
        fing_tip = make_hand_ring(0.193, 0.031, 0.0040, finger_mode=True, groove_depth=0.30, len_cascade=1.05)

        hand_rings = [wrist_ring, palm_0, palm_1, palm_2, fing_0, fing_1, fing_2, fing_tip]
        thumb_omit_rows = {1, 2}
        thumb_omit_cols = {15, 0}

        for r_i in range(len(hand_rings) - 1):
            ra = hand_rings[r_i]
            rb = hand_rings[r_i + 1]
            va = 0.85 + 0.02 * r_i
            vb = 0.85 + 0.02 * (r_i + 1)
            uv_fn = make_island_ring_uv_fn('pele', va, vb)
            for k in range(N_LIMB):
                if r_i in thumb_omit_rows and k in thumb_omit_cols:
                    continue
                kn = (k + 1) % N_LIMB
                quad = (ra[k], ra[kn], rb[kn], rb[k]) if sx < 0 else (ra[kn], ra[k], rb[k], rb[kn])
                uvs = uv_fn(k, kn, N_LIMB, sx > 0)
                mb.add_face(quad, 'pele', uvs=uvs)

        tip = fing_tip
        for k in range(1, 7):
            p_a = 16 - k
            p_b = 16 - (k + 1)
            q = (tip[k], tip[k + 1], tip[p_b], tip[p_a])
            pts = q if sx < 0 else tuple(reversed(q))
            mb.add_face(pts, 'pele', uvs=[atlas_uv('pele', 0.5, 0.95)] * 4)
        t_rad = (tip[0], tip[1], tip[15]) if sx < 0 else (tip[1], tip[0], tip[15])
        t_uln = (tip[7], tip[8], tip[9]) if sx < 0 else (tip[8], tip[7], tip[9])
        mb.add_face(t_rad, 'pele', uvs=[atlas_uv('pele', 0.5, 0.95)] * 3)
        mb.add_face(t_uln, 'pele', uvs=[atlas_uv('pele', 0.5, 0.95)] * 3)

        # Polegar separado e soldado na palma (8 vértices x 4 faixas).
        thumb_base_loop = [
            palm_2[0], palm_2[1], palm_1[1], palm_0[1],
            palm_0[0], palm_0[15], palm_1[15], palm_2[15],
        ]
        tb_center = sum((v.co for v in thumb_base_loop), Vector((0, 0, 0))) / 8.0
        th_dir = (u_hd * 0.72 + t_hd * 0.58 - v_hd * 0.38).normalized()
        th_v = (v_hd - th_dir * v_hd.dot(th_dir)).normalized()
        th_u = (t_hd - th_dir * t_hd.dot(th_dir) - th_v * t_hd.dot(th_v)).normalized()

        thumb_specs = [
            (0.018, 0.0145, 0.0125,  0.000),
            (0.038, 0.0125, 0.0110, -0.003),
            (0.058, 0.0110, 0.0095, -0.007),
            (0.072, 0.0085, 0.0070, -0.011),
        ]
        prev_th = thumb_base_loop
        for t_idx, (dist, r_tu, r_tv, bend_p) in enumerate(thumb_specs):
            c_th = tb_center + th_dir * dist - v_hd * (-bend_p)
            cur_th = []
            for k in range(8):
                ang = 2.0 * math.pi * (k / 8.0)
                pt = c_th + th_u * (math.cos(ang) * r_tu) + th_v * (math.sin(ang) * r_tv)
                cur_th.append(mb.add_vert(
                    pt, domain=f'hand_{s}', side=int(sx), axial=total_arm_len + 0.07, area='pele'
                ))
            uv_fn = make_island_ring_uv_fn('pele', 0.86 + 0.02 * t_idx, 0.88 + 0.02 * t_idx)
            mb.bridge_rings(prev_th, cur_th, 'pele', uv_fn=uv_fn, closed=True, flip=(sx < 0))
            prev_th = cur_th

        for poly in (
            (prev_th[0], prev_th[1], prev_th[7]),
            (prev_th[1], prev_th[2], prev_th[6], prev_th[7]),
            (prev_th[2], prev_th[3], prev_th[5], prev_th[6]),
            (prev_th[3], prev_th[4], prev_th[5]),
        ):
            pts = poly if sx > 0 else tuple(reversed(poly))
            mb.add_face(pts, 'pele', uvs=[atlas_uv('pele', 0.5, 0.94)] * len(pts))

    # =======================================================================
    # 4. VIRILHA (SELA MANIFOLD) E PERNAS SOLDADAS À PELVE.
    # =======================================================================
    pelvis_bot = rings['pelvis_bot']

    m15 = mb.add_vert(Vector((0.0, -0.056, 0.892)), domain='crotch', side=0, axial=0.892, area='bermuda')
    m14 = mb.add_vert(Vector((0.0,  0.008, 0.882)), domain='crotch', side=0, axial=0.882, area='bermuda')
    m13 = mb.add_vert(Vector((0.0,  0.072, 0.896)), domain='crotch', side=0, axial=0.896, area='bermuda')

    def leg_cross_point(sx, col, cx, cy, z, rx, ry, kind='shorts', extra_leg=None):
        """Calcula ponto 3D de um anel de 16 colunas da perna."""
        if col <= 12:
            ang = math.radians(-18.0 + col * (216.0 / 12.0))  # 0->-18, 6->+90 (ext), 12->+198
        else:
            ang = math.radians(198.0 + (col - 12) * (144.0 / 4.0))  # 14->270 (interno)

        out_x = math.sin(ang)
        front_y = math.cos(ang)

        lx = out_x * rx
        ly = -front_y * ry

        if kind == 'shorts':
            hem_w = bump(z, 0.595, 0.085)
            drape = math.sin(ang * 4.0) * 0.0040 * hem_w
            lx += out_x * drape
            ly -= front_y * drape * 0.6

        elif kind == 'thigh':
            quad = bump(z, 0.720, 0.130)
            ham = bump(z, 0.750, 0.120)
            patella = bump(z, 0.525, 0.028)
            popliteal = bump(z, 0.525, 0.032)
            if front_y > 0.0:
                ly -= (0.011 * quad + 0.007 * patella) * (front_y ** 1.3)
            else:
                cb = -front_y
                ly += (0.008 * ham - 0.006 * popliteal) * (cb ** 1.3)
            if out_x > 0.0:
                lx += 0.005 * quad * (out_x ** 1.2)

        elif kind == 'shin':
            # Panturrilha contínua e suave (sem vinco horizontal atrás!).
            calf = bump(z, 0.372, 0.092)
            shin_crest = bump(z, 0.310, 0.120)
            if front_y < 0.0:
                cb = -front_y
                ly += 0.0155 * calf * (cb ** 1.15)
                if abs(out_x) > 1e-4:
                    lx += math.copysign(0.0055 * calf * (abs(out_x) ** 0.85), out_x)
            else:
                ly -= 0.003 * shin_crest * (front_y ** 2.0)

        elif kind == 'sock':
            achilles = bump(z, 0.190, 0.055)
            if front_y < 0.0:
                ly += 0.0035 * achilles * ((-front_y) ** 1.4)

        elif kind == 'shoe_upper' or kind == 'sole':
            # Tênis de basquete cano médio com antepé mais largo e biqueira arredondada.
            yf = extra_leg['y_front']
            yb = extra_leg['y_back']
            y_mid = 0.5 * (yf + yb)
            y_half = 0.5 * (yb - yf)

            # Superelipse na frente (front_y > 0) arredonda e alarga a biqueira!
            if front_y > 0.0:
                out_shaped = math.copysign(abs(out_x) ** 0.78, out_x) if abs(out_x) > 1e-6 else 0.0
                front_shaped = front_y ** 0.90
                w_mod = 1.0 + 0.14 * math.sin(front_y * math.pi * 0.68)
            else:
                out_shaped = out_x
                front_shaped = front_y
                w_mod = 0.84 + 0.16 * (1.0 + front_y)

            ly = (y_mid - cy) - front_shaped * y_half
            if out_x < 0.0:
                arch = bump(front_y, -0.18, 0.36)
                w_mod *= (1.0 - 0.09 * arch)
            lx = out_shaped * rx * w_mod

            if extra_leg.get('collar_wave', False):
                z += 0.011 * max(0.0, front_y) ** 2.0 + 0.007 * max(0.0, -front_y) ** 2.0

            lx_w = sx * lx
            toe_out = math.radians(4.5) * sx
            ct, st = math.cos(toe_out), math.sin(toe_out)
            rx_rot = lx_w * ct - ly * st
            ry_rot = lx_w * st + ly * ct
            return Vector((cx + rx_rot, cy + ry_rot, z))

        return Vector((cx + sx * lx, cy + ly, z))

    for s, sx in (('L', 1.0), ('R', -1.0)):
        hip = joints[f'hip_{s}']
        knee = joints[f'knee_{s}']
        ankle = joints[f'ankle_{s}']

        def leg_axis_xy(z):
            if z >= knee.z:
                t = clamp((hip.z - z) / (hip.z - knee.z), 0.0, 1.0)
                p = vlerp(hip, knee, t)
            else:
                t = clamp((knee.z - z) / (knee.z - ankle.z), 0.0, 1.0)
                p = vlerp(knee, ankle, t)
            return p.x, p.y

        # Anel inicial da perna na altura da virilha (alinhado ao quadril contínuo da bermuda!).
        cx0, cy0 = leg_axis_xy(0.895)
        leg_top = []
        for col in range(N_LIMB):
            pt = leg_cross_point(sx, col, cx0, cy0, 0.895, 0.091, 0.120, kind='shorts')
            if col == 0:
                pt = Vector((0.022 * sx, -0.110, 0.898))
            elif col == 12:
                pt = Vector((0.022 * sx,  0.116, 0.900))
            elif col == 15:
                pt = Vector((0.026 * sx, -0.056, 0.892))
            elif col == 14:
                pt = Vector((0.028 * sx,  0.008, 0.884))
            elif col == 13:
                pt = Vector((0.026 * sx,  0.070, 0.895))
            leg_top.append(mb.add_vert(
                pt, domain=f'leg_{s}', side=int(sx), axial=0.895, area='bermuda'
            ))

        va_p = clamp((0.895 - 0.572) / (1.042 - 0.572), 0.0, 1.0)
        vb_p = clamp((0.938 - 0.572) / (1.042 - 0.572), 0.0, 1.0)

        for k in range(12):
            if sx > 0:
                p_a = pelvis_bot[6 + k]
                p_b = pelvis_bot[6 + k + 1]
                quad = (leg_top[k], leg_top[k + 1], p_b, p_a)
            else:
                p_a = pelvis_bot[(6 - k) % N_TORSO]
                p_b = pelvis_bot[(6 - k - 1) % N_TORSO]
                quad = (leg_top[k + 1], leg_top[k], p_a, p_b)
            # UV contínua em escala física de y nos 4 vértices da emenda pelve->perna.
            uvs = [
                atlas_uv('bermuda', shorts_outer_u_from_y(v.co.y), va_p if v in (leg_top[k], leg_top[k + 1]) else vb_p)
                for v in quad
            ]
            mb.add_face(quad, 'bermuda', uvs=uvs)

        crotch_mid = [pelvis_bot[6], m15, m14, m13, pelvis_bot[18]]
        crotch_leg = [leg_top[0], leg_top[15], leg_top[14], leg_top[13], leg_top[12]]
        for k in range(4):
            if sx > 0:
                quad = (crotch_mid[k], crotch_leg[k], crotch_leg[k + 1], crotch_mid[k + 1])
            else:
                quad = (crotch_leg[k], crotch_mid[k], crotch_mid[k + 1], crotch_leg[k + 1])
            mb.add_face(quad, 'bermuda', uvs=[atlas_uv('bermuda', 0.10, 0.72)] * 4)

        # Bermuda larga contínua do quadril até a barra solta acima do joelho.
        shorts_specs = [
            (0.855, 0.094, 0.120),
            (0.810, 0.096, 0.120),
            (0.762, 0.098, 0.120),
            (0.714, 0.100, 0.121),
            (0.666, 0.102, 0.121),
            (0.618, 0.104, 0.121),
            (0.576, 0.105, 0.121),  # barra externa
            (0.572, 0.100, 0.116),  # espessura de 5 mm
            (0.588, 0.092, 0.104),  # forro interno subindo
            (0.618, 0.084, 0.090),  # encontro bermuda -> pele dentro da barra
        ]
        prev_ring = leg_top
        prev_z = 0.895
        for z_s, rx_s, ry_s in shorts_specs:
            cx, cy = leg_axis_xy(z_s)
            cur_ring = [
                mb.add_vert(
                    leg_cross_point(sx, col, cx, cy, z_s, rx_s, ry_s, kind='shorts'),
                    domain=f'leg_{s}', side=int(sx), axial=z_s, area='bermuda'
                )
                for col in range(N_LIMB)
            ]
            va = clamp((z_s - 0.572) / (1.042 - 0.572), 0.0, 1.0)
            vb = clamp((prev_z - 0.572) / (1.042 - 0.572), 0.0, 1.0)
            uv_fn = make_shorts_leg_uv_fn(prev_ring, cur_ring, vb, va)
            mb.bridge_rings(prev_ring, cur_ring, 'bermuda', uv_fn=uv_fn, closed=True, flip=(sx > 0))
            prev_ring = cur_ring
            prev_z = z_s

        # Coxa exposta, joelho (4 anéis), panturrilha suave, meia e tênis arredondado.
        lower_leg_specs = [
            (0.605, 0.079, 0.084, 'thigh', 'pele', None),
            (0.575, 0.074, 0.078, 'thigh', 'pele', None),
            (0.550, 0.068, 0.071, 'thigh', 'pele', None),
            (0.525, 0.064, 0.068, 'thigh', 'pele', None),
            (0.500, 0.061, 0.064, 'thigh', 'pele', None),
            (0.472, 0.059, 0.062, 'shin',  'pele', None),
            # Panturrilha com mais anéis para transição contínua ao tendão de Aquiles.
            (0.436, 0.062, 0.065, 'shin',  'pele', None),
            (0.402, 0.064, 0.067, 'shin',  'pele', None),
            (0.372, 0.064, 0.067, 'shin',  'pele', None),
            (0.342, 0.060, 0.063, 'shin',  'pele', None),
            (0.312, 0.055, 0.058, 'shin',  'pele', None),
            (0.284, 0.050, 0.053, 'shin',  'pele', None),
            (0.258, 0.046, 0.050, 'shin',  'pele', None),  # fronteira pele -> meia
            # Meia esportiva.
            (0.255, 0.048, 0.052, 'sock',  'meia', None),
            (0.220, 0.044, 0.049, 'sock',  'meia', None),
            (0.185, 0.042, 0.047, 'sock',  'meia', None),
            (0.150, 0.042, 0.048, 'sock',  'meia', None),  # fronteira meia -> tênis
            # Tênis de basquete cano médio (antepé mais largo e biqueira arredondada).
            (0.148, 0.049, 0.056, 'shoe_upper', 'tenis',
             {'y_front': -0.044, 'y_back': 0.066, 'collar_wave': True}),
            (0.132, 0.051, 0.060, 'shoe_upper', 'tenis',
             {'y_front': -0.058, 'y_back': 0.070, 'collar_wave': False}),
            (0.114, 0.053, 0.065, 'shoe_upper', 'tenis',
             {'y_front': -0.080, 'y_back': 0.074, 'collar_wave': False}),
            (0.095, 0.056, 0.074, 'shoe_upper', 'tenis',
             {'y_front': -0.112, 'y_back': 0.077, 'collar_wave': False}),
            (0.078, 0.059, 0.086, 'shoe_upper', 'tenis',
             {'y_front': -0.148, 'y_back': 0.079, 'collar_wave': False}),
            (0.063, 0.062, 0.098, 'shoe_upper', 'tenis',
             {'y_front': -0.180, 'y_back': 0.079, 'collar_wave': False}),
            (0.050, 0.064, 0.108, 'shoe_upper', 'tenis',
             {'y_front': -0.204, 'y_back': 0.078, 'collar_wave': False}),
            (0.040, 0.065, 0.115, 'shoe_upper', 'tenis',
             {'y_front': -0.217, 'y_back': 0.077, 'collar_wave': False}),
            (0.034, 0.065, 0.118, 'shoe_upper', 'tenis',
             {'y_front': -0.221, 'y_back': 0.077, 'collar_wave': False}),
            (0.031, 0.065, 0.119, 'shoe_upper', 'tenis',
             {'y_front': -0.223, 'y_back': 0.077, 'collar_wave': False}),  # fronteira tenis -> sola
            # Sola escura com ressalto lateral e base plana em z = 0.
            (0.028, 0.068, 0.122, 'sole', 'sola',
             {'y_front': -0.227, 'y_back': 0.081, 'collar_wave': False}),
            (0.014, 0.067, 0.121, 'sole', 'sola',
             {'y_front': -0.226, 'y_back': 0.080, 'collar_wave': False}),
            (0.002, 0.064, 0.117, 'sole', 'sola',
             {'y_front': -0.220, 'y_back': 0.075, 'collar_wave': False}),
            (0.000, 0.059, 0.111, 'sole', 'sola',
             {'y_front': -0.212, 'y_back': 0.069, 'collar_wave': False}),
        ]

        area_z_bounds = {
            'pele':  (0.258, 0.618),
            'meia':  (0.150, 0.258),
            'tenis': (0.031, 0.150),
            'sola':  (0.000, 0.031),
        }

        for z_l, rx_l, ry_l, kind, area, extra_leg in lower_leg_specs:
            cx, cy = leg_axis_xy(z_l)
            cur_ring = [
                mb.add_vert(
                    leg_cross_point(sx, col, cx, cy, z_l, rx_l, ry_l, kind=kind, extra_leg=extra_leg),
                    domain=f'leg_{s}', side=int(sx), axial=z_l, area=area
                )
                for col in range(N_LIMB)
            ]
            zlo, zhi = area_z_bounds[area]
            va = clamp((prev_z - zlo) / max(1e-4, zhi - zlo), 0.0, 1.0)
            vb = clamp((z_l - zlo) / max(1e-4, zhi - zlo), 0.0, 1.0)
            uv_fn = make_island_ring_uv_fn(area, va, vb)
            mb.bridge_rings(prev_ring, cur_ring, area, uv_fn=uv_fn, closed=True, flip=(sx > 0))
            prev_ring = cur_ring
            prev_z = z_l

        # Fecha a sola em z = 0,000.
        sole_edge = prev_ring
        sole_center = sum((v.co for v in sole_edge), Vector((0, 0, 0))) / N_LIMB
        sole_center.z = 0.0
        sole_mid_ring = [
            mb.add_vert(
                Vector((lerp(v.co.x, sole_center.x, 0.55), lerp(v.co.y, sole_center.y, 0.55), 0.0)),
                domain=f'leg_{s}', side=int(sx), axial=0.0, area='sola'
            )
            for v in sole_edge
        ]
        uv_sole = make_island_ring_uv_fn('sola', 0.1, 0.5)
        mb.bridge_rings(sole_edge, sole_mid_ring, 'sola', uv_fn=uv_sole, closed=True, flip=(sx > 0))

        sm = sole_mid_ring
        for k in range(1, 7):
            p_a = 16 - k
            p_b = 16 - (k + 1)
            q = (sm[k], sm[k + 1], sm[p_b], sm[p_a])
            pts = q if sx > 0 else tuple(reversed(q))
            mb.add_face(pts, 'sola', uvs=[atlas_uv('sola', 0.5, 0.5)] * 4)
        s_t1 = (sm[0], sm[1], sm[15]) if sx > 0 else (sm[1], sm[0], sm[15])
        s_t2 = (sm[7], sm[8], sm[9]) if sx > 0 else (sm[8], sm[7], sm[9])
        mb.add_face(s_t1, 'sola', uvs=[atlas_uv('sola', 0.5, 0.5)] * 3)
        mb.add_face(s_t2, 'sola', uvs=[atlas_uv('sola', 0.5, 0.5)] * 3)

    # =======================================================================
    # 5. NORMAIS, APLICAÇÃO DAS UVs E VALIDAÇÃO TOPOLÓGICA.
    # =======================================================================
    mb.bm.verts.ensure_lookup_table()
    mb.bm.edges.ensure_lookup_table()
    mb.bm.faces.ensure_lookup_table()

    bmesh.ops.recalc_face_normals(mb.bm, faces=mb.bm.faces)

    # Aplica UVs mapeadas por vértice (imune à inversão de winding por recalc_face_normals).
    for f in mb.bm.faces:
        vmap = mb.f_vert_uv.get(f)
        if vmap:
            for loop in f.loops:
                loop[mb.uv_layer].uv = vmap[loop.vert]
        else:
            area = mb.f_area.get(f, 'pele')
            for loop in f.loops:
                loop[mb.uv_layer].uv = atlas_uv(area, 0.5, 0.5)

    loose_verts = [v for v in mb.bm.verts if len(v.link_faces) == 0]
    open_edges = [e for e in mb.bm.edges if len(e.link_faces) != 2]
    degen_faces = [f for f in mb.bm.faces if f.calc_area() < 1e-9]

    if loose_verts:
        raise RuntimeError(f'Malha contém {len(loose_verts)} vértices soltos.')
    if open_edges:
        raise RuntimeError(f'Malha contém {len(open_edges)} arestas não-manifold/abertas.')
    if degen_faces:
        raise RuntimeError(f'Malha contém {len(degen_faces)} faces degeneradas.')

    mb.bm.verts.index_update()
    vert_meta_by_idx = {v.index: mb.v_meta[v] for v in mb.bm.verts}
    skull_normal_overrides = {
        v.index: (skull_lateral_normal(sx, v.co.y, v.co.z), blend)
        for v, (sx, blend) in skull_smooth_verts.items()
    }

    # Valida que nenhuma face da camisa cruza a costura UV e que todas respeitam o atlas.
    for f in mb.bm.faces:
        area = mb.f_area.get(f, 'pele')
        u0, v0, u1, v1 = UV_ATLAS[area]
        us = [loop[mb.uv_layer].uv.x for loop in f.loops]
        vs = [loop[mb.uv_layer].uv.y for loop in f.loops]
        if area == 'camisa' and (max(us) - min(us)) > 0.5:
            raise RuntimeError(f'Face da camisa atravessou a costura UV: u={us}')
        if min(us) < u0 - 1e-4 or max(us) > u1 + 1e-4 or min(vs) < v0 - 1e-4 or max(vs) > v1 + 1e-4:
            raise RuntimeError(f'Face fora do retângulo UV de {area}: u={us}, v={vs}')

    mesh = bpy.data.meshes.new('PlayerBodyMesh')
    mb.bm.to_mesh(mesh)
    mb.bm.free()

    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.update()

    # Align vertex normals on the ear skull opening (`loop0`), collar, and immediate
    # neighbors to the smooth analytic cranium surface to eliminate residual crease lines.
    if skull_normal_overrides and hasattr(mesh, 'normals_split_custom_set_from_vertices'):
        custom_normals = [v.normal.copy() for v in mesh.vertices]
        for v_idx, (target_n, blend) in skull_normal_overrides.items():
            custom_normals[v_idx] = vlerp(custom_normals[v_idx], target_n, blend).normalized()
        mesh.normals_split_custom_set_from_vertices(custom_normals)
        mesh.update()

    return mesh, vert_meta_by_idx


# ---------------------------------------------------------------------------
# Criação do esqueleto (19 ossos: 5 centrais + 7 por lado).
# ---------------------------------------------------------------------------
def build_armature(joints, scene):
    arm_data = bpy.data.armatures.new('PlayerRig')
    rig = bpy.data.objects.new('PlayerRig', arm_data)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')

    bone_defs = [
        ('hips',  'hips',  'spine',    None),
        ('spine', 'spine', 'chest',    'hips'),
        ('chest', 'chest', 'neck',     'spine'),
        ('neck',  'neck',  'head',     'chest'),
        ('head',  'head',  'head_top', 'neck'),
    ]
    for s in ('L', 'R'):
        bone_defs += [
            (f'clavicle_{s}', f'clavicle_{s}', f'shoulder_{s}', 'chest'),
            (f'upperarm_{s}', f'shoulder_{s}', f'elbow_{s}',    f'clavicle_{s}'),
            (f'forearm_{s}',  f'elbow_{s}',    f'wrist_{s}',    f'upperarm_{s}'),
            (f'hand_{s}',     f'wrist_{s}',    f'hand_tip_{s}', f'forearm_{s}'),
            (f'thigh_{s}',    f'hip_{s}',      f'knee_{s}',     'hips'),
            (f'shin_{s}',     f'knee_{s}',     f'ankle_{s}',    f'thigh_{s}'),
            (f'foot_{s}',     f'ankle_{s}',    f'toe_{s}',      f'shin_{s}'),
        ]

    for name, h_key, t_key, parent_name in bone_defs:
        b = arm_data.edit_bones.new(name)
        b.head = joints[h_key].copy()
        b.tail = joints[t_key].copy()
        b.roll = 0.0
        if parent_name:
            p = arm_data.edit_bones[parent_name]
            b.parent = p
            b.use_connect = (b.head - p.tail).length < 1e-4

    bpy.ops.object.mode_set(mode='OBJECT')
    return rig, arm_data


# ---------------------------------------------------------------------------
# Pesos analíticos por código (gradiente suave entre ossos vizinhos).
# ---------------------------------------------------------------------------
def compute_vertex_weights(co, meta, joints):
    """Retorna dicionário {osso: peso} normalizado com no máximo 4 influências."""
    dom = meta['domain']
    area = meta['area']
    z = co.z
    x = co.x
    w = {}

    if dom in ('torso', 'neck_head', 'cava_L', 'cava_R'):
        # Cadeia vertical: hips -> spine -> chest -> neck -> head.
        t_sp = smoothstep(1.055, 1.225, z)
        t_ch = smoothstep(1.220, 1.400, z)
        t_nk = smoothstep(1.590, 1.655, z)
        t_hd = smoothstep(1.685, 1.732, z)

        w['hips']  = (1.0 - t_sp)
        w['spine'] = t_sp * (1.0 - t_ch)
        w['chest'] = t_ch * (1.0 - t_nk)
        w['neck']  = t_nk * (1.0 - t_hd)
        w['head']  = t_hd

        # Tecido da regata e borda da cava:
        # - Abaixo de z = 1,505 (axila e costelas): ZERO peso de upperarm e clavícula
        #   (fica preso em chest/spine para nunca esticar nem virar aba ao levantar o braço!).
        # - Acima de z = 1,505 (alça do ombro e acrômio): acompanha suavemente clavicle_S.
        if z > 1.505 and z < 1.640 and abs(x) > 0.095:
            s = 'L' if x > 0.0 else 'R'
            lat = smoothstep(0.095, 0.185, abs(x))
            hi = smoothstep(1.505, 1.575, z)
            clav_pull = 0.58 * lat * hi
            for k in list(w.keys()):
                w[k] *= (1.0 - clav_pull)
            w[f'clavicle_{s}'] = clav_pull

        # Acoplamento suave na base da pelve com o quadril correspondente (sem cruzar X!).
        if z < 1.015 and abs(x) > 0.045:
            s = 'L' if x > 0.0 else 'R'
            thigh_pull = 0.24 * smoothstep(1.015, 0.938, z) * smoothstep(0.045, 0.145, abs(x))
            for k in list(w.keys()):
                w[k] *= (1.0 - thigh_pull)
            w[f'thigh_{s}'] = thigh_pull

    elif dom == 'crotch':
        w['hips'] = 1.0

    elif dom in ('leg_L', 'leg_R'):
        s = dom[-1]
        hip_z = joints[f'hip_{s}'].z
        knee_z = joints[f'knee_{s}'].z
        ankle_z = joints[f'ankle_{s}'].z

        outer_shift = 0.025 * smoothstep(0.02, 0.16, abs(x))
        t_thigh = smoothstep(hip_z + 0.010 + outer_shift, hip_z - 0.125 + outer_shift, z)

        if area == 'bermuda':
            t_shin = 0.06 * smoothstep(0.620, 0.570, z)
        else:
            t_shin = smoothstep(knee_z + 0.062, knee_z - 0.062, z)

        if area == 'sola' or (area == 'tenis' and co.y < -0.065):
            t_foot = 1.0
        else:
            t_foot = smoothstep(ankle_z + 0.048, ankle_z - 0.032, z)

        w['hips'] = 1.0 - t_thigh
        w[f'thigh_{s}'] = t_thigh * (1.0 - t_shin)
        w[f'shin_{s}'] = t_thigh * t_shin * (1.0 - t_foot)
        w[f'foot_{s}'] = t_thigh * t_shin * t_foot

    elif dom in ('arm_L', 'arm_R', 'hand_L', 'hand_R'):
        s = dom[-1]
        sh = joints[f'shoulder_{s}']
        el = joints[f'elbow_{s}']
        wr = joints[f'wrist_{s}']
        t_up = (el - sh).normalized()
        t_lo = (wr - el).normalized()
        len_up = (el - sh).length
        len_lo = (wr - el).length

        d_sh = (co - sh).dot(t_up)
        d_el = (co - el).dot(t_lo)
        d_wr = (co - wr).dot(t_lo)

        if dom.startswith('hand_'):
            t_hand = smoothstep(-0.022, 0.022, d_wr)
            w[f'forearm_{s}'] = 1.0 - t_hand
            w[f'hand_{s}'] = t_hand
        else:
            # Transição própria da pele no ombro e na axila:
            # - Na axila (z baixo, face inferior do braço): começa preso a chest junto à cava
            #   e transita suavemente para upperarm ao longo de 11 cm (evita pinça e aba!).
            # - No topo do deltoide (z alto): mistura clavicle -> upperarm de forma contínua.
            axilla_factor = smoothstep(1.525, 1.435, z)  # 1 na axila, 0 no topo do deltoide
            start_arm = lerp(-0.024, 0.004, axilla_factor)
            end_arm = lerp(0.088, 0.118, axilla_factor)
            t_arm = smoothstep(start_arm, end_arm, d_sh)

            # Fração de clavicle vs chest na raiz do braço: alta no topo, quase zero na axila.
            clav_share = smoothstep(1.455, 1.555, z) * 0.78

            d_along = d_sh if d_sh < len_up * 0.85 else (len_up + d_el)
            t_fore = smoothstep(len_up - 0.056, len_up + 0.056, d_along)
            t_hand = smoothstep(len_up + len_lo - 0.028, len_up + len_lo + 0.022, d_along)

            w_root = 1.0 - t_arm
            w['chest'] = w_root * (1.0 - clav_share)
            w[f'clavicle_{s}'] = w_root * clav_share
            w[f'upperarm_{s}'] = t_arm * (1.0 - t_fore)
            w[f'forearm_{s}'] = t_arm * t_fore * (1.0 - t_hand)
            w[f'hand_{s}'] = t_arm * t_fore * t_hand

    else:
        w['hips'] = 1.0

    items = [(k, v) for k, v in w.items() if v > 1e-4]
    if not items:
        items = [('hips', 1.0)]
    items.sort(key=lambda kv: kv[1], reverse=True)
    items = items[:4]
    total = sum(v for _, v in items)
    return {k: v / total for k, v in items}


def apply_weights(body_obj, rig_obj, vert_meta_by_idx, joints):
    vgroups = {}
    for bone in rig_obj.data.bones:
        vgroups[bone.name] = body_obj.vertex_groups.new(name=bone.name)

    mesh = body_obj.data
    for v in mesh.vertices:
        meta = vert_meta_by_idx[v.index]
        weights = compute_vertex_weights(v.co, meta, joints)
        for bname, weight in weights.items():
            vgroups[bname].add([v.index], weight, 'REPLACE')

    body_obj.parent = rig_obj
    arm_mod = body_obj.modifiers.new('Armature', 'ARMATURE')
    arm_mod.object = rig_obj
    arm_mod.use_vertex_groups = True


# ---------------------------------------------------------------------------
# Validação rigorosa do GLB gerado.
# ---------------------------------------------------------------------------
def validate_glb(glb_path):
    size_bytes = os.path.getsize(glb_path)
    if size_bytes > MAX_GLB_BYTES:
        raise RuntimeError(f'GLB excede {MAX_GLB_BYTES} bytes: {size_bytes} bytes.')

    with open(glb_path, 'rb') as fp:
        magic, version, length = struct.unpack('<4sII', fp.read(12))
        if magic != b'glTF' or version != 2:
            raise RuntimeError('Arquivo exportado não é um GLB v2 válido.')
        chunk_len, chunk_type = struct.unpack('<I4s', fp.read(8))
        if chunk_type != b'JSON':
            raise RuntimeError('Primeiro chunk do GLB não é JSON.')
        gltf = json.loads(fp.read(chunk_len).decode('utf-8'))

    meshes = gltf.get('meshes', [])
    materials = gltf.get('materials', [])
    skins = gltf.get('skins', [])
    images = gltf.get('images', [])
    animations = gltf.get('animations', [])
    exts = gltf.get('extensionsUsed', [])

    if len(meshes) != 1:
        raise RuntimeError(f'Esperado 1 mesh no GLB, encontrado {len(meshes)}.')
    prims = meshes[0].get('primitives', [])
    if len(prims) != 1:
        raise RuntimeError(f'Esperado 1 primitiva no GLB, encontrado {len(prims)}.')
    if len(materials) != 1:
        raise RuntimeError(f'Esperado 1 material no GLB, encontrado {len(materials)}.')
    if len(skins) != 1:
        raise RuntimeError(f'Esperado 1 esqueleto no GLB, encontrado {len(skins)}.')
    num_joints = len(skins[0].get('joints', []))
    if num_joints > MAX_BONES:
        raise RuntimeError(f'Esqueleto excede {MAX_BONES} ossos: {num_joints}.')
    if len(images) != 0:
        raise RuntimeError(f'GLB não deve conter imagens, encontrado {len(images)}.')
    if len(animations) != 0:
        raise RuntimeError(f'GLB não deve conter clipes de animação, encontrado {len(animations)}.')
    if 'KHR_draco_mesh_compression' in exts:
        raise RuntimeError('GLB não pode usar compressão Draco.')

    idx_acc = gltf['accessors'][prims[0]['indices']]
    glb_tris = idx_acc['count'] // 3
    if not (MIN_TRIS <= glb_tris <= MAX_TRIS):
        raise RuntimeError(f'Triângulos no GLB ({glb_tris}) fora do limite {MIN_TRIS}..{MAX_TRIS}.')

    has_extras = (
        ('uv_atlas' in meshes[0].get('extras', {}) and 'face_uv' in meshes[0].get('extras', {}))
        or any(
            'uv_atlas' in n.get('extras', {}) and 'face_uv' in n.get('extras', {})
            for n in gltf.get('nodes', [])
        )
    )
    if not has_extras:
        raise RuntimeError('Retângulos UV (`uv_atlas`) ou `face_uv` não encontrados em `extras` do GLB.')

    return {
        'size_bytes': size_bytes,
        'glb_tris': glb_tris,
        'joints': num_joints,
        'materials': len(materials),
    }


# ---------------------------------------------------------------------------
# Execução principal.
# ---------------------------------------------------------------------------
def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    joints = build_joints()
    mesh, vert_meta = build_body_mesh(joints)

    body = bpy.data.objects.new('PlayerBody', mesh)
    scene.collection.objects.link(body)

    mat = bpy.data.materials.new('PlayerAtlasMat')
    mat.use_nodes = True
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is not None:
        bsdf.inputs['Base Color'].default_value = (0.78, 0.78, 0.78, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.72
    body.data.materials.append(mat)

    atlas_prop = {k: list(v) for k, v in UV_ATLAS.items()}
    face_prop = {k: list(v) for k, v in FACE_UV.items()}
    body['uv_atlas'] = atlas_prop
    mesh['uv_atlas'] = atlas_prop
    body['face_uv'] = face_prop
    mesh['face_uv'] = face_prop

    rig, arm_data = build_armature(joints, scene)
    apply_weights(body, rig, vert_meta, joints)

    num_verts = len(mesh.vertices)
    num_tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    num_bones = len(arm_data.bones)
    num_mats = len(body.data.materials)

    if not (MIN_TRIS <= num_tris <= MAX_TRIS):
        raise RuntimeError(f'Contagem de triângulos ({num_tris}) fora de {MIN_TRIS}..{MAX_TRIS}.')
    if num_bones > MAX_BONES:
        raise RuntimeError(f'Número de ossos ({num_bones}) acima do máximo ({MAX_BONES}).')
    if num_mats != 1:
        raise RuntimeError(f'Esperado 1 material, encontrado {num_mats}.')

    xs = [v.co.x for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    min_z, max_z = min(zs), max(zs)
    mid_x = 0.5 * (min(xs) + max(xs))
    if abs(min_z) > 0.002:
        raise RuntimeError(f'Pés fora de z=0 (min_z={min_z:.4f}).')
    if abs(max_z - ALTURA_ALVO) > 0.015:
        raise RuntimeError(f'Altura fora do alvo 1,96 m (max_z={max_z:.4f}).')
    if abs(mid_x) > 0.002:
        raise RuntimeError(f'Malha não simétrica/centralizada em X (mid_x={mid_x:.4f}).')

    for v in mesh.vertices:
        n_g = len(v.groups)
        if n_g == 0 or n_g > 4:
            raise RuntimeError(f'Vértice {v.index} com {n_g} influências (permitido 1..4).')
        s_w = sum(g.weight for g in v.groups)
        if abs(s_w - 1.0) > 1e-4:
            raise RuntimeError(f'Vértice {v.index} com pesos não normalizados (soma={s_w:.5f}).')

    out_dir = os.path.dirname(os.path.abspath(OUT_PATH))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format='GLB',
        export_animations=False,
        export_skins=True,
        export_extras=True,
        export_draco_mesh_compression_enable=False,
        export_yup=True,
    )

    info = validate_glb(OUT_PATH)
    kb = info['size_bytes'] / 1024.0
    print(
        f'PLAYER_BODY: {num_verts} vertices, {num_tris} triangles (GLB: {info["glb_tris"]}), '
        f'{num_bones} bones, {num_mats} material, {info["size_bytes"]} bytes ({kb:.1f} KB) -> {OUT_PATH}'
    )


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERRO make_player_body: {exc}', file=sys.stderr)
        sys.exit(1)
