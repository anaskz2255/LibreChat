/** Validate the normalized draft before approval and before invoking the document worker. */
export function cvExportIssues(draft: string) {
  // Match Python str.splitlines(), including spreadsheet cells containing Unicode separators.
  // eslint-disable-next-line no-control-regex -- These characters are Python line separators.
  const lines = draft.trim().split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines[lines.length - 1] === '') lines.pop();
  const issues: { line: number; reason: 'columns' | 'cell' | 'lines' }[] = [];
  if (lines.length > 2500) issues.push({ line: 2501, reason: 'lines' });
  lines.forEach((line, index) => {
    if (!line.includes('\t')) return;
    const cells = line.split('\t');
    if (cells.length > 10) issues.push({ line: index + 1, reason: 'columns' });
    if (cells.some((cell) => [...cell].length > 300))
      issues.push({ line: index + 1, reason: 'cell' });
  });
  return issues;
}
