import type { Model } from 'mongoose';
import type { CVWorkspaceData, CVWorkspaceRecord } from '~/types/cvWorkspace';
import type { IUser } from '~/types';
import { tenantPartitionFilter } from '~/models/plugins/tenantIsolation';

export type CVWorkspaceMethods = {
  getCVWorkspace(userId: string): Promise<CVWorkspaceRecord | null>;
  saveCVWorkspace(
    userId: string,
    revision: number,
    data: CVWorkspaceData,
  ): Promise<CVWorkspaceRecord | null>;
};

/** All operations bind both the authenticated owner and the active tenant partition. */
export function createCVWorkspaceMethods(mongoose: typeof import('mongoose')): CVWorkspaceMethods {
  const userModel = () => mongoose.models.User as Model<IUser>;

  async function getCVWorkspace(userId: string): Promise<CVWorkspaceRecord | null> {
    const user = await userModel()
      .findOne({ _id: userId, ...tenantPartitionFilter('getCVWorkspace') })
      .select('+cvWorkspace')
      .lean<Pick<IUser, 'cvWorkspace'>>();
    return user?.cvWorkspace ?? null;
  }

  /** Compare-and-swap avoids silently overwriting another tab or device. Null is a conflict,
   * missing user or account deletion; no stale write may recreate a deleted account. */
  async function saveCVWorkspace(
    userId: string,
    revision: number,
    data: CVWorkspaceData,
  ): Promise<CVWorkspaceRecord | null> {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
      throw new TypeError('Invalid CV workspace revision');
    }
    const versionPredicate =
      revision === 0 ? { cvWorkspace: { $exists: false } } : { 'cvWorkspace.revision': revision };
    const user = await userModel()
      .findOneAndUpdate(
        {
          _id: userId,
          ...tenantPartitionFilter('saveCVWorkspace'),
          agentTriggerDeletionStartedAt: { $exists: false },
          ...versionPredicate,
        },
        {
          $set: { cvWorkspace: { ...data, revision: revision + 1, updatedAt: new Date() } },
        },
        { new: true, runValidators: true, timestamps: false },
      )
      .select('+cvWorkspace')
      .lean<Pick<IUser, 'cvWorkspace'>>();
    return user?.cvWorkspace ?? null;
  }

  return { getCVWorkspace, saveCVWorkspace };
}
