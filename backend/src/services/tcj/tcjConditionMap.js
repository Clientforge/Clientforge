/** Map lab input → TCJ PUT /claims/:id/condition body. */

const { buildTcjConditionBody, mileageThousands } = require('./tcjConditionCatalog');

const TCJ_CORNERS = ['FL', 'FR', 'RL', 'RR'];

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

function mapTitleStatus(titleStatus) {
  const s = String(titleStatus || 'clean').toLowerCase();
  if (s === 'salvage' || s === 'rebuilt' || s === 'salvage_or_rebuilt') return 'salvage';
  if (s === 'missing' || s === 'none' || s === 'missing_unknown') return 'none';
  if (s === 'lien' || s === 'financed' || s === 'lien_reported') return 'lien';
  return 'clean';
}

/** Legacy Peddle-shaped answers when lab did not send tcjAnswers. */
function mapLegacyPeddleToTcjCondition(input) {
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

/** @param {ReturnType<typeof import('../peddle/peddleInputMap').mapGraceBodyToPeddleInput>} input */
function mapPeddleInputToTcjCondition(input) {
  if (input.tcjAnswers && typeof input.tcjAnswers === 'object') {
    return buildTcjConditionBody(input.tcjAnswers, input.mileage);
  }
  return mapLegacyPeddleToTcjCondition(input);
}

module.exports = {
  mapPeddleInputToTcjCondition,
  mileageThousands,
};