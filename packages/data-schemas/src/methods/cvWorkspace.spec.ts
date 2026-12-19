import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { CVWorkspaceData } from '~/types/cvWorkspace';
import { createCVWorkspaceMethods } from './cvWorkspace';
import { tenantStorage } from '~/config/tenantContext';
import { createUserModel } from '~/models/user';

jest.mock('~/config/winston', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));

let mongo: InstanceType<typeof MongoMemoryServer>;
const workspace = createCVWorkspaceMethods(mongoose);
const original: CVWorkspaceData = {
  draft: { text: 'Private CV', page: 'A4', template: 'Premium ATS' },
  source: 'Private original',
  job: 'Compliance role',
  versions: [],
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  createUserModel(mongoose);
  await mongoose.connect(mongo.getUri());
});
afterEach(async () => {
  await mongoose.models.User.deleteMany({});
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  delete mongoose.models.User;
});

async function makeUser(tenantId?: string) {
  return tenantStorage.run({ tenantId }, async () => {
    const user = await mongoose.models.User.create({ email: 'owner@example.com' });
    return String(user._id);
  });
}

it('stores data privately, with empty drafts allowed, and excludes it from ordinary user reads', async () => {
  const userId = await makeUser();
  expect(await workspace.getCVWorkspace(userId)).toBeNull();
  const first = await workspace.saveCVWorkspace(userId, 0, original);
  expect(first).toMatchObject({ ...original, revision: 1 });
  const ordinary = await mongoose.models.User.findById(userId).lean();
  expect(ordinary).not.toHaveProperty('cvWorkspace');
  const blank = { ...original, draft: { ...original.draft, text: '' } };
  expect(await workspace.saveCVWorkspace(userId, 1, blank)).toMatchObject({ revision: 2 });
  expect(await workspace.getCVWorkspace(userId)).toMatchObject({ ...blank, revision: 2 });
});

it('accepts only one concurrent first write and refuses stale revisions', async () => {
  const userId = await makeUser();
  const writes = await Promise.all([
    workspace.saveCVWorkspace(userId, 0, original),
    workspace.saveCVWorkspace(userId, 0, { ...original, job: 'Second tab' }),
  ]);
  expect(writes.filter(Boolean)).toHaveLength(1);
  expect(await workspace.saveCVWorkspace(userId, 0, original)).toBeNull();
  expect(await workspace.saveCVWorkspace(userId, 1, original)).toMatchObject({ revision: 2 });
  expect(await workspace.saveCVWorkspace(userId, 1, original)).toBeNull();
});

it('allows only one concurrent update of the same revision', async () => {
  const userId = await makeUser();
  await workspace.saveCVWorkspace(userId, 0, original);
  const updates = await Promise.all([
    workspace.saveCVWorkspace(userId, 1, { ...original, job: 'First update' }),
    workspace.saveCVWorkspace(userId, 1, { ...original, job: 'Second update' }),
  ]);
  expect(updates.filter(Boolean)).toHaveLength(1);
  expect(await workspace.getCVWorkspace(userId)).toMatchObject({ revision: 2 });
});

it('keeps data separated by owner and tenant, including the tenantless partition', async () => {
  const owner = await makeUser('tenant-a');
  const other = await tenantStorage.run({ tenantId: 'tenant-a' }, () => makeUser('tenant-b'));
  await tenantStorage.run({ tenantId: 'tenant-a' }, async () => {
    expect(await workspace.saveCVWorkspace(owner, 0, original)).toMatchObject({ revision: 1 });
    expect(await workspace.getCVWorkspace(other)).toBeNull();
  });
  await tenantStorage.run({ tenantId: 'tenant-b' }, async () => {
    expect(await workspace.getCVWorkspace(owner)).toBeNull();
    expect(await workspace.saveCVWorkspace(owner, 1, original)).toBeNull();
  });
  expect(await workspace.getCVWorkspace(owner)).toBeNull();
  expect(await workspace.saveCVWorkspace(owner, 1, original)).toBeNull();
});

it('prevents new writes during account deletion and cannot recreate a deleted user', async () => {
  const userId = await makeUser();
  await workspace.saveCVWorkspace(userId, 0, original);
  await mongoose.models.User.updateOne(
    { _id: userId },
    { $set: { agentTriggerDeletionStartedAt: new Date() } },
  );
  expect(await workspace.saveCVWorkspace(userId, 1, original)).toBeNull();
  await mongoose.models.User.deleteOne({ _id: userId });
  expect(await workspace.getCVWorkspace(userId)).toBeNull();
  expect(await workspace.saveCVWorkspace(userId, 0, original)).toBeNull();
});

it('enforces storage bounds and valid revision numbers', async () => {
  const userId = await makeUser();
  await expect(workspace.saveCVWorkspace(userId, -1, original)).rejects.toThrow(TypeError);
  await expect(workspace.saveCVWorkspace(userId, 0.5, original)).rejects.toThrow(TypeError);
  await expect(
    workspace.saveCVWorkspace(userId, 0, { ...original, job: 'x'.repeat(20001) }),
  ).rejects.toThrow();
  await expect(
    workspace.saveCVWorkspace(userId, 0, { ...original, versions: Array(11).fill(original) }),
  ).rejects.toThrow();
  expect(await workspace.getCVWorkspace(userId)).toBeNull();
});
