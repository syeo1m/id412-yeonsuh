"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { smoothstep, type Cloud } from "./clouds";
import { drawRabbitFrames, RABBIT_HEIGHT, RABBIT_WIDTH, HOP_FRAMES } from "./rabbit"; // only for the giant rabbit
import { drawButterflyFrames, BUTTERFLY_HEIGHT, BUTTERFLY_WIDTH, FLAP_FRAMES } from "./butterfly";

// The picture, then 25 butterflies made from its pieces, floating in 3D around you.
// Each butterfly wears the colours of its piece of the picture (all 12, mixed on its wings),
// always turns to face you, and flaps its wings. You swim among them (see Flight in page.tsx).
// Stay with a butterfly, inside it or close by, for 9 seconds and it dissolves into the
// aurora: soft curtains of its colours that fill your view, with bright white sparkles where
// the butterfly is (see Aurora.tsx). Each butterfly you choose adds to the aurora.
// Only at the very end, at the sky door, do they all become one giant rabbit.
// (Inside the code a piece is still called a cloud, and a chosen one cloud.sheep.)

export type Picture = { image: HTMLImageElement; clouds: Cloud[]; start: number };

// Shared with the page and the sky (times are performance.now() ms, null = not yet):
//  inDoor: is the star in the sky door. door: the door's middle on the screen, in px.
//  gathered: when Enter was pressed and the aurora started flowing into the door.
//  opened: when the last one was inside and the door opened (the sky turns to day).
export type Scene = { inDoor: boolean; door: { x: number; y: number } | null; gathered: number | null; opened: number | null };

const SIZE = 0.6; // the picture fits 60% of the screen
// After the picture, the clouds spread out into a wide sky to fly through.
// Left–right and top–bottom in the picture stay left–right and top–bottom; depth is random.
const FIELD_WIDE = 3.2; // how wide the cloud field is (in picture widths)
const FIELD_HIGH = 1.6; // how high (in picture heights)
const FIELD_DEEP = 4; // how far ahead it goes (in picture widths)
const GROW = 1.6; // clouds grow this much as they spread, so they feel big around you
const FLOAT = 0.018; // how far each cloud floats around its place (share of the picture's size)

// You pushing clouds as you fly close (worked out on the screen, in px, from the middle of the view).
const NEAR = 1.2; // you are "at" a cloud when inside it or within this many cloud-radii of its middle
const PUSH = 120; // how strongly a cloud drifts away from you (gently, so you can stay in it)
const SWIRL = 80; // how strongly it drifts sideways
const SPRING = 3; // how strongly it is pulled back to its place
const DAMPING = 2.5; // slows it down, so it floats instead of bouncing

// Choosing a butterfly.
const TOUCH_TIME = 9; // seconds of staying with a butterfly without a break
const TAME = 0.85; // how much calmer it gets while you stay (1 = stops moving away completely)
export const MORPH_TIME = 3; // seconds it takes to dissolve into the aurora
const WING = 0.95; // butterfly width, compared with its piece's cloud size
const FLAP_SPEED = 7; // wing frames per second

// The sky door: the aurora flows into the door, then one giant rabbit appears.
export const GATHER_TIME = 2; // seconds for the aurora to flow into the door
const GIANT_SIZE = 0.85; // giant rabbit width, share of the picture's size

// Reused every frame instead of making new ones.
const facing = new THREE.Quaternion();
const unturn = new THREE.Quaternion();
const place = new THREE.Vector3();
const onScreen = new THREE.Vector3();
const pushed = new THREE.Vector3();
const up = new THREE.Vector3();
const forward = new THREE.Vector3();

export function CloudField({
  picture,
  scene,
  onGather,
}: {
  picture: Picture;
  scene: React.RefObject<Scene>;
  onGather: (palette: [number, number, number][]) => void; // the giant rabbit's colours, to keep
}) {
  const pictureMesh = useRef<THREE.Mesh>(null);
  const butterflies = useRef<THREE.Mesh[]>([]); // one per piece
  const giantMesh = useRef<THREE.Mesh>(null);
  const giantFrames = useRef<THREE.Texture[]>([]);
  const giantPalette = useRef<[number, number, number][]>([]);
  const giantAt = useRef(new THREE.Vector3()); // where the giant rabbit appears: in front of you
  const scale = useRef<{ iw: number; ih: number; unitsPerPx: number } | null>(null); // fixed at the start

  // Turn the picture and every butterfly's wing frames into textures the GPU can draw.
  const textures = useMemo(() => {
    const image = new THREE.Texture(picture.image);
    image.colorSpace = THREE.SRGBColorSpace;
    image.needsUpdate = true;
    const wings = picture.clouds.map((cloud) =>
      drawButterflyFrames(cloud.palette).map((canvas) => {
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
      }),
    );
    return { image, wings, giant: [] as THREE.Texture[] };
  }, [picture]);

  // Free the textures when the picture changes.
  useEffect(() => {
    return () => {
      textures.image.dispose();
      textures.wings.flat().forEach((texture) => texture.dispose());
      textures.giant.forEach((texture) => texture.dispose());
    };
  }, [textures]);

  useFrame((state, delta) => {
    const t = (performance.now() - picture.start) / 1000; // seconds since the picture loaded
    const dt = Math.min(delta, 0.05); // capped, so a hidden tab doesn't make clouds jump
    const { camera, size } = state;

    // Size of the picture in 3D units, worked out once at the start (you are still at the
    // starting point then), so things keep their size while you fly around.
    if (!scale.current) {
      const view = state.viewport.getCurrentViewport(camera, [0, 0, 0]);
      const fit = Math.min((view.width * SIZE) / picture.image.width, (view.height * SIZE) / picture.image.height);
      scale.current = { iw: picture.image.width * fit, ih: picture.image.height * fit, unitsPerPx: view.height / size.height };
    }
    const { iw, ih, unitsPerPx } = scale.current;
    camera.getWorldDirection(forward); // where you are looking

    // 0–1 s: picture. 1–4 s: it fades out while the butterflies fade in.
    // 1.5–8 s: they spread out into a wide sky around and ahead of you, then keep floating.
    const pictureFade = 1 - smoothstep(1, 4, t);
    const cloudFade = smoothstep(1.5, 5, t);
    const apart = smoothstep(1.5, 8, t);

    // Each flat butterfly turns to face you (the world itself is not turned; you move through it).
    const world = pictureMesh.current!.parent!;
    world.getWorldQuaternion(unturn).invert();
    facing.copy(unturn).multiply(camera.quaternion);
    up.set(0, 1, 0).applyQuaternion(unturn); // "up on the screen", inside the turned world

    const pictureNow = pictureMesh.current!;
    pictureNow.visible = pictureFade > 0;
    pictureNow.scale.set(iw, ih, 1);
    pictureNow.quaternion.copy(facing);
    (pictureNow.material as THREE.MeshBasicMaterial).opacity = pictureFade;

    // The butterflies chosen so far, in the order they were chosen.
    const line = picture.clouds.filter((c) => c.sheep).sort((a, b) => a.sheep!.since - b.sheep!.since);

    // ---- The sky door: when you press Enter, the aurora flows into the door.
    //      Then the door opens, night turns to day, and a giant rabbit made of all of the
    //      chosen butterflies' colours appears. ----
    const sc = scene.current;
    if (sc.inDoor && (line.length === 0 || sc.gathered !== null)) sc.inDoor = false; // Enter with none chosen: nothing happens
    if (sc.gathered === null && sc.inDoor && sc.door && line.length > 0) {
      sc.inDoor = false;
      sc.gathered = performance.now();
      giantAt.current.copy(camera.position).addScaledVector(forward, Math.min(iw, ih) * 2.2); // the giant appears ahead of you
      // The giant is made of every colour of every chosen butterfly.
      giantPalette.current = line.flatMap((c) => c.palette);
      giantFrames.current = drawRabbitFrames(giantPalette.current, true).map((canvas) => {
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        textures.giant.push(texture);
        return texture;
      });
    }
    const tg = sc.gathered === null ? -1 : (performance.now() - sc.gathered) / 1000; // seconds since gathering began
    // The aurora has flowed in: open the door.
    if (tg >= GATHER_TIME && sc.opened === null && sc.gathered !== null) {
      sc.opened = performance.now();
      onGather(giantPalette.current);
    }
    const to = sc.opened === null ? -1 : (performance.now() - sc.opened) / 1000; // seconds since the door opened
    const leave = to < 0 ? 0 : smoothstep(0, 2, to); // butterflies fade away as the sky opens

    // The giant rabbit: appears in the middle after the door opens, then sits, breathes
    // and now and then hops.
    const giant = giantMesh.current!;
    giant.visible = to > 1;
    if (giant.visible) {
      const appear = smoothstep(1, 3, to);
      const gw = Math.min(iw, ih) * GIANT_SIZE * (0.4 + 0.6 * appear);
      const gh = (gw * RABBIT_HEIGHT) / RABBIT_WIDTH;
      const cycle = (tg % 4) / 0.5; // one hop at the start of every 4 seconds, lasting 0.5 s
      const hopping = appear >= 1 && cycle < 1;
      const frame = hopping ? Math.min(HOP_FRAMES - 1, Math.floor(cycle * HOP_FRAMES)) : HOP_FRAMES;
      const material = giant.material as THREE.MeshBasicMaterial;
      if (material.map !== giantFrames.current[frame]) {
        material.map = giantFrames.current[frame];
        material.needsUpdate = true;
      }
      const breathe = 1 + 0.02 * Math.sin(tg * 1.6);
      const lift = hopping ? Math.sin(cycle * Math.PI) * gh * 0.12 : 0;
      giant.position.copy(giantAt.current).addScaledVector(up, lift);
      giant.scale.set(gw * breathe, gh * breathe, 1);
      giant.quaternion.copy(facing);
      material.opacity = appear;
    }

    picture.clouds.forEach((cloud, i) => {
      const butterfly = butterflies.current[i];
      const material = butterfly.material as THREE.MeshBasicMaterial;
      const lw = cloud.width * iw;
      const lh = cloud.height * ih;
      const wings = textures.wings[i];
      // Flapping: through the wing frames, each butterfly at its own moment.
      const flap = (speed: number) => {
        const frame = Math.floor(t * speed + cloud.seed * 7) % FLAP_FRAMES;
        if (material.map !== wings[frame]) material.map = wings[frame];
      };

      // ---- Chosen: it dissolves into the aurora (see Aurora.tsx), flapping faster, growing
      //      and fading as it melts into light. ----
      if (cloud.sheep) {
        const sheep = cloud.sheep;
        const morph = smoothstep(0, MORPH_TIME, t - sheep.since);
        butterfly.visible = morph < 1;
        if (!butterfly.visible) return;
        flap(FLAP_SPEED * 2);
        const w = Math.max(lw, lh) * WING * (1 + 0.8 * morph);
        butterfly.position.set(sheep.x, sheep.y, sheep.z).addScaledVector(up, morph * w * 0.3);
        butterfly.scale.set(w, (w * BUTTERFLY_HEIGHT) / BUTTERFLY_WIDTH, 1);
        butterfly.quaternion.copy(facing);
        material.opacity = 1 - morph;
        return;
      }

      // ---- Still a butterfly, floating in the sky. ----
      // Its place: from where its piece was in the picture, out to its spot in the wide sky.
      const speed = 0.8 + (cloud.seed % 1) * 0.6; // some clouds a little faster than others
      const floatX = (Math.sin(t * 0.25 * speed + cloud.seed) + 0.5 * Math.sin(t * 0.11 + cloud.seed * 2)) * iw * FLOAT;
      const floatY = (Math.cos(t * 0.2 * speed + cloud.seed * 1.3) + 0.5 * Math.sin(t * 0.09 + cloud.seed * 3)) * ih * FLOAT * 0.7;
      const boxX = (cloud.left + cloud.width / 2 - 0.5) * iw; // middle of the cloud picture
      const boxY = -(cloud.top + cloud.height / 2 - 0.5) * ih; // (3D y goes up, picture y goes down)
      place.set(
        boxX * (1 + (FIELD_WIDE - 1) * apart) + floatX,
        boxY * (1 + (FIELD_HIGH - 1) * apart) + floatY,
        -(cloud.depth * 0.5 + 0.5) * iw * FIELD_DEEP * apart + iw * 0.4 * apart, // some just ahead, some far away
      );
      const grow = 1 + (GROW - 1) * apart;

      // Where that is on the screen (px, measured from the middle of your view) and how far from you.
      onScreen.copy(place).applyMatrix4(world.matrixWorld).project(camera);
      const mx = (onScreen.x / 2) * size.width + cloud.ox;
      const my = (-onScreen.y / 2) * size.height + cloud.oy;
      const sideways = Math.hypot(mx, my) || 1;
      const away = camera.position.distanceTo(place);
      const near = (Math.max(lw, lh) / 2) * grow * NEAR; // inside it, or close enough to see you are at it

      // Being at it: count the seconds. Leaving starts the count again.
      // Only once the clouds have fully appeared.
      cloud.touch = away < near && cloudFade >= 1 && tg < 0 ? cloud.touch + dt : 0; // no new swarms once you pressed Enter
      const progress = Math.min(1, cloud.touch / TOUCH_TIME); // 0 → 1 over the 5 seconds
      const calm = 1 - TAME * progress; // the longer you touch, the less it moves away

      // Flying close pushes it gently aside and a little around you, then it drifts back home.
      let ax = -cloud.ox * SPRING;
      let ay = -cloud.oy * SPRING;
      if (away < near * 1.5) {
        const close = 1 - away / (near * 1.5); // 0 at the edge, 1 right in it
        ax += ((mx / sideways) * close * PUSH - (my / sideways) * close * SWIRL) * calm;
        ay += ((my / sideways) * close * PUSH + (mx / sideways) * close * SWIRL) * calm;
      }
      cloud.vx = (cloud.vx + ax * dt) * (1 - DAMPING * dt);
      cloud.vy = (cloud.vy + ay * dt) * (1 - DAMPING * dt);
      cloud.ox += cloud.vx * dt;
      cloud.oy += cloud.vy * dt;

      // The push happened on the screen; turn it into a move inside the turned world.
      pushed.set(cloud.ox * unitsPerPx, -cloud.oy * unitsPerPx, 0).applyQuaternion(unturn);

      // Stayed with it long enough: it is chosen, and starts dissolving into the aurora.
      if (cloud.touch >= TOUCH_TIME) {
        const at = place.clone().add(pushed);
        cloud.sheep = { since: t, x: at.x, y: at.y, z: at.z, facing: 1 };
        return;
      }

      // While you stay it trembles and swells a little, so you can see it is changing.
      const shiver = Math.sin(t * 40 + cloud.seed) * lw * 0.01 * progress;
      const swell = 1 + 0.12 * progress;
      flap(FLAP_SPEED * (1 + progress)); // flapping faster the longer you stay
      const w = Math.max(lw, lh) * WING * grow * swell;
      butterfly.visible = true;
      butterfly.position.copy(place).add(pushed);
      butterfly.position.x += shiver;
      butterfly.position.addScaledVector(up, Math.sin(t * 1.1 + cloud.seed) * w * 0.05); // bobbing as it flies
      butterfly.scale.set(w, (w * BUTTERFLY_HEIGHT) / BUTTERFLY_WIDTH, 1);
      butterfly.quaternion.copy(facing);
      material.opacity = cloudFade * (1 - leave);
    });
  });

  return (
    <group>
      <mesh ref={pictureMesh}>
        <planeGeometry />
        <meshBasicMaterial map={textures.image} transparent depthWrite={false} />
      </mesh>

      {/* One butterfly per piece of the picture. */}
      {picture.clouds.map((_, i) => (
        <mesh
          key={i}
          visible={false}
          ref={(mesh) => {
            if (mesh) butterflies.current[i] = mesh;
          }}
        >
          <planeGeometry />
          <meshBasicMaterial map={textures.wings[i][0]} transparent depthWrite={false} opacity={0} />
        </mesh>
      ))}

      {/* The giant rabbit, made at the sky door. */}
      {/* Drawn last, on top of everything. */}
      <mesh ref={giantMesh} visible={false} renderOrder={10}>
        <planeGeometry />
        <meshBasicMaterial transparent depthWrite={false} depthTest={false} side={THREE.DoubleSide} opacity={0} />
      </mesh>

    </group>
  );
}
