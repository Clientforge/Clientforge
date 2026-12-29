const { validateEstimateBody, computeGraceEstimate } = require('./gracePricingV1.service');
const { mapGraceBodyToPeddleInput } = require('./peddle/peddleInputMap');
const { fetchPeddleRawQuote, peddleEnabled } = require('./peddle/peddlePlaywright.service');
const { applyPeddleMargin } = require('./peddle/peddleMargin.service');
const { fetchTcjRawQuote, tcjEnabled } = require('./tcj/tcjPlaywright.service');
const { applyTcjMargin } = require('./tcj/tcjMargin.service');

function fallbackToBandsEnabled() {
  const v = (process.env.G2G_LAB_PEDDLE_FALLBACK_BANDS || process.env.G2G_LAB_EXTERNAL_FALLBACK_BANDS || '').toLowerCase();
  return v === 'true' || v === '1';
}

function labExternalQuoteProvider() {
  const explicit = String(process.env.G2G_LAB_EXTERNAL_QUOTE_PROVIDER || '').toLowerCase();
  if (explicit === 'tcj' || explicit === 'peddle') return explicit;
  if (tcjEnabled()) return 'tcj';
  if (peddleEnabled()) return 'peddle';
  return null;
}

function labExternalQuoteEnabled() {
  return labExternalQuoteProvider() != null;
}

async function computeG2gLabExternalQuote(body) {
  const provider = labExternalQuoteProvider();
  if (!provider) {
    const err = new Error(
      'Lab external quotes are disabled. Set G2G_LAB_TCJ_ENABLED=true or G2G_LAB_PEDDLE_ENABLED=true.',
    );
    err.statusCode = 503;
    err.code = 'LAB_EXTERNAL_DISABLED';
    throw err;
  }

  const validated = validateEstimateBody(body);
  const peddleInput = mapGraceBodyToPeddleInput(body);

  if (peddleInput.entryMode === 'ymm' && (!peddleInput.year || !peddleInput.make || !peddleInput.model)) {
    const err = new Error('Year, make, and model are required for external lab quote.');
    err.statusCode = 400;
    throw err;
  }
  if (!peddleInput.zip || peddleInput.zip.length < 5) {
    const err = new Error('ZIP code is required for external lab quote.');
    err.statusCode = 400;
    throw err;
  }

  const started = Date.now();
  try {
    if (provider === 'tcj') {
      const tcj = await fetchTcjRawQuote(peddleInput);
      const estimate = applyTcjMargin(tcj.rawAmountUsd);
      estimate.meta = {
        ...estimate.meta,
        tcjUrl: tcj.tcjUrl,
        tcjClaimId: tcj.claimid,
        tcjMocked: Boolean(tcj.mocked),
        tcjStage: tcj.tcjStage,
        tcjModel: tcj.tcjModel,
        tcjContactSource: tcj.tcjContactSource,
        labProvider: 'tcj',
        quoteDurationMs: Date.now() - started,
        validatedYear: validated.year,
      };
      return estimate;
    }

    const peddle = await fetchPeddleRawQuote(peddleInput);
    const estimate = applyPeddleMargin(peddle.rawAmountUsd);
    estimate.meta = {
      ...estimate.meta,
      peddleUrl: peddle.peddleUrl,
      peddleMocked: Boolean(peddle.mocked),
      labProvider: 'peddle',
      quoteDurationMs: Date.now() - started,
      validatedYear: validated.year,
    };
    return estimate;
  } catch (err) {
    if (fallbackToBandsEnabled() && err.code !== 'TCJ_DISABLED' && err.code !== 'PEDDLE_DISABLED') {
      const bands = await computeGraceEstimate(body);
      return {
        ...bands,
        meta: {
          ...(bands.meta || {}),
          estimator: bands.meta?.estimator || 'valuation_bands',
          externalFallback: true,
          labProvider: provider,
          externalError: err.message,
        },
      };
    }
    throw err;
  }
}

module.exports = {
  computeG2gLabExternalQuote,
  labExternalQuoteEnabled,
  labExternalQuoteProvider,
};