import { parseMileageInput, MAX_ODOMETER_MILES } from './pricingEngine';
import { isModelComplete } from './g2gOfferWizard';

/** TCJ seller condition flow — lab build only (G2G_USE_PEDDLE flag). */
export const TCJ_CORNERS = ['FL', 'FR', 'RL', 'RR'];

export const TCJ_CORNER_LABELS = {
  FL: 'Front left (driver side)',
  FR: 'Front right',
  RL: 'Rear left (driver side)',
  RR: 'Rear right',
};

export const TCJ_TITLE = {
  clean: 'clean',
  salvage: 'salvage',
  none: 'none',
  lien: 'lien',
};

export const TCJ_TITLE_OPTIONS = [
  { id: TCJ_TITLE.clean, label: 'Clean title in my name' },
  { id: TCJ_TITLE.salvage, label: 'Salvage or rebuilt title' },
  { id: TCJ_TITLE.none, label: 'No title (lost, never issued, or electronic only)' },
  { id: TCJ_TITLE.lien, label: 'Unreleased lien on title' },
];

export const TCJ_WHEELS = {
  mounted: 'mounted',
  flat: 'flat',
  removed: 'removed',
};

export const TCJ_WHEELS_OPTIONS = [
  { id: TCJ_WHEELS.mounted, label: 'All wheels mounted and tires hold air' },
  { id: TCJ_WHEELS.flat, label: 'One or more flat tires' },
  { id: TCJ_WHEELS.removed, label: 'One or more wheels removed' },
];

export const TCJ_MECHANICAL = {
  drives: 'drives',
  starts: 'starts',
  dead: 'dead',
};

export const TCJ_MECHANICAL_OPTIONS = [
  { id: TCJ_MECHANICAL.drives, label: 'Starts, runs, and drives' },
  { id: TCJ_MECHANICAL.starts, label: 'Starts but does not drive safely' },
  { id: TCJ_MECHANICAL.dead, label: 'Does not start or run' },
];

export const TCJ_MISSING_PARTS_OPTIONS = [
  { id: 'none', label: 'No mechanical parts removed' },
  { id: 'battery', label: 'Only the battery is removed' },
  { id: 'engine_parts', label: 'Parts of engine or transmission removed' },
  { id: 'engine_or_transmission', label: 'Entire engine or transmission removed' },
];

export const TCJ_WIZARD_STEP_IDS = {
  vehicle: 'vehicle',
  location: 'location',
  title: 'tcj_title',
  wheels: 'tcj_wheels',
  mechanical: 'tcj_mechanical',
  bodyDamage: 'tcj_body_damage',
  panels: 'tcj_panels',
  glass: 'tcj_glass',
  finalDetails: 'tcj_final',
};

export const TCJ_WIZARD_STEP_LABELS = {
  [TCJ_WIZARD_STEP_IDS.vehicle]: 'Your vehicle',
  [TCJ_WIZARD_STEP_IDS.location]: 'Location & mileage',
  [TCJ_WIZARD_STEP_IDS.title]: 'Title & ownership',
  [TCJ_WIZARD_STEP_IDS.wheels]: 'Wheels & tires',
  [TCJ_WIZARD_STEP_IDS.mechanical]: 'Mechanical condition',
  [TCJ_WIZARD_STEP_IDS.bodyDamage]: 'Exterior damage',
  [TCJ_WIZARD_STEP_IDS.panels]: 'Body panels',
  [TCJ_WIZARD_STEP_IDS.glass]: 'Lights, mirrors & glass',
  [TCJ_WIZARD_STEP_IDS.finalDetails]: 'Final details',
};

export function initialTcjAnswers() {
  return {
    title: null,
    wheels: null,
    tireCorners: [],
    mechanical: null,
    keys: null,
    missingParts: null,
    bodyDamage: null,
    bodyDamageCorners: [],
    panels: null,
    loosePanelCorners: [],
    glass: null,
    glassCorners: [],
    interior: null,
    floodFire: null,
    converter: null,
    comments: '',
  };
}

export function tcjNeedsTireCorners(wheels) {
  return wheels === TCJ_WHEELS.flat || wheels === TCJ_WHEELS.removed;
}

export function tcjNeedsLoosePanelCorners(panels) {
  return panels === 'loose';
}

export function buildTcjWizardStepOrder({ skipVehicleStep }) {
  const tail = [
    TCJ_WIZARD_STEP_IDS.location,
    TCJ_WIZARD_STEP_IDS.title,
    TCJ_WIZARD_STEP_IDS.wheels,
    TCJ_WIZARD_STEP_IDS.mechanical,
    TCJ_WIZARD_STEP_IDS.bodyDamage,
    TCJ_WIZARD_STEP_IDS.panels,
    TCJ_WIZARD_STEP_IDS.glass,
    TCJ_WIZARD_STEP_IDS.finalDetails,
  ];
  if (skipVehicleStep) return tail;
  return [TCJ_WIZARD_STEP_IDS.vehicle, ...tail];
}

function cornersOk(corners, required) {
  if (!required) return true;
  return Array.isArray(corners) && corners.length > 0;
}

/** @param {object} state — includes spread of initialTcjAnswers fields at top level */
export function validateTcjWizardStep(stepId, state) {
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
    tcjTitle,
    tcjWheels,
    tcjTireCorners,
    tcjMechanical,
    tcjKeys,
    tcjMissingParts,
    tcjBodyDamage,
    tcjBodyDamageCorners,
    tcjPanels,
    tcjLoosePanelCorners,
    tcjGlass,
    tcjGlassCorners,
    tcjInterior,
    tcjFloodFire,
    tcjConverter,
  } = state;

  switch (stepId) {
    case TCJ_WIZARD_STEP_IDS.vehicle:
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

    case TCJ_WIZARD_STEP_IDS.location: {
      const zipDigits = String(zip || '').replace(/\D/g, '');
      if (zipDigits.length < 5) return 'Enter a 5-digit ZIP code where the vehicle is located.';
      if (parseMileageInput(mileageOdometer) == null) {
        return `Enter odometer miles (1–${MAX_ODOMETER_MILES.toLocaleString()}).`;
      }
      return null;
    }

    case TCJ_WIZARD_STEP_IDS.title:
      if (!tcjTitle) return 'Choose the title situation that best matches your vehicle.';
      return null;

    case TCJ_WIZARD_STEP_IDS.wheels:
      if (!tcjWheels) return 'Choose the wheel and tire condition.';
      if (tcjNeedsTireCorners(tcjWheels) && !cornersOk(tcjTireCorners, true)) {
        return 'Mark which corners have flat tires or missing wheels.';
      }
      return null;

    case TCJ_WIZARD_STEP_IDS.mechanical:
      if (!tcjMechanical) return 'Choose whether the vehicle starts and drives.';
      if (tcjMechanical === TCJ_MECHANICAL.dead) {
        if (tcjKeys == null) return 'Say whether you have the keys.';
        if (!tcjMissingParts) return 'Say whether any mechanical parts are missing under the hood.';
      }
      return null;

    case TCJ_WIZARD_STEP_IDS.bodyDamage:
      if (!tcjBodyDamage) return 'Choose whether the body has damage larger than a baseball.';
      if (tcjBodyDamage === 'damaged' && !cornersOk(tcjBodyDamageCorners, true)) {
        return 'Mark the corners nearest the exterior damage.';
      }
      return null;

    case TCJ_WIZARD_STEP_IDS.panels:
      if (!tcjPanels) return 'Say whether all body panels are attached.';
      if (tcjNeedsLoosePanelCorners(tcjPanels) && !cornersOk(tcjLoosePanelCorners, true)) {
        return 'Mark where panels are loose or missing.';
      }
      return null;

    case TCJ_WIZARD_STEP_IDS.glass:
      if (!tcjGlass) return 'Say whether lights, mirrors, or glass are damaged.';
      if (tcjGlass === 'damaged' && !cornersOk(tcjGlassCorners, true)) {
        return 'Mark the corners nearest the broken glass, lights, or mirrors.';
      }
      return null;

    case TCJ_WIZARD_STEP_IDS.finalDetails:
      if (!tcjInterior) return 'Answer about interior damage.';
      if (!tcjFloodFire) return 'Answer about water or fire damage.';
      if (!tcjConverter) return 'Answer about the catalytic converter.';
      return null;

    default:
      return null;
  }
}

export function buildTcjAnswersPayload(state) {
  const {
    tcjTitle,
    tcjWheels,
    tcjTireCorners,
    tcjMechanical,
    tcjKeys,
    tcjMissingParts,
    tcjBodyDamage,
    tcjBodyDamageCorners,
    tcjPanels,
    tcjLoosePanelCorners,
    tcjGlass,
    tcjGlassCorners,
    tcjInterior,
    tcjFloodFire,
    tcjConverter,
    tcjComments,
  } = state;

  return {
    title: tcjTitle,
    wheels: tcjWheels,
    tireCorners: tcjTireCorners || [],
    mechanical: tcjMechanical,
    keys: tcjMechanical === TCJ_MECHANICAL.dead ? tcjKeys : undefined,
    missingParts: tcjMechanical === TCJ_MECHANICAL.dead ? tcjMissingParts : undefined,
    bodyDamage: tcjBodyDamage,
    bodyDamageCorners: tcjBodyDamageCorners || [],
    panels: tcjPanels,
    loosePanelCorners: tcjLoosePanelCorners || [],
    glass: tcjGlass,
    glassCorners: tcjGlassCorners || [],
    interior: tcjInterior,
    floodFire: tcjFloodFire,
    converter: tcjConverter,
    comments: String(tcjComments || '').trim(),
  };
}

export function tcjValidationComplete(state) {
  const steps = buildTcjWizardStepOrder({ skipVehicleStep: false });
  for (const stepId of steps) {
    if (stepId === TCJ_WIZARD_STEP_IDS.vehicle && state.skipVehicleStep) continue;
    const err = validateTcjWizardStep(stepId, state);
    if (err) return err;
  }
  return null;
}