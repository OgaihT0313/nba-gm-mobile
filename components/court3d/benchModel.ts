import * as THREE from 'three';

import { loadGlb } from './glb';

/**
 * Shared session-scoped morph geometries built from assets/models/bench.glb.
 *
 * Each geometry carries its base pose in `position`/`normal`, its part mask in
 * `color` (RGB vec3: R=skin, G=top, B=bottom, black=hair/shoes), and two
 * topology-identical alternate poses in `aPosB`/`aNormB` and `aPosC`/`aNormC`.
 * Kept alive for the full session: consumers must never dispose these base
 * BufferGeometry objects or their attributes.
 */
export interface BenchModelGeometries {
  playerGeo: THREE.BufferGeometry;
  coachGeo: THREE.BufferGeometry;
}

const MESH_NAMES = [
  'bench_player_sit',
  'bench_player_sit_back',
  'bench_player_up',
  'bench_coach_a',
  'bench_coach_b',
  'bench_coach_c',
] as const;

type BenchMeshName = (typeof MESH_NAMES)[number];

const IDENTITY = new THREE.Matrix4();

function isBenchMeshName(name: string): name is BenchMeshName {
  return (MESH_NAMES as readonly string[]).includes(name);
}

function disposeSceneMaterials(root: THREE.Object3D): void {
  const seen = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      if (!seen.has(m)) {
        seen.add(m);
        m.dispose();
      }
    }
  });
}

function cloneVec3Attr(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const count = attr.count;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    out[o] = attr.getX(i);
    out[o + 1] = attr.getY(i);
    out[o + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, 3);
}

function buildMorphGroup(
  label: string,
  base: THREE.BufferGeometry,
  poseB: THREE.BufferGeometry,
  poseC: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const posA = base.getAttribute('position');
  const posB = poseB.getAttribute('position');
  const posC = poseC.getAttribute('position');
  const normA = base.getAttribute('normal');
  const normB = poseB.getAttribute('normal');
  const normC = poseC.getAttribute('normal');
  const colA = base.getAttribute('color');

  if (!posA || !posB || !posC || !normA || !normB || !normC || !colA) {
    throw new Error(`bench.glb "${label}" missing position, normal, or COLOR_0 attribute`);
  }
  if (posA.count !== posB.count || posA.count !== posC.count) {
    throw new Error(
      `bench.glb "${label}" pose vertex count mismatch (${posA.count}, ${posB.count}, ${posC.count})`,
    );
  }
  const idxA = base.getIndex();
  const idxB = poseB.getIndex();
  const idxC = poseC.getIndex();
  if ((idxA?.count ?? 0) !== (idxB?.count ?? 0) || (idxA?.count ?? 0) !== (idxC?.count ?? 0)) {
    throw new Error(`bench.glb "${label}" pose index count mismatch`);
  }

  // Strip any unused UVs/tangents so vertex attribute locations stay strictly <= 13.
  base.deleteAttribute('uv');
  base.deleteAttribute('uv1');
  base.deleteAttribute('tangent');

  // Normalize COLOR_0 to a 3-component float mask (R=skin, G=top, B=bottom; alpha unused)
  // so MeshLambertMaterial with vertexColors=true always declares `vec3 color`.
  base.setAttribute('color', cloneVec3Attr(colA));
  base.setAttribute('aPosB', cloneVec3Attr(posB));
  base.setAttribute('aNormB', cloneVec3Attr(normB));
  base.setAttribute('aPosC', cloneVec3Attr(posC));
  base.setAttribute('aNormC', cloneVec3Attr(normC));
  base.computeBoundingSphere();

  poseB.dispose();
  poseC.dispose();
  return base;
}

function extractBenchGeometries(scene: THREE.Object3D): BenchModelGeometries {
  scene.updateMatrixWorld(true);
  const found: Partial<Record<BenchMeshName, THREE.BufferGeometry>> = {};
  const extraGeos: THREE.BufferGeometry[] = [];

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const rawName = mesh.name || mesh.parent?.name || '';
    if (isBenchMeshName(rawName) && !found[rawName]) {
      const geo = mesh.geometry;
      if (!mesh.matrixWorld.equals(IDENTITY)) {
        geo.applyMatrix4(mesh.matrixWorld);
      }
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
      found[rawName] = geo;
    } else {
      extraGeos.push(mesh.geometry);
    }
  });

  disposeSceneMaterials(scene);
  for (const g of extraGeos) g.dispose();

  for (const name of MESH_NAMES) {
    if (!found[name]) {
      for (const keep of Object.values(found)) keep?.dispose();
      throw new Error(`bench.glb missing required mesh "${name}"`);
    }
  }

  try {
    const playerGeo = buildMorphGroup(
      'bench_player',
      found.bench_player_sit!,
      found.bench_player_sit_back!,
      found.bench_player_up!,
    );
    const coachGeo = buildMorphGroup(
      'bench_coach',
      found.bench_coach_a!,
      found.bench_coach_b!,
      found.bench_coach_c!,
    );
    return { playerGeo, coachGeo };
  } catch (err) {
    for (const keep of Object.values(found)) keep?.dispose();
    throw err;
  }
}

let cachedModel: BenchModelGeometries | null = null;
let inflight: Promise<BenchModelGeometries | null> | null = null;
let loadWarned = false;

/** Synchronous read of the session cache (null while loading or after failure). */
export function getCachedBenchModel(): BenchModelGeometries | null {
  return cachedModel;
}

/**
 * Loads assets/models/bench.glb once per session. Concurrent mounts share the
 * in-flight promise. On failure, logs once and resolves null so Courtside
 * falls back to the procedural bench geometry.
 */
export function loadBenchModel(): Promise<BenchModelGeometries | null> {
  if (cachedModel) return Promise.resolve(cachedModel);
  if (!inflight) {
    let mod: number;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      mod = require('../../assets/models/bench.glb') as number;
    } catch (err: unknown) {
      if (!loadWarned) {
        loadWarned = true;
        console.warn('[BenchModel] bench.glb unavailable, using fallback', err);
      }
      return Promise.resolve(null);
    }
    inflight = loadGlb(mod)
      .then((gltf) => {
        const geos = extractBenchGeometries(gltf.scene);
        cachedModel = geos;
        return geos;
      })
      .catch((err: unknown) => {
        if (!loadWarned) {
          loadWarned = true;
          console.warn('[BenchModel] failed to load bench.glb', err);
        }
        return null;
      });
  }
  return inflight;
}
