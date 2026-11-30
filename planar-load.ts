import {resolveAnchor} from './anchors.ts';
import type {Mark, Project} from './project.ts';
import {roleOf, positive} from './structural-case.ts';

const pressureUnits: Record<string, number> = {Pa: 1e-6, kPa: 0.001, MPa: 1, 'N/mm²': 1, 'N/mm2': 1};
const forceUnits: Record<string, number> = {N: 1, kN: 1000};

export interface PlanarLoad {
  markId: string;
  confirmed: boolean;
  axis: Mark['axis'];
  totalN: number;
  faces: {shapeId: string; areaMm2: number; forceN: number}[];
}

/** An explicit idealization of flat XY faces, all with +Z outward normal.
 * The primary anchor identifies the first face. A missing face invalidates the whole allocation.
 */
export function planarLoad(project: Project, mark: Mark): PlanarLoad | string {
  const role = roleOf(mark),
    scale = project.analysis?.mmPerUnit;
  if (!mark.planarFaces || !mark.anchor) return '请绑定并明确指定 XY 平面受载区域。';
  if (!positive(scale)) return '请先标定实际长度。';
  const shapes = new Map(project.shapes.map(s => [s.id, s]));
  if (!resolveAnchor(mark.anchor, shapes.get(mark.anchor.shapeId))) return '原受载目标已失效。';
  const ids = [mark.anchor.shapeId, ...mark.planarFaces];
  if (ids.length !== new Set(ids).size) return '受载面存在重复。';
  const faces: PlanarLoad['faces'] = [];
  for (const shapeId of ids) {
    const s = shapes.get(shapeId);
    if (s?.type !== 'rect' && s?.type !== 'circle') return '所选平面已失效或缺少可计算的矩形、圆形整面。';
    const area = s.type === 'rect' ? Math.abs((s.b[0] - s.a[0]) * (s.b[1] - s.a[1])) : Math.PI * s.radius ** 2;
    const areaMm2 = area * scale ** 2;
    if (!positive(areaMm2)) return '受载面积无效。';
    faces.push({shapeId, areaMm2, forceN: 0});
  }
  const pressure = role === 'pressure';
  if (pressure && mark.axis && mark.axis !== '-Z') return 'XY 整面上的正压力指向 −Z，请核对标注方向。';
  const axis = pressure ? '-Z' : mark.axis;
  if (!pressure && role !== 'surfaceTotal' && role !== 'surfaceEach') return '请选择面力或压力用途。';
  if (!axis || axis === 'normal') return '请选择面力的全局方向。';
  const units = pressure ? pressureUnits : forceUnits;
  if (!Object.hasOwn(units, mark.unit) || mark.value === null || !Number.isFinite(mark.value) || mark.value < 0) {
    return pressure ? '正压力采用 Pa、kPa、MPa 或 N/mm²，方向为 −Z。' : '面力需以 N 或 kN 填写非负大小。';
  }
  const value = mark.value * units[mark.unit];
  const areaSum = faces.reduce((sum, face) => sum + face.areaMm2, 0);
  for (const face of faces) {
    if (pressure) face.forceN = value * face.areaMm2;
    else if (role === 'surfaceEach') face.forceN = value;
    else face.forceN = value * (face.areaMm2 / areaSum);
  }
  const totalN = faces.reduce((sum, face) => sum + face.forceN, 0);
  if (!Number.isFinite(totalN) || !positive(areaSum)) return '面积或合力超出计算范围。';
  return {markId: mark.id, confirmed: mark.confirmed, axis, totalN, faces};
}
