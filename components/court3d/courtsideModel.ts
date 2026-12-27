import * as THREE from 'three';

import { loadGlb } from './glb';

/**
 * Shared session-scoped geometries extracted from assets/models/courtside.glb.
 *
 * Kept alive for the full session and never disposed on Arena/Courtside unmount
 * or team-color changes. Consumers must dispose their own materials and
 * InstancedMesh wrappers without disposing these shared BufferGeometry objects.
 */
export interface CourtsideModelGeometries {
  bench_chair: THREE.BufferGeometry;
  vip_chair: THREE.BufferGeometry;
  table_body: THREE.BufferGeometry;
  table_monitors?: THREE.BufferGeometry;
  /** Session-cached merge of table_body + table_monitors so modern eras stay at 1 draw call. */
  table_with_monitors: THREE.BufferGeometry;
  table_screens: THREE.BufferGeometry;
  tv_camera: THREE.BufferGeometry;
  tv_tally: THREE.BufferGeometry;
}

const MESH_NAMES = [
  'bench_chair',
  'vip_chair',
  'table_body',
  'table_screens',
  'tv_camera',
  'tv_tally',
] as const;

const OPTIONAL_MESH_NAMES = ['table_monitors'] as const;

type CourtsideMeshName = (typeof MESH_NAMES)[number] | (typeof OPTIONAL_MESH_NAMES)[number];

const COLORED_MESH_NAMES: readonly CourtsideMeshName[] = [
  'bench_chair',
  'vip_chair',
  'table_body',
  'table_monitors',
  'tv_camera',
];

const IDENTITY = new THREE.Matrix4();

function isCourtsideMeshName(name: string): name is CourtsideMeshName {
  return (
    (MESH_NAMES as readonly string[]).includes(name) ||
    (OPTIONAL_MESH_NAMES as readonly string[]).includes(name)
  );
}

function mergeColoredGeos(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const posA = a.getAttribute('position');
  const posB = b.getAttribute('position');
  const normA = a.getAttribute('normal');
  const normB = b.getAttribute('normal');
  const colA = a.getAttribute('color');
  const colB = b.getAttribute('color');
  const countA = posA.count;
  const countB = posB.count;
  const total = countA + countB;

  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);

  const copyVec3 = (
    src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
    dst: Float32Array,
    dstOffset: number,
  ) => {
    for (let i = 0; i < src.count; i++) {
      const o = (dstOffset + i) * 3;
      dst[o] = src.getX(i);
      dst[o + 1] = src.getY(i);
      dst[o + 2] = src.getZ(i);
    }
  };

  copyVec3(posA, pos, 0);
  copyVec3(posB, pos, countA);
  copyVec3(normA, norm, 0);
  copyVec3(normB, norm, countA);
  copyVec3(colA, col, 0);
  copyVec3(colB, col, countA);

  const idxA = a.getIndex();
  const idxB = b.getIndex();
  const idxCountA = idxA ? idxA.count : countA;
  const idxCountB = idxB ? idxB.count : countB;
  const IndexArr = total > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArr(idxCountA + idxCountB);
  for (let i = 0; i < idxCountA; i++) indices[i] = idxA ? idxA.getX(i) : i;
  for (let i = 0; i < idxCountB; i++) indices[idxCountA + i] = (idxB ? idxB.getX(i) : i) + countA;

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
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

function extractCourtsideGeometries(scene: THREE.Object3D): CourtsideModelGeometries {
  scene.updateMatrixWorld(true);
  const found: Partial<Record<CourtsideMeshName, THREE.BufferGeometry>> = {};
  const extraGeos: THREE.BufferGeometry[] = [];

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const rawName = mesh.name || mesh.parent?.name || '';
    if (isCourtsideMeshName(rawName) && !found[rawName]) {
      const geo = mesh.geometry;
      if (!mesh.matrixWorld.equals(IDENTITY)) {
        geo.applyMatrix4(mesh.matrixWorld);
      }
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
      geo.computeBoundingSphere();
      found[rawName] = geo;
    } else {
      extraGeos.push(mesh.geometry);
    }
  });

  // Discard GLTFLoader-created materials and any unexpected extra geometries.
  disposeSceneMaterials(scene);
  for (const g of extraGeos) {
    g.dispose();
  }

  for (const name of MESH_NAMES) {
    if (!found[name]) {
      for (const keep of Object.values(found)) {
        keep?.dispose();
      }
      throw new Error(`courtside.glb missing required mesh "${name}"`);
    }
  }

  for (const name of COLORED_MESH_NAMES) {
    const geo = found[name];
    if (geo && !geo.getAttribute('color')) {
      for (const keep of Object.values(found)) {
        keep?.dispose();
      }
      throw new Error(`courtside.glb mesh "${name}" missing required COLOR_0 attribute`);
    }
  }

  const tableBody = found.table_body!;
  const tableMonitors = found.table_monitors;
  const tableWithMonitors = tableMonitors ? mergeColoredGeos(tableBody, tableMonitors) : tableBody;

  return {
    bench_chair: found.bench_chair!,
    vip_chair: found.vip_chair!,
    table_body: tableBody,
    table_monitors: tableMonitors,
    table_with_monitors: tableWithMonitors,
    table_screens: found.table_screens!,
    tv_camera: found.tv_camera!,
    tv_tally: found.tv_tally!,
  };
}

let cachedModel: CourtsideModelGeometries | null = null;
let inflight: Promise<CourtsideModelGeometries | null> | null = null;
let loadWarned = false;

/** Synchronous read of the session cache (null while loading or after failure). */
export function getCachedCourtsideModel(): CourtsideModelGeometries | null {
  return cachedModel;
}

/**
 * Loads assets/models/courtside.glb once per session. Concurrent mounts share
 * the in-flight promise. On failure, logs a single console.warn and resolves
 * null so Courtside stays cleanly on its procedural fallback.
 */
export function loadCourtsideModel(): Promise<CourtsideModelGeometries | null> {
  if (cachedModel) return Promise.resolve(cachedModel);
  if (!inflight) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../assets/models/courtside.glb') as number;
    inflight = loadGlb(mod)
      .then((gltf) => {
        const geos = extractCourtsideGeometries(gltf.scene);
        cachedModel = geos;
        return geos;
      })
      .catch((err: unknown) => {
        if (!loadWarned) {
          loadWarned = true;
          console.warn('[CourtsideModel] failed to load courtside.glb', err);
        }
        return null;
      });
  }
  return inflight;
}
