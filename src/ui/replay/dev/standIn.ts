/**
 * DEVELOPMENT ONLY. A stand-in for the real chart so the exporter can be built
 * and tested before the chart is merged. It honours the same contract: a frame
 * depends only on its inputs. Positions are made up.
 */

import { airportIdForPlace, groundStopAt, lastAt, worldAt, type Airport, type FlightView, type History } from '../../../core/world';
import { statusWord } from '../../../core/words';
import type { Camera, ChartRenderer, Frame, Located } from '../../map/api';
import { palette } from '../palette';

const W = 1600;
const H = 1000;
/** Time to cross from one place to the next. */
const HOP_MS = 9000;

function hash(s: string): number {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
}

interface Point {
  x: number;
  y: number;
}

function airportPoint(id: string, kind: Airport['kind']): Point {
  const a = hash(id);
  const b = hash(`${id}~`);
  return kind === 'project'
    ? { x: 260 + a * 520, y: 220 + b * 560 }
    : { x: 1080 + a * 360, y: 160 + b * 680 };
}

function kindOf(id: string): Airport['kind'] {
  if (id.startsWith('project:')) return 'project';
  if (id.startsWith('mcp:')) return 'mcp';
  return id === 'web' ? 'web' : 'disk';
}

function placePoint(h: History, key: string, index: number): Point {
  const rec = h.flights.get(key)!;
  const place = index >= 0 ? rec.track[index]!.place : ({ kind: 'here' } as const);
  const id = airportIdForPlace(place, rec.project);
  const base = airportPoint(id, kindOf(id));
  const spread = hash(`${key}:${place.kind === 'project' ? (place.area ?? '') : ''}`) * Math.PI * 2;
  const r = place.kind === 'project' && place.area ? 96 : 28;
  return { x: base.x + Math.cos(spread) * r, y: base.y + Math.sin(spread) * r };
}

function position(h: History, key: string, t: number): Located | null {
  const rec = h.flights.get(key);
  if (!rec || t < rec.openedAt) return null;
  const i = lastAt(rec.track, t);
  const b = placePoint(h, key, i);
  const a = placePoint(h, key, i - 1);
  const began = i >= 0 ? rec.track[i]!.t : rec.openedAt;
  const u = Math.min(1, (t - began) / HOP_MS);
  const e = u * u * (3 - 2 * u);
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, heading: Math.atan2(b.y - a.y, b.x - a.x) };
}

export function createStandInRenderer(): ChartRenderer {
  const home = (width: number, height: number): Camera => ({ x: W / 2, y: H / 2, zoom: Math.max(width / W, height / H) });

  return {
    draw(f: Frame): void {
      const p = palette();
      const { ctx, camera } = f;
      const sx = (x: number) => (x - camera.x) * camera.zoom + f.width / 2;
      const sy = (y: number) => (y - camera.y) * camera.zoom + f.height / 2;
      ctx.fillStyle = p.sea0;
      ctx.fillRect(0, 0, f.width, f.height);
      ctx.strokeStyle = p.chartFaint;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 100) ctx.moveTo(sx(x), sy(0)), ctx.lineTo(sx(x), sy(H));
      for (let y = 0; y <= H; y += 100) ctx.moveTo(sx(0), sy(y)), ctx.lineTo(sx(W), sy(y));
      ctx.stroke();

      const world = worldAt(f.history, f.t);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      for (const a of world.airports) {
        const q = airportPoint(a.id, a.kind);
        ctx.strokeStyle = p.chartLine;
        ctx.beginPath();
        ctx.arc(sx(q.x), sy(q.y), 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = p.chartLine;
        ctx.font = `400 11px ${p.mono}`;
        ctx.fillText(`${f.naming.code(a)} ${f.naming.name(a)}`, sx(q.x) + 12, sy(q.y) + 4);
      }
      for (const v of world.flights) drawFlight(f, v, sx, sy);
      if (groundStopAt(f.history, f.t)) {
        ctx.fillStyle = p.ink1;
        ctx.fillRect(0, 0, f.width, 24);
        ctx.fillStyle = p.ivory0;
        ctx.font = `400 12px ${p.sans}`;
        ctx.fillText('Ground stop', 16, 16);
      }
    },
    locate: position,
    hit: () => null,
    fit(h, t, width, height, keys): Camera {
      const list = keys ?? worldAt(h, t).flights.map((v) => v.key);
      const points = list.map((k) => position(h, k, t)).filter((q): q is Located => q !== null);
      if (points.length === 0) return home(width, height);
      const xs = points.map((q) => q.x);
      const ys = points.map((q) => q.y);
      const w = Math.max(320, Math.max(...xs) - Math.min(...xs) + 200);
      const hh = Math.max(200, Math.max(...ys) - Math.min(...ys) + 200);
      return {
        x: (Math.max(...xs) + Math.min(...xs)) / 2,
        y: (Math.max(...ys) + Math.min(...ys)) / 2,
        zoom: Math.min(width / w, height / hh, 2.5),
      };
    },
    home,
    dispose: () => undefined,
  };
}

function drawFlight(f: Frame, v: FlightView, sx: (x: number) => number, sy: (y: number) => number): void {
  const p = palette();
  const { ctx } = f;
  const q = position(f.history, v.key, f.t);
  if (!q) return;
  const x = sx(q.x);
  const y = sy(q.y);
  const colour = v.status === 'holding' ? p.amber : v.status === 'diverted' ? p.red : p.ivory0;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(q.heading);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(9, 0);
  ctx.lineTo(-6, 5);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-6, -5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  if (f.selected === v.key) {
    ctx.strokeStyle = p.ivory0;
    ctx.strokeRect(x - 14, y - 14, 28, 28);
  }
  ctx.fillStyle = colour;
  ctx.font = `400 11px ${p.mono}`;
  ctx.fillText(v.callsign, x + 18, y - 4);
  if (v.status !== 'airborne') ctx.fillText(statusWord(v), x + 18, y + 10);
}
