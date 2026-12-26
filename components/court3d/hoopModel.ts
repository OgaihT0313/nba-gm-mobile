import * as THREE from 'three';

import { loadGlb } from './glb';

/**
 * Shared session-scoped geometries extracted from assets/models/hoop.glb.
 *
 * Both baskets in Arena.tsx share these six BufferGeometry instances; they are
 * intentionally kept alive for the session and never disposed on Hoop3D unmount.
 */
export interface HoopModelGeometries {
  pad: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  steel: THREE.BufferGeometry;
  chrome: THREE.BufferGeometry;
  alum: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
}

const MESH_NAMES = ['pad', 'trim', 'steel', 'chrome', 'alum', 'rim'] as const;
type HoopMeshName = (typeof MESH_NAMES)[number];

const IDENTITY = new THREE.Matrix4();

function isHoopMeshName(name: string): name is HoopMeshName {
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

function extractHoopGeometries(scene: THREE.Object3D): HoopModelGeometries {
  scene.updateMatrixWorld(true);
  const found: Partial<Record<HoopMeshName, THREE.BufferGeometry>> = {};
  const extraGeos: THREE.BufferGeometry[] = [];

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const rawName = mesh.name || mesh.parent?.name || '';
    if (isHoopMeshName(rawName) && !found[rawName]) {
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

  // Never keep materials created by GLTFLoader; Hoop3D supplies its own team materials.
  disposeSceneMaterials(scene);
  for (const g of extraGeos) {
    g.dispose();
  }

  for (const name of MESH_NAMES) {
    if (!found[name]) {
      for (const keep of Object.values(found)) {
        keep?.dispose();
      }
      throw new Error(`hoop.glb missing required mesh "${name}"`);
    }
  }

  return found as HoopModelGeometries;
}

let cachedModel: HoopModelGeometries | null = null;
let inflight: Promise<HoopModelGeometries | null> | null = null;
let loadWarned = false;

/** Synchronous read of the session cache (null while loading or after failure). */
export function getCachedHoopModel(): HoopModelGeometries | null {
  return cachedModel;
}

/**
 * Loads assets/models/hoop.glb once per session. Concurrent mounts share the
 * in-flight promise. On failure, logs a single console.warn and resolves null
 * so Hoop3D stays cleanly on its procedural fallback.
 */
export function loadHoopModel(): Promise<HoopModelGeometries | null> {
  if (cachedModel) return Promise.resolve(cachedModel);
  if (!inflight) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../assets/models/hoop.glb') as number;
    inflight = loadGlb(mod)
      .then((gltf) => {
        const geos = extractHoopGeometries(gltf.scene);
        cachedModel = geos;
        return geos;
      })
      .catch((err: unknown) => {
        inflight = null;
        if (!loadWarned) {
          loadWarned = true;
          console.warn('[HoopModel] failed to load hoop.glb', err);
        }
        return null;
      });
  }
  return inflight;
}
