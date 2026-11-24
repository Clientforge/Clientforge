const express = require('express');
const router = express.Router();
const ecwService = require('../services/ecw.service');

router.get('/status', async (req, res, next) => {
  try {
    const status = await ecwService.getStatus(req.tenantId);
    res.json(status || { connected: false, configured: ecwService.isConfigured() });
  } catch (err) {
    next(err);
  }
});

router.post('/connect', async (req, res, next) => {
  try {
    if (ecwService.authMode() === 'backend') {
      const { fhirBaseUrl, ecwPatientId, ecwGroupId, ecwGroupIds, connectionMode } = req.body || {};
      const status = await ecwService.connectBackend(req.tenantId, {
        fhirBaseUrl,
        ecwPatientId,
        ecwGroupId,
        ecwGroupIds,
        connectionMode,
      });
      return res.json(status);
    }
    const { fhirBaseUrl } = req.body || {};
    const url = ecwService.buildConnectUrl(req.tenantId, { fhirBaseUrl });
    res.json({ url });
  } catch (err) {
    next(err);
  }
});

router.post('/disconnect', async (req, res, next) => {
  try {
    const result = await ecwService.disconnect(req.tenantId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.put('/', async (req, res, next) => {
  try {
    const { pollEnabled, ecwGroupIds } = req.body || {};
    if (ecwGroupIds !== undefined) {
      const status = await ecwService.updateEcwGroupIds(req.tenantId, ecwGroupIds);
      return res.json(status);
    }
    if (pollEnabled !== undefined) {
      const status = await ecwService.setPollEnabled(req.tenantId, pollEnabled);
      return res.json(status);
    }
    const status = await ecwService.getStatus(req.tenantId);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
