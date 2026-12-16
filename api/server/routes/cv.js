const express = require('express');
const { cvCatalog, cvHandler } = require('@librechat/api');
const { requireJwtAuth } = require('~/server/middleware');
const paths = require('~/config/paths');

const router = express.Router();
router.use(requireJwtAuth);
router.get('/', cvCatalog);
router.post('/', cvHandler(paths.root));
module.exports = router;
