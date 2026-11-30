import type {Page} from '@playwright/test';

export function canvasPixels(page: Page, point: {x: number; y: number}, radius = 0): Promise<number[]> {
  return page.locator('#gpu-board').evaluate((canvas: HTMLCanvasElement, {point, radius}) => {
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const x = Math.floor((point.x - rect.left) * scale);
    const y = Math.floor((point.y - rect.top) * scale);
    const pad = Math.ceil(radius * scale);
    return [...canvas.getContext('2d')!.getImageData(x - pad, y - pad, pad * 2 + 1, pad * 2 + 1).data];
  }, {point, radius});
}
