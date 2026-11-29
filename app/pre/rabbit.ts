// Draws a rabbit seen from the side, like a soft blur of light: one ear up, one ear
// lying back, a round head and a tall round body, all melted together, a little
// see-through, with fine grain like a misty photo. Its colours come from one cloud.
// The rabbit faces right; flip it to face left.
// Frames 0–3 hop (crouch, stretch up into the jump, float, land), frame 4 sits still.

export const RABBIT_WIDTH = 220; // px of the drawing
export const RABBIT_HEIGHT = 256;
export const HOP_FRAMES = 4;

// Each hop frame squashes or stretches the same rabbit: [width, height, lean].
const HOP: [number, number, number][] = [
  [1.08, 0.9, 0], // crouch before the jump
  [0.92, 1.08, -0.12], // stretched up, leaning forward
  [0.97, 1.03, -0.05], // floating
  [1.05, 0.94, 0.04], // landing
];

type RGB = [number, number, number];

function drawRabbit(palette: RGB[], everyColour: boolean) {
  const W = RABBIT_WIDTH, H = RABBIT_HEIGHT;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const colours = palette.length ? palette : [[240, 240, 240] as RGB];
  const pick = () => colours[Math.floor(Math.random() * colours.length)];
  const avg = colours.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => Math.round(v / colours.length)) as RGB;
  // Averaging many colours turns them greyish, so push the mix back towards colour.
  {
    const grey = (avg[0] + avg[1] + avg[2]) / 3;
    for (let k = 0; k < 3; k++) avg[k] = Math.round(Math.min(255, Math.max(0, grey + (avg[k] - grey) * 1.8)));
  }
  const lift = (c: RGB, k: number) => c.map((v) => Math.round(v + (255 - v) * k)) as RGB;
  const j = (n: number) => (Math.random() - 0.5) * n; // a little difference between rabbits

  // The shape: overlapping ovals [x, y, rx, ry, turn].
  const head: [number, number, number, number, number] = [142, 108, 36, 32, 0.1];
  const parts: [number, number, number, number, number][] = [
    [100, 176, 56, 64, -0.15], // body
    [128, 140, 38, 40, 0], // chest, joins body and head
    head,
    [170, 118, 14, 12, 0], // nose
    [150 + j(6), 52, 11, 32, 0.15 + j(0.2)], // ear standing up
    [96 + j(6), 72, 38, 10, -0.22 + j(0.15)], // ear lying back
    [52, 205, 16, 14, 0], // tail
  ];
  const shape = (c: CanvasRenderingContext2D) => {
    for (const [x, y, rx, ry, turn] of parts) {
      c.beginPath();
      c.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
      c.fill();
    }
  };

  // 1. Wide faint glow, then the rabbit itself, heavily blurred and a little see-through.
  blurred(ctx, 30, `rgba(${lift(avg, 0.05).join(",")},0.5)`, shape);
  blurred(ctx, 11, `rgba(${avg.join(",")},0.9)`, shape);

  // 2. The cloud's colours drifting inside, plus a bright core so it glows from within.
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  // Normally 7 colours picked at random. For the giant rabbit (everyColour) every colour
  // is used: the colours are sorted by hue and gathered into 6 big zones (similar colours
  // together, each zone the mix of its colours), and the zones overlap softly, so the coat
  // shows large patches of colour flowing into each other instead of many small dots.
  const washes: { c: RGB; x: number; y: number; r: number; a: number }[] = [];
  if (everyColour) {
    const sorted = [...colours].sort((p, q) => hue(p) - hue(q));
    const zones = Math.min(6, sorted.length);
    for (let z = 0; z < zones; z++) {
      const group = sorted.slice(Math.floor((z * sorted.length) / zones), Math.floor(((z + 1) * sorted.length) / zones));
      const mix = group.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => v / group.length);
      const grey = (mix[0] + mix[1] + mix[2]) / 3;
      const c = mix.map((v) => Math.round(Math.min(255, Math.max(0, grey + (v - grey) * 1.4)))) as RGB;
      // Spread the zones over head and body, from top to bottom with some wander.
      washes.push({ c, x: 70 + Math.random() * 100, y: 80 + (z / Math.max(1, zones - 1)) * 140 + j(30), r: 48 + Math.random() * 24, a: 0.8 });
    }
  } else {
    for (let n = 0; n < 7; n++) {
      const [x, y] = parts[n % 3];
      washes.push({ c: pick(), x: x + j(70), y: y + j(70), r: 25 + Math.random() * 30, a: 0.9 });
    }
  }
  for (const w of washes) {
    const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.r);
    g.addColorStop(0, `rgba(${w.c.join(",")},${w.a})`);
    g.addColorStop(0.5, `rgba(${w.c.join(",")},${w.a * 0.6})`);
    g.addColorStop(1, `rgba(${w.c.join(",")},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(w.x - w.r, w.y - w.r, w.r * 2, w.r * 2);
  }
  const core = ctx.createRadialGradient(115, 140, 0, 115, 150, 95);
  core.addColorStop(0, "rgba(255,255,255,0.15)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // 3. One soft eye.
  const eye = avg.map((v) => Math.round(v * 0.3)).join(",");
  blurred(ctx, 2.5, `rgba(${eye},0.75)`, (c) => {
    c.beginPath();
    c.ellipse(head[0] + 12, head[1] - 2, 4, 3, 0, 0, Math.PI * 2);
    c.fill();
  });

  // 4. Fine grain, like a misty photo: every pixel's see-through-ness wobbles a little,
  //    and a few specks light up so it sparkles.
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    d[i + 3] = Math.min(255, d[i + 3] * (0.86 + Math.random() * 0.24));
    if (d[i + 3] > 60 && Math.random() < 0.0015) {
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return canvas;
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

// The rabbit, plus its hopping frames: the same drawing squashed and stretched, standing on
// the same ground line so it looks like it pushes off and lands.
export function drawRabbitFrames(palette: RGB[], everyColour = false) {
  const base = drawRabbit(palette, everyColour);
  const frames: HTMLCanvasElement[] = [];
  for (const [sx, sy, lean] of [...HOP, [1, 1, 0] as [number, number, number]]) {
    const canvas = document.createElement("canvas");
    canvas.width = RABBIT_WIDTH;
    canvas.height = RABBIT_HEIGHT;
    const ctx = canvas.getContext("2d")!;
    const footX = RABBIT_WIDTH / 2, footY = RABBIT_HEIGHT - 16; // where it touches the ground
    ctx.translate(footX, footY);
    ctx.rotate(lean);
    ctx.scale(sx * 0.92, sy * 0.92); // a little smaller, so the stretched jump never touches the top
    ctx.drawImage(base, -footX, -footY);
    frames.push(canvas);
  }
  return frames;
}

// Hue of a colour, 0–360 (greys come out as 0).
function hue([r, g, b]: RGB) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
