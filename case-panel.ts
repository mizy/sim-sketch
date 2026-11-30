import {planarLoad} from './planar-load.ts';
import {pickBoardPoints} from './board-pick.ts';
import {drawCaseDiagram} from './case-diagram.ts';
import {bitmap} from './reference.ts';
import {renderSvgDocument} from './svg-document.ts';
import {exportViewBox} from './viewport.ts';
import {applyAdvice, caseDescription, caseHandoff, openSeesScript, readAdvice} from './case-handoff.ts';
import type {Advice} from './case-handoff.ts';
import {element} from './dom.ts';
import {downloadFile} from './export.ts';
import type {Point} from './geometry.ts';
import type {Mark, Project} from './project.ts';
import {axisLabels, positive, reviewCase, roleLabels, solveCantilever} from './structural-case.ts';
import type {BeamSetup, BeamRun} from './structural-case.ts';

interface CaseHost {
  readonly project: Project;
  commit(next: Project): boolean;
  recordRun(run: BeamRun): void;
  locateMark(mark: Mark): void;
  onOpenMark?: (mark: Mark) => void;
}
const display = (x: number) => String(Number(x.toPrecision(7)));

/** @entry Review the current revision; only explicit Save / Accept actions mutate the document. */
export function bindCasePanel(host: CaseHost, board: SVGSVGElement) {
  const dialog = element<HTMLDialogElement>('#case-dialog');
  const form = element<HTMLFormElement>('#case-model');
  const member = element<HTMLSelectElement>('#case-member');
  const inputs = {
    mmPerUnit: element<HTMLInputElement>('#case-scale'),
    elasticModulus: element<HTMLInputElement>('#case-modulus'),
    width: element<HTMLInputElement>('#case-width'),
    height: element<HTMLInputElement>('#case-height')
  };
  const feedback = element<HTMLElement>('#case-feedback');
  const solve = element<HTMLButtonElement>('#solve-case');
  const task = element<HTMLButtonElement>('#export-case');
  const script = element<HTMLButtonElement>('#solver-script');
  const adviceButton = element<HTMLButtonElement>('#import-advice');
  const adviceFile = element<HTMLInputElement>('#advice-file');
  const adviceView = element<HTMLElement>('#case-advice');
  const resultView = element<HTMLElement>('#case-result');
  const askAI = element<HTMLButtonElement>('#ask-ai');
  const apply = element<HTMLButtonElement>('#apply-advice');
  let activeRequest: AbortController | undefined;
  let requestVersion = 0;
  function cancelRequest() {
    requestVersion++;
    activeRequest?.abort();
    activeRequest = undefined;
  }
  dialog.addEventListener('close', cancelRequest);
  let origin: Point | undefined;
  let advice: Advice | undefined;
  let result: ReturnType<typeof solveCantilever> | null = null;
  let editingRevision: string | undefined;

  function open() {
    cancelRequest();
    const project = host.project;
    editingRevision = project.revisionId;
    const setup = project.analysis ?? {};
    origin = setup.origin;
    member.replaceChildren(new Option('待选择', ''));
    for (const [i, shape] of project.shapes.entries()) {
      if (shape.type === 'line' && shape.points.length === 2)
        member.add(new Option(`直杆 ${i + 1} · ${shape.id.slice(0, 8)}`, shape.id));
    }
    if (setup.memberId && !Array.from(member.options).some(o => o.value === setup.memberId)) {
      member.add(new Option('原杆件已失效', setup.memberId));
    }
    member.value = setup.memberId ?? '';
    for (const key of Object.keys(inputs) as (keyof typeof inputs)[]) inputs[key].value = String(setup[key] ?? '');
    const {issues, input} = reviewCase(project);
    drawCaseDiagram(element<SVGSVGElement>('#case-diagram'), input);
    element('#case-status').textContent = input ? 'LC1 · 可计算' : `LC1 · ${issues.length} 项待复核`;
    const planarValues = element<HTMLElement>('#planar-values');
    planarValues.replaceChildren();
    for (const mark of project.marks.filter(m => m.planarFaces)) {
      const out = planarLoad(project, mark),
        p = document.createElement('p');
      p.textContent =
        typeof out === 'string'
          ? out
          : `${mark.label || '面载荷'} · ${out.confirmed ? '已确认' : '待确认'} · ${out.axis} 合计 ${display(out.totalN)} N，` +
            out.faces.map(face => `${display(face.areaMm2)} mm² → ${display(face.forceN)} N`).join(' / ');
      planarValues.append(p);
    }
    element<HTMLElement>('#planar-summary').hidden = !planarValues.childElementCount;
    const evidence = element<HTMLElement>('#evidence-list');
    evidence.replaceChildren();
    for (const mark of project.marks) {
      const link = document.createElement('button');
      link.textContent = mark.label || `${mark.shape} · ${mark.id.slice(0, 8)}`;
      link.onclick = () => {
        dialog.close();
        host.locateMark(mark);
      };
      evidence.append(link);
    }
    element<HTMLDetailsElement>('#case-evidence').hidden = !project.marks.length;
    const list = element<HTMLElement>('#case-issues');
    list.replaceChildren();
    const byId = new Map(project.marks.map(mark => [mark.id, mark]));
    const groups = new Map<string | undefined, string[]>();
    for (const issue of issues) {
      const messages = groups.get(issue.markId) ?? [];
      messages.push(issue.message);
      groups.set(issue.markId, messages);
    }
    for (const [markId, messages] of groups) {
      const mark = markId ? byId.get(markId) : undefined;
      if (mark) {
        const btn = document.createElement('button');
        btn.textContent = `${mark.label || '标注'} · 定位并编辑`;
        btn.onclick = () => {
          dialog.close();
          const editDialog = element<HTMLDialogElement>('#edit-dialog');
          editDialog.addEventListener('close', open, {once: true});
          host.onOpenMark?.(mark);
        };
        list.append(btn);
      }
      const ul = document.createElement('ul');
      for (const message of messages) {
        const li = document.createElement('li');
        li.textContent = message;
        ul.append(li);
      }
      list.append(ul);
    }
    result = null;
    advice = undefined;
    adviceView.hidden = resultView.hidden = true;
    solve.disabled = script.disabled = !input;
    task.disabled = adviceButton.disabled = askAI.disabled = false;
    feedback.textContent = '';
    const run = project.lastRun;
    if (run) {
      showResult(solveCantilever(run.input), run.revisionId);
      if (run.revisionId !== project.revisionId) result = null;
    }
    if (!dialog.open) dialog.showModal();
  }
  element<HTMLButtonElement>('#open-case').onclick = open;

  function markDirty() {
    cancelRequest();
    solve.disabled = script.disabled = task.disabled = adviceButton.disabled = askAI.disabled = true;
    result = null;
    advice = undefined;
    resultView.hidden = adviceView.hidden = true;
    element('#case-status').textContent = '模型参数待保存';
    feedback.textContent = '保存模型参数后可复核或导出。';
  }
  form.oninput = event => {
    if ((event.target as HTMLElement).id !== 'known-distance') markDirty();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (editingRevision !== host.project.revisionId) {
      open();
      return;
    }
    const setup: BeamSetup = {memberId: member.value || undefined, origin};
    for (const key of Object.keys(inputs) as (keyof typeof inputs)[]) {
      if (inputs[key].value === '') continue;
      const value = inputs[key].valueAsNumber;
      if (!positive(value)) {
        feedback.textContent = '模型参数必须大于零。';
        inputs[key].focus();
        return;
      }
      setup[key] = value;
    }
    if (host.commit({...host.project, analysis: setup})) open();
  };

  element<HTMLButtonElement>('#pick-scale').onclick = async () => {
    const distance = element<HTMLInputElement>('#known-distance').valueAsNumber;
    if (!positive(distance)) {
      feedback.textContent = '请输入两点间的实际距离（mm）。';
      return;
    }
    const revision = host.project.revisionId;
    dialog.close();
    const points = await pickBoardPoints(board, ['点取标尺起点', '点取标尺终点']);
    if (host.project.revisionId !== revision) {
      open();
      return;
    }
    dialog.showModal();
    if (!points) return;
    const [a, b] = points,
      length = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (length < 1e-6) {
      feedback.textContent = '两个标定点必须不同。';
      return;
    }
    inputs.mmPerUnit.value = String(distance / length);
    origin = a;
    markDirty();
  };

  function showResult(valuesForRun: ReturnType<typeof solveCantilever>, revisionId: string) {
    result = valuesForRun;
    const values = element<HTMLElement>('#result-values');
    values.replaceChildren();
    for (const [label, value, unit] of [
      ['支座反力 Rx', result.reactionX_N, 'N'],
      ['支座反力 Ry', result.reactionY_N, 'N'],
      ['支反力矩 Mz', result.momentZ_Nm, 'N·m'],
      ['自由端 Ux', result.tipUx_mm, 'mm'],
      ['自由端 Uy', result.tipUy_mm, 'mm']
    ] as const) {
      const dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = `${display(value)} ${unit}`;
      values.append(dt, dd);
    }
    resultView.hidden = false;
    resultView.querySelector('h3')!.textContent =
      revisionId === host.project.revisionId
        ? `计算结果 · ${revisionId.slice(0, 8)}`
        : `历史结果 · ${revisionId.slice(0, 8)}（当前工况已修改）`;
  }

  solve.onclick = () => {
    const {input} = reviewCase(host.project);
    if (!input) {
      open();
      return;
    }
    try {
      result = solveCantilever(input);
      host.recordRun({revisionId: host.project.revisionId!, solver: 'cantilever-eb/1', input});
      showResult(result, host.project.revisionId!);
      resultView.scrollIntoView({block: 'nearest'});
    } catch (e) {
      feedback.textContent = (e as Error).message;
    }
  };
  script.onclick = () => {
    const {input} = reviewCase(host.project);
    if (input)
      downloadFile(openSeesScript(input, host.project.revisionId!), 'sim-sketch-frame.py', 'text/x-python');
  };
  task.onclick = () =>
    downloadFile(JSON.stringify(caseHandoff(host.project, result), null, 2), 'sim-sketch-case.json');
  adviceButton.onclick = () => adviceFile.click();
  function previewAdvice(data: unknown) {
    advice = readAdvice(data, host.project);
    const view = element<HTMLElement>('#advice-diff');
    view.replaceChildren();
    const addText = (text: string) => {
      const p = document.createElement('p');
      p.textContent = text;
      view.append(p);
    };
    for (const question of advice.questions) addText(question);
    if (advice.model) {
      addText(advice.model.reason);
      const labels = {
        memberId: '计算杆件',
        mmPerUnit: '比例',
        width: '截面宽',
        height: '截面高',
        elasticModulus: '弹性模量'
      };
      for (const key of Object.keys(advice.model.set) as (keyof typeof labels)[]) {
        addText(`${labels[key]}：${host.project.analysis?.[key] ?? '待定'} → ${advice.model.set[key]}`);
      }
    }
    apply.hidden = !advice.model && !advice.changes.length;
    if (apply.hidden && !advice.questions.length) addText('模型没有提出修改。');
    for (const c of advice.changes) {
      const mark = host.project.marks.find(m => m.id === c.markId)!;
      const title = document.createElement('strong');
      title.textContent = mark.label || mark.id;
      const reason = document.createElement('p');
      reason.textContent = c.reason;
      view.append(title, reason);
      for (const key of Object.keys(c.set) as (keyof typeof c.set)[]) {
        const p = document.createElement('p');
        const labels = {
          value: '大小',
          unit: '单位',
          axis: '方向',
          role: '用途',
          question: '待确认',
          anchor: '绑定'
        };
        const describe = (v: unknown) =>
          typeof v === 'object' && v
            ? JSON.stringify(v)
            : (roleLabels[v as keyof typeof roleLabels] ??
              axisLabels[v as keyof typeof axisLabels] ??
              String(v ?? '待定'));
        p.textContent = `${labels[key]}：${describe(mark[key])} → ${describe(c.set[key])}`;
        view.append(p);
      }
    }
    adviceView.hidden = false;
  }
  adviceFile.onchange = async () => {
    const file = adviceFile.files?.[0];
    adviceFile.value = '';
    if (!file) return;
    cancelRequest();
    const version = requestVersion;
    askAI.disabled = false;
    advice = undefined;
    adviceView.hidden = true;
    try {
      const data: unknown = JSON.parse(await file.text());
      if (dialog.open && !adviceButton.disabled && requestVersion === version) previewAdvice(data);
    } catch (e) {
      feedback.textContent = (e as Error).message;
    }
  };
  askAI.onclick = async () => {
    cancelRequest();
    const request = new AbortController(),
      project = host.project;
    activeRequest = request;
    askAI.disabled = true;
    advice = undefined;
    adviceView.hidden = true;
    feedback.textContent = '正在读取草图并请求模型建议…';
    try {
      const image = await bitmap(renderSvgDocument(project, exportViewBox(project)));
      const context = caseDescription(project, result);
      const response = await fetch('./api/review', {
        method: 'POST',
        signal: request.signal,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          image,
          context: {...context, evidence: {...project, reference: project.reference ? '见附图' : null}}
        })
      });
      if (!response.headers.get('content-type')?.includes('application/json'))
        throw new Error('当前站点未接入模型，可导出工况包后导入建议。');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '模型请求失败。');
      if (activeRequest !== request || !dialog.open || host.project.revisionId !== project.revisionId) return;
      previewAdvice(data);
      feedback.textContent = '建议已返回，请核对依据与修改。';
    } catch (e) {
      if (!request.signal.aborted) feedback.textContent = (e as Error).message;
    } finally {
      if (activeRequest === request) {
        activeRequest = undefined;
        askAI.disabled = false;
      }
    }
  };
  apply.onclick = () => {
    if (!advice) return;
    try {
      if (host.commit(applyAdvice(host.project, advice))) open();
    } catch (e) {
      feedback.textContent = (e as Error).message;
    }
  };
}
