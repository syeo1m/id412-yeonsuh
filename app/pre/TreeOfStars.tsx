"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Picture } from "./CloudField";

// The picture breaks into stars, and a great glowing branch grows in the middle.
// At first the stars still form the picture; then they drift apart into the space around the
// branch, each keeping its colour and brightness from the picture. Brush over stars with the
// mouse star: the ones you linger on (about 5 seconds in all) brighten and quicken, then fly
// to the branch and unfold into glowing leaves in their own colours, one by one. Leaves stay
// and flutter gently, so the branch slowly fills with the picture's colours.

const ACROSS = 84; // stars across the picture
const PICTURE_WIDE = 11; // the picture's width at first (world units)
const PICTURE_HIGH = 6.2; // at most this high
const DRIFT_START = 2; // seconds: the stars hold the picture this long…
const DRIFT_TIME = 5; // …then spread apart over this long
const SPREAD = 1.25; // how much further out they end up
const DEPTH = 3; // how deep the cloud of stars becomes
const STAR_SIZE = [0.12, 0.05]; // world size: while still the picture, and once spread out

const TOUCH = 5; // seconds of brushing a star needs to become a leaf
const FORGET = 0.25; // how fast a half-touched star forgets (per second)
const REACH = 46; // px: how close the mouse star must be
const FLIGHT = 2.4; // seconds to fly to the branch
const UNFOLD = 1; // seconds for the leaf to open
const LEAF_SIZE = 0.2; // world units

const WARM: [number, number, number] = [1.0, 0.9, 0.66]; // the branch's glow

// ---------- shaders ----------
const starVertex = /* glsl */ `
  attribute vec3 tint;
  attribute float seed;
  attribute float touched; // 0–1: how close it is to becoming a leaf
  attribute float shown; // 0 once it has become a leaf
  uniform float size;
  uniform float scale; // px per world unit at distance 1
  uniform float time;
  varying vec3 vTint;
  varying float vAlpha;
  void main() {
    float twinkle = 0.65 + 0.35 * sin(time * (1.0 + seed * 2.0 + touched * 10.0) + seed * 40.0);
    vTint = tint * (1.0 + touched * 1.2);
    vAlpha = shown * twinkle;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * (1.0 + touched * 1.6) * (0.75 + 0.5 * seed) * scale / -mv.z;
  }
`;
const starFragment = /* glsl */ `
  varying vec3 vTint;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 4.0) + exp(-d * d * 40.0) * 0.6;
    if (a * vAlpha < 0.004) discard;
    gl_FragColor = vec4(vTint * a * vAlpha, 1.0);
  }
`;

const branchVertex = /* glsl */ `
  attribute float height; // 0 at the trunk's foot … 1 at the highest tips
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vHeight;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vHeight = height;
    gl_Position = projectionMatrix * mv;
  }
`;
// Core: bright where it faces you. Halo (a fatter copy): soft light fading outwards.
const branchFragment = /* glsl */ `
  uniform vec3 colour;
  uniform float grown; // 0 → 1: the branch grows upwards
  uniform float time;
  uniform float halo;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vHeight;
  void main() {
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    float shown = smoothstep(grown, grown - 0.08, vHeight);
    float pulse = 0.85 + 0.15 * sin(time * 0.8 - vHeight * 6.0); // light running up the branch
    float light = halo > 0.5 ? pow(facing, 2.0) * 0.22 : 0.35 + 0.9 * pow(facing, 1.5);
    gl_FragColor = vec4(colour * light * pulse * shown, 1.0);
  }
`;

// ---------- the branch ----------
export type Spot = { at: THREE.Vector3; out: THREE.Vector3 }; // where a leaf can grow, and which way
export function growBranch() {
  const pieces: { curve: THREE.QuadraticBezierCurve3; radius: number; h0: number; h1: number }[] = [];
  const spots: Spot[] = [];
  const TOP = 4.6; // the tips reach about this high above the foot
  const grow = (start: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, depth: number) => {
    const end = start.clone().addScaledVector(dir, length);
    const bend = new THREE.Vector3((Math.random() - 0.5) * 0.3, (Math.random() - 0.3) * 0.2, (Math.random() - 0.5) * 0.3).multiplyScalar(length);
    const mid = start.clone().lerp(end, 0.5).add(bend);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const h = (y: number) => Math.min(1, Math.max(0, (y + 4.6) / (TOP + 4.6)));
    pieces.push({ curve, radius, h0: h(start.y), h1: h(end.y) });
    // Leaf spots along the thinner branches.
    if (depth >= 2) {
      const count = depth >= 4 ? 22 : 9;
      for (let k = 0; k < count; k++) {
        const t = 0.25 + Math.random() * 0.75;
        const at = curve.getPoint(t);
        const tangent = curve.getTangent(t);
        const out = new THREE.Vector3().randomDirection();
        out.addScaledVector(tangent, -out.dot(tangent)).normalize(); // sideways from the branch
        spots.push({ at: at.addScaledVector(out, radius + 0.08 + Math.random() * 0.12), out });
      }
    }
    if (depth >= 5) return;
    // Children fan out to both sides (around the view axis), with a little depth.
    const children = depth < 1 ? 2 : 2 + (Math.random() < 0.45 ? 1 : 0);
    const flip = Math.random() < 0.5 ? 1 : -1;
    for (let c = 0; c < children; c++) {
      const sideways = children === 2 ? (c === 0 ? 1 : -1) * flip : (c - 1) * flip; // -1, 0, 1
      const angle = sideways * (0.38 + Math.random() * 0.3) + (Math.random() - 0.5) * 0.12;
      const next = dir.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), angle);
      next.applyAxisAngle(new THREE.Vector3(1, 0, 0), (Math.random() - 0.5) * 0.5); // a little towards or away from you
      // Lower, thicker limbs reach out wide; the trunk's lean is corrected back upright.
      next.x *= depth < 2 ? 1.15 : 1;
      next.y = Math.max(next.y, 0.05);
      next.normalize();
      grow(end, next, length * (0.72 + Math.random() * 0.1) * (sideways === 0 ? 0.85 : 1), radius * 0.66, depth + 1);
    }
  };
  grow(new THREE.Vector3(0, -4.6, 0), new THREE.Vector3(0, 1, 0), 2.9, 0.22, 0);
  return { pieces, spots };
}

function tubeWithHeight(piece: { curve: THREE.QuadraticBezierCurve3; radius: number; h0: number; h1: number }, scale: number) {
  const g = new THREE.TubeGeometry(piece.curve, 16, piece.radius * scale, 8, false);
  const count = g.attributes.position.count;
  const height = new Float32Array(count);
  const rings = 17, per = count / rings;
  for (let i = 0; i < count; i++) height[i] = THREE.MathUtils.lerp(piece.h0, piece.h1, Math.floor(i / per) / (rings - 1));
  g.setAttribute("height", new THREE.BufferAttribute(height, 1));
  return g;
}

// ---------- the leaf picture ----------
function leafTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const shape = new Path2D(`M ${S / 2} ${S * 0.08} C ${S * 0.86} ${S * 0.3} ${S * 0.8} ${S * 0.72} ${S / 2} ${S * 0.94} C ${S * 0.2} ${S * 0.72} ${S * 0.14} ${S * 0.3} ${S / 2} ${S * 0.08} Z`);
  ctx.shadowColor = "rgba(255,255,255,0.9)";
  ctx.shadowBlur = 14;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fill(shape);
  ctx.shadowBlur = 0;
  // Lighter middle, a faint vein.
  const g = ctx.createRadialGradient(S / 2, S * 0.45, 2, S / 2, S * 0.5, S * 0.45);
  g.addColorStop(0, "rgba(255,255,255,0.5)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fill(shape);
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(S / 2, S * 0.12);
  ctx.quadraticCurveTo(S * 0.53, S * 0.5, S / 2, S * 0.92);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  return t;
}

type Leaf = { star: number; from: THREE.Vector3; spot: Spot; since: number; size: number; twist: number; seed: number };

export function TreeOfStars({ picture, mouse }: { picture: Picture; mouse: React.RefObject<{ x: number; y: number }> }) {
  const { size, gl } = useThree();
  const points = useRef<THREE.Points>(null);
  const leavesMesh = useRef<THREE.InstancedMesh>(null);
  const leaves = useRef<Leaf[]>([]);

  // The stars: one per spot of the picture, with its colour and brightness.
  const stars = useMemo(() => {
    const a = picture.image.width / picture.image.height;
    const W = Math.min(PICTURE_WIDE, PICTURE_HIGH * a), H = W / a;
    const cols = ACROSS, rows = Math.max(1, Math.round(ACROSS / a));
    const c = document.createElement("canvas");
    c.width = cols;
    c.height = rows;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(picture.image, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    const n = cols * rows;
    const base = new Float32Array(n * 3), depth = new Float32Array(n), tint = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        base.set([((i + 0.5) / cols - 0.5) * W + (Math.random() - 0.5) * (W / cols) * 0.6, (0.5 - (j + 0.5) / rows) * H + (Math.random() - 0.5) * (H / rows) * 0.6, 0], k * 3);
        depth[k] = (Math.random() - 0.5) * 2;
        tint.set([px[k * 4] / 255, px[k * 4 + 1] / 255, px[k * 4 + 2] / 255], k * 3);
        seed[k] = Math.random();
      }
    return {
      n,
      base,
      depth,
      tint,
      seed,
      position: new Float32Array(n * 3),
      touched: new Float32Array(n),
      touch: new Float32Array(n),
      shown: new Float32Array(n).fill(1),
    };
  }, [picture]);

  const starMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { size: { value: STAR_SIZE[0] }, scale: { value: 1 }, time: { value: 0 } },
        vertexShader: starVertex,
        fragmentShader: starFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );

  // The branch.
  const branch = useMemo(() => {
    const { pieces, spots } = growBranch();
    const mat = (halo: boolean) =>
      new THREE.ShaderMaterial({
        uniforms: { colour: { value: new THREE.Color(...WARM) }, grown: { value: 0 }, time: { value: 0 }, halo: { value: halo ? 1 : 0 } },
        vertexShader: branchVertex,
        fragmentShader: branchFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: halo ? THREE.BackSide : THREE.FrontSide,
      });
    const core = mat(false), halo = mat(true);
    const cores = pieces.map((p) => tubeWithHeight(p, 1));
    const halos = pieces.map((p) => tubeWithHeight(p, 4.5));
    // Shuffle the leaf spots, so leaves appear all over the crown.
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    return { core, halo, cores, halos, spots };
  }, []);

  const leafMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: leafTexture(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [],
  );

  useEffect(
    () => () => {
      starMaterial.dispose();
      branch.core.dispose();
      branch.halo.dispose();
      branch.cores.forEach((g) => g.dispose());
      branch.halos.forEach((g) => g.dispose());
      leafMaterial.map?.dispose();
      leafMaterial.dispose();
    },
    [starMaterial, branch, leafMaterial],
  );

  const tmp = useMemo(
    () => ({ v: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(), e: new THREE.Euler(), c: new THREE.Color(), p: new THREE.Vector3() }),
    [],
  );

  useFrame((state, delta) => {
    const t = (performance.now() - picture.start) / 1000;
    const dt = Math.min(delta, 0.05);
    const camera = state.camera as THREE.PerspectiveCamera;
    const drift = THREE.MathUtils.smoothstep(t, DRIFT_START, DRIFT_START + DRIFT_TIME);

    // Branch grows in over the first 4 seconds.
    const grown = Math.min(1.08, t / 4);
    for (const m of [branch.core, branch.halo]) {
      m.uniforms.grown.value = grown;
      m.uniforms.time.value = t;
    }

    // Stars: hold the picture, then drift apart and float; brushing them counts up.
    starMaterial.uniforms.time.value = t;
    starMaterial.uniforms.size.value = THREE.MathUtils.lerp(STAR_SIZE[0], STAR_SIZE[1], drift);
    starMaterial.uniforms.scale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const mx = mouse.current.x, my = mouse.current.y;
    const mouseOn = mx > -9000;
    const { n, base, depth, position, touch, touched, shown, seed } = stars;
    for (let k = 0; k < n; k++) {
      const s = seed[k];
      const fx = Math.sin(t * 0.21 + s * 30) * 0.06 * drift, fy = Math.cos(t * 0.17 + s * 20) * 0.06 * drift;
      const x = base[k * 3] * (1 + (SPREAD - 1) * drift) + fx;
      const y = base[k * 3 + 1] * (1 + (SPREAD - 1) * drift) + fy;
      const z = depth[k] * DEPTH * drift;
      position[k * 3] = x;
      position[k * 3 + 1] = y;
      position[k * 3 + 2] = z;
      if (shown[k] === 0) continue;
      // Brushing: only once the stars have spread out.
      let near = false;
      if (mouseOn && drift >= 1) {
        tmp.v.set(x, y, z).project(camera);
        const sx = ((tmp.v.x + 1) / 2) * size.width, sy = ((1 - tmp.v.y) / 2) * size.height;
        near = Math.abs(sx - mx) < REACH && Math.abs(sy - my) < REACH && Math.hypot(sx - mx, sy - my) < REACH;
      }
      touch[k] = near ? touch[k] + dt : Math.max(0, touch[k] - FORGET * dt);
      touched[k] = Math.min(1, touch[k] / TOUCH);
      if (touch[k] >= TOUCH) {
        // It becomes a leaf: fly to a free spot on the branch.
        shown[k] = 0;
        touched[k] = 0;
        const list = leaves.current;
        const spot = branch.spots[list.length % branch.spots.length];
        list.push({ star: k, from: new THREE.Vector3(x, y, z), spot, since: t, size: LEAF_SIZE * (0.75 + Math.random() * 0.6), twist: Math.random() * Math.PI * 2, seed: Math.random() * 10 });
      }
    }
    const geo = points.current!.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.touched.needsUpdate = true;
    geo.attributes.shown.needsUpdate = true;

    // Leaves: fly as a bright speck along an arc, then unfold on the branch and flutter.
    const mesh = leavesMesh.current!;
    const list = leaves.current;
    mesh.count = list.length;
    list.forEach((leaf, i) => {
      const age = t - leaf.since;
      const fly = THREE.MathUtils.smoothstep(age, 0, FLIGHT);
      tmp.p.lerpVectors(leaf.from, leaf.spot.at, fly);
      tmp.p.y += Math.sin(fly * Math.PI) * 1.2; // a lifting arc
      const open = THREE.MathUtils.smoothstep(age, FLIGHT * 0.85, FLIGHT + UNFOLD);
      const pop = open < 1 ? open * (1 + 0.25 * Math.sin(open * Math.PI)) : 1;
      const sz = leaf.size * (0.18 + 0.82 * pop);
      // Facing out from the branch, turned its own way, fluttering.
      tmp.q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), leaf.spot.out);
      tmp.e.set(Math.sin(t * 1.3 + leaf.seed) * 0.25 * open, Math.sin(t * 0.9 + leaf.seed * 2) * 0.2 * open, leaf.twist);
      tmp.q.multiply(new THREE.Quaternion().setFromEuler(tmp.e));
      tmp.s.set(sz * 0.7, sz, sz);
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      mesh.setMatrixAt(i, tmp.m);
      // Its colour: the star's, a little brighter so it glows.
      const k = leaf.star;
      tmp.c.setRGB(stars.tint[k * 3], stars.tint[k * 3 + 1], stars.tint[k * 3 + 2]);
      tmp.c.lerp(new THREE.Color(1, 1, 1), 0.12).multiplyScalar(1.4 + (1 - open) * 1.5);
      mesh.setColorAt(i, tmp.c);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      {/* The branch: a soft halo, then its glowing core */}
      {branch.halos.map((g, i) => (
        <mesh key={`h${i}`} geometry={g} material={branch.halo} />
      ))}
      {branch.cores.map((g, i) => (
        <mesh key={`c${i}`} geometry={g} material={branch.core} />
      ))}
      {/* The stars */}
      <points ref={points} material={starMaterial} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[stars.position, 3]} />
          <bufferAttribute attach="attributes-tint" args={[stars.tint, 3]} />
          <bufferAttribute attach="attributes-seed" args={[stars.seed, 1]} />
          <bufferAttribute attach="attributes-touched" args={[stars.touched, 1]} />
          <bufferAttribute attach="attributes-shown" args={[stars.shown, 1]} />
        </bufferGeometry>
      </points>
      {/* The leaves (one slot for every star) */}
      <instancedMesh ref={leavesMesh} args={[undefined, leafMaterial, stars.n]} frustumCulled={false}>
        <planeGeometry />
      </instancedMesh>
    </group>
  );
}
