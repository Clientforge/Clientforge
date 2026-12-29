/** TCJ PUT /claims/:id/condition — enums and lab answer → API body (see theclunkerjunker.com FAQ). */

const TCJ_CORNERS = ['FL', 'FR', 'RL', 'RR'];

const TCJ_TITLE = ['clean', 'salvage', 'none', 'lien'];
const TCJ_WHEELS = ['mounted', 'flat', 'removed'];
const TCJ_MECHANICAL = ['drives', 'starts', 'dead'];
const TCJ_KEYS = ['yes', 'no'];
const TCJ_MISSING_PARTS = ['none', 'battery', 'engine_parts', 'engine_or_transmission'];
const TCJ_BODY_DAMAGE = ['none', 'damaged'];
const TCJ_PANELS = ['attached', 'loose'];
const TCJ_GLASS = ['intact', 'damaged'];
const TCJ_INTERIOR = ['intact', 'damaged'];
const TCJ_FLOOD_FIRE = ['no', 'yes'];
const TCJ_CONVERTER = ['present', 'missing'];

function mileageThousands(mileageStr) {
  const n = Number(String(mileageStr || '').replace(/\D/g, ''));
  if (!Number.isFinite(n) || n < 1) return 150;
  return Math.max(1, Math.round(n / 1000));
}

function normalizeCorners(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    const u = String(c || '').toUpperCase();
    if (TCJ_CORNERS.includes(u) && !out.includes(u)) out.push(u);
  }
  return out;
}

function pickEnum(value, allowed, fallback) {
  const s = String(value || '').toLowerCase();
  return allowed.includes(s) ? s : fallback;
}

/**
 * @param {object} answers — lab `tcjAnswers` from G2G staging funnel
 * @param {string} mileageStr — full odometer miles
 */
function buildTcjConditionBody(answers, mileageStr) {
  const a = answers && typeof answers === 'object' ? answers : {};

  const title = pickEnum(a.title, TCJ_TITLE, 'clean');
  const wheels = pickEnum(a.wheels, TCJ_WHEELS, 'mounted');
  const mechanical = pickEnum(a.mechanical, TCJ_MECHANICAL, 'drives');
  const bodyDamage = pickEnum(a.bodyDamage, TCJ_BODY_DAMAGE, 'none');
  const panels = pickEnum(a.panels, TCJ_PANELS, 'attached');
  const glass = pickEnum(a.glass, TCJ_GLASS, 'intact');
  const interior = pickEnum(a.interior, TCJ_INTERIOR, 'intact');
  const floodFire = pickEnum(a.floodFire, TCJ_FLOOD_FIRE, 'no');
  const converter = pickEnum(a.converter, TCJ_CONVERTER, 'present');

  const condition = {
    title,
    wheels,
    mechanical,
    mileage: mileageThousands(mileageStr),
    mileage_verified: true,
    body_damage: bodyDamage,
    panels,
    glass,
    interior,
    flood_fire: floodFire,
    converter,
  };

  const comments = String(a.comments || '').trim();
  if (comments) condition.comments = comments.slice(0, 2000);

  if (wheels === 'flat' || wheels === 'removed') {
    const tireCorners = normalizeCorners(a.tireCorners);
    if (tireCorners.length) condition.tire_corners = tireCorners;
  }

  if (mechanical === 'dead') {
    condition.keys = pickEnum(a.keys, TCJ_KEYS, 'yes');
    condition.missing_parts = pickEnum(a.missingParts, TCJ_MISSING_PARTS, 'none');
  }

  if (bodyDamage === 'damaged') {
    const corners = normalizeCorners(a.bodyDamageCorners);
    if (corners.length) condition.body_damage_corners = corners;
  }

  if (panels === 'loose') {
    const corners = normalizeCorners(a.loosePanelCorners);
    if (corners.length) condition.loose_panel_corners = corners;
  }

  if (glass === 'damaged') {
    const corners = normalizeCorners(a.glassCorners);
    if (corners.length) condition.glass_corners = corners;
  }

  return condition;
}

module.exports = {
  TCJ_CORNERS,
  TCJ_TITLE,
  TCJ_WHEELS,
  TCJ_MECHANICAL,
  TCJ_KEYS,
  TCJ_MISSING_PARTS,
  TCJ_BODY_DAMAGE,
  TCJ_PANELS,
  TCJ_GLASS,
  TCJ_INTERIOR,
  TCJ_FLOOD_FIRE,
  TCJ_CONVERTER,
  mileageThousands,
  buildTcjConditionBody,
  normalizeCorners,
};