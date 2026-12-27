import * as THREE from 'three';

import { ERA_NOW, type EraArena } from './eraArena';

/**
 * Procedural NBA arena environment map baked once via PMREMGenerator.
 *
 * Gives every PBR surface in the stadium — varnished maple hardwood, tempered
 * glass backboards, chrome hydraulic pistons, brushed aluminum frames, orange
 * rims, and glass railings — authentic overhead spotlight & LED fascia
 * reflections without shipping external HDRI files.
 *
 * Returns the render target, not just its texture: the caller frees it with
 * `rt.dispose()`. Disposing only `rt.texture` leaves the GPU texture alive
 * (one 768x1024 leaked per rebuild).
 */
export function buildArenaEnvMap(
  gl: THREE.WebGLRenderer,
  primary: string,
  secondary: string,
  env: EraArena['env'] = ERA_NOW.env,
): THREE.WebGLRenderTarget | null {
  try {
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#07090f');

    // Arena ceiling shell (dark charcoal steel).
    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(120, 70, 90),
      new THREE.MeshBasicMaterial({ color: '#090c14', side: THREE.BackSide }),
    );
    shell.position.set(0, 20, 0);
    envScene.add(shell);

    // Warm maple floor bounce on the lower hemisphere so chrome/glass undersides stay rich.
    const floorBounce = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 76),
      new THREE.MeshBasicMaterial({ color: '#6b4726', side: THREE.DoubleSide }),
    );
    floorBounce.rotation.x = -Math.PI / 2;
    floorBounce.position.set(0, -14, 0);
    envScene.add(floorBounce);

    // Overhead NBA stadium floodlight banks (what reflects off the varnished maple).
    const bankMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(env.bankColor).multiplyScalar(env.bankBoost) });
    const coolBankMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(env.coolColor).multiplyScalar(env.coolBoost) });
    const bankGeo = new THREE.PlaneGeometry(11, 4.2);
    const stripGeo = new THREE.PlaneGeometry(24, 1.4);

    // Main court spotlight grid (6x3 banks).
    for (let ix = -2; ix <= 2; ix++) {
      for (const iz of [-18, 0, 18]) {
        const m = new THREE.Mesh(bankGeo, bankMat);
        m.position.set(ix * 20, 52, iz);
        m.rotation.x = Math.PI / 2;
        envScene.add(m);
      }
    }

    // Catwalk linear LED strips along the sidelines.
    for (const iz of [-34, 34]) {
      for (const ix of [-28, 0, 28]) {
        const m = new THREE.Mesh(stripGeo, coolBankMat);
        m.position.set(ix, 46, iz);
        m.rotation.x = Math.PI / 2;
        envScene.add(m);
      }
    }

    // Subtle team-colored horizon glow (softened in pre-LED eras).
    const pCol = new THREE.Color(primary).multiplyScalar(env.horizonPrimaryBoost);
    const sCol = new THREE.Color(secondary).multiplyScalar(env.horizonSecondaryBoost);
    const ribbonP = new THREE.MeshBasicMaterial({ color: pCol, side: THREE.DoubleSide });
    const ribbonS = new THREE.MeshBasicMaterial({ color: sCol, side: THREE.DoubleSide });
    const sideRibbon = new THREE.PlaneGeometry(112, 2.2);
    const endRibbon = new THREE.PlaneGeometry(82, 2.2);

    const rNorth = new THREE.Mesh(sideRibbon, ribbonP);
    rNorth.position.set(0, 10, -42);
    envScene.add(rNorth);

    const rSouth = new THREE.Mesh(sideRibbon, ribbonS);
    rSouth.position.set(0, 10, 42);
    rSouth.rotation.y = Math.PI;
    envScene.add(rSouth);

    const rEast = new THREE.Mesh(endRibbon, ribbonP);
    rEast.position.set(56, 10, 0);
    rEast.rotation.y = -Math.PI / 2;
    envScene.add(rEast);

    const rWest = new THREE.Mesh(endRibbon, ribbonS);
    rWest.position.set(-56, 10, 0);
    rWest.rotation.y = Math.PI / 2;
    envScene.add(rWest);

    const rt = pmrem.fromScene(envScene, 0.04, 0.1, 220);

    // Dispose temporary envScene geometries & materials.
    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    pmrem.dispose();
    return rt;
  } catch {
    return null;
  }
}
