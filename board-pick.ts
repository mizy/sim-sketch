import {element} from './dom.ts';
import type {Point} from './geometry.ts';
import {boardPoint} from './viewport.ts';

/** Collect points in world coordinates without letting the active drawing tool create geometry. */
export function pickBoardPoints(board: SVGSVGElement, prompts: string[]): Promise<Point[] | null> {
  const cancel = element<HTMLButtonElement>('#pick-cancel');
  return new Promise(resolve => {
    const controller = new AbortController(),
      points: Point[] = [];
    const options = {capture: true, signal: controller.signal};
    cancel.hidden = false;
    cancel.textContent = prompts[0] + ' · 取消';
    function finish(result: Point[] | null) {
      controller.abort();
      cancel.hidden = true;
      resolve(result);
    }
    cancel.addEventListener('click', () => finish(null), options);
    window.addEventListener('blur', () => finish(null), {signal: controller.signal});
    document.addEventListener(
      'keydown',
      event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          finish(null);
        }
      },
      options
    );
    document.addEventListener(
      'pointerdown',
      event => {
        if (event.target === cancel) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!board.contains(event.target as Node)) {
          finish(null);
          return;
        }
        if (!event.isPrimary || event.button !== 0) return;
        points.push(boardPoint(board, event));
        if (points.length === prompts.length) finish(points);
        else cancel.textContent = prompts[points.length] + ' · 取消';
      },
      options
    );
  });
}
