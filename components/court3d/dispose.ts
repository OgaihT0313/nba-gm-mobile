import { useEffect } from 'react';
import * as THREE from 'three';

/**
 * Frees the GPU side of what a scene piece built for itself: geometries,
 * materials and the textures those materials hold. Accepts an Object3D (walks
 * its meshes), a geometry, a material, a texture, or plain objects / arrays
 * of those (the `built` bundles the arena memoizes), up to three levels deep.
 *
 * Disposing in three.js only drops the GPU copy; something still in use is
 * uploaded again on its next draw, so an over-eager dispose costs an upload,
 * never a crash. Render-target textures (the env map) are left alone.
 */
const disposeMaterial = (m: THREE.Material) => {
  for (const v of Object.values(m)) {
    const t = v as THREE.Texture | null;
    if (t && t.isTexture && !(t as any).isRenderTargetTexture) t.dispose();
  }
  m.dispose();
};

const disposeOne = (v: unknown) => {
  if (!v || typeof v !== 'object') return;
  const o = v as any;
  if (o.isObject3D) {
    (o as THREE.Object3D).traverse((c: any) => {
      if (c.geometry?.isBufferGeometry) c.geometry.dispose();
      const mats = Array.isArray(c.material) ? c.material : c.material ? [c.material] : [];
      mats.forEach((m: THREE.Material) => disposeMaterial(m));
      if (c.isInstancedMesh || c.isSkinnedMesh) c.dispose?.();
    });
  } else if (o.isBufferGeometry) o.dispose();
  else if (o.isMaterial) disposeMaterial(o);
  else if (o.isTexture && !o.isRenderTargetTexture) o.dispose();
};

export const disposeAll = (value: unknown, depth = 0) => {
  if (!value || typeof value !== 'object' || depth > 2) return;
  const o = value as any;
  if (o.isObject3D || o.isBufferGeometry || o.isMaterial || o.isTexture) disposeOne(o);
  else if (Array.isArray(o) || Object.getPrototypeOf(o) === Object.prototype) {
    (Array.isArray(o) ? o : Object.values(o)).forEach((v) => disposeAll(v, depth + 1));
  }
};

/**
 * Disposes `value` when it is replaced (a memo rebuilt for a new quality tier,
 * team or label) and when the component unmounts.
 */
export const useDisposeOnChange = (value: unknown) => {
  useEffect(() => () => disposeAll(value), [value]);
};
