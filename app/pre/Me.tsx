"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { AVATAR_FRAMES, AVATAR_HEIGHT, AVATAR_WIDTH, drawAvatarFrames } from "./avatar";
import type { LightShare } from "./LightFall";

// You are the butterfly. It stays in the middle of the screen and the world moves around it:
// the camera follows a little behind and above it, like a third-person game.
//   Space (hold): fly forward          arrow keys: turn left/right, tip up/down (no limits)
// It flaps while flying, glides when still, bobs gently and leans into turns.
// At first it is only a faint, see-through silhouette. Flying through a ribbon of light, its
// wings slowly pick up that ribbon's colours, layer upon layer: soft
// patches of all the colours along the ribbon (top to bottom), dabbed onto the wings,
// mirrored on both sides. They stay, so after several ribbons the wings are a patchwork of
// all the colours you flew through.

const SPEED = 2.2; // flying speed (units per second)
const TURN_SPEED = 1.1; // turning speed (radians per second)
const EASE_MOVE = 2; // how smoothly you speed up and slow down
const EASE_TURN = 5;
const SIZE = 1.05; // butterfly width (units)
const BEHIND = 2.4; // how far behind you the camera follows
const ABOVE = 0.4; // and how far above
const FOLLOW = 5; // how tightly the camera follows (higher = tighter)
const FLAP_SPEED = 9; // wing frames per second while flying
const START = new THREE.Vector3(0, 0, 7); // where you start: in front of the light
const DABS_PER_SECOND = 6; // colour patches added per second, right in the middle of a ribbon
const DAB_SIZE = [0.08, 0.18]; // patch sizes, between these (share of the wings' picture)
const DAB_STRENGTH = 0.3; // how much one patch covers (they build up, layer upon layer)
const SILHOUETTE = 0.22; // how visible the butterfly is before it has any colour (0 = invisible)
const VIVID = 1.7; // picked colours are made this much more colourful, so the patchwork glows
const DYE_MAX = 1; // how fully the wings can take on colours
const DYE_RES = 128; // the colour map's size, in px

// The butterfly's look: its own picture, dyed by the colour map of patches it has picked up.
// The dye keeps the wings' light and shade (bright parts stay bright), so it still looks like
// the same butterfly.
const dyeVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const dyeFragment = /* glsl */ `
  uniform sampler2D map;
  uniform sampler2D dye; // the patches of colour picked up: colour, and how much (alpha)
  uniform float most;
  uniform float silhouette;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(map, vUv);
    vec4 d = texture2D(dye, vUv);
    float light = dot(c.rgb, vec3(0.3, 0.59, 0.11));
    float amount = min(1.0, d.a * most);
    // Uncoloured: a faint pale silhouette. Coloured: the picked-up colours, with the wings'
    // light and shade, becoming more solid as the layers build up.
    vec3 ghost = vec3(0.75, 0.85, 0.95) * (0.5 + 0.5 * light);
    vec3 dyed = d.rgb * (0.45 + 0.9 * light) + vec3(0.08) * light;
    vec3 colour = mix(ghost, dyed, smoothstep(0.0, 0.25, amount));
    gl_FragColor = vec4(colour, c.a * (silhouette + (1.0 - silhouette) * amount));
  }
`;

export type Keys = { go: boolean; left: boolean; right: boolean; up: boolean; down: boolean };

const behind = new THREE.Vector3();
const bodyUp = new THREE.Vector3();

export function Me({ keys, active, share }: { keys: React.RefObject<Keys>; active: boolean; share?: React.RefObject<LightShare | null> }) {
  const mesh = useRef<THREE.Mesh>(null);
  const body = useMemo(() => new THREE.Object3D(), []); // where you are and which way you face
  const speed = useRef(0);
  const yawSpeed = useRef(0);
  const pitchSpeed = useRef(0);
  const camera = useThree((state) => state.camera);

  const frames = useMemo(() => drawAvatarFrames().map((canvas) => new THREE.CanvasTexture(canvas)), []);
  // The colour map: starts empty (see-through), patches are dabbed on as you fly through ribbons.
  const dye = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = DYE_RES;
    canvas.height = DYE_RES;
    return { canvas, ctx: canvas.getContext("2d")!, texture: new THREE.CanvasTexture(canvas), due: 0 };
  }, []);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { map: { value: frames[AVATAR_FRAMES] }, dye: { value: dye.texture }, most: { value: DYE_MAX }, silhouette: { value: SILHOUETTE } },
        vertexShader: dyeVertex,
        fragmentShader: dyeFragment,
        transparent: true,
        depthWrite: false,
      }),
    [frames, dye],
  );
  useEffect(
    () => () => {
      frames.forEach((f) => f.dispose());
      dye.texture.dispose();
      material.dispose();
    },
    [frames, dye, material],
  );

  // Start in front of the waterfall, the camera just behind you.
  useEffect(() => {
    body.position.copy(START);
    body.quaternion.identity();
    camera.position.copy(START).add(new THREE.Vector3(0, ABOVE, BEHIND));
    camera.up.set(0, 1, 0);
    camera.lookAt(START);
  }, [body, camera]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const k = keys.current;
    const on = (key: keyof Keys) => (active && k[key] ? 1 : 0);

    // Turning around your own up and your own side, so you can turn and loop freely.
    const turnEase = 1 - Math.exp(-EASE_TURN * dt);
    yawSpeed.current += ((on("left") - on("right")) * TURN_SPEED - yawSpeed.current) * turnEase;
    pitchSpeed.current += ((on("up") - on("down")) * TURN_SPEED - pitchSpeed.current) * turnEase;
    body.rotateY(yawSpeed.current * dt);
    body.rotateX(pitchSpeed.current * dt);
    speed.current += (on("go") * SPEED - speed.current) * (1 - Math.exp(-EASE_MOVE * dt));
    body.translateZ(-speed.current * dt);

    // The camera: a little behind and above you, catching up smoothly, always looking at you.
    behind.set(0, ABOVE, BEHIND).applyQuaternion(body.quaternion).add(body.position);
    camera.position.lerp(behind, 1 - Math.exp(-FOLLOW * dt));
    bodyUp.set(0, 1, 0).applyQuaternion(body.quaternion);
    camera.up.lerp(bodyUp, 1 - Math.exp(-FOLLOW * dt)).normalize();
    camera.lookAt(body.position);

    // The butterfly: always facing the camera, bobbing, leaning into turns, flapping while
    // flying and gliding (with a slow flap now and then) when still.
    const t = state.clock.elapsedTime;
    const butterfly = mesh.current!;
    const flying = speed.current > 0.3;
    const frame = flying ? Math.floor(t * FLAP_SPEED) % AVATAR_FRAMES : Math.floor(t * 2.5) % 6 < AVATAR_FRAMES ? Math.floor(t * 2.5) % 6 : AVATAR_FRAMES;
    material.uniforms.map.value = frames[frame];

    // Passing through a ribbon of light: dab its colours onto the wings, more often the closer
    // you are to its bright middle. Each patch takes a colour from somewhere along the ribbon,
    // lands somewhere on the wings, and is mirrored onto the other side.
    const light = share?.current;
    if (light) {
      light.ribbons.forEach((r, n) => {
        const along = (body.position.y - (r.y - r.height / 2)) / r.height; // 0 at its bottom, 1 at its top
        if (along < 0.05 || along > 0.95) return;
        const [cx, cz] = light.centre(n, along); // where its curving middle is at this height
        const reach = r.reach * (1 + (r.spread - 1) * (1 - along)); // wider lower down, where the light spreads
        const sideways = Math.hypot(body.position.x - cx, body.position.z - cz);
        if (sideways > reach) return;
        dye.due += DABS_PER_SECOND * (1 - sideways / reach) * dt;
        while (dye.due >= 1) {
          dye.due -= 1;
          const [cr, cg, cb] = vivid(light.colourAt(r.column, 0.08 + Math.random() * 0.84));
          const x = (0.08 + Math.random() * 0.42) * DYE_RES; // on one side…
          const y = (0.05 + Math.random() * 0.9) * DYE_RES;
          const size = (DAB_SIZE[0] + Math.random() * (DAB_SIZE[1] - DAB_SIZE[0])) * DYE_RES;
          for (const px of [x, DYE_RES - x]) {
            // …and mirrored on the other.
            const g = dye.ctx.createRadialGradient(px, y, 0, px, y, size);
            const colour = `${Math.round(cr * 255)},${Math.round(cg * 255)},${Math.round(cb * 255)}`;
            g.addColorStop(0, `rgba(${colour},${DAB_STRENGTH})`);
            g.addColorStop(1, `rgba(${colour},0)`);
            dye.ctx.fillStyle = g;
            dye.ctx.fillRect(px - size, y - size, size * 2, size * 2);
          }
          dye.texture.needsUpdate = true;
        }
      });
    }

    butterfly.position.copy(body.position).addScaledVector(bodyUp, Math.sin(t * 2) * 0.05);
    butterfly.quaternion.copy(camera.quaternion);
    butterfly.rotateZ(yawSpeed.current * 0.35); // lean into turns
    butterfly.scale.set(SIZE, (SIZE * AVATAR_HEIGHT) / AVATAR_WIDTH, 1);
  });

  return (
    <mesh ref={mesh} renderOrder={20} material={material}>
      <planeGeometry />
    </mesh>
  );
}

// A colour made more colourful (pushed away from grey), keeping its brightness.
function vivid([r, g, b]: [number, number, number]): [number, number, number] {
  const grey = (r + g + b) / 3;
  const push = (v: number) => Math.min(1, Math.max(0, grey + (v - grey) * VIVID));
  return [push(r), push(g), push(b)];
}
