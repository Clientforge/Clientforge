/** Map lab / Peddle-shaped runner input → TCJ PUT /claims/:id/condition body. */

const TCJ_CORNERS = ['FL', 'FR', 'RL', 'RR'];

function mileageThousands(mileageStr) {
  const n = Number(String(mileageStr || '').replace(/\D/g, ''));
  if (!Number.isFinite(n) || n < 1) return 150;
  return Math.max(1, Math.round(n / 1000));
}

function mapTitleStatus(titleStatus) {
  const s = String(titleStatus || 'clean').toLowerCase();
  if (s === 'salvage' || s === 'rebuilt' || s === 'salvage_or_rebuilt') return 'salvage';
  if (s === 'missing' || s === 'none') return 'none';
  if (s === 'lien' || s === 'financed') return 'lien';
  return 'clean';
}

function mapWheels(tireMode) {
  if (tireMode === 'flat') return 'flat';
  if (tireMode === 'missing') return 'removed';
  return 'mounted';
}

function mapMechanical(peddleAnswers) {
  const d = String(peddleAnswers?.drivability || 'drives').toLowerCase();
  if (d === 'does_not_start' || d === 'dead') return 'dead';
  if (d === 'starts') return 'starts';
  return 'drives';
}

/** @param {ReturnType<typeof import('../peddle/peddleInputMap').mapGraceBodyToPeddleInput>} input */
function mapPeddleInputToTcjCondition(input) {
  const answers = input.peddleAnswers || {};
  const wheels = mapWheels(input.tireMode);
  const mechanical = mapMechanical(answers);

  const condition = {
    title: mapTitleStatus(input.titleStatus),
    wheels,
    mechanical,
    mileage: mileageThousands(input.mileage),
    mileage_verified: true,
    body_damage: answers.exteriorGood === 'no' ? 'damaged' : 'none',
    panels: answers.panelsAttached === 'no' ? 'loose' : 'attached',
    glass: answers.glassIntact === 'no' ? 'damaged' : 'intact',
    interior: answers.interiorGood === 'no' ? 'damaged' : 'intact',
    flood_fire: answers.floodFire === 'yes' ? 'yes' : 'no',
    converter: answers.catalyticPresent === 'no' ? 'missing' : 'present',
  };

  if (wheels === 'flat' || wheels === 'removed') {
    condition.tire_corners = [...TCJ_CORNERS];
  }
  if (condition.body_damage === 'damaged') {
    condition.body_damage_corners = [...TCJ_CORNERS];
  }
  if (condition.panels === 'loose') {
    condition.loose_panel_corners = [...TCJ_CORNERS];
  }
  if (condition.glass === 'damaged') {
    condition.glass_corners = [...TCJ_CORNERS];
  }

  if (mechanical === 'dead') {
    condition.keys = answers.hasKey === 'no' ? 'no' : 'yes';
    let missing = 'none';
    if (answers.battery === 'no') missing = 'battery';
    condition.missing_parts = missing;
  }

  return condition;
}

module.exports = {
  mapPeddleInputToTcjCondition,
  mileageThousands,
};