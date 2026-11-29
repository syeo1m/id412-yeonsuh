"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { GATHER_TIME, MORPH_TIME, type Picture, type Scene } from "./CloudField";

// The aurora: every butterfly you choose dissolves into soft curtains of light in its own
// colours (taken straight from its piece of the picture), drifting and waving across your
// view, and a few bright white sparkles with little star-shaped flares where the butterfly
// was: the butterfly, still glinting inside the light. The more butterflies you choose, the
// more your view fills with light. It is fixed to your view, so it is always there however
// you turn or fly. When you press Enter it all flows into the sky door.

const MAX_BANDS = 48; // curtains of light (4 per butterfly)
const MAX_SPARKS = 64; // white sparkles (5 per butterfly)
const BANDS_EACH = 4;
const SPARKS_EACH = 5;
const GROW_IN = 4; // seconds for a butterfly's light to spread in
const BRIGHT = 0.75; // how bright the curtains are (the colours themselves are kept as they are)

const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragment = /* glsl */ `
  uniform float time;
  uniform float aspect;
  uniform float gather; // 0 → 1 while flowing into the door
  uniform float fade; // 1 → 0 once the door has opened
  uniform vec2 door; // the door, in screen space (-1..1)
  uniform int bandCount;
  uniform vec4 bands[${MAX_BANDS}]; // x, width, phase, born
  uniform vec3 bandColours[${MAX_BANDS}];
  uniform int sparkCount;
  uniform vec4 sparks[${MAX_SPARKS}]; // x, y, phase, born
  uniform float bright;
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  void main() {
    vec2 p = vUv * 2.0 - 1.0; // screen, -1..1
    vec3 colour = vec3(0.0);

    // Curtains: soft vertical bands that sway and ripple, brighter and dimmer along their height,
    // with a few soft folds running down them.
    for (int i = 0; i < ${MAX_BANDS}; i++) {
      if (i >= bandCount) break;
      vec4 b = bands[i];
      float age = clamp((time - b.w) / ${GROW_IN.toFixed(1)}, 0.0, 1.0);
      float x = b.x + sin(p.y * 1.6 + time * 0.22 + b.z) * 0.16 + sin(p.y * 4.3 - time * 0.37 + b.z * 2.0) * 0.04;
      x = mix(x, door.x, gather); // flowing into the door
      float width = b.y * (1.0 - 0.85 * gather);
      float d = (p.x - x) / width;
      float band = exp(-d * d * 1.8);
      float along = 0.55 + 0.45 * sin(p.y * 2.1 + time * 0.28 + b.z * 3.0);
      float streaks = 0.86 + 0.14 * sin((p.x - x) * 9.0 / b.y + b.z * 9.0 + sin(p.y * 2.5 + b.z) * 1.5); // a few soft folds
      colour += bandColours[i] * band * along * streaks * age * bright;
    }

    // Sparkles: a bright white core, a soft glow and a thin cross-shaped flare, twinkling.
    for (int j = 0; j < ${MAX_SPARKS}; j++) {
      if (j >= sparkCount) break;
      vec4 s = sparks[j];
      float age = clamp((time - s.w) / 2.0, 0.0, 1.0);
      vec2 at = s.xy + 0.04 * vec2(sin(time * 0.31 + s.z * 5.0), cos(time * 0.27 + s.z * 7.0));
      at = mix(at, door, gather);
      vec2 q = (p - at) * vec2(aspect, 1.0);
      float r2 = dot(q, q);
      float twinkle = 0.55 + 0.45 * sin(time * (1.3 + s.z) + s.z * 20.0);
      float core = exp(-r2 * 9000.0) * 1.6 + exp(-r2 * 600.0) * 0.35 + exp(-r2 * 60.0) * 0.08;
      float flare = exp(-abs(q.y) * 220.0) * exp(-abs(q.x) * 18.0) + exp(-abs(q.x) * 220.0) * exp(-abs(q.y) * 18.0);
      colour += vec3(1.0, 0.97, 0.93) * (core + flare * 0.6) * twinkle * age;
    }

    colour *= fade;
    // Film grain, only where there is light.
    colour += (hash(gl_FragCoord.xy + fract(time) * 100.0) - 0.5) * 0.06 * min(1.0, length(colour));
    gl_FragColor = vec4(colour, 1.0);
  }
`;

export function Aurora({ picture, scene }: { picture: Picture; scene: React.RefObject<Scene> }) {
  const mesh = useRef<THREE.Mesh>(null);
  const counted = useRef(new Set<number>()); // butterflies already turned into light

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          time: { value: 0 },
          aspect: { value: 1 },
          gather: { value: 0 },
          fade: { value: 1 },
          door: { value: new THREE.Vector2(0.8, 0.8) },
          bandCount: { value: 0 },
          bands: { value: Array.from({ length: MAX_BANDS }, () => new THREE.Vector4()) },
          bandColours: { value: Array.from({ length: MAX_BANDS }, () => new THREE.Vector3()) },
          sparkCount: { value: 0 },
          sparks: { value: Array.from({ length: MAX_SPARKS }, () => new THREE.Vector4()) },
          bright: { value: BRIGHT },
        },
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending, // light adds on top of the scene
      }),
    [],
  );

  const onScreen = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const t = (performance.now() - picture.start) / 1000; // the same clock as CloudField
    const { camera, size } = state;
    const u = material.uniforms;

    // A newly chosen butterfly: add its curtains and sparkles, where it was in your view.
    picture.clouds.forEach((cloud, i) => {
      if (!cloud.sheep || counted.current.has(i)) return;
      counted.current.add(i);
      const born = cloud.sheep.since + MORPH_TIME * 0.3;
      onScreen.set(cloud.sheep.x, cloud.sheep.y, cloud.sheep.z).project(camera);
      const behind = onScreen.z > 1; // it was behind you: put its light somewhere in view
      const sx = behind ? Math.random() * 1.6 - 0.8 : THREE.MathUtils.clamp(onScreen.x, -0.85, 0.85);
      const sy = behind ? Math.random() * 1.2 - 0.6 : THREE.MathUtils.clamp(onScreen.y, -0.8, 0.8);
      // Its colours, as they are in the picture: the 4 most vivid of its 12.
      const vivid = [...cloud.palette].sort((a, b) => strength(b) - strength(a));
      for (let k = 0; k < BANDS_EACH && u.bandCount.value < MAX_BANDS; k++) {
        const n = u.bandCount.value++;
        const [r, g, b] = vivid[Math.floor((k * vivid.length) / BANDS_EACH)];
        u.bands.value[n].set(THREE.MathUtils.clamp(sx + (Math.random() - 0.5) * 0.7, -1, 1), 0.08 + Math.random() * 0.2, Math.random() * 10, born + k * 0.4);
        u.bandColours.value[n].set(r / 255, g / 255, b / 255);
      }
      for (let k = 0; k < SPARKS_EACH && u.sparkCount.value < MAX_SPARKS; k++) {
        const n = u.sparkCount.value++;
        u.sparks.value[n].set(sx + (Math.random() - 0.5) * 0.25, sy + (Math.random() - 0.5) * 0.25, Math.random(), born + Math.random());
      }
    });

    // Fill the view: a plane just in front of you, the size of what you see at that distance.
    const away = 0.5;
    const high = 2 * away * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2));
    const plane = mesh.current!;
    plane.position.copy(camera.position).add(camera.getWorldDirection(onScreen).multiplyScalar(away));
    plane.quaternion.copy(camera.quaternion);
    plane.scale.set(high * (size.width / size.height), high, 1);
    plane.visible = u.bandCount.value > 0;

    // Flowing into the door, then fading once it has opened.
    const sc = scene.current;
    if (sc.door) u.door.value.set((sc.door.x / size.width) * 2 - 1, -((sc.door.y / size.height) * 2 - 1));
    const gathered = sc.gathered === null ? 0 : Math.min(1, (performance.now() - sc.gathered) / 1000 / GATHER_TIME);
    u.gather.value = gathered * gathered * (3 - 2 * gathered);
    u.fade.value = sc.gathered === null ? 1 : 1 - u.gather.value;
    u.time.value = t;
    u.aspect.value = size.width / size.height;
  });

  return (
    <mesh ref={mesh} material={material} renderOrder={5} frustumCulled={false} visible={false}>
      <planeGeometry />
    </mesh>
  );
}

// How vivid a colour is: colourful and bright.
function strength([r, g, b]: [number, number, number]) {
  return Math.max(r, g, b) - Math.min(r, g, b) + 0.5 * (0.3 * r + 0.59 * g + 0.11 * b);
}
