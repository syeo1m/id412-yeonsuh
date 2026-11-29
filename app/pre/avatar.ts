// You, as a butterfly, seen from just behind as it flies away from you: both pairs of wings
// spread to the sides (a tall, rounded upper wing and a round lower wing on each side), no
// body in between. Soft blurred edges, colour deepening towards the middle and paling towards
// the edges, faint veins and a sprinkle of tiny light specks.
// Frames 0–3 flap the wings, frame 4 glides with the wings open.

export const AVATAR_WIDTH = 300; // px of each frame
export const AVATAR_HEIGHT = 240;
export const AVATAR_FRAMES = 4;

const DEEP = "rgba(70,140,205,1)"; // near the body
const MID = "rgba(120,185,232,1)";
const PALE = "rgba(205,232,250,1)"; // at the wing edges
const FLAP = [1, 0.7, 0.35, 0.7]; // how wide the wings look in each flapping frame (they fold up as they beat)
const GLIDE = 0.85;

// One side's wings, drawn from the middle at (0, 0): x outwards, y down. The other side is a mirror.
const UPPER = "M 0 0 C 10 -50 40 -110 80 -134 C 108 -148 128 -126 122 -92 C 116 -54 86 -18 8 4 Z";
const LOWER = "M 4 2 C 40 -6 90 0 104 22 C 114 44 88 60 62 50 C 40 42 20 26 4 6 Z";
const ORIGIN = { x: 150, y: 168 }; // the middle, between the wings, on the canvas

export function drawAvatarFrames() {
  const upper = new Path2D(UPPER);
  const lower = new Path2D(LOWER);
  // The same specks and veins on every frame, so the wings don't flicker.
  const specks = Array.from({ length: 260 }, () => ({ x: Math.random(), y: Math.random(), r: 0.5 + Math.random() * 1.1, a: 0.25 + Math.random() * 0.6 }));
  const veins = [-1.25, -1.05, -0.85, -0.6, -0.35, 0.15, 0.4];

  const frames: HTMLCanvasElement[] = [];
  for (let f = 0; f <= AVATAR_FRAMES; f++) {
    const open = f < AVATAR_FRAMES ? FLAP[f] : GLIDE;
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_WIDTH;
    canvas.height = AVATAR_HEIGHT;
    const ctx = canvas.getContext("2d")!;

    // Both sides: each wing pair folds upwards (looking narrower from behind) as it beats.
    const place = (c: CanvasRenderingContext2D, side: number) => {
      c.translate(ORIGIN.x, ORIGIN.y);
      c.scale(side * open, 1);
    };
    const both = (c: CanvasRenderingContext2D) => {
      for (const side of [-1, 1]) {
        c.save();
        place(c, side);
        c.fill(upper);
        c.fill(lower);
        c.restore();
      }
    };

    // The wings as one soft, coloured layer.
    const wings = () => {
      const layer = document.createElement("canvas");
      layer.width = AVATAR_WIDTH;
      layer.height = AVATAR_HEIGHT;
      const l = layer.getContext("2d")!;
      blurred(l, 8, "white", both); // the shape, blurred at the edges
      l.globalCompositeOperation = "source-atop";
      // Colour: deep in the middle, paler towards the edges.
      const g = l.createRadialGradient(ORIGIN.x, ORIGIN.y, 4, ORIGIN.x, ORIGIN.y, 140);
      g.addColorStop(0, DEEP);
      g.addColorStop(0.45, MID);
      g.addColorStop(1, PALE);
      l.fillStyle = g;
      l.fillRect(0, 0, AVATAR_WIDTH, AVATAR_HEIGHT);
      // Faint veins fanning out from the middle.
      l.strokeStyle = "rgba(60,120,190,0.16)";
      l.lineWidth = 1.2;
      for (const side of [-1, 1])
        for (const angle of veins) {
          l.save();
          place(l, side);
          l.beginPath();
          l.moveTo(0, 0);
          l.quadraticCurveTo(Math.cos(angle) * 50, Math.sin(angle) * 60, Math.cos(angle) * 120, Math.sin(angle) * 130);
          l.stroke();
          l.restore();
        }
      // A sprinkle of tiny light specks, thicker towards the edges.
      for (const s of specks) {
        const x = s.x * AVATAR_WIDTH, y = s.y * AVATAR_HEIGHT;
        const out = Math.min(1, Math.hypot(x - ORIGIN.x, y - ORIGIN.y) / 120);
        l.fillStyle = `rgba(255,255,255,${s.a * out})`;
        l.beginPath();
        l.arc(x, y, s.r, 0, Math.PI * 2);
        l.fill();
      }
      return layer;
    };

    // A soft glow around the butterfly, then the wings.
    blurred(ctx, 26, "rgba(150,200,240,0.45)", both);
    ctx.globalAlpha = 0.95;
    ctx.drawImage(wings(), 0, 0);
    ctx.globalAlpha = 1;

    frames.push(canvas);
  }
  return frames;
}

// Draw something blurred: render it far off the canvas and keep only its blurred shadow
// (works in every browser, unlike ctx.filter).
function blurred(ctx: CanvasRenderingContext2D, blur: number, colour: string, draw: (c: CanvasRenderingContext2D) => void) {
  const away = 10000;
  ctx.save();
  ctx.translate(-away, 0);
  ctx.shadowOffsetX = away;
  ctx.shadowBlur = blur;
  ctx.shadowColor = colour;
  ctx.fillStyle = "#000";
  draw(ctx);
  ctx.restore();
}
