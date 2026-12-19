import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { FileContext, FileSources, isForcedTemporaryRetention } from 'librechat-data-provider';
import type { AppConfig, createMethods } from '@librechat/data-schemas';
import type { TFile } from 'librechat-data-provider';
import type { Request } from 'express';
import type { StoredUploadCleanup } from './files/orphan';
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
    requirePrivate?: boolean;
    beforeWrite: (filepath: string) => Promise<void>;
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
    'getCVExportTarget' | 'appendCVExport' | 'updateFile' | 'createFile' | 'releaseFileProvision'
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
    // Firebase and CDN URLs can grant access without LibreChat authorization. S3 bucket
    // policy is not verified here either. Fail closed until privacy is enforceable.
    if (source !== FileSources.local && source !== FileSources.azure_blob) {
      throw new Error('CV attachments require private local or Azure storage');
    }
    const strategy = deps.getStrategyFunctions(source);
    if (!strategy.saveBuffer || !strategy.deleteFile)
      throw new Error('Unsupported CV file storage');
    const buffer = await generate();
    const file_id = randomUUID();
    const filename = `document.${format}`;
    const context = FileContext.cv_export;
    const file = {
      file_id,
      filename,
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
    const claim = { file_id, userId: user, tenantId, token: randomUUID() };
    try {
      const filepath = await strategy.saveBuffer({
        userId: user,
        tenantId,
        buffer,
        fileName: `${file_id}__${filename}`,
        basePath: 'uploads',
        requirePrivate: true,
        beforeWrite: async (plannedPath) => {
          // Publish the expiry and provisioning claim atomically before any bytes.
          // The claim remains if the process dies; elapsed time cannot fence a storage write.
          const record = await deps.db.createFile(
            {
              ...file,
              filepath: plannedPath,
              ...getStorageMetadata({ filepath: plannedPath, source }),
              tenantId,
              user: new Types.ObjectId(user),
              usage: 1,
              status: 'pending',
              storageOperations: { provisioning: [claim.token] },
              expiredAt: new Date(Date.now() + 60 * 60 * 1000),
            },
            true,
          );
          if (!record) throw new Error('CV file record not saved');
        },
      });
      if (!filepath) throw new Error('CV file upload did not return a path');
      const ready = await deps.db.updateFile(
        { file_id, filepath, status: 'ready' },
        {
          user: new Types.ObjectId(user),
          tenantId: tenantId ?? null,
          status: 'pending',
          'storageOperations.provisioning': claim.token,
        },
      );
      if (!ready) throw new Error('CV file could not be finalized');
      const attachment = { ...file, filepath, messageId: target.messageId, toolCallId: '' };
      if (!(await deps.db.appendCVExport(scope, attachment, holder))) return null;
      return { ...attachment, object: 'file', embedded: false, usage: 1 };
    } finally {
      // Release only after the storage operation settles and the attachment attempt completes.
      await deps.db.releaseFileProvision(claim);
    }
  };
}
