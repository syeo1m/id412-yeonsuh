import { CanvasTexture } from "three";

// The butterfly's shape: its two wings on one side (forewing and hindwing), traced from the
// reference silhouette, without body or antennae. Points on a 256 × 256 canvas, centre at x = 128.
// The left side is the same, mirrored.
const RIGHT_WINGS: [number, number][] = [
  [135, 122], // where the forewing leaves the middle
  [164, 72],
  [203, 44],
  [237, 40], // the forewing's tip
  [246, 53],
  [240, 83],
  [230, 106],
  [228, 125],
  [184, 134], // the notch between forewing and hindwing
  [217, 140],
  [227, 161],
  [223, 184],
  [212, 202],
  [192, 216],
  [174, 217],
  [161, 201],
  [145, 170],
  [134, 142], // back to the middle
];

const SIZE = 256;

// A smooth closed curve through the points: from the middle of one segment to the middle
// of the next, bending at each point.
function traceSide(context: CanvasRenderingContext2D) {
  const points = RIGHT_WINGS;
  const mid = (a: [number, number], b: [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(points[points.length - 1], points[0]);
  context.moveTo(start[0], start[1]);
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const next = mid(point, points[(i + 1) % points.length]);
    context.quadraticCurveTo(point[0], point[1], next[0], next[1]);
  }
  context.closePath();
}

const SHAPE = 0.7; // how much of the square the wings take; the rest is room for the glow
const GLOW = 14; // px on the 256 canvas, how far the glow reaches around the wings

// Both sides of the butterfly: the right wings, and the same mirrored around the middle.
function fillButterfly(context: CanvasRenderingContext2D) {
  context.save();
  // Smaller in the middle of the square, so the glow fits around it.
  context.translate(SIZE / 2, SIZE / 2);
  context.scale(SHAPE, SHAPE);
  context.translate(-SIZE / 2, -SIZE / 2);
  context.beginPath();
  traceSide(context);
  context.fill();
  context.translate(SIZE, 0);
  context.scale(-1, 1);
  context.beginPath();
  traceSide(context);
  context.fill();
  context.restore();
}

/**
 * The butterfly as a texture, the shape of every butterfly in the shader.
 * Two pictures in one: red = the wings with their glow, green = the wings alone (sharp).
 */
export function makeButterflyTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "black";
  context.fillRect(0, 0, SIZE, SIZE);

  // The glow: the butterfly blurred, in red only...
  context.filter = `blur(${GLOW}px)`;
  context.fillStyle = "rgb(255, 0, 0)";
  fillButterfly(context);
  // ...and the wings themselves on top, sharp, in red and green.
  context.filter = "none";
  context.fillStyle = "rgb(255, 255, 0)";
  fillButterfly(context);

  return new CanvasTexture(canvas);
}
