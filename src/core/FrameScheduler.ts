import type { FrameState } from '../types.js';

const DT_CLAMP_SECONDS = 0.1; // Mascot3D L131

export type FrameTask = (frame: FrameState) => void;

/** THE single rAF loop for the whole package. Clamped dt; visibility pause; ordered
 * phase execution (input -> scroll -> animation -> scene.update -> render, per
 * blueprint §5). Public shape mirrors linefield/shared/anim.js's createLoop
 * (start/stop/setSpeed/isRunning) but adds dt clamp + visibilitychange pause, neither
 * present in that source. setManual/step stop the loop and run exact frames, and afterNextFrame
 * runs a callback once at the end of the next frame, before the browser clears the drawing buffer. */
export class FrameScheduler {
  private tasks: FrameTask[] = [];
  private afterFrame: FrameTask[] = [];
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private frame = 0;
  private speed = 1;
  private _isRunning = false;
  private manual = false;
  private visibilityHandler = () => this.handleVisibilityChange();
  private raf: (cb: FrameRequestCallback) => number;
  private caf: (id: number) => void;
  private now: () => number;

  constructor(opts?: {
    requestAnimationFrame?: (cb: FrameRequestCallback) => number;
    cancelAnimationFrame?: (id: number) => void;
    now?: () => number;
  }) {
    this.raf = opts?.requestAnimationFrame ?? globalThis.requestAnimationFrame?.bind(globalThis);
    this.caf = opts?.cancelAnimationFrame ?? globalThis.cancelAnimationFrame?.bind(globalThis);
    this.now = opts?.now ?? (() => performance.now());
  }

  get isRunning(): boolean {
    return this._isRunning;
  }

  addTask(task: FrameTask): () => void {
    this.tasks.push(task);
    return () => {
      const idx = this.tasks.indexOf(task);
      if (idx !== -1) this.tasks.splice(idx, 1);
    };
  }

  /** Runs `callback` once, after every task of the next frame (a live tick or a step), in the same
   * task as that frame's draws. Returns a function that cancels it. */
  afterNextFrame(callback: FrameTask): () => void {
    this.afterFrame.push(callback);
    return () => {
      const idx = this.afterFrame.indexOf(callback);
      if (idx !== -1) this.afterFrame.splice(idx, 1);
    };
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  start(): void {
    if (this._isRunning) return;
    this._isRunning = true;
    this.lastTime = this.now();
    this.elapsed = 0;
    this.frame = 0;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
    if (!this.manual) this.rafId = this.raf(this.tick);
  }

  stop(): void {
    this._isRunning = false;
    if (this.rafId !== null) {
      this.caf(this.rafId);
      this.rafId = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  get isManual(): boolean {
    return this.manual;
  }

  /** Manual mode stops the animation-frame loop and stops reading the clock, so a capture or a
   * test can run exact frames with step(). Leaving it restarts the loop (when started and
   * visible) without a dt spike. */
  setManual(manual: boolean): void {
    if (manual === this.manual) return;
    this.manual = manual;
    if (manual) {
      if (this.rafId !== null) {
        this.caf(this.rafId);
        this.rafId = null;
      }
    } else if (this._isRunning && this.rafId === null && !(typeof document !== 'undefined' && document.hidden)) {
      this.lastTime = this.now();
      this.rafId = this.raf(this.tick);
    }
  }

  /** In manual mode, runs one frame now with exactly `dt` seconds: no clamp and no speed.
   * `elapsed`, `frame` and `dt` repeat exactly from run to run, and `now` advances by `dt`.
   * A scene that reads performance.now() itself instead of the frame state is not controlled. */
  step(dt: number): FrameState {
    if (!this.manual) throw new Error('FrameScheduler.step() needs setManual(true) first');
    if (!Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`FrameScheduler.step() needs dt >= 0 seconds, got ${dt}`);
    }
    this.lastTime += dt * 1000;
    return this.runFrame(dt, this.lastTime);
  }

  private tick = (): void => {
    if (!this._isRunning || this.manual) return;
    const now = this.now();
    const rawDt = (now - this.lastTime) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), DT_CLAMP_SECONDS) * this.speed;
    this.lastTime = now;
    this.runFrame(dt, now);
    if (!this.manual) this.rafId = this.raf(this.tick);
  };

  private runFrame(dt: number, now: number): FrameState {
    this.elapsed += dt;
    this.frame += 1;
    const frameState: FrameState = { dt, elapsed: this.elapsed, frame: this.frame, now };
    for (const task of this.tasks) {
      task(frameState);
    }
    if (this.afterFrame.length > 0) {
      const callbacks = this.afterFrame;
      this.afterFrame = [];
      for (const callback of callbacks) callback(frameState);
    }
    return frameState;
  }

  private handleVisibilityChange(): void {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      if (this.rafId !== null) {
        this.caf(this.rafId);
        this.rafId = null;
      }
    } else if (this._isRunning && this.rafId === null && !this.manual) {
      // Reset lastTime instead of zeroing dt, to avoid a giant dt spike on resume.
      this.lastTime = this.now();
      this.rafId = this.raf(this.tick);
    }
  }
}
