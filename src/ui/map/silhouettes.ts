/**
 * Our own aircraft, seen from above. Each outline is half an aircraft, nose to
 * tail along the right wing, in units of the aircraft's length with the nose
 * at x = 0.5. The other half is its mirror, which is also how a bank is drawn:
 * the two wings are foreshortened by different amounts.
 */

import type { Airframe } from '../../core/airframe';
import type { Canvas2D } from './api';

type Half = ReadonlyArray<readonly [number, number]>;
export type Shape = Exclude<Airframe, 'unknown'>;

/** An engine pod breaking the leading edge: centre, half width, nose, and the edge either side. */
const pod = (y: number, half: number, nose: number, inner: number, outer: number): Half => [
  [inner, y - half],
  [nose - half * 0.6, y - half],
  [nose, y - half * 0.55],
  [nose, y + half * 0.55],
  [nose - half * 0.6, y + half],
  [outer, y + half],
];

const HALVES: Record<Shape, Half> = {
  // Four engines, deep sweep, a broad tailplane.
  heavy: [
    [0.5, 0], [0.49, 0.022], [0.462, 0.043], [0.42, 0.056], [0.25, 0.058], [0.222, 0.066],
    ...pod(0.178, 0.026, 0.22, 0.152, 0.116),
    ...pod(0.318, 0.024, 0.112, 0.05, 0.014),
    [-0.112, 0.476], [-0.142, 0.502], [-0.17, 0.504], [-0.158, 0.476],
    [-0.088, 0.24], [-0.074, 0.15], [-0.088, 0.058],
    [-0.27, 0.055], [-0.352, 0.044], [-0.374, 0.05], [-0.462, 0.196], [-0.5, 0.2], [-0.462, 0.03], [-0.5, 0.008], [-0.5, 0],
  ],
  // Two big engines, long raked wings.
  wide: [
    [0.5, 0], [0.488, 0.024], [0.458, 0.045], [0.412, 0.057], [0.226, 0.058], [0.196, 0.068],
    ...pod(0.178, 0.037, 0.224, 0.142, 0.096),
    [-0.052, 0.43], [-0.122, 0.505], [-0.152, 0.522], [-0.136, 0.46],
    [-0.09, 0.24], [-0.082, 0.16], [-0.1, 0.058],
    [-0.27, 0.055], [-0.36, 0.042], [-0.38, 0.048], [-0.458, 0.176], [-0.492, 0.18], [-0.462, 0.026], [-0.5, 0.007], [-0.5, 0],
  ],
  // Shorter, plainer, mild sweep, a stubby tube.
  narrow: [
    [0.5, 0], [0.486, 0.03], [0.45, 0.056], [0.4, 0.068], [0.17, 0.07], [0.136, 0.082],
    ...pod(0.196, 0.036, 0.186, 0.096, 0.066),
    [-0.034, 0.446], [-0.05, 0.462], [-0.112, 0.462], [-0.116, 0.44],
    [-0.108, 0.2], [-0.136, 0.07],
    [-0.27, 0.066], [-0.366, 0.05], [-0.386, 0.056], [-0.446, 0.18], [-0.496, 0.18], [-0.482, 0.028], [-0.5, 0.01], [-0.5, 0],
  ],
  // Straight high-aspect wing, long nacelles, propeller discs edge on.
  light: [
    [0.5, 0], [0.484, 0.028], [0.44, 0.052], [0.38, 0.062], [0.112, 0.064],
    [0.108, 0.148], [0.196, 0.156], [0.2, 0.09], [0.232, 0.09], [0.232, 0.27], [0.2, 0.27], [0.196, 0.204], [0.1, 0.212],
    [0.052, 0.51], [0.034, 0.52], [-0.022, 0.52], [-0.032, 0.5],
    [-0.046, 0.212], [-0.106, 0.196], [-0.106, 0.164], [-0.05, 0.148], [-0.056, 0.064],
    [-0.24, 0.056], [-0.4, 0.034], [-0.414, 0.19], [-0.482, 0.19], [-0.486, 0.018], [-0.5, 0],
  ],
};

export const shapeFor = (a: Airframe): Shape => (a === 'unknown' ? 'narrow' : a);

/** Length on screen in CSS px at the whole-chart zoom. */
export const LENGTH: Record<Shape, number> = { heavy: 34, wide: 30, narrow: 24, light: 20 };

/** Add an aircraft to the current path. */
export function traceAircraft(ctx: Canvas2D, shape: Shape, x: number, y: number, heading: number, bank: number, length: number): void {
  const half = HALVES[shape];
  const c = Math.cos(heading) * length;
  const s = Math.sin(heading) * length;
  const squeeze = Math.cos(bank);
  const lean = Math.sin(bank) * 0.11;
  // The fuselage is round, so only what is outside it foreshortens.
  const widthOf = (w: number, k: number) => (w <= 0.07 ? w : 0.07 + (w - 0.07) * k);
  const right = squeeze - lean;
  const left = squeeze + lean;
  for (let i = 0; i < half.length; i++) {
    const [u, w] = half[i]!;
    const v = widthOf(w, right);
    const px = x + u * c - v * s;
    const py = y + u * s + v * c;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  for (let i = half.length - 2; i > 0; i--) {
    const [u, w] = half[i]!;
    const v = -widthOf(w, left);
    ctx.lineTo(x + u * c - v * s, y + u * s + v * c);
  }
  ctx.closePath();
}

/** The outline as SVG path data, pointing up, in a square of `size` centred on 0. For the app icon. */
export function silhouetteSvg(shape: Shape, size = 100): string {
  const half = HALVES[shape];
  const f = (n: number) => (n * size).toFixed(2).replace(/\.?0+$/, '');
  const right = half.map(([u, w]) => `${f(w)} ${f(-u)}`);
  const left = half
    .slice(1, -1)
    .reverse()
    .map(([u, w]) => `${f(-w)} ${f(-u)}`);
  return `M${right.concat(left).join('L')}Z`;
}
