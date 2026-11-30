import {planarLoad} from './planar-load.ts';
import {isAnchor, resolveAnchor} from './anchors.ts';
import {record} from './project-file.ts';
import type {Mark, Project} from './project.ts';
import {axisLabels, positive, reviewCase, roleLabels} from './structural-case.ts';
import type {BeamInput, BeamSetup} from './structural-case.ts';
import {renderSvgDocument} from './svg-document.ts';
import {exportViewBox} from './viewport.ts';

type ProposalFields = Pick<Partial<Mark>, 'role' | 'axis' | 'anchor' | 'value' | 'unit' | 'question'>;
export interface Advice {
  revisionId: string;
  questions: string[];
  model?: {reason: string; set: Pick<BeamSetup, 'memberId' | 'mmPerUnit' | 'elasticModulus' | 'width' | 'height'>};
  changes: {markId: string; reason: string; set: ProposalFields}[];
}

export function caseDescription(project: Project, result: unknown) {
  const review = reviewCase(project);
  return {
    format: 'sim-sketch/case',
    version: 1,
    caseId: 'LC1',
    revisionId: project.revisionId,
    model: '单根等截面 XY 线弹性 Euler–Bernoulli 悬臂梁，小位移，无自重',
    axes: 'X 向右，Y 向上，正弯矩逆时针',
    state: review.input ? 'ready' : 'draft',
    questions: review.issues,
    solverInput: review.input,
    result,
    units: {coordinates: 'mm', modulus: 'N/mm2', pointForce: 'N', uniformLineLoad: 'N/mm'},
    planarLoads: project.marks
      .filter(m => m.planarFaces)
      .map(m => ({markId: m.id, check: planarLoad(project, m)})),
    evidence: project,
    instruction:
      '根据原图及 markId 核对条件。需要澄清时使用 question。不可自行确认条件或捏造目标 ID。返回下面格式的 JSON；每条 set 仅包含建议修改的字段。',
    responseFormat: {
      format: 'sim-sketch/advice',
      version: 1,
      revisionId: project.revisionId,
      questions: [],
      changes: [{markId: '<已有标注 ID>', reason: '<来自哪一笔或哪个说明>', set: {question: '<一个具体问题>'}}]
    },
    modelSuggestions:
      '可选 model: {reason, set}，只填写有依据的 memberId、mmPerUnit、elasticModulus、width、height。未知项放入 questions 数组，无修改时 changes 为空数组。',
    allowedFields: {
      role: roleLabels,
      axis: axisLabels,
      anchor: '{shapeId, shapeType, edge, t}',
      value: '非负数',
      unit: '单位',
      question: '疑问'
    }
  };
}

export function caseHandoff(project: Project, result: unknown) {
  return {
    ...caseDescription(project, result),
    drawingSvg: new XMLSerializer().serializeToString(renderSvgDocument(project, exportViewBox(project)))
  };
}

export function readAdvice(data: unknown, project: Project): Advice {
  if (
    !record(data) ||
    data.format !== 'sim-sketch/advice' ||
    data.version !== 1 ||
    data.revisionId !== project.revisionId
  )
    throw new Error('建议格式或修订号不匹配，请重新导出当前工况。');
  if (!Array.isArray(data.changes) || data.changes.length > project.marks.length)
    throw new Error('建议中缺少有效的修改。');
  const questions = data.questions ?? [];
  if (!Array.isArray(questions) || !questions.every(q => typeof q === 'string'))
    throw new Error('建议的问题列表无效。');
  let model: Advice['model'];
  if (data.model !== undefined) {
    const m = data.model;
    if (
      !record(m) ||
      typeof m.reason !== 'string' ||
      !m.reason.trim() ||
      !record(m.set) ||
      !Object.keys(m.set).length
    )
      throw new Error('缺少模型参数或建议依据。');
    model = {reason: m.reason, set: {}};
    for (const [key, value] of Object.entries(m.set)) {
      if (
        key === 'memberId' &&
        typeof value === 'string' &&
        project.shapes.some(s => s.id === value && s.type === 'line' && s.points.length === 2)
      )
        model.set.memberId = value;
      else if (
        (key === 'mmPerUnit' || key === 'elasticModulus' || key === 'width' || key === 'height') &&
        positive(value)
      )
        model.set[key] = value;
      else throw new Error('模型建议引用了无效参数或杆件。');
    }
  }
  const ids = new Set<string>();
  const changes = data.changes.map(change => {
    if (
      !record(change) ||
      typeof change.markId !== 'string' ||
      ids.has(change.markId) ||
      !project.marks.some(m => m.id === change.markId) ||
      typeof change.reason !== 'string' ||
      !change.reason.trim() ||
      !record(change.set) ||
      !Object.keys(change.set).length
    )
      throw new Error('建议引用了无效标注或缺少依据。');
    const set: ProposalFields = {};
    for (const [key, val] of Object.entries(change.set)) {
      if (key === 'role' && typeof val === 'string' && Object.hasOwn(roleLabels, val))
        set.role = val as Mark['role'];
      else if (key === 'axis' && typeof val === 'string' && Object.hasOwn(axisLabels, val))
        set.axis = val as Mark['axis'];
      else if (key === 'value' && typeof val === 'number' && Number.isFinite(val) && val >= 0) set.value = val;
      else if ((key === 'unit' || key === 'question') && typeof val === 'string') set[key] = val;
      else if (
        key === 'anchor' &&
        isAnchor(val) &&
        resolveAnchor(
          val,
          project.shapes.find(s => s.id === val.shapeId)
        )
      )
        set.anchor = val;
      else throw new Error('建议含未知字段、无效值或失效的绑定对象。');
    }
    ids.add(change.markId);
    return {markId: change.markId, reason: change.reason, set};
  });
  return {revisionId: project.revisionId!, changes, model, questions};
}

export function applyAdvice(project: Project, advice: Advice): Project {
  if (project.revisionId !== advice.revisionId) throw new Error('该建议所属工况已更改。');
  const changes = new Map(advice.changes.map(change => [change.markId, change]));
  const analysis = advice.model
    ? {
        ...project.analysis,
        ...advice.model.set,
        review: {
          revisionId: advice.revisionId,
          reason: advice.model.reason,
          before: JSON.stringify(
            Object.fromEntries(
              Object.keys(advice.model.set).map(key => [key, project.analysis?.[key as keyof BeamSetup] ?? null])
            )
          )
        }
      }
    : project.analysis;
  return {
    ...project,
    analysis,
    marks: project.marks.map(mark => {
      const change = changes.get(mark.id);
      if (!change) return advice.model && mark.confirmed ? {...mark, confirmed: false} : mark;
      const before = Object.fromEntries(
        Object.keys(change.set).map(key => [key, mark[key as keyof ProposalFields] ?? null])
      );
      return {
        ...mark,
        ...change.set,
        source: 'ai',
        confirmed: false,
        review: {revisionId: advice.revisionId, reason: change.reason, before: JSON.stringify(before)}
      };
    })
  };
}

/** A runnable independent frame-element model. No user-provided Python is executed by the app. */
export function openSeesScript(input: BeamInput, revisionId: string): string {
  const model = JSON.stringify(JSON.stringify({input, revisionId}));
  return `# SimSketch · OpenSeesPy · N, mm
import json, math
import openseespy.opensees as ops

case = json.loads(${model})
m = case["input"]
ops.wipe()
ops.model("basic", "-ndm", 2, "-ndf", 3)
a, b = m["nodesMm"]
ops.node(1, *a)
ops.node(2, *b)
fixed = m["fixedEnd"] + 1
tip = 3 - fixed
ops.fix(fixed, 1, 1, 1)
ops.geomTransf("Linear", 1)
ops.element("elasticBeamColumn", 1, 1, 2, m["areaMm2"], m["elasticModulus"], m["inertiaMm4"], 1)
ops.timeSeries("Linear", 1)
ops.pattern("Plain", 1, 1)
length = math.dist(a, b)
c, s = (b[0]-a[0])/length, (b[1]-a[1])/length
for load in m["loads"]:
    x, y = load["components"]
    if load["kind"] == "point":
        ops.load(int(load["t"])+1, x, y, 0.0)
    else:
        ops.eleLoad("-ele", 1, "-type", "-beamUniform", -s*x+c*y, c*x+s*y)
ops.constraints("Plain")
ops.numberer("Plain")
ops.system("BandGeneral")
ops.algorithm("Linear")
ops.integrator("LoadControl", 1.0)
ops.analysis("Static")
if ops.analyze(1) != 0:
    raise RuntimeError("Static analysis failed")
ops.reactions()
rx, ry, mz = ops.nodeReaction(fixed)
ux, uy, rz = ops.nodeDisp(tip)
print(json.dumps(dict(revisionId=case["revisionId"], reactionX_N=rx, reactionY_N=ry,
                      momentZ_Nm=mz/1000, tipUx_mm=ux, tipUy_mm=uy)))
`;
}
