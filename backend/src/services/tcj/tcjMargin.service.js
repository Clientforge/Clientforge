const { marginConfig, spreadAroundPoint } = require('../peddle/peddleMargin.service');

function tcjMarginConfig() {
  const pct = Number(process.env.G2G_TCJ_MARGIN_PCT);
  const flat = Number(process.env.G2G_TCJ_MARGIN_FLAT_USD);
  const minOffer = Number(process.env.G2G_TCJ_MIN_OFFER_USD);
  const fallback = marginConfig();
  return {
    marginPct: Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 0.9) : fallback.marginPct,
    marginFlat: Number.isFinite(flat) ? Math.max(flat, 0) : fallback.marginFlat,
    minOffer: Number.isFinite(minOffer) ? Math.max(minOffer, 0) : fallback.minOffer,
  };
}

function applyTcjMargin(rawAmountUsd) {
  const raw = Math.round(Number(rawAmountUsd));
  if (!Number.isFinite(raw) || raw < 1) {
    const err = new Error('Invalid TCJ raw amount');
    err.statusCode = 502;
    throw err;
  }
  const { marginPct, marginFlat, minOffer } = tcjMarginConfig();
  let point = Math.round(raw * (1 - marginPct) - marginFlat);
  if (point < minOffer) point = minOffer;
  const { lo, hi } = spreadAroundPoint(point);
  return {
    low: lo,
    high: hi,
    pointOffer: point,
    meta: {
      estimator: 'tcj_playwright',
      modelVersion: 'tcj_lab_v1',
      manualReviewRequired: false,
      tcjRawAmountUsd: raw,
      marginPct,
      marginFlatUsd: marginFlat,
    },
  };
}

module.exports = { applyTcjMargin, tcjMarginConfig };