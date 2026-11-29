"use client";

import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { makeClouds } from "./clouds";
import { CloudField, type Picture, type Scene } from "./CloudField";
import { NightSky } from "./NightSky";
import { Aurora } from "./Aurora";
import { LightFall, type LightShare } from "./LightFall";
import { Me } from "./Me";
import { Installation } from "./Installation";
import { TreeOfStars } from "./TreeOfStars";
import { HangingTree, Walk } from "./HangingTree";
import { RabbitHouse } from "./RabbitHouse";
import styles from "./page.module.css";
import { useSocket } from "@/hooks/shared/useSocket";

// A 3D night sky with a button in the middle that picks a picture from the computer.
// The picture appears, then fades into 25 clouds made from its ripped pieces.
// You swim through the clouds:
//   Space (hold): glide forward, where you are facing
//   arrow keys: turn left/right and tip up/down, with no limit: you can turn all the way
//   round, and loop over or under
// The picture becomes butterflies. Stay with one and it dissolves into an aurora of its colours
// that fills your view, with white sparkles where the butterfly was.
// A glowing door in the top-right corner shows the sky: press Enter and all the swarms fly
// into it; then it opens, night turns into day and a giant rabbit made of all of them appears.
// "Begin a new journey?" (click or Enter) goes back to the beginning, where every giant
// rabbit made so far lives in the rabbit house around the upload button (kept in this browser).
// The file never leaves the browser: it is read from a temporary blob: URL.
//
// VIEW chooses what the picture becomes:
//   "light": a waterfall of light made from the picture; you are a butterfly of light flying
//            around it, seen from just behind (Space flies, arrows turn; see Me.tsx)
//   "hang":  a tree of lights with strands hanging from it like a bead curtain, carrying the
//            picture at its estimated depths: scattered from the side, the picture from the front
//   "tree":  the picture breaks into stars around a great glowing branch; brush stars with the
//            mouse star (about 5 seconds) and they fly to the branch as leaves (see TreeOfStars)
//   "install": the exhibition installation: a dark room, beams of light from the ceiling,
//            the picture projected on the floor (arrow keys move the view; see Gallery)
//   "fly":   butterflies you swim among, the aurora, the sky door and the giant rabbit

// Swimming.
const SPEED = 3; // gliding speed while Space is held (units per second)
const TURN_SPEED = 1.0; // turning speed while an arrow key is held (radians per second)
const EASE_MOVE = 2; // how smoothly you speed up and slow down (higher = snappier)
const EASE_TURN = 5; // how smoothly turning starts and stops

// Arrows: turn (left, right) and look (up, down). W A S D: walk (hang view). Space: go (fly views).
type Keys = { go: boolean; left: boolean; right: boolean; up: boolean; down: boolean; forward: boolean; back: boolean; stepLeft: boolean; stepRight: boolean };
const NO_KEYS: Keys = { go: false, left: false, right: false, up: false, down: false, forward: false, back: false, stepLeft: false, stepRight: false };
const KEY_MAP: Record<string, keyof Keys> = {
  Space: "go",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  KeyW: "forward",
  KeyS: "back",
  KeyA: "stepLeft",
  KeyD: "stepRight",
};

const VIEW: "hang" | "tree" | "install" | "light" | "fly" = "hang";

// Before a picture (the start screen): the view sways gently; the arrow keys turn it.
const ORBIT_DISTANCE = 10;
const ORBIT_TURN = 0.9; // radians per second while an arrow key is held

const GIANTS_KEY = "id412-pre-giant-rabbits"; // where the giant rabbits are kept in the browser
const MAX_GIANTS = 20; // the house keeps the most recent 20

// Swimming: Space glides forward, the arrows turn you. Turning is always around your own
// head (left/right around your up, up/down around your side), so there are no limits: you can
// spin all the way round or loop over. Everything eases in and out so it feels like floating.
// Stops once Enter is pressed (the swarms are flying into the door). Starts from the beginning
// for every new picture (remounted with a new key).
function Flight({ keys, scene, active }: { keys: React.RefObject<Keys>; scene: React.RefObject<Scene>; active: boolean }) {
  const speed = useRef(0);
  const yawSpeed = useRef(0);
  const pitchSpeed = useRef(0);
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    camera.position.set(0, 0, 10);
    camera.quaternion.identity();
  }, [camera]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const k = keys.current;
    const can = active && scene.current.gathered === null;
    const on = (key: keyof Keys) => (can && k[key] ? 1 : 0);
    const turnEase = 1 - Math.exp(-EASE_TURN * dt);
    yawSpeed.current += ((on("left") - on("right")) * TURN_SPEED - yawSpeed.current) * turnEase;
    pitchSpeed.current += ((on("up") - on("down")) * TURN_SPEED - pitchSpeed.current) * turnEase;
    camera.rotateY(yawSpeed.current * dt); // around your own up
    camera.rotateX(pitchSpeed.current * dt); // around your own side
    speed.current += (on("go") * SPEED - speed.current) * (1 - Math.exp(-EASE_MOVE * dt));
    camera.translateZ(-speed.current * dt); // forward, where you are facing
  });
  return null;
}

function Orbit({ keys, distance = ORBIT_DISTANCE, sway = 1 }: { keys: React.RefObject<Keys>; distance?: number; sway?: number }) {
  const yaw = useRef(0);
  const pitch = useRef(0);
  const camera = useThree((state) => state.camera);
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const k = keys.current;
    yaw.current += (Number(k.left) - Number(k.right)) * ORBIT_TURN * dt;
    pitch.current = Math.max(-1.3, Math.min(1.3, pitch.current + (Number(k.up) - Number(k.down)) * ORBIT_TURN * dt));
    const t = state.clock.elapsedTime;
    const y = yaw.current + Math.sin(t * 0.15) * 0.12 * sway; // a gentle sway
    const p = pitch.current + Math.sin(t * 0.11) * 0.05 * sway;
    camera.position.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

// Looking at the installation from the front, like a wide photograph of the exhibition; the
// arrow keys move the view a little to the sides and up/down, with a slow drift.
function Gallery({ keys }: { keys: React.RefObject<Keys> }) {
  const yaw = useRef(0);
  const pitch = useRef(0.12);
  const camera = useThree((state) => state.camera);
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const k = keys.current;
    yaw.current = Math.max(-1.2, Math.min(1.2, yaw.current + (Number(k.left) - Number(k.right)) * 0.5 * dt));
    pitch.current = Math.max(-0.05, Math.min(1.2, pitch.current + (Number(k.up) - Number(k.down)) * 0.4 * dt));
    const t = state.clock.elapsedTime;
    const y = yaw.current + Math.sin(t * 0.07) * 0.05;
    const distance = 11.5;
    // Front-facing, centred on the wall's light zone and the projection below it.
    camera.position.set(Math.sin(y) * Math.cos(pitch.current) * distance, 2.1 + Math.sin(pitch.current) * distance, 1.2 + Math.cos(y) * Math.cos(pitch.current) * distance);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 2.0, 1.2);
  });
  return null;
}

export default function Pre() {
  const [url, setUrl] = useState<string | null>(null); // blob: URL of the chosen picture
  const [picture, setPicture] = useState<Picture | null>(null);
  const doorRef = useRef<HTMLDivElement>(null); // the sky door in the top-right corner
  const scene = useRef<Scene>({ inDoor: false, door: null, gathered: null, opened: null });
  const [opened, setOpened] = useState(false); // the door has opened (the rabbits gathered)
  const [ended, setEnded] = useState(false); // the giant rabbit is there: offer a new journey
  const [giants, setGiants] = useState<[number, number, number][][]>([]); // colours of every giant rabbit made so far
  const [keyword, setKeyword] = useState(""); // a word typed with the picture (kept, not used yet)

  // Giant rabbits are kept in this browser, so they are still there after a reload.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(GIANTS_KEY);
      if (saved) setGiants(JSON.parse(saved));
    } catch {
      // storage unavailable or broken: start with an empty house
    }
  }, []);
  function keepGiant(palette: [number, number, number][]) {
    setGiants((old) => {
      const next = [...old, palette].slice(-MAX_GIANTS);
      try {
        localStorage.setItem(GIANTS_KEY, JSON.stringify(next));
      } catch {
        // storage full or unavailable: they still live here until the page closes
      }
      return next;
    });
  }
  const keys = useRef<Keys>({ ...NO_KEYS }); // Space and arrow keys held down
  const mouse = useRef({ x: -9999, y: -9999 }); // the mouse on the screen (px), far away when outside
  const light = useRef<LightShare | null>(null); // the ribbons of light, for the butterfly to pick up colours
  const starRef = useRef<HTMLDivElement>(null); // the little star that replaces the mouse cursor

  // When the picture changes (or the page closes), free the old temporary URL.
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  // Load a new picture and make its clouds.
  useEffect(() => {
    if (!url) return;
    const image = new Image();
    let current = true; // false once another picture is chosen
    image.onload = () => {
      if (!current) return;
      scene.current = { inDoor: false, door: null, gathered: null, opened: null }; // a new picture closes the door again
      setOpened(false);
      setEnded(false);
      setPicture({ image, clouds: makeClouds(image), start: performance.now() });
    };
    image.src = url;
    return () => {
      current = false;
      image.onload = null;
    };
  }, [url]);

  // A little after the door opens (once the giant rabbit has appeared), offer a new journey.
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(() => setEnded(true), 4500);
    return () => clearTimeout(timer);
  }, [opened]);

  // Back to the very beginning: no picture, night sky, upload button in the middle.
  function newJourney() {
    setEnded(false);
    setOpened(false);
    scene.current = { inDoor: false, door: null, gathered: null, opened: null };
    setPicture(null);
    setKeyword("");
    setUrl(null); // the old temporary URL is freed by the effect above
  }

  // Space and arrows swim (see KEY_MAP); the mouse only moves the star cursor; Enter sends the swarms into the sky door (or, at the end,
  // begins a new journey). Typing in the keyword box is left alone.
  const state = useRef({ picture, opened, ended });
  state.current = { picture, opened, ended };
  useEffect(() => {
    // Typing in a text box is left alone (the photo's file input does not count: after choosing a
    // photo it keeps the focus, and the keys must still walk).
    const typing = (target: EventTarget | null) => target instanceof HTMLInputElement && target.type !== "file";
    function onKeyDown(event: KeyboardEvent) {
      if (typing(event.target)) return;
      const key = KEY_MAP[event.code];
      if (key) {
        event.preventDefault(); // no page scrolling, and Space does not press a focused button
        keys.current[key] = true;
        return;
      }
      if (event.key !== "Enter") return;
      const now = state.current;
      if (now.ended) {
        newJourneyRef.current();
      } else if (now.picture && !now.opened) {
        const door = doorRef.current?.getBoundingClientRect();
        if (door) {
          scene.current.door = { x: (door.left + door.right) / 2, y: (door.top + door.bottom) / 2 }; // where the swarms fly to
          scene.current.inDoor = true;
        }
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      const key = KEY_MAP[event.code];
      if (key) keys.current[key] = false;
    }
    // Switching windows while holding a key: let go of everything.
    function onBlur() {
      keys.current = { ...NO_KEYS };
    }
    // The mouse only moves the star cursor (for clicking the buttons).
    function onPointerMove(event: PointerEvent) {
      mouse.current = { x: event.clientX, y: event.clientY };
      const star = starRef.current!;
      star.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
      star.style.opacity = "1";
    }
    // Mouse left the window: hide the star.
    function onPointerLeave() {
      mouse.current = { x: -9999, y: -9999 };
      starRef.current!.style.opacity = "0";
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  // The head tracker (camera/head_top.py): the top of a visitor's head, seen by the depth
  // camera, moves the cursor just like the mouse. It sends { x, y } from 0 to 1 across the
  // screen, or null when nobody is there.
  useSocket("pre-head", (type, data) => {
    if (type !== "head") return;
    const head = data as { x: number; y: number } | null;
    const star = starRef.current;
    if (!head) {
      mouse.current = { x: -9999, y: -9999 };
      if (star) star.style.opacity = "0";
      return;
    }
    const x = head.x * window.innerWidth, y = head.y * window.innerHeight;
    mouse.current = { x, y };
    if (star) {
      star.style.transform = `translate(${x}px, ${y}px)`;
      star.style.opacity = "1";
    }
  });
  const newJourneyRef = useRef(newJourney);
  newJourneyRef.current = newJourney;

  function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return; // the file window was closed without choosing
    setUrl(URL.createObjectURL(file));
    event.target.value = ""; // so choosing the same file again still fires onChange
    event.target.blur(); // the keys go to walking, not to the file button
  }

  return (
    <main className={styles.root}>
      {/* flat: show colours exactly as they are (no film-like colour grading).
          style: fill the screen behind the button (Canvas sets its own position otherwise). */}
      <Canvas style={{ position: "absolute", inset: 0 }} camera={{ position: [0, 0, 10], fov: 50 }} flat>
        {VIEW === "fly" ? (
          <Flight key={picture?.start ?? "start"} keys={keys} scene={scene} active={!!picture && !ended} />
        ) : picture && VIEW === "install" ? (
          <Gallery key={picture.start} keys={keys} />
        ) : picture && VIEW === "hang" ? (
          <Walk key={picture.start} keys={keys} />
        ) : picture && VIEW === "tree" ? (
          <Orbit key={picture.start} keys={keys} />
        ) : picture && !ended ? (
          <Me key={picture.start} keys={keys} active share={light} />
        ) : (
          <Orbit key="start" keys={keys} />
        )}
        <group>
          {!(picture && VIEW === "install") && <NightSky scene={scene} stars={VIEW === "fly" || VIEW === "hang"} />}
          {picture && VIEW === "hang" && <HangingTree key={`hang-${picture.start}`} picture={picture} />}
          {picture && VIEW === "tree" && <TreeOfStars key={`tree-${picture.start}`} picture={picture} />}
          {picture && VIEW === "install" && <Installation key={`install-${picture.start}`} picture={picture} />}
          {picture && VIEW === "light" && <LightFall key={`light-${picture.start}`} picture={picture} share={light} />}
          {picture && VIEW === "fly" && <Aurora key={`aurora-${picture.start}`} picture={picture} scene={scene} />}
          {picture && VIEW === "fly" && (
            <CloudField
              key={picture.start}
              picture={picture}
              scene={scene}
              onGather={(palette) => {
                setOpened(true);
                keepGiant(palette);
              }}
            />
          )}
        </group>
      </Canvas>

      {/* Dreamlike lens over the waterfall of light: soft dark edges and moving film grain. */}
      {picture && VIEW !== "fly" && (
        <>
          <div className={styles.dreamEdge} />
          <div className={styles.dreamGrain} />
        </>
      )}

      {/* Before a picture: a small search-style box above the button, for a keyword. */}
      {!url && !ended && (
        <div className={styles.search}>
          <svg className={styles.searchIcon} viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <line x1="15.5" y1="15.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <input
            className={styles.searchInput}
            type="text"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="Type a keyword"
            aria-label="Keyword"
          />
        </div>
      )}

      {/* The file input is hidden; the label around it is the visible button.
          In the middle at first, then in the corner so it does not cover the clouds. */}
      {/* The sky door: a soft, glowing doorway with daylight inside. Shown once there is a picture.
          When the rabbits gather it swells open over the whole screen and fades into the sky. */}
      {picture && VIEW === "fly" && (
        <div ref={doorRef} className={opened ? `${styles.door} ${styles.opened}` : styles.door}>
          <div className={styles.doorSparkles} />
        </div>
      )}

      {/* The start screen: the rabbit house, with every giant rabbit made so far. */}
      {!picture && giants.length > 0 && <RabbitHouse giants={giants} className={styles.house} />}

      {/* Under the giant rabbit: start again from the beginning. */}
      {ended && (
        <button type="button" className={styles.journey} onClick={newJourney}>
          Begin a new journey?
        </button>
      )}

      {!ended && (
      <label className={url ? `${styles.button} ${styles.corner}` : styles.button}>
        {url ? "Change picture" : "Upload picture"}
        <input className={styles.input} type="file" accept="image/*" onChange={onChange} />
      </label>
      )}

      {/* The mouse cursor: a small white shining star (moved by onPointerMove). */}
      <div ref={starRef} className={styles.star}>
        <svg className={styles.starShape} viewBox="0 0 24 24">
          <path d="M12 0 C13 8 16 11 24 12 C16 13 13 16 12 24 C11 16 8 13 0 12 C8 11 11 8 12 0 Z" fill="white" />
        </svg>
      </div>
    </main>
  );
}
