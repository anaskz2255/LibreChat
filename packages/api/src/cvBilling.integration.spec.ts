import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createMethods, createModels } from '@librechat/data-schemas';
import type { EModelEndpoint } from 'librechat-data-provider';
import type { Request, Response } from 'express';
import { findMatchingPattern, matchModelName } from './utils/tokens';
import { cvHandler } from './cv';

const sol = 'openai/gpt-6.2-sol';
const cerebras = 'gpt-oss-120b';
const promptTokens = 7;
const completionTokens = 11;

let server: MongoMemoryServer;
let models: ReturnType<typeof createModels>;
let db: ReturnType<typeof createMethods>;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  models = createModels(mongoose);
  db = createMethods(mongoose, {
    findMatchingPattern: (name, values) => findMatchingPattern(name, values) ?? undefined,
    matchModelName: (name, endpoint) =>
      matchModelName(name, endpoint as EModelEndpoint | undefined),
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
});

async function fixture(
  credits: number,
  rates?: { prompt: number; completion: number },
  model = sol,
) {
  const user = new mongoose.Types.ObjectId().toString();
  await models.Balance.create({ user, tokenCredits: credits });
  const readBalance = () =>
    models.Balance.findOne({ user }).select('+reservedCredits +reservations').lean().orFail();
  const reserveBalance = jest.fn(db.reserveBalance);
  const logViolation = jest.fn(async () => {});
  const route = cvHandler(process.cwd(), undefined, { ...db, reserveBalance, logViolation });
  const isCerebras = model === cerebras;
  const req = {
    user: { id: user },
    body: {
      action: 'assist',
      model: isCerebras ? `Cerebras:${model}` : 'Sol',
      skill: 1,
      source: 'Reviewed KYC records.',
      text: 'Reviewed KYC records.',
      job: '',
    },
    config: {
      endpoints: {
        custom: [
          {
            name: isCerebras ? 'Cerebras' : 'PiRouter',
            apiKey: 'synthetic-test-only',
            baseURL: isCerebras ? 'https://api.cerebras.ai/v1' : 'https://api.pirouter.ai/v1',
            models: { default: [model] },
            ...(rates && { tokenConfig: { [model]: { ...rates, context: 100000 } } }),
          },
        ],
      },
      balance: { enabled: true },
    },
  } as unknown as Request;
  const json = jest.fn();
  const sendStatus = jest.fn();
  const res = { set: jest.fn(), json, sendStatus } as unknown as Response;
  const transactions = () => models.Transaction.find({ user, context: 'cv_assist' }).lean();
  return {
    run: () => route(req, res, jest.fn()),
    json,
    sendStatus,
    reserveBalance,
    readBalance,
    transactions,
    logViolation,
  };
}

describe('CV assist billing against MongoDB', () => {
  it.each([
    {
      name: 'zero prompt and completion rates at zero credit',
      credits: 0,
      model: cerebras,
      rates: { prompt: 0, completion: 0 },
      expected: { prompt: 0, completion: 0 },
    },
    {
      name: 'configured nonzero rates',
      credits: 50000,
      model: sol,
      rates: { prompt: 3, completion: 5 },
      expected: { prompt: 3, completion: 5 },
    },
    {
      name: 'standard model rates without an override',
      credits: 100000,
      model: sol,
      rates: undefined,
      expected: { prompt: 2, completion: 10 },
    },
  ])('reserves and charges $name', async ({ credits, model, rates, expected }) => {
    const f = await fixture(credits, rates, model);
    let inFlight: Awaited<ReturnType<typeof f.readBalance>> | undefined;
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      inFlight = await f.readBalance();
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: 'CV draft' } }],
        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
      });
    });

    await f.run();
    expect(f.sendStatus).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body.model).toBe(model);
    const promptBudget = Buffer.byteLength(JSON.stringify(body.messages)) + 64;
    const amounts = [
      promptBudget * expected.prompt,
      body.max_completion_tokens * expected.completion,
    ];
    expect(f.reserveBalance.mock.calls.map(([hold]) => hold.amount)).toEqual(amounts);
    expect(inFlight?.tokenCredits).toBe(credits);
    expect(inFlight?.reservedCredits ?? 0).toBe(amounts[0] + amounts[1]);
    expect(f.json).toHaveBeenCalledWith(expect.objectContaining({ draft: 'CV draft' }));
    const transactions = await f.transactions();
    expect(transactions).toHaveLength(2);
    for (const [tokenType, tokens] of [
      ['prompt', promptTokens],
      ['completion', completionTokens],
    ] as const) {
      const tx = transactions.find((row) => row.tokenType === tokenType);
      expect(tx).toMatchObject({ model, rawAmount: -tokens, rate: expected[tokenType] });
      expect(tx?.tokenValue).toBeCloseTo(-tokens * expected[tokenType]);
    }
    const balance = await f.readBalance();
    expect(balance.tokenCredits).toBe(
      credits - promptTokens * expected.prompt - completionTokens * expected.completion,
    );
    expect(balance.reservedCredits ?? 0).toBe(0);
    expect(balance.reservations ?? []).toHaveLength(0);
  });

  it('rejects a reservation that fits standard pricing but exceeds the configured completion rate', async () => {
    const credits = 70000;
    const f = await fixture(credits, { prompt: 2, completion: 12 });
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Provider must not be called'));

    await f.run();

    expect(f.sendStatus).toHaveBeenCalledWith(402);
    expect(fetch).not.toHaveBeenCalled();
    const [promptHold, completionHold] = f.reserveBalance.mock.calls.map(([hold]) => hold.amount);
    expect(promptHold).toBeGreaterThan(0);
    expect(promptHold + 6000 * 10).toBeLessThan(credits);
    expect(completionHold).toBe(6000 * 12);
    expect(f.logViolation).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'token_balance',
      expect.objectContaining({ tokenCost: completionHold }),
      0,
    );
    expect(await f.transactions()).toHaveLength(0);
    const balance = await f.readBalance();
    expect(balance.tokenCredits).toBe(credits);
    expect(balance.reservedCredits ?? 0).toBe(0);
    expect(balance.reservations ?? []).toHaveLength(0);
  });
});
