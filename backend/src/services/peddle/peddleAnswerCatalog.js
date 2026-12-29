/** Peddle instant-offer radio IDs and hash → answer key hints (lab Playwright). */

const PEDDLE_OWNERSHIP_FINANCIAL = {
  outright: 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE',
  financed: 'FINANCE_OWNERSHIP_FINANCIAL_TYPE',
  leased: 'LEASE_OWNERSHIP_FINANCIAL_TYPE',
};

/** Peddle `input[type=radio]` name attributes (from instant-offer DOM). */
const PEDDLE_CONDITION_RADIO = {
  battery: {
    yes: 'HAS_WORKING_BATTERY_CONDITION_TYPE',
    no: 'DOES_NOT_HAVE_WORKING_BATTERY_CONDITION_TYPE',
  },
  hasKey: {
    yes: 'HAS_KEY_CONDITION_HAS_KEY_TYPE',
    no: 'DOES_NOT_HAVE_KEY_CONDITION_HAS_KEY_TYPE',
  },
  drivability: {
    drives: 'DRIVES_CONDITION_DRIVABILITY_TYPE',
    starts: 'STARTS_CONDITION_DRIVABILITY_TYPE',
    does_not_start: 'DOES_NOT_START_CONDITION_DRIVABILITY_TYPE',
  },
  catalyticPresent: {
    yes: 'YES_CONDITION_CATALYTIC_CONVERTER_TYPE',
    no: 'NO_CONDITION_CATALYTIC_CONVERTER_TYPE',
  },
  exteriorGood: {
    yes: 'NO_CONDITION_EXTERIOR_DAMAGE_TYPE',
    no: 'YES_CONDITION_EXTERIOR_DAMAGE_TYPE',
  },
  interiorGood: {
    yes: 'INTACT_CONDITION_INTERIOR_TYPE',
    no: 'NOT_INTACT_CONDITION_INTERIOR_TYPE',
  },
  glassIntact: {
    yes: 'INTACT_CONDITION_GLASS_TYPE',
    no: 'NOT_INTACT_CONDITION_GLASS_TYPE',
  },
  engineIntact: {
    yes: 'INTACT_CONDITION_ENGINE_TYPE',
    no: 'MISSING_PARTS_CONDITION_ENGINE_TYPE',
  },
  airbagsOk: {
    yes: 'NO_CONDITION_AIRBAGS_DEPLOYED_TYPE',
    no: 'YES_CONDITION_AIRBAGS_DEPLOYED_TYPE',
  },
  panelsAttached: {
    yes: 'NO_CONDITION_HAS_LOOSE_OR_MISSING_PANELS_TYPE',
    no: 'YES_CONDITION_HAS_LOOSE_OR_MISSING_PANELS_TYPE',
  },
  floodFire: {
    yes: 'YES_CONDITION_HAS_FLOOD_OR_FIRE_DAMAGE_TYPE',
    no: 'NO_CONDITION_HAS_FLOOD_OR_FIRE_DAMAGE_TYPE',
  },
};

const PEDDLE_OWNERSHIP_TITLE = {
  clean: 'CLEAN_OWNERSHIP_TITLE_TYPE',
  salvage_or_rebuilt: 'SALVAGE_OR_REBUILT_OWNERSHIP_TITLE_TYPE',
  missing: 'MISSING_OWNERSHIP_TITLE_TYPE',
};

const PEDDLE_WHEELS = {
  good: 'GOOD_CONDITION_WHEELS_TYPE',
  flat: 'SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE',
  missing: 'SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE',
};

/** Order matters: first matching pattern wins for yes/no steps. */
const YES_NO_HASH_RULES = [
  { pattern: /working-battery|has-working-battery/i, key: 'battery' },
  { pattern: /\bkey\b|have.*key/i, key: 'hasKey' },
  { pattern: /start/i, key: 'starts', skipIf: /drive/i },
  { pattern: /drive|drivable|move under/i, key: 'drives' },
  { pattern: /catalytic/i, key: 'catalyticPresent' },
  { pattern: /exterior|body damage|rust/i, key: 'exteriorGood' },
  { pattern: /glass|mirror|light/i, key: 'fallbackYesNo' },
  { pattern: /airbag/i, key: 'fallbackYesNo' },
  { pattern: /interior/i, key: 'fallbackYesNo' },
];

function defaultPeddleAnswers(overrides = {}) {
  return {
    ownershipFinancial: PEDDLE_OWNERSHIP_FINANCIAL.outright,
    ownershipTitle: PEDDLE_OWNERSHIP_TITLE.clean,
    wheels: PEDDLE_WHEELS.good,
    battery: 'yes',
    hasKey: 'yes',
    drivability: 'drives',
    catalyticPresent: 'yes',
    exteriorGood: 'yes',
    panelsAttached: 'yes',
    interiorGood: 'yes',
    glassIntact: 'yes',
    floodFire: 'no',
    fallbackYesNo: 'yes',
    ...overrides,
  };
}

function normalizeYesNo(value) {
  if (value === true || value === 'true') return 'yes';
  if (value === false || value === 'false') return 'no';
  const s = String(value || '').toLowerCase();
  if (s === 'no' || s === 'n') return 'no';
  return 'yes';
}

function answerKeyForHash(hash) {
  for (const rule of YES_NO_HASH_RULES) {
    if (rule.skipIf && rule.skipIf.test(hash) && rule.pattern.test(hash) && rule.key === 'starts') {
      continue;
    }
    if (rule.pattern.test(hash)) return rule.key;
  }
  return 'fallbackYesNo';
}

function radioNameForHash(hash, answers) {
  if (/working-battery|has-working-battery/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.battery[normalizeYesNo(answers.battery) === 'yes' ? 'yes' : 'no'];
  }
  if (/\bkey\b|have.*key/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.hasKey[normalizeYesNo(answers.hasKey) === 'yes' ? 'yes' : 'no'];
  }
  if (/condition-starts|starts-question/i.test(hash) && !/drives-question|condition-drives/i.test(hash)) {
    return null;
  }
  if (/condition-drives|drives-question/i.test(hash)) {
    return null;
  }
  if (/catalytic/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.catalyticPresent[
      normalizeYesNo(answers.catalyticPresent) === 'yes' ? 'yes' : 'no'
    ];
  }
  if (/has-exterior-damage|exterior damage|body damage/i.test(hash) && !/panels/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.exteriorGood[
      normalizeYesNo(answers.exteriorGood) === 'yes' ? 'yes' : 'no'
    ];
  }
  if (/loose-or-missing-panels/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.panelsAttached[
      normalizeYesNo(answers.panelsAttached) === 'yes' ? 'yes' : 'no'
    ];
  }
  if (/glass/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.glassIntact[
      normalizeYesNo(answers.glassIntact || answers.fallbackYesNo) === 'yes' ? 'yes' : 'no'
    ];
  }
  if (/has-interior-damage|interior/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.interiorGood[
      normalizeYesNo(answers.interiorGood || answers.fallbackYesNo) === 'yes' ? 'yes' : 'no'
    ];
  }
  if (/engine/i.test(hash)) {
    return PEDDLE_CONDITION_RADIO.engineIntact.yes;
  }
  if (/airbag/i.test(hash)) {
    const ok = normalizeYesNo(answers.fallbackYesNo) === 'yes';
    return PEDDLE_CONDITION_RADIO.airbagsOk[ok ? 'yes' : 'no'];
  }
  if (/flood-or-fire/i.test(hash)) {
    const noDamage = normalizeYesNo(answers.floodFire) === 'no';
    return PEDDLE_CONDITION_RADIO.floodFire[noDamage ? 'no' : 'yes'];
  }
  if (/ownership-financial/i.test(hash)) {
    return answers.ownershipFinancial;
  }
  if (/ownership-title/i.test(hash)) {
    return answers.ownershipTitle;
  }
  return null;
}

module.exports = {
  PEDDLE_OWNERSHIP_FINANCIAL,
  PEDDLE_OWNERSHIP_TITLE,
  PEDDLE_WHEELS,
  PEDDLE_CONDITION_RADIO,
  YES_NO_HASH_RULES,
  defaultPeddleAnswers,
  normalizeYesNo,
  answerKeyForHash,
  radioNameForHash,
};