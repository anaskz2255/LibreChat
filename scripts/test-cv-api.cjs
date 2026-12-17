const assert = require('node:assert/strict');
const test = require('node:test');
const { cvCatalog, cvHandler } = require('@librechat/api');

const handler = cvHandler(process.cwd());
async function invoke(body, user = { id: 'sample' }, route = handler) {
  const response = {
    status: 200,
    set() {
      return this;
    },
    sendStatus(status) {
      this.status = status;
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
  await route({ body, user }, response);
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
  async () => {
    process.env.CV_ENABLE_PYTHON = 'true';
    const code = `import os, resource
assert os.getuid() == 65534
assert 'PIROUTER_API_KEY' not in os.environ
assert resource.getrlimit(resource.RLIMIT_AS)[1] == 384 * 1024**2
assert resource.getrlimit(resource.RLIMIT_NPROC)[1] == 1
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
