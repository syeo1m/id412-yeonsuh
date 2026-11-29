// Draws a glowing butterfly seen from the front, its wings a soft blend of ALL the
// colours of one cloud: every colour gets its own patch on the wings (mirrored on both
// sides), and the patches melt into each other like light through coloured glass.
// The edges glow and blur into the dark. Frames 0–3 flap the wings, frame 4 rests open.

export const BUTTERFLY_WIDTH = 240; // px of each frame
export const BUTTERFLY_HEIGHT = 200;
export const FLAP_FRAMES = 4;

type RGB = [number, number, number];

const OPEN = [1, 0.62, 0.22, 0.62]; // how wide the wings are in each flapping frame (1 = fully open)

// Right-hand wings, measured from the body (x outwards, y down). The left is a mirror.
const UPPER = "M 0 -4 C 18 -40 58 -72 96 -72 C 108 -62 104 -30 88 -10 C 72 6 32 10 0 6 Z";
const LOWER = "M 0 6 C 30 6 68 16 72 44 C 72 70 44 78 22 62 C 9 48 2 26 0 10 Z";

// Where colour patches sit on the right wings (the same spots are mirrored on the left).
const SPOTS: [number, number][] = [
  [20, -18], [42, -38], [70, -56], [84, -30], [56, -12], [32, -2],
  [22, 22], [46, 26], [62, 46], [40, 54], [24, 40], [76, -48],
];

export function drawButterflyFrames(palette: RGB[]) {
  const colours = palette.length ? palette : [[240, 240, 240] as RGB];
  const lift = (c: RGB, k: number) => c.map((v) => Math.round(v + (255 - v) * k)) as RGB;
  const rgba = (c: RGB, a: number) => `rgba(${c.join(",")},${a})`;
  const avg = colours.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => Math.round(v / colours.length)) as RGB;

  // Every colour is used: shuffle the spots and give each colour one (and reuse spots if
  // the cloud has more colours than spots, so none is dropped).
  const spots = [...SPOTS].sort(() => Math.random() - 0.5);
  const patches = colours.map((c, k) => {
    const [x, y] = spots[k % spots.length];
    return { c: lift(c, 0.08), x: x + (Math.random() - 0.5) * 10, y: y + (Math.random() - 0.5) * 10, r: 22 + Math.random() * 12 };
  });
  const rim = lift(colours[Math.floor(Math.random() * colours.length)], 0.15); // colour of the outer glow

  const upper = new Path2D(UPPER);
  const lower = new Path2D(LOWER);
  const cx = BUTTERFLY_WIDTH / 2, cy = 96;

  const frames: HTMLCanvasElement[] = [];
  for (let f = 0; f <= FLAP_FRAMES; f++) {
    const open = f < FLAP_FRAMES ? OPEN[f] : 1;
    const canvas = document.createElement("canvas");
    canvas.width = BUTTERFLY_WIDTH;
    canvas.height = BUTTERFLY_HEIGHT;
    const ctx = canvas.getContext("2d")!;

    const wings = (c: CanvasRenderingContext2D) => {
      for (const side of [-1, 1]) {
        c.save();
        c.translate(cx, cy);
        c.scale(side * open, 1);
        c.fill(upper);
        c.fill(lower);
        c.restore();
      }
    };

    // 1. Coloured halo, then the wings with soft edges (a mix of all the colours as a base).
    blurred(ctx, 26, rgba(rim, 0.7), wings);
    blurred(ctx, 5, rgba(lift(avg, 0.3), 1), wings);

    // 2. Every colour as a soft patch, mirrored on both wings, melting into its neighbours.
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    for (const side of [-1, 1])
      for (const p of patches) {
        const x = cx + side * p.x * open, y = cy + p.y, r = p.r;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(p.c, 1));
        g.addColorStop(0.55, rgba(p.c, 0.7));
        g.addColorStop(1, rgba(p.c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    // A soft light near the body, and the rim colour creeping in at the outer edges.
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, 45);
    core.addColorStop(0, "rgba(255,255,255,0.3)");
    core.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, BUTTERFLY_WIDTH, BUTTERFLY_HEIGHT);
    const edge = ctx.createRadialGradient(cx, cy, 40 * open + 20, cx, cy, 110 * open + 20);
    edge.addColorStop(0, rgba(rim, 0));
    edge.addColorStop(1, rgba(rim, 0.35));
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, BUTTERFLY_WIDTH, BUTTERFLY_HEIGHT);
    ctx.restore();

    // 3. A thin, soft body.
    blurred(ctx, 3, "rgba(255,255,255,0.5)", (c) => {
      c.beginPath();
      c.ellipse(cx, cy + 8, 3, 26, 0, 0, Math.PI * 2);
      c.fill();
    });

    grain(ctx);
    frames.push(canvas);
  }
  return frames;
}

// Faint grain: every pixel's see-through-ness wobbles a little, a few specks light up.
function grain(ctx: CanvasRenderingContext2D) {
  const img = ctx.getImageData(0, 0, BUTTERFLY_WIDTH, BUTTERFLY_HEIGHT);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 30) continue; // leave the faint halo alone
    d[i + 3] = Math.min(255, d[i + 3] * (0.9 + Math.random() * 0.16));
    if (d[i + 3] > 40 && Math.random() < 0.001) {
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = 220;
    }
  }
  ctx.putImageData(img, 0, 0);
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
