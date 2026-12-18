const express = require('express');
const { cvCatalog, cvHandler, createCVExportPublisher } = require('@librechat/api');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const { strictConfigMiddleware } = require('~/server/middleware/config/app');
const { createCVLimiters, limiterCache, removePorts } = require('@librechat/api');
const { logViolation } = require('~/cache');
const { getFileStrategy } = require('~/server/utils/getFileStrategy');
const { getStrategyFunctions } = require('~/server/services/Files/strategies');
const paths = require('~/config/paths');
const db = require('~/models');

const { documentLimiter, assistLimiter } = createCVLimiters({
  env: process.env,
  limiterCache,
  removePorts,
  logViolation,
});
const router = express.Router();
router.use(requireJwtAuth, checkBan);
router.get('/', strictConfigMiddleware, cvCatalog);
router.post(
  '/',
  (req, res, next) =>
    (req.body?.action === 'assist' ? assistLimiter : documentLimiter)(req, res, next),
  strictConfigMiddleware,
  cvHandler(
    paths.root,
    createCVExportPublisher({
      db,
      getFileStrategy,
      getStrategyFunctions,
    }),
    {
      getValueKey: db.getValueKey,
      getMultiplier: db.getMultiplier,
      reserveBalance: db.reserveBalance,
      renewBalanceReservation: db.renewBalanceReservation,
      releaseBalanceReservation: db.releaseBalanceReservation,
      createTransaction: db.createTransaction,
      logViolation,
    },
  ),
);
module.exports = router;
