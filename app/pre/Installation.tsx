"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Picture } from "./CloudField";

// The installation, seen from the front: a large dark wall, and the floor in front of it.
// The upper wall zone (6020 × 1920 units) is where the light is: many soft beams that start
// above it and flow down in gentle curves, fanning out and growing softer, onto the floor.
// On the floor, centred below, lies the uploaded picture projected in a crisp rectangle
// (4816 × 960 units: 80% of the zone's width, 50% of its height), full colour and
// recognisable, cropped to fill (never stretched).
// Each beam is made from the picture: it lands on a spot of the projection, and the brightness
// and colour there decide how bright it is and how it is tinted (bright parts make strong
// beams, dark parts faint ones), always blended into the room's blue-white light. Where it
// meets the picture it blooms softly. Haze drifts through the beams and dust floats in the air.

const UNIT = 12 / 6020; // world units per installation unit (the beam zone is 12 world units wide)
const ZONE = { w: 6020 * UNIT, h: 1920 * UNIT }; // the beam zone on the wall
const PROJ = { w: 4816 * UNIT, d: 960 * UNIT }; // the projection on the floor
const FLOOR_GAP = 0.5; // how far in front of the wall the projection starts
const WALL_BASE = 1.4; // the beam zone's lower edge, above the floor
const BEAMS = 96;
const SEGMENTS = 40; // along each beam
const DUST = 2200;
const COOL = [0.72, 0.83, 1.0]; // the room's blue-white light

// ---- A beam: a curved, fanning band of light (two crossed strips along a curve) ----
const beamVertex = /* glsl */ `
  attribute float along; // 0 at the top … 1 at the floor
  uniform float time;
  uniform float phase;
  uniform float sway;
  varying vec2 vUv;
  varying float vAlong;
  void main() {
    vUv = uv;
    vAlong = along;
    vec3 p = position;
    // A slow, gentle breathing of the curve, more towards the middle of its length.
    float bow = sin(along * 3.14159);
    p.x += sin(time * 0.12 + phase) * sway * bow;
    p.z += sin(time * 0.09 + phase * 1.7) * sway * 0.6 * bow;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;
const beamFragment = /* glsl */ `
  uniform float time;
  uniform float phase;
  uniform vec3 tint; // the picture's colour where the beam lands
  uniform float strength; // from the picture's brightness there
  uniform float opacity;
  varying vec2 vUv;
  varying float vAlong;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float d = (vUv.x - 0.5) * 2.0;
    float widen = 1.0 + 2.5 * vAlong; // the same light spread wider lower down
    float core = exp(-d * d * 3.0) / sqrt(widen) + exp(-d * d * 0.8) * 0.25 / widen;
    // Haze drifting through it.
    float haze = 0.6 + 0.4 * noise(vec2(vUv.x * 3.0 + phase, vAlong * 6.0 - time * 0.06 + phase));
    haze *= 0.8 + 0.2 * noise(vec2(vUv.x * 10.0, vAlong * 18.0 + time * 0.1));
    // Comes softly out of the dark above, reaches the floor clearly.
    float fade = smoothstep(0.0, 0.18, vAlong) * smoothstep(1.0, 0.94, vAlong);
    // Blue-white higher up, taking on more of the picture's colour nearer the floor.
    vec3 colour = mix(vec3(${COOL.join(", ")}), tint, 0.25 + 0.4 * vAlong);
    gl_FragColor = vec4(colour * core * haze * fade * strength * opacity, 1.0);
  }
`;

// ---- The wall: deep charcoal, faintly lit by the beams in front of it ----
const wallVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const wallFragment = /* glsl */ `
  uniform vec4 zone; // x half-width, y bottom, z top, w light
  uniform vec3 tint;
  varying vec3 vWorld;
  void main() {
    vec3 c = vec3(0.016, 0.017, 0.021);
    float inX = exp(-pow(max(abs(vWorld.x) - zone.x * 0.85, 0.0), 2.0) * 0.6);
    float inY = smoothstep(zone.y - 1.5, zone.y + 0.5, vWorld.y) * smoothstep(zone.z + 2.0, zone.z - 0.5, vWorld.y);
    c += mix(vec3(${COOL.join(", ")}), tint, 0.3) * inX * inY * 0.05 * zone.w;
    // The corner where wall meets floor is a little darker.
    c *= 0.6 + 0.4 * smoothstep(0.0, 0.5, vWorld.y);
    gl_FragColor = vec4(c, 1.0);
  }
`;

// ---- The floor: dark and a little glossy, blooming where beams land ----
const floorFragment = /* glsl */ `
  uniform vec4 lands[${BEAMS}]; // x, z, radius, strength
  uniform vec3 landColours[${BEAMS}];
  uniform vec2 projCentre;
  uniform vec2 proj; // half size of the projection
  uniform vec3 projColour;
  uniform vec3 eye;
  uniform float opacity;
  uniform float time;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec2 p = vWorld.xz;
    vec3 colour = vec3(0.012, 0.013, 0.017);
    vec2 toEye = normalize(eye.xz - p + 0.0001);
    for (int i = 0; i < ${BEAMS}; i++) {
      vec4 b = lands[i];
      vec2 q = p - b.xy;
      float pool = exp(-dot(q, q) / (b.z * b.z));
      float along = dot(q, toEye);
      float across = dot(q, vec2(-toEye.y, toEye.x));
      float sheen = exp(-across * across / (b.z * b.z) * 4.0) * exp(-max(along, 0.0) / (b.z * 3.0)) * step(0.0, along);
      colour += mix(vec3(${COOL.join(", ")}), landColours[i], 0.6) * (pool * 0.16 + sheen * 0.06) * b.w * opacity;
    }
    // Light spilling from the projected picture onto the floor around it.
    vec2 out2 = max(abs(p - projCentre) - proj, 0.0);
    float spill = exp(-length(out2) * 2.5) * (1.0 - step(length(out2), 0.0));
    colour += projColour * spill * 0.3 * opacity;
    colour += (hash(p * 300.0 + fract(time) * 50.0) - 0.5) * 0.01;
    gl_FragColor = vec4(colour, 1.0);
  }
`;
// A soft bloom of light on the picture where the beams meet it.
const bloomFragment = /* glsl */ `
  uniform vec4 lands[${BEAMS}];
  uniform vec3 landColours[${BEAMS}];
  uniform float opacity;
  varying vec3 vWorld;
  void main() {
    vec2 p = vWorld.xz;
    vec3 colour = vec3(0.0);
    for (int i = 0; i < ${BEAMS}; i++) {
      vec4 b = lands[i];
      vec2 q = p - b.xy;
      colour += mix(vec3(${COOL.join(", ")}), landColours[i], 0.7) * exp(-dot(q, q) / (b.z * b.z * 0.5)) * b.w;
    }
    gl_FragColor = vec4(colour * 0.12 * opacity, 1.0);
  }
`;

// ---- The projected picture ----
const projVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const projFragment = /* glsl */ `
  uniform sampler2D photo;
  uniform vec2 crop; // the part of the picture used (to fill without stretching)
  uniform vec2 cropOffset;
  uniform float opacity;
  uniform float time;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec3 c = texture2D(photo, cropOffset + vUv * crop).rgb;
    c *= 1.08; // projected light: a touch brighter
    // Projected-light texture: very fine grain and the faintest pixel grid.
    c += (hash(vUv * 900.0 + fract(time * 3.0) * 20.0) - 0.5) * 0.035;
    c *= 0.97 + 0.03 * step(0.5, fract(vUv.x * 900.0)) ;
    // A slight falloff at the very edges, like a real projector.
    float edge = smoothstep(0.0, 0.006, vUv.x) * smoothstep(1.0, 0.994, vUv.x) * smoothstep(0.0, 0.03, vUv.y) * smoothstep(1.0, 0.97, vUv.y);
    gl_FragColor = vec4(c * mix(0.85, 1.0, edge), opacity);
  }
`;
// A soft glow just around the projection's edges.
const glowFragment = /* glsl */ `
  uniform vec2 size; // projection size within this larger plane (0–1)
  uniform vec3 colour;
  uniform float opacity;
  varying vec2 vUv;
  void main() {
    vec2 q = abs(vUv - 0.5) * 2.0;
    vec2 out2 = max(q - size, 0.0) / (1.0 - size);
    float g = exp(-length(out2) * 7.0) * (1.0 - step(length(out2), 0.0));
    gl_FragColor = vec4(colour * g * opacity, 1.0);
  }
`;

// ---- Dust: tiny specks floating in the light ----
const dustVertex = /* glsl */ `
  attribute float seed;
  uniform float time;
  uniform float pixelRatio;
  varying float vBright;
  void main() {
    vec3 p = position;
    p.y += sin(time * 0.15 + seed * 30.0) * 0.08 - mod(time * 0.02 * (0.3 + seed), 1.0) * 0.05;
    p.x += sin(time * 0.1 + seed * 20.0) * 0.05;
    vBright = 0.3 + 0.7 * pow(0.5 + 0.5 * sin(time * (0.5 + seed) + seed * 40.0), 3.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = pixelRatio * (1.0 + seed * 2.0) * (6.0 / -mv.z);
  }
`;
const dustFragment = /* glsl */ `
  varying float vBright;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, d);
    gl_FragColor = vec4(vec3(0.85, 0.92, 1.0) * a * vBright * 0.6, 1.0);
  }
`;

export function Installation({ picture }: { picture: Picture }) {
  const projCentre = useMemo(() => new THREE.Vector2(0, FLOOR_GAP + PROJ.d / 2), []);

  const photo = useMemo(() => {
    const t = new THREE.Texture(picture.image);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  }, [picture]);

  // Fill the projection without stretching: crop the picture to its shape. Also read a small,
  // softened copy of the cropped picture, for the beams' colours and brightness.
  const { crop, cropOffset, average, sample } = useMemo(() => {
    const a = picture.image.width / picture.image.height;
    const target = PROJ.w / PROJ.d;
    const crop = a > target ? new THREE.Vector2(target / a, 1) : new THREE.Vector2(1, a / target);
    const cropOffset = new THREE.Vector2((1 - crop.x) / 2, (1 - crop.y) / 2);
    const SW = 60, SH = 12;
    const c = document.createElement("canvas");
    c.width = SW;
    c.height = SH;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    const iw = picture.image.width, ih = picture.image.height;
    ctx.drawImage(picture.image, cropOffset.x * iw, (1 - cropOffset.y - crop.y) * ih, crop.x * iw, crop.y * ih, 0, 0, SW, SH);
    const px = ctx.getImageData(0, 0, SW, SH).data;
    // The colour around a spot (u across 0–1, v from the near edge 0 to the wall 1), softened.
    const sample = (u: number, v: number): [number, number, number] => {
      let r = 0, g = 0, b = 0, n = 0;
      const cx = u * (SW - 1), cy = (1 - v) * (SH - 1); // the picture's top is towards the wall
      for (let y = Math.max(0, Math.floor(cy - 1)); y <= Math.min(SH - 1, Math.ceil(cy + 1)); y++)
        for (let x = Math.max(0, Math.floor(cx - 2)); x <= Math.min(SW - 1, Math.ceil(cx + 2)); x++) {
          const i = (y * SW + x) * 4;
          r += px[i];
          g += px[i + 1];
          b += px[i + 2];
          n++;
        }
      return [r / n / 255, g / n / 255, b / n / 255];
    };
    let tr = 0, tg = 0, tb = 0;
    for (let i = 0; i < SW * SH * 4; i += 4) {
      tr += px[i];
      tg += px[i + 1];
      tb += px[i + 2];
    }
    const n = SW * SH * 255;
    return { crop, cropOffset, sample, average: new THREE.Color(tr / n, tg / n, tb / n) };
  }, [picture]);

  // The beams: each lands on its own spot of the projection, starting above the wall zone right
  // above it (spread across the zone's full width), curving gently down and forward.
  const beams = useMemo(
    () =>
      Array.from({ length: BEAMS }, (_, i) => {
        const u = (i + 0.5 + (Math.random() - 0.5) * 0.9) / BEAMS;
        const v = 0.1 + Math.random() * 0.8;
        const [r, g, b] = sample(Math.min(1, Math.max(0, u)), v);
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        // Colour: the picture's colour there, a little more colourful, never pure.
        const grey = (r + g + b) / 3;
        const tint = new THREE.Color(
          Math.min(1, grey + (r - grey) * 1.3 + 0.08),
          Math.min(1, grey + (g - grey) * 1.3 + 0.08),
          Math.min(1, grey + (b - grey) * 1.3 + 0.08),
        );
        const strength = 0.12 + Math.pow(lum, 1.4) * 1.3; // bright parts make strong beams
        // The curve: from above the zone to the landing spot.
        const land = new THREE.Vector3((u - 0.5) * PROJ.w, 0, FLOOR_GAP + (1 - v) * PROJ.d);
        const top = new THREE.Vector3((u - 0.5) * ZONE.w + (Math.random() - 0.5) * 0.6, WALL_BASE + ZONE.h + 0.6 + Math.random() * 0.8, -0.15);
        const bendX = (Math.random() - 0.5) * 1.2, bendZ = 0.4 + Math.random() * 0.8;
        const c1 = top.clone().lerp(land, 0.33).add(new THREE.Vector3(bendX, 0, -bendZ * 0.3));
        const c2 = top.clone().lerp(land, 0.7).add(new THREE.Vector3(-bendX * 0.5, 0.3, bendZ * 0.4));
        const path = new THREE.CubicBezierCurve3(top, c1, c2, land);
        const w0 = 0.05 + Math.random() * 0.08; // width at the top
        const fan = 3 + Math.random() * 3; // how much wider at the floor
        const geometry = beamGeometry(path, w0, fan);
        const material = new THREE.ShaderMaterial({
          uniforms: {
            time: { value: 0 },
            phase: { value: Math.random() * 10 },
            sway: { value: 0.05 + Math.random() * 0.12 },
            tint: { value: tint },
            strength: { value: strength },
            opacity: { value: 0 },
          },
          vertexShader: beamVertex,
          fragmentShader: beamFragment,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        return { geometry, material, land, tint, strength, radius: w0 * fan * 0.6 };
      }),
    [sample],
  );

  const lands = useMemo(() => beams.map((b) => new THREE.Vector4(b.land.x, b.land.z, b.radius, Math.min(1.5, b.strength))), [beams]);
  const landColours = useMemo(() => beams.map((b) => b.tint), [beams]);

  const wall = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { zone: { value: new THREE.Vector4(ZONE.w / 2, WALL_BASE, WALL_BASE + ZONE.h, 0) }, tint: { value: average } },
        vertexShader: wallVertex,
        fragmentShader: wallFragment,
      }),
    [average],
  );
  const floor = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          lands: { value: lands },
          landColours: { value: landColours },
          projCentre: { value: projCentre },
          proj: { value: new THREE.Vector2(PROJ.w / 2, PROJ.d / 2) },
          projColour: { value: average },
          eye: { value: new THREE.Vector3() },
          opacity: { value: 0 },
          time: { value: 0 },
        },
        vertexShader: wallVertex,
        fragmentShader: floorFragment,
      }),
    [lands, landColours, projCentre, average],
  );
  const bloom = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { lands: { value: lands }, landColours: { value: landColours }, opacity: { value: 0 } },
        vertexShader: wallVertex,
        fragmentShader: bloomFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [lands, landColours],
  );

  const projection = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { photo: { value: photo }, crop: { value: crop }, cropOffset: { value: cropOffset }, opacity: { value: 0 }, time: { value: 0 } },
        vertexShader: projVertex,
        fragmentShader: projFragment,
        transparent: true,
        depthWrite: false,
      }),
    [photo, crop, cropOffset],
  );
  const GLOW_PAD = 1.2; // the glow plane is this much larger than the projection
  const glow = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          size: { value: new THREE.Vector2(PROJ.w / (PROJ.w + GLOW_PAD), PROJ.d / (PROJ.d + GLOW_PAD)) },
          colour: { value: average.clone().lerp(new THREE.Color(...COOL), 0.4) },
          opacity: { value: 0 },
        },
        vertexShader: projVertex,
        fragmentShader: glowFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [average],
  );

  const dust = useMemo(() => {
    const position = new Float32Array(DUST * 3);
    const seed = new Float32Array(DUST);
    for (let i = 0; i < DUST; i++) {
      position.set([(Math.random() - 0.5) * ZONE.w * 1.05, Math.random() * (WALL_BASE + ZONE.h + 1), -0.2 + Math.random() * (FLOOR_GAP + PROJ.d + 1)], i * 3);
      seed[i] = Math.random();
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, pixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) } },
      vertexShader: dustVertex,
      fragmentShader: dustFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { position, seed, material };
  }, []);

  useEffect(
    () => () => {
      photo.dispose();
      beams.forEach((b) => (b.material.dispose(), b.geometry.dispose()));
      [wall, floor, bloom, projection, glow, dust.material].forEach((m) => m.dispose());
    },
    [photo, beams, wall, floor, bloom, projection, glow, dust],
  );

  useFrame((state) => {
    const t = (performance.now() - picture.start) / 1000;
    const on = Math.min(1, t / 2.5); // everything fades on over 2.5 seconds
    beams.forEach((b) => {
      b.material.uniforms.time.value = t;
      b.material.uniforms.opacity.value = on;
    });
    wall.uniforms.zone.value.w = on;
    floor.uniforms.time.value = t;
    floor.uniforms.opacity.value = on;
    floor.uniforms.eye.value.copy(state.camera.position);
    bloom.uniforms.opacity.value = on;
    projection.uniforms.opacity.value = on;
    projection.uniforms.time.value = t;
    glow.uniforms.opacity.value = on * 0.7;
    dust.material.uniforms.time.value = t;
  });

  return (
    <group>
      <color attach="background" args={["#010103"]} />
      {/* Wall and floor */}
      <mesh material={wall} position={[0, 6, -0.3]}>
        <planeGeometry args={[60, 12]} />
      </mesh>
      <mesh material={floor} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 15]}>
        <planeGeometry args={[60, 30.6]} />
      </mesh>
      {/* The projection: glow, picture, then the beams' bloom on top of it */}
      <mesh material={glow} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, projCentre.y]}>
        <planeGeometry args={[PROJ.w + GLOW_PAD, PROJ.d + GLOW_PAD]} />
      </mesh>
      <mesh material={projection} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, projCentre.y]}>
        <planeGeometry args={[PROJ.w, PROJ.d]} />
      </mesh>
      <mesh material={bloom} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, projCentre.y]}>
        <planeGeometry args={[PROJ.w + 1, PROJ.d + 1]} />
      </mesh>
      {/* The beams */}
      {beams.map((b, k) => (
        <mesh key={k} material={b.material} geometry={b.geometry} frustumCulled={false} />
      ))}
      {/* Dust in the air */}
      <points material={dust.material} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[dust.position, 3]} />
          <bufferAttribute attach="attributes-seed" args={[dust.seed, 1]} />
        </bufferGeometry>
      </points>
    </group>
  );
}

// A beam's shape along its curve: two crossed bands (one facing front, one sideways), each
// growing wider downwards. uv.x runs across a band; "along" runs 0 at the top to 1 at the floor.
function beamGeometry(path: THREE.Curve<THREE.Vector3>, w0: number, fan: number) {
  const pos: number[] = [], uv: number[] = [], along: number[] = [], index: number[] = [];
  const sideways = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)];
  for (const [band, dir] of sideways.entries()) {
    const base = band * (SEGMENTS + 1) * 2;
    for (let s = 0; s <= SEGMENTS; s++) {
      const t = s / SEGMENTS;
      const p = path.getPoint(t);
      const w = w0 * (1 + (fan - 1) * Math.pow(t, 1.3));
      for (const side of [-1, 1]) {
        pos.push(p.x + dir.x * side * w / 2, p.y + dir.y * side * w / 2, p.z + dir.z * side * w / 2);
        uv.push(side < 0 ? 0 : 1, 1 - t);
        along.push(t);
      }
      if (s < SEGMENTS) {
        const a = base + s * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
  g.setIndex(index);
  return g;
}
