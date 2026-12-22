import { cvExportIssues } from './cvExport';

describe('cvExportIssues', () => {
  it('does not count a terminal Unicode line separator as an extra line', () => {
    const draft = `${'x\n'.repeat(2499)}y\u0085`;

    expect(cvExportIssues(draft)).not.toContainEqual({ line: 2501, reason: 'lines' });
  });

  it('still rejects drafts over the line limit', () => {
    const draft = `${'x\n'.repeat(2500)}y`;

    expect(cvExportIssues(draft)).toContainEqual({ line: 2501, reason: 'lines' });
  });
});
