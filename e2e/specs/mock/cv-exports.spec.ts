import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { getE2EUser } from '../../setup/user';
import {
  seedConversations,
  seedMessages,
  deleteMessagesByConversation,
  deleteConversations,
} from './db';

test('approved document exports download from the same reply after reload', async ({ page }) => {
  test.skip(process.env.CV_E2E !== 'true', 'Requires the CV workflow Python dependencies');
  await page.setViewportSize({ width: 390, height: 844 });
  const conversationId = randomUUID();
  const messageId = randomUUID();
  const { email } = getE2EUser();
  await seedConversations(email, [
    { conversationId, title: 'CV export fixture', updatedAt: new Date() },
  ]);
  await seedMessages(email, conversationId, [
    {
      messageId,
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      sender: 'Assistant',
      model: 'mock-model-a',
      text: 'Completed reply for the export fixture.',
      isCreatedByUser: false,
    },
  ]);
  try {
    await page.goto(`/c/${conversationId}`);
    await page.getByRole('button', { name: 'CV & documents' }).click();
    const workspace = page.getByRole('dialog', { name: 'CV & documents' });
    await expect(
      workspace.getByRole('checkbox', { name: 'Attach to the latest reply in this chat' }),
    ).toBeChecked();
    await expect(workspace.getByRole('button', { name: 'Create PDF' })).toBeDisabled();
    let finishUpload!: () => void;
    const hold = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });
    await page.route('**/api/cv', async (route) => {
      if (
        route.request().method() === 'POST' &&
        route.request().postDataJSON().action === 'extract'
      ) {
        await hold;
      }
      await route.continue();
    });
    const upload = page.waitForRequest(
      (request) => request.url().endsWith('/api/cv') && request.method() === 'POST',
    );
    await workspace.locator('input[type="file"]').setInputFiles({
      name: 'wide.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(Array(11).fill('cell').join(',')),
    });
    await upload;
    await workspace.getByRole('button', { name: 'Close' }).click();
    const catalog = page.waitForResponse(
      (response) => response.url().endsWith('/api/cv') && response.request().method() === 'GET',
    );
    await page.getByRole('button', { name: 'CV & documents' }).click();
    await (await catalog).finished();
    await expect(workspace.getByRole('textbox', { name: 'Editable draft' })).toBeDisabled();
    finishUpload();
    await expect(workspace.getByRole('status')).toContainText('Line 1: reduce to 10 cells');
    await expect(workspace.getByRole('checkbox', { name: /approve this draft/ })).toBeDisabled();
    await expect(workspace.getByRole('button', { name: 'Create DOCX' })).toBeDisabled();
    await workspace
      .getByRole('textbox', { name: 'Editable draft' })
      .fill('# Sample CV\nExperience\n- Approved document test');
    await workspace.getByRole('checkbox', { name: /approve this draft/ }).check();
    for (const format of ['PDF', 'DOCX']) {
      await workspace.getByRole('button', { name: `Create ${format}` }).click();
      await expect(workspace.getByRole('status')).toHaveText(/Saved to the reply/);
    }
    await workspace.getByRole('button', { name: 'Close' }).click();
    const files = page.getByTestId('cv-message-attachments');
    await expect(files.getByText('document.pdf')).toBeVisible();
    await expect(files.getByText('document.docx')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Completed reply for the export fixture.')).toBeVisible();
    for (const [filename, header] of [
      ['document.pdf', '%PDF-'],
      ['document.docx', 'PK\x03\x04'],
    ]) {
      await files.getByText(filename, { exact: true }).click();
      const preview = page.getByRole('dialog');
      const download = page.waitForEvent('download');
      await preview.getByRole('button', { name: new RegExp(`Download.*${filename}`, 'i') }).click();
      const saved = await download;
      expect(saved.suggestedFilename()).toBe(filename);
      const path = await saved.path();
      expect((await readFile(path)).subarray(0, header.length).toString()).toBe(header);
      await page.keyboard.press('Escape');
    }
  } finally {
    await deleteMessagesByConversation([conversationId]);
    await deleteConversations([conversationId]);
  }
});
