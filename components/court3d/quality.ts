/**
 * Adaptive 3D quality tiers so desktop/web gets full PBR + soft dynamic shadows +
 * 2-tier 360° stadium complexity while mid-range Android devices hold a locked
 * 60 fps. The game uses only `high` (see defaultQuality3D).
 */
export type Quality3D = 'ultra' | 'high' | 'low';

export interface QualityProfile {
  id: Quality3D;
  label: string;
  /** Use MeshStandardMaterial + envMap reflections across floor, hoops, arena. */
  pbr: boolean;
  /** Real-time PCFSoftShadowMap cast by players, ball, and stanchions onto hardwood. */
  shadows: boolean;
  shadowMapSize: number;
  /** Bake procedural PMREM arena cubemap for glossy hardwood & glass/metal reflections. */
  envMap: boolean;
  /** Attach tileable normalMap & roughnessMap to the maple floor. */
  floorMaps: boolean;
  /** Render upper-tier bowl, luxury suites, and mid-level LED ribbon. */
  upperBowl: boolean;
  /** Render overhead steel roof trusses, catwalks, and spotlight rigs. */
  roofTrusses: boolean;
  /** Build real 3D woven rope net geometry (otherwise alpha-tested lathe net). */
  wovenNet3D: boolean;
  /** Render seated bench players, standing coaches, VIP chairs, and TV cameras. */
  courtsideDetail: boolean;
  /** Native GLView render scale (web always renders at 1.0). */
  nativeRenderScale: number;
}

export const QUALITY_PROFILES: Record<Quality3D, QualityProfile> = {
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    pbr: true,
    shadows: true,
    shadowMapSize: 2048,
    envMap: true,
    floorMaps: true,
    upperBowl: true,
    roofTrusses: true,
    wovenNet3D: true,
    courtsideDetail: true,
    nativeRenderScale: 0.85,
  },
  high: {
    id: 'high',
    label: 'Alto',
    pbr: true,
    shadows: false,
    shadowMapSize: 1024,
    envMap: true,
    floorMaps: true,
    upperBowl: true,
    roofTrusses: true,
    wovenNet3D: true,
    courtsideDetail: true,
    nativeRenderScale: 0.72,
  },
  low: {
    id: 'low',
    label: 'Leve',
    pbr: false,
    shadows: false,
    shadowMapSize: 512,
    envMap: false,
    floorMaps: false,
    upperBowl: false,
    roofTrusses: false,
    wovenNet3D: false,
    courtsideDetail: false,
    nativeRenderScale: 0.65,
  },
};

/**
 * The 3D always runs on the middle tier ("Alto"), on the phone and on the web.
 * The in-game toggle between tiers was removed (user, 2026-12-12); the other
 * profiles stay defined for testing (pass `quality` to Court3D).
 */
export const defaultQuality3D = (): Quality3D => 'high';
