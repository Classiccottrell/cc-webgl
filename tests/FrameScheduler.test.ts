import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FrameScheduler } from '../src/core/FrameScheduler.js';
import type { FrameState } from '../src/types.js';

// Fake rAF: manually stepped via `flush()`, no real timers.
function makeFakeRaf() {
  let nextId = 0;
  const queue = new Map<number, FrameRequestCallback>();
  return {
    requestAnimationFrame(cb: FrameRequestCallback) {
      queue.set(++nextId, cb);
      return nextId;
    },
    cancelAnimationFrame(id: number) {
      queue.delete(id);
    },
    get pending() {
      return queue.size;
    },
    flush(now: number) {
      for (const [id, cb] of [...queue]) {
        if (queue.delete(id)) cb(now);
      }
    },
  };
}

describe('FrameScheduler', () => {
  let originalHidden: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  });

  afterEach(() => {
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
    // happy-dom's `hidden` is inherited, so a test's own override must be deleted, not restored.
    else Reflect.deleteProperty(document, 'hidden');
  });

  it('clamps dt to 0.1s max', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    const seen: number[] = [];
    scheduler.addTask((frame) => seen.push(frame.dt));
    scheduler.start();

    now = 5000; // huge jump
    fake.flush(now);

    expect(seen[0]).toBeLessThanOrEqual(0.1);
  });

  it('runs tasks in the order they were added', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    const order: number[] = [];
    scheduler.addTask(() => order.push(1));
    scheduler.addTask(() => order.push(2));
    scheduler.addTask(() => order.push(3));
    scheduler.start();
    now = 16;
    fake.flush(now);
    expect(order).toEqual([1, 2, 3]);
  });

  it('increments frame count monotonically', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    const frames: number[] = [];
    scheduler.addTask((f) => frames.push(f.frame));
    scheduler.start();
    now = 16;
    fake.flush(now);
    now = 32;
    fake.flush(now);
    expect(frames).toEqual([1, 2]);
  });

  it('stops in an after-frame callback and resumes with one draw per browser frame', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({ ...fake, now: () => now });
    const frames: number[] = [];
    scheduler.addTask(({ frame }) => frames.push(frame));
    scheduler.afterNextFrame(() => scheduler.stop());
    scheduler.start();
    fake.flush(now += 16);
    expect(fake.pending).toBe(0);
    scheduler.start();
    fake.flush(now += 16);
    fake.flush(now += 16);
    expect(frames).toEqual([1, 1, 2]); // an explicit restart resets the clock
    expect(fake.pending).toBe(1);
    scheduler.stop();
    expect(fake.pending).toBe(0);
  });

  it('keeps one loop when a task restarts it or finishes a manual capture', () => {
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({ ...fake, now: () => 0 });
    const task = vi.fn();
    scheduler.addTask(task);
    task.mockImplementationOnce(() => {
      scheduler.stop();
      scheduler.start();
    });
    scheduler.start();
    fake.flush(16);
    expect(fake.pending).toBe(1);
    scheduler.afterNextFrame(() => {
      scheduler.setManual(true);
      scheduler.setManual(false);
    });
    fake.flush(32);
    expect(fake.pending).toBe(1);
    fake.flush(48);
    expect(task).toHaveBeenCalledTimes(3);
    scheduler.stop();
    expect(fake.pending).toBe(0);
  });

  it('waits when started hidden and cancels a frame hidden by a task', () => {
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({ ...fake, now: () => 0 });
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    scheduler.start();
    expect(fake.pending).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fake.pending).toBe(1);
    scheduler.afterNextFrame(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    fake.flush(16);
    expect(fake.pending).toBe(0);
    scheduler.stop();
  });

  it('pauses ticking while document.hidden is true', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    let count = 0;
    scheduler.addTask(() => count++);
    scheduler.start();
    now = 16;
    fake.flush(now);
    expect(count).toBe(1);

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));

    // No frame queued while hidden — flushing an empty queue is a no-op.
    fake.flush(now + 100);
    expect(count).toBe(1);

    scheduler.stop();
  });

  it('stop() halts further ticks', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    let count = 0;
    scheduler.addTask(() => count++);
    scheduler.start();
    now = 16;
    fake.flush(now);
    scheduler.stop();
    fake.flush(now + 16);
    expect(count).toBe(1);
    expect(scheduler.isRunning).toBe(false);
  });

  it('manual mode stops the loop and step() runs exact frames', () => {
    let now = 1000;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    const seen: FrameState[] = [];
    scheduler.addTask((frame) => seen.push(frame));
    scheduler.start();
    scheduler.setManual(true);
    expect(scheduler.isManual).toBe(true);

    now = 5000;
    fake.flush(now); // the cancelled frame never runs
    expect(seen).toEqual([]);

    scheduler.setSpeed(2); // speed and the 0.1 s clamp apply to the live loop only
    expect(scheduler.step(0.25)).toEqual({ dt: 0.25, elapsed: 0.25, frame: 1, now: 1250 });
    scheduler.step(0.25);
    expect(seen.map((f) => [f.dt, f.elapsed, f.frame, f.now])).toEqual([
      [0.25, 0.25, 1, 1250],
      [0.25, 0.5, 2, 1500],
    ]);
    scheduler.stop();
  });

  it('redraws edits at the paused time and resumes from that same time', () => {
    let now = 1000;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({ ...fake, now: () => now });
    const seen: FrameState[] = [];
    scheduler.addTask(frame => seen.push(frame));
    scheduler.start();
    now += 32;
    fake.flush(now);
    scheduler.setManual(true);
    expect(scheduler.isRunning).toBe(true);
    expect(scheduler.isManual).toBe(true);

    // An edit and a later texture arrival each need an image at the
    // same instant. The time between them belongs to the viewer.
    scheduler.step(0);
    now += 12_000;
    scheduler.step(0);
    expect(seen.map(f => [f.frame, f.dt, f.elapsed, f.now])).toEqual([
      [1, 0.032, 0.032, 1032],
      [2, 0, 0.032, 1032],
      [3, 0, 0.032, 1032],
    ]);
    expect(fake.pending).toBe(0);

    scheduler.setManual(false);
    now += 16;
    fake.flush(now);
    expect(seen).toHaveLength(4);
    expect(seen[3]!.elapsed).toBeCloseTo(0.048, 6);
    expect(fake.pending).toBe(1);
    scheduler.stop();
  });

  it('step() refuses live mode and a bad dt', () => {
    const scheduler = new FrameScheduler({
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      now: () => 0,
    });
    expect(() => scheduler.step(0.1)).toThrow(/setManual/);
    scheduler.setManual(true);
    expect(() => scheduler.step(-1)).toThrow(RangeError);
    expect(() => scheduler.step(Number.NaN)).toThrow(RangeError);
  });

  it('leaving manual mode resumes the loop without a dt spike', () => {
    let now = 0;
    const fake = makeFakeRaf();
    const scheduler = new FrameScheduler({
      requestAnimationFrame: fake.requestAnimationFrame,
      cancelAnimationFrame: fake.cancelAnimationFrame,
      now: () => now,
    });
    const dts: number[] = [];
    scheduler.addTask((frame) => dts.push(frame.dt));
    scheduler.start();
    scheduler.setManual(true);
    now = 60_000;
    scheduler.setManual(false);
    now = 60_016;
    fake.flush(now);
    expect(dts).toHaveLength(1);
    expect(dts[0]).toBeCloseTo(0.016, 6);
    scheduler.stop();
  });

  it('keeps the first still at zero while the consumer chooses whether to play', () => {
    let now = 100;
    const fake = makeFakeRaf();
    const request = vi.fn(fake.requestAnimationFrame);
    const scheduler = new FrameScheduler({ ...fake, requestAnimationFrame: request, now: () => now });
    const seen: FrameState[] = [];
    scheduler.addTask(frame => seen.push(frame));
    scheduler.setManual(true);
    scheduler.start();
    expect(fake.pending).toBe(0);

    // A visibility change and an animation frame can both land before
    // the UI has read the motion preference and set up the initial pose.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fake.pending).toBe(0);
    expect(request).not.toHaveBeenCalled();
    now += 500;
    fake.flush(now);
    expect(seen).toHaveLength(0);
    scheduler.step(0);
    expect(seen).toMatchObject([{ frame: 1, elapsed: 0, dt: 0, now: 100 }]);

    scheduler.setManual(false);
    now += 16;
    fake.flush(now);
    expect(seen[1]).toMatchObject({ frame: 2, elapsed: 0.016, dt: 0.016 });
    expect(fake.pending).toBe(1);
    scheduler.stop();
  });

  it('afterNextFrame runs once, after every task of the next frame, and can be cancelled', () => {
    const scheduler = new FrameScheduler({
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      now: () => 0,
    });
    scheduler.setManual(true);
    const log: string[] = [];
    scheduler.addTask((frame) => log.push(`task ${frame.frame}`));
    scheduler.afterNextFrame((frame) => log.push(`after ${frame.frame}`));
    const cancel = scheduler.afterNextFrame(() => log.push('cancelled'));
    cancel();
    scheduler.step(0.1);
    scheduler.step(0.1);
    expect(log).toEqual(['task 1', 'after 1', 'task 2']);
  });
});
