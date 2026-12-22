import express from 'express';
import request from 'supertest';
import { cvStateScope } from 'librechat-data-provider';
import { createCVStateHandlers } from './cvState';

const data = {
  draft: { text: 'Private CV', page: 'A4' as const, template: 'Premium ATS' },
  source: 'Private source',
  job: 'Private job',
  versions: [],
};

function fixture() {
  let saved: (typeof data & { revision: number; updatedAt: Date }) | null = null;
  const getCVWorkspace = jest.fn(async () => saved);
  const saveCVWorkspace = jest.fn(async (_userId: string, revision: number, value: typeof data) => {
    if (revision !== (saved?.revision ?? 0)) return null;
    saved = { ...value, revision: revision + 1, updatedAt: new Date() };
    return saved;
  });
  const invalidateUser = jest.fn(async (_userId: string) => {});
  const handlers = createCVStateHandlers({
    store: { getCVWorkspace, saveCVWorkspace },
    invalidateUser,
  });
  const app = express();
  app.use(express.json({ limit: '6mb' }));
  app.use((req, _res, next) => {
    if (req.get('test-auth') === 'yes') {
      Object.assign(req, { user: { id: 'authenticated-user', tenantId: 'tenant-a' } });
      if (!req.get('test-no-scope') && !req.get('X-CV-Scope')) {
        req.headers['x-cv-scope'] = cvStateScope({
          id: 'authenticated-user',
          tenantId: 'tenant-a',
        });
      }
    }
    next();
  });
  app.get('/state', handlers.load);
  app.put('/state', handlers.save);
  return { app, getCVWorkspace, saveCVWorkspace, invalidateUser };
}

describe('CV state HTTP boundary', () => {
  it('requires authenticated server identity for reads and writes', async () => {
    const { app, getCVWorkspace, saveCVWorkspace } = fixture();
    expect((await request(app).get('/state')).status).toBe(401);
    expect((await request(app).put('/state').send({ revision: 0, data })).status).toBe(401);
    expect(getCVWorkspace).not.toHaveBeenCalled();
    expect(saveCVWorkspace).not.toHaveBeenCalled();
  });

  it('rejects a missing, switched-account, or switched-tenant scope before accessing storage', async () => {
    const { app, getCVWorkspace, saveCVWorkspace } = fixture();
    for (const scope of [
      undefined,
      cvStateScope({ id: 'other-user', tenantId: 'tenant-a' }),
      cvStateScope({ id: 'authenticated-user', tenantId: 'tenant-b' }),
    ]) {
      let load = request(app).get('/state').set('test-auth', 'yes').set('test-no-scope', 'yes');
      let save = request(app).put('/state').set('test-auth', 'yes').set('test-no-scope', 'yes');
      if (scope) {
        load = load.set('X-CV-Scope', scope);
        save = save.set('X-CV-Scope', scope);
      }
      expect((await load).status).toBe(403);
      expect((await save.send({ revision: 0, data })).status).toBe(403);
    }
    expect(getCVWorkspace).not.toHaveBeenCalled();
    expect(saveCVWorkspace).not.toHaveBeenCalled();
  });

  it('saves and restores only for the server identity and disables caches', async () => {
    const { app, getCVWorkspace, saveCVWorkspace, invalidateUser } = fixture();
    const result = await request(app)
      .put('/state')
      .set('test-auth', 'yes')
      .send({ revision: 0, data });
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toContain('no-store');
    expect(result.body.state.revision).toBe(1);
    expect(saveCVWorkspace).toHaveBeenCalledWith('authenticated-user', 0, data);
    expect(invalidateUser).toHaveBeenCalledWith('authenticated-user');
    const loaded = await request(app).get('/state').set('test-auth', 'yes');
    expect(loaded.status).toBe(200);
    expect(loaded.body.state.draft.text).toBe(data.draft.text);
    expect(loaded.headers['cache-control']).toContain('no-store');
    expect(getCVWorkspace).toHaveBeenCalledWith('authenticated-user');
  });

  it('rejects spoofed fields, malformed revisions and over-limit version history', async () => {
    const { app, saveCVWorkspace } = fixture();
    for (const body of [
      { userId: 'victim', revision: 0, data },
      { revision: -1, data },
      { revision: 0.5, data },
      { revision: 0, data: { ...data, versions: Array(11).fill(data) } },
      { revision: 0, data: { ...data, owner: 'victim' } },
    ]) {
      const res = await request(app).put('/state').set('test-auth', 'yes').send(body);
      expect(res.status).toBe(400);
    }
    expect(saveCVWorkspace).not.toHaveBeenCalled();
  });

  it('rejects oversized UTF-8 state without writing', async () => {
    const { app, saveCVWorkspace } = fixture();
    const item = {
      ...data,
      draft: { ...data.draft, text: 'ع'.repeat(60000) },
      source: 'ع'.repeat(60000),
    };
    const res = await request(app)
      .put('/state')
      .set('test-auth', 'yes')
      .send({
        revision: 0,
        data: {
          ...item,
          versions: Array(10)
            .fill(item)
            .map(({ draft, source, job }) => ({ draft, source, job })),
        },
      });
    expect(res.status).toBe(413);
    expect(saveCVWorkspace).not.toHaveBeenCalled();
  });

  it('returns a conflict without overwriting when the revision is stale', async () => {
    const { app } = fixture();
    expect(
      (await request(app).put('/state').set('test-auth', 'yes').send({ revision: 0, data })).status,
    ).toBe(200);
    const conflict = await request(app)
      .put('/state')
      .set('test-auth', 'yes')
      .send({ revision: 0, data });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('state_conflict');
  });

  it('does not leak sensitive database errors', async () => {
    const { app, getCVWorkspace, saveCVWorkspace } = fixture();
    getCVWorkspace.mockRejectedValueOnce(new Error('PRIVATE CV database detail'));
    saveCVWorkspace.mockRejectedValueOnce(new Error('PRIVATE CV database detail'));
    for (const res of [
      await request(app).get('/state').set('test-auth', 'yes'),
      await request(app).put('/state').set('test-auth', 'yes').send({ revision: 0, data }),
    ]) {
      expect(res.status).toBe(500);
      expect(res.text).not.toContain('PRIVATE CV');
      expect(res.body.error).toBe('storage_unavailable');
    }
  });

  it('does not report a committed write as failed if cache eviction fails', async () => {
    const { app, invalidateUser } = fixture();
    invalidateUser.mockRejectedValueOnce(new Error('cache failed'));
    const res = await request(app)
      .put('/state')
      .set('test-auth', 'yes')
      .send({ revision: 0, data });
    expect(res.status).toBe(200);
    expect(res.body.state.revision).toBe(1);
  });
});
