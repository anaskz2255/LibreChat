import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { logger } from '@librechat/data-schemas';
import { FileContext, isForcedTemporaryRetention } from 'librechat-data-provider';
import type { AppConfig, createMethods } from '@librechat/data-schemas';
import type { FileSources, TFile } from 'librechat-data-provider';
import type { Request } from 'express';
import type { StoredUploadCleanup } from './files/orphan';
import { createRecordExists, withStoredUploadCleanup } from './files/orphan';
import { getStorageMetadata } from './storage/metadata';

type ExportTarget = { conversationId: string; messageId: string };
type Format = 'pdf' | 'docx';
type Strategy = {
  saveBuffer?: (input: {
    userId: string;
    tenantId?: string;
    buffer: Buffer;
    fileName: string;
    basePath: string;
  }) => Promise<string>;
  deleteFile?: ReturnType<StoredUploadCleanup['resolveDeleteFile']>;
};

export type CVExportPublisher = (
  req: Request,
  user: string,
  target: ExportTarget,
  format: Format,
  generate: () => Promise<Buffer>,
) => Promise<(TFile & { messageId: string; toolCallId: string }) | null>;

export function createCVExportPublisher(deps: {
  db: Pick<
    ReturnType<typeof createMethods>,
    'getCVExportTarget' | 'appendCVExport' | 'findFileById' | 'createFile'
  >;
  getFileStrategy: (config: AppConfig) => FileSources;
  getStrategyFunctions: (source: FileSources) => Strategy;
}): CVExportPublisher {
  return async (req, user, target, format, generate) => {
    const config = (req as Request & { config?: AppConfig }).config;
    if (!config || isForcedTemporaryRetention(config.interfaceConfig?.retentionMode)) return null;
    const tenantId =
      req.user && 'tenantId' in req.user && typeof req.user.tenantId === 'string'
        ? req.user.tenantId
        : undefined;
    const scope = { ...target, user, tenantId };
    const holder = await deps.db.getCVExportTarget(scope);
    if (!holder) return null;
    const source = deps.getFileStrategy(config);
    const strategy = deps.getStrategyFunctions(source);
    if (!strategy.saveBuffer || !strategy.deleteFile)
      throw new Error('Unsupported CV file storage');
    const buffer = await generate();
    const file_id = randomUUID();
    const filename = `document.${format}`;
    const filepath = await strategy.saveBuffer({
      userId: user,
      tenantId,
      buffer,
      fileName: `${file_id}__${filename}`,
      basePath: 'uploads',
    });
    const storageMetadata = getStorageMetadata({ filepath, source });
    const context = FileContext.cv_export;
    const file = {
      file_id,
      filename,
      filepath,
      source,
      context,
      user,
      conversationId: target.conversationId,
      bytes: buffer.length,
      type:
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    await withStoredUploadCleanup(
      {
        stored: { ...file, ...storageMetadata, tenantId },
        resolveDeleteFile: () => strategy.deleteFile,
        recordExists: createRecordExists(deps.db.findFileById),
        req: { user: { id: user, tenantId } },
        logger,
      },
      async () => {
        // A file whose publication is interrupted remains eligible for the storage sweep.
        const record = await deps.db.createFile(
          {
            ...file,
            ...storageMetadata,
            tenantId,
            user: new Types.ObjectId(user),
            usage: 1,
            expiredAt: new Date(Date.now() + 60 * 60 * 1000),
          },
          true,
        );
        if (!record) throw new Error('CV file record not saved');
      },
    );
    const attachment = { ...file, messageId: target.messageId, toolCallId: '' };
    if (!(await deps.db.appendCVExport(scope, attachment, holder))) return null;
    return { ...attachment, object: 'file', embedded: false, usage: 1 };
  };
}
