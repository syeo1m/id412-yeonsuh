// Turns a picture into 25 clouds.
// The picture is ripped into 25 random pieces with ragged edges. Each piece becomes
// one cloud, in the same place, with the piece's colours where they were in the picture.
// Every colour becomes a few soft puffs: bright or strongly coloured parts make big,
// thick puffs; dark grey parts thin mist.

export const PIECES = 25; // 5 × 5 pieces, but ripped, not cut straight
const ACROSS = 5; // pieces across and down
const SAMPLES = 70; // colours read across the picture's long side
const STEP = 6; // px between two colour samples inside a cloud image
const MARGIN = 5; // extra samples around each piece, so the mist can spill out
const RIP = 0.05; // how ragged the ripped edges are (0 = clean straight-ish edges)
const SATURATION = 2.1; // how strong the colours are (1 = as in the picture, 2 = very strong)
const DEEPEN = 1.25; // >1 makes pale colours deeper, so a cloud shows its colour instead of looking white

export type Cloud = {
  seed: number; // makes each cloud move differently
  layers: HTMLCanvasElement[]; // two slightly different versions, blended while moving
  // Where the cloud image sits on the picture, 0–1 of the picture's width / height.
  left: number;
  top: number;
  width: number;
  height: number;
  // Centre of the piece, 0–1 of the picture.
  cx: number;
  cy: number;
  depth: number; // -1 (far) to 1 (near): where it floats in 3D once it is a cloud
  // How far the mouse has pushed it from its place (screen px), and how fast it is moving.
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  palette: [number, number, number][]; // a few of the piece's colours, for the sheep's wool
  touch: number; // seconds the mouse star has been touching it without a break
  // Once touched long enough it becomes a sheep (null while it is still a cloud).
  sheep: { since: number; x: number; y: number; z: number; facing: number } | null;
};

export function makeClouds(image: HTMLImageElement): Cloud[] {
  // Shrink the picture (keeping its shape) so every pixel is one colour sample.
  const scale = SAMPLES / Math.max(image.width, image.height);
  const cols = Math.max(1, Math.round(image.width * scale));
  const rows = Math.max(1, Math.round(image.height * scale));
  const small = document.createElement("canvas");
  small.width = cols;
  small.height = rows;
  const smallCtx = small.getContext("2d", { willReadFrequently: true })!;
  smallCtx.drawImage(image, 0, 0, cols, rows);
  const pixels = smallCtx.getImageData(0, 0, cols, rows).data;

  const owner = ripIntoPieces(cols, rows);

  const clouds: Cloud[] = [];
  for (let piece = 0; piece < PIECES; piece++) {
    // Find the box around this piece.
    let minI = cols, maxI = -1, minJ = rows, maxJ = -1, sumI = 0, sumJ = 0, count = 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (owner[j * cols + i] !== piece) continue;
        minI = Math.min(minI, i);
        maxI = Math.max(maxI, i);
        minJ = Math.min(minJ, j);
        maxJ = Math.max(maxJ, j);
        sumI += i;
        sumJ += j;
        count++;
      }
    }
    if (count === 0) continue; // a piece with no samples (very small pictures only)

    // Pick 12 of the piece's colours at random: the sheep's wool, if it ever becomes one.
    const palette: [number, number, number][] = [];
    for (let tries = 0; palette.length < 12 && tries < 2000; tries++) {
      const i = minI + Math.floor(Math.random() * (maxI - minI + 1));
      const j = minJ + Math.floor(Math.random() * (maxJ - minJ + 1));
      if (owner[j * cols + i] !== piece) continue;
      const k = (j * cols + i) * 4;
      palette.push(saturate(pixels[k], pixels[k + 1], pixels[k + 2]));
    }

    const box = { minI: minI - MARGIN, minJ: minJ - MARGIN, cols: maxI - minI + 1 + MARGIN * 2, rows: maxJ - minJ + 1 + MARGIN * 2 };
    const seed = Math.random() * 100;
    clouds.push({
      seed,
      layers: [drawCloud(pixels, owner, cols, rows, piece, box), drawCloud(pixels, owner, cols, rows, piece, box)],
      left: box.minI / cols,
      top: box.minJ / rows,
      width: box.cols / cols,
      height: box.rows / rows,
      cx: (sumI / count + 0.5) / cols,
      cy: (sumJ / count + 0.5) / rows,
      depth: Math.random() * 2 - 1,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      palette,
      touch: 0,
      sheep: null,
    });
  }
  return clouds;
}

// Decides which piece every colour sample belongs to.
// 25 random points (one somewhere in each square of a 5 × 5 grid, so pieces are
// roughly the same size); each sample goes to the nearest point. Wavy noise added
// to the distance makes the edges between pieces ragged, like ripped paper.
function ripIntoPieces(cols: number, rows: number) {
  const points: { x: number; y: number }[] = [];
  for (let r = 0; r < ACROSS; r++) {
    for (let c = 0; c < ACROSS; c++) {
      points.push({ x: (c + 0.15 + Math.random() * 0.7) / ACROSS, y: (r + 0.15 + Math.random() * 0.7) / ACROSS });
    }
  }
  const wave = points.map(() => Math.random() * 100); // each piece's edge wobbles differently

  const owner = new Int16Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) / cols;
      const y = (j + 0.5) / rows;
      let best = 0;
      let bestDistance = Infinity;
      points.forEach((point, k) => {
        const w = wave[k];
        const ragged =
          0.6 * Math.sin(x * 23 + w) * Math.sin(y * 19 + w * 1.7) + // big wobbles
          0.3 * Math.sin((x + y) * 61 + w * 2.3) + // small wobbles
          0.3 * (Math.random() - 0.5); // torn fibres
        const distance = Math.hypot(x - point.x, y - point.y) + ragged * RIP;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = k;
        }
      });
      owner[j * cols + i] = best;
    }
  }
  return owner;
}

// Paints one cloud from one ripped piece of the picture.
function drawCloud(
  pixels: Uint8ClampedArray,
  owner: Int16Array,
  cols: number,
  rows: number,
  piece: number,
  box: { minI: number; minJ: number; cols: number; rows: number },
) {
  const canvas = document.createElement("canvas");
  canvas.width = box.cols * STEP;
  canvas.height = box.rows * STEP;
  const ctx = canvas.getContext("2d")!;
  const middleX = canvas.width / 2;
  const middleY = canvas.height / 2;

  for (let j = box.minJ; j < box.minJ + box.rows; j++) {
    for (let i = box.minI; i < box.minI + box.cols; i++) {
      if (i < 0 || j < 0 || i >= cols || j >= rows || owner[j * cols + i] !== piece) continue;

      const k = (j * cols + i) * 4;
      const [r, g, b] = saturate(pixels[k], pixels[k + 1], pixels[k + 2]);
      // Thick where the colour is bright OR strongly coloured, so a deep red stays
      // a solid red cloud instead of fading into thin mist.
      const brightness = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const colourful = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      const light = Math.max(brightness, colourful);

      // How deep inside the piece this sample is: 1 in the middle, lower near the ripped edge.
      const inside = insideAmount(owner, cols, rows, piece, i, j);

      const x = (i - box.minI + 0.5) * STEP;
      const y = (j - box.minJ + 0.5) * STEP;

      // Body: a few large soft puffs that melt into each other (no small grains, so it reads
      // as soft cloud even when you fly right up to it).
      for (let p = 0; p < 3; p++) {
        const radius = STEP * (1.6 + Math.random() * 3) * (0.6 + 0.8 * light);
        const alpha = (0.05 + 0.25 * light) * inside * (0.5 + 0.5 * Math.random());
        puff(ctx, x + (Math.random() - 0.5) * STEP * 2, y + (Math.random() - 0.5) * STEP * 2, radius, r, g, b, alpha);
      }

      // Stray wisps from the ripped edge: a little mist drifting outwards.
      if (inside < 0.8 && Math.random() < 0.3) {
        const out = 1 + Math.random() * 3;
        const dx = x - middleX;
        const dy = y - middleY;
        const length = Math.hypot(dx, dy) || 1;
        const radius = STEP * (0.8 + Math.random() * 1.5);
        puff(ctx, x + (dx / length) * STEP * out, y + (dy / length) * STEP * out, radius, r, g, b, (0.01 + 0.06 * light) * Math.random());
      }
    }
  }
  return canvas;
}

// Makes a colour stronger: pushes it away from grey, so reds get redder, blues bluer,
// then deepens pale colours a little so they don't wash out to white.
// Pure greys stay grey.
function saturate(r: number, g: number, b: number): [number, number, number] {
  const grey = (r + g + b) / 3;
  const push = (v: number) => Math.min(255, Math.max(0, grey + (v - grey) * SATURATION));
  const deepen = (v: number) => Math.round(255 * Math.pow(v / 255, DEEPEN));
  return [deepen(push(r)), deepen(push(g)), deepen(push(b))];
}

// Share of the nearby samples (5 × 5 around this one) that belong to the same piece.
function insideAmount(owner: Int16Array, cols: number, rows: number, piece: number, i: number, j: number) {
  let same = 0;
  let total = 0;
  for (let dj = -2; dj <= 2; dj++) {
    for (let di = -2; di <= 2; di++) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
      total++;
      if (owner[nj * cols + ni] === piece) same++;
    }
  }
  return 0.25 + 0.75 * (same / total);
}

// One soft round puff: solid in the middle, fading to nothing at the edge.
function puff(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, r: number, g: number, b: number, alpha: number) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, `rgba(${r},${g},${b},${alpha})`);
  gradient.addColorStop(0.5, `rgba(${r},${g},${b},${alpha * 0.4})`);
  gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// 0 below a, 1 above b, a smooth curve in between.
export function smoothstep(a: number, b: number, v: number) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
