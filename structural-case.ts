import {resolveAnchor} from './anchors.ts';
import type {Point} from './geometry.ts';
import {newShape} from './geometry.ts';
import {defaultLayerId, emptyProject, newMark} from './project.ts';
import type {Mark, Project} from './project.ts';

export const roleLabels = {
  fixed: '固定支座',
  point: '节点力',
  line: '全杆均布线载',
  surfaceTotal: '受载面合计总力',
  surfaceEach: '每个面分别施力',
  pressure: '面压力',
  reaction: '待求反力',
  annotation: '仅作批注'
} as const;
export type LoadRole = keyof typeof roleLabels;
export const axisLabels = {
  '+X': '全局 +X',
  '-X': '全局 −X',
  '+Y': '全局 +Y',
  '-Y': '全局 −Y',
  '+Z': '全局 +Z',
  '-Z': '全局 −Z',
  normal: '杆件左法向（A → B）'
} as const;
export type LoadAxis = keyof typeof axisLabels;

export interface BeamSetup {
  review?: Mark['review'];
  mmPerUnit?: number;
  origin?: Point;
  memberId?: string;
  elasticModulus?: number; // N/mm²
  width?: number; // out of plane, mm
  height?: number; // in-plane section depth, mm
}

export interface CaseIssue {
  markId?: string;
  message: string;
}
interface BeamLoad {
  markId: string;
  kind: 'point' | 'line';
  t: number;
  components: Point;
}
export interface BeamInput {
  memberId: string;
  nodesMm: [Point, Point];
  fixedEnd: 0 | 1;
  supportMarkId: string;
  elasticModulus: number;
  areaMm2: number;
  inertiaMm4: number;
  loads: BeamLoad[];
}

export interface BeamRun {
  revisionId: string;
  solver: 'cantilever-eb/1';
  input: BeamInput;
}

export function roleOf(mark: Mark): LoadRole | undefined {
  if (mark.role) return mark.role;
  if (mark.kind === 'fixed') return 'fixed';
  if (mark.kind === 'pressure') return 'pressure';
  return mark.kind === 'force' ? undefined : 'annotation';
}

export function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

const pointUnits: Record<string, number> = {N: 1, kN: 1000};
const lineUnits: Record<string, number> = {'N/mm': 1, 'N/m': 0.001, 'kN/m': 1};

function loadVector(axis: LoadAxis | undefined, tangent: Point): Point | null {
  switch (axis) {
    case '+X':
      return [1, 0];
    case '-X':
      return [-1, 0];
    case '+Y':
      return [0, 1];
    case '-Y':
      return [0, -1];
    case 'normal':
      return [-tangent[1], tangent[0]];
    default:
      return null;
  }
}

/** @entry Compile confirmed evidence into one auditable XY beam case, or return actionable questions. */
export function reviewCase(project: Project): {issues: CaseIssue[]; input: BeamInput | null} {
  const setup = project.analysis ?? {};
  const issues: CaseIssue[] = [];
  const member = project.shapes.find(s => s.id === setup.memberId);
  let nodes: [Point, Point] | undefined;
  let tangent: Point = [1, 0];
  if (!positive(setup.mmPerUnit)) issues.push({message: '用两个已知点和实际距离标定图纸比例。'});
  if (member?.type !== 'line' || member.points.length !== 2)
    issues.push({message: '选择参与计算的两节点直杆；截图需补充可计算几何。'});
  else if (positive(setup.mmPerUnit)) {
    const origin = setup.origin ?? [0, 0];
    const world = ([x, y]: Point): Point => [
      (x - origin[0]) * setup.mmPerUnit!,
      (origin[1] - y) * setup.mmPerUnit!
    ];
    nodes = [world(member.points[0]), world(member.points[1])];
    const dx = nodes[1][0] - nodes[0][0],
      dy = nodes[1][1] - nodes[0][1],
      length = Math.hypot(dx, dy);
    if (!positive(length)) issues.push({message: '梁的两个节点必须具有可计算的非零距离。'});
    else tangent = [dx / length, dy / length];
  }
  if (!positive(setup.elasticModulus)) issues.push({message: '填写材料弹性模量 E（N/mm²）。'});
  if (!positive(setup.width) || !positive(setup.height)) issues.push({message: '填写矩形截面的宽和高（mm）。'});

  const supports: {id: string; end: 0 | 1}[] = [];
  const loads: BeamLoad[] = [];
  const shapes = new Map(project.shapes.map(s => [s.id, s]));
  for (const mark of project.marks) {
    const role = roleOf(mark);
    if (role === 'annotation' || role === 'reaction') {
      if (mark.source === 'ai' && !mark.confirmed) {
        issues.push({markId: mark.id, message: '请确认这条 AI 建议不作为外载参与计算。'});
      }
      continue;
    }
    const ask = (message: string) => issues.push({markId: mark.id, message});
    if (!mark.confirmed) ask(mark.question || '请核对条件并勾选「已确认」。');
    const anchor = mark.anchor;
    if (!anchor) ask('目标未绑定：选择受力节点、杆件或边。');
    else if (!resolveAnchor(anchor, shapes.get(anchor.shapeId))) ask('原目标已失效，请在图上重新绑定。');
    else if (anchor.shapeId !== setup.memberId) ask('此条件作用在当前计算梁之外。');
    if (!role) {
      ask('确定载荷用途：节点力、均布线载或面力。');
      continue;
    }
    if (role === 'pressure' || role === 'surfaceTotal' || role === 'surfaceEach') {
      ask(
        mark.planarFaces
          ? '平面受载区域可换算合力；计算其变形需要板壳或实体模型。'
          : '面载荷需要实际受载面与面积、适用的板厚或三维模型；当前仅交付草稿。'
      );
      if (!mark.axis && role !== 'pressure') ask(mark.direction || '请确认面力的模型方向。');
      continue;
    }
    if (role === 'fixed' || role === 'point') {
      if (anchor && anchor.t !== 0 && anchor.t !== 1) ask('将此条件绑定到梁端 A 或 B。');
    }
    if (role === 'fixed') {
      if (anchor && (anchor.t === 0 || anchor.t === 1)) supports.push({id: mark.id, end: anchor.t});
      continue;
    }
    const units = role === 'line' ? lineUnits : pointUnits;
    const factor = Object.hasOwn(units, mark.unit) ? units[mark.unit] : undefined;
    if (factor === undefined)
      ask(role === 'line' ? '线载单位请选择 N/mm、N/m 或 kN/m。' : '节点力单位请选择 N 或 kN。');
    const magnitude = mark.value;
    if (magnitude === null || !Number.isFinite(magnitude) || magnitude < 0)
      ask('填写非负载荷大小，正负由模型方向决定。');
    const direction = loadVector(mark.axis, tangent);
    if (!direction) ask('选择平面内的全局方向或杆件左法向。');
    if (
      anchor &&
      direction &&
      factor !== undefined &&
      magnitude !== null &&
      Number.isFinite(magnitude) &&
      magnitude >= 0
    ) {
      loads.push({
        markId: mark.id,
        kind: role,
        t: anchor.t,
        components: [direction[0] * magnitude * factor, direction[1] * magnitude * factor]
      });
    }
  }
  if (supports.length !== 1) issues.push({message: '悬臂梁需要一个固定端（Ux、Uy、Rz）。'});
  if (!loads.length) issues.push({message: '至少添加一条作用于该梁的节点力或全杆均布线载。'});
  const area = (setup.width ?? 0) * (setup.height ?? 0);
  const inertia = ((setup.width ?? 0) * (setup.height ?? 0) ** 3) / 12;
  if (positive(setup.width) && positive(setup.height) && (!positive(area) || !positive(inertia))) {
    issues.push({message: '截面面积或惯性矩超出计算范围。'});
  }
  if (
    positive(setup.elasticModulus) &&
    area &&
    inertia &&
    (!positive(setup.elasticModulus * area) || !positive(setup.elasticModulus * inertia))
  ) {
    issues.push({message: '轴向或抗弯刚度超出计算范围。'});
  }
  if (loads.some(load => !load.components.every(Number.isFinite))) issues.push({message: '载荷超出计算范围。'});
  if (issues.length || !member || !nodes) return {issues, input: null};
  return {
    issues,
    input: {
      memberId: member.id,
      nodesMm: nodes,
      fixedEnd: supports[0].end,
      supportMarkId: supports[0].id,
      elasticModulus: setup.elasticModulus!,
      areaMm2: area,
      inertiaMm4: inertia,
      loads
    }
  };
}

/** Linear Euler–Bernoulli cantilever, rectangular constant section, no self weight.
 * Work in support-to-tip coordinates; report vectors in global XY (+Y up, +Mz counterclockwise).
 */
export function solveCantilever(input: BeamInput) {
  const fixed = input.nodesMm[input.fixedEnd],
    tip = input.nodesMm[1 - input.fixedEnd];
  const dx = tip[0] - fixed[0],
    dy = tip[1] - fixed[1],
    length = Math.hypot(dx, dy);
  const c = dx / length,
    s = dy / length;
  let fx = 0,
    fy = 0,
    moment = 0,
    axial = 0,
    transverse = 0;
  for (const load of input.loads) {
    const [x, y] = load.components;
    const uniform = load.kind === 'line';
    const resultant = uniform ? length : 1;
    fx += x * resultant;
    fy += y * resultant;
    const along = x * c + y * s,
      normal = -x * s + y * c;
    if (uniform) {
      moment += (normal * length ** 2) / 2;
      axial += (along * length ** 2) / 2;
      transverse += (normal * length ** 4) / 8;
    } else if (load.t !== input.fixedEnd) {
      moment += normal * length;
      axial += along * length;
      transverse += (normal * length ** 3) / 3;
    }
  }
  axial /= input.elasticModulus * input.areaMm2;
  transverse /= input.elasticModulus * input.inertiaMm4;
  const result = {
    solver: 'cantilever-eb/1',
    reactionX_N: -fx,
    reactionY_N: -fy,
    momentZ_Nm: -moment / 1000,
    tipUx_mm: axial * c - transverse * s,
    tipUy_mm: axial * s + transverse * c,
    length_mm: length
  };
  if (![fx, fy, moment, axial, transverse, length, result.tipUx_mm, result.tipUy_mm].every(Number.isFinite)) {
    throw new Error('输入的量级超出计算范围，请核对比例和截面。');
  }
  return result;
}

export function cantileverProject(): Project {
  const project = emptyProject();
  const a: Point = [200, 330],
    b: Point = [760, 330];
  const beam = newShape('line', {points: [a, b], layerId: defaultLayerId});
  const anchor = (t: number) => ({shapeId: beam.id, shapeType: 'line' as const, edge: 0, t});
  return {
    ...project,
    shapes: [beam],
    analysis: {memberId: beam.id, mmPerUnit: 1000 / 560, origin: a, elasticModulus: 200000, width: 20, height: 40},
    marks: [
      newMark('region', {
        a: [191, 297],
        b: [209, 363],
        label: 'A · 固定端',
        kind: 'fixed',
        anchor: anchor(0),
        confirmed: true
      }),
      newMark('arrow', {
        a: [760, 205],
        b,
        label: 'B · 端部载荷',
        kind: 'force',
        role: 'point',
        axis: '-Y',
        value: 100,
        unit: 'N',
        anchor: anchor(1),
        confirmed: true
      })
    ]
  };
}
