import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { FileContext, FileSources } from 'librechat-data-provider';
import { createMethods, createModels } from '@librechat/data-schemas';
import type { Request } from 'express';
import { createCVExportPublisher } from './cvExports';

let server: MongoMemoryServer;
let models: ReturnType<typeof createModels>;
let db: ReturnType<typeof createMethods>;
const user = new mongoose.Types.ObjectId().toString();
const other = new mongoose.Types.ObjectId().toString();
const req = { config: { fileStrategy: FileSources.local } } as unknown as Request;
const saveBuffer = jest.fn(
  async ({
    fileName,
    beforeWrite,
  }: {
    fileName: string;
    beforeWrite: (path: string) => Promise<void>;
  }) => {
    const path = '/uploads/' + fileName;
    await beforeWrite(path);
    return path;
  },
);
const deleteFile = jest.fn(async () => {});
const render = jest.fn(async () => Buffer.from('%PDF-fixture'));

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  models = createModels(mongoose);
  db = createMethods(mongoose);
});
afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
});
beforeEach(() => jest.clearAllMocks());

function publisher(source: FileSources = FileSources.local) {
  return createCVExportPublisher({
    db,
    getFileStrategy: () => source,
    getStrategyFunctions: () => ({ saveBuffer, deleteFile }),
  });
}

async function seed(isTemporary = false) {
  const target = { conversationId: randomUUID(), messageId: randomUUID() };
  await models.Conversation.create({
    ...target,
    user,
    isTemporary,
    endpoint: 'openAI',
    title: 'CV fixture',
  });
  await models.Message.create({
    ...target,
    user,
    isTemporary,
    text: 'Original assistant reply',
    parentMessageId: '00000000-0000-0000-0000-000000000000',
    sender: 'Assistant',
    isCreatedByUser: false,
  });
  return target;
}

it('appends PDF and DOCX records to the same reply without replacing the transcript', async () => {
  const target = await seed();
  const publish = publisher();
  const pdf = await publish(req, user, target, 'pdf', render);
  const docx = await publish(req, user, target, 'docx', render);
  expect(saveBuffer).toHaveBeenCalledTimes(2);
  const message = await models.Message.findOne(target).lean();
  expect(message?.text).toBe('Original assistant reply');
  expect(message?.attachments).toEqual([
    expect.objectContaining({
      file_id: (pdf as { file_id: string }).file_id,
      context: FileContext.cv_export,
      filename: 'document.pdf',
    }),
    expect.objectContaining({
      file_id: (docx as { file_id: string }).file_id,
      context: FileContext.cv_export,
      filename: 'document.docx',
    }),
  ]);
  const files = await models.File.find({ conversationId: target.conversationId }).lean();
  expect(files).toHaveLength(2);
  expect(files.every((file) => String(file.user) === user && file.expiredAt == null)).toBe(true);
});

it.each([FileSources.firebase, FileSources.cloudfront, FileSources.s3])(
  'rejects unverifiable %s storage before generating or writing an attachment',
  async (source) => {
    const target = await seed();
    await expect(publisher(source)(req, user, target, 'pdf', render)).rejects.toThrow(
      'CV attachments require private local or Azure storage',
    );
    expect(render).not.toHaveBeenCalled();
    expect(saveBuffer).not.toHaveBeenCalled();
    expect(await models.File.countDocuments({ conversationId: target.conversationId })).toBe(0);
  },
);

it('requires an Azure storage adapter to verify privacy before writing', async () => {
  const target = await seed();
  await publisher(FileSources.azure_blob)(req, user, target, 'pdf', render);
  expect(saveBuffer).toHaveBeenCalledWith(expect.objectContaining({ requirePrivate: true }));
});

it('rejects foreign, temporary, and wrong-conversation targets before generating or storing', async () => {
  const target = await seed();
  const temporary = await seed(true);
  const publish = publisher();
  expect(await publish(req, other, target, 'pdf', render)).toBeNull();
  expect(await publish(req, user, temporary, 'pdf', render)).toBeNull();
  expect(
    await publish(
      req,
      user,
      { ...target, conversationId: temporary.conversationId },
      'pdf',
      render,
    ),
  ).toBeNull();
  expect(render).not.toHaveBeenCalled();
  expect(saveBuffer).not.toHaveBeenCalled();
});

it('fences stale message writes while both exports are published concurrently', async () => {
  const target = await seed();
  const publish = publisher();
  const before = await models.Message.findOne(target).orFail();
  const version = before.get('__v');
  await Promise.all([
    publish(req, user, target, 'pdf', render),
    publish(req, user, target, 'docx', render),
  ]);
  const stale = await models.Message.updateOne(
    { ...target, __v: version },
    { $set: { attachments: [] } },
  );
  expect(stale.matchedCount).toBe(0);
  const stored = await models.Message.findOne(target).orFail();
  expect(stored.get('__v')).toBe(version + 2);
  expect(stored.attachments).toHaveLength(2);
});

it('excludes temporary legacy replies with a future expiry but accepts permanent legacy replies', async () => {
  const target = await seed();
  const publish = publisher();
  await models.Message.collection.updateOne(target, {
    $unset: { isTemporary: '' },
    $set: { expiredAt: new Date(Date.now() + 3600000) },
  });
  expect(await publish(req, user, target, 'pdf', render)).toBeNull();
  await models.Message.collection.updateOne(target, { $set: { isTemporary: null } });
  expect(await publish(req, user, target, 'docx', render)).toBeNull();
  expect(render).not.toHaveBeenCalled();
  await models.Message.collection.updateOne(target, { $unset: { isTemporary: '', expiredAt: '' } });
  expect(await publish(req, user, target, 'pdf', render)).toBeTruthy();
});

it('leaves a sweepable pending file if interrupted after storage writes', async () => {
  const target = await seed();
  const stored = new Set<string>();
  saveBuffer.mockImplementationOnce(async ({ fileName, beforeWrite }) => {
    const path = '/uploads/' + fileName;
    await beforeWrite(path);
    await db.sweepOrphanedPreviews(-60_000);
    const record = await models.File.findOne({ filepath: path, status: 'pending' }).orFail();
    // While the storage promise is still pending, neither owner deletion nor a future sweep wins.
    expect(
      await db.acquireFileDeletion({
        file_id: record.file_id,
        userId: user,
        token: 'delete-fixture',
        updatedAt: record.updatedAt,
      }),
    ).toBeNull();
    const expired = await db.getExpiredFiles(100, { now: new Date(Date.now() + 7200000) });
    expect(expired.some((file) => file.file_id === record.file_id)).toBe(false);
    stored.add(path);
    throw new Error('interrupted after writing bytes');
  });
  await expect(publisher()(req, user, target, 'pdf', render)).rejects.toThrow('interrupted');
  const candidates = await db.getExpiredFiles(100, { now: new Date(Date.now() + 7200000) });
  const recoverable = candidates.find(
    (file) => file.status === 'pending' && stored.has(file.filepath),
  );
  expect(recoverable).toBeDefined();
  expect(
    await db.acquireFileDeletion({
      file_id: recoverable!.file_id,
      userId: user,
      token: 'recovery-fixture',
      updatedAt: recoverable!.updatedAt,
      expiredAt: recoverable!.expiredAt,
    }),
  ).toEqual({ resumed: false });
  expect((await models.Message.findOne(target).lean())?.attachments ?? []).toHaveLength(0);
});
