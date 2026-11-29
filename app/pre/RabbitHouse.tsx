"use client";

import { useEffect, useRef } from "react";
import { drawRabbitFrames, HOP_FRAMES, RABBIT_HEIGHT, RABBIT_WIDTH } from "./rabbit";

// The rabbit house: every giant rabbit made so far lives here, on the start screen.
// A dark apartment building at night fills the whole screen around the upload button
// (windows above, below and on both sides, with an open lit space in the middle for the
// button). Rows of windows: square, arched and tall. Each rabbit lights the window it is in with its own colours and shows
// as a soft shadow inside, like people seen through lit windows. They wander freely: hop
// across their room, sit, turn, and now and then move to another window (the old one goes
// dark, the new one lights up).

type RGB = [number, number, number];
type Shape = "rect" | "arch" | "tall";

const ROWS = 5;
const COLS = 8;
const HOP_SPEED = 8; // hop frames per second
const HOLE_W = 0.34; // the open space in the middle for the button, share of the screen
const HOLE_H = 0.22;

type Window = { x: number; y: number; w: number; h: number; shape: Shape; dimTint: RGB; occupant: number | null; light: number; hidden: boolean };
type Resident = {
  frames: HTMLCanvasElement[]; // shadow versions of the rabbit's frames
  colours: RGB[]; // 3 colours for its window light, top to bottom
  window: number;
  nextWindow: number | null;
  x: number; // 0–1 across the room
  dir: 1 | -1;
  walking: boolean;
  until: number;
  fade: number; // 0–1, for moving between windows
  seed: number;
};

export function RabbitHouse({ giants, className }: { giants: RGB[][]; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let W = 0, H = 0, dpr = 1;
    let windows: Window[] = [];

    const cols = COLS;
    const shapes: Shape[] = Array.from({ length: cols * ROWS }, () => {
      const r = Math.random();
      return r < 0.5 ? "rect" : r < 0.8 ? "arch" : "tall";
    });
    const dimTints: RGB[] = shapes.map(() => (Math.random() < 0.25 ? [48, 38, 30] : [24, 23, 40])); // a few warm, most dark

    function layout() {
      const box = canvas.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      W = box.width;
      H = box.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const cw = W / cols, ch = H / ROWS;
      const old = windows;
      windows = shapes.map((shape, k) => {
        const c = k % cols, r = Math.floor(k / cols);
        const w = cw * (shape === "tall" ? 0.46 : 0.62);
        const h = ch * (shape === "tall" ? 0.8 : 0.68);
        return {
          x: c * cw + (cw - w) / 2,
          y: r * ch + ch - h - ch * 0.1,
          w,
          h,
          shape,
          dimTint: dimTints[k],
          occupant: old[k]?.occupant ?? null,
          light: old[k]?.light ?? 0,
          hidden: false,
        };
      });
      // No windows in the open space around the button.
      const hx = W * HOLE_W / 2, hy = H * HOLE_H / 2;
      windows.forEach((w) => {
        const mx = w.x + w.w / 2, my = w.y + w.h / 2;
        w.hidden = Math.abs(mx - W / 2) < hx + w.w / 2 && Math.abs(my - H / 2) < hy + w.h / 2;
      });
    }
    layout();
    window.addEventListener("resize", layout);

    // Rabbits move into random windows (not in the open space around the button).
    const free = shuffle(windows.map((w, k) => (w.hidden ? -1 : k)).filter((k) => k >= 0));
    const now0 = performance.now();
    const residents: Resident[] = giants.map((palette, k) => {
      const home = free[k % free.length];
      windows[home].occupant = k;
      return {
        frames: drawRabbitFrames(palette, true).map(shadow),
        colours: windowColours(palette),
        window: home,
        nextWindow: null,
        x: Math.random(),
        dir: Math.random() < 0.5 ? 1 : -1,
        walking: Math.random() < 0.5,
        until: now0 + 1000 + Math.random() * 3000,
        fade: 1,
        seed: Math.random() * 10,
      };
    });

    let raf = 0;
    let last = now0;
    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // ---- Decide and move. ----
      residents.forEach((r, k) => {
        if (now > r.until && r.nextWindow === null) {
          const roll = Math.random();
          if (roll < 0.15) {
            const empty = windows.map((w, i) => (w.occupant === null && !w.hidden ? i : -1)).filter((i) => i >= 0);
            if (empty.length) {
              r.nextWindow = empty[Math.floor(Math.random() * empty.length)];
              windows[r.nextWindow].occupant = k; // reserve it
            }
          } else if (roll < 0.55) r.walking = !r.walking;
          else if (roll < 0.75) r.dir = r.dir === 1 ? -1 : 1;
          r.until = now + 1500 + Math.random() * 4000;
        }
        if (r.nextWindow !== null) {
          r.fade -= dt * 1.5;
          if (r.fade <= 0) {
            windows[r.window].occupant = null;
            r.window = r.nextWindow;
            r.nextWindow = null;
            r.x = Math.random();
          }
        } else if (r.fade < 1) r.fade = Math.min(1, r.fade + dt * 1.5);
        if (r.walking) {
          r.x += r.dir * 0.12 * dt;
          if (r.x < 0 || r.x > 1) {
            r.x = Math.max(0, Math.min(1, r.x));
            r.dir = r.dir === 1 ? -1 : 1;
          }
        }
      });

      // ---- The building: a dark facade over the whole screen, a little see-through
      //      so the night sky shows faintly, with a soft lit opening in the middle. ----
      const facade = ctx.createLinearGradient(0, 0, 0, H);
      facade.addColorStop(0, "rgba(14,13,24,0.9)");
      facade.addColorStop(1, "rgba(8,8,16,0.94)");
      ctx.fillStyle = facade;
      ctx.fillRect(0, 0, W, H);
      const hw = W * HOLE_W, hh = H * HOLE_H;
      ctx.save();
      ctx.globalCompositeOperation = "destination-out"; // open the middle a little
      const open = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(hw, hh) * 0.6);
      open.addColorStop(0, "rgba(0,0,0,0.85)");
      open.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = open;
      ctx.fillRect(W / 2 - hw, H / 2 - hh * 2, hw * 2, hh * 4);
      ctx.restore();

      // ---- Windows: lit with the colours of the rabbit inside, dim when empty. ----
      windows.forEach((w) => {
        if (w.hidden) return;
        const r = w.occupant === null ? null : residents[w.occupant];
        const inside = r && r.window === windows.indexOf(w) ? Math.max(0, r.fade) : 0;
        w.light += (inside - w.light) * Math.min(1, dt * 3); // lights fade on and off gently
        ctx.save();
        path(ctx, w);
        // Glow spilling out of a lit window.
        if (w.light > 0.01 && r) {
          ctx.shadowColor = `rgba(${r.colours[1].join(",")},${0.7 * w.light})`;
          ctx.shadowBlur = 18;
        }
        const dim = w.dimTint;
        const g = ctx.createLinearGradient(0, w.y, 0, w.y + w.h);
        const stops = r ? r.colours : [dim, dim, dim];
        stops.forEach((c, i) => {
          const mix = c.map((v, j) => Math.round(dim[j] + (v - dim[j]) * w.light));
          g.addColorStop(i / 2, `rgb(${mix.join(",")})`);
        });
        ctx.fillStyle = g;
        ctx.fill();
        ctx.restore();

        // The rabbit's shadow inside, clipped to the window.
        if (r && inside > 0) {
          ctx.save();
          path(ctx, w);
          ctx.clip();
          const rh = w.h * 0.88;
          const rw = (rh * RABBIT_WIDTH) / RABBIT_HEIGHT;
          const beat = (now / 1000) * HOP_SPEED + r.seed;
          const f = r.walking ? Math.floor(beat) % HOP_FRAMES : HOP_FRAMES;
          const hop = r.walking ? Math.max(0, Math.sin((beat / HOP_FRAMES) * Math.PI * 2)) * rh * 0.1 : 0;
          const px = w.x + rw * 0.35 + r.x * (w.w - rw * 0.7);
          ctx.globalAlpha = inside;
          ctx.translate(px, w.y + w.h - hop);
          ctx.scale(r.dir, 1);
          ctx.drawImage(r.frames[f], -rw / 2, -rh, rw, rh);
          ctx.restore();
        }
        // Window frame: a thin dark cross for the panes.
        ctx.save();
        path(ctx, w);
        ctx.clip();
        ctx.strokeStyle = "rgba(10,10,18,0.55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(w.x + w.w / 2, w.y);
        ctx.lineTo(w.x + w.w / 2, w.y + w.h);
        ctx.moveTo(w.x, w.y + w.h * 0.45);
        ctx.lineTo(w.x + w.w, w.y + w.h * 0.45);
        ctx.stroke();
        ctx.restore();
      });

      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", layout);
    };
  }, [giants]);

  return <canvas ref={canvasRef} className={className} />;
}

// The outline of a window.
function path(ctx: CanvasRenderingContext2D, w: Window) {
  ctx.beginPath();
  if (w.shape === "rect") {
    ctx.rect(w.x, w.y, w.w, w.h);
  } else {
    const r = w.w / 2;
    ctx.moveTo(w.x, w.y + w.h);
    ctx.lineTo(w.x, w.y + r);
    ctx.arc(w.x + r, w.y + r, r, Math.PI, 0);
    ctx.lineTo(w.x + w.w, w.y + w.h);
    ctx.closePath();
  }
}

// A see-through dark shadow of a rabbit frame (keeps its soft edges and grain).
function shadow(frame: HTMLCanvasElement) {
  const c = document.createElement("canvas");
  c.width = frame.width;
  c.height = frame.height;
  const x = c.getContext("2d")!;
  x.drawImage(frame, 0, 0);
  x.globalCompositeOperation = "source-atop";
  x.fillStyle = "rgba(18,12,28,0.82)";
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

// Three colours for a rabbit's window light: its colours sorted by hue and mixed into
// three groups, made a little brighter so the window glows.
function windowColours(palette: RGB[]): RGB[] {
  const sorted = [...palette].sort((a, b) => hue(a) - hue(b));
  return [0, 1, 2].map((z) => {
    const group = sorted.slice(Math.floor((z * sorted.length) / 3), Math.max(Math.floor((z * sorted.length) / 3) + 1, Math.floor(((z + 1) * sorted.length) / 3)));
    const mix = group.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => v / group.length);
    const grey = (mix[0] + mix[1] + mix[2]) / 3;
    return mix.map((v) => Math.round(Math.min(255, Math.max(0, (grey + (v - grey) * 1.4) * 1.15 + 20)))) as RGB;
  });
}

function hue([r, g, b]: RGB) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function shuffle<T>(list: T[]) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
