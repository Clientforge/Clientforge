function marginConfig() {
  const pct = Number(process.env.G2G_PEDDLE_MARGIN_PCT);
  const flat = Number(process.env.G2G_PEDDLE_MARGIN_FLAT_USD);
  const minOffer = Number(process.env.G2G_PEDDLE_MIN_OFFER_USD);
  return {
    marginPct: Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 0.9) : 0.08,
    marginFlat: Number.isFinite(flat) ? Math.max(flat, 0) : 0,
    minOffer: Number.isFinite(minOffer) ? Math.max(minOffer, 0) : 50,
  };
}

function spreadAroundPoint(point) {
  const spread = Math.max(75, Math.round(point * 0.12));
  return { lo: Math.max(0, point - spread), hi: point + spread };
}

function applyPeddleMargin(rawAmountUsd) {
  const raw = Math.round(Number(rawAmountUsd));
  if (!Number.isFinite(raw) || raw < 1) {
    const err = new Error('Invalid Peddle raw amount');
    err.statusCode = 502;
    throw err;
  }
  const { marginPct, marginFlat, minOffer } = marginConfig();
  let point = Math.round(raw * (1 - marginPct) - marginFlat);
  if (point < minOffer) point = minOffer;
  const { lo, hi } = spreadAroundPoint(point);
  return {
    low: lo,
    high: hi,
    pointOffer: point,
    meta: {
      estimator: 'peddle_playwright',
      modelVersion: 'peddle_lab_v1',
      manualReviewRequired: false,
      peddleRawAmountUsd: raw,
      marginPct,
      marginFlatUsd: marginFlat,
    },
  };
}

module.exports = { applyPeddleMargin, marginConfig, spreadAroundPoint };