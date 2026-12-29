import { parseMileageInput, MAX_ODOMETER_MILES, START_DRIVE, TIRE_CONDITION } from './pricingEngine';
import { isModelComplete } from './g2gOfferWizard';

/** Lab-only wizard steps aligned with Peddle instant-offer (not production G2G pricing). */
export const PEDDLE_WIZARD_STEP_IDS = {
  vehicle: 'vehicle',
  location: 'location',
  ownership: 'peddle_ownership',
  wheels: 'peddle_wheels',
  condition: 'peddle_condition',
};

export const PEDDLE_OWNERSHIP_FINANCIAL = {
  outright: 'outright',
  financed: 'financed',
  leased: 'leased',
};

export const PEDDLE_OWNERSHIP_FINANCIAL_OPTIONS = [
  { id: PEDDLE_OWNERSHIP_FINANCIAL.outright, label: 'Paid off — I own it outright' },
  { id: PEDDLE_OWNERSHIP_FINANCIAL.financed, label: 'Still making payments (financed)' },
  { id: PEDDLE_OWNERSHIP_FINANCIAL.leased, label: 'Leased' },
];

export const PEDDLE_WIZARD_STEP_LABELS = {
  [PEDDLE_WIZARD_STEP_IDS.vehicle]: 'Your vehicle',
  [PEDDLE_WIZARD_STEP_IDS.location]: 'Location & mileage',
  [PEDDLE_WIZARD_STEP_IDS.ownership]: 'Ownership',
  [PEDDLE_WIZARD_STEP_IDS.wheels]: 'Wheels & tires',
  [PEDDLE_WIZARD_STEP_IDS.condition]: 'Condition',
};

export function buildPeddleWizardStepOrder({ skipVehicleStep }) {
  const tail = [
    PEDDLE_WIZARD_STEP_IDS.location,
    PEDDLE_WIZARD_STEP_IDS.ownership,
    PEDDLE_WIZARD_STEP_IDS.wheels,
    PEDDLE_WIZARD_STEP_IDS.condition,
  ];
  if (skipVehicleStep) return tail;
  return [PEDDLE_WIZARD_STEP_IDS.vehicle, ...tail];
}

/**
 * Explicit answers for Playwright — keys match backend peddleAnswerCatalog.
 * @param {object} state
 */
export function buildPeddleAnswersPayload(state) {
  const {
    peddleOwnershipFinancial,
    titleStatus,
    tireCondition,
    battery,
    key,
    startDrive,
    catalytic,
    exterior,
  } = state;

  const financialRadio = {
    [PEDDLE_OWNERSHIP_FINANCIAL.outright]: 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE',
    [PEDDLE_OWNERSHIP_FINANCIAL.financed]: 'FINANCE_OWNERSHIP_FINANCIAL_TYPE',
    [PEDDLE_OWNERSHIP_FINANCIAL.leased]: 'LEASE_OWNERSHIP_FINANCIAL_TYPE',
  }[peddleOwnershipFinancial] || 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE';

  const title = String(titleStatus || 'clean').toLowerCase();
  let titleRadio = 'CLEAN_OWNERSHIP_TITLE_TYPE';
  if (title === 'salvage' || title === 'rebuilt' || title === 'parts_only') {
    titleRadio = 'SALVAGE_OR_REBUILT_OWNERSHIP_TITLE_TYPE';
  } else if (title === 'missing' || title === 'no_title' || title === 'missing_unknown') {
    titleRadio = 'MISSING_OWNERSHIP_TITLE_TYPE';
  }

  let wheelsRadio = 'GOOD_CONDITION_WHEELS_TYPE';
  const tires = String(tireCondition || '').toLowerCase();
  if (tires === TIRE_CONDITION.missing) {
    wheelsRadio = 'SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE';
  } else if (tires === TIRE_CONDITION.flat) {
    wheelsRadio = 'SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE';
  }

  let drivability = 'does_not_start';
  if (key !== 'no' && startDrive === START_DRIVE.starts_drives) {
    drivability = 'drives';
  } else if (key !== 'no' && startDrive === START_DRIVE.starts_not_drives) {
    drivability = 'starts';
  }

  const cat = String(catalytic || '').toLowerCase();
  const catalyticPresent = cat === 'missing' ? 'no' : 'yes';

  const ext = String(exterior || '').toLowerCase();
  const exteriorGood = ext === 'no_major' || !ext ? 'yes' : 'no';

  return {
    ownershipFinancial: financialRadio,
    ownershipTitle: titleRadio,
    wheels: wheelsRadio,
    battery: battery === 'no' ? 'no' : 'yes',
    hasKey: key === 'no' ? 'no' : 'yes',
    drivability,
    catalyticPresent,
    exteriorGood,
    fallbackYesNo: 'yes',
  };
}

export function validatePeddleWizardStep(stepId, state) {
  const {
    entryMode,
    year,
    makeSelect,
    makeOther,
    modelSelect,
    modelOther,
    vinStepAcknowledged,
    zip,
    mileageOdometer,
    peddleOwnershipFinancial,
    titleStatus,
    tireCondition,
    battery,
    key,
    startDrive,
    catalytic,
    exterior,
  } = state;

  switch (stepId) {
    case PEDDLE_WIZARD_STEP_IDS.vehicle:
      if (entryMode === 'vin') {
        if (!vinStepAcknowledged || !String(year || '').trim()) {
          return 'Decode your VIN and confirm the vehicle details to continue.';
        }
        if (!isModelComplete(makeSelect, makeOther, modelSelect, modelOther)) {
          return 'Complete year, make, and model before continuing.';
        }
        return null;
      }
      if (!String(year || '').trim()) return 'Select the vehicle year.';
      if (!makeSelect) return 'Select the vehicle make.';
      if (!isModelComplete(makeSelect, makeOther, modelSelect, modelOther)) {
        return 'Select or enter the vehicle model.';
      }
      return null;

    case PEDDLE_WIZARD_STEP_IDS.location: {
      const zipDigits = String(zip || '').replace(/\D/g, '');
      if (zipDigits.length < 5) return 'Enter a 5-digit ZIP code where the vehicle is located.';
      if (parseMileageInput(mileageOdometer) == null) {
        return `Enter odometer miles (1–${MAX_ODOMETER_MILES.toLocaleString()}).`;
      }
      return null;
    }

    case PEDDLE_WIZARD_STEP_IDS.ownership:
      if (!peddleOwnershipFinancial) return 'Choose how the vehicle is owned.';
      if (!titleStatus) return 'Choose title status.';
      return null;

    case PEDDLE_WIZARD_STEP_IDS.wheels:
      if (tireCondition == null) return 'Choose the tire and wheel condition.';
      return null;

    case PEDDLE_WIZARD_STEP_IDS.condition:
      if (battery == null) return 'Answer whether the battery is installed and working.';
      if (key == null) return 'Answer whether you have the key.';
      if (startDrive == null) return 'Choose whether the vehicle starts and drives.';
      if (catalytic == null) return 'Answer about the catalytic converter.';
      if (exterior == null) return 'Choose the exterior condition.';
      return null;

    default:
      return null;
  }
}