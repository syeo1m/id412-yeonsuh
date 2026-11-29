"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Piece } from "./objects";

// The things found in the picture, standing far away in the night behind the clouds,
// bent the way dreams bend things:
//  - size swaps: small things become huge, big things small
//  - repeats: the same thing appears several times along the horizon
//  - stretching and slow waving, like seen through water
//  - wrong places: some float high in the sky instead of standing low
//  - sinking into the night colour, a little see-through

const RING = 42; // how far away they stand (the sky is at 80, the stars at 50)
const FADE_IN = 4; // seconds to appear
const HAZE: [number, number, number] = [0.04, 0.07, 0.19]; // the night sky's navy (NightSky)

const vertex = /* glsl */ `
  uniform float time;
  uniform float wave;
  uniform float seed;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 p = position;
    // Slow sideways ripple that grows towards the top, like heat or water.
    p.x += sin(p.y * 4.0 + time * 0.7 + seed) * wave * 0.09 * (p.y + 0.6);
    p.y += sin(p.x * 3.0 + time * 0.5 + seed * 2.0) * wave * 0.03;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;
const fragment = /* glsl */ `
  uniform sampler2D map;
  uniform float opacity;
  uniform vec3 haze;
  uniform float hazeAmount;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(map, vUv);
    gl_FragColor = vec4(mix(c.rgb, haze, hazeAmount), c.a * opacity);
  }
`;

type Copy = {
  piece: number;
  angle: number; // where around you (radians)
  bottom: number; // height of its lower edge
  height: number;
  stretch: number; // extra vertical stretch
  flip: boolean; // mirrored
  wave: number;
  seed: number;
  haze: number;
};

export function DreamScape({ pieces }: { pieces: Piece[] }) {
  const meshes = useRef<THREE.Mesh[]>([]);
  const start = useRef(performance.now());

  const textures = useMemo(() => pieces.map((p) => new THREE.CanvasTexture(p.canvas)), [pieces]);
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);

  // Decide once where every copy goes and how it is bent.
  const copies = useMemo(() => {
    const list: Copy[] = [];
    pieces.forEach((piece, i) => {
      const repeats = 1 + Math.floor(Math.random() * 3); // 1–3 copies
      // Size swap: the smaller it was in the picture, the bigger it becomes here.
      const big = 1 - Math.min(1, Math.sqrt(piece.area) * 1.6);
      for (let r = 0; r < repeats; r++) {
        const floating = Math.random() < 0.3;
        list.push({
          piece: i,
          angle: 0,
          bottom: floating ? 4 + Math.random() * 10 : -7 + Math.random() * 4,
          height: (5 + big * 14) * (r === 0 ? 1 : 0.5 + Math.random() * 0.5),
          stretch: Math.random() < 0.35 ? 1.4 + Math.random() * 0.9 : 1,
          flip: Math.random() < 0.4,
          wave: 0.3 + Math.random() * 0.9,
          seed: Math.random() * 10,
          haze: 0.15 + Math.random() * 0.3,
        });
      }
    });
    // The first copy of each thing goes in front of you (±100°), the extra copies all around.
    const front = list.filter((c, k) => k === 0 || list[k - 1].piece !== c.piece);
    const rest = list.filter((c) => !front.includes(c));
    const ahead = -Math.PI / 2; // straight ahead (the camera looks along -z)
    front.forEach((c, k) => {
      const spread = front.length > 1 ? k / (front.length - 1) - 0.5 : 0;
      c.angle = ahead + spread * THREE.MathUtils.degToRad(200) + (Math.random() - 0.5) * 0.2;
    });
    rest.forEach((c) => (c.angle = ahead + Math.PI * (0.55 + Math.random() * 0.9) * (Math.random() < 0.5 ? 1 : -1)));
    return list;
  }, [pieces]);

  const materials = useMemo(
    () =>
      copies.map(
        (c) =>
          new THREE.ShaderMaterial({
            uniforms: {
              map: { value: textures[c.piece] },
              time: { value: 0 },
              wave: { value: c.wave },
              seed: { value: c.seed },
              opacity: { value: 0 },
              haze: { value: new THREE.Vector3(...HAZE) },
              hazeAmount: { value: c.haze },
            },
            vertexShader: vertex,
            fragmentShader: fragment,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
      ),
    [copies, textures],
  );
  useEffect(() => () => materials.forEach((m) => m.dispose()), [materials]);

  useFrame(() => {
    const t = (performance.now() - start.current) / 1000;
    const appear = Math.min(1, t / FADE_IN);
    copies.forEach((c, k) => {
      const mesh = meshes.current[k];
      if (!mesh) return;
      const canvas = pieces[c.piece].canvas;
      const h = c.height * c.stretch;
      const w = (c.height * canvas.width) / canvas.height;
      // Floating ones drift up and down slowly.
      const drift = c.bottom > 0 ? Math.sin(t * 0.3 + c.seed) * 1.2 : 0;
      mesh.position.set(Math.cos(c.angle) * RING, c.bottom + h / 2 + drift, Math.sin(c.angle) * RING);
      mesh.lookAt(0, mesh.position.y, 0); // face the middle
      mesh.scale.set(w * (c.flip ? -1 : 1), h, 1);
      const m = materials[k];
      m.uniforms.time.value = t;
      m.uniforms.opacity.value = appear * (0.75 + 0.1 * Math.sin(t * 0.4 + c.seed));
    });
  });

  return (
    <group>
      {copies.map((_, k) => (
        <mesh
          key={k}
          material={materials[k]}
          renderOrder={-0.5}
          ref={(mesh) => {
            if (mesh) meshes.current[k] = mesh;
          }}
        >
          <planeGeometry args={[1, 1, 16, 16]} />
        </mesh>
      ))}
    </group>
  );
}
