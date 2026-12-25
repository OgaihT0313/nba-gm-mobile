"""Fase 1, passo 1 do PLANO-3D-V2: importa o GLB pronto e renderiza as imagens de aprovação.

Uso (Blender 5.3, sem janela):
  blender -b --factory-startup --python scripts/blender/render_player_body.py -- entrada.glb pasta_de_saida

Gera na hora um atlas de textura 2048x2048 em memória (camisa azul-escura com
número 23 na frente e costas, bermuda azul com faixa lateral contínua, pele
marrom média, rosto pintado com olhos/sobrancelhas/lábios a partir de `face_uv`,
meia branca, tênis branco com sola escura) e salva 11 PNGs 700x900 em EEVEE:
  - frente.png, lado.png, costas.png, tres_quartos.png
  - cabeca.png, rosto_frente.png, rosto_perfil.png (closes com iluminação suave)
  - malha.png, corrida.png, arremesso.png, defesa.png
"""
from array import array
import math
import os
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

# Atlas padrão (sobrescrito automaticamente por `extras.uv_atlas` do GLB).
DEFAULT_UV_ATLAS = {
    'camisa':  [0.00, 0.50, 1.00, 1.00],
    'bermuda': [0.01, 0.26, 0.32, 0.48],
    'pele':    [0.34, 0.26, 0.66, 0.48],
    'cabeca':  [0.68, 0.26, 0.99, 0.48],
    'meia':    [0.01, 0.01, 0.32, 0.23],
    'tenis':   [0.34, 0.01, 0.66, 0.23],
    'sola':    [0.68, 0.01, 0.99, 0.23],
}

# Posições padrão do rosto (sobrescritas por `extras.face_uv` do GLB).
DEFAULT_FACE_UV = {
    'eye_L':    [0.8532, 0.3641],
    'eye_R':    [0.8168, 0.3641],
    'brow_L':   [0.8508, 0.3844],
    'brow_R':   [0.8192, 0.3844],
    'mouth':    [0.8350, 0.3047],
    'uv_per_m': [0.5113, 0.8480],
}

IMG_W = 700
IMG_H = 900
ATLAS_SIZE = 2048


# ---------------------------------------------------------------------------
# Auxiliares de pintura em memória no atlas (linha 0 = base v=0; H-1 = topo v=1).
# ---------------------------------------------------------------------------
def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def smoothstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0)) if abs(e1 - e0) > 1e-8 else (1.0 if x >= e1 else 0.0)
    return t * t * (3.0 - 2.0 * t)


def fill_px_rect(buf, w, h, x0, y0, x1, y1, rgba):
    """Preenche um retângulo em pixels [x0..x1) x [y0..y1) usando fatiamento rápido."""
    ix0 = max(0, min(w, int(round(x0))))
    ix1 = max(0, min(w, int(round(x1))))
    iy0 = max(0, min(h, int(round(y0))))
    iy1 = max(0, min(h, int(round(y1))))
    if ix1 <= ix0 or iy1 <= iy0:
        return
    span = ix1 - ix0
    row_chunk = array('f', rgba) * span
    for y in range(iy0, iy1):
        start = (y * w + ix0) * 4
        buf[start:start + span * 4] = row_chunk


def fill_uv_rect(buf, w, h, u0, v0, u1, v1, rgba):
    """Preenche um retângulo em coordenadas UV [0..1]."""
    fill_px_rect(buf, w, h, u0 * w, v0 * h, u1 * w, v1 * h, rgba)


def fill_sub_rect(buf, w, h, rect, su0, sv0, su1, sv1, rgba):
    """Preenche um sub-retângulo relativo [0..1] dentro de uma ilha do atlas."""
    ru0, rv0, ru1, rv1 = rect
    u0 = ru0 + (ru1 - ru0) * su0
    u1 = ru0 + (ru1 - ru0) * su1
    v0 = rv0 + (rv1 - rv0) * sv0
    v1 = rv0 + (rv1 - rv0) * sv1
    fill_uv_rect(buf, w, h, u0, v0, u1, v1, rgba)


def paint_metric_patch(buf, w, h, u_c, v_c, rx_m, ry_m, su, sv, pixel_fn):
    """Pinta uma região localizada em metros (dx_m, dy_m) ao redor de (u_c, v_c)."""
    x0 = max(0, int(math.floor((u_c - rx_m * su) * w)))
    x1 = min(w, int(math.ceil((u_c + rx_m * su) * w)) + 1)
    y0 = max(0, int(math.floor((v_c - ry_m * sv) * h)))
    y1 = min(h, int(math.ceil((v_c + ry_m * sv) * h)) + 1)
    inv_w = 1.0 / w
    inv_h = 1.0 / h
    inv_su = 1.0 / max(1e-6, su)
    inv_sv = 1.0 / max(1e-6, sv)

    for py in range(y0, y1):
        v = (py + 0.5) * inv_h
        dy_m = (v - v_c) * inv_sv
        row_base = py * w * 4
        for px in range(x0, x1):
            u = (px + 0.5) * inv_w
            dx_m = (u - u_c) * inv_su
            res = pixel_fn(dx_m, dy_m)
            if res is None:
                continue
            r, g, b, a = res
            if a <= 0.0:
                continue
            idx = row_base + px * 4
            if a >= 1.0:
                buf[idx] = r
                buf[idx + 1] = g
                buf[idx + 2] = b
            else:
                inv_a = 1.0 - a
                buf[idx] = buf[idx] * inv_a + r * a
                buf[idx + 1] = buf[idx + 1] * inv_a + g * a
                buf[idx + 2] = buf[idx + 2] * inv_a + b * a


def paint_face_features(buf, w, h, face_uv):
    """Pinta olhos (esclera, íris, pupila), sobrancelhas e lábios discretos via `face_uv`."""
    su, sv = face_uv['uv_per_m']

    # 1. Olhos (esquerdo +X e direito -X) em proporção realista (~2,4 cm x 1,0 cm).
    for side_key, side_sign in (('eye_L', 1.0), ('eye_R', -1.0)):
        uc, vc = face_uv[side_key]

        def eye_pixel(dx, dy, _s=side_sign):
            # dx positivo aponta para o lado externo (+X no olho L, -X no olho R).
            lx = dx * _s
            # Abertura em amêndoa suave (canto externo levemente mais alto).
            ew = 0.0122
            if abs(lx) > ew * 1.45 or abs(dy) > 0.0105:
                return None
            t_x = clamp01(abs(lx) / ew)
            # Curva da pálpebra superior e inferior.
            arch = math.sqrt(max(0.0, 1.0 - t_x * t_x))
            y_top = 0.0048 * arch + 0.0005 * (lx / ew)
            y_bot = -0.0038 * arch + 0.0003 * (lx / ew)

            # Dentro da abertura do olho (esclera + íris + pupila).
            if abs(lx) < ew and y_bot <= dy <= y_top:
                # Distância suave até a borda da pálpebra para antialiasing.
                edge_d = min(y_top - dy, dy - y_bot)
                edge_a = smoothstep(0.0, 0.0007, edge_d)

                # Esclera off-white com sombra sutil sob a pálpebra superior e cantos.
                shade = 0.86 + 0.14 * smoothstep(y_top, y_top - 0.0022, dy)
                shade *= 0.88 + 0.12 * (1.0 - t_x * t_x)
                r, g, b = 0.89 * shade, 0.86 * shade, 0.83 * shade

                # Íris circular (diâmetro ~1,04 cm) e pupila central (~0,44 cm).
                r_c = math.hypot(dx, dy - 0.0003)
                r_iris = 0.0052
                r_pupil = 0.0022
                if r_c < r_iris + 0.0006:
                    iris_a = 1.0 - smoothstep(r_iris - 0.0005, r_iris + 0.0005, r_c)
                    # Anel limbal escuro na borda da íris e castanho médio no interior.
                    limbal = smoothstep(r_iris * 0.72, r_iris, r_c)
                    ir = 0.21 * (1.0 - 0.55 * limbal)
                    ig = 0.13 * (1.0 - 0.55 * limbal)
                    ib = 0.07 * (1.0 - 0.55 * limbal)
                    r = r * (1.0 - iris_a) + ir * iris_a
                    g = g * (1.0 - iris_a) + ig * iris_a
                    b = b * (1.0 - iris_a) + ib * iris_a

                if r_c < r_pupil + 0.0004:
                    pup_a = 1.0 - smoothstep(r_pupil - 0.0004, r_pupil + 0.0004, r_c)
                    r = r * (1.0 - pup_a) + 0.025 * pup_a
                    g = g * (1.0 - pup_a) + 0.022 * pup_a
                    b = b * (1.0 - pup_a) + 0.026 * pup_a

                # Brilho especular minúsculo na íris/pupila (dá vida sem exagero).
                spec_d = math.hypot(dx + 0.0014, dy - 0.0014)
                if spec_d < 0.0012:
                    sp_a = (1.0 - smoothstep(0.0003, 0.0012, spec_d)) * 0.80
                    r = r * (1.0 - sp_a) + 0.96 * sp_a
                    g = g * (1.0 - sp_a) + 0.97 * sp_a
                    b = b * (1.0 - sp_a) + 0.98 * sp_a

                # Linha de cílios superior escurece suavemente a borda de cima.
                lash_a = (1.0 - smoothstep(0.0, 0.0011, y_top - dy)) * 0.72
                r = r * (1.0 - lash_a) + 0.07 * lash_a
                g = g * (1.0 - lash_a) + 0.05 * lash_a
                b = b * (1.0 - lash_a) + 0.04 * lash_a
                return (r, g, b, edge_a)

            # Fora da abertura: linha sutil de cílios superiores e dobra palpebral.
            if abs(lx) <= ew * 1.08:
                d_top = dy - y_top
                if 0.0 <= d_top <= 0.0016:
                    a = (1.0 - smoothstep(0.0, 0.0016, d_top)) * 0.65 * (1.0 - 0.4 * t_x)
                    return (0.09, 0.06, 0.04, a)
                # Sombra muito discreta na prega superior da pálpebra.
                d_crease = abs(dy - (y_top + 0.0036))
                if d_crease < 0.0016:
                    a = (1.0 - smoothstep(0.0, 0.0016, d_crease)) * 0.24 * arch
                    return (0.28, 0.16, 0.10, a)
                # Sombra leve sob a pálpebra inferior.
                d_bot = y_bot - dy
                if 0.0 <= d_bot <= 0.0018:
                    a = (1.0 - smoothstep(0.0, 0.0018, d_bot)) * 0.22 * arch
                    return (0.26, 0.15, 0.10, a)
            return None

        paint_metric_patch(buf, w, h, uc, vc, 0.020, 0.012, su, sv, eye_pixel)

    # 2. Sobrancelhas separadas e arqueadas (~3,6 cm cada, borda suave).
    for side_key, side_sign in (('brow_L', 1.0), ('brow_R', -1.0)):
        uc, vc = face_uv[side_key]

        def brow_pixel(dx, dy, _s=side_sign):
            # lx negativo = lado medial (perto do nariz); positivo = lado lateral (têmpora).
            lx = dx * _s
            bw_in = 0.0175
            bw_out = 0.0185
            if lx < -bw_in or lx > bw_out:
                return None
            # Posição normalizada s em [-1 (medial), +1 (lateral)].
            s_n = lx / bw_out if lx >= 0.0 else lx / bw_in
            # Arco natural: sobe suavemente até s=+0,35 e desce na cauda lateral.
            y_center = 0.0022 * math.exp(-((s_n - 0.30) / 0.55) ** 2) - 0.0020 * max(0.0, s_n - 0.40) ** 1.4
            # Mais espessa no lado medial (~3,8 mm) e mais fina na ponta lateral (~1,6 mm).
            half_h = 0.0030 * (1.0 - 0.45 * smoothstep(-0.3, 1.0, s_n))
            end_fade = (1.0 - smoothstep(0.72, 1.0, abs(s_n)))
            d_y = abs(dy - y_center)
            if d_y > half_h * 1.45:
                return None
            v_fade = 1.0 - smoothstep(half_h * 0.45, half_h * 1.35, d_y)
            alpha = 0.80 * v_fade * end_fade
            return (0.10, 0.07, 0.05, alpha)

        paint_metric_patch(buf, w, h, uc, vc, 0.022, 0.010, su, sv, brow_pixel)

    # 3. Lábios discretos e naturais centrados em `mouth` (~4,8 cm de largura).
    um, vm = face_uv['mouth']

    def mouth_pixel(dx, dy):
        mw = 0.0240  # meia largura = 2,4 cm -> 4,8 cm total
        ax = abs(dx)
        if ax > mw * 1.15 or abs(dy) > 0.011:
            return None
        t = clamp01(ax / mw)
        taper = math.sqrt(max(0.0, 1.0 - t * t))
        # Arco de Cupido sutil no lábio superior e curva suave no inferior.
        cupid = 0.0008 * math.exp(-((ax - 0.0045) / 0.0040) ** 2) - 0.0006 * math.exp(-(ax / 0.0032) ** 2)
        y_up = (0.0052 * taper + cupid) * (1.0 - 0.20 * t)
        y_lo = -0.0064 * (taper ** 1.05)
        y_part = 0.0004 * (t * t)  # cantos levemente elevados/neutros

        # Linha central da boca (divisão dos lábios + cantos suaves).
        d_line = abs(dy - y_part)
        if d_line < 0.0012 and ax < mw * 1.04:
            la = (1.0 - smoothstep(0.0002, 0.0012, d_line)) * 0.62 * (1.0 - 0.35 * t)
            return (0.20, 0.10, 0.08, la)

        # Lábio superior (tom terracota-marrom ligeiramente mais escuro que o inferior).
        if y_part <= dy <= y_up + 0.0014 and ax < mw:
            edge = 1.0 - smoothstep(y_up - 0.0010, y_up + 0.0014, dy)
            side = 1.0 - smoothstep(0.75, 1.0, t)
            return (0.37, 0.20, 0.15, 0.68 * edge * side)

        # Lábio inferior (tom natural quente e discreto).
        if y_lo - 0.0016 <= dy <= y_part and ax < mw * 0.96:
            edge = 1.0 - smoothstep(-y_lo - 0.0012, -y_lo + 0.0016, -dy)
            side = 1.0 - smoothstep(0.72, 0.96, t)
            return (0.43, 0.24, 0.18, 0.62 * edge * side)

        return None

    paint_metric_patch(buf, w, h, um, vm, 0.030, 0.013, su, sv, mouth_pixel)


def draw_digit_rects(buf, w, h, digit, u0, v0, du, dv, rgba):
    """Desenha os dígitos '2' ou '3' com retângulos nítidos (v cresce para cima)."""
    if digit == '2':
        rects = [
            (0.00, 0.80, 1.00, 1.00),
            (0.74, 0.42, 1.00, 1.00),
            (0.00, 0.42, 1.00, 0.60),
            (0.00, 0.00, 0.26, 0.58),
            (0.00, 0.00, 1.00, 0.20),
        ]
    elif digit == '3':
        rects = [
            (0.00, 0.80, 1.00, 1.00),
            (0.16, 0.42, 1.00, 0.60),
            (0.00, 0.00, 1.00, 0.20),
            (0.74, 0.00, 1.00, 1.00),
        ]
    else:
        return

    for rx0, ry0, rx1, ry1 in rects:
        fill_uv_rect(
            buf, w, h,
            u0 + du * rx0, v0 + dv * ry0,
            u0 + du * rx1, v0 + dv * ry1,
            rgba,
        )


def build_approval_atlas(uv_atlas, face_uv):
    """Cria a textura de atlas 2048x2048 em memória conforme a especificação de aprovação."""
    w = h = ATLAS_SIZE
    skin_rgba = (0.54, 0.34, 0.21, 1.0)
    navy_rgba = (0.07, 0.14, 0.34, 1.0)
    navy_rib = (0.055, 0.115, 0.29, 1.0)
    shorts_blue = (0.09, 0.18, 0.42, 1.0)
    gold_rgba = (0.92, 0.72, 0.18, 1.0)
    white_rgba = (0.94, 0.94, 0.93, 1.0)
    sock_white = (0.93, 0.93, 0.91, 1.0)
    shoe_white = (0.95, 0.95, 0.94, 1.0)
    sole_dark = (0.07, 0.07, 0.09, 1.0)

    buf = array('f', skin_rgba) * (w * h)

    # 1. Camisa (u 0..1, v 0,5..1): azul-escura com acabamento, laterais e número 23.
    jersey_rect = uv_atlas['camisa']
    fill_sub_rect(buf, w, h, jersey_rect, 0.0, 0.0, 1.0, 1.0, navy_rgba)
    for row_i in range(0, 48):
        sv = row_i / 48.0
        fill_sub_rect(buf, w, h, jersey_rect, 0.0, sv, 1.0, sv + 0.005, navy_rib)
    for u_side in (0.0, 0.5, 1.0):
        fill_sub_rect(buf, w, h, jersey_rect, u_side - 0.024, 0.05, u_side + 0.024, 0.95, gold_rgba)
        fill_sub_rect(buf, w, h, jersey_rect, u_side - 0.012, 0.05, u_side + 0.012, 0.95, white_rgba)
    fill_sub_rect(buf, w, h, jersey_rect, 0.0, 0.00, 1.0, 0.055, gold_rgba)
    fill_sub_rect(buf, w, h, jersey_rect, 0.0, 0.015, 1.0, 0.040, white_rgba)
    fill_sub_rect(buf, w, h, jersey_rect, 0.0, 0.91, 1.0, 1.00, gold_rgba)
    fill_sub_rect(buf, w, h, jersey_rect, 0.0, 0.935, 1.0, 0.975, white_rgba)

    ju0, jv0, ju1, jv1 = jersey_rect
    j_h = jv1 - jv0
    for u_center in (0.25, 0.75):
        du_digit = 0.068
        du_gap = 0.020
        dv_digit = 0.44 * j_h
        v_bot = jv0 + 0.28 * j_h
        u_two = u_center - du_digit - 0.5 * du_gap
        u_three = u_center + 0.5 * du_gap

        pad_u = 0.006
        pad_v = 0.010 * j_h
        draw_digit_rects(buf, w, h, '2', u_two - pad_u, v_bot - pad_v,
                         du_digit + 2 * pad_u, dv_digit + 2 * pad_v, gold_rgba)
        draw_digit_rects(buf, w, h, '3', u_three - pad_u, v_bot - pad_v,
                         du_digit + 2 * pad_u, dv_digit + 2 * pad_v, gold_rgba)
        draw_digit_rects(buf, w, h, '2', u_two, v_bot, du_digit, dv_digit, white_rgba)
        draw_digit_rects(buf, w, h, '3', u_three, v_bot, du_digit, dv_digit, white_rgba)

    # 2. Bermuda azul com cós dourado e faixa lateral contínua centrada em u_local=0,50.
    b_rect = uv_atlas['bermuda']
    fill_sub_rect(buf, w, h, b_rect, 0.0, 0.0, 1.0, 1.0, shorts_blue)
    fill_sub_rect(buf, w, h, b_rect, 0.43, 0.0, 0.57, 1.0, white_rgba)
    fill_sub_rect(buf, w, h, b_rect, 0.465, 0.0, 0.535, 1.0, gold_rgba)
    fill_sub_rect(buf, w, h, b_rect, 0.0, 0.90, 1.0, 1.0, gold_rgba)
    fill_sub_rect(buf, w, h, b_rect, 0.0, 0.00, 1.0, 0.06, white_rgba)

    # 3. Pele e cabeça (base marrom média + pintura facial pelas coordenadas de `face_uv`).
    fill_sub_rect(buf, w, h, uv_atlas['pele'], 0.0, 0.0, 1.0, 1.0, skin_rgba)
    fill_sub_rect(buf, w, h, uv_atlas['cabeca'], 0.0, 0.0, 1.0, 1.0, skin_rgba)
    paint_face_features(buf, w, h, face_uv)

    # 4. Meia branca com listra esportiva discreta no topo.
    m_rect = uv_atlas['meia']
    fill_sub_rect(buf, w, h, m_rect, 0.0, 0.0, 1.0, 1.0, sock_white)
    fill_sub_rect(buf, w, h, m_rect, 0.0, 0.80, 1.0, 0.86, navy_rgba)
    fill_sub_rect(buf, w, h, m_rect, 0.0, 0.90, 1.0, 0.94, gold_rgba)

    # 5. Tênis branco com detalhe azul no colarinho.
    t_rect = uv_atlas['tenis']
    fill_sub_rect(buf, w, h, t_rect, 0.0, 0.0, 1.0, 1.0, shoe_white)
    fill_sub_rect(buf, w, h, t_rect, 0.0, 0.86, 1.0, 1.00, navy_rgba)

    # 6. Sola escura.
    fill_sub_rect(buf, w, h, uv_atlas['sola'], 0.0, 0.0, 1.0, 1.0, sole_dark)

    img = bpy.data.images.new('ApprovalAtlas', width=w, height=h, alpha=False)
    img.colorspace_settings.name = 'sRGB'
    img.pixels.foreach_set(buf)
    img.pack()
    return img


# ---------------------------------------------------------------------------
# Configuração da cena: EEVEE rápido, fundo cinza neutro e luz de três pontos.
# ---------------------------------------------------------------------------
def configure_scene(scene):
    engines = {item.identifier for item in scene.render.bl_rna.properties['engine'].enum_items}
    if 'BLENDER_EEVEE' in engines:
        scene.render.engine = 'BLENDER_EEVEE'
    elif 'BLENDER_EEVEE_NEXT' in engines:
        scene.render.engine = 'BLENDER_EEVEE_NEXT'

    if hasattr(scene.eevee, 'taa_render_samples'):
        scene.eevee.taa_render_samples = 16
    if hasattr(scene.eevee, 'use_raytracing'):
        scene.eevee.use_raytracing = False

    scene.render.resolution_x = IMG_W
    scene.render.resolution_y = IMG_H
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'

    world = bpy.data.worlds.new('NeutralStudioWorld')
    scene.world = world
    if not world.use_nodes:
        world.use_nodes = True
    bg = next((n for n in world.node_tree.nodes if n.type == 'BACKGROUND'), None)
    if bg is not None:
        bg.inputs['Color'].default_value = (0.22, 0.22, 0.22, 1.0)
        bg.inputs['Strength'].default_value = 0.85

    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0.0, 0.0, -0.0005))
    floor = bpy.context.active_object
    floor.name = 'StudioFloor'
    fmat = bpy.data.materials.new('FloorMat')
    fmat.use_nodes = True
    fbsdf = next((n for n in fmat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if fbsdf is not None:
        fbsdf.inputs['Base Color'].default_value = (0.24, 0.24, 0.25, 1.0)
        fbsdf.inputs['Roughness'].default_value = 0.92
    floor.data.materials.append(fmat)

    def add_area_light(name, loc, target, energy, size, color):
        ldata = bpy.data.lights.new(name=name, type='AREA')
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        scene.collection.objects.link(lobj)
        lobj.location = Vector(loc)
        direction = Vector(target) - lobj.location
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        return lobj

    key_light = add_area_light('KeyLight',  (2.2, -2.8, 3.0),  (0.0, 0.0, 1.10), 230.0, 1.6, (1.00, 0.97, 0.93))
    fill_light = add_area_light('FillLight', (-2.6, -2.0, 1.8), (0.0, 0.0, 1.00), 120.0, 2.2, (0.92, 0.96, 1.00))
    rim_light = add_area_light('RimLight',  (-0.5,  2.8, 2.7), (0.0, 0.0, 1.25), 160.0, 1.4, (1.00, 1.00, 1.00))

    cam_data = bpy.data.cameras.new('ApprovalCamera')
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = 'HORIZONTAL'
    cam_data.lens = 50.0
    cam = bpy.data.objects.new('ApprovalCamera', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam, (key_light, fill_light, rim_light)


def set_light(lobj, loc, target, energy, size):
    lobj.location = Vector(loc)
    lobj.rotation_euler = (Vector(target) - lobj.location).to_track_quat('-Z', 'Y').to_euler()
    lobj.data.energy = energy
    lobj.data.size = size


def aim_camera(cam, loc, target, lens=50.0):
    cam.data.lens = lens
    cam.location = Vector(loc)
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def render_to(scene, out_path):
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print('RENDER:', out_path)


# ---------------------------------------------------------------------------
# Poses calculadas em eixos do MUNDO (nunca presumindo eixos locais do osso).
# ---------------------------------------------------------------------------
def reset_pose(rig):
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.scale = Vector((1.0, 1.0, 1.0))
    bpy.context.view_layer.update()


def rotate_bone_world(rig, bone_name, axis_world, angle_deg):
    pb = rig.pose.bones.get(bone_name)
    if pb is None:
        return
    bpy.context.view_layer.update()
    m_world = (rig.matrix_world @ pb.matrix).to_3x3()
    r_world = Matrix.Rotation(math.radians(angle_deg), 3, Vector(axis_world).normalized())
    r_delta_local = m_world.inverted() @ r_world @ m_world
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = (pb.rotation_quaternion @ r_delta_local.to_quaternion()).normalized()
    bpy.context.view_layer.update()


def translate_bone_world(rig, bone_name, delta_world):
    pb = rig.pose.bones.get(bone_name)
    if pb is None:
        return
    bpy.context.view_layer.update()
    m_rest_world = (rig.matrix_world @ pb.bone.matrix_local).to_3x3()
    if pb.parent:
        m_parent_pose = (rig.matrix_world @ pb.parent.matrix).to_3x3()
        m_parent_rest = (rig.matrix_world @ pb.parent.bone.matrix_local).to_3x3()
        m_space = m_parent_pose @ m_parent_rest.inverted() @ m_rest_world
    else:
        m_space = m_rest_world
    pb.location += m_space.inverted() @ Vector(delta_world)
    bpy.context.view_layer.update()


def ground_mesh_to_z(rig, body, target_z=0.0):
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = body.evaluated_get(depsgraph)
    eval_mesh = eval_obj.to_mesh()
    try:
        mw = eval_obj.matrix_world
        min_z = min((mw @ v.co).z for v in eval_mesh.vertices)
    finally:
        eval_obj.to_mesh_clear()
    translate_bone_world(rig, 'hips', (0.0, 0.0, target_z - min_z))


def pose_corrida(rig, body):
    reset_pose(rig)
    rotate_bone_world(rig, 'hips',  (0, 0, 1),   8.0)
    rotate_bone_world(rig, 'hips',  (1, 0, 0),   6.0)
    rotate_bone_world(rig, 'spine', (1, 0, 0),   9.0)
    rotate_bone_world(rig, 'spine', (0, 0, 1),  -6.0)
    rotate_bone_world(rig, 'chest', (1, 0, 0),   6.0)
    rotate_bone_world(rig, 'chest', (0, 0, 1),  -8.0)
    rotate_bone_world(rig, 'neck',  (1, 0, 0),  -8.0)
    rotate_bone_world(rig, 'head',  (1, 0, 0),  -8.0)

    rotate_bone_world(rig, 'thigh_L', (1, 0, 0), -44.0)
    rotate_bone_world(rig, 'shin_L',  (1, 0, 0),  54.0)
    rotate_bone_world(rig, 'foot_L',  (1, 0, 0), -10.0)

    rotate_bone_world(rig, 'thigh_R', (1, 0, 0),  32.0)
    rotate_bone_world(rig, 'shin_R',  (1, 0, 0),  46.0)
    rotate_bone_world(rig, 'foot_R',  (1, 0, 0),  20.0)

    rotate_bone_world(rig, 'clavicle_L', (0, 1, 0),   4.0)
    rotate_bone_world(rig, 'upperarm_L', (0, 1, 0),  36.0)
    rotate_bone_world(rig, 'upperarm_L', (1, 0, 0),  28.0)
    rotate_bone_world(rig, 'forearm_L',  (1, 0, 0), -82.0)

    rotate_bone_world(rig, 'clavicle_R', (0, 1, 0),  -4.0)
    rotate_bone_world(rig, 'upperarm_R', (0, 1, 0), -36.0)
    rotate_bone_world(rig, 'upperarm_R', (1, 0, 0), -38.0)
    rotate_bone_world(rig, 'forearm_R',  (1, 0, 0), -88.0)

    ground_mesh_to_z(rig, body, 0.0)


def pose_arremesso(rig, body):
    reset_pose(rig)
    rotate_bone_world(rig, 'hips',  (0, 0, 1),   8.0)
    rotate_bone_world(rig, 'spine', (1, 0, 0),  -4.0)
    rotate_bone_world(rig, 'chest', (1, 0, 0),  -4.0)
    rotate_bone_world(rig, 'chest', (0, 0, 1),   6.0)
    rotate_bone_world(rig, 'neck',  (1, 0, 0),  -7.0)
    rotate_bone_world(rig, 'head',  (1, 0, 0),  -9.0)

    rotate_bone_world(rig, 'thigh_L', (1, 0, 0), -18.0)
    rotate_bone_world(rig, 'shin_L',  (1, 0, 0),  26.0)
    rotate_bone_world(rig, 'foot_L',  (1, 0, 0),  16.0)

    rotate_bone_world(rig, 'thigh_R', (1, 0, 0), -24.0)
    rotate_bone_world(rig, 'shin_R',  (1, 0, 0),  32.0)
    rotate_bone_world(rig, 'foot_R',  (1, 0, 0),  18.0)

    rotate_bone_world(rig, 'clavicle_R', (0, 1, 0),  26.0)
    rotate_bone_world(rig, 'clavicle_R', (1, 0, 0),   8.0)
    rotate_bone_world(rig, 'upperarm_R', (0, 1, 0),  96.0)
    rotate_bone_world(rig, 'upperarm_R', (1, 0, 0),  46.0)
    rotate_bone_world(rig, 'forearm_R',  (1, 0, 0), -76.0)
    rotate_bone_world(rig, 'hand_R',     (1, 0, 0), -34.0)

    rotate_bone_world(rig, 'clavicle_L', (0, 1, 0), -24.0)
    rotate_bone_world(rig, 'clavicle_L', (1, 0, 0),   8.0)
    rotate_bone_world(rig, 'upperarm_L', (0, 1, 0), -88.0)
    rotate_bone_world(rig, 'upperarm_L', (1, 0, 0),  40.0)
    rotate_bone_world(rig, 'forearm_L',  (0, 1, 0), -46.0)
    rotate_bone_world(rig, 'forearm_L',  (1, 0, 0), -34.0)

    ground_mesh_to_z(rig, body, 0.04)


def pose_defesa(rig, body):
    reset_pose(rig)
    rotate_bone_world(rig, 'hips',  (1, 0, 0),  14.0)
    rotate_bone_world(rig, 'spine', (1, 0, 0),  12.0)
    rotate_bone_world(rig, 'chest', (1, 0, 0),   8.0)
    rotate_bone_world(rig, 'neck',  (1, 0, 0), -14.0)
    rotate_bone_world(rig, 'head',  (1, 0, 0), -14.0)

    rotate_bone_world(rig, 'thigh_L', (0, 1, 0), -24.0)
    rotate_bone_world(rig, 'thigh_L', (1, 0, 0), -52.0)
    rotate_bone_world(rig, 'thigh_L', (0, 0, 1),  -8.0)
    rotate_bone_world(rig, 'shin_L',  (1, 0, 0),  64.0)
    rotate_bone_world(rig, 'foot_L',  (1, 0, 0), -12.0)

    rotate_bone_world(rig, 'thigh_R', (0, 1, 0),  24.0)
    rotate_bone_world(rig, 'thigh_R', (1, 0, 0), -52.0)
    rotate_bone_world(rig, 'thigh_R', (0, 0, 1),   8.0)
    rotate_bone_world(rig, 'shin_R',  (1, 0, 0),  64.0)
    rotate_bone_world(rig, 'foot_R',  (1, 0, 0), -12.0)

    rotate_bone_world(rig, 'clavicle_L', (0, 1, 0), -14.0)
    rotate_bone_world(rig, 'upperarm_L', (0, 1, 0), -24.0)
    rotate_bone_world(rig, 'upperarm_L', (0, 0, 1), -18.0)
    rotate_bone_world(rig, 'forearm_L',  (0, 0, 1), -24.0)
    rotate_bone_world(rig, 'forearm_L',  (0, 1, 0), -14.0)

    rotate_bone_world(rig, 'clavicle_R', (0, 1, 0),  14.0)
    rotate_bone_world(rig, 'upperarm_R', (0, 1, 0),  24.0)
    rotate_bone_world(rig, 'upperarm_R', (0, 0, 1),  18.0)
    rotate_bone_world(rig, 'forearm_R',  (0, 0, 1),  24.0)
    rotate_bone_world(rig, 'forearm_R',  (0, 1, 0),  14.0)

    ground_mesh_to_z(rig, body, 0.0)


# ---------------------------------------------------------------------------
# Execução principal.
# ---------------------------------------------------------------------------
def parse_args():
    if '--' not in sys.argv:
        raise RuntimeError(
            'Uso: blender -b --factory-startup --python scripts/blender/render_player_body.py '
            '-- entrada.glb pasta_de_saida'
        )
    args = sys.argv[sys.argv.index('--') + 1:]
    if len(args) < 2:
        raise RuntimeError('Informe entrada.glb e pasta_de_saida após "--".')
    return args[0], args[1]


def read_extra_dict(body, key, fallback):
    """Lê um dicionário gravado em `extras` do objeto ou da malha (com fallback)."""
    raw = body.get(key) or body.data.get(key)
    if raw is None:
        return {k: list(v) for k, v in fallback.items()}
    out = {}
    for k, default_val in fallback.items():
        if k in raw:
            out[k] = [float(v) for v in raw[k]]
        else:
            out[k] = list(default_val)
    return out


def apply_atlas_material(body, atlas_img):
    if not body.data.materials:
        mat = bpy.data.materials.new('ApprovalMat')
        body.data.materials.append(mat)
    mat = body.data.materials[0]
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        if out is None:
            out = nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = atlas_img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.68
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = 0.35


def main():
    in_glb, out_dir = parse_args()
    os.makedirs(out_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    bpy.ops.import_scene.gltf(filepath=in_glb)

    body = next((o for o in scene.objects if o.type == 'MESH'), None)
    rig = next((o for o in scene.objects if o.type == 'ARMATURE'), None)
    if body is None or rig is None:
        raise RuntimeError('GLB importado não contém malha e esqueleto.')

    body.data.polygons.foreach_set('use_smooth', [True] * len(body.data.polygons))
    body.data.update()

    uv_atlas = read_extra_dict(body, 'uv_atlas', DEFAULT_UV_ATLAS)
    face_uv = read_extra_dict(body, 'face_uv', DEFAULT_FACE_UV)
    atlas_img = build_approval_atlas(uv_atlas, face_uv)
    apply_atlas_material(body, atlas_img)

    cam, (key_light, fill_light, rim_light) = configure_scene(scene)

    def out(name):
        return os.path.join(out_dir, name)

    # -----------------------------------------------------------------------
    # 1. Vistas de corpo inteiro em pose de repouso (~85% da altura).
    # -----------------------------------------------------------------------
    reset_pose(rig)

    aim_camera(cam, (0.0, -2.52, 1.00), (0.0, 0.0, 0.98), lens=50.0)
    render_to(scene, out('frente.png'))

    aim_camera(cam, (2.45, 0.0, 1.00), (0.0, 0.0, 0.98), lens=50.0)
    render_to(scene, out('lado.png'))

    aim_camera(cam, (0.0, 2.52, 1.00), (0.0, 0.0, 0.98), lens=50.0)
    render_to(scene, out('costas.png'))

    aim_camera(cam, (1.78, -1.78, 1.05), (0.0, 0.0, 0.98), lens=50.0)
    render_to(scene, out('tres_quartos.png'))

    # -----------------------------------------------------------------------
    # 2. Closes do rosto (três quartos, frente e perfil) com iluminação suave:
    #    principal na frente e ao lado, preenchimento >= 50% e contraluz fraca.
    # -----------------------------------------------------------------------
    set_light(key_light,  (1.35, -1.95, 2.25), (0.0, -0.02, 1.82), 165.0, 1.4)
    set_light(fill_light, (-1.55, -1.80, 1.90), (0.0, -0.02, 1.82),  95.0, 1.8)
    set_light(rim_light,  (-0.40,  2.20, 2.35), (0.0,  0.00, 1.83),  55.0, 1.4)

    aim_camera(cam, (0.44, -0.69, 1.845), (0.0, -0.01, 1.825), lens=85.0)
    render_to(scene, out('cabeca.png'))

    aim_camera(cam, (0.00, -0.82, 1.835), (0.0, -0.01, 1.825), lens=85.0)
    render_to(scene, out('rosto_frente.png'))

    aim_camera(cam, (0.82, -0.01, 1.835), (0.0, -0.01, 1.825), lens=85.0)
    render_to(scene, out('rosto_perfil.png'))

    # Restaura iluminação padrão de estúdio para malha e poses.
    set_light(key_light,  (2.2, -2.8, 3.0),  (0.0, 0.0, 1.10), 230.0, 1.6)
    set_light(fill_light, (-2.6, -2.0, 1.8), (0.0, 0.0, 1.00), 120.0, 2.2)
    set_light(rim_light,  (-0.5,  2.8, 2.7), (0.0, 0.0, 1.25), 160.0, 1.4)

    # -----------------------------------------------------------------------
    # 3. Malha (três quartos com wireframe visível).
    # -----------------------------------------------------------------------
    wire_mat = bpy.data.materials.new('WireOverlayMat')
    wire_mat.use_nodes = True
    wbsdf = next((n for n in wire_mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if wbsdf is not None:
        wbsdf.inputs['Base Color'].default_value = (0.03, 0.03, 0.04, 1.0)
        wbsdf.inputs['Roughness'].default_value = 0.95
    body.data.materials.append(wire_mat)

    wf = body.modifiers.new('WireOverlay', 'WIREFRAME')
    wf.thickness = 0.0014
    wf.offset = 1.0
    wf.use_replace = False
    wf.use_even_offset = True
    wf.material_offset = 1

    aim_camera(cam, (1.78, -1.78, 1.05), (0.0, 0.0, 0.98), lens=50.0)
    render_to(scene, out('malha.png'))

    body.modifiers.remove(wf)
    body.data.materials.pop(index=1)

    # -----------------------------------------------------------------------
    # 4. Poses aplicadas aos ossos.
    # -----------------------------------------------------------------------
    pose_corrida(rig, body)
    aim_camera(cam, (1.92, -1.78, 1.04), (0.0, 0.0, 0.95), lens=50.0)
    render_to(scene, out('corrida.png'))

    pose_arremesso(rig, body)
    aim_camera(cam, (2.00, -2.18, 1.24), (0.0, 0.0, 1.21), lens=50.0)
    render_to(scene, out('arremesso.png'))

    pose_defesa(rig, body)
    aim_camera(cam, (0.95, -2.55, 0.95), (0.0, 0.0, 0.84), lens=50.0)
    render_to(scene, out('defesa.png'))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'ERRO render_player_body: {exc}', file=sys.stderr)
        sys.exit(1)
