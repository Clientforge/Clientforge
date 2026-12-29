/** True for /g2g-lab/ staging build — sends staging API headers, shows lab banner. */
export const G2G_STAGING = String(import.meta.env.VITE_G2G_STAGING || '').toLowerCase() === 'true';

/** Lab build requests external quote API (TCJ / Playwright) instead of valuation bands only. */
export const G2G_USE_PEDDLE =
  G2G_STAGING && String(import.meta.env.VITE_G2G_USE_PEDDLE || '').toLowerCase() === 'true';

/** Staging lab shows customer-facing dollar range when external quote returns numbers. */
export const G2G_SHOW_LAB_OFFER_PRICE = G2G_USE_PEDDLE;

/** Route prefix for G2G demo links. Root build sets VITE_G2G_BASE=/ */
export const G2G_BASE = (() => {
  const raw = import.meta.env.VITE_G2G_BASE;
  if (raw === '/' || raw === '') return '';
  if (typeof raw === 'string' && raw.length > 0) return raw.replace(/\/$/, '') || '';
  return '/demo/grace-to-grace';
})();

/** BrowserRouter basename when the lab SPA is served under a subpath (see vite.g2g-lab.config). */
export const G2G_ROUTER_BASENAME = (() => {
  const raw = import.meta.env.VITE_G2G_ROUTER_BASENAME;
  if (!raw || raw === '/') return '';
  return String(raw).replace(/\/$/, '');
})();

/** Path under the app router (leading slash). */
export function g2gPath(...segments) {
  const tail = segments.filter(Boolean).join('/');
  if (!G2G_BASE && !tail) return '/';
  if (!G2G_BASE) return `/${tail}`;
  if (!tail) return G2G_BASE;
  return `${G2G_BASE}/${tail}`;
}

/**
 * Paths for React Router `Link`, `navigate`, and `Navigate`.
 * When `VITE_G2G_ROUTER_BASENAME` is set, omit `G2G_BASE` so the basename is not doubled (e.g. /g2g-lab/g2g-lab).
 */
export function g2gRoutePath(...segments) {
  const tail = segments.filter(Boolean).join('/');
  if (G2G_ROUTER_BASENAME) {
    if (!tail) return '/';
    return `/${tail}`;
  }
  return g2gPath(...segments);
}
