const assert = require('node:assert/strict');
const test = require('node:test');
const { cvCatalog, cvHandler } = require('@librechat/api');

const endpoints = {
  custom: [
    {
      name: 'PiRouter',
      baseURL: 'https://api.pirouter.ai/v1',
      apiKey: '${PIROUTER_API_KEY}',
      models: { default: ['openai/gpt-6.2-astra', 'openai/gpt-6.2-sol'] },
    },
    {
      name: 'Cerebras',
      baseURL: 'https://api.cerebras.ai/v1',
      apiKey: '${CEREBRAS_API_KEY}',
      models: { default: ['gpt-oss-120b', 'inkling-2-small', 'qwen-3.8-27b'] },
    },
  ],
};
const accounting = {
  getValueKey: () => undefined,
  getMultiplier: () => 1,
  reserveBalance: async () => ({ reserved: true }),
  renewBalanceReservation: async () => {},
  releaseBalanceReservation: async () => {},
  logViolation: async () => {},
  createTransaction: async () => {},
};
const handler = cvHandler(process.cwd(), undefined, accounting);
async function invoke(body, user = { id: 'sample' }, route = handler, config = { endpoints }) {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set() {
      return this;
    },
    sendStatus(status) {
      this.statusCode = status;
    },
    json(data) {
      this.data = data;
    },
    attachment(name) {
      this.name = name;
      return this;
    },
    send(buffer) {
      this.data = buffer;
    },
  };
  await route({ body, user, config }, response);
  response.status = response.statusCode;
  return response;
}
const text = 'Experience\nResponsible for KYC reviews\nSkills\nExcel';
const job = 'KYC AML Excel';
const assist = { action: 'assist', source: text, text, job, skill: 1, model: 'Both' };

test('catalog and job evidence', async () => {
  const { data } = await invoke({}, {}, cvCatalog);
  assert.equal(new Set(data.skills.map((c) => c.name)).size, 30);
  assert.equal(data.templates.length, 10);
  for (const card of data.skills) {
    for (const field of ['instruction', 'inputs', 'output', 'validation', 'example']) {
      assert.ok(card[field].length > 0);
    }
  }
  const result = await invoke({ action: 'analyse', text, job });
  assert.deepEqual(result.data.missing, ['aml']);
  assert.equal(result.data.coverage, 67);
  assert.deepEqual(result.data.sections, ['education']);
  assert.equal(result.data.weak.length, 1);
});

test('reject anonymous, invalid, unapproved and disabled actions', async () => {
  delete process.env.CV_ENABLE_PYTHON;
  delete process.env.PIROUTER_API_KEY;
  assert.equal((await invoke(assist, null)).status, 401);
  assert.equal((await invoke(assist)).status, 503);
  assert.equal((await invoke({ ...assist, model: 'invalid' })).status, 400);
  assert.equal((await invoke({ action: 'python', code: 'print(text)', text })).status, 403);
  assert.equal(
    (
      await invoke({
        action: 'export',
        text,
        template: 'Banking',
        page: 'A4',
        approved: false,
        format: 'pdf',
      })
    ).status,
    400,
  );
});

test('Astra and Sol isolated; review requires both calls and original evidence', async (t) => {
  process.env.PIROUTER_API_KEY = 'synthetic';
  const requests = [];
  let fail = false;
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.pirouter.ai/v1/chat/completions');
    assert.equal(opts.headers.Authorization, 'Bearer synthetic');
    const body = JSON.parse(opts.body);
    requests.push(body);
    if (fail && body.model.endsWith('sol')) {
      return new Response(null, { status: 429 });
    }
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: body.model } }],
    });
  });
  for (const model of ['Astra', 'Sol']) {
    const { data } = await invoke({ ...assist, model });
    assert.equal(data.draft, `openai/gpt-6.2-${model.toLowerCase()}`);
    assert.equal(data.review, undefined);
  }
  const result = await invoke(assist);
  assert.equal(requests.length, 4);
  assert.equal(result.data.review, 'openai/gpt-6.2-sol');
  const review = JSON.parse(requests[3].messages[1].content);
  assert.equal(review.source, text);
  assert.equal(review.proposal, 'openai/gpt-6.2-astra');
  fail = true;
  const failure = await invoke(assist);
  assert.equal(failure.status, 502);
  assert.equal(failure.data, undefined);
});

test('real document response and extraction through worker', async () => {
  for (const format of ['pdf', 'docx']) {
    const response = await invoke({
      action: 'export',
      text,
      template: 'Executive',
      page: 'A4',
      approved: true,
      format,
    });
    assert.equal(response.name, `document.${format}`);
    const result = await invoke({
      action: 'extract',
      kind: format,
      data: response.data.toString('base64'),
    });
    assert.match(result.data.text, /KYC reviews/);
  }
});

test(
  'isolated Python transforms data and returns a chart',
  { skip: process.env.TEST_CV_DOCKER !== 'true' },
  async (t) => {
    process.env.CV_ENABLE_PYTHON = 'true';
    const server = require('./cv-worker.cjs').worker('python');
    const socket = '/tmp/cv-python-' + process.pid + '.sock';
    await new Promise((resolve) => server.listen(socket, resolve));
    process.env.CV_INTERPRETER_SOCKET = socket;
    t.after(() => {
      server.close();
      delete process.env.CV_INTERPRETER_SOCKET;
      delete process.env.CV_ENABLE_PYTHON;
    });
    const code = `import os, resource
assert os.getuid() == 65534
assert 'PIROUTER_API_KEY' not in os.environ
assert resource.getrlimit(resource.RLIMIT_AS)[1] == 384 * 1024**2
assert resource.getrlimit(resource.RLIMIT_NPROC)[1] == 1
from pathlib import Path
cgroup = Path('/sys/fs/cgroup')
if (cgroup / 'cgroup.controllers').exists():
    assert int((cgroup / 'memory.max').read_text()) <= 512 * 1024**2
    assert int((cgroup / 'pids.max').read_text()) <= 32
import matplotlib.pyplot as plt
values = list(map(int, text.split(',')))
print(sum(values))
plt.plot(values)
plt.savefig('chart.png')`;
    const result = await invoke({ action: 'python', code, text: '1,2,3' });
    assert.equal(result.status, 200);
    assert.equal(result.data.result.trim(), '6');
    assert.equal(Buffer.from(result.data.chart, 'base64').subarray(1, 4).toString(), 'PNG');
  },
);

test('Cerebras uses its own backend key and approved output exports to PDF and DOCX', async (t) => {
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.cerebras.ai/v1/chat/completions');
    assert.equal(opts.headers.Authorization, 'Bearer synthetic-cerebras');
    const body = JSON.parse(opts.body);
    assert.equal(body.stream, false);
    assert.equal(body.model, 'gpt-oss-120b');
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '# Experience\n- KYC reviews' } }],
    });
  });
  const previous = process.env.CEREBRAS_API_KEY;
  delete process.env.CEREBRAS_API_KEY;
  t.after(() => {
    if (previous === undefined) {
      delete process.env.CEREBRAS_API_KEY;
    } else {
      process.env.CEREBRAS_API_KEY = previous;
    }
  });
  const request = { ...assist, model: 'Cerebras:gpt-oss-120b' };
  assert.equal((await invoke(request)).status, 503);
  process.env.CEREBRAS_API_KEY = 'synthetic-cerebras';
  assert.equal((await invoke({ ...request, model: 'Cerebras:unknown' })).status, 400);
  const catalog = (await invoke({}, {}, cvCatalog)).data;
  assert.deepEqual(catalog.cerebrasModels, ['gpt-oss-120b', 'inkling-2-small', 'qwen-3.8-27b']);
  assert.ok(!JSON.stringify(catalog).includes('synthetic-cerebras'));

  const result = await invoke(request);
  assert.equal(result.status, 200);
  for (const format of ['pdf', 'docx']) {
    const exportResult = await invoke({
      action: 'export',
      text: result.data.draft,
      template: 'Executive',
      page: 'A4',
      approved: true,
      format,
    });
    assert.equal(exportResult.name, `document.${format}`);
    const extraction = await invoke({
      action: 'extract',
      kind: format,
      data: exportResult.data.toString('base64'),
    });
    assert.match(extraction.data.text, /KYC reviews/);
  }
});

test('requires configured endpoint, model and destination even when a server key exists', async (t) => {
  process.env.PIROUTER_API_KEY = 'synthetic';
  const upstream = t.mock.method(global, 'fetch', async () => {
    throw new Error('unexpected call');
  });
  const [pi] = endpoints.custom;
  for (const config of [
    {},
    { endpoints: { custom: [] } },
    { endpoints, modelSpecs: { enforce: true } },
    { endpoints: { custom: [{ ...pi, baseURL: 'https://example.invalid/v1' }] } },
    { endpoints: { custom: [{ ...pi, models: { default: ['openai/gpt-6.2-astra'] } }] } },
  ]) {
    assert.equal((await invoke(assist, { id: 'sample' }, handler, config)).status, 403);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('reserves both token budgets, accounts usage and blocks the next call for the same user', async (t) => {
  process.env.PIROUTER_API_KEY = 'synthetic';
  let blocked = false;
  const reserves = [],
    releases = [],
    charges = [];
  const limited = cvHandler(process.cwd(), undefined, {
    ...accounting,
    reserveBalance: async (entry) => {
      reserves.push(entry);
      return { reserved: !blocked || entry.amount !== 6000, balance: 0 };
    },
    releaseBalanceReservation: async (entry) => releases.push(entry),
    createTransaction: async (entry) => charges.push(entry),
  });
  const upstream = t.mock.method(global, 'fetch', async () =>
    Response.json({
      usage: { prompt_tokens: 21, completion_tokens: 7 },
      choices: [{ finish_reason: 'stop', message: { content: 'draft' } }],
    }),
  );
  const config = { endpoints, balance: { enabled: true } };
  const single = { ...assist, model: 'Astra' };
  assert.equal((await invoke(single, { id: 'sample' }, limited, config)).status, 200);
  blocked = true;
  assert.equal((await invoke(single, { id: 'sample' }, limited, config)).status, 402);
  assert.equal(upstream.mock.callCount(), 1);
  assert.deepEqual(
    reserves.map((x) => x.user),
    Array(4).fill('sample'),
  );
  assert.equal(releases.length, 3);
  assert.deepEqual(
    charges.map((x) => [x.user, x.tokenType, x.rawAmount]),
    [
      ['sample', 'prompt', -21],
      ['sample', 'completion', -7],
    ],
  );
});

test('rejects incompatible lines before rendering or attaching either format', async () => {
  for (const format of ['pdf', 'docx']) {
    const bad = Array(11).fill('cell').join('\t');
    const result = await invoke({
      action: 'export',
      text: 'Heading\n' + bad,
      template: 'Banking',
      page: 'A4',
      approved: true,
      format,
    });
    assert.equal(result.status, 422);
    assert.deepEqual(result.data.issues, [{ line: 2, reason: 'columns' }]);
  }
});

test('normalizes long whitespace and prefixed CV headings within individual lines', async () => {
  const result = await invoke({
    action: 'analyse',
    text: ' '.repeat(30000) + 'x\n # Work Experience:\n Education\nTechnical Skills',
    job,
  });
  assert.deepEqual(result.data.sections, []);
});

test('matches Python line counts at the Unicode newline boundary', () => {
  const { cvExportIssues } = require('librechat-data-provider');
  const text = 'line\u0085'.repeat(2500);
  assert.deepEqual(cvExportIssues(text), []);
  assert.deepEqual(cvExportIssues(text + 'extra'), [{ line: 2501, reason: 'lines' }]);
});

test('applies custom endpoint rates to reservations and charges and forwards transaction settings', async (t) => {
  process.env.CEREBRAS_API_KEY = 'synthetic';
  const rates = [],
    charges = [];
  const limited = cvHandler(process.cwd(), undefined, {
    ...accounting,
    getMultiplier: (params) => {
      rates.push(params.endpointTokenConfig);
      return params.endpointTokenConfig?.[params.model]?.[params.tokenType] ?? 1;
    },
    reserveBalance: async ({ amount }) => ({ reserved: amount === 0, balance: 0 }),
    createTransaction: async (tx) => charges.push(tx),
  });
  t.mock.method(global, 'fetch', async () =>
    Response.json({
      usage: { prompt_tokens: 3, completion_tokens: 4 },
      choices: [{ finish_reason: 'stop', message: { content: 'draft' } }],
    }),
  );
  const tokenConfig = { 'gpt-oss-120b': { prompt: 0, completion: 0 } };
  const config = {
    endpoints: { custom: [{ ...endpoints.custom[1], tokenConfig }] },
    balance: { enabled: true },
    transactions: { enabled: false },
  };
  const request = { ...assist, model: 'Cerebras:gpt-oss-120b' };
  assert.equal((await invoke(request, undefined, limited, config)).status, 200);
  assert.deepEqual(rates, [tokenConfig, tokenConfig]);
  assert.deepEqual(
    charges.map((tx) => tx.endpointTokenConfig),
    [tokenConfig, tokenConfig],
  );
  assert.equal(charges[0].transactions.enabled, true);
  config.balance.enabled = false;
  assert.equal((await invoke(request, undefined, limited, config)).status, 200);
  assert.equal(charges[2].transactions.enabled, false);
});

test('document socket round trips both formats and never accepts interpreter requests', async (t) => {
  const server = require('./cv-worker.cjs').worker('documents');
  const socket = '/tmp/cv-docs-' + process.pid + '.sock';
  await new Promise((resolve) => server.listen(socket, resolve));
  t.after(() => {
    server.close();
    delete process.env.CV_DOCUMENT_SOCKET;
    delete process.env.CV_INTERPRETER_SOCKET;
    delete process.env.CV_ENABLE_PYTHON;
  });
  process.env.CV_DOCUMENT_SOCKET = socket;
  process.env.CV_ENABLE_PYTHON = 'true';
  const request = { action: 'python', code: 'print(text)', text };
  assert.equal((await invoke(request)).status, 403);
  process.env.CV_INTERPRETER_SOCKET = socket;
  assert.notEqual((await invoke(request)).status, 200);
  const rejected = await invoke({
    action: 'export',
    text: 'السيرة الذاتية',
    template: 'Executive',
    page: 'A4',
    approved: true,
    format: 'pdf',
  });
  assert.equal(rejected.status, 422);
  assert.deepEqual(rejected.data, { error: 'pdf_text' });
  for (const format of ['pdf', 'docx']) {
    const result = await invoke({
      action: 'export',
      text,
      template: 'Executive',
      page: 'Letter',
      approved: true,
      format,
    });
    assert.equal(result.status, 200);
    const extracted = await invoke({
      action: 'extract',
      kind: format,
      data: result.data.toString('base64'),
    });
    assert.match(extracted.data.text, /KYC reviews/);
  }
});

test('one account cannot take both document worker slots', async (t) => {
  const http = require('node:http');
  const { once } = require('node:events');
  const server = require('./cv-worker.cjs').worker('documents');
  const socket = '/tmp/cv-fair-' + process.pid + '.sock';
  server.listen(socket);
  await once(server, 'listening');
  t.after(() => server.close());
  const options = (user) => ({
    socketPath: socket,
    path: '/',
    method: 'POST',
    headers: { 'x-cv-user': user, 'transfer-encoding': 'chunked' },
  });
  const admitted = once(server, 'request');
  const first = http.request(options('user-one'));
  first.on('error', () => {});
  t.after(() => first.destroy());
  first.flushHeaders();
  await admitted;
  const extract = (user) =>
    new Promise((resolve, reject) => {
      const req = http.request(options(user), (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end(
        JSON.stringify({
          action: 'extract',
          kind: 'txt',
          data: Buffer.from('another CV').toString('base64'),
        }),
      );
    });
  assert.equal(await extract('user-one'), 429);
  assert.equal(await extract('user-two'), 200);
  first.destroy();
});
