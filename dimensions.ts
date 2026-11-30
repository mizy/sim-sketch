import {element} from './dom.ts';
import {isSafePoint, MAX_COORDINATE} from './geometry.ts';
import type {Shape, Point} from './geometry.ts';
import type {Editor} from './editor.ts';

type DimensionShape = Extract<Shape, {type: 'line' | 'rect' | 'circle'}>;
interface Size {
  x: number;
  y: number;
  first: number;
  second: number;
}

/** Physical coordinates use the same calibrated origin and XY axes as the solver. */
function dimensions(shape: DimensionShape, scale: number, origin: Point): Size {
  let at: Point, first: number, second: number;
  if (shape.type === 'line') {
    const [a, b] = shape.points;
    at = a;
    first = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
    second = (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI;
  } else if (shape.type === 'rect') {
    at = [(shape.a[0] + shape.b[0]) / 2, (shape.a[1] + shape.b[1]) / 2];
    first = Math.abs(shape.b[0] - shape.a[0]) * scale;
    second = Math.abs(shape.b[1] - shape.a[1]) * scale;
  } else {
    at = shape.center;
    first = 2 * shape.radius * scale;
    second = 0;
  }
  return {x: (at[0] - origin[0]) * scale, y: (origin[1] - at[1]) * scale, first, second};
}

export function bindDimensions(editor: Editor) {
  const dialog = element<HTMLDialogElement>('#size-dialog'),
    form = element<HTMLFormElement>('#size-form');
  const fields = ['x', 'y', 'first', 'second'].map(name => element<HTMLInputElement>('#size-' + name));
  let shape: DimensionShape;
  let scale: number, origin: Point;
  element<HTMLButtonElement>('#edit-dimensions').onclick = () => {
    const selected = editor.project.shapes.find(s => s.id === editor.selectedShapes[0]);
    if (!selected || (selected.type !== 'circle' && selected.type !== 'rect' && selected.type !== 'line')) return;
    if (!editor.project.analysis?.mmPerUnit) {
      element<HTMLButtonElement>('#open-case').click();
      element<HTMLDetailsElement>('#case-settings').open = true;
      element('#case-feedback').textContent = '先设置比例或进行两点标定，再编辑实际尺寸。';
      return;
    }
    shape = selected;
    scale = editor.project.analysis.mmPerUnit;
    origin = editor.project.analysis.origin ?? [0, 0];
    const size = dimensions(shape, scale, origin);
    const label = shape.type === 'line' ? '起点' : '中心';
    const labels = [
      label + ' X（mm）',
      label + ' Y（mm）',
      shape.type === 'rect' ? '宽（mm）' : shape.type === 'circle' ? '直径（mm）' : '长（mm）',
      shape.type === 'rect' ? '高（mm）' : '方向角（°）'
    ];
    fields.forEach((field, i) => {
      field.previousElementSibling!.textContent = labels[i];
      field.value = String([size.x, size.y, size.first, size.second][i]);
      field.disabled = i === 3 && shape.type === 'circle';
      field.parentElement!.hidden = field.disabled;
    });
    element('#size-feedback').textContent = '';
    dialog.showModal();
  };
  form.onsubmit = event => {
    event.preventDefault();
    const [x, y, first, second] = fields.map(field => field.valueAsNumber);
    const at: Point = [origin[0] + x / scale, origin[1] - y / scale];
    if (first <= 0 || (shape.type === 'rect' && second <= 0) || !isSafePoint(at)) {
      element('#size-feedback').textContent = '尺寸必须为正数，坐标须在画布范围内。';
      return;
    }
    let next: DimensionShape;
    if (shape.type === 'circle') {
      if (first / (2 * scale) > MAX_COORDINATE) {
        element('#size-feedback').textContent = '直径超过画布范围。';
        return;
      }
      next = {...shape, center: at, radius: first / (2 * scale)};
    } else if (shape.type === 'line') {
      const angle = (second * Math.PI) / 180;
      next = {
        ...shape,
        points: [at, [at[0] + (first / scale) * Math.cos(angle), at[1] - (first / scale) * Math.sin(angle)]]
      };
      if (!next.points.every(isSafePoint)) {
        element('#size-feedback').textContent = '端点超过画布范围。';
        return;
      }
    } else {
      const hw = (first / (2 * scale)) * (Math.sign(shape.b[0] - shape.a[0]) || 1);
      const hh = (second / (2 * scale)) * (Math.sign(shape.b[1] - shape.a[1]) || 1);
      next = {...shape, a: [at[0] - hw, at[1] - hh], b: [at[0] + hw, at[1] + hh]};
      if (!isSafePoint(next.a) || !isSafePoint(next.b)) {
        element('#size-feedback').textContent = '边界超过画布范围。';
        return;
      }
    }
    editor.commit({...editor.project, shapes: editor.project.shapes.map(s => (s.id === shape.id ? next : s))});
    dialog.close();
  };
}
