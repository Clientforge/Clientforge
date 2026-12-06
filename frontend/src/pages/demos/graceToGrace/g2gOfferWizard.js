import { parseMileageInput, MAX_ODOMETER_MILES } from './pricingEngine';
import { OTHER_VALUE } from './vehicleCatalog';

export const WIZARD_STEP_IDS = {
  vehicle: 'vehicle',
  location: 'location',
  runs: 'runs',
  startDrive: 'startDrive',
  tires: 'tires',
  parts: 'parts',
  bodyA: 'bodyA',
  bodyB: 'bodyB',
};

export function isModelComplete(makeSelect, makeOther, modelSelect, modelOther) {
  if (!makeSelect) return false;
  if (makeSelect === OTHER_VALUE) {
    return Boolean(makeOther.trim() && modelOther.trim());
  }
  if (!modelSelect) return false;
  if (modelSelect === OTHER_VALUE) {
    return Boolean(modelOther.trim());
  }
  return true;
}

/** @param {{ skipVehicleStep: boolean }} options */
export function buildWizardStepOrder({ skipVehicleStep }) {
  const condition = [
    WIZARD_STEP_IDS.location,
    WIZARD_STEP_IDS.runs,
    WIZARD_STEP_IDS.startDrive,
    WIZARD_STEP_IDS.tires,
    WIZARD_STEP_IDS.parts,
    WIZARD_STEP_IDS.bodyA,
    WIZARD_STEP_IDS.bodyB,
  ];
  if (skipVehicleStep) return condition;
  return [WIZARD_STEP_IDS.vehicle, ...condition];
}

export const WIZARD_STEP_LABELS = {
  [WIZARD_STEP_IDS.vehicle]: 'Your vehicle',
  [WIZARD_STEP_IDS.location]: 'Location & mileage',
  [WIZARD_STEP_IDS.runs]: 'Battery & keys',
  [WIZARD_STEP_IDS.startDrive]: 'Start & drive',
  [WIZARD_STEP_IDS.tires]: 'Tires & exterior',
  [WIZARD_STEP_IDS.parts]: 'Glass, cat & interior',
  [WIZARD_STEP_IDS.bodyA]: 'Body damage (1 of 2)',
  [WIZARD_STEP_IDS.bodyB]: 'Body damage (2 of 2)',
};

/**
 * @returns {string | null} User-facing error, or null if valid
 */
export function validateWizardStep(stepId, state) {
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
    battery,
    key,
    startDrive,
    tireCondition,
    exterior,
    exteriorComplete,
    catalytic,
    interiorQuality,
    bodyDamage,
  } = state;

  switch (stepId) {
    case WIZARD_STEP_IDS.vehicle:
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

    case WIZARD_STEP_IDS.location: {
      const zipDigits = String(zip || '').replace(/\D/g, '');
      if (zipDigits.length < 5) return 'Enter a 5-digit ZIP code where the vehicle is located.';
      if (parseMileageInput(mileageOdometer) == null) {
        return `Enter odometer miles (1–${MAX_ODOMETER_MILES.toLocaleString()}).`;
      }
      return null;
    }

    case WIZARD_STEP_IDS.runs:
      if (battery == null) return 'Answer whether the battery is installed and working.';
      if (key == null) return 'Answer whether you have the key.';
      return null;

    case WIZARD_STEP_IDS.startDrive:
      if (startDrive == null) return 'Choose whether the vehicle starts and drives.';
      return null;

    case WIZARD_STEP_IDS.tires:
      if (tireCondition == null) return 'Choose the tire condition.';
      if (exterior == null) return 'Choose the exterior condition.';
      if (exteriorComplete == null) return 'Choose whether exterior parts are attached.';
      return null;

    case WIZARD_STEP_IDS.parts:
      if (bodyDamage.glass == null) return 'Answer about glass, mirrors & lights.';
      if (catalytic == null) return 'Answer about the catalytic converter.';
      if (interiorQuality == null) return 'Choose the interior condition.';
      return null;

    case WIZARD_STEP_IDS.bodyA:
    case WIZARD_STEP_IDS.bodyB:
      return null;

    default:
      return null;
  }
}

/** Map legacy flow progress to first incomplete wizard index */
export function initialWizardIndexFromForm(state, stepOrder) {
  for (let i = 0; i < stepOrder.length; i += 1) {
    if (validateWizardStep(stepOrder[i], state) != null) {
      return i;
    }
  }
  return Math.max(0, stepOrder.length - 1);
}