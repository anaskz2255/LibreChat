const express = require('express');
const request = require('supertest');

const mockCVHandler = jest.fn((_req, res) => res.sendStatus(200));
const mockLoad = jest.fn((_req, res) => res.sendStatus(200));
const mockSave = jest.fn((_req, res) => res.sendStatus(200));
const mockBudget = () => {
  const used = new Map();
  return (req, res, next) => {
    const count = used.get(req.user.id) ?? 0;
    used.set(req.user.id, count + 1);
    return count < 2 ? next() : res.sendStatus(429);
  };
};
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    if (req.get('X-Test-Unauthenticated')) return _res.sendStatus(401);
    req.user = { id: req.get('X-Test-User') || 'fixture' };
    next();
  },
  checkBan: (req, res, next) => (req.get('X-Test-Banned') ? res.sendStatus(403) : next()),
}));
jest.mock('~/server/middleware/config/app', () => ({
  strictConfigMiddleware: (_req, _res, next) => next(),
}));
jest.mock('@librechat/api', () => ({
  createCVLimiters: () => ({ documentLimiter: mockBudget(), assistLimiter: mockBudget() }),
  cvCatalog: jest.fn(),
  cvHandler: () => mockCVHandler,
  createCVExportPublisher: jest.fn(),
  createCVStateHandlers: () => ({ load: mockLoad, save: mockSave }),
  invalidateCachedAuthUserDoc: jest.fn(),
}));
jest.mock('~/cache', () => ({}));
jest.mock('~/models', () => ({}));
jest.mock('~/server/utils/getFileStrategy', () => ({}));
jest.mock('~/server/services/Files/strategies', () => ({}));

it('keeps CV document and AI quotas independent of chat and native files', async () => {
  const app = express();
  const { requireJwtAuth } = require('~/server/middleware');

  app.use(express.json());
  app.use('/cv', require('./cv'));
  for (const route of ['/chat', '/files']) {
    app.post(route, requireJwtAuth, mockBudget(), (_req, res) => res.sendStatus(200));
  }

  await request(app).post('/cv').send({ action: 'extract' }).expect(200);
  await request(app).post('/cv').send({ action: 'export' }).expect(200);
  await request(app).post('/cv').send({ action: 'export' }).expect(429);
  await request(app).post('/chat').expect(200);
  await request(app).post('/cv').send({ action: 'assist' }).expect(200);
  await request(app).post('/cv').send({ action: 'assist' }).expect(200);
  await request(app).post('/cv').send({ action: 'assist' }).expect(429);
  await request(app).post('/chat').expect(200);
  await request(app).post('/files').expect(200);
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
    'assist',
  ]);
});

it('protects state reads and writes with authentication, ban checks, and the document quota', async () => {
  const app = express();
  app.use(express.json());
  app.use('/cv', require('./cv'));
  await request(app).get('/cv/state/v2').set('X-Test-Unauthenticated', 'yes').expect(401);
  await request(app).put('/cv/state/v2').set('X-Test-Unauthenticated', 'yes').expect(401);
  await request(app).get('/cv/state/v2').set('X-Test-Banned', 'yes').expect(403);
  await request(app).put('/cv/state/v2').set('X-Test-Banned', 'yes').expect(403);
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockSave).not.toHaveBeenCalled();
  await request(app).get('/cv/state/v2').set('X-Test-User', 'state-user').expect(200);
  await request(app).put('/cv/state/v2').set('X-Test-User', 'state-user').expect(200);
  await request(app).put('/cv/state/v2').set('X-Test-User', 'state-user').expect(429);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledTimes(1);
});
