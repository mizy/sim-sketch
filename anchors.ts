// An anchor identifies a feature of a drawing object. Mesh indices and screen pixels never enter this contract.
import {rectCorners} from './geometry.ts';
import type {Point, Shape} from './geometry.ts';
import {translatedMark} from './annotations.ts';
import type {Mark, Project} from './project.ts';

export interface Anchor {
  shapeId: string;
  shapeType: 'line' | 'rect' | 'circle' | 'path';
  edge: number;
  t: number; // fraction along an oriented edge, or a full turn from +X on a circle
}

export function isAnchor(value: unknown): value is Anchor {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<Anchor>;
  return (
    typeof a.shapeId === 'string' &&
    !!a.shapeId &&
    (a.shapeType === 'line' || a.shapeType === 'rect' || a.shapeType === 'circle' || a.shapeType === 'path') &&
    Number.isSafeInteger(a.edge) &&
    a.edge! >= 0 &&
    typeof a.t === 'number' &&
    a.t >= 0 &&
    a.t <= 1
  );
}

export function attachmentPoint(mark: Mark): Point {
  if (mark.shape === 'arrow') return mark.b;
  if (mark.shape === 'region') return [(mark.a[0] + mark.b[0]) / 2, (mark.a[1] + mark.b[1]) / 2];
  return mark.shape === 'text' ? mark.a : mark.points[0];
}

type Edge = [Point, Point];
function edgesOf(shape: Shape): Edge[] {
  if (shape.type === 'line') return shape.points.slice(1).map((p, i) => [shape.points[i], p]);
  const rings = shape.type === 'rect' ? [rectCorners(shape)] : shape.type === 'path' ? shape.polygons.flat() : [];
  const edges: Edge[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      if (a[0] !== b[0] || a[1] !== b[1]) edges.push([a, b]);
    }
  }
  return edges;
}

export function anchorEdgeCount(shape: Shape): number {
  return shape.type === 'circle' ? 1 : edgesOf(shape).length;
}

export function resolveAnchor(anchor: Anchor, shape: Shape | undefined): Point | null {
  if (!shape || shape.id !== anchor.shapeId || shape.type !== anchor.shapeType || !isAnchor(anchor)) return null;
  if (shape.type === 'circle') {
    if (anchor.edge !== 0) return null;
    const angle = anchor.t * 2 * Math.PI;
    return [shape.center[0] + shape.radius * Math.cos(angle), shape.center[1] + shape.radius * Math.sin(angle)];
  }
  const [a, b] = edgesOf(shape)[anchor.edge] ?? [];
  return a && b ? [a[0] + anchor.t * (b[0] - a[0]), a[1] + anchor.t * (b[1] - a[1])] : null;
}

/** @entry Pick an actual feature rather than binding to the current grid/screen position. */
export function nearestAnchor(shapes: Shape[], point: Point, radius: number): Anchor | undefined {
  let best: Anchor | undefined;
  let distance = radius;
  for (const shape of shapes) {
    if (shape.type !== 'rect' && shape.type !== 'line' && shape.type !== 'circle' && shape.type !== 'path')
      continue;
    const segments = edgesOf(shape);
    const edges = shape.type === 'circle' ? 1 : segments.length;
    for (let edge = 0; edge < edges; edge++) {
      let t: number;
      let hit: Point;
      if (shape.type === 'circle') {
        const angle = Math.atan2(point[1] - shape.center[1], point[0] - shape.center[0]);
        t = (1 + angle / (2 * Math.PI)) % 1;
        hit = [shape.center[0] + shape.radius * Math.cos(angle), shape.center[1] + shape.radius * Math.sin(angle)];
      } else {
        const [a, b] = segments[edge];
        const dx = b[0] - a[0],
          dy = b[1] - a[1];
        const length2 = dx * dx + dy * dy;
        if (!length2) continue;
        t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2));
        if (Math.hypot(point[0] - a[0], point[1] - a[1]) <= radius) t = 0;
        else if (Math.hypot(point[0] - b[0], point[1] - b[1]) <= radius) t = 1;
        hit = [a[0] + t * dx, a[1] + t * dy];
      }
      const d = Math.hypot(hit[0] - point[0], hit[1] - point[1]);
      if (d <= distance) {
        best = {shapeId: shape.id, shapeType: shape.type, edge, t};
        distance = d;
      }
    }
  }
  return best;
}

/** Keep the last visible position of orphaned evidence so the user can rebind it. */
export function followAnchors(project: Project): Project {
  if (!project.marks.some(mark => mark.anchor)) return project;
  const shapes = new Map(project.shapes.map(shape => [shape.id, shape]));
  let changed = false;
  const marks = project.marks.map(mark => {
    if (!mark.anchor) return mark;
    const target = resolveAnchor(mark.anchor, shapes.get(mark.anchor.shapeId));
    if (mark.confirmed && mark.planarFaces?.some(id => !shapes.has(id))) {
      mark = {...mark, confirmed: false};
      changed = true;
    }
    if (!target) {
      if (!mark.confirmed) return mark;
      changed = true;
      return {...mark, confirmed: false};
    }
    const p = attachmentPoint(mark);
    const dx = target[0] - p[0],
      dy = target[1] - p[1];
    if (Math.abs(dx) + Math.abs(dy) < 1e-9) return mark;
    changed = true;
    return translatedMark(mark, dx, dy);
  });
  return changed ? {...project, marks} : project;
}
