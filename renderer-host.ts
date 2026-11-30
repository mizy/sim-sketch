import type {RendererBackend, RendererOptions, RenderScene, SketchRenderer} from './renderer.ts';
import {createCanvas2dRenderer} from './canvas2d-renderer.ts';
import {createWebGpuRenderer} from './webgpu-renderer.ts';

export interface RendererHostOptions {
  board: SVGSVGElement;
  /** 由编辑器重建场景与交互覆盖层。 */
  paint: () => void;
}

interface Surface {
  canvas: HTMLCanvasElement;
  renderer: SketchRenderer;
}

/** @entry Canvas2D 先显示首帧，WebGPU 就绪后接管，失效时恢复 Canvas2D。 */
export class RendererHost {
  private surface: Surface | null = null;
  private disposed = false;
  private rebuilding = false;

  constructor(private readonly options: RendererHostOptions) {}

  async start(): Promise<void> {
    this.mountCanvas2d();
    const forceCanvas2d = new URLSearchParams(location.search).get('renderer') === 'canvas2d';
    if (!forceCanvas2d && navigator.gpu) {
      const canvas = this.newCanvas();
      let failed = false;
      const callbacks = this.callbacks(canvas);
      try {
        const renderer = await createWebGpuRenderer(canvas, {...callbacks, onError: error => {
          failed = true;
          callbacks.onError?.(error);
        }});
        if (this.disposed || failed) renderer.destroy();
        else this.mount({canvas, renderer});
      } catch (error) {
        console.warn('WebGPU 渲染器初始化失败。', error);
      }
    }
    if (!this.disposed && !this.surface) this.show('unavailable');
  }

  resize(width: number, height: number, dpr: number): void {
    this.surface?.renderer.resize(width, height, dpr);
  }

  draw(scene: RenderScene): void {
    this.surface?.renderer.draw(scene);
  }

  destroy(): void {
    this.disposed = true;
    this.releaseSurface();
  }

  private mountCanvas2d(): void {
    const canvas = this.newCanvas();
    try {
      const renderer = createCanvas2dRenderer(canvas, this.callbacks(canvas));
      this.mount({canvas, renderer});
    } catch (error) {
      console.warn('Canvas2D 渲染器初始化失败。', error);
    }
  }

  private callbacks(canvas: HTMLCanvasElement): RendererOptions {
    return {
      onInvalidate: () => {
        if (this.surface?.canvas === canvas) this.options.paint();
      },
      onError: error => {
        if (this.surface?.canvas !== canvas) return;
        console.warn(`${this.surface.renderer.backend} 渲染器失效，尝试恢复 Canvas2D。`, error);
        this.releaseSurface();
        if (!this.rebuilding) {
          this.rebuilding = true;
          this.mountCanvas2d();
          this.rebuilding = false;
        }
        if (!this.surface) this.show('unavailable');
      }
    };
  }

  private mount(surface: Surface): void {
    const {board} = this.options;
    const rect = board.getBoundingClientRect();
    surface.renderer.resize(rect.width || board.clientWidth, rect.height || board.clientHeight,
      Math.min(devicePixelRatio || 1, 2));
    this.releaseSurface();
    this.surface = surface;
    board.before(surface.canvas);
    this.show(surface.renderer.backend);
    this.options.paint();
  }

  private show(backend: RendererBackend | 'unavailable'): void {
    const {board} = this.options;
    board.dataset.renderer = backend;
    if (board.parentElement) board.parentElement.dataset.renderer = backend;
  }

  private newCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.id = 'gpu-board';
    canvas.setAttribute('aria-hidden', 'true');
    return canvas;
  }

  private releaseSurface(): void {
    const previous = this.surface;
    this.surface = null;
    previous?.canvas.remove();
    previous?.renderer.destroy();
  }
}
