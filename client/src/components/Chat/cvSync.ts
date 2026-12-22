import { CVStateError } from 'librechat-data-provider';
import type { CVStateData, CVStateRecord } from 'librechat-data-provider';

export type CVSyncPhase =
  | 'idle'
  | 'loading'
  | 'reloading'
  | 'saved'
  | 'unsaved'
  | 'saving'
  | 'loadError'
  | 'retry'
  | 'conflict'
  | 'tooLarge';
export type CVSyncView = { data: CVStateData; phase: CVSyncPhase };
type Pending = {
  data: CVStateData;
  serial: number;
  revision: number;
  baseline: CVStateData | null;
};
type Dependencies = {
  load: () => Promise<CVStateRecord | null>;
  save: (revision: number, data: CVStateData) => Promise<CVStateRecord>;
};
const empty: CVStateData = {
  draft: { text: '', page: 'A4', template: 'Premium ATS' },
  source: '',
  job: '',
  versions: [],
};
function same(a: CVStateData | null, b: CVStateData | null): boolean {
  if (!a || !b) return a === b;
  const equal = (x: CVStateData['versions'][number], y: CVStateData['versions'][number]) =>
    x.draft.text === y.draft.text &&
    x.draft.page === y.draft.page &&
    x.draft.template === y.draft.template &&
    x.source === y.source &&
    x.job === y.job;
  return (
    equal(a, b) &&
    a.versions.length === b.versions.length &&
    a.versions.every((v, i) => equal(v, b.versions[i]))
  );
}
/** A single writer: unknown outcomes are reconciled by reading before any retry. */
export class CVSync {
  private view: CVSyncView = { data: empty, phase: 'idle' };
  private listeners = new Set<() => void>();
  private revision = 0;
  private baseline: CVStateData | null = null;
  private serial = 0;
  private confirmed = 0;
  private pending: Pending | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = true;
  private epoch = 0;
  constructor(
    private readonly deps: Dependencies,
    private readonly interval = 12000,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.view;
  mount = () => {
    this.active = true;
    if (this.view.phase === 'saving' && this.pending) this.emit('retry');
    this.schedule();
  };

  dispose = () => {
    this.active = false;
    this.epoch++;
    this.clearTimer();
  };

  private emit(phase: CVSyncPhase, data = this.view.data) {
    if (!this.active) return;
    this.view = { data, phase };
    this.listeners.forEach((fn) => fn());
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule() {
    if (!this.active || this.timer || this.view.phase !== 'unsaved') return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.interval);
  }

  /** Discarding a conflict must be confirmed by the UI; failed loads retain local data. */
  async load(discard = false, onDiscard?: () => void) {
    if (
      !['idle', 'loadError'].includes(this.view.phase) &&
      !(discard && this.view.phase === 'conflict')
    )
      return;
    const previous = this.view.phase;
    const epoch = this.epoch;
    this.emit(previous === 'conflict' ? 'reloading' : 'loading');
    try {
      const record = await this.deps.load();
      if (!this.active || epoch !== this.epoch) return;
      this.revision = record?.revision ?? 0;
      this.baseline =
        record == null
          ? null
          : {
              draft: record.draft,
              source: record.source,
              job: record.job,
              versions: record.versions,
            };
      this.serial = 0;
      this.confirmed = 0;
      this.pending = null;
      if (previous === 'conflict') onDiscard?.();
      this.emit('saved', this.baseline ?? empty);
    } catch {
      if (this.active && epoch === this.epoch)
        this.emit(previous === 'conflict' ? 'conflict' : 'loadError');
    }
  }

  change(update: (data: CVStateData) => CVStateData) {
    if (['idle', 'loading', 'reloading', 'loadError'].includes(this.view.phase)) return;
    const value = update(this.view.data);
    if (value === this.view.data) return;
    this.serial++;
    const phase = ['conflict', 'retry', 'tooLarge', 'saving'].includes(this.view.phase)
      ? this.view.phase
      : 'unsaved';
    this.emit(phase, value);
    this.schedule();
  }

  private accept(record: CVStateRecord, pending: Pending) {
    this.revision = record.revision;
    this.baseline = pending.data;
    this.confirmed = pending.serial;
    this.pending = null;
    this.emit(this.serial === this.confirmed ? 'saved' : 'unsaved');
    this.schedule();
  }

  async flush() {
    if (!['saved', 'unsaved'].includes(this.view.phase) || this.serial === this.confirmed) return;
    this.clearTimer();
    const pending: Pending = {
      data: this.view.data,
      serial: this.serial,
      revision: this.revision,
      baseline: this.baseline,
    };
    this.pending = pending;
    const epoch = this.epoch;
    this.emit('saving');
    try {
      const record = await this.deps.save(pending.revision, pending.data);
      if (!this.active || epoch !== this.epoch) return;
      if (record.revision !== pending.revision + 1 || !same(record, pending.data))
        throw new Error('Unexpected CV save result');
      this.accept(record, pending);
    } catch (error) {
      if (!this.active || epoch !== this.epoch) return;
      if (error instanceof CVStateError && (error.status === 413 || error.status === 400)) {
        this.pending = null;
        this.emit(error.status === 413 ? 'tooLarge' : 'retry');
        return;
      }
      await this.reconcile(pending, epoch);
    }
  }

  private async reconcile(pending: Pending, epoch: number) {
    try {
      const remote = await this.deps.load();
      if (!this.active || epoch !== this.epoch) return;
      if (remote && remote.revision === pending.revision + 1 && same(remote, pending.data)) {
        this.accept(remote, pending);
      } else if ((remote?.revision ?? 0) === pending.revision && same(remote, pending.baseline)) {
        this.pending = null;
        this.emit('retry');
      } else {
        this.emit('conflict');
      }
    } catch {
      if (this.active && epoch === this.epoch) this.emit('retry');
    }
  }

  async retry() {
    if (this.view.phase === 'loadError') return this.load();
    if (this.view.phase !== 'retry' && this.view.phase !== 'tooLarge') return;
    if (this.pending) {
      const pending = this.pending;
      const epoch = this.epoch;
      this.emit('saving');
      await this.reconcile(pending, epoch);
      if (this.view.phase !== 'retry' || this.pending) return;
    }
    this.emit('unsaved');
    await this.flush();
  }
}
