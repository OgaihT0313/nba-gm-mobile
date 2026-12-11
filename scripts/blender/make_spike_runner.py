"""Fase 0 do PLANO-3D-V2: um corpo de teste com esqueleto, gerado por script.

Não é o jogador final. Serve para provar o caminho inteiro sem baixar nada:
Blender por script -> malha contínua com esqueleto e áreas de material -> clipe
de corrida -> GLB -> three.js (web e Android).

Uso (Blender 5.x, sem janela):
  blender -b --factory-startup --python scripts/blender/make_spike_runner.py -- assets/models/spike-runner.glb

O corpo sai em metros (~1,98 m), de frente para +Y no Blender (-Z no glTF... o
exportador converte para Y-up), com 17 ossos e 4 materiais: pele, camisa,
bermuda e tênis. Cores lisas, sem imagem: no jogo a camisa recebe a textura do
time.
"""
import math
import sys

import bpy
from mathutils import Vector

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'spike-runner.glb'

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 30

# ---------------------------------------------------------------------------
# 1. Esqueleto de pontos (metros, Z para cima, frente = -Y).
# ---------------------------------------------------------------------------
J = {
    'pelvis': (0, 0, 1.02),
    'spine': (0, 0, 1.22),
    'chest': (0, 0, 1.42),
    'neck': (0, 0, 1.62),
    'head': (0, -0.01, 1.76),
    'head_top': (0, -0.01, 1.96),
}
for s, x in (('L', 1), ('R', -1)):
    J[f'shoulder_{s}'] = (0.21 * x, 0, 1.55)
    J[f'elbow_{s}'] = (0.30 * x, 0.02, 1.25)
    J[f'wrist_{s}'] = (0.36 * x, -0.02, 0.98)
    J[f'hand_{s}'] = (0.38 * x, -0.03, 0.86)
    J[f'hip_{s}'] = (0.11 * x, 0, 0.98)
    J[f'knee_{s}'] = (0.12 * x, -0.02, 0.55)
    J[f'ankle_{s}'] = (0.12 * x, 0.02, 0.09)
    J[f'toe_{s}'] = (0.12 * x, -0.17, 0.04)

EDGES = [
    ('pelvis', 'spine'), ('spine', 'chest'), ('chest', 'neck'), ('neck', 'head'), ('head', 'head_top'),
]
for s in 'LR':
    EDGES += [
        ('chest', f'shoulder_{s}'), (f'shoulder_{s}', f'elbow_{s}'), (f'elbow_{s}', f'wrist_{s}'),
        (f'wrist_{s}', f'hand_{s}'),
        ('pelvis', f'hip_{s}'), (f'hip_{s}', f'knee_{s}'), (f'knee_{s}', f'ankle_{s}'), (f'ankle_{s}', f'toe_{s}'),
    ]

# Raio da pele em cada ponto (x = largura, y = profundidade).
R = {
    'pelvis': (0.17, 0.12), 'spine': (0.15, 0.11), 'chest': (0.19, 0.13), 'neck': (0.065, 0.065),
    'head': (0.10, 0.11), 'head_top': (0.075, 0.085),
}
for s in 'LR':
    R.update({
        f'shoulder_{s}': (0.075, 0.075), f'elbow_{s}': (0.05, 0.05), f'wrist_{s}': (0.035, 0.03),
        f'hand_{s}': (0.045, 0.025), f'hip_{s}': (0.095, 0.095), f'knee_{s}': (0.06, 0.06),
        f'ankle_{s}': (0.045, 0.045), f'toe_{s}': (0.05, 0.035),
    })

names = list(J.keys())
idx = {n: i for i, n in enumerate(names)}
mesh = bpy.data.meshes.new('SpikeBody')
mesh.from_pydata([J[n] for n in names], [(idx[a], idx[b]) for a, b in EDGES], [])
body = bpy.data.objects.new('SpikeBody', mesh)
scene.collection.objects.link(body)
bpy.context.view_layer.objects.active = body
body.select_set(True)

skin = body.modifiers.new('Skin', 'SKIN')
skin.use_smooth_shade = True
for n, sv in zip(names, mesh.skin_vertices[0].data):
    sv.radius = R[n]
mesh.skin_vertices[0].data[idx['pelvis']].use_root = True
sub = body.modifiers.new('Sub', 'SUBSURF')
sub.levels = 2
sub.render_levels = 2
bpy.ops.object.modifier_apply(modifier='Skin')
bpy.ops.object.modifier_apply(modifier='Sub')

# ---------------------------------------------------------------------------
# 2. Materiais por área (pela altura e pela distância do eixo).
# ---------------------------------------------------------------------------
def mat(name, rgb):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1)
    bsdf.inputs['Roughness'].default_value = 0.8
    body.data.materials.append(m)
    return len(body.data.materials) - 1

M_SKIN = mat('skin', (0.55, 0.36, 0.24))
M_JERSEY = mat('jersey', (0.85, 0.85, 0.85))
M_SHORTS = mat('shorts', (0.2, 0.2, 0.6))
M_SHOES = mat('shoes', (0.05, 0.05, 0.05))

for poly in body.data.polygons:
    c = poly.center
    arm = abs(c.x) > 0.24
    if c.z < 0.13:
        poly.material_index = M_SHOES
    elif c.z < 0.62:
        poly.material_index = M_SKIN  # perna
    elif c.z < 1.10 and not arm:
        poly.material_index = M_SHORTS
    elif c.z < 1.60 and not (arm and c.z < 1.50):
        poly.material_index = M_JERSEY
    else:
        poly.material_index = M_SKIN  # braços, pescoço, cabeça

# ---------------------------------------------------------------------------
# 3. Armature com 17 ossos.
# ---------------------------------------------------------------------------
arm_data = bpy.data.armatures.new('SpikeRig')
rig = bpy.data.objects.new('SpikeRig', arm_data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')

BONES = [
    ('hips', 'pelvis', 'spine', None),
    ('spine', 'spine', 'chest', 'hips'),
    ('chest', 'chest', 'neck', 'spine'),
    ('neck', 'neck', 'head', 'chest'),
    ('head', 'head', 'head_top', 'neck'),
]
for s in 'LR':
    BONES += [
        (f'upperarm_{s}', f'shoulder_{s}', f'elbow_{s}', 'chest'),
        (f'forearm_{s}', f'elbow_{s}', f'wrist_{s}', f'upperarm_{s}'),
        (f'hand_{s}', f'wrist_{s}', f'hand_{s}', f'forearm_{s}'),
        (f'thigh_{s}', f'hip_{s}', f'knee_{s}', 'hips'),
        (f'shin_{s}', f'knee_{s}', f'ankle_{s}', f'thigh_{s}'),
        (f'foot_{s}', f'ankle_{s}', f'toe_{s}', f'shin_{s}'),
    ]
for name, head, tail, parent in BONES:
    b = arm_data.edit_bones.new(name)
    b.head = Vector(J[head])
    b.tail = Vector(J[tail])
    b.roll = 0
    if parent:
        b.parent = arm_data.edit_bones[parent]
        b.use_connect = (Vector(J[head]) - arm_data.edit_bones[parent].tail).length < 1e-4
bpy.ops.object.mode_set(mode='OBJECT')

# Pesos automáticos (bone heat).
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
rig.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE_AUTO')

# ---------------------------------------------------------------------------
# 4. Clipes: corrida (20 quadros) e parado (60 quadros).
# ---------------------------------------------------------------------------
def clip(name, frames, pose_at):
    action = bpy.data.actions.new(name)
    rig.animation_data_create()
    rig.animation_data.action = action
    for pb in rig.pose.bones:
        pb.rotation_mode = 'XYZ'
    for f in range(frames + 1):
        t = f / frames
        for pb in rig.pose.bones:
            pb.rotation_euler = (0, 0, 0)
            pb.location = (0, 0, 0)
        for bone, rot, loc in pose_at(t):
            pb = rig.pose.bones[bone]
            if rot is not None:
                pb.rotation_euler = rot
            if loc is not None:
                pb.location = loc
        for pb in rig.pose.bones:
            pb.keyframe_insert('rotation_euler', frame=f)
            if pb.name == 'hips':
                pb.keyframe_insert('location', frame=f)
    track = rig.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, 0, action)
    rig.animation_data.action = None


def run(t):
    a = math.sin(2 * math.pi * t)
    b = math.sin(2 * math.pi * t + math.pi / 2)
    bob = abs(math.sin(2 * math.pi * t))
    knee_l = max(0.0, -math.sin(2 * math.pi * t + 0.6))
    knee_r = max(0.0, math.sin(2 * math.pi * t + 0.6))
    return [
        ('hips', (0, 0, 0.12 * a), (0, 0.04 * bob, 0)),
        ('spine', (0.18, 0, -0.10 * a), None),
        ('thigh_L', (-0.75 * a, 0, 0), None),
        ('thigh_R', (0.75 * a, 0, 0), None),
        ('shin_L', (1.4 * knee_l + 0.15, 0, 0), None),
        ('shin_R', (1.4 * knee_r + 0.15, 0, 0), None),
        ('upperarm_L', (0.7 * a, 0, 0), None),
        ('upperarm_R', (-0.7 * a, 0, 0), None),
        ('forearm_L', (-1.2, 0, 0), None),
        ('forearm_R', (-1.2, 0, 0), None),
        ('head', (-0.12, 0, 0.1 * b), None),
    ]


def idle(t):
    br = math.sin(2 * math.pi * t)
    return [
        ('spine', (0.02 * br, 0, 0), None),
        ('chest', (0.02 * br, 0, 0), None),
        ('upperarm_L', (0, 0, -0.05 * br), None),
        ('upperarm_R', (0, 0, 0.05 * br), None),
        ('forearm_L', (-0.25, 0, 0), None),
        ('forearm_R', (-0.25, 0, 0), None),
    ]


clip('run', 20, run)
clip('idle', 60, idle)

# ---------------------------------------------------------------------------
# 5. Exporta o GLB (sem Draco: o React Native não tem o decodificador).
# ---------------------------------------------------------------------------
tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
print(f'SPIKE: {len(body.data.vertices)} vertices, {tris} triangles, {len(arm_data.bones)} bones,'
      f' {len(body.data.materials)} materials')

bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_animations=True,
    export_animation_mode='NLA_TRACKS',
    export_skins=True,
    export_draco_mesh_compression_enable=False,
    export_yup=True,
)
print('SPIKE: wrote', OUT)
