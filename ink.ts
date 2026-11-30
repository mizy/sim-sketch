import {isSafePoint} from './geometry.ts';
import type {Point} from './geometry.ts';
import type {PenMark} from './project.ts';

export interface InkSample {
  point: Point;
  pressure: number | null;
  timeMs: number;
}

export function validInk(value: unknown): value is InkSample[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      s =>
        s &&
        isSafePoint(s.point) &&
        Number.isFinite(s.timeMs) &&
        s.timeMs >= 0 &&
        (s.pressure === null || (Number.isFinite(s.pressure) && s.pressure >= 0 && s.pressure <= 1))
    )
  );
}
export function transformInk(ink: InkSample[], move: (p: Point) => Point): InkSample[] {
  return ink.map(sample => ({...sample, point: move(sample.point)}));
}
interface WidthRun {
  points: Point[];
  width: number;
}
const cached = new WeakMap<InkSample[], {length: number; width: number; runs: WidthRun[]}>();

/** The unfitted pen uses measured stylus pressure; mouse/touch strokes keep their chosen width. */
export function pressureRuns(mark: PenMark, width: number): WidthRun[] | undefined {
  const ink = mark.ink;
  if (mark.curve || !ink || ink.length < 2 || ink[0].pressure === null) return;
  const last = cached.get(ink);
  if (last?.length === ink.length && last.width === width) return last.runs;
  const runs: WidthRun[] = [];
  for (let i = 1; i < ink.length; i++) {
    const pressure = ((ink[i - 1].pressure ?? 0.5) + (ink[i].pressure ?? 0.5)) / 2;
    const weight = width * (0.25 + Math.round(pressure * 16) / 16);
    const previous = runs.at(-1);
    if (previous?.width === weight) previous.points.push(ink[i].point);
    else runs.push({points: [ink[i - 1].point, ink[i].point], width: weight});
  }
  cached.set(ink, {length: ink.length, width, runs});
  return runs;
}
