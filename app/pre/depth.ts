// How near each part of the photo is, estimated from the photo alone by an AI model
// (Depth Anything V2, small), run in the browser with Transformers.js.
// The model (about 27 MB) is downloaded from Hugging Face the first time, then cached by the browser.

const MODEL = "onnx-community/depth-anything-v2-small";
const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5";

/** A depth map: one value per pixel, 0 = farthest, 1 = nearest. */
export type DepthMap = { data: Uint8Array; width: number; height: number };

// The model is loaded once and kept for the next photos.
let estimator: Promise<(image: string) => Promise<{ depth: { data: Uint8Array | Uint8ClampedArray; width: number; height: number } }>> | null = null;

function loadEstimator() {
  // Loaded from a CDN at run time, so nothing needs installing (pnpm add @huggingface/transformers
  // and import("@huggingface/transformers") would do the same offline).
  estimator ??= (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ TRANSFORMERS_URL) as Promise<{ pipeline: (...args: unknown[]) => unknown }>).then(
    // q8: the small, quantised version of the model; wasm: runs on the CPU in every browser.
    ({ pipeline }) =>
      pipeline("depth-estimation", MODEL, { dtype: "q8", device: "wasm" }) as unknown as Promise<
        (image: string) => Promise<{ depth: { data: Uint8Array; width: number; height: number } }>
      >,
  );
  return estimator;
}

const LOW = 0.02; // the farthest 2 % of the pixels all count as "farthest"...
const HIGH = 0.98; // ...and the nearest 2 % as "nearest", so a few extreme pixels do not squeeze the rest

/** The photo (a data URL) → its depth map, with the same size as the photo. */
export async function estimateDepth(image: string): Promise<DepthMap> {
  const estimate = await loadEstimator();
  const { depth } = await estimate(image);
  return { data: stretch(depth.data as Uint8Array), width: depth.width, height: depth.height };
}

// Stretch the values so the range from LOW to HIGH fills 0..255: more contrast in depth.
function stretch(data: Uint8Array) {
  const sorted = Uint8Array.from(data).sort();
  const low = sorted[Math.floor(sorted.length * LOW)];
  const high = Math.max(low + 1, sorted[Math.floor(sorted.length * HIGH)]);
  return data.map((value) => Math.max(0, Math.min(255, ((value - low) / (high - low)) * 255)));
}

/** The depth map as a grey picture (white = near), to check what the model saw. */
export function depthPicture(depth: DepthMap) {
  const canvas = document.createElement("canvas");
  canvas.width = depth.width;
  canvas.height = depth.height;
  const context = canvas.getContext("2d")!;
  const picture = context.createImageData(depth.width, depth.height);
  depth.data.forEach((value, i) => picture.data.set([value, value, value, 255], i * 4));
  context.putImageData(picture, 0, 0);
  return canvas.toDataURL();
}

/** How near the photo is at (u, v), both 0..1 across and down: 0 = farthest, 1 = nearest. */
export function nearAt(depth: DepthMap, u: number, v: number) {
  const x = Math.min(depth.width - 1, Math.floor(u * depth.width));
  const y = Math.min(depth.height - 1, Math.floor(v * depth.height));
  return depth.data[y * depth.width + x] / 255;
}
