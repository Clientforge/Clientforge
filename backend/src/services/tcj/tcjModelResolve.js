/**
 * Match Grace/G2G model string to a TCJ lookups list value.
 * @param {string[]} models
 * @param {string} model
 */
function pickTcjModel(models, model) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  const raw = String(model || '').trim();
  if (!raw || !list.length) return raw;

  if (list.includes(raw)) return raw;

  const lower = raw.toLowerCase();
  const exactCi = list.find((m) => m.toLowerCase() === lower);
  if (exactCi) return exactCi;

  const byPrefix = list.filter(
    (m) => m.toLowerCase().startsWith(lower) || lower.startsWith(m.toLowerCase().split(/\s+/)[0]),
  );
  if (byPrefix.length === 1) return byPrefix[0];

  const contains = list.filter((m) => m.toLowerCase().includes(lower));
  if (contains.length === 1) return contains[0];

  if (lower === 'civic') {
    const sedan = list.find((m) => /civic sedan/i.test(m));
    if (sedan) return sedan;
    const coupe = list.find((m) => /civic coupe/i.test(m));
    if (coupe) return coupe;
  }
  if (lower === 'accord') {
    const sedan = list.find((m) => /accord sedan/i.test(m));
    if (sedan) return sedan;
  }
  if (lower === 'camry') {
    const camry = list.find((m) => /^camry$/i.test(m));
    if (camry) return camry;
  }

  if (contains.length > 1) {
    const sedan = contains.find((m) => /sedan/i.test(m));
    if (sedan) return sedan;
    return contains[0];
  }

  return raw;
}

/**
 * @param {(method: string, path: string, body?: object) => Promise<any>} tcjApi
 */
async function resolveTcjModelName(tcjApi, year, make, model) {
  const y = Number(year);
  const mk = String(make || '').trim();
  if (!Number.isFinite(y) || !mk) return String(model || '').trim();

  try {
    const data = await tcjApi('GET', `/lookups/models/${y}/${encodeURIComponent(mk)}`);
    return pickTcjModel(data?.models, model);
  } catch {
    return String(model || '').trim();
  }
}

module.exports = { pickTcjModel, resolveTcjModelName };