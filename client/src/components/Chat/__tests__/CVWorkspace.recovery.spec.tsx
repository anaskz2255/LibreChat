import { request } from 'librechat-data-provider';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CVWorkspace from '../CVWorkspace';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: { get: jest.fn(), post: jest.fn(), authenticatedFetch: jest.fn() },
}));

const get = request.get as jest.Mock;
const post = request.post as jest.Mock;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  get.mockResolvedValue({ skills: [], templates: ['Premium ATS'], ai: false, python: false });
});

async function openWorkspace() {
  const result = render(<CVWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_title' }));
  await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toBeEnabled());
  return result;
}

it('recovers the draft and job after clearing the workspace', async () => {
  await openWorkspace();
  const draft = screen.getByLabelText('com_cv_draft') as HTMLTextAreaElement;
  const job = screen.getByLabelText('com_cv_job') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Original CV' } });
  fireEvent.change(job, { target: { value: 'Compliance role' } });
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_clear' }));
  expect(draft.value).toBe('');
  expect(job.value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_restore 1' }));
  expect(draft.value).toBe('Original CV');
  expect(job.value).toBe('Compliance role');
});

it('keeps the previous draft and job when a new file is imported', async () => {
  await openWorkspace();
  post.mockResolvedValueOnce({ text: 'Imported CV' });
  const draft = screen.getByLabelText('com_cv_draft') as HTMLTextAreaElement;
  const job = screen.getByLabelText('com_cv_job') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Original CV' } });
  fireEvent.change(job, { target: { value: 'Operations role' } });
  fireEvent.change(screen.getByLabelText('com_cv_upload'), {
    target: { files: [new File(['New CV'], 'cv.txt', { type: 'text/plain' })] },
  });
  await waitFor(() => expect(draft.value).toBe('Imported CV'));
  expect(job.value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_restore 1' }));
  expect(draft.value).toBe('Original CV');
  expect(job.value).toBe('Operations role');
});

it('restores the matching imported source as well as the edited draft', async () => {
  await openWorkspace();
  const upload = screen.getByLabelText('com_cv_upload');
  const draft = screen.getByLabelText('com_cv_draft') as HTMLTextAreaElement;
  post.mockResolvedValueOnce({ text: 'Source one' }).mockResolvedValueOnce({ text: 'Source two' });
  fireEvent.change(upload, {
    target: { files: [new File(['One'], 'one.txt', { type: 'text/plain' })] },
  });
  await waitFor(() => expect(draft.value).toBe('Source one'));
  fireEvent.change(draft, { target: { value: 'Edited first CV' } });
  fireEvent.change(upload, {
    target: { files: [new File(['Two'], 'two.txt', { type: 'text/plain' })] },
  });
  await waitFor(() => expect(draft.value).toBe('Source two'));
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_restore 1' }));
  expect(draft.value).toBe('Edited first CV');
  expect(screen.getByText('Source one').tagName).toBe('PRE');
});

it('keeps the current draft when restoring an earlier snapshot', async () => {
  await openWorkspace();
  const draft = screen.getByLabelText('com_cv_draft') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'First CV' } });
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_save' }));
  fireEvent.change(draft, { target: { value: 'Second CV' } });
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_restore 1' }));
  expect(draft.value).toBe('First CV');
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_restore 2' }));
  expect(draft.value).toBe('Second CV');
});

it('asks the browser to warn on reload while a draft or snapshot is present', async () => {
  const { unmount } = await openWorkspace();
  const unload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(unload()).toBe(true);
  fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Original CV' } });
  expect(unload()).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_clear' }));
  expect(unload()).toBe(false);
  unmount();
  expect(unload()).toBe(true);
});
