import * as Y from 'yjs';
import type { SyncMode } from '@converge/shared';

/** Bounded batching; local editing and persistence never wait for this timer. */
export class UpdateScheduler {
  private updates: Uint8Array[] = [];
  private bytes = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private rtt = 80;
  mode: SyncMode;

  constructor(private send: (update: Uint8Array) => void, mode: SyncMode = 'adaptive') {
    this.mode = mode;
  }

  setMode(mode: SyncMode) {
    this.mode = mode;
    this.flush();
  }

  observeRtt(milliseconds: number) {
    if (Number.isFinite(milliseconds) && milliseconds >= 0) this.rtt = this.rtt * 0.75 + Math.min(milliseconds, 5000) * 0.25;
  }

  enqueue(update: Uint8Array) {
    this.updates.push(update);
    this.bytes += update.byteLength;
    if (this.mode === 'immediate' || this.bytes >= 32 * 1024) return this.flush();
    // Do not reset the timer on subsequent edits: continuous typing cannot starve sends.
    if (!this.timer) {
      const delay = this.mode === 'fixed' ? 100 : Math.max(25, Math.min(250, this.rtt * 0.6));
      this.timer = setTimeout(() => this.flush(), delay);
    }
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.updates.length) return;
    const merged = Y.mergeUpdates(this.updates);
    this.updates = [];
    this.bytes = 0;
    this.send(merged);
  }

  clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.updates = [];
    this.bytes = 0;
  }

  destroy() { this.clear(); }
}
