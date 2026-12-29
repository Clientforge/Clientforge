const express = require('express');
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const config = require('../config');
const { computeGraceEstimate } = require('../services/gracePricingV1.service');
const {
  computeG2gLabExternalQuote,
  labExternalQuoteEnabled,
  labExternalQuoteProvider,
} = require('../services/g2gLabExternalQuote.service');
const {
  processSellIntent,
  SellIntentError,
} = require('../services/graceSellIntent.service');
const {
  startG2gLead,
  notifyG2gEstimateLead,
  G2gLeadError,
} = require('../services/graceG2gLead.service');
const {
  recordGraceEstimateSnapshot,
  getG2gEstimateSnapshots,
} = require('../services/graceEstimateSnapshot.service');
const { isG2gStagingRequest } = require('../utils/g2gStagingRequest');
const {
  createPhotoSubmission,
  getSubmissionByToken,
  getFileForToken,
  G2gPhotoError,
  MAX_FILES,
} = require('../services/graceG2gPhoto.service');
const {
  submitOnboarding,
  getPublicConfig,
  CherishedOnboardingError,
} = require('../services/cherishedOnboarding.service');
const {
  submitCheckIn,
  getPublicConfig: getSpatiumCheckInConfig,
  SpatiumCheckInError,
} = require('../services/spatiumCheckIn.service');
const {
  submitAssessment,
  RevenueAssessmentError,
} = require('../services/revenueAssessment.service');
const {
  submitFeedback,
  PatientFeedbackError,
} = require('../services/patientFeedback.service');

const ecwJwks = require('../utils/ecwJwks');

const router = express.Router();

/** SPA: whether /register is available (production defaults to false). */
router.get('/auth-config', (req, res) => {
  res.json({ registrationEnabled: config.allowPublicRegister });
});

/** eClinicalWorks Backend Services — public JWKS (register URL in eCW dev portal). */
router.get('/ecw-jwks', (req, res) => ecwJwks.sendJwksHttpResponse(res));

const g2gPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: MAX_FILES },
});

function reportKeyMatches(provided, expected) {
  if (provided == null || expected == null) return false;
  const p = String(provided);
  const e = String(expected).trim();
  if (!e || p.length !== e.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(p, 'utf8'), Buffer.from(e, 'utf8'));
  } catch {
    return false;
  }
}

function validateClientEstimateSnapshot(body) {
  if (!body || typeof body !== 'object') {
    const e = new Error('Invalid body.');
    e.status = 400;
    throw e;
  }
  const inp = body.input;
  const out = body.result;
  if (!inp || typeof inp !== 'object' || !out || typeof out !== 'object') {
    const e = new Error('input and result objects are required.');
    e.status = 400;
    throw e;
  }
  const low = Number(out.low);
  const high = Number(out.high);
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    const e = new Error('result.low and result.high must be numbers.');
    e.status = 400;
    throw e;
  }
  const year = String(inp.year || '').trim();
  const make = String(inp.make || '').trim();
  const model = String(inp.model || '').trim();
  const z = String(inp.zip || '').replace(/\D/g, '');
  if (!year || !make || !model || z.length < 5) {
    const e = new Error('input year, make, model, and zip are required.');
    e.status = 400;
    throw e;
  }
}

/** Simple per-IP cap for unauthenticated sell-intent POSTs (best-effort; resets hourly). */
const sellIntentLimiter = (() => {
  const hits = new Map();
  const WINDOW_MS = 60 * 60 * 1000;
  const MAX = 15;
  return (req, res, next) => {
    const fwd = req.headers['x-forwarded-for'];
    const ip =
      (typeof fwd === 'string' ? fwd.split(',')[0].trim() : null) ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    let row = hits.get(ip);
    if (!row || now > row.resetAt) {
      row = { n: 0, resetAt: now + WINDOW_MS };
      hits.set(ip, row);
    }
    if (row.n >= MAX) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(429).json({ error: 'Too many submissions. Try again later.' });
    }
    row.n += 1;
    next();
  };
})();

/** Browser-only estimate (local v0 engine) — log same funnel table. */
const estimateSnapshotLimiter = (() => {
  const hits = new Map();
  const WINDOW_MS = 60 * 60 * 1000;
  const MAX = 40;
  return (req, res, next) => {
    const fwd = req.headers['x-forwarded-for'];
    const ip =
      (typeof fwd === 'string' ? fwd.split(',')[0].trim() : null) ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    let row = hits.get(ip);
    if (!row || now > row.resetAt) {
      row = { n: 0, resetAt: now + WINDOW_MS };
      hits.set(ip, row);
    }
    if (row.n >= MAX) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(429).json({ error: 'Too many requests. Try again later.' });
    }
    row.n += 1;
    next();
  };
})();

/** Optional bookmarkable report: GET + ?key= matches G2G_SNAPSHOTS_REPORT_KEY */
const snapshotReportLimiter = (() => {
  const hits = new Map();
  const WINDOW_MS = 60 * 60 * 1000;
  const MAX = 120;
  return (req, res, next) => {
    const fwd = req.headers['x-forwarded-for'];
    const ip =
      (typeof fwd === 'string' ? fwd.split(',')[0].trim() : null) ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    let row = hits.get(ip);
    if (!row || now > row.resetAt) {
      row = { n: 0, resetAt: now + WINDOW_MS };
      hits.set(ip, row);
    }
    if (row.n >= MAX) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(429).json({ error: 'Too many requests. Try again later.' });
    }
    row.n += 1;
    next();
  };
})();

/** NHTSA vPIC does not send Access-Control-Allow-Origin; browsers need this proxy. */
router.get('/vin-decode/:vin', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const raw = String(req.params.vin || '').trim().toUpperCase().replace(/\s/g, '');
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(raw)) {
    return res.status(400).json({ error: 'Invalid VIN (must be 17 characters, no I, O, or Q).' });
  }
  const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(raw)}?format=json`;
  try {
    const r = await fetch(url);
    if (!r.ok) {
      return res.status(502).json({ error: 'VIN service returned an error.' });
    }
    const data = await r.json();
    return res.json(data);
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach VIN service.' });
  }
});

/** Grace to Grace v1 estimate (title + scrap + optional Alpha Vantage metal ETFs + market proxy). Public, no auth. */
router.post('/grace-estimate', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const staging = isG2gStagingRequest(req);
    const out = await computeGraceEstimate(req.body);
    const logInput = { ...req.body };
    const sessionId =
      logInput.sessionId != null ? String(logInput.sessionId).slice(0, 80) : null;
    delete logInput.sessionId;
    recordGraceEstimateSnapshot({
      source: staging ? 'api_grace_estimate_lab' : 'api_grace_estimate',
      sessionId,
      input: logInput,
      result: out,
    }).catch((e) => console.error('[g2g-estimate-snapshot]', e.message));
    return res.json(out);
  } catch (err) {
    const msg = err.message || 'Estimate failed.';
    return res.status(400).json({ error: msg });
  }
});

/**
 * G2G lab only — Playwright external quote (TCJ or Peddle; requires X-G2G-Staging: 1).
 */
router.post('/g2g-lab/external-quote', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (!isG2gStagingRequest(req)) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (!labExternalQuoteEnabled()) {
    return res.status(503).json({
      error:
        'Lab external quotes are disabled. Set G2G_LAB_TCJ_ENABLED=true and/or G2G_LAB_PEDDLE_ENABLED=true.',
    });
  }
  const provider = labExternalQuoteProvider();
  try {
    const out = await computeG2gLabExternalQuote(req.body);
    const logInput = { ...req.body };
    const sessionId =
      logInput.sessionId != null ? String(logInput.sessionId).slice(0, 80) : null;
    delete logInput.sessionId;
    recordGraceEstimateSnapshot({
      source: provider === 'tcj' ? 'api_tcj_lab' : 'api_peddle_lab',
      sessionId,
      input: logInput,
      result: out,
    }).catch((e) => console.error('[g2g-estimate-snapshot]', e.message));
    return res.json(out);
  } catch (err) {
    const status = err.statusCode || (err.code === 'PEDDLE_NO_OFFER' || err.code === 'TCJ_NO_OFFER' ? 502 : 400);
    console.error('[public/g2g-lab/external-quote]', err.message);
    return res.status(status).json({ error: err.message || 'External quote failed.' });
  }
});

/**
 * Standalone G2G site (local pricing engine) — record estimate view for funnel analytics.
 */
router.post('/grace-estimate-snapshot', estimateSnapshotLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    validateClientEstimateSnapshot(req.body);
    const sessionId =
      req.body.sessionId != null ? String(req.body.sessionId).slice(0, 80) : null;
    await recordGraceEstimateSnapshot({
      source: 'client_local_engine',
      sessionId,
      input: req.body.input,
      result: req.body.result,
    });
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    console.error('[public/grace-estimate-snapshot]', err);
    return res.status(500).json({ error: 'Could not save snapshot.' });
  }
});

/**
 * Grace to Grace — contact capture before vehicle step (creates/updates CRM lead).
 */
router.post('/g2g-lead/start', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await startG2gLead(req.body, { staging: isG2gStagingRequest(req) });
    return res.json(result);
  } catch (err) {
    if (err instanceof G2gLeadError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/g2g-lead/start]', err);
    return res.status(500).json({ error: 'Could not save contact info.' });
  }
});

/**
 * Grace to Grace — estimate generated; internal SMS/email to team.
 */
router.post('/g2g-notify-estimate', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await notifyG2gEstimateLead(req.body, { staging: isG2gStagingRequest(req) });
    return res.json(result);
  } catch (err) {
    if (err instanceof G2gLeadError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/g2g-notify-estimate]', err);
    return res.status(500).json({ error: 'Could not send estimate notification.' });
  }
});

/**
 * Cash4JunkCar — customer tapped "Sell now"; records READY_TO_SELL on lead (no staff SMS).
 */
router.post('/grace-sell-intent', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await processSellIntent(req.body);
    return res.json(result);
  } catch (err) {
    if (err instanceof SellIntentError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/grace-sell-intent]', err);
    return res.status(500).json({ error: 'Could not save sell request.' });
  }
});

/**
 * Bookmarkable JSON export of g2g_estimate_snapshots — no JWT.
 * Set G2G_SNAPSHOTS_REPORT_KEY (long random string). If unset, route returns 404.
 * Example: GET .../public/g2g-estimate-snapshots-report?key=YOUR_SECRET&page=1&limit=50
 */
/**
 * Grace to Grace — customer uploads vehicle photos after estimate.
 */
router.post(
  '/g2g-photo-submission',
  sellIntentLimiter,
  (req, res, next) => {
    g2gPhotoUpload.array('photos', MAX_FILES)(req, res, (err) => {
      if (err) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        const msg =
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Each photo must be under 8 MB.'
            : err.code === 'LIMIT_FILE_COUNT'
              ? `You can upload up to ${MAX_FILES} photos.`
              : 'Upload failed. Try fewer or smaller photos.';
        return res.status(400).json({ error: msg });
      }
      return next();
    });
  },
  async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    try {
      const contact = JSON.parse(req.body.contact || '{}');
      const vehicle = JSON.parse(req.body.vehicle || '{}');
      const estimate = JSON.parse(req.body.estimate || '{}');
      const result = await createPhotoSubmission({
        leadId: req.body.leadId || null,
        sessionId: req.body.sessionId || null,
        contact,
        vehicle,
        estimate,
        files: req.files || [],
        skipTeamNotify: isG2gStagingRequest(req),
      });
      return res.json(result);
    } catch (err) {
      if (err instanceof G2gPhotoError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      if (err instanceof SyntaxError) {
        return res.status(400).json({ error: 'Invalid submission data.' });
      }
      console.error('[public/g2g-photo-submission]', err);
      const detail = config.env !== 'production' ? err.message : undefined;
      return res.status(500).json({
        error: 'Could not save photos.',
        ...(detail ? { detail } : {}),
      });
    }
  },
);

/** Team review — submission JSON by secret token. */
router.get('/g2g-review/:token', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const data = await getSubmissionByToken(req.params.token);
    return res.json(data);
  } catch (err) {
    if (err instanceof G2gPhotoError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/g2g-review]', err);
    return res.status(500).json({ error: 'Could not load review.' });
  }
});

/** Team review — serve one uploaded image. */
router.get('/g2g-review/:token/file/:fileId', async (req, res) => {
  try {
    const file = await getFileForToken(req.params.token, req.params.fileId);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.sendFile(path.resolve(file.path));
  } catch (err) {
    if (err instanceof G2gPhotoError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/g2g-review/file]', err);
    return res.status(500).json({ error: 'Could not load file.' });
  }
});

router.get('/g2g-estimate-snapshots-report', snapshotReportLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const expected = process.env.G2G_SNAPSHOTS_REPORT_KEY;
  if (!expected || !String(expected).trim()) {
    return res.status(404).json({ error: 'Not found.' });
  }
  const key = req.query.key;
  if (!reportKeyMatches(key, expected)) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  try {
    const result = await getG2gEstimateSnapshots({
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json(result);
  } catch (err) {
    console.error('[public/g2g-estimate-snapshots-report]', err);
    return res.status(500).json({ error: 'Could not load data.' });
  }
});

/**
 * Cherished Aesthetics — public onboarding config (Portrait Care patient portal URL, etc.).
 */
router.get('/cherished-onboarding/config', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.json(getPublicConfig());
});

/**
 * Spatium Urgent Care — QR patient check-in (upserts contact + triggers follow-up automations).
 */
router.get('/spatium-checkin/config', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.json(getSpatiumCheckInConfig());
});

/**
 * Private review feedback (1–3 stars) — e.g. Bay Area Heart /bay-area-heart-review/feedback
 */
router.post('/patient-feedback', sellIntentLimiter, async (req, res) => {
  try {
    const { reviewFlow, stars, categories, comment } = req.body || {};
    const result = await submitFeedback({ reviewFlow, stars, categories, comment });
    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof PatientFeedbackError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/patient-feedback]', err);
    return res.status(500).json({ error: 'Could not save feedback.' });
  }
});

router.post('/spatium-checkin', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await submitCheckIn(req.body);
    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof SpatiumCheckInError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/spatium-checkin]', err);
    return res.status(500).json({ error: 'Could not complete check-in.' });
  }
});

/**
 * Cherished Aesthetics — contact capture for onboarding (upserts CRM contact).
 */
router.post('/cherished-onboarding', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await submitOnboarding(req.body);
    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof CherishedOnboardingError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/cherished-onboarding]', err);
    return res.status(500).json({ error: 'Could not save your information.' });
  }
});

/**
 * ClientForge — public revenue recovery assessment (landing page lead capture).
 */
router.post('/revenue-assessment', sellIntentLimiter, async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const result = await submitAssessment(req.body);
    return res.status(201).json(result);
  } catch (err) {
    if (err instanceof RevenueAssessmentError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[public/revenue-assessment]', err);
    return res.status(500).json({ error: 'Could not submit your assessment. Please try again.' });
  }
});

const {
  listPublishedLocations,
  getPublishedLocationBySlug,
  getPublishedSlugsByList,
} = require('../services/g2gSeoLocations.service');

router.get('/g2g/locations', async (req, res, next) => {
  try {
    const locations = await listPublishedLocations();
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ locations });
  } catch (err) {
    return next(err);
  }
});

router.get('/g2g/locations/:slug', async (req, res, next) => {
  try {
    const loc = await getPublishedLocationBySlug(req.params.slug);
    if (!loc) return res.status(404).json({ error: 'Location not found' });
    const nearby = await getPublishedSlugsByList(loc.nearbySlugs);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ location: { ...loc, nearby } });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
