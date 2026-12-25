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

type CourtsideMeshName = (typeof MESH_NAMES)[number];

const COLORED_MESH_NAMES: readonly CourtsideMeshName[] = [
  'bench_chair',
  'vip_chair',
  'table_body',
  'tv_camera',
];

const IDENTITY = new THREE.Matrix4();

function isCourtsideMeshName(name: string): name is CourtsideMeshName {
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
    if (!found[name]?.getAttribute('color')) {
      for (const keep of Object.values(found)) {
        keep?.dispose();
      }
      throw new Error(`courtside.glb mesh "${name}" missing required COLOR_0 attribute`);
    }
  }

  return found as CourtsideModelGeometries;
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
