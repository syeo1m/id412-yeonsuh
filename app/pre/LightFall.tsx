"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Picture } from "./CloudField";

// The picture turned into an aurora in 3D: many separate ribbons of light hanging in space,
// each at its own depth, angle, width and height, gently swaying and curling. Each ribbon is
// coloured by the picture along its own column, top to bottom, and stands where that column
// was (left stays left, right stays right), so the picture's colours keep their places while
// the ribbons spread out in depth. The brightest spots of the picture become white sparkles
// floating among them, and a faint ghost of the picture hangs in the middle so you can still
// recall it. Colours come straight from the picture.

// What the butterfly needs to know to take on a ribbon's colours as it flies through.
export type LightShare = {
  ribbons: { x: number; y: number; z: number; reach: number; height: number; column: number; spread: number }[];
  // Where a ribbon's middle is right now at a given height (along 0 = bottom … 1 = top): x, z.
  centre: (ribbon: number, along: number) => [number, number];
  colourAt: (column: number, along: number) => [number, number, number]; // 0–1 colour of a column, along 0 = bottom … 1 = top
};

const SIZE = 0.7; // the picture's height, share of the view (at the starting distance)
const RIBBONS = 56; // ribbons of light
const DEPTH = 1.1; // how deep the space of ribbons is (share of the picture's height)
const WIDE_MIN = 0.03; // ribbon widths, between these (share of the picture's width)
const WIDE_MAX = 0.1;
const TURN = 0.6; // how far a ribbon can turn sideways (radians)
const BRIGHT = 0.85; // how bright the ribbons are
const SPREAD_MIN = 2.2; // each beam is this many times wider at the bottom than at the top (between these)
const SPREAD_MAX = 3.5;
const GLOW = 0.2; // extra white-hot light in the brightest middles of the ribbons
const GHOST = 0.38; // how strongly the picture itself shows in the middle (0 = not at all)
const FALL = 0.06; // how fast the sparkles drift down (picture heights per second, halved)
const SHOW_SPARKS = false; // white sparkles at the brightest spots (off)
const SPARKS = 14;
const SPARK_SIZE = 46; // px

// How a ribbon curves (in ribbon heights): a few slow waves of different lengths sideways and
// in depth, plus a gentle overall arc. Written twice, the same: for the GPU and for the butterfly.
const CURVE_GLSL = /* glsl */ `
  vec2 curve(float y, float t, float ph, vec2 bend) {
    return vec2(
      sin(y * 2.3 + t * 0.16 + ph) * 0.11 + sin(y * 5.2 - t * 0.23 + ph * 2.1) * 0.035 + y * y * bend.x,
      sin(y * 1.9 - t * 0.13 + ph * 1.7) * 0.11 + sin(y * 4.4 + t * 0.21 + ph * 0.6) * 0.035 + y * y * bend.y
    );
  }
`;
function curve(y: number, t: number, ph: number, bend: [number, number]): [number, number] {
  return [
    Math.sin(y * 2.3 + t * 0.16 + ph) * 0.11 + Math.sin(y * 5.2 - t * 0.23 + ph * 2.1) * 0.035 + y * y * bend[0],
    Math.sin(y * 1.9 - t * 0.13 + ph * 1.7) * 0.11 + Math.sin(y * 4.4 + t * 0.21 + ph * 0.6) * 0.035 + y * y * bend[1],
  ];
}

// A ribbon: a beam of light shining down from above, narrow at the top and spreading wider
// towards the bottom like light from a lamp, flowing in free, slowly changing curves. Each
// beam is two crossed strips, so it has volume from every side.
const ribbonVertex = /* glsl */ `
  uniform float time;
  uniform float phase;
  uniform float spread; // how much wider the bottom is than the top
  uniform float aspect; // the ribbon's height / width, so the curves are measured in heights
  uniform vec2 bend; // a gentle overall arc, sideways and in depth
  varying vec2 vUv;
  varying float vSpread;
  ${CURVE_GLSL}
  void main() {
    vUv = uv;
    vec3 p = position;
    float y = position.y; // -0.5..0.5 along its height
    vSpread = mix(1.0, spread, 0.5 - y); // 1 at the top, spread at the bottom
    p.x *= vSpread;
    p.z *= vSpread;
    // Flowing freely: the whole beam curves and snakes, slowly changing shape.
    p.xz += curve(y, time, phase, bend) * aspect;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

// Its light: brightest down the middle, fading to nothing at both sides; coloured by the
// picture along its column; brighter and dimmer along its height, with soft folds.
const ribbonFragment = /* glsl */ `
  uniform sampler2D map; // the picture, very soft
  uniform float column; // which column of the picture colours it (0–1)
  uniform float time;
  uniform float phase;
  uniform float opacity;
  uniform float glow;
  varying vec2 vUv;
  varying float vSpread;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    float d = (vUv.x - 0.5) * 2.0;
    float band = exp(-d * d * 2.2) / sqrt(vSpread); // the same light spread wider gets a little fainter
    band += exp(-d * d * 0.6) * 0.25 / vSpread; // a soft haze around the beam
    vec3 colour = texture2D(map, vec2(column, vUv.y)).rgb;
    float along = 0.5 + 0.5 * sin(vUv.y * 4.2 + time * 0.28 + phase * 3.0);
    float folds = 0.86 + 0.14 * sin(d * 6.0 + phase * 9.0 + sin(vUv.y * 5.0 + phase) * 1.5);
    float ends = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
    float core = band * along * folds * ends;
    vec3 light = colour * core * opacity;
    // The brightest middles glow towards white, like real light, keeping their colour at the edges.
    light += colour * pow(core, 3.0) * glow * opacity + vec3(0.12) * pow(core, 4.0) * glow * opacity;
    light += (hash(gl_FragCoord.xy + fract(time * 7.0) * 100.0) - 0.5) * 0.05 * min(1.0, length(light));
    gl_FragColor = vec4(light, 1.0);
  }
`;

// The faint ghost of the picture, with soft edges.
const ghostFragment = /* glsl */ `
  uniform sampler2D photo;
  uniform float opacity;
  varying vec2 vUv;
  void main() {
    float edge = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x) * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    gl_FragColor = vec4(texture2D(photo, vUv).rgb * edge * opacity, 1.0);
  }
`;
const ghostVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Sparkles: a white core, soft glow and a thin cross flare, twinkling.
const sparkVertex = /* glsl */ `
  attribute float seed;
  uniform float time;
  uniform float size;
  uniform float pixelRatio;
  uniform float fall;
  uniform float high;
  varying float vTwinkle;
  void main() {
    vTwinkle = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(time * (1.2 + seed * 2.0) + seed * 40.0), 2.0);
    vec3 p = position;
    // Drift slowly down with the falling light, coming back in at the top.
    p.y = mod(p.y - time * fall * high * (0.3 + 0.4 * seed) + high * 0.5, high) - high * 0.5;
    p.x += sin(time * 0.4 + seed * 20.0) * high * 0.01;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * pixelRatio * (0.5 + 0.7 * seed) * (0.6 + 0.4 * vTwinkle) * (10.0 / -mv.z);
  }
`;
const sparkFragment = /* glsl */ `
  varying float vTwinkle;
  void main() {
    vec2 q = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(q, q);
    float core = exp(-r2 * 120.0) * 1.6 + exp(-r2 * 14.0) * 0.35;
    float flare = exp(-abs(q.y) * 60.0) * exp(-abs(q.x) * 3.5) + exp(-abs(q.x) * 60.0) * exp(-abs(q.y) * 3.5);
    float a = (core + flare * 0.7) * vTwinkle;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vec3(1.0, 0.97, 0.93) * a, 1.0);
  }
`;

export function LightFall({ picture, share }: { picture: Picture; share?: React.RefObject<LightShare | null> }) {
  const viewport = useThree((state) => state.viewport);
  const pixelRatio = useThree((state) => state.gl.getPixelRatio());

  // Size: fit the picture's height to part of the view at the starting distance.
  const { width, height } = useMemo(() => {
    const h = viewport.height * SIZE;
    return { width: (h * picture.image.width) / picture.image.height, height: h };
    // Only once per picture: the size stays put while you move around.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picture]);

  // The picture as it is (a little reduced), for the ghost.
  const photo = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = Math.max(1, Math.round((480 * picture.image.height) / picture.image.width));
    c.getContext("2d")!.drawImage(picture.image, 0, 0, c.width, c.height);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [picture]);

  // The picture very soft (a few columns across, fewer rows down), for the ribbons' colours.
  const softCanvas = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 56;
    c.height = 140;
    c.getContext("2d", { willReadFrequently: true })!.drawImage(picture.image, 0, 0, c.width, c.height);
    return c;
  }, [picture]);
  const soft = useMemo(() => {
    const t = new THREE.CanvasTexture(softCanvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    return t;
  }, [softCanvas]);

  // The ribbons: where each stands (its column of the picture, a depth, a turn, a size).
  const ribbons = useMemo(
    () =>
      Array.from({ length: RIBBONS }, (_, i) => {
        const column = (i + 0.5 + (Math.random() - 0.5)) / RIBBONS;
        const ribbonWidth = width * (WIDE_MIN + Math.random() * (WIDE_MAX - WIDE_MIN)) * 3; // the light fades well inside the strip
        const ribbonHeight = height * (0.85 + Math.random() * 0.4);
        const phase = Math.random() * 10;
        const spread = SPREAD_MIN + Math.random() * (SPREAD_MAX - SPREAD_MIN);
        const bend: [number, number] = [(Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6];
        const material = new THREE.ShaderMaterial({
          uniforms: {
            map: { value: soft },
            column: { value: Math.min(1, Math.max(0, column)) },
            time: { value: 0 },
            phase: { value: phase },
            aspect: { value: ribbonHeight / ribbonWidth },
            bend: { value: new THREE.Vector2(...bend) },
            opacity: { value: 0 },
            glow: { value: GLOW },
            spread: { value: spread },
          },
          vertexShader: ribbonVertex,
          fragmentShader: ribbonFragment,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending, // light adds up
          side: THREE.DoubleSide,
        });
        return {
          material,
          position: [(column - 0.5) * width, (Math.random() - 0.5) * height * 0.15, (Math.random() - 0.5) * height * DEPTH] as [number, number, number],
          rotation: [0, (Math.random() - 0.5) * 2 * TURN, (Math.random() - 0.5) * 0.12] as [number, number, number],
          scale: [ribbonWidth, ribbonHeight, ribbonWidth] as [number, number, number],
          brightness: BRIGHT * (0.6 + 0.6 * Math.random()),
          column: Math.min(1, Math.max(0, column)),
          phase,
          spread,
          bend,
        };
      }),
    [soft, width, height],
  );

  // One beam: two crossed strips in one shape, so they bend together.
  const beam = useMemo(() => {
    const a = new THREE.PlaneGeometry(1, 1, 1, 48);
    const b = new THREE.PlaneGeometry(1, 1, 1, 48).rotateY(Math.PI / 2);
    const merged = mergeGeometries([a, b])!;
    a.dispose();
    b.dispose();
    return merged;
  }, []);
  useEffect(() => () => beam.dispose(), [beam]);
  const clock = useRef(0); // the ribbons' time, for working out where they are now

  // Tell the butterfly where the ribbons are and what colour they are.
  useEffect(() => {
    if (!share) return;
    const pixels = softCanvas.getContext("2d")!.getImageData(0, 0, softCanvas.width, softCanvas.height).data;
    share.current = {
      ribbons: ribbons.map((r) => ({
        x: r.position[0],
        y: r.position[1],
        z: r.position[2],
        reach: r.scale[0] * 0.45, // the bright core of the ribbon, with room for its swaying
        height: r.scale[1],
        column: r.column,
        spread: r.spread,
      })),
      centre: (i, along) => {
        const r = ribbons[i];
        const [cx, cz] = curve(along - 0.5, clock.current, r.phase, r.bend);
        const turn = r.rotation[1];
        const dx = cx * r.scale[1], dz = cz * r.scale[1]; // curves are in ribbon heights
        return [r.position[0] + dx * Math.cos(turn) + dz * Math.sin(turn), r.position[2] - dx * Math.sin(turn) + dz * Math.cos(turn)];
      },
      colourAt: (column, along) => {
        const x = Math.min(softCanvas.width - 1, Math.max(0, Math.floor(column * softCanvas.width)));
        const y = Math.min(softCanvas.height - 1, Math.max(0, Math.floor((1 - along) * softCanvas.height)));
        const i = (y * softCanvas.width + x) * 4;
        return [pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255];
      },
    };
    return () => {
      share.current = null;
    };
  }, [share, ribbons, softCanvas]);

  const ghost = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { photo: { value: photo }, opacity: { value: 0 } },
        vertexShader: ghostVertex,
        fragmentShader: ghostFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [photo],
  );

  // The brightest spots of the picture become the sparkles, scattered in depth among the ribbons.
  const sparks = useMemo(() => {
    const S = 120;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = Math.max(1, Math.round((S * picture.image.height) / picture.image.width));
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(picture.image, 0, 0, c.width, c.height);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const lum = (x: number, y: number) => {
      const i = (y * c.width + x) * 4;
      return 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
    };
    const spots: { x: number; y: number; l: number }[] = [];
    for (let y = 1; y < c.height - 1; y++)
      for (let x = 1; x < c.width - 1; x++) {
        const l = lum(x, y);
        if (l < 120) continue;
        if (l >= lum(x - 1, y) && l >= lum(x + 1, y) && l >= lum(x, y - 1) && l >= lum(x, y + 1)) spots.push({ x, y, l });
      }
    spots.sort((a, b) => b.l - a.l);
    const chosen = spots.slice(0, SPARKS);
    while (chosen.length < SPARKS) chosen.push({ x: Math.random() * c.width, y: Math.random() * c.height, l: 0 });
    const position = new Float32Array(SPARKS * 3);
    const seed = new Float32Array(SPARKS);
    chosen.forEach((s, k) => {
      position.set([(s.x / c.width - 0.5) * width, (0.5 - s.y / c.height) * height, (Math.random() - 0.5) * height * DEPTH], k * 3);
      seed[k] = Math.random();
    });
    return { position, seed };
  }, [picture, width, height]);

  const sparkMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          time: { value: 0 },
          size: { value: SPARK_SIZE },
          pixelRatio: { value: pixelRatio },
          fall: { value: FALL * 0.5 },
          high: { value: height },
        },
        vertexShader: sparkVertex,
        fragmentShader: sparkFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [pixelRatio, height],
  );

  useEffect(
    () => () => {
      photo.dispose();
      soft.dispose();
      ribbons.forEach((r) => r.material.dispose());
      ghost.dispose();
      sparkMaterial.dispose();
    },
    [photo, soft, ribbons, ghost, sparkMaterial],
  );

  useFrame(() => {
    const t = (performance.now() - picture.start) / 1000;
    clock.current = t;
    const appear = Math.min(1, t / 3); // fades in over 3 seconds
    ribbons.forEach((r) => {
      r.material.uniforms.time.value = t;
      r.material.uniforms.opacity.value = appear * r.brightness;
    });
    ghost.uniforms.opacity.value = appear * GHOST;
    sparkMaterial.uniforms.time.value = t;
  });

  return (
    <group>
      {GHOST > 0 && (
        <mesh material={ghost} scale={[width, height, 1]}>
          <planeGeometry />
        </mesh>
      )}
      {ribbons.map((r, k) => (
        <group key={k} position={r.position} rotation={r.rotation} scale={r.scale}>
          {/* Two crossed strips: a beam with volume from every side. */}
          <mesh material={r.material} geometry={beam} />
        </group>
      ))}
      {SHOW_SPARKS && (
        <points material={sparkMaterial} frustumCulled={false}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[sparks.position, 3]} />
            <bufferAttribute attach="attributes-seed" args={[sparks.seed, 1]} />
          </bufferGeometry>
        </points>
      )}
    </group>
  );
}
