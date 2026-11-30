import {anchorEdgeCount} from './anchors.ts';
import type {Anchor} from './anchors.ts';
import {element} from './dom.ts';
import {shapeKinds} from './geometry.ts';
import type {Mark, Project} from './project.ts';
import {axisLabels, roleLabels} from './structural-case.ts';
import type {LoadAxis, LoadRole} from './structural-case.ts';

/** The dialog edits a candidate. The enclosing mark form submits everything in one undo step. */
export function conditionForm() {
  const role = element<HTMLSelectElement>('#condition-role');
  const axis = element<HTMLSelectElement>('#condition-axis');
  const target = element<HTMLSelectElement>('#anchor-shape');
  const edge = element<HTMLInputElement>('#anchor-edge');
  const t = element<HTMLInputElement>('#anchor-t');
  role.add(new Option('跟随标注类别', ''));
  axis.add(new Option('待确认', ''));
  for (const [key, label] of Object.entries(roleLabels)) role.add(new Option(label, key));
  for (const [key, label] of Object.entries(axisLabels)) axis.add(new Option(label, key));
  const planar = element<HTMLInputElement>('#planar-check');
  const otherFaces = element<HTMLSelectElement>('#extra-faces');
  function showPlanar() {
    const enabled =
      ['surfaceTotal', 'surfaceEach', 'pressure'].includes(role.value) ||
      (!role.value && element<HTMLSelectElement>('#edit-form [name=kind]').value === 'pressure');
    const pressure = role.value === 'pressure' || (!role.value && element<HTMLSelectElement>('#edit-form [name=kind]').value === 'pressure');
    axis.disabled = planar.checked && pressure;
    if (axis.disabled) axis.value = '-Z';
    element<HTMLElement>('#planar-options').hidden = !enabled;
    element<HTMLElement>('#extra-faces-row').hidden = !enabled || !planar.checked;
  }
  planar.onchange = role.onchange = showPlanar;
  element('#edit-form [name=kind]').addEventListener('change', showPlanar);
  let project: Project;
  let original: Anchor | undefined;
  function features(index = 0, fraction = 0.5) {
    const shape = project.shapes.find(s => s.id === target.value);
    const count = shape ? anchorEdgeCount(shape) : 0;
    element<HTMLElement>('#anchor-feature').hidden = !count;
    edge.disabled = t.disabled = !count;
    edge.max = String(count);
    edge.value = String(index + 1);
    t.value = String(fraction * 100);
  }
  function fillFaces(ids: string[]) {
    otherFaces.replaceChildren();
    for (const [i, s] of project.shapes.entries()) {
      if ((s.type === 'rect' || s.type === 'circle') && s.id !== target.value) {
        otherFaces.add(
          new Option(
            `${i + 1} · ${shapeKinds[s.type].label} · ${s.id.slice(0, 8)}`,
            s.id,
            false,
            ids.includes(s.id)
          )
        );
      }
    }
    for (const id of ids)
      if (id !== target.value && !project.shapes.some(s => s.id === id)) {
        otherFaces.add(new Option('已失效 · ' + id.slice(0, 8), id, false, true));
      }
  }
  target.onchange = () => {
    features();
    fillFaces(Array.from(otherFaces.selectedOptions, o => o.value));
  };
  return {
    open(next: Project, mark: Mark) {
      project = next;
      original = mark.anchor;
      role.value = mark.role ?? '';
      axis.value = mark.axis ?? '';
      target.replaceChildren(new Option('未绑定', ''));
      for (const [i, s] of project.shapes.entries()) {
        if (s.type === 'rect' || s.type === 'line' || s.type === 'circle' || s.type === 'path')
          target.add(new Option(`${i + 1} · ${shapeKinds[s.type].label} · ${s.id.slice(0, 8)}`, s.id));
      }
      if (original && !Array.from(target.options).some(o => o.value === original!.shapeId))
        target.add(new Option('原目标已失效', original.shapeId));
      target.value = original?.shapeId ?? '';
      planar.checked = mark.planarFaces !== undefined;
      fillFaces(mark.planarFaces ?? []);
      showPlanar();
      features(original?.edge, original?.t);
    },
    read(): Pick<Mark, 'anchor' | 'role' | 'axis' | 'planarFaces'> {
      const shape = project.shapes.find(s => s.id === target.value);
      let anchor: Anchor | undefined;
      if (shape?.type === 'rect' || shape?.type === 'line' || shape?.type === 'circle' || shape?.type === 'path') {
        anchor = {
          shapeId: shape.id,
          shapeType: shape.type,
          edge: Number(edge.value) - 1,
          t: Number(t.value) / 100
        };
      } else if (target.value) anchor = original;
      return {
        anchor,
        planarFaces:
          planar.checked && !element<HTMLElement>('#planar-options').hidden
            ? Array.from(otherFaces.selectedOptions, o => o.value)
            : undefined,
        role: (role.value as LoadRole) || undefined,
        axis: (axis.value as LoadAxis) || undefined
      };
    }
  };
}
