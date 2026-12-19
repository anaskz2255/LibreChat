import { z } from 'zod';
import { apiBaseUrl } from './api-endpoints';
import request from './request';

const draft = z.object({
  text: z.string().max(60000),
  page: z.enum(['A4', 'Letter']),
  template: z.string().min(1).max(100),
});
const snapshot = z.object({ draft, source: z.string().max(60000), job: z.string().max(20000) });
const data = snapshot.extend({ versions: z.array(snapshot).max(10) });
const record = data.extend({ revision: z.number().int().positive().safe(), updatedAt: z.string() });
const response = z.object({ state: record.nullable() });
export type CVStateData = z.infer<typeof data>;
export type CVStateRecord = z.infer<typeof record>;

/** Does not expose server error bodies, which can contain private request data. */
export class CVStateError extends Error {
  constructor(public readonly status: number) {
    super('CV state request failed');
  }
}
export const cvStateScope = (user: { id: string; tenantId?: string }) =>
  encodeURIComponent(JSON.stringify([user.tenantId ?? '', user.id]));
const endpoint = () => `${apiBaseUrl()}/api/cv/state/v2`;
async function read(result: Response): Promise<CVStateRecord | null> {
  if (!result.ok) throw new CVStateError(result.status);
  return response.parse(await result.json()).state;
}
function safe(error: unknown): CVStateError {
  return error instanceof CVStateError ? error : new CVStateError(0);
}
export async function loadCVState(scope: string): Promise<CVStateRecord | null> {
  try {
    return await read(
      await request.authenticatedFetch(endpoint(), {
        cache: 'no-store',
        headers: { 'X-CV-Scope': scope },
      }),
    );
  } catch (error) {
    throw safe(error);
  }
}
export async function saveCVState(
  scope: string,
  revision: number,
  value: CVStateData,
): Promise<CVStateRecord> {
  try {
    const result = await request.authenticatedFetch(endpoint(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CV-Scope': scope },
      body: JSON.stringify({ revision, data: value }),
    });
    const state = await read(result);
    if (state == null) throw new CVStateError(0);
    return state;
  } catch (error) {
    throw safe(error);
  }
}
