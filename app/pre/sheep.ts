// Draws a soft, blurry sheep seen from the side: a lumpy cloud of wool, a small
// woolly head with just one eye and one ear, and thin legs. No outlines, a little
// see-through, with fine grain and a few specks of light, like a misty photo.
// Its colours come from one cloud, so you can still see which piece of the picture it was.
// Frames 0–3 walk (the legs swing), frame 4 stands still. The sheep faces right; flip it to face left.

export const SHEEP_WIDTH = 256; // px of each frame
export const SHEEP_HEIGHT = 200;
export const RUN_FRAMES = 4;

type RGB = [number, number, number];
type Circle = [x: number, y: number, r: number];

export function drawSheepFrames(palette: RGB[]) {
  const colours = palette.length ? palette : [[240, 240, 240] as RGB];
  const pick = () => colours[Math.floor(Math.random() * colours.length)];
  const avg = colours.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => Math.round(v / colours.length)) as RGB;
  const lift = (c: RGB, k: number) => c.map((v) => Math.round(v + (255 - v) * k)) as RGB;
  const dark = (c: RGB, k: number) => c.map((v) => Math.round(v * k)) as RGB;

  // Decided once per sheep, so every frame shows the same sheep.
  const wool: Circle[] = [];
  for (let n = 0; n < 12; n++) {
    const a = (n / 12) * Math.PI * 2 + Math.random() * 0.25;
    wool.push([112 + Math.cos(a) * 58, 84 + Math.sin(a) * 30, 19 + Math.random() * 7]); // bumpy edge
  }
  wool.push([112, 84, 50]); // filled middle
  wool.push([112 - 30, 84, 34], [112 + 30, 84, 34]);
  const head: Circle = [196, 60, 20]; // a small woolly lump at the front
  const ear = { x: 188, y: 62, rx: 14, ry: 6, turn: 0.5 + (Math.random() - 0.5) * 0.3 }; // droops down and back
  const eye = { x: 205, y: 58 };
  const patches = Array.from({ length: 8 }, () => ({ x: 60 + Math.random() * 150, y: 50 + Math.random() * 70, r: 25 + Math.random() * 30, c: pick() }));
  const legX = [80, 98, 130, 148];

  const frames: HTMLCanvasElement[] = [];
  for (let f = 0; f <= RUN_FRAMES; f++) {
    const canvas = document.createElement("canvas");
    canvas.width = SHEEP_WIDTH;
    canvas.height = SHEEP_HEIGHT;
    const ctx = canvas.getContext("2d")!;
    const walking = f < RUN_FRAMES;
    const phase = (f / RUN_FRAMES) * Math.PI * 2;
    const bob = walking ? Math.abs(Math.sin(phase)) * -3 : 0; // body lifts a little mid-stride

    // 1. Legs: thin, blurred, darker wool colour. Diagonal pairs swing together.
    blurred(ctx, 3, `rgba(${dark(avg, 0.55).join(",")},0.85)`, (c) => {
      legX.forEach((x, k) => {
        const swing = walking ? Math.sin(phase + (k % 2 === 0 ? 0 : Math.PI)) * 0.35 : 0;
        const top = 104 + bob, length = 62;
        c.save();
        c.translate(x, top);
        c.rotate(swing);
        c.beginPath();
        c.roundRect(-4, 0, 8, length, 4);
        c.fill();
        c.restore();
      });
    });

    // 2. The wool: a wide faint glow, then the body, heavily blurred and a little see-through.
    const silhouette = (c: CanvasRenderingContext2D) => {
      for (const [x, y, r] of [...wool, head]) {
        c.beginPath();
        c.arc(x, y + bob, r, 0, Math.PI * 2);
        c.fill();
      }
    };
    blurred(ctx, 24, `rgba(${lift(avg, 0.2).join(",")},0.4)`, silhouette);
    blurred(ctx, 6, `rgba(${lift(avg, 0.15).join(",")},0.85)`, silhouette);

    // 3. The cloud's colours drifting inside, and a light core.
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    for (const p of patches) {
      const g = ctx.createRadialGradient(p.x, p.y + bob, 0, p.x, p.y + bob, p.r);
      g.addColorStop(0, `rgba(${p.c.join(",")},0.6)`);
      g.addColorStop(1, `rgba(${p.c.join(",")},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(p.x - p.r, p.y + bob - p.r, p.r * 2, p.r * 2);
    }
    const core = ctx.createRadialGradient(115, 76 + bob, 0, 115, 84 + bob, 80);
    core.addColorStop(0, "rgba(255,255,255,0.4)");
    core.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, SHEEP_WIDTH, SHEEP_HEIGHT);
    ctx.restore();

    // 4. Head: just one soft ear and one soft eye.
    blurred(ctx, 3, `rgba(${dark(avg, 0.6).join(",")},0.7)`, (c) => {
      c.beginPath();
      c.ellipse(ear.x, ear.y + bob, ear.rx, ear.ry, ear.turn, 0, Math.PI * 2);
      c.fill();
    });
    blurred(ctx, 2, `rgba(${dark(avg, 0.25).join(",")},0.85)`, (c) => {
      c.beginPath();
      c.ellipse(eye.x, eye.y + bob, 3.5, 3, 0, 0, Math.PI * 2);
      c.fill();
    });

    // 5. Fine grain and a few specks of light.
    grain(ctx);
    frames.push(canvas);
  }
  return frames;
}

// Every pixel's see-through-ness wobbles a little, and a few specks light up.
function grain(ctx: CanvasRenderingContext2D) {
  const img = ctx.getImageData(0, 0, SHEEP_WIDTH, SHEEP_HEIGHT);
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
