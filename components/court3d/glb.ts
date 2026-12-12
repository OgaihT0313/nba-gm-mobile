import { Asset } from 'expo-asset';
import { Platform } from 'react-native';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Loads a bundled .glb (`require('…/x.glb')`) into three.js on every platform.
 *
 * The bytes are read here and handed to `GLTFLoader.parse`, instead of going
 * through `GLTFLoader.load` and the fetch/FileLoader polyfills of
 * @react-three/fiber/native: on Android, expo-asset copies the file to the
 * cache and expo-file-system reads it (`File.arrayBuffer`, SDK 57); on the web
 * it is a plain fetch. Models must not embed images (there is no Image or
 * Blob URL texture path on native): materials are flat colours, and the game
 * paints jerseys itself, as it does today.
 */
export async function loadGlb(moduleId: number): Promise<GLTF> {
  const asset = Asset.fromModule(moduleId);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  let bytes: ArrayBuffer;
  if (Platform.OS === 'web') {
    bytes = await fetch(uri).then((r) => {
      if (!r.ok) throw new Error(`glb ${r.status}`);
      return r.arrayBuffer();
    });
  } else {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    bytes = await new File(uri).arrayBuffer();
  }
  return new Promise<GLTF>((resolve, reject) => {
    new GLTFLoader().parse(bytes, '', resolve, (e) => reject(e instanceof Error ? e : new Error(String(e))));
  });
}

/** Triangles in a loaded model, for the budget checks. */
export const countTriangles = (root: THREE.Object3D) => {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  return n;
};
