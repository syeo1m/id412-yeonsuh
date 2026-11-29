// Finds the things in the picture (people, chairs, cups...) and cuts each one out
// with soft, fading edges, so they can live in the dream landscape behind the clouds.
// Recognition runs inside the browser (MediaPipe); the picture never leaves the computer.
// If nothing is recognised, the most eye-catching parts of the picture are used instead.

export type Piece = {
  canvas: HTMLCanvasElement; // the cut-out, with soft edges
  label: string; // what it was recognised as ("region" for the fallback)
  area: number; // share of the picture it covered, 0–1 (small things become big in the dream)
};

const MAX_PIECES = 6;
const MIN_SCORE = 0.3; // how sure the recogniser must be
const CUT_SIZE = 384; // longest side of a cut-out, in px
const PAD = 0.12; // extra space around each recognised box, so the soft edge doesn't eat the object

// The recogniser's program (same version as the installed package) and model, loaded once from the internet the first time.
// (For an offline exhibition, put both in /public and change these two addresses.)
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";

type Box = { x: number; y: number; w: number; h: number; label: string };

let detector: Promise<{ detect: (image: HTMLImageElement) => { detections: Detection[] } } | null> | null = null;
type Detection = {
  boundingBox?: { originX: number; originY: number; width: number; height: number };
  categories: { categoryName: string; score: number }[];
};

function loadDetector() {
  detector ??= (async () => {
    try {
      const { FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(WASM);
      return await ObjectDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL },
        scoreThreshold: MIN_SCORE,
        maxResults: 12,
        runningMode: "IMAGE",
      });
    } catch (error) {
      console.warn("Object recognition unavailable, using the fallback.", error);
      return null;
    }
  })();
  return detector;
}

export async function findObjects(image: HTMLImageElement): Promise<Piece[]> {
  const W = image.naturalWidth, H = image.naturalHeight;
  let boxes: Box[] = [];

  const recogniser = await loadDetector();
  if (recogniser) {
    try {
      const { detections } = recogniser.detect(image);
      for (const d of detections) {
        const b = d.boundingBox;
        if (!b || b.width < W * 0.04 || b.height < H * 0.04) continue; // too small to read
        const box = { x: b.originX, y: b.originY, w: b.width, h: b.height, label: d.categories[0]?.categoryName ?? "thing" };
        if (boxes.some((other) => overlap(box, other) > 0.6)) continue; // same thing twice
        boxes.push(box);
        if (boxes.length >= MAX_PIECES) break;
      }
    } catch (error) {
      console.warn("Recognition failed on this picture, using the fallback.", error);
    }
  }

  // Too few things found: add the most eye-catching parts of the picture.
  if (boxes.length < 3) boxes = boxes.concat(eyeCatching(image, 3 - boxes.length + 1, boxes));

  return boxes.map((box) => ({ canvas: cutOut(image, box), label: box.label, area: (box.w * box.h) / (W * H) }));
}

// Cut one box out of the picture, a little bigger than the box, with an oval fading edge.
function cutOut(image: HTMLImageElement, box: Box) {
  const W = image.naturalWidth, H = image.naturalHeight;
  const x = Math.max(0, box.x - box.w * PAD), y = Math.max(0, box.y - box.h * PAD);
  const w = Math.min(W - x, box.w * (1 + 2 * PAD)), h = Math.min(H - y, box.h * (1 + 2 * PAD));
  const k = CUT_SIZE / Math.max(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);

  // Keep the middle, fade out towards an oval edge.
  ctx.globalCompositeOperation = "destination-in";
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(canvas.width / 2, canvas.height / 2);
  const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  fade.addColorStop(0, "rgba(0,0,0,1)");
  fade.addColorStop(0.6, "rgba(0,0,0,0.95)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
  return canvas;
}

// Fallback: split the picture into a 6×6 grid, score each cell by how much detail and
// colour it has, and take the best cells (not touching each other or the found boxes).
function eyeCatching(image: HTMLImageElement, count: number, taken: Box[]): Box[] {
  const N = 6, S = 96;
  const small = document.createElement("canvas");
  small.width = S;
  small.height = S;
  const ctx = small.getContext("2d")!;
  ctx.drawImage(image, 0, 0, S, S);
  const px = ctx.getImageData(0, 0, S, S).data;
  const lum = (i: number) => 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
  const cell = S / N;
  const scores: { cx: number; cy: number; score: number }[] = [];
  for (let cy = 0; cy < N; cy++)
    for (let cx = 0; cx < N; cx++) {
      let edge = 0, sat = 0;
      for (let y = cy * cell; y < (cy + 1) * cell - 1; y++)
        for (let x = cx * cell; x < (cx + 1) * cell - 1; x++) {
          const i = (y * S + x) * 4;
          edge += Math.abs(lum(i) - lum(i + 4)) + Math.abs(lum(i) - lum(i + S * 4));
          sat += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]);
        }
      scores.push({ cx, cy, score: edge * (0.5 + sat / (cell * cell * 255)) });
    }
  scores.sort((a, b) => b.score - a.score);

  const W = image.naturalWidth, H = image.naturalHeight;
  const out: Box[] = [];
  for (const s of scores) {
    // A region of 2×2 cells around the chosen cell.
    const x0 = Math.min(N - 2, Math.max(0, s.cx - 0.5)), y0 = Math.min(N - 2, Math.max(0, s.cy - 0.5));
    const box = { x: (x0 / N) * W, y: (y0 / N) * H, w: (2 / N) * W, h: (2 / N) * H, label: "region" };
    if ([...taken, ...out].some((other) => overlap(box, other) > 0.2)) continue;
    out.push(box);
    if (out.length >= count) break;
  }
  return out;
}

// How much two boxes overlap: shared area divided by the smaller box's area.
function overlap(a: Box, b: Box) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
}
