const express = require('express');
const { cvCatalog, cvHandler, createCVExportPublisher } = require('@librechat/api');
const { requireJwtAuth, configMiddleware } = require('~/server/middleware');
const { getFileStrategy } = require('~/server/utils/getFileStrategy');
const { getStrategyFunctions } = require('~/server/services/Files/strategies');
const paths = require('~/config/paths');
const db = require('~/models');

const router = express.Router();
router.use(requireJwtAuth);
router.get('/', cvCatalog);
router.post(
  '/',
  configMiddleware,
  cvHandler(
    paths.root,
    createCVExportPublisher({
      db,
      getFileStrategy,
      getStrategyFunctions,
    }),
  ),
);
module.exports = router;
