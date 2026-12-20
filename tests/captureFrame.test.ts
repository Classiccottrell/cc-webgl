import { describe, it, expect, vi, afterEach } from 'vitest';
import { FrameScheduler } from '../src/core/FrameScheduler.js';
import { captureFrame } from '../src/core/captureFrame.js';

// happy-dom has no canvas drawing, so the 2D context is a stand-in that logs when the copy is made.
function setup(opts: { context?: boolean } = {}) {
  const log: string[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
    opts.context === false ? null : ({ drawImage: () => log.push('copy') } as unknown as CanvasRenderingContext2D)
  );
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 32;
  const scheduler = new FrameScheduler({
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    now: () => 0,
  });
  scheduler.setManual(true);
  return { log, canvas, scheduler };
}

describe('captureFrame', () => {
  afterEach(() => vi.restoreAllMocks());

  it('copies after every task of the next frame, including tasks added after the call', async () => {
    const { log, canvas, scheduler } = setup();
    scheduler.addTask((frame) => log.push(`draw ${frame.frame}`));
    const shot = captureFrame(scheduler, canvas);
    scheduler.addTask((frame) => log.push(`overlay ${frame.frame}`));
    scheduler.step(1 / 30);
    const copy = await shot;
    expect(log).toEqual(['draw 1', 'overlay 1', 'copy']);
    expect([copy.width, copy.height]).toEqual([64, 32]);
  });

  it('copies only the first frame after the call, however many follow before await', async () => {
    const { log, canvas, scheduler } = setup();
    scheduler.addTask((frame) => log.push(`draw ${frame.frame}`));
    const shot = captureFrame(scheduler, canvas);
    scheduler.step(1 / 30);
    scheduler.step(1 / 30);
    await shot;
    expect(log).toEqual(['draw 1', 'copy', 'draw 2']);
  });

  it('copies a frame of the live loop', async () => {
    const { log, canvas } = setup();
    let frame: FrameRequestCallback | null = null;
    const live = new FrameScheduler({
      requestAnimationFrame: (cb) => ((frame = cb), 1),
      cancelAnimationFrame: () => {},
      now: () => 16,
    });
    live.addTask(() => log.push('draw'));
    live.start();
    const shot = captureFrame(live, canvas);
    frame!(16);
    await shot;
    expect(log).toEqual(['draw', 'copy']);
    live.stop();
  });

  it('rejects when there is no 2D context to copy into', async () => {
    const { canvas, scheduler } = setup({ context: false });
    const shot = captureFrame(scheduler, canvas);
    scheduler.step(0);
    await expect(shot).rejects.toThrow(/no 2D canvas context/);
  });
});
