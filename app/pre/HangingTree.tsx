"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Picture } from "./CloudField";
import { estimateDepth, nearAt, type DepthMap } from "./depth";
import { makeButterflyTexture } from "./butterflyShape";

// A great tree of tiny blue-white lights, its branches spreading wide like an umbrella. From the
// tips of its branches, strands of light come pouring down ("촤르륵"), and the strands are the
// picture: from one spot in front of the tree (a faint ring on the ground) they line up exactly
// into it, each a tiny butterfly (the one from photo-upload) in its own spot's colour. Really they hang all through the tree in 3D: the
// photo's depth (an AI model, Depth Anything V2, see depth.ts) decides where each part hangs.
// Near parts hang from branches at the front of the crown, far parts from the back, and a
// column of the picture that goes from near to far (a face, then the wall behind it) is split
// into several strands, each from its own branch. Every light sits on the line from the ring
// through its point of the picture, so from there it is the photo; anywhere else you walk
// among the hanging strands. Above the picture, each strand is a thread of blue-white lights
// down from its branch tip.

const EYE_HEIGHT = 1.6;
const GROUND = -5.6;
const EYE_Y = GROUND + EYE_HEIGHT;
const SPOT = { x: 0, y: EYE_Y, z: 18 }; // where the picture lines up (the ring on the ground)
const CROWN = { x: 0, y: 3.0, z: -0.3 }; // the crown's middle
const CROWN_R = { x: 6.2, y: 2.0, z: 3.6 }; // and its size: wide, flat, deep
const COLUMNS = 90; // strands across the picture (fewer: a looser, less exact picture)
const ROW_SQUASH = 1.15; // lights along a strand are this much closer than across
const PICTURE_WIDE = 14.5; // the picture's width (at the plane z = 0): wider than the crown, its sides are cut off where no branch is
const PICTURE_HIGH = 9.5; // at most this high
const PICTURE_TOP = CROWN.y + CROWN_R.y; // its top edge, at the top of the crown: each strand starts right at its branch tip, so the top is cut off along the tree's shape
const REACH = 0.2; // a strand's branch may be this far to the side of it (seen from the ring); further, that part of the picture is left out
const HOLDS_PER_UNIT = 10; // places to hang a strand from, per unit of branch
const PIECE = [0.4, 1.3]; // inside the crown, strands are cut into pieces this long, each hung from its own branch, so the picture spreads over all of them
const CROWN_LOW = CROWN.y - CROWN_R.y * 0.7; // below this, strands just hang on down
const DEPTH_REACH = 1; // the picture's depth spans this much of the crown's depth, front to back
const DEPTH_WEIGHT = 1.2; // how strongly a strand keeps to its depth when choosing a branch
const SHARE = 0.5; // how much a branch place already used is avoided (spreads the strands over every branch)
const SPLIT = 0.14; // a strand ends where the depth jumps more than this (0..1), and another begins
const LOCAL_DEPTH = 1.2; // depth differences within a strand
const BEAD_SCATTER = 0.05; // a little random depth for each light
// The butterflies, as in photo-upload (screen/Scene.tsx, screen/shader.ts):
const SIZE = 0.13; // a butterfly's size (the square around it, glow included; the wings are 0.7 of it)
const THICK = 0.06; // the wings' thickness, a part of SIZE
const SOFT = 1.2; // butterflies nearer to the camera than this get fainter (big, soft, out of focus)
const SPIN = 0.8; // how fast butterflies turn in 3D (radians per second, on average; each its own speed)
const WANDER = 2; // how far they wander, compared with photo-upload's
const TWINKLE = 0.5; // how much each one glints now and then (0 = not)
const VIVID = 1.45; // the photo's colours, more saturated (1 = as they are)
const CONTRAST = 1.2; // and a little more contrast (1 = as it is)
const SHADE_MIN = 0.7; // a butterfly seen edge-on keeps this much of its colour (photo-upload: 0.35)
const HEM = 1.8; // strands end anywhere up to this much above the picture's bottom: a ragged hem, with room under it
const DRIP = 2.2; // seconds for a strand to pour down
const DRIP_SPREAD = 6; // strands start pouring within this many seconds
const TREE_LIGHTS = 40000;
const TREE_COLOUR: [number, number, number] = [0.72, 0.85, 1.0];
const WALK_SPEED = 3.2; // units a second
const TURN_SPEED = 1.4; // radians a second
const ROAM = 30; // how far from the tree you can walk

// ---------- the butterflies (the picture) ----------
// From photo-upload (screen/shader.ts): every butterfly is a small 3D object, two wings hinged at
// the middle, each a thin card with the wing shape on it in two layers (the wing, and a darker
// one behind it: its thickness). All are drawn at once (instancing). Each one keeps wandering a
// little, beats its wings, keeps turning in 3D (around, nodding, rolling), is brighter when its
// wings face you, and they are added together on the screen, so they glow. Here, instead of
// gathering from a cloud, they pour down their strand from the branch, and glint now and then.
const wingVertex = /* glsl */ `
  uniform float uTime;     // seconds since the strands began
  uniform float uDrip;     // seconds for a strand to pour down
  uniform float uScale;
  uniform float uThick;
  uniform float uSpin;
  uniform float uSoft;
  attribute float aSide;   // -1 = left wing, 1 = right wing
  attribute float aLayer;  // 0 = the wing, 1 = its darker back layer
  attribute vec3 aTarget;  // its place on the strand
  attribute vec3 aColour;
  attribute float aSeed;
  attribute float aDrop;   // 0 at the top of its strand … 1 at the bottom
  attribute float aDelay;  // when its strand starts pouring
  varying vec2 vUv;
  varying vec3 vColour;
  varying float vShade;
  varying float vLayer;

  mat3 turnX(float a) { return mat3(1.0, 0.0, 0.0, 0.0, cos(a), sin(a), 0.0, -sin(a), cos(a)); }
  mat3 turnY(float a) { return mat3(cos(a), 0.0, -sin(a), 0.0, 1.0, 0.0, sin(a), 0.0, cos(a)); }
  mat3 turnZ(float a) { return mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0); }

  void main() {
    // Pouring down: it appears when the pour reaches it.
    float drip = clamp((uTime - aDelay) / uDrip, 0.0, 1.0);
    float shown = smoothstep(aDrop - 0.04, aDrop, drip);
    vec3 centre = aTarget;
    centre.x += sin(uTime * 0.55 + aDelay * 3.0) * 0.03 * aDrop; // the strand sways, more at the bottom
    centre.z += sin(uTime * 0.4 + aDelay * 2.0) * 0.04 * aDrop;

    // Always moving: each butterfly wanders on its own slow loop.
    float phase = aSeed * 6.2832;
    centre.x += (sin(uTime * 0.37 + phase * 3.0) * 0.025 + sin(uTime * 0.91 + phase * 7.0) * 0.01) * ${WANDER.toFixed(1)};
    centre.y += (cos(uTime * 0.43 + phase * 5.0) * 0.025 + cos(uTime * 0.83 + phase * 2.0) * 0.01) * ${WANDER.toFixed(1)};
    centre.z += sin(uTime * 0.6 + phase) * 0.08 * ${WANDER.toFixed(1)};

    // The wing beat: the wing turns up around the hinge.
    float speed = 4.0 + 5.0 * fract(aSeed * 41.0);
    float beat = 0.15 + 1.1 * (0.5 + 0.5 * sin(uTime * speed + aSeed * 50.0));
    vec3 corner = vec3(aSide * position.x * 0.5 * cos(beat), position.y, -position.x * 0.5 * sin(beat));
    vec3 normal = vec3(aSide * sin(beat), 0.0, cos(beat));
    corner -= normal * aLayer * uThick;

    // Turning in 3D: all the way around, nodding, rolling, each on its own rhythm.
    float spin = (0.3 + 0.7 * fract(aSeed * 53.0)) * (fract(aSeed * 61.0) < 0.5 ? -1.0 : 1.0);
    float yaw = phase * 3.0 + uTime * spin * uSpin;
    float pitch = sin(uTime * uSpin * (0.4 + 0.4 * fract(aSeed * 29.0)) + phase * 2.0) * 0.7;
    float roll = sin(uTime * uSpin * (0.3 + 0.4 * fract(aSeed * 37.0)) + phase * 5.0) * 0.6;
    mat3 pose = turnY(yaw) * turnX(pitch) * turnZ(roll);
    vec3 world = centre + pose * corner * uScale * shown;

    vec4 viewPosition = modelViewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * viewPosition;

    // Wings facing you are brighter; edge-on, darker. Very near you, fainter (out of focus).
    vec3 viewNormal = normalize(normalMatrix * (pose * normal));
    vShade = (${SHADE_MIN.toFixed(2)} + ${(1 - SHADE_MIN).toFixed(2)} * abs(viewNormal.z)) * clamp(-viewPosition.z / uSoft, 0.2, 1.0);
    // A glint now and then, each on its own rhythm.
    vShade *= 1.0 + ${TWINKLE.toFixed(2)} * pow(0.5 + 0.5 * sin(uTime * (1.3 + 2.0 * fract(aSeed * 17.0)) + aSeed * 90.0), 12.0);

    vUv = vec2(0.5 + 0.5 * position.x, position.y + 0.5); // both wings show the right half (the left mirrored)
    vColour = aColour;
    vLayer = aLayer;
  }
`;
const wingFragment = /* glsl */ `
  uniform sampler2D uButterfly; // green: the wings, red: the wings and their glow
  varying vec2 vUv;
  varying vec3 vColour;
  varying float vShade;
  varying float vLayer;
  void main() {
    vec4 butterfly = texture2D(uButterfly, vUv);
    float light = max(butterfly.g, butterfly.r * 0.55);
    if (light < 0.01) discard;
    vec3 colour = vColour * vShade * (vLayer > 0.5 ? 0.35 : 1.0);
    gl_FragColor = vec4(colour * light, 0.85);
  }
`;

// A colour of the photo, made more vivid (more saturated, more contrast), so it reads clearly.
function vivid(r255: number, g255: number, b255: number): [number, number, number] {
  const c = [r255 / 255, g255 / 255, b255 / 255];
  const grey = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  return c.map((v) => Math.min(1, Math.max(0, (grey + (v - grey) * VIVID - 0.5) * CONTRAST + 0.5))) as [number, number, number];
}

// One butterfly's wings, the same for all: a left and a right card, each in two layers.
// x: from the hinge (0) out (1). Per butterfly: its place, colour, seed and place in its strand.
function makeWings(strands: { position: Float32Array; tint: Float32Array; seed: Float32Array; drop: Float32Array; delay: Float32Array }) {
  const corners: number[] = [], sides: number[] = [], layers: number[] = [], index: number[] = [];
  for (const side of [-1, 1])
    for (const layer of [0, 1]) {
      const first = corners.length / 3;
      corners.push(0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0);
      sides.push(side, side, side, side);
      layers.push(layer, layer, layer, layer);
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners), 3));
  geometry.setAttribute("aSide", new THREE.BufferAttribute(new Float32Array(sides), 1));
  geometry.setAttribute("aLayer", new THREE.BufferAttribute(new Float32Array(layers), 1));
  geometry.setAttribute("aTarget", new THREE.InstancedBufferAttribute(strands.position, 3));
  geometry.setAttribute("aColour", new THREE.InstancedBufferAttribute(strands.tint, 3));
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(strands.seed, 1));
  geometry.setAttribute("aDrop", new THREE.InstancedBufferAttribute(strands.drop, 1));
  geometry.setAttribute("aDelay", new THREE.InstancedBufferAttribute(strands.delay, 1));
  geometry.instanceCount = strands.seed.length;
  return geometry;
}

// ---------- the tree's lights ----------
const sparkVertex = /* glsl */ `
  attribute float seed;
  attribute float height; // 0 at the roots … 1 at the top, for lighting up
  attribute float bright;
  uniform float time;
  uniform float scale;
  uniform float grown;
  varying float vBright;
  void main() {
    vBright = bright * (0.4 + 0.6 * pow(0.5 + 0.5 * sin(time * (0.7 + seed * 2.5) + seed * 50.0), 3.0)) * smoothstep(grown, grown - 0.05, height);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (0.025 + 0.035 * seed) * scale / -mv.z;
  }
`;
const sparkFragment = /* glsl */ `
  uniform vec3 colour;
  varying float vBright;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = exp(-d * d * 4.0) + exp(-d * d * 40.0) * 0.8;
    gl_FragColor = vec4(colour * a * vBright, 1.0);
  }
`;
const groundVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const groundFragment = /* glsl */ `
  uniform vec3 colour;
  varying vec3 vWorld;
  void main() {
    vec2 q = vWorld.xz;
    float glow = exp(-dot(q, q) * 0.05) * 0.08;
    // A faint ring on the ground where the picture lines up.
    float r = length(q - vec2(${SPOT.x.toFixed(2)}, ${SPOT.z.toFixed(2)}));
    float ring = exp(-pow((r - 0.55) / 0.04, 2.0)) * 0.3;
    gl_FragColor = vec4(vec3(0.01, 0.012, 0.02) + colour * (glow + ring), 1.0);
  }
`;

// ---------- the tree ----------
type Piece = { curve: THREE.Curve<THREE.Vector3>; radius: number; h0: number; h1: number; bright: number };
const heightOf = (y: number) => Math.min(1, Math.max(0, (y - GROUND) / (CROWN.y + CROWN_R.y - GROUND)));
function piece(a: THREE.Vector3, b: THREE.Vector3, radius: number, wiggle: number, bright = 1): Piece {
  const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3().randomDirection().multiplyScalar(a.distanceTo(b) * wiggle));
  return { curve: new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone()), radius, h0: heightOf(a.y), h1: heightOf(b.y), bright };
}
// A wide umbrella of a crown: limbs out and up from the fork, sub-branches and twigs bending
// down, so most tips are around and under the crown, at every depth.
function growTree() {
  const pieces: Piece[] = [];
  const tips: THREE.Vector3[] = [];
  const centre = new THREE.Vector3(CROWN.x, CROWN.y, CROWN.z);
  const inCrown = (d: THREE.Vector3, share: number) =>
    new THREE.Vector3(centre.x + d.x * CROWN_R.x * share, centre.y + d.y * CROWN_R.y * share, centre.z + d.z * CROWN_R.z * share);
  const jitter = (v: THREE.Vector3, amount: number) => v.add(new THREE.Vector3().randomDirection().multiplyScalar(amount * Math.random()));
  const foot = new THREE.Vector3(0, GROUND, CROWN.z - 0.4);
  const fork = new THREE.Vector3(0.1, CROWN.y - 2.2, CROWN.z - 0.2);
  pieces.push(piece(foot, fork, 0.55, 0.03, 0.45), piece(fork, centre, 0.3, 0.06, 0.6));
  const LIMBS = 14;
  for (let l = 0; l < LIMBS; l++) {
    const angle = (l / LIMBS) * Math.PI * 2 + Math.random() * 0.3;
    const d = new THREE.Vector3(Math.cos(angle), 0.35 + Math.random() * 0.4, Math.sin(angle)).normalize();
    const limbEnd = inCrown(d, 0.55 + Math.random() * 0.15);
    pieces.push(piece(fork, limbEnd, 0.2, 0.08));
    for (let s = 0; s < 5; s++) {
      const d2 = jitter(d.clone(), 0.6);
      d2.y -= 0.25;
      d2.normalize();
      const subEnd = inCrown(d2, 0.8 + Math.random() * 0.1);
      pieces.push(piece(limbEnd, subEnd, 0.09, 0.1));
      for (let k = 0; k < 8; k++) {
        const d3 = jitter(d2.clone(), 0.5);
        d3.y -= 0.35;
        d3.normalize();
        const tip = inCrown(d3, 0.95 + Math.random() * 0.12);
        pieces.push(piece(subEnd, tip, 0.035, 0.12));
        tips.push(tip);
      }
    }
  }
  for (let r = 0; r < 12; r++) {
    const angle = (r / 12) * Math.PI * 2 + Math.random() * 0.4;
    const len = 2 + Math.random() * 3;
    pieces.push(piece(foot.clone().setY(GROUND + 0.7), new THREE.Vector3(Math.cos(angle) * len, GROUND, foot.z + Math.sin(angle) * len * 0.7), 0.09, 0.05, 0.8));
  }
  return { pieces, tips };
}

// The photo as a small JPEG (for the depth model).
function photoData(image: HTMLImageElement) {
  const side = 640, k = Math.min(1, side / Math.max(image.width, image.height));
  const c = document.createElement("canvas");
  c.width = Math.round(image.width * k);
  c.height = Math.round(image.height * k);
  c.getContext("2d")!.drawImage(image, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.9);
}

export function HangingTree({ picture }: { picture: Picture }) {
  const tree = useMemo(() => growTree(), []);
  // The photo's depth, from the model (a few seconds; the first time it downloads it, ~27 MB).
  // Until then only the tree; if it fails, a rough guess from the photo itself.
  const [depth, setDepth] = useState<{ map: DepthMap | null; at: number } | null>(null);
  useEffect(() => {
    let current = true;
    estimateDepth(photoData(picture.image))
      .then((map) => current && setDepth({ map, at: performance.now() }))
      .catch((error) => {
        console.warn("depth estimation failed, guessing from the photo", error);
        if (current) setDepth({ map: null, at: performance.now() });
      });
    return () => {
      current = false;
    };
  }, [picture]);

  // ---- The strands ----
  const strands = useMemo(() => {
    if (!depth) return null;
    const a = picture.image.width / picture.image.height;
    const W = Math.min(PICTURE_WIDE, PICTURE_HIGH * a), H = W / a;
    const cols = COLUMNS, rows = Math.max(2, Math.round((COLUMNS / a) * ROW_SQUASH));
    const c = document.createElement("canvas");
    c.width = cols;
    c.height = rows;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(picture.image, 0, 0, cols, rows);
    const px = ctx.getImageData(0, 0, cols, rows).data;
    // Nearness of each cell (0 = far, 1 = near): the model's, averaged over the cell.
    const near = new Float32Array(cols * rows);
    if (depth.map) {
      const map = depth.map;
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < cols; i++) {
          let s = 0;
          for (const [du, dv] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) s += nearAt(map, (i + du) / cols, (j + dv) / rows);
          near[j * cols + i] = s / 4;
        }
    } else near.set(guessDepth(px, cols, rows));
    // Spread the depths evenly from near to far (by rank), so as many strands hang from the back
    // of the crown as from the front, and the whole tree is used.
    {
      const order = Array.from(near.keys()).sort((a, b) => near[a] - near[b]);
      const even = new Float32Array(near.length);
      order.forEach((k, rank) => (even[k] = rank / Math.max(1, order.length - 1)));
      near.set(even);
    }

    // Where a point at depth z must be to sit on the line from SPOT through picture point (x, y).
    const onRay = (x: number, y: number, z: number) => {
      const t = (SPOT.z - z) / SPOT.z;
      return new THREE.Vector3(SPOT.x + (x - SPOT.x) * t, SPOT.y + (y - SPOT.y) * t, z);
    };
    // Places to hang a strand from: anywhere along the branches (not the roots).
    const holds: THREE.Vector3[] = [];
    for (const p of tree.pieces) {
      const n = Math.ceil(p.curve.getLength() * HOLDS_PER_UNIT);
      for (let m = 0; m < n; m++) {
        const at = p.curve.getPoint((m + Math.random()) / n);
        if (at.y > GROUND + 1.5) holds.push(at);
      }
    }
    const used = new Float32Array(holds.length);
    const seen = holds.map((p) => {
      const t = SPOT.z / (SPOT.z - p.z);
      return { x: SPOT.x + (p.x - SPOT.x) * t, y: SPOT.y + (p.y - SPOT.y) * t };
    });

    const pos: number[] = [], tin: number[] = [], drp: number[] = [], dly: number[] = [], sd: number[] = [];
    const threads: Piece[] = [];
    for (let i = 0; i < cols; i++) {
      const xs = ((i + 0.5) / cols - 0.5) * W;
      // Split the column where its depth jumps: each run of similar depth is one strand.
      let j0 = 0;
      // Where this strand ends: somewhere above the picture's bottom.
      const end = Math.max(2, rows - Math.floor((Math.random() * HEM * rows) / H));
      while (j0 < end) {
        const base = near[j0 * cols + i];
        let j1 = j0 + 1;
        const run = Math.max(1, Math.round(((PIECE[0] + Math.random() * (PIECE[1] - PIECE[0])) / H) * rows));
        const rowY = (j: number) => PICTURE_TOP - (j / rows) * H;
        while (j1 < end && Math.abs(near[j1 * cols + i] - base) < SPLIT && (j1 - j0 < run || rowY(j1) < CROWN_LOW)) j1++;
        let mean = 0;
        for (let j = j0; j < j1; j++) mean += near[j * cols + i];
        mean /= j1 - j0;
        const top = PICTURE_TOP - (j0 / rows) * H;
        // Where on the tree it hangs from: right above it as seen from the ring, at its depth
        // (near → front), and as close to its top as can be, so it starts right at the branch.
        // Whatever of the strand is above that place is cut off.
        const wantZ = CROWN.z + (mean - 0.5) * 2 * CROWN_R.z * DEPTH_REACH;
        let best = -1, score = Infinity;
        holds.forEach((hold, k) => {
          const side = Math.abs(seen[k].x - xs);
          if (side > REACH) return;
          const gap = seen[k].y - top;
          const s = side * 6 + Math.abs(hold.z - wantZ) * DEPTH_WEIGHT + Math.abs(gap) * 0.8 + used[k] * SHARE + Math.random() * 0.3;
          if (s < score) {
            score = s;
            best = k;
          }
        });
        if (best < 0) {
          j0 = j1; // no branch here: this part of the picture is left out
          continue;
        }
        used[best]++;
        const tip = holds[best], tipY = seen[best].y;
        const delayS = 0.5 + Math.random() * DRIP_SPREAD;
        const first = Math.max(j0, Math.ceil(((PICTURE_TOP - tipY) / H) * rows - 0.5)); // the strand starts right at its tip
        for (let j = first; j < j1; j++) {
          const k = j * cols + i;
          const y = PICTURE_TOP - ((j + 0.5) / rows) * H;
          const z = tip.z + (near[k] - mean) * LOCAL_DEPTH + (Math.random() - 0.5) * 2 * BEAD_SCATTER;
          const p = onRay(xs, y, z);
          pos.push(p.x, p.y, p.z);
          tin.push(...vivid(px[k * 4], px[k * 4 + 1], px[k * 4 + 2]));
          drp.push((j - first + 1) / (j1 - first));
          dly.push(delayS);
          sd.push(Math.random());
        }
        // If it begins lower than its branch, a thread of lights runs down to it.
        if (first < j1 && tipY - top > 0.15) threads.push(piece(tip, onRay(xs, top, tip.z), 0.006, 0.01, 0.55));
        j0 = j1;
      }
    }
    return {
      position: new Float32Array(pos),
      tint: new Float32Array(tin),
      drop: new Float32Array(drp),
      delay: new Float32Array(dly),
      seed: new Float32Array(sd),
      threads,
    };
  }, [depth, picture, tree]);

  // ---- The tree's lights, along every branch (and the threads, once there are strands) ----
  const sparks = useMemo(() => {
    const pieces = [...tree.pieces, ...(strands?.threads ?? [])];
    const weights = pieces.map((p) => p.curve.getLength() * (0.3 + p.radius * 5));
    const total = weights.reduce((s, w) => s + w, 0);
    const sp = new Float32Array(TREE_LIGHTS * 3), sSeed = new Float32Array(TREE_LIGHTS), sHeight = new Float32Array(TREE_LIGHTS), sBright = new Float32Array(TREE_LIGHTS);
    let k = 0;
    pieces.forEach((p, pi) => {
      const count = Math.round((weights[pi] / total) * TREE_LIGHTS);
      for (let m = 0; m < count && k < TREE_LIGHTS; m++, k++) {
        const t = Math.random();
        const at = p.curve.getPoint(t).add(new THREE.Vector3().randomDirection().multiplyScalar(p.radius * (0.7 + Math.random() * 0.6)));
        sp.set([at.x, at.y, at.z], k * 3);
        sSeed[k] = Math.random();
        sHeight[k] = THREE.MathUtils.lerp(p.h0, p.h1, t);
        sBright[k] = p.bright;
      }
    });
    return { position: sp.subarray(0, k * 3), seed: sSeed.subarray(0, k), height: sHeight.subarray(0, k), bright: sBright.subarray(0, k) };
  }, [tree, strands]);

  const wings = useMemo(() => (strands ? makeWings(strands) : null), [strands]);
  useEffect(() => () => wings?.dispose(), [wings]);

  const materials = useMemo(() => {
    return {
      wings: new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uDrip: { value: DRIP },
          uScale: { value: SIZE },
          uThick: { value: THICK },
          uSpin: { value: SPIN },
          uSoft: { value: SOFT },
          uButterfly: { value: makeButterflyTexture() },
        },
        vertexShader: wingVertex,
        fragmentShader: wingFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
      spark: new THREE.ShaderMaterial({
        uniforms: { time: { value: 0 }, scale: { value: 1 }, grown: { value: 0 }, colour: { value: new THREE.Color(...TREE_COLOUR) } },
        vertexShader: sparkVertex,
        fragmentShader: sparkFragment,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      ground: new THREE.ShaderMaterial({ uniforms: { colour: { value: new THREE.Color(...TREE_COLOUR) } }, vertexShader: groundVertex, fragmentShader: groundFragment }),
    };
  }, []);
  useEffect(
    () => () => {
      (materials.wings.uniforms.uButterfly.value as THREE.Texture).dispose();
      Object.values(materials).forEach((m) => m.dispose());
    },
    [materials],
  );

  useFrame((state) => {
    const now = performance.now();
    const t = (now - picture.start) / 1000;
    const camera = state.camera as THREE.PerspectiveCamera;
    const scale = (state.size.height * state.gl.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const since = depth ? (now - depth.at) / 1000 : 0; // the strands pour down once the depth is known
    materials.wings.uniforms.uTime.value = since;
    materials.spark.uniforms.time.value = t;
    materials.spark.uniforms.scale.value = scale;
    materials.spark.uniforms.grown.value = Math.min(1.1, t / 3); // the tree lights up from the roots in 3 s
  });

  return (
    <group>
      <mesh material={materials.ground} rotation={[-Math.PI / 2, 0, 0]} position={[0, GROUND - 0.01, 0]}>
        <planeGeometry args={[80, 80]} />
      </mesh>
      <points key={sparks.seed.length} material={materials.spark} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[sparks.position, 3]} />
          <bufferAttribute attach="attributes-seed" args={[sparks.seed, 1]} />
          <bufferAttribute attach="attributes-height" args={[sparks.height, 1]} />
          <bufferAttribute attach="attributes-bright" args={[sparks.bright, 1]} />
        </bufferGeometry>
      </points>
      {/* The picture: its butterflies */}
      {wings && <mesh geometry={wings} material={materials.wings} frustumCulled={false} renderOrder={5} />}
    </group>
  );
}

// If the model fails: a rough guess of how near each spot of the picture is (1 = near, 0 = far), from cues a single
// photo gives: lower in the frame is usually nearer; sharp, detailed, colourful parts are
// usually the subject in front; plain, soft parts usually the background. Smoothed so whole
// objects move together. (An estimate, not a measurement.)
function guessDepth(px: Uint8ClampedArray, cols: number, rows: number) {
  const n = cols * rows;
  const lum = new Float32Array(n), sat = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const r = px[k * 4], g = px[k * 4 + 1], b = px[k * 4 + 2];
    lum[k] = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
    sat[k] = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  }
  const detail = new Float32Array(n);
  for (let j = 1; j < rows - 1; j++)
    for (let i = 1; i < cols - 1; i++) {
      const k = j * cols + i;
      detail[k] = Math.abs(lum[k + 1] - lum[k - 1]) + Math.abs(lum[k + cols] - lum[k - cols]);
    }
  const blur = (a: Float32Array, times: number) => {
    let src = a;
    for (let p = 0; p < times; p++) {
      const out = new Float32Array(n);
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < cols; i++) {
          let s = 0, c = 0;
          for (let dj = -2; dj <= 2; dj++)
            for (let di = -2; di <= 2; di++) {
              const x = i + di, y = j + dj;
              if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
              s += src[y * cols + x];
              c++;
            }
          out[j * cols + i] = s / c;
        }
      src = out;
    }
    return src;
  };
  const norm = (a: Float32Array) => {
    let lo = Infinity, hi = -Infinity;
    for (const v of a) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return a.map((v) => (hi > lo ? (v - lo) / (hi - lo) : 0.5));
  };
  const dn = norm(blur(detail, 3)), sn = norm(blur(sat, 2));
  const depth = new Float32Array(n);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      depth[k] = 0.4 * (j / (rows - 1)) + 0.4 * dn[k] + 0.2 * sn[k];
    }
  return blur(norm(depth), 1);
}

// Walking on the ground, starting on the ring in front of the tree, where the whole picture is
// seen: W S walk forwards and back, A D step left and right; the arrow keys turn your head
// (← → around, ↑ ↓ up and down).
type WalkKeys = { forward: boolean; back: boolean; stepLeft: boolean; stepRight: boolean; up: boolean; down: boolean; left: boolean; right: boolean };
export function Walk({ keys }: { keys: React.RefObject<WalkKeys> }) {
  const camera = useThree((state) => state.camera);
  const at = useRef(new THREE.Vector3(SPOT.x, SPOT.y, SPOT.z)); // on the ring, where the strands line up into the picture
  const yaw = useRef(0); // 0 faces the tree (−z)
  const pitch = useRef(Math.atan2((CROWN.y + CROWN_R.y * 0.3) - SPOT.y, SPOT.z - CROWN.z)); // looking up at the whole tree
  const move = useRef(new THREE.Vector2()); // x: to the right, y: forwards (units a second)
  const turn = useRef(0);
  const tilt = useRef(0);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const k = keys.current;
    const on = (key: keyof WalkKeys) => (k?.[key] ? 1 : 0);
    const ease = 1 - Math.exp(-6 * dt);
    turn.current += ((on("left") - on("right")) * TURN_SPEED - turn.current) * ease;
    tilt.current += ((on("up") - on("down")) * TURN_SPEED * 0.7 - tilt.current) * ease;
    const want = new THREE.Vector2(on("stepRight") - on("stepLeft"), on("forward") - on("back"));
    if (want.lengthSq() > 1) want.normalize();
    move.current.lerp(want.multiplyScalar(WALK_SPEED), ease);
    yaw.current += turn.current * dt;
    pitch.current = THREE.MathUtils.clamp(pitch.current + tilt.current * dt, -0.6, 1.45);
    const forward = new THREE.Vector3(-Math.sin(yaw.current), 0, -Math.cos(yaw.current));
    const right = new THREE.Vector3(Math.cos(yaw.current), 0, -Math.sin(yaw.current));
    at.current.addScaledVector(forward, move.current.y * dt).addScaledVector(right, move.current.x * dt);
    const flat = Math.hypot(at.current.x, at.current.z);
    if (flat > ROAM) at.current.multiplyScalar(ROAM / flat).setY(EYE_Y);
    camera.position.copy(at.current);
    camera.position.y += Math.sin((performance.now() / 1000) * 7) * 0.015 * (move.current.length() / WALK_SPEED); // a soft step
    const look = at.current.clone().add(forward.multiplyScalar(Math.cos(pitch.current)).setY(Math.sin(pitch.current)));
    camera.lookAt(look);
  });
  return null;
}
