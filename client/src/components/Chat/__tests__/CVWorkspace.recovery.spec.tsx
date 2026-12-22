import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { request, loadCVState, saveCVState } from 'librechat-data-provider';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import CVWorkspace from '../CVWorkspace';

const mockIdentity = { id: 'user-a', tenantId: 'tenant-a' };

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useAuthContext: () => ({ user: mockIdentity, isAuthenticated: true }),
}));
jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  request: { get: jest.fn(), post: jest.fn(), authenticatedFetch: jest.fn() },
  loadCVState: jest.fn(),
  saveCVState: jest.fn(),
}));

const get = request.get as jest.Mock;
const post = request.post as jest.Mock;
const load = loadCVState as jest.Mock;
const saveState = saveCVState as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockIdentity.id = 'user-a';
  mockIdentity.tenantId = 'tenant-a';
  load.mockResolvedValue(null);
  saveState.mockImplementation(async (_scope, revision, data) => ({
    ...data,
    revision: revision + 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  get.mockResolvedValue({ skills: [], templates: ['Premium ATS'], ai: false, python: false });
});

async function openWorkspace() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={client}>
      <CVWorkspace />
    </QueryClientProvider>,
  );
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

it('restores a saved workspace after the editor is remounted', async () => {
  let stored: unknown = null;
  load.mockImplementation(async () => stored);
  saveState.mockImplementation(async (_scope, revision, data) => {
    stored = { ...data, revision: revision + 1, updatedAt: '2026-01-01T00:00:00.000Z' };
    return stored;
  });
  const { unmount } = await openWorkspace();
  fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Saved CV' } });
  fireEvent.change(screen.getByLabelText('com_cv_job'), { target: { value: 'Compliance' } });
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_save_now' }));
  await waitFor(() => expect(screen.getByText('com_cv_state_saved')).toBeInTheDocument());
  unmount();
  await openWorkspace();
  expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Saved CV');
  expect(screen.getByLabelText('com_cv_job')).toHaveValue('Compliance');
});

it('blocks editing until a failed load can be retried', async () => {
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CVWorkspace />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_title' }));
  await waitFor(() => expect(screen.getByText('com_cv_state_load_error')).toBeInTheDocument());
  expect(screen.getByLabelText('com_cv_draft')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'com_ui_retry' }));
  await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toBeEnabled());
});

it('keeps local edits after a conflict until the user confirms reloading', async () => {
  const { CVStateError } = jest.requireActual('librechat-data-provider');
  const remote = {
    draft: { text: 'Other tab', page: 'A4', template: 'Premium ATS' },
    source: '',
    job: '',
    versions: [],
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  load.mockResolvedValueOnce(null).mockResolvedValue(remote);
  saveState.mockRejectedValueOnce(new CVStateError(409));
  const confirm = jest
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  await openWorkspace();
  fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Local draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_save_now' }));
  await waitFor(() => expect(screen.getByText('com_cv_state_conflict')).toBeInTheDocument());
  expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Local draft');
  expect(screen.getByRole('button', { name: 'com_cv_state_backup' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_reload' }));
  expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Local draft');
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_reload' }));
  await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Other tab'));
  expect(saveState).toHaveBeenCalledTimes(1);
  confirm.mockRestore();
});

it('invalidates approval and derived output only after a successful conflict reload', async () => {
  const { CVStateError } = jest.requireActual('librechat-data-provider');
  const remote = {
    draft: { text: 'Other tab', page: 'A4', template: 'Premium ATS' },
    source: '',
    job: '',
    versions: [],
    revision: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  load
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(remote)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(remote);
  saveState.mockRejectedValueOnce(new CVStateError(409));
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:cv');
  URL.revokeObjectURL = jest.fn();
  (request.authenticatedFetch as jest.Mock).mockResolvedValue({
    ok: true,
    blob: async () => new Blob(['pdf']),
  });
  post.mockResolvedValueOnce({ coverage: 50, matched: [], missing: [], sections: [], weak: [] });
  let unmount: (() => void) | undefined;
  try {
    ({ unmount } = await openWorkspace());
    fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Local draft' } });
    fireEvent.click(screen.getByLabelText('com_cv_approve'));
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_analyse' }));
    await screen.findByText('com_cv_coverage: 50%');
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_create PDF' }));
    await screen.findByRole('link', { name: 'com_cv_download document.pdf' });
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_save_now' }));
    await screen.findByText('com_cv_state_conflict');
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_reload' }));
    expect(screen.getByLabelText('com_cv_approve')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_reload' }));
    await screen.findByText('com_cv_state_conflict');
    expect(screen.getByLabelText('com_cv_approve')).toBeChecked();
    expect(screen.getByText('com_cv_coverage: 50%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'com_cv_download document.pdf' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'com_cv_state_reload' }));
    await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Other tab'));
    expect(screen.getByLabelText('com_cv_approve')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'com_cv_create PDF' })).toBeDisabled();
    expect(screen.queryByText('com_cv_coverage: 50%')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'com_cv_download document.pdf' }),
    ).not.toBeInTheDocument();
  } finally {
    unmount?.();
    confirm.mockRestore();
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

it('clears an in-memory draft when the account or tenant changes', async () => {
  const { rerender } = await openWorkspace();
  fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Private to A' } });
  mockIdentity.tenantId = 'tenant-b';
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  rerender(
    <QueryClientProvider client={client}>
      <CVWorkspace />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_title' }));
  await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toBeEnabled());
  expect(screen.getByLabelText('com_cv_draft')).toHaveValue('');
  expect(screen.queryByText('Private to A')).not.toBeInTheDocument();
});

it('asks before navigating away with unsaved changes', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/', element: <CVWorkspace /> },
      { path: '/next', element: <p data-testid="next-page" /> },
    ],
    { initialEntries: ['/'] },
  );
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'com_cv_title' }));
  await waitFor(() => expect(screen.getByLabelText('com_cv_draft')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('com_cv_draft'), { target: { value: 'Unsaved CV' } });
  await act(async () => {
    await router.navigate('/next');
  });
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(router.state.location.pathname).toBe('/');
  expect(screen.getByLabelText('com_cv_draft')).toHaveValue('Unsaved CV');
  confirm.mockReturnValue(true);
  await act(async () => {
    await router.navigate('/next');
  });
  await waitFor(() => expect(screen.getByTestId('next-page')).toBeInTheDocument());
  confirm.mockRestore();
});
