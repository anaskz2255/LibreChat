/** Explicit live probe; synthetic inputs only. Never print HTTP bodies on errors. */
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const endpoint = yaml.load(
  readFileSync(new URL('../config/pirouter.yaml', import.meta.url), 'utf8'),
).endpoints.custom[0];
const baseURL = 'https://api.pirouter.ai/v1';
const models = ['openai/gpt-6.2-astra', 'openai/gpt-6.2-sol'];

async function probe(fetchImpl, path, options, expected) {
  const response = await fetchImpl(baseURL + path, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!expected.includes(response.status)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(String(response.status));
  }
  return response;
}

export async function checkPiRouter({
  fetchImpl = fetch,
  secret,
  live = false,
  report = console.log,
} = {}) {
  if (
    endpoint.baseURL !== baseURL ||
    endpoint.apiKey !== '${PIROUTER_API_KEY}' ||
    models.some((model) => !endpoint.models.default.includes(model))
  ) {
    report('PiRouter config mismatch');
    return false;
  }
  if (live && !secret?.trim()) {
    report('PIROUTER_API_KEY is required for live checks');
    return false;
  }
  async function check(label, run) {
    try {
      await run();
      report(label + ': passed');
      return true;
    } catch (error) {
      const status = /^[1-5][0-9]{2}$/.test(error?.message ?? '') ? error.message : '';
      report(
        label +
          ': failed' +
          (status ? ' (HTTP ' + status + ')' : ' (network, timeout or invalid response)'),
      );
      return false;
    }
  }
  const catalogOK = await check('Public catalog lists Astra and Sol', async () => {
    const response = await probe(fetchImpl, '/models', {}, [200]);
    const { data } = await response.json();
    assert.ok(models.every((model) => data.some(({ id }) => id === model)));
  });
  if (!catalogOK || !live) return catalogOK;
  function complete(model, key) {
    return {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        max_completion_tokens: 64,
        messages: [{ role: 'user', content: 'Reply with READY.' }],
      }),
    };
  }
  const rejectsInvalid = await check('Authentication rejects a synthetic invalid key', async () => {
    const response = await probe(
      fetchImpl,
      '/chat/completions',
      complete(models[0], 'invalid-diagnostic-key'),
      [401, 403],
    );
    await response.body?.cancel();
  });
  let passed = rejectsInvalid;
  for (const model of models) {
    const streamOK = await check(model + ' authenticated stream', async () => {
      const response = await probe(fetchImpl, '/chat/completions', complete(model, secret), [200]);
      assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/i);
      let size = 0;
      let pending = '';
      let done = false;
      let content = false;
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        size += chunk.length;
        assert.ok(size <= 256 * 1024);
        const lines = (pending + chunk).split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            done = true;
            break;
          }
          const event = JSON.parse(data);
          assert.ok(!event.error);
          content ||= event.choices?.some(
            ({ delta }) => typeof delta?.content === 'string' && delta.content.trim(),
          );
        }
        if (done) break;
      }
      assert.ok(done && content);
    });
    passed = passed && streamOK;
  }
  return passed;
}

async function compare(key) {
  const sample =
    'Applicant: Sample Candidate. Reviewed KYC alerts and escalated exceptions. No other facts supplied.';
  for (const model of models) {
    const cases = [
      [
        'reasoning',
        'If every alert is reviewed and only some are escalated, must every reviewed alert be escalated? Answer Yes or No.',
      ],
      ['stream', 'Reply exactly READY', { stream: true }],
      [
        'json',
        'Return JSON with status set to ready.',
        { response_format: { type: 'json_object' } },
      ],
      [
        'tools',
        'Call lookup for KYC.',
        {
          tools: [
            {
              type: 'function',
              function: {
                name: 'lookup',
                parameters: {
                  type: 'object',
                  properties: { term: { type: 'string' } },
                  required: ['term'],
                },
              },
            },
          ],
          tool_choice: 'required',
        },
      ],
      [
        'long',
        `Read the entire document. ${'Reviewed records. '.repeat(4000)} End marker ORCHID. Print the end marker then a numbered list of 100 distinct job interview questions.`,
        { max_completion_tokens: 5000 },
      ],
      ...[1, 2].map((n) => [
        `CV ${n}`,
        `Rewrite these extracted CV facts as one bullet. Do not invent anything. ${sample}`,
      ]),
    ];
    for (const [name, prompt, options] of cases) {
      const start = performance.now();
      try {
        const res = await fetch(`${endpoint.baseURL}/chat/completions`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(120000),
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            ...options,
          }),
        });
        assert.ok(res.ok);
        let answer;
        if (options?.stream) {
          const raw = await res.text();
          assert.ok(raw.includes('[DONE]'));
          answer = raw
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:') && !line.includes('[DONE]'))
            .map((line) => JSON.parse(line.slice(5)).choices[0]?.delta?.content ?? '')
            .join('');
          assert.equal(answer.trim(), 'READY');
        } else {
          const choice = (await res.json()).choices[0];
          answer = choice.message.content;
          if (name === 'tools') {
            const tool = choice.message.tool_calls[0].function;
            assert.equal(tool.name, 'lookup');
            assert.equal(JSON.parse(tool.arguments).term, 'KYC');
            answer = 'lookup';
          } else {
            assert.equal(choice.finish_reason, 'stop');
            assert.ok(answer.trim());
            if (name === 'json') {
              assert.equal(JSON.parse(answer).status, 'ready');
            }
            if (name === 'reasoning') {
              assert.match(answer, /^no\b/i);
            }
            if (name === 'long') {
              assert.ok(answer.includes('ORCHID') && answer.length > 2500);
            }
          }
        }
        console.log(
          model,
          name,
          Math.round(performance.now() - start),
          'ms',
          answer.length,
          'chars',
        );
      } catch {
        console.error(model, name, 'failed');
        process.exitCode = 1;
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secret = process.env.PIROUTER_API_KEY;
  const compareMode = process.argv.includes('--compare');
  const live = compareMode || process.argv.includes('--live');
  if (!(await checkPiRouter({ secret, live }))) process.exitCode = 1;
  else if (compareMode) await compare(secret);
}
