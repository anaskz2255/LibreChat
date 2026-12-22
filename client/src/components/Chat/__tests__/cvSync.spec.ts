import { CVStateError } from 'librechat-data-provider';
import type { CVStateData, CVStateRecord } from 'librechat-data-provider';
import { CVSync } from '../cvSync';

const blank: CVStateData = {
  draft: { text: '', page: 'A4', template: 'Premium ATS' },
  source: '',
  job: '',
  versions: [],
};
const record = (data: CVStateData, revision: number): CVStateRecord => ({
  ...data,
  revision,
  updatedAt: '2026-01-01T00:00:00.000Z',
});
const edit = (sync: CVSync, text: string) =>
  sync.change((d) => ({ ...d, draft: { ...d.draft, text } }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

it('does not allow editing until a failed load is retried successfully', async () => {
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(record({ ...blank, job: 'Saved role' }, 1));
  const sync = new CVSync({ load, save: jest.fn() });
  await sync.load();
  expect(sync.getSnapshot().phase).toBe('loadError');
  edit(sync, 'will not overwrite server');
  expect(sync.getSnapshot().data.draft.text).toBe('');
  await sync.retry();
  expect(sync.getSnapshot()).toMatchObject({ phase: 'saved', data: { job: 'Saved role' } });
  sync.dispose();
});

it('uses a single writer and preserves edits made while a save is running', async () => {
  const pending = deferred<CVStateRecord>();
  const save = jest
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockImplementation(async (revision, data) => record(data, revision + 1));
  const sync = new CVSync({ load: async () => null, save });
  await sync.load();
  edit(sync, 'First');
  const first = sync.flush();
  edit(sync, 'Second');
  await sync.flush();
  expect(save).toHaveBeenCalledTimes(1);
  pending.resolve(record({ ...blank, draft: { ...blank.draft, text: 'First' } }, 1));
  await first;
  expect(sync.getSnapshot()).toMatchObject({
    phase: 'unsaved',
    data: { draft: { text: 'Second' } },
  });
  await sync.flush();
  expect(save).toHaveBeenLastCalledWith(
    1,
    expect.objectContaining({ draft: expect.objectContaining({ text: 'Second' }) }),
  );
  expect(sync.getSnapshot().phase).toBe('saved');
  sync.dispose();
});

it('autosaves after a bounded interval even when editing continues', async () => {
  jest.useFakeTimers();
  const save = jest.fn(async (revision, data) => record(data, revision + 1));
  const sync = new CVSync({ load: async () => null, save }, 12000);
  await sync.load();
  edit(sync, 'First');
  jest.advanceTimersByTime(11000);
  edit(sync, 'Second');
  await jest.advanceTimersByTimeAsync(1000);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][1].draft.text).toBe('Second');
  sync.dispose();
  jest.useRealTimers();
});

it('recognizes a committed write after its response is lost', async () => {
  const saved = { ...blank, draft: { ...blank.draft, text: 'CV' } };
  const load = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(record(saved, 1));
  const save = jest.fn().mockRejectedValueOnce(new Error('connection lost'));
  const sync = new CVSync({ load, save });
  await sync.load();
  edit(sync, 'CV');
  await sync.flush();
  expect(sync.getSnapshot().phase).toBe('saved');
  expect(save).toHaveBeenCalledTimes(1);
  sync.dispose();
});

it('does not retry an ambiguous write until remote state can be checked', async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(null);
  const save = jest
    .fn()
    .mockRejectedValueOnce(new Error('lost'))
    .mockImplementationOnce(async (revision, data) => record(data, revision + 1));
  const sync = new CVSync({ load, save });
  await sync.load();
  edit(sync, 'CV');
  await sync.flush();
  expect(sync.getSnapshot().phase).toBe('retry');
  await sync.retry();
  expect(save).toHaveBeenCalledTimes(1);
  await sync.retry();
  expect(save).toHaveBeenCalledTimes(2);
  expect(sync.getSnapshot().phase).toBe('saved');
  sync.dispose();
});

it('keeps local edits on a conflict or failed discard and only reloads after confirmation', async () => {
  const other = record({ ...blank, draft: { ...blank.draft, text: 'Other tab' } }, 1);
  const load = jest
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(other)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(other);
  const save = jest.fn().mockRejectedValueOnce(new CVStateError(409));
  const sync = new CVSync({ load, save });
  await sync.load();
  edit(sync, 'Local edits');
  await sync.flush();
  expect(sync.getSnapshot()).toMatchObject({
    phase: 'conflict',
    data: { draft: { text: 'Local edits' } },
  });
  await sync.load(true);
  expect(sync.getSnapshot()).toMatchObject({
    phase: 'conflict',
    data: { draft: { text: 'Local edits' } },
  });
  await sync.load(true);
  expect(sync.getSnapshot()).toMatchObject({
    phase: 'saved',
    data: { draft: { text: 'Other tab' } },
  });
  expect(save).toHaveBeenCalledTimes(1);
  sync.dispose();
});

it('stops oversized saves and lets a corrected draft be retried', async () => {
  const save = jest
    .fn()
    .mockRejectedValueOnce(new CVStateError(413))
    .mockImplementationOnce(async (revision, data) => record(data, revision + 1));
  const sync = new CVSync({ load: async () => null, save });
  await sync.load();
  edit(sync, 'Too big');
  await sync.flush();
  expect(sync.getSnapshot().phase).toBe('tooLarge');
  edit(sync, 'Smaller');
  await sync.retry();
  expect(sync.getSnapshot().phase).toBe('saved');
  expect(save).toHaveBeenLastCalledWith(
    0,
    expect.objectContaining({ draft: expect.objectContaining({ text: 'Smaller' }) }),
  );
  sync.dispose();
});
