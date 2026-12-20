import type { FrameScheduler } from './FrameScheduler.js';

/** Resolves with a 2D-canvas copy of `canvas` as the scheduler's next frame leaves it. The copy is made
 * after every task of that frame and in the same task as its draws, before the browser presents and
 * clears the WebGL drawing buffer, so `preserveDrawingBuffer` is not needed. In manual mode the next
 * frame is the next step():
 *
 *   const shot = captureFrame(scheduler, renderer.domElement);
 *   scheduler.step(1 / 30);
 *   const image = await shot;
 *
 * Never settles if no frame runs: stopped, hidden, or manual without a step. */
export function captureFrame(scheduler: FrameScheduler, canvas: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    scheduler.afterNextFrame(() => {
      try {
        resolve(copyCanvas(canvas));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function copyCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = source.ownerDocument.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  const context = copy.getContext('2d');
  if (!context) throw new Error('captureFrame: no 2D canvas context to copy into');
  context.drawImage(source, 0, 0);
  return copy;
}
