// Opt in: this probes live inference and may consume provider quota.
const models = ['gpt-oss-120b', 'inkling-2-small', 'qwen-3.8-27b'];
const base = 'https://api.cerebras.ai';
const key = process.env.CEREBRAS_API_KEY;
const live = process.argv.includes('--live');

async function request(path, opts = {}) {
  const response = await fetch(base + path, {
    ...opts,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response;
}

try {
  if (live && !key) {
    throw new Error('CEREBRAS_API_KEY is not set');
  }
  const authorization = { Authorization: `Bearer ${key}` };
  const path = live ? '/v1/models' : '/public/v1/models';
  const list = await request(path, live ? { headers: authorization } : {});
  const available = new Set((await list.json()).data.map(({ id }) => id));
  for (const model of models) {
    if (!available.has(model)) {
      console.log(`${model}: not listed`);
      process.exitCode = 1;
      continue;
    }
    console.log(`${model}: listed`);
    if (!live) {
      continue;
    }
    for (const stream of [false, true]) {
      const kind = stream ? 'direct streaming' : 'non-streaming';
      try {
        const response = await request('/v1/chat/completions', {
          method: 'POST',
          headers: { ...authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream,
            max_completion_tokens: 256,
            messages: [{ role: 'user', content: 'Reply with the word ready.' }],
          }),
        });
        if (stream) {
          const type = response.headers.get('content-type');
          const body = await response.text();
          if (
            !type?.includes('text/event-stream') ||
            !body.includes('data: [DONE]') ||
            !body.split('\n').some((line) => {
              if (!line.startsWith('data: ') || line.trim() === 'data: [DONE]') return false;
              return !!JSON.parse(line.slice(6)).choices?.[0]?.delta?.content;
            })
          ) {
            throw new Error('Expected SSE completion');
          }
        } else if (!(await response.json()).choices?.[0]?.message?.content?.trim()) {
          throw new Error('Expected text completion');
        }
        console.log(`${model}: ${kind} passed`);
      } catch (error) {
        console.error(
          `${model}: ${kind} failed${/^HTTP \d+$/.test(error.message) ? ` (${error.message})` : ''}`,
        );
        process.exitCode = 1;
      }
    }
  }
} catch (error) {
  console.error(
    /^(HTTP \d+|CEREBRAS_API_KEY is not set)$/.test(error.message)
      ? error.message
      : 'Cerebras catalog verification failed',
  );
  process.exitCode = 1;
}
