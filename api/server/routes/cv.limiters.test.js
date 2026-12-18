const express = require('express');
const request = require('supertest');

const mockCVHandler = jest.fn((_req, res) => res.sendStatus(200));
const mockBudget = () => {
  const used = new Map();
  return (req, res, next) => {
    const count = used.get(req.user.id) ?? 0;
    used.set(req.user.id, count + 1);
    return count < 2 ? next() : res.sendStatus(429);
  };
};
jest.mock('~/server/middleware/limiters/messageLimiters', () => ({
  messageUserLimiter: mockBudget(),
}));
jest.mock('~/server/middleware/limiters/uploadLimiters', () => ({
  createFileUsageLimiter: mockBudget,
}));
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.user = { id: req.get('X-Test-User') || 'fixture' };
    next();
  },
  checkBan: (_req, _res, next) => next(),
}));
jest.mock('~/server/middleware/config/app', () => ({
  strictConfigMiddleware: (_req, _res, next) => next(),
}));
jest.mock('@librechat/api', () => ({
  cvCatalog: jest.fn(),
  cvHandler: () => mockCVHandler,
  createCVExportPublisher: jest.fn(),
}));
jest.mock('~/cache', () => ({}));
jest.mock('~/models', () => ({}));
jest.mock('~/server/utils/getFileStrategy', () => ({}));
jest.mock('~/server/services/Files/strategies', () => ({}));

it('gives documents a separate budget while sharing the chat budget for assistance', async () => {
  const app = express();
  const { requireJwtAuth } = require('~/server/middleware');
  const { messageUserLimiter } = require('~/server/middleware/limiters/messageLimiters');
  app.use(express.json());
  app.use('/cv', require('./cv'));
  app.post('/chat', requireJwtAuth, messageUserLimiter, (_req, res) => res.sendStatus(200));

  await request(app).post('/cv').send({ action: 'extract' }).expect(200);
  await request(app).post('/cv').send({ action: 'export' }).expect(200);
  await request(app).post('/cv').send({ action: 'export' }).expect(429);
  await request(app).post('/chat').expect(200);
  await request(app).post('/cv').send({ action: 'assist' }).expect(200);
  await request(app).post('/cv').send({ action: 'assist' }).expect(429);
  await request(app)
    .post('/cv')
    .set('X-Test-User', 'another')
    .send({ action: 'assist' })
    .expect(200);
  expect(mockCVHandler.mock.calls.map(([req]) => req.body.action)).toEqual([
    'extract',
    'export',
    'assist',
    'assist',
  ]);
});
