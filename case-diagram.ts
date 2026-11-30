import type {BeamInput} from './structural-case.ts';
import {svgElement as svg} from './svg-dom.ts';

/** Show model-space directions before solving; magnitudes stay in the labels. */
export function drawCaseDiagram(view: SVGSVGElement, input: BeamInput | null) {
  view.replaceChildren();
  view.style.display = input ? 'block' : 'none';
  if (!input) return;
  const [a, b] = input.nodesMm;
  const dx = b[0] - a[0],
    dy = a[1] - b[1];
  const scale = Math.min(320 / (Math.abs(dx) || 1), 70 / (Math.abs(dy) || 1));
  const pos = (t: number) => [220 + (t - 0.5) * dx * scale, 87 + (t - 0.5) * dy * scale];
  const [x1, y1] = pos(0),
    [x2, y2] = pos(1);
  view.append(svg('line', {x1, y1, x2, y2, stroke: '#506882', 'stroke-width': 6, 'stroke-linecap': 'round'}));
  const [fx, fy] = pos(input.fixedEnd);
  view.append(svg('rect', {x: fx - 5, y: fy - 12, width: 10, height: 24, rx: 2, fill: '#08776d'}));
  for (const load of input.loads) {
    const [x, y] = load.components;
    const norm = Math.hypot(x, y);
    if (!norm) continue;
    const ux = x / norm,
      uy = -y / norm;
    const stations = load.kind === 'point' ? [load.t] : [0.1, 0.3, 0.5, 0.7, 0.9];
    for (const t of stations) {
      const [tx, ty] = pos(t);
      const arrow = svg('g', {
        transform: `translate(${tx} ${ty}) rotate(${(Math.atan2(uy, ux) * 180) / Math.PI})`
      });
      arrow.append(
        svg('path', {d: 'M-30 0H0 M-7 -4L0 0L-7 4', fill: 'none', stroke: '#713ad0', 'stroke-width': 2.5})
      );
      view.append(arrow);
    }
    const [tx, ty] = pos(load.kind === 'line' ? 0.5 : load.t);
    view.append(
      svg(
        'text',
        {x: tx - ux * 34, y: ty - uy * 34 - 3, 'text-anchor': 'middle', fill: '#592da4', 'font-size': 12},
        [`${Number(norm.toPrecision(5))} ${load.kind === 'line' ? 'N/mm' : 'N'}`]
      )
    );
  }
  for (const end of [0, 1]) {
    const [x, y] = pos(end);
    view.append(
      svg('text', {x: x + 9, y: y + 16, 'font-size': 12, fill: '#253752'}, [
        (end ? 'B' : 'A') + (end === input.fixedEnd ? ' · 固定' : '')
      ])
    );
  }
}
