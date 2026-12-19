import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { cvStateScope } from 'librechat-data-provider';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createMethods, createModels, tenantStorage } from '@librechat/data-schemas';
import type { EModelEndpoint } from 'librechat-data-provider';
import { findMatchingPattern, matchModelName } from './utils/tokens';
import { createCVStateHandlers } from './cvState';

let mongo: MongoMemoryServer;
let models: ReturnType<typeof createModels>;
let app: express.Express;
const data = {
  draft: { text: 'Private CV', page: 'A4', template: 'Premium ATS' },
  source: 'Source',
  job: '',
  versions: [],
};
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  models = createModels(mongoose);
  const store = createMethods(mongoose, {
    findMatchingPattern: (name, values) => findMatchingPattern(name, values) ?? undefined,
    matchModelName: (name, endpoint) =>
      matchModelName(name, endpoint as EModelEndpoint | undefined),
  });
  const handlers = createCVStateHandlers({ store, invalidateUser: async () => {} });
  app = express();
  app.use(express.json());
  // Simulated trusted middleware supplies the identity; it never comes from the body.
  app.use((req, _res, next) => {
    const userId = req.get('test-user');
    const tenantId = req.get('test-tenant');
    Object.assign(req, { user: { id: userId, tenantId } });
    if (req.get('test-scope') === 'automatic' && userId) {
      req.headers['x-cv-scope'] = cvStateScope({ id: userId, tenantId });
    }
    void tenantStorage.run({ tenantId }, async () => next());
  });
  app.get('/state', handlers.load);
  app.put('/state', handlers.save);
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

it('isolates users and tenants through the HTTP handler and MongoDB', async () => {
  const [a, b] = await tenantStorage.run({ tenantId: 'tenant-a' }, async () =>
    Promise.all([
      models.User.create({ email: 'a@example.test' }),
      models.User.create({ email: 'b@example.test' }),
    ]),
  );
  const owner = String(a._id),
    other = String(b._id);
  const save = await request(app)
    .put('/state')
    .set('test-scope', 'automatic')
    .set('test-user', owner)
    .set('test-tenant', 'tenant-a')
    .send({ revision: 0, data });
  expect(save.status).toBe(200);
  const own = await request(app)
    .get('/state')
    .set('test-scope', 'automatic')
    .set('test-user', owner)
    .set('test-tenant', 'tenant-a');
  expect(own.body.state.draft.text).toBe('Private CV');
  const differentUser = await request(app)
    .get('/state')
    .set('test-scope', 'automatic')
    .set('test-user', other)
    .set('test-tenant', 'tenant-a');
  expect(differentUser.body.state).toBeNull();
  const switched = await request(app)
    .put('/state')
    .set('test-user', other)
    .set('test-tenant', 'tenant-a')
    .set('X-CV-Scope', cvStateScope({ id: owner, tenantId: 'tenant-a' }))
    .send({ revision: 0, data });
  expect(switched.status).toBe(403);
  const stillEmpty = await request(app)
    .get('/state')
    .set('test-scope', 'automatic')
    .set('test-user', other)
    .set('test-tenant', 'tenant-a');
  expect(stillEmpty.body.state).toBeNull();
  const differentTenant = await request(app)
    .get('/state')
    .set('test-scope', 'automatic')
    .set('test-user', owner)
    .set('test-tenant', 'tenant-b');
  expect(differentTenant.body.state).toBeNull();
  const denied = await request(app)
    .put('/state')
    .set('test-scope', 'automatic')
    .set('test-user', owner)
    .set('test-tenant', 'tenant-b')
    .send({ revision: 1, data });
  expect(denied.status).toBe(409);
});

it('accepts only one simultaneous update to the same revision', async () => {
  const user = await tenantStorage.run({ tenantId: 'tenant-a' }, async () =>
    models.User.create({ email: 'c@example.test' }),
  );
  const id = String(user._id);
  const run = () =>
    request(app)
      .put('/state')
      .set('test-scope', 'automatic')
      .set('test-user', id)
      .set('test-tenant', 'tenant-a')
      .send({ revision: 0, data });
  const responses = await Promise.all([run(), run()]);
  expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
});
