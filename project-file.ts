import {isPenType, validInk} from './ink.ts';
import type {BeamInput} from './structural-case.ts';
import {isAnchor} from './anchors.ts';
import {isSafePoint, MAX_PROJECT_OBJECTS, shapeKinds} from './geometry.ts';
import {markKinds, normalizeProjectWithRepair, projectWithinLimits} from './project.ts';
import type {Project, StoredProject} from './project.ts';
import {axisLabels, positive, roleLabels, solveCantilever, reviewCase} from './structural-case.ts';

export const PROJECT_FORMAT = 'sim-sketch/project';
export const PROJECT_VERSION = 2;
export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const color = (value: unknown) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);

export function projectDocument(project: Project) {
  return {...project, format: PROJECT_FORMAT, version: PROJECT_VERSION};
}

/** @entry Accept only complete version-2 project files. Invalid imports leave the active draft untouched. */
export function readProjectFile(data: unknown): Project {
  check(
    record(data) && data.format === PROJECT_FORMAT && data.version === PROJECT_VERSION,
    '请选择 SimSketch v2 项目文件。'
  );
  const {marks, shapes, layers, reference, analysis, revisionId, referenceLayerId} = data;
  check(id(revisionId), '缺少有效的项目修订号。');
  check(
    reference === null ||
      reference === 'demo' ||
      (typeof reference === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(reference)),
    '参考图必须嵌入项目。'
  );
  check(
    Array.isArray(layers) &&
      layers.length > 0 &&
      Array.isArray(shapes) &&
      Array.isArray(marks) &&
      shapes.length + marks.length <= MAX_PROJECT_OBJECTS,
    '项目对象列表无效或超过容量。'
  );
  const layerIds = new Set<string>(),
    objectIds = new Set<string>();
  for (const layer of layers) {
    check(
      record(layer) &&
        id(layer.id) &&
        !layerIds.has(layer.id) &&
        typeof layer.name === 'string' &&
        typeof layer.opacity === 'number' &&
        layer.opacity >= 0 &&
        layer.opacity <= 1,
      '图层数据无效。'
    );
    layerIds.add(layer.id);
  }
  check(reference === null || (id(referenceLayerId) && layerIds.has(referenceLayerId)), '参考图层无效。');
  for (const obj of [...shapes, ...marks]) {
    check(
      record(obj) && id(obj.id) && !objectIds.has(obj.id) && id(obj.layerId) && layerIds.has(obj.layerId),
      '对象 ID 重复或图层不存在。'
    );
    objectIds.add(obj.id);
  }
  for (const shape of shapes) {
    check(
      typeof shape.type === 'string' &&
        Object.hasOwn(shapeKinds, shape.type) &&
        color(shape.color) &&
        positive(shape.strokeWidth),
      '图形或画笔样式无效。'
    );
  }
  for (const mark of marks) {
    check(
      ['pen', 'region', 'arrow', 'text'].includes(mark.shape) &&
        typeof mark.kind === 'string' &&
        Object.hasOwn(markKinds, mark.kind) &&
        ['label', 'direction', 'unit', 'question'].every(k => typeof mark[k] === 'string') &&
        (mark.value === null || Number.isFinite(mark.value)) &&
        typeof mark.confirmed === 'boolean' &&
        ['manual', 'ai'].includes(mark.source) &&
        (mark.color === undefined || color(mark.color)),
      '标注数据无效。'
    );
    check(mark.ink === undefined || (mark.shape === 'pen' && validInk(mark.ink)), '笔迹原始采样无效。');
    check(mark.penType === undefined || (mark.shape === 'pen' && isPenType(mark.penType)), '画笔类型无效。');
    check(
      mark.planarFaces === undefined ||
        (Array.isArray(mark.planarFaces) &&
          mark.planarFaces.length <= MAX_PROJECT_OBJECTS &&
          mark.planarFaces.every(id)),
      '平面载荷引用无效。'
    );
    if (mark.review !== undefined)
      check(
        record(mark.review) &&
          id(mark.review.revisionId) &&
          typeof mark.review.reason === 'string' &&
          typeof mark.review.before === 'string',
        '建议来源无效。'
      );
    check(
      (mark.role === undefined || (typeof mark.role === 'string' && Object.hasOwn(roleLabels, mark.role))) &&
        (mark.axis === undefined || (typeof mark.axis === 'string' && Object.hasOwn(axisLabels, mark.axis))) &&
        (mark.anchor === undefined || (isAnchor(mark.anchor) && id(mark.anchor.shapeId))),
      '标注绑定或物理条件无效。'
    );
  }
  if (analysis !== undefined) {
    check(
      record(analysis) &&
        ['width', 'height', 'elasticModulus', 'mmPerUnit'].every(
          key => analysis[key] === undefined || positive(analysis[key])
        ) &&
        (analysis.origin === undefined || isSafePoint(analysis.origin)) &&
        (analysis.memberId === undefined || id(analysis.memberId)),
      '模型参数无效。'
    );
  }
  if (record(analysis) && analysis.review !== undefined)
    check(
      record(analysis.review) &&
        id(analysis.review.revisionId) &&
        typeof analysis.review.before === 'string' &&
        typeof analysis.review.reason === 'string',
      '模型建议来源无效。'
    );
  const lastRun = data.lastRun;
  if (lastRun !== undefined) {
    check(
      record(lastRun) && lastRun.solver === 'cantilever-eb/1' && id(lastRun.revisionId) && record(lastRun.input),
      '历史求解输入无效。'
    );
    const m = lastRun.input;
    const vector = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
    check(
      id(m.memberId) &&
        id(m.supportMarkId) &&
        (m.fixedEnd === 0 || m.fixedEnd === 1) &&
        Array.isArray(m.nodesMm) &&
        m.nodesMm.length === 2 &&
        m.nodesMm.every(vector) &&
        positive(m.elasticModulus) &&
        positive(m.areaMm2) &&
        positive(m.inertiaMm4) &&
        Array.isArray(m.loads) &&
        m.loads.length > 0 &&
        m.loads.every(
          l =>
            record(l) &&
            id(l.markId) &&
            vector(l.components) &&
            typeof l.t === 'number' &&
            l.t >= 0 &&
            l.t <= 1 &&
            (l.kind === 'line' || (l.kind === 'point' && (l.t === 0 || l.t === 1)))
        ),
      '历史梁模型无效。'
    );
    solveCantilever(m as unknown as BeamInput);
  }
  const {project, repair} = normalizeProjectWithRepair({
    revisionId,
    reference,
    referenceLayerId,
    marks,
    shapes,
    layers,
    analysis,
    lastRun
  } as StoredProject);
  check(
    !repair.dropped && !repair.droppedObjects && !repair.clamped && projectWithinLimits(project),
    '文件含无效或超出范围的几何。'
  );
  if (project.lastRun?.revisionId === revisionId) {
    const reviewed = reviewCase(project).input;
    if (!reviewed) throw new Error('保存的结果与当前工况不一致。');
    // Regenerate derived input for the current revision from the validated geometry and evidence.
    project.lastRun = {...project.lastRun, input: reviewed};
  }
  return project;
}
