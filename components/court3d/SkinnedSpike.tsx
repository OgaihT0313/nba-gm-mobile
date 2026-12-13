import { useFrame, useThree } from '@react-three/fiber/native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

import { countTriangles, loadGlb } from './glb';

/**
 * PLANO-3D-V2, Fase 0: the proof that a skinned glTF body loads and animates
 * inside the real scene, and what it costs next to the procedural rigs.
 *
 * On only where SPIKE_ENABLED is true: dev builds, or a test APK built from a
 * branch that flips it. Idle until asked, from the overlay button or the
 * console:
 *
 *   __court3dSpike = 10      // ten skinned runners circling the floor
 *   __court3dHideRigs = true // hide the procedural players meanwhile
 *   __court3dSpikeStatus     // { state, loadMs, triangles, bones, clips, error }
 *   __court3dSpikeFps        // { fps, p95, slow } over the last second
 *
 * The model is scripts/blender/make_spike_runner.py's output: a generic body,
 * not the game's player.
 */
export const SPIKE_ENABLED = __DEV__;

// The procedural player is ~6'5" (6.4 ft); the test body is 1.98 m tall and the
// court is in feet.
const SCALE = 6.4 / 1.98;
const RUNNERS = 10;

type Status = { state: 'idle' | 'loading' | 'ready' | 'error'; loadMs?: number; triangles?: number; bones?: number; clips?: string[]; error?: string };
type Fps = { fps: number; p95: number; slow: number };
const g = globalThis as any;
const setStatus = (s: Status) => { g.__court3dSpikeStatus = s; };

/** The procedural players' group: the parent of the rigs, found by the ring each rig carries. */
const findRigs = (scene: THREE.Scene): THREE.Object3D | null => {
  let found: THREE.Object3D | null = null;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!found && m.isMesh && m.geometry?.type === 'RingGeometry' && o.parent?.parent) found = o.parent.parent;
  });
  return found;
};

export default function SkinnedSpike({ pbr }: { pbr: boolean }) {
  const scene = useThree((s) => s.scene);
  const group = useMemo(() => new THREE.Group(), []);
  const source = useRef<{ scene: THREE.Object3D; clip: THREE.AnimationClip } | null>(null);
  const runners = useRef<{ obj: THREE.Object3D; mixer: THREE.AnimationMixer; r: number; phase: number; speed: number }[]>([]);
  const shown = useRef({ n: 0, pbr });
  const loading = useRef(false);
  const rigs = useRef<THREE.Object3D | null>(null);
  const frames = useRef({ last: 0, from: 0, gaps: [] as number[] });

  useEffect(() => {
    scene.add(group);
    setStatus({ state: 'idle' });
    return () => {
      scene.remove(group);
      runners.current.forEach((x) => x.mixer.stopAllAction());
      runners.current = [];
      if (rigs.current) rigs.current.visible = true;
    };
  }, [scene, group]);

  const rebuild = (n: number) => {
    // Clones share the source's geometry and materials; each has its own
    // skeleton (and bone texture) to free.
    runners.current.forEach((x) => {
      x.mixer.stopAllAction();
      group.remove(x.obj);
      x.obj.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.SkinnedMesh).skeleton.dispose(); });
    });
    runners.current = [];
    const src = source.current;
    if (!src) return;
    // Light tier: the same flat colours on Lambert, like the rest of that tier.
    const lambert = new Map<THREE.Material, THREE.Material>();
    for (let i = 0; i < n; i++) {
      const obj = cloneSkinned(src.scene);
      if (!pbr) {
        obj.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const from = m.material as THREE.MeshStandardMaterial;
          let to = lambert.get(from);
          if (!to) { to = new THREE.MeshLambertMaterial({ color: from.color }); lambert.set(from, to); }
          m.material = to;
        });
      }
      obj.scale.setScalar(SCALE);
      const mixer = new THREE.AnimationMixer(obj);
      const action = mixer.clipAction(src.clip);
      action.play();
      action.time = (i * 0.137) % src.clip.duration;
      group.add(obj);
      runners.current.push({ obj, mixer, r: 8 + (i % 5) * 4, phase: (i / Math.max(1, n)) * Math.PI * 2, speed: 14 + (i % 3) * 3 });
    }
  };

  useFrame((state, dt) => {
    // Frame pacing as the app sees it: gaps between rendered frames.
    const now = performance.now();
    const f = frames.current;
    if (f.last) f.gaps.push(now - f.last);
    f.last = now;
    if (!f.from) f.from = now;
    if (now - f.from >= 1000 && f.gaps.length) {
      const sorted = [...f.gaps].sort((a, b) => a - b);
      g.__court3dSpikeFps = {
        fps: Math.round((f.gaps.length * 1000) / (now - f.from)),
        p95: Math.round(sorted[Math.floor(sorted.length * 0.95)]),
        slow: Math.round((100 * f.gaps.filter((x) => x > 20).length) / f.gaps.length),
      } satisfies Fps;
      f.gaps = [];
      f.from = now;
    }

    const hide = !!g.__court3dHideRigs;
    if (hide && (!rigs.current || !rigs.current.parent)) rigs.current = findRigs(scene);
    if (rigs.current) rigs.current.visible = !hide;

    const want = Math.max(0, Math.min(40, Math.floor(Number(g.__court3dSpike) || 0)));
    if (want > 0 && !source.current && !loading.current) {
      loading.current = true;
      setStatus({ state: 'loading' });
      const t0 = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loadGlb(require('../../assets/models/spike-runner.glb'))
        .then((gltf) => {
          const clip = gltf.animations.find((a) => a.name === 'run') ?? gltf.animations[0];
          let bones = 0;
          gltf.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) bones = (o as THREE.SkinnedMesh).skeleton.bones.length; });
          source.current = { scene: gltf.scene, clip };
          setStatus({
            state: 'ready', loadMs: Date.now() - t0, triangles: countTriangles(gltf.scene), bones,
            clips: gltf.animations.map((a) => a.name),
          });
        })
        .catch((e: unknown) => { loading.current = false; setStatus({ state: 'error', error: String(e) }); });
    }
    if (source.current && (want !== shown.current.n || pbr !== shown.current.pbr)) {
      rebuild(want);
      shown.current = { n: want, pbr };
    }
    const t = state.clock.elapsedTime;
    for (const x of runners.current) {
      x.mixer.update(dt);
      // Circle the centre at a running pace, facing along the path (the body
      // faces +Z in glTF; the path's direction is (-sin a, 0, cos a)).
      const a = x.phase + (t * x.speed) / x.r;
      x.obj.position.set(Math.cos(a) * x.r, 0, Math.sin(a) * x.r);
      x.obj.rotation.y = -a;
    }
  });

  return null;
}

/**
 * The test's own readout and switch, drawn over the 3D view (outside the
 * Canvas): frames per second, 95th-percentile frame gap, share of frames over
 * 20 ms, and a button that swaps the ten procedural players for ten skinned
 * bodies and back. Re-renders once a second and never touches the scene.
 */
export function SpikeOverlay({ top }: { top: number }) {
  const [, tick] = useState(0);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      clearInterval(id);
      g.__court3dSpike = 0;
      g.__court3dHideRigs = false;
    };
  }, []);
  const fps: Fps | undefined = g.__court3dSpikeFps;
  const status: Status | undefined = g.__court3dSpikeStatus;
  const toggle = () => {
    const next = !on;
    setOn(next);
    g.__court3dSpike = next ? RUNNERS : 0;
    g.__court3dHideRigs = next;
  };
  const state = status?.state === 'error' ? `erro: ${status.error}` : status?.state === 'ready' ? `GLB ${status.loadMs} ms` : status?.state === 'loading' ? 'carregando…' : '';
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 8, top }}>
      <Pressable
        onPress={toggle}
        style={{ backgroundColor: on ? '#1f7a3a' : 'rgba(0,0,0,0.72)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 }}
      >
        <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>
          {on ? 'ESQUELETO ✓' : 'BONECOS'} · {fps ? `${fps.fps} qps · p95 ${fps.p95} ms · ${fps.slow}% >20ms` : '…'}
        </Text>
        {state ? <Text style={{ color: '#cfd8e3', fontSize: 10 }}>{state}</Text> : null}
      </Pressable>
    </View>
  );
}
