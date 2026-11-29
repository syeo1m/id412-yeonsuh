"use client";

import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Scene } from "./CloudField";

// The night sky all around you: a huge sphere (black above, dark navy below)
// and small sharp stars that slowly twinkle. It travels with you, so however far you fly
// the sky and stars stay far away.
// When the sky door opens (all rabbits inside), it slowly turns into a soft daytime sky
// and the stars fade.

const STAR_COUNT = 1500;
const STAR_DISTANCE = 50; // how far away the stars are
const SKY_DISTANCE = 80; // the sky sphere is behind the stars

// Sky colour by direction: navy below, black above.
const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  uniform float day; // 0 = night, 1 = day
  varying vec3 vDirection;
  void main() {
    vec3 navy = vec3(0.04, 0.07, 0.19);
    vec3 black = vec3(0.0);
    vec3 night = mix(navy, black, smoothstep(-0.6, 0.5, vDirection.y));
    // Day: pale, almost white near the horizon, soft blue higher up.
    vec3 pale = vec3(0.86, 0.89, 0.91);
    vec3 blue = vec3(0.47, 0.66, 0.82);
    vec3 sky = mix(pale, blue, smoothstep(-0.3, 0.6, vDirection.y));
    gl_FragColor = vec4(mix(night, sky, day), 1.0);
  }
`;

// Each star is one small round point; its brightness goes up and down over time.
const starVertex = /* glsl */ `
  attribute float size;
  attribute float brightness;
  attribute float speed;
  attribute float phase;
  attribute vec3 tint;
  uniform float time;
  uniform float pixelRatio;
  uniform float day;
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float twinkle = 0.5 + 0.5 * sin(time * speed + phase);
    vAlpha = brightness * (0.3 + 0.7 * twinkle) * (1.0 - 0.85 * day); // stars fade in daylight
    vTint = tint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * pixelRatio;
  }
`;
const starFragment = /* glsl */ `
  varying float vAlpha;
  varying vec3 vTint;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    // A sharp edge, so the light doesn't spread.
    gl_FragColor = vec4(vTint, vAlpha * smoothstep(0.5, 0.35, d));
  }
`;

export function NightSky({ scene, stars: showStars = true }: { scene: React.RefObject<Scene>; stars?: boolean }) {
  const starMaterial = useRef<THREE.ShaderMaterial>(null);
  const group = useRef<THREE.Group>(null);
  const pixelRatio = useThree((state) => state.gl.getPixelRatio());

  // Stars are placed once, in random directions all around.
  const stars = useMemo(() => {
    const tints = [
      [1, 1, 1], // white
      [0.86, 0.84, 1], // lilac
      [1, 0.86, 0.94], // pink
      [0.78, 0.88, 1], // blue
    ];
    const position = new Float32Array(STAR_COUNT * 3);
    const size = new Float32Array(STAR_COUNT);
    const brightness = new Float32Array(STAR_COUNT);
    const speed = new Float32Array(STAR_COUNT);
    const phase = new Float32Array(STAR_COUNT);
    const tint = new Float32Array(STAR_COUNT * 3);
    const direction = new THREE.Vector3();
    for (let i = 0; i < STAR_COUNT; i++) {
      direction.randomDirection().multiplyScalar(STAR_DISTANCE);
      position.set([direction.x, direction.y, direction.z], i * 3);
      size[i] = Math.random() < 0.08 ? 2.5 + Math.random() * 1.5 : 1 + Math.random() * 1.2;
      brightness[i] = 0.3 + Math.random() * 0.7;
      speed[i] = 0.4 + Math.random() * 1.6;
      phase[i] = Math.random() * Math.PI * 2;
      tint.set(tints[Math.floor(Math.random() * tints.length)], i * 3);
    }
    return { position, size, brightness, speed, phase, tint };
  }, []);

  const uniforms = useMemo(() => ({ time: { value: 0 }, pixelRatio: { value: pixelRatio }, day: { value: 0 } }), [pixelRatio]);
  const skyUniforms = useMemo(() => ({ day: { value: 0 } }), []);

  useFrame((state) => {
    group.current!.position.copy(state.camera.position); // the sky moves with you
    starMaterial.current!.uniforms.time.value = state.clock.elapsedTime;
    // Night → day over 3 seconds once the door opens.
    const opened = scene.current.opened;
    const t = opened === null ? 0 : Math.min(1, (performance.now() - opened) / 3000);
    const day = t * t * (3 - 2 * t);
    starMaterial.current!.uniforms.day.value = day;
    skyUniforms.day.value = day;
  });

  return (
    <group ref={group}>
      <mesh renderOrder={-2} frustumCulled={false}>
        <sphereGeometry args={[SKY_DISTANCE, 32, 16]} />
        <shaderMaterial side={THREE.BackSide} depthWrite={false} uniforms={skyUniforms} vertexShader={skyVertex} fragmentShader={skyFragment} />
      </mesh>

      {/* renderOrder -1: drawn before the clouds, so stars never show through on top of them. */}
      <points renderOrder={-1} frustumCulled={false} visible={showStars}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[stars.position, 3]} />
          <bufferAttribute attach="attributes-size" args={[stars.size, 1]} />
          <bufferAttribute attach="attributes-brightness" args={[stars.brightness, 1]} />
          <bufferAttribute attach="attributes-speed" args={[stars.speed, 1]} />
          <bufferAttribute attach="attributes-phase" args={[stars.phase, 1]} />
          <bufferAttribute attach="attributes-tint" args={[stars.tint, 3]} />
        </bufferGeometry>
        <shaderMaterial
          ref={starMaterial}
          transparent
          depthWrite={false}
          uniforms={uniforms}
          vertexShader={starVertex}
          fragmentShader={starFragment}
        />
      </points>
    </group>
  );
}
