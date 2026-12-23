const { validateEstimateBody, computeGraceEstimate } = require('./gracePricingV1.service');
const { mapGraceBodyToPeddleInput } = require('./peddle/peddleInputMap');
const { fetchPeddleRawQuote } = require('./peddle/peddlePlaywright.service');
const { applyPeddleMargin } = require('./peddle/peddleMargin.service');

function fallbackToBandsEnabled() {
  const v = (process.env.G2G_LAB_PEDDLE_FALLBACK_BANDS || '').toLowerCase();
  return v === 'true' || v === '1';
}

async function computeG2gLabExternalQuote(body) {
  const validated = validateEstimateBody(body);
  const peddleInput = mapGraceBodyToPeddleInput(body);

  if (peddleInput.entryMode === 'ymm' && (!peddleInput.year || !peddleInput.make || !peddleInput.model)) {
    const err = new Error('Year, make, and model are required for Peddle quote.');
    err.statusCode = 400;
    throw err;
  }
  if (!peddleInput.zip || peddleInput.zip.length < 5) {
    const err = new Error('ZIP code is required for Peddle quote.');
    err.statusCode = 400;
    throw err;
  }

  const started = Date.now();
  try {
    const peddle = await fetchPeddleRawQuote(peddleInput);
    const estimate = applyPeddleMargin(peddle.rawAmountUsd);
    estimate.meta = {
      ...estimate.meta,
      peddleUrl: peddle.peddleUrl,
      peddleMocked: Boolean(peddle.mocked),
      quoteDurationMs: Date.now() - started,
      validatedYear: validated.year,
    };
    return estimate;
  } catch (err) {
    if (fallbackToBandsEnabled() && err.code !== 'PEDDLE_DISABLED') {
      const bands = await computeGraceEstimate(body);
      return {
        ...bands,
        meta: {
          ...(bands.meta || {}),
          estimator: bands.meta?.estimator || 'valuation_bands',
          peddleFallback: true,
          peddleError: err.message,
        },
      };
    }
    throw err;
  }
}

module.exports = { computeG2gLabExternalQuote };