/** Explicit live probe; synthetic inputs only. Never print HTTP bodies on errors. */
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

const endpoint = yaml.load(
  readFileSync(new URL('../config/pirouter.yaml', import.meta.url), 'utf8'),
).endpoints.custom[0];
const catalog = await (await fetch(`${endpoint.baseURL}/models`)).json();
const key = process.env.PIROUTER_API_KEY;
const live = process.argv.includes('--live');
const sample =
  'Applicant: Sample Candidate. Reviewed KYC alerts and escalated exceptions. No other facts supplied.';
for (const model of endpoint.models.default) {
  const entry = catalog.data.find((item) => item.id === model);
  assert.ok(entry, `Missing model: ${model}`);
  console.log(model, 'listed');
  if (!live) {
    continue;
  }
  if (!key) {
    throw new Error('PIROUTER_API_KEY required for live checks');
  }
  const cases = [
    [
      'reasoning',
      'If every alert is reviewed and only some are escalated, must every reviewed alert be escalated? Answer Yes or No.',
    ],
    ['stream', 'Reply exactly READY', { stream: true }],
    ['json', 'Return JSON with status set to ready.', { response_format: { type: 'json_object' } }],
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
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], ...options }),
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
        name.startsWith('CV') ? answer.replaceAll(key, '[redacted]') : '',
      );
    } catch {
      console.error(model, name, 'failed');
      process.exitCode = 1;
    }
  }
}
