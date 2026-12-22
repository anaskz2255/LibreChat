const { PassThrough } = require('node:stream');
const { askSilentQuestion } = require('../helpers');
const { readOwnerPassword } = require('../owner-password');

test.each(['', 'too short', ' '.repeat(20)])('rejects weak owner passwords', async (password) => {
  const prompt = jest.fn().mockResolvedValue(password);
  await expect(readOwnerPassword(prompt)).rejects.toThrow('at least 16');
  expect(prompt).toHaveBeenCalledTimes(1);
});

test('requires confirmation and never includes the password in an error', async () => {
  const password = 'synthetic password fixture';
  const prompt = jest.fn().mockResolvedValueOnce(password).mockResolvedValueOnce('different');
  await expect(readOwnerPassword(prompt)).rejects.toThrow(/^Passwords do not match\.$/);
});

test('reads a confirmed password without echoing terminal input', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  output.isTTY = true;
  let displayed = '';
  output.on('data', (value) => {
    displayed += value.toString();
  });
  const password = 'synthetic password fixture';
  const result = readOwnerPassword((question) => {
    const answer = askSilentQuestion(question, input, output);
    setImmediate(() => input.write(password + '\n'));
    return answer;
  });
  await expect(result).resolves.toBe(password);
  expect(displayed).toContain('Confirm password:');
  expect(displayed).not.toContain(password);
});
