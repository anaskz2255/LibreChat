const { askSilentQuestion } = require('./helpers');

async function readOwnerPassword(prompt = askSilentQuestion) {
  const password = await prompt('Password (at least 16 characters): ');
  if (password.trim().length < 16) {
    throw new Error('Choose a password with at least 16 characters.');
  }
  if ((await prompt('Confirm password: ')) !== password) {
    throw new Error('Passwords do not match.');
  }
  return password;
}

module.exports = { readOwnerPassword };
