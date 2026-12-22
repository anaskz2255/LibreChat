import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPiRouter } from './check-pirouter.mjs';

const data = ['openai/gpt-6.2-astra', 'openai/gpt-6.2-sol'].map((id) => ({ id }));
const secret = 'synthetic-secret';

test('public check does not request inference or send the key', async () => {
  let calls = 0;
  const result = await checkPiRouter({
    secret,
    report: () => {},
    fetchImpl: async (url, opts) => {
      calls++;
      assert.equal(url, 'https://api.pirouter.ai/v1/models');
      assert.equal(opts.headers, undefined);
      return Response.json({ data });
    },
  });
  assert.equal(result, true);
  assert.equal(calls, 1);
});

test('live smoke verifies auth rejection and both streams, suppressing provider output', async () => {
  const messages = [];
  const requests = [];
  const result = await checkPiRouter({
    secret,
    live: true,
    report: (message) => messages.push(message),
    fetchImpl: async (url, opts) => {
      assert.equal(opts.redirect, 'error');
      if (url.endsWith('/models')) return Response.json({ data });
      const { model, stream } = JSON.parse(opts.body);
      assert.equal(stream, true);
      if (opts.headers.Authorization === 'Bearer invalid-diagnostic-key') {
        return new Response(secret, { status: 401 });
      }
      assert.equal(opts.headers.Authorization, 'Bearer ' + secret);
      requests.push(model);
      return new Response(
        'data: ' +
          JSON.stringify({ choices: [{ delta: { content: secret } }] }) +
          '\n\ndata: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    },
  });
  assert.equal(result, true);
  assert.deepEqual(
    requests,
    data.map(({ id }) => id),
  );
  assert.equal(messages.join('\n').includes(secret), false);
});

test('missing key blocks live requests and upstream failures do not disclose payloads', async () => {
  const messages = [];
  assert.equal(
    await checkPiRouter({
      live: true,
      report: (line) => messages.push(line),
      fetchImpl: () => {
        throw new Error('must not fetch');
      },
    }),
    false,
  );
  assert.equal(
    await checkPiRouter({
      secret,
      report: (line) => messages.push(line),
      fetchImpl: () => {
        throw new Error(secret);
      },
    }),
    false,
  );
  assert.match(messages[0], /required/);
  assert.ok(!messages.join(' ').includes(secret));
});
