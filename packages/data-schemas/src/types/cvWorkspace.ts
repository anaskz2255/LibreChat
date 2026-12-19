/** CV workspace data is private to the account and is not selected with normal user reads. */
export type CVWorkspaceDraft = {
  text: string;
  page: 'A4' | 'Letter';
  template: string;
};

export type CVWorkspaceSnapshot = {
  draft: CVWorkspaceDraft;
  source: string;
  job: string;
};

export type CVWorkspaceData = CVWorkspaceSnapshot & {
  versions: CVWorkspaceSnapshot[];
};

export type CVWorkspaceRecord = CVWorkspaceData & {
  revision: number;
  updatedAt: Date;
};
