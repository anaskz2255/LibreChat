import { CVStateError, cvStateScope, loadCVState, saveCVState } from './cvState';
import request from './request';

jest.mock('./request', () => ({ __esModule: true, default: { authenticatedFetch: jest.fn() } }));
const fetch = request.authenticatedFetch as jest.Mock;
const data = {
  draft: { text: 'Private CV', page: 'A4' as const, template: 'Premium ATS' },
  source: 'Original',
  job: '',
  versions: [],
};
const scope = cvStateScope({ id: 'user-a', tenantId: 'tenant-a' });
const record = { ...data, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z' };
beforeEach(() => fetch.mockReset());

it('loads without browser caching and validates the returned state', async () => {
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ state: record }), { status: 200 }));
  await expect(loadCVState(scope)).resolves.toEqual(record);
  expect(fetch).toHaveBeenCalledWith('/api/cv/state/v2', {
    cache: 'no-store',
    headers: { 'X-CV-Scope': scope },
  });
});

it('sends only revision and workspace data on save', async () => {
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ state: record }), { status: 200 }));
  await expect(saveCVState(scope, 0, data)).resolves.toEqual(record);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('/api/cv/state/v2');
  expect(options.method).toBe('PUT');
  expect(options.headers['X-CV-Scope']).toBe(scope);
  expect(JSON.parse(options.body)).toEqual({ revision: 0, data });
});

it('returns only a sanitized status for HTTP and malformed-response failures', async () => {
  fetch.mockResolvedValueOnce(new Response('Private CV details', { status: 409 }));
  await expect(loadCVState(scope)).rejects.toEqual(new CVStateError(409));
  fetch.mockResolvedValueOnce(
    new Response(JSON.stringify({ state: { private: 'Private CV details' } }), { status: 200 }),
  );
  await expect(loadCVState(scope)).rejects.toEqual(new CVStateError(0));
  fetch.mockRejectedValueOnce(new Error('Private CV details'));
  await expect(loadCVState(scope)).rejects.toEqual(new CVStateError(0));
});

it('never treats a missing save result as successful', async () => {
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ state: null }), { status: 200 }));
  await expect(saveCVState(scope, 0, data)).rejects.toEqual(new CVStateError(0));
});
