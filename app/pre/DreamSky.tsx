"use client";

import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

// A dream sky all around you: hazy pastel blue above, soft green hills rolling
// along the horizon, slow misty drifts, and colourful confetti stars twinkling
// everywhere (a few of them shaped like little four-pointed stars).
// Replaces NightSky (still in the folder, if you want the night back).

const STAR_COUNT = 900;
const STAR_DISTANCE = 50; // how far away the stars are
const SKY_DISTANCE = 80; // the sky sphere is behind the stars
const SHAPED = 0.1; // share of stars drawn as four-pointed stars instead of dots

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Colour by direction: sky above, three layers of hills along the horizon.
// Hills only use whole-number waves around the circle, so there is no seam.
const skyFragment = /* glsl */ `
  uniform float time;
  varying vec3 vDirection;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  // Paint one hill layer over col: lighter on the crest, darker lower down, soft edge.
  vec3 hill(vec3 col, float el, float top, vec3 tone) {
    float inside = 1.0 - smoothstep(top - 0.01, top + 0.004, el);
    float crest = smoothstep(top - 0.12, top, el);
    vec3 shaded = mix(tone * 0.82, tone * 1.12, crest);
    return mix(col, shaded, inside);
  }

  void main() {
    vec3 d = normalize(vDirection);
    float az = atan(d.z, d.x);
    float el = d.y;

    // Sky: pale, almost white haze at the horizon, soft blue higher up.
    vec3 horizon = vec3(0.86, 0.88, 0.88);
    vec3 blue = vec3(0.52, 0.70, 0.80);
    vec3 high = vec3(0.45, 0.62, 0.76);
    vec3 col = mix(horizon, blue, smoothstep(-0.02, 0.35, el));
    col = mix(col, high, smoothstep(0.4, 1.0, el));

    // Slow misty drifts across the sky.
    float mist = noise(vec2(az * 4.0 + time * 0.015, el * 7.0)) * 0.6 + noise(vec2(az * 9.0 - time * 0.01, el * 15.0)) * 0.4;
    col = mix(col, vec3(0.93, 0.94, 0.96), smoothstep(0.55, 0.85, mist) * 0.35 * smoothstep(-0.05, 0.4, el));

    // Hills, far (hazy) to near (greener).
    float far  = -0.05 + 0.05 * sin(az * 2.0 + 1.0) + 0.025 * sin(az * 5.0 + 2.3);
    float mid  = -0.13 + 0.045 * sin(az * 3.0 + 4.0) + 0.02 * sin(az * 7.0 + 0.7);
    float near = -0.25 + 0.05 * sin(az * 2.0 + 2.6) + 0.02 * sin(az * 6.0 + 1.9);
    col = hill(col, el, far,  vec3(0.66, 0.71, 0.58));
    col = hill(col, el, mid,  vec3(0.55, 0.62, 0.42));
    col = hill(col, el, near, vec3(0.45, 0.55, 0.32));

    // A little haze over everything, like looking through a soft lens.
    col = mix(col, horizon, 0.12);
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Each star is a point that twinkles. "shape" 1 = four-pointed star, 0 = soft dot.
const starVertex = /* glsl */ `
  attribute float size;
  attribute float brightness;
  attribute float speed;
  attribute float phase;
  attribute float shape;
  attribute vec3 tint;
  uniform float time;
  uniform float pixelRatio;
  varying float vAlpha;
  varying float vShape;
  varying vec3 vTint;
  void main() {
    float twinkle = 0.5 + 0.5 * sin(time * speed + phase);
    vAlpha = brightness * (0.35 + 0.65 * twinkle);
    vShape = shape;
    vTint = tint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * pixelRatio * (0.85 + 0.3 * twinkle);
  }
`;
const starFragment = /* glsl */ `
  varying float vAlpha;
  varying float vShape;
  varying vec3 vTint;
  void main() {
    vec2 p = (gl_PointCoord - 0.5) * 2.0; // -1..1
    float a;
    if (vShape > 0.5) {
      // Four-pointed star with a soft glow around it.
      float s = sqrt(abs(p.x)) + sqrt(abs(p.y));
      a = smoothstep(0.85, 0.65, s) + 0.35 * smoothstep(1.0, 0.0, length(p));
    } else {
      // Soft round dot.
      a = smoothstep(1.0, 0.3, length(p));
    }
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vTint, vAlpha * min(a, 1.0));
  }
`;

export function DreamSky() {
  const skyMaterial = useRef<THREE.ShaderMaterial>(null);
  const starMaterial = useRef<THREE.ShaderMaterial>(null);
  const pixelRatio = useThree((state) => state.gl.getPixelRatio());

  const stars = useMemo(() => {
    const tints = [
      [1, 1, 1], // white
      [1, 0.55, 0.82], // pink
      [0.55, 0.95, 0.92], // mint
      [1, 0.93, 0.6], // pale yellow
      [0.8, 0.7, 1], // lilac
    ];
    const position = new Float32Array(STAR_COUNT * 3);
    const size = new Float32Array(STAR_COUNT);
    const brightness = new Float32Array(STAR_COUNT);
    const speed = new Float32Array(STAR_COUNT);
    const phase = new Float32Array(STAR_COUNT);
    const shape = new Float32Array(STAR_COUNT);
    const tint = new Float32Array(STAR_COUNT * 3);
    const direction = new THREE.Vector3();
    for (let i = 0; i < STAR_COUNT; i++) {
      direction.randomDirection().multiplyScalar(STAR_DISTANCE);
      position.set([direction.x, direction.y, direction.z], i * 3);
      const shaped = Math.random() < SHAPED;
      shape[i] = shaped ? 1 : 0;
      size[i] = shaped ? 14 + Math.random() * 14 : 3 + Math.random() * 4;
      brightness[i] = 0.6 + Math.random() * 0.4;
      speed[i] = 0.5 + Math.random() * 1.8;
      phase[i] = Math.random() * Math.PI * 2;
      tint.set(tints[Math.floor(Math.random() * tints.length)], i * 3);
    }
    return { position, size, brightness, speed, phase, shape, tint };
  }, []);

  const starUniforms = useMemo(() => ({ time: { value: 0 }, pixelRatio: { value: pixelRatio } }), [pixelRatio]);
  const skyUniforms = useMemo(() => ({ time: { value: 0 } }), []);

  useFrame((state) => {
    starMaterial.current!.uniforms.time.value = state.clock.elapsedTime;
    skyMaterial.current!.uniforms.time.value = state.clock.elapsedTime;
  });

  return (
    <>
      <mesh>
        <sphereGeometry args={[SKY_DISTANCE, 64, 32]} />
        <shaderMaterial
          ref={skyMaterial}
          side={THREE.BackSide}
          depthWrite={false}
          uniforms={skyUniforms}
          vertexShader={skyVertex}
          fragmentShader={skyFragment}
        />
      </mesh>

      {/* renderOrder -1: drawn before the clouds, so stars never show through on top of them. */}
      <points renderOrder={-1}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[stars.position, 3]} />
          <bufferAttribute attach="attributes-size" args={[stars.size, 1]} />
          <bufferAttribute attach="attributes-brightness" args={[stars.brightness, 1]} />
          <bufferAttribute attach="attributes-speed" args={[stars.speed, 1]} />
          <bufferAttribute attach="attributes-phase" args={[stars.phase, 1]} />
          <bufferAttribute attach="attributes-shape" args={[stars.shape, 1]} />
          <bufferAttribute attach="attributes-tint" args={[stars.tint, 3]} />
        </bufferGeometry>
        <shaderMaterial
          ref={starMaterial}
          transparent
          depthWrite={false}
          uniforms={starUniforms}
          vertexShader={starVertex}
          fragmentShader={starFragment}
        />
      </points>
    </>
  );
}
