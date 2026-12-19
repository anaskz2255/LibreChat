const mockLimiter = jest.fn((_req, _res, next) => next());
const mockRateLimit = jest.fn(() => mockLimiter);
const mockEventLimiter = jest.fn((_req, _res, next) => next());

jest.mock('express-rate-limit', () => ({ rateLimit: mockRateLimit }));
jest.mock('@librechat/api', () => ({
  ...jest.requireActual('../../../../packages/api/src/middleware/resourceLimiters.ts'),
  limiterCache: jest.fn((prefix) => ({ prefix })),
  removePorts: jest.fn(),
  createAgentEventLimiter: jest.fn(() => mockEventLimiter),
  getRateLimitReset: jest.requireActual('../../../../packages/api/src/utils/limiter.ts')
    .getRateLimitReset,
}));
jest.mock('~/server/middleware/denyRequest', () => jest.fn());
jest.mock('~/cache', () => ({ logViolation: jest.fn() }));

describe('agent event rate limiter', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    jest.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  /** express-rate-limit rejects a limiter created while a request is being handled. */
  it('is built when the module loads, from the YAML-projected limits', () => {
    process.env.AGENT_EVENT_USER_MAX = '80';
    process.env.AGENT_EVENT_USER_WINDOW = '2';
    const { agentEventUserLimiter } = require('./messageLimiters');
    const { createAgentEventLimiter } = require('@librechat/api');

    expect(createAgentEventLimiter).toHaveBeenCalledTimes(1);
    expect(createAgentEventLimiter).toHaveBeenCalledWith({
      max: '80',
      window: '2',
      store: { prefix: 'agent_event_user_limiter' },
    });
    expect(agentEventUserLimiter).toBe(mockEventLimiter);
  });
});

describe('message rate limiter violation payload', () => {
  let originalEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    jest.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  /** The chat client counts down to this timestamp, so the persisted payload has to carry it. */
  it('persists the window reset alongside the limit it hit', async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 8, 13, 12, 0, 0) });
    process.env.MESSAGE_USER_MAX = '40';
    process.env.MESSAGE_USER_WINDOW = '60';
    require('./messageLimiters');
    const { logViolation } = require('~/cache');
    const denyRequest = require('~/server/middleware/denyRequest');
    const userOptions = mockRateLimit.mock.calls.at(-1)[0];
    const resetTime = new Date(Date.now() + 7 * 60 * 1000);
    const expected = expect.objectContaining({
      type: 'message_limit',
      limiter: 'user',
      windowInMinutes: 60,
      resetAt: resetTime.getTime(),
      retryAfterSeconds: 420,
    });

    await userOptions.handler({ rateLimit: { resetTime }, user: { id: 'user-1' } }, {});

    expect(logViolation.mock.calls.at(-1)[3]).toEqual(expected);
    expect(denyRequest.mock.calls.at(-1)[2]).toEqual(expected);
  });

  /** Without a populated `rateLimit`, the payload still has to name a reachable retry moment. */
  it('falls back to the configured window when the limiter reports no reset time', async () => {
    const now = Date.UTC(2026, 8, 13, 12, 0, 0);
    jest.useFakeTimers({ now });
    process.env.MESSAGE_IP_WINDOW = '1';
    require('./messageLimiters');
    const denyRequest = require('~/server/middleware/denyRequest');
    const ipOptions = mockRateLimit.mock.calls.at(-2)[0];

    await ipOptions.handler({}, {});

    expect(denyRequest.mock.calls.at(-1)[2]).toEqual(
      expect.objectContaining({
        limiter: 'ip',
        windowInMinutes: 1,
        resetAt: now + 60 * 1000,
        retryAfterSeconds: 60,
      }),
    );
  });
});

it('assigns CV budgets Redis namespaces distinct from message and native file limits', () => {
  const {
    createCVLimiters,
    createFileUsageLimiter,
    createMessageLimiters,
  } = require('@librechat/api');
  mockRateLimit.mockClear();
  const deps = {
    env: { FILE_USAGE_USER_MAX: '12', MESSAGE_USER_MAX: '3', CV_ASSIST_USER_MAX: '2' },
    limiterCache: jest.fn(),
    logViolation: jest.fn(),
    denyRequest: jest.fn(),
  };
  createCVLimiters(deps);
  createFileUsageLimiter(deps);
  createMessageLimiters(deps);
  expect(deps.limiterCache.mock.calls.map(([namespace]) => namespace)).toEqual([
    'cv_document_user_limiter',
    'cv_assist_user_limiter',
    'file_usage_user_limiter',
    'message_ip_limiter',
    'message_user_limiter',
  ]);
  expect(mockRateLimit.mock.calls.map(([options]) => options.max)).toEqual([12, 2, 12, 40, 3]);
});

it('applies explicit CV budgets instead of their chat and file fallbacks', () => {
  const { createCVLimiters } = require('@librechat/api');
  mockRateLimit.mockClear();
  createCVLimiters({
    env: {
      FILE_USAGE_USER_MAX: '99',
      FILE_USAGE_USER_WINDOW: '30',
      MESSAGE_USER_MAX: '88',
      MESSAGE_USER_WINDOW: '5',
      CV_DOCUMENT_USER_MAX: '25',
      CV_DOCUMENT_USER_WINDOW: '15',
      CV_ASSIST_USER_MAX: '4',
      CV_ASSIST_USER_WINDOW: '0.5',
    },
    limiterCache: jest.fn(),
    logViolation: jest.fn(),
  });
  expect(mockRateLimit.mock.calls.map(([options]) => [options.max, options.windowMs])).toEqual([
    [25, 900_000],
    [4, 30_000],
  ]);
});

it.each([
  [{ MESSAGE_USER_WINDOW: '1.5' }, 90_000],
  [{ MESSAGE_USER_WINDOW: '0.5' }, 30_000],
  [{ MESSAGE_USER_WINDOW: '3', CV_ASSIST_USER_WINDOW: '1.5' }, 90_000],
  [{ MESSAGE_USER_WINDOW: '2' }, 120_000],
  [{ CV_ASSIST_USER_WINDOW: '0' }, 60_000],
  [{ CV_ASSIST_USER_WINDOW: '-1' }, 60_000],
  [{ CV_ASSIST_USER_WINDOW: 'Infinity' }, 60_000],
  [{ CV_ASSIST_USER_WINDOW: 'invalid' }, 60_000],
])('keeps the CV assistance rate window for %j', (env, expectedWindow) => {
  const { createCVLimiters } = require('@librechat/api');
  mockRateLimit.mockClear();
  createCVLimiters({ env, limiterCache: jest.fn(), logViolation: jest.fn() });
  expect(mockRateLimit.mock.calls[1][0].windowMs).toBe(expectedWindow);
});
