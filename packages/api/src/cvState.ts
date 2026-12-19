import { z } from 'zod';
import { logger } from '@librechat/data-schemas';
import { cvStateScope } from 'librechat-data-provider';
import type { createMethods } from '@librechat/data-schemas';
import type { RequestHandler } from 'express';
import type { ServerRequest } from './types/http';

const draft = z.strictObject({
  text: z.string().max(60000),
  page: z.enum(['A4', 'Letter']),
  template: z.string().min(1).max(100),
});
const snapshot = z.strictObject({
  draft,
  source: z.string().max(60000),
  job: z.string().max(20000),
});
const payload = z.strictObject({
  revision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  data: snapshot.extend({ versions: z.array(snapshot).max(10) }),
});

/** Bound total UTF-8 data below the server's 3 MB JSON request limit. */
const maxBytes = 2 * 1024 * 1024;
type Store = Pick<ReturnType<typeof createMethods>, 'getCVWorkspace' | 'saveCVWorkspace'>;

type Dependencies = {
  store: Store;
  invalidateUser: (userId: string) => Promise<void>;
};

/** The request identity is always taken from authenticated server state, never the payload. */
export function createCVStateHandlers({ store, invalidateUser }: Dependencies): {
  load: RequestHandler;
  save: RequestHandler;
} {
  const load: RequestHandler = async (request, res) => {
    res.set('Cache-Control', 'private, no-store');
    const req = request as ServerRequest;
    const userId = req.user?.id;
    if (typeof userId !== 'string' || !userId) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (request.get('X-CV-Scope') !== cvStateScope({ id: userId, tenantId: req.user?.tenantId })) {
      res.status(403).json({ error: 'session_changed' });
      return;
    }
    try {
      const state = await store.getCVWorkspace(userId);
      res.json({ state });
    } catch {
      res.status(500).json({ error: 'storage_unavailable' });
    }
  };
  const save: RequestHandler = async (request, res) => {
    res.set('Cache-Control', 'private, no-store');
    const req = request as ServerRequest;
    const userId = req.user?.id;
    if (typeof userId !== 'string' || !userId) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (request.get('X-CV-Scope') !== cvStateScope({ id: userId, tenantId: req.user?.tenantId })) {
      res.status(403).json({ error: 'session_changed' });
      return;
    }
    const parsed = payload.safeParse(request.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_state' });
      return;
    }
    if (Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > maxBytes) {
      res.status(413).json({ error: 'state_too_large' });
      return;
    }
    try {
      const state = await store.saveCVWorkspace(userId, parsed.data.revision, parsed.data.data);
      if (!state) {
        res.status(409).json({ error: 'state_conflict' });
        return;
      }
      // Invalidation must not turn a committed write into an ambiguous failure.
      await invalidateUser(userId).catch(() => {
        logger.warn('[CV state] Auth cache invalidation failed after save');
      });
      res.json({ state });
    } catch {
      res.status(500).json({ error: 'storage_unavailable' });
    }
  };
  return { load, save };
}
