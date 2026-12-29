import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  parseMileageInput,
  formatMileageDisplay,
  MAX_ODOMETER_MILES,
  BODY_STRUCTURAL_KEYS,
  BODY_PANEL_LABELS,
  TITLE_STATUS_OPTIONS,
  START_DRIVE,
  EXTERIOR,
  EXTERIOR_COMPLETE,
  CATALYTIC,
  INTERIOR_QUALITY,
  TIRE_CONDITION,
} from './pricingEngine';
import {
  postGraceEstimate,
  postGraceSellIntent,
  postG2gLeadStart,
  postG2gNotifyEstimate,
} from './graceEstimateApi';
import { G2G_SHOW_LAB_OFFER_PRICE, G2G_USE_PEDDLE } from './g2gBase';
import { getOrCreateG2gSessionId } from './g2gSession';
import { loadG2gContact, saveG2gContact } from './g2gContactStorage';
import { saveG2gSeoLocationSlug } from './g2gSeoStorage';
import { BRAND } from './constants';
import { lookupUsZipCityState } from './zipLookup';
import { decodeVin, isValidVinFormat, normalizeVin } from './vinDecode';
import {
  OTHER_VALUE,
  VEHICLE_YEARS,
  VEHICLE_MAKES,
  MODELS_BY_MAKE,
  matchMakeToCatalog,
  matchModelToCatalog,
  coerceDecodedYear,
} from './vehicleCatalog';
import {
  formatOfferRange,
  formatPointOffer,
  formatPointOfferUsd,
  getDisplayRangeLoHi,
  hasDisplayableOffer,
} from './displayOffer';
import OfferPricingDisplay from './OfferPricingDisplay';
import G2gPhotoUploadPanel from './G2gPhotoUploadPanel';
import { pickRandomReviewMessage } from './reviewMessages';

function labOfferSubtitle(result) {
  if (!result?.meta) return 'Staging lab estimate — not a guaranteed final offer.';
  if (result.meta.externalFallback) {
    return 'External quoter was unavailable; showing an internal estimate range for this lab test.';
  }
  if (result.meta.labProvider === 'tcj' || result.meta.estimator === 'tcj_playwright') {
    return 'Instant quote from The Clunker Junker (staging lab). Amount may change after review.';
  }
  if (result.meta.labProvider === 'peddle' || result.meta.estimator === 'peddle_playwright') {
    return 'Instant quote from Peddle (staging lab). Amount may change after review.';
  }
  return 'Staging lab market estimate — not a guaranteed final offer.';
}

function reviewMessageAfterEstimate(range) {
  if (G2G_SHOW_LAB_OFFER_PRICE && hasDisplayableOffer(range)) {
    return labOfferSubtitle(range);
  }
  return pickRandomReviewMessage();
}
import G2GHeroVehicleForm from './G2GHeroVehicleForm';
import { useG2gEmbed } from './useG2gEmbed';
import {
  WIZARD_STEP_IDS,
  WIZARD_STEP_LABELS,
  buildWizardStepOrder,
  validateWizardStep,
  isModelComplete,
} from './g2gOfferWizard';
import {
  PEDDLE_WIZARD_STEP_IDS,
  PEDDLE_WIZARD_STEP_LABELS,
  PEDDLE_OWNERSHIP_FINANCIAL,
  PEDDLE_OWNERSHIP_FINANCIAL_OPTIONS,
  buildPeddleWizardStepOrder,
  validatePeddleWizardStep,
  buildPeddleAnswersPayload,
} from './g2gOfferPeddleWizard';

function hasYmmSearchParams(searchParams) {
  return Boolean(
    searchParams.get('year')?.trim()
      && searchParams.get('make')?.trim()
      && searchParams.get('model')?.trim(),
  );
}

function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '').trim();
  }
}

/** Stable key so YMM deep link re-applies when hero query changes (SPA navigation). */
function ymmDeepLinkSignature(searchParams) {
  const rawYear = searchParams.get('year')?.trim();
  const rawMake = searchParams.get('make')?.trim();
  const rawModel = searchParams.get('model')?.trim();
  if (!rawYear || !rawMake || !rawModel) return '';
  return `${rawYear}\0${rawMake}\0${rawModel}`;
}

const BODY_PANEL_KEYS_A = ['front', 'rear', 'left', 'right'];
const BODY_PANEL_KEYS_B = ['engine', 'flood', 'fire'];

function WizardProgress({ stepIndex, totalSteps, stepTitle }) {
  const current = stepIndex + 1;
  const pct = totalSteps > 0 ? Math.round((current / totalSteps) * 100) : 0;
  const valueText = `Step ${current} of ${totalSteps} — ${stepTitle}`;
  return (
    <div className="g2g-wizard-progress g2g-wizard-progress--sticky" role="group" aria-labelledby="g2g-wizard-progress-label">
      <p id="g2g-wizard-progress-label" className="g2g-wizard-progress__text">
        Step {current} of {totalSteps}
        <span className="g2g-wizard-progress__name">{stepTitle}</span>
      </p>
      <div
        className="g2g-wizard-progress__track"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={totalSteps}
        aria-valuenow={current}
        aria-valuetext={valueText}
      >
        <div className="g2g-wizard-progress__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function WizardStepCard({ children, stepRef }) {
  return (
    <div ref={stepRef} className="g2g-wizard-step g2g-flow-block g2g-flow-block--current">
      {children}
    </div>
  );
}

function YesNoRow({ label, value, onChange, groupId, hint }) {
  return (
    <div className="g2g-toggle-row">
      <span className="g2g-toggle-label" id={`${groupId}-label`}>
        {label}
      </span>
      <div className="g2g-segment" role="group" aria-labelledby={`${groupId}-label`}>
        <button
          type="button"
          className={value === 'yes' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('yes')}
        >
          Yes
        </button>
        <button
          type="button"
          className={value === 'no' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('no')}
        >
          No
        </button>
      </div>
      {hint ? <p className="g2g-field-hint" style={{ width: '100%', margin: '0.25rem 0 0' }}>{hint}</p> : null}
    </div>
  );
}

function StartDriveRow({ value, onChange, groupId, locked, lockHint }) {
  return (
    <div className="g2g-damage-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        Start &amp; drive
      </span>
      <div
        className="g2g-segment g2g-segment--wide g2g-segment--triple g2g-segment--stack"
        role="group"
        aria-labelledby={`${groupId}-label`}
      >
        <button
          type="button"
          className={value === START_DRIVE.starts_drives ? 'g2g-segment--active' : ''}
          disabled={locked}
          onClick={() => !locked && onChange(START_DRIVE.starts_drives)}
        >
          Yes — starts and drives
        </button>
        <button
          type="button"
          className={value === START_DRIVE.starts_not_drives ? 'g2g-segment--active' : ''}
          disabled={locked}
          onClick={() => !locked && onChange(START_DRIVE.starts_not_drives)}
        >
          Starts but does not drive
        </button>
        <button
          type="button"
          className={value === START_DRIVE.does_not_start ? 'g2g-segment--active' : ''}
          disabled={locked}
          onClick={() => !locked && onChange(START_DRIVE.does_not_start)}
        >
          Does not start (or requires a jump)
        </button>
      </div>
      {lockHint ? (
        <p className="g2g-field-hint" style={{ width: '100%', margin: '0.35rem 0 0' }}>
          {lockHint}
        </p>
      ) : null}
    </div>
  );
}

function TwoOptionRow({ label, value, onChange, groupId, leftValue, rightValue, leftLabel, rightLabel }) {
  return (
    <div className="g2g-damage-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        {label}
      </span>
      <div className="g2g-segment g2g-segment--wide" role="group" aria-labelledby={`${groupId}-label`}>
        <button
          type="button"
          className={value != null && value === leftValue ? 'g2g-segment--active' : ''}
          onClick={() => onChange(leftValue)}
        >
          {leftLabel}
        </button>
        <button
          type="button"
          className={value != null && value === rightValue ? 'g2g-segment--active' : ''}
          onClick={() => onChange(rightValue)}
        >
          {rightLabel}
        </button>
      </div>
    </div>
  );
}

function TireConditionRow({ value, onChange, groupId }) {
  return (
    <div className="g2g-damage-row g2g-tire-condition-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        What is the condition of the tires?
      </span>
      <div
        className="g2g-segment g2g-segment--wide g2g-segment--triple g2g-segment--stack"
        role="group"
        aria-labelledby={`${groupId}-label`}
      >
        <button
          type="button"
          className={value === TIRE_CONDITION.all_ok ? 'g2g-segment--active' : ''}
          onClick={() => onChange(TIRE_CONDITION.all_ok)}
        >
          Yes, all tires are inflated and attached
        </button>
        <button
          type="button"
          className={value === TIRE_CONDITION.flat ? 'g2g-segment--active' : ''}
          onClick={() => onChange(TIRE_CONDITION.flat)}
        >
          No, one or more tires is flat
        </button>
        <button
          type="button"
          className={value === TIRE_CONDITION.missing ? 'g2g-segment--active' : ''}
          onClick={() => onChange(TIRE_CONDITION.missing)}
        >
          No, one or more tires is missing
        </button>
      </div>
    </div>
  );
}

function DamageRow({ label, value, onChange, groupId }) {
  return (
    <div className="g2g-damage-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        {label}
      </span>
      <div className="g2g-segment g2g-segment--wide" role="group" aria-labelledby={`${groupId}-label`}>
        <button
          type="button"
          className={value === 'none' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('none')}
        >
          No damage
        </button>
        <button
          type="button"
          className={value === 'some' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('some')}
        >
          Some damage
        </button>
      </div>
    </div>
  );
}

const initialBody = () => ({
  front: 'none',
  rear: 'none',
  left: 'none',
  right: 'none',
  engine: 'none',
  flood: 'none',
  fire: 'none',
  glass: null,
  airbag: 'none',
});

function legacyTireFieldsFromCondition(tireCondition) {
  if (tireCondition === TIRE_CONDITION.all_ok) {
    return { tiresInflated: 'yes', tiresAttached: 'yes' };
  }
  if (tireCondition === TIRE_CONDITION.flat) {
    return { tiresInflated: 'no', tiresAttached: 'yes' };
  }
  if (tireCondition === TIRE_CONDITION.missing) {
    return { tiresInflated: 'yes', tiresAttached: 'no' };
  }
  return { tiresInflated: null, tiresAttached: null };
}

function buildSellConditionSummary({
  titleStatus,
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
}) {
  const parsedMi = parseMileageInput(mileageOdometer);
  const mi = parsedMi != null ? formatMileageDisplay(parsedMi) : '—';
  const damagedPanels = BODY_STRUCTURAL_KEYS.filter((k) => bodyDamage[k] === 'some')
    .map((k) => BODY_PANEL_LABELS[k])
    .join(', ');
  const parts = [
    `title:${titleStatus}`,
    `mi:${mi}`,
    `drive:${startDrive}`,
    `bat:${battery}`,
    `key:${key}`,
    `tires:${tireCondition}`,
    `ext:${exterior}/${exteriorComplete}`,
    `cat:${catalytic}`,
    `int:${interiorQuality}`,
    `glass:${bodyDamage.glass}`,
    bodyDamage.airbag === 'some' ? 'airbag:deployed' : 'airbag:ok',
  ];
  if (damagedPanels) parts.push(`panels:${damagedPanels}`);
  return parts.join(' · ').slice(0, 500);
}

export default function G2GOffer() {
  const wizardStepRef = useRef(null);
  const leadGateRef = useRef(null);
  const vinFirstInputRef = useRef(null);
  const [searchParams] = useSearchParams();
  const { embedded, embedSearch } = useG2gEmbed();
  const vinDeepLinkApplied = useRef(false);
  const ymmDeepLinkKeyRef = useRef('');

  const [contact, setContact] = useState(() => loadG2gContact());
  const [leadFirstName, setLeadFirstName] = useState(() => loadG2gContact()?.firstName || '');
  const [leadPhone, setLeadPhone] = useState(() => loadG2gContact()?.phone || '');
  const [leadEmail, setLeadEmail] = useState(() => loadG2gContact()?.email || '');
  const [leadZip, setLeadZip] = useState(() => loadG2gContact()?.zip || '');
  const [leadCity, setLeadCity] = useState(() => loadG2gContact()?.city || '');
  const [leadState, setLeadState] = useState(() => loadG2gContact()?.state || '');

  useEffect(() => {
    const loc = searchParams.get('location');
    const zipParam = searchParams.get('zip');
    if (loc) saveG2gSeoLocationSlug(loc);
    if (zipParam) {
      const digits = zipParam.replace(/\D/g, '').slice(0, 5);
      if (digits.length === 5) setLeadZip(digits);
    }
  }, [searchParams]);
  const [zipLookupBusy, setZipLookupBusy] = useState(false);
  const [zipLookupErr, setZipLookupErr] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [contactErr, setContactErr] = useState('');
  const [showLeadGate, setShowLeadGate] = useState(false);

  useEffect(() => {
    const digits = leadZip.replace(/\D/g, '').slice(0, 5);
    if (digits.length !== 5) {
      setLeadCity('');
      setLeadState('');
      setZipLookupErr('');
      return undefined;
    }

    let cancelled = false;
    setZipLookupBusy(true);
    setZipLookupErr('');

    lookupUsZipCityState(digits)
      .then((loc) => {
        if (cancelled) return;
        if (!loc) {
          setLeadCity('');
          setLeadState('');
          setZipLookupErr('Could not find city and state for that ZIP. Check the code and try again.');
          return;
        }
        setLeadZip(loc.zip);
        setLeadCity(loc.city);
        setLeadState(loc.state);
        setZipLookupErr('');
      })
      .catch(() => {
        if (!cancelled) {
          setZipLookupErr('Could not look up ZIP right now. Try again in a moment.');
        }
      })
      .finally(() => {
        if (!cancelled) setZipLookupBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [leadZip]);

  const [vin, setVin] = useState('');
  const [decoding, setDecoding] = useState(false);
  const [decodeError, setDecodeError] = useState('');
  const [entryMode, setEntryMode] = useState(null);

  const [year, setYear] = useState('');
  const [makeSelect, setMakeSelect] = useState('');
  const [makeOther, setMakeOther] = useState('');
  const [modelSelect, setModelSelect] = useState('');
  const [modelOther, setModelOther] = useState('');
  const [bodyClass, setBodyClass] = useState('');
  const [engineNote, setEngineNote] = useState('');

  const [mileageOdometer, setMileageOdometer] = useState('');
  const [zip, setZip] = useState('');
  const [titleStatus, setTitleStatus] = useState('clean');
  const [peddleOwnershipFinancial, setPeddleOwnershipFinancial] = useState(
    PEDDLE_OWNERSHIP_FINANCIAL.outright,
  );

  const [vinStepAcknowledged, setVinStepAcknowledged] = useState(false);
  /** Set when decode succeeds; cleared when VIN no longer matches (user edits) or new path. */
  const [lastDecodedVin, setLastDecodedVin] = useState('');
  const [startDrive, setStartDrive] = useState(null);
  const [battery, setBattery] = useState(null);
  const [key, setKey] = useState(null);
  const [tireCondition, setTireCondition] = useState(null);
  const [exterior, setExterior] = useState(null);
  const [exteriorComplete, setExteriorComplete] = useState(null);
  const [catalytic, setCatalytic] = useState(null);
  const [interiorQuality, setInteriorQuality] = useState(null);
  const [bodyDamage, setBodyDamage] = useState(initialBody);

  const [result, setResult] = useState(null);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [sellConsent, setSellConsent] = useState(false);
  const [sellBusy, setSellBusy] = useState(false);
  const [sellErr, setSellErr] = useState('');
  const [sellOk, setSellOk] = useState(false);
  const [photosSubmitted, setPhotosSubmitted] = useState(false);
  const [reviewMessage, setReviewMessage] = useState('');

  useEffect(() => {
    document.title = result
      ? `Your offer — ${BRAND}`
      : `See what your car is worth — ${BRAND}`;
  }, [result]);

  const handleContactSubmit = async (e) => {
    e?.preventDefault();
    setContactErr('');
    if (!leadFirstName.trim() || leadFirstName.trim().length < 2) {
      setContactErr('Enter your first name.');
      return;
    }
    if (!leadPhone.trim()) {
      setContactErr('Enter your phone number.');
      return;
    }
    if (!leadEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leadEmail.trim())) {
      setContactErr('Enter a valid email address.');
      return;
    }
    const zipClean = leadZip.replace(/\D/g, '').slice(0, 5);
    if (zipClean.length !== 5) {
      setContactErr('Enter a valid 5-digit ZIP code.');
      return;
    }
    if (!leadCity.trim() || !leadState.trim()) {
      setContactErr(zipLookupErr || 'Enter your ZIP code and wait for city and state to fill in.');
      return;
    }
    setContactBusy(true);
    try {
      const { leadId } = await postG2gLeadStart({
        firstName: leadFirstName.trim(),
        phone: leadPhone.trim(),
        email: leadEmail.trim(),
        zip: zipClean,
        city: leadCity.trim(),
        state: leadState.trim(),
        sessionId: getOrCreateG2gSessionId(),
      });
      const saved = {
        firstName: leadFirstName.trim(),
        phone: leadPhone.trim(),
        email: leadEmail.trim().toLowerCase(),
        zip: zipClean,
        city: leadCity.trim(),
        state: leadState.trim(),
        leadId: leadId || undefined,
      };
      saveG2gContact(saved);
      setContact(saved);
      setZip(zipClean);
      setShowLeadGate(false);
      await runEstimate(saved);
    } catch (err) {
      setContactErr(err.message || 'Something went wrong.');
    } finally {
      setContactBusy(false);
    }
  };

  const resolveMakeModel = () => {
    const makeFinal =
      makeSelect === OTHER_VALUE ? makeOther.trim() : makeSelect.trim();
    const modelFinal =
      makeSelect === OTHER_VALUE
        ? modelOther.trim()
        : modelSelect === OTHER_VALUE
          ? modelOther.trim()
          : modelSelect.trim();
    return { makeFinal, modelFinal };
  };

  const validateVehicleForEstimate = () => {
    const { makeFinal, modelFinal } = resolveMakeModel();
    if (!year.trim() || !makeFinal || !modelFinal) {
      return { error: 'Complete the vehicle steps: year, make, and model.' };
    }
    const mileageMiles = parseMileageInput(mileageOdometer);
    if (mileageMiles == null) {
      return { error: `Enter odometer miles (1–${MAX_ODOMETER_MILES.toLocaleString()}).` };
    }
    if (!zip.trim() || zip.replace(/\D/g, '').length < 5) {
      return { error: 'Enter a 5-digit ZIP code.' };
    }
    if (G2G_USE_PEDDLE) {
      if (
        !peddleOwnershipFinancial
        || battery == null
        || key == null
        || startDrive == null
        || tireCondition == null
        || exterior == null
        || catalytic == null
      ) {
        return { error: 'Answer each condition question to get an estimate.' };
      }
    } else if (
      battery == null
      || key == null
      || startDrive == null
      || tireCondition == null
      || exterior == null
      || exteriorComplete == null
      || catalytic == null
      || interiorQuality == null
      || bodyDamage.glass == null
    ) {
      return { error: 'Answer each condition question to get an estimate.' };
    }
    return { makeFinal, modelFinal, mileageMiles };
  };

  const runEstimate = async (contactSnapshot) => {
    const validation = validateVehicleForEstimate();
    if (validation.error) {
      setFormError(validation.error);
      return;
    }
    const { makeFinal, modelFinal, mileageMiles } = validation;
    const activeContact = contactSnapshot ?? contact;
    setSubmitting(true);
    const drives = startDrive === START_DRIVE.does_not_start ? 'no' : 'yes';
    const tireLegacy = legacyTireFieldsFromCondition(tireCondition);
    try {
      const peddleAnswers = G2G_USE_PEDDLE
        ? buildPeddleAnswersPayload({
            peddleOwnershipFinancial,
            titleStatus,
            tireCondition,
            battery,
            key,
            startDrive,
            catalytic,
            exterior,
          })
        : undefined;

      const range = await postGraceEstimate({
        sessionId: getOrCreateG2gSessionId(),
        year: year.trim(),
        make: makeFinal,
        model: modelFinal,
        bodyClass,
        zip: zip.trim().replace(/\D/g, '').slice(0, 5),
        mileageMidpoint: String(mileageMiles),
        titleStatus,
        vin: normalizeVin(vin) || undefined,
        ...(activeContact
          ? {
              sellerContact: {
                firstName: activeContact.firstName,
                email: activeContact.email,
                phone: activeContact.phone,
              },
            }
          : {}),
        ...(peddleAnswers ? { peddleAnswers } : {}),
        assessment: {
          startDrive,
          drives,
          battery,
          key,
          tireCondition,
          tiresInflated: tireLegacy.tiresInflated,
          tiresAttached: tireLegacy.tiresAttached,
          exterior,
          exteriorComplete: G2G_USE_PEDDLE ? EXTERIOR_COMPLETE.all : exteriorComplete,
          catalytic,
          interior: G2G_USE_PEDDLE ? INTERIOR_QUALITY.clean : interiorQuality,
          body: bodyDamage,
        },
      });
      setResult(range);
      setReviewMessage(reviewMessageAfterEstimate(range));
      setShowLeadGate(false);
      if (activeContact) {
        const manualReviewRequired = Boolean(range?.meta?.noEstimate);
        const displayRange = manualReviewRequired ? undefined : formatOfferRange(range);
        const rangeLoHi = manualReviewRequired ? null : getDisplayRangeLoHi(range);
        const conditionLabel = buildSellConditionSummary({
          titleStatus,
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
        });
        const zipClean = zip.trim().replace(/\D/g, '').slice(0, 5);
        const miParsed = parseMileageInput(mileageOdometer);
        postG2gNotifyEstimate({
          firstName: activeContact.firstName,
          phone: activeContact.phone,
          email: activeContact.email,
          zip: zipClean,
          city: activeContact.city,
          state: activeContact.state,
          leadId: activeContact.leadId,
          sessionId: getOrCreateG2gSessionId(),
          year: year.trim(),
          make: makeFinal,
          model: modelFinal,
          vin: normalizeVin(vin) || undefined,
          mileage: miParsed != null ? formatMileageDisplay(miParsed) : undefined,
          conditionLabel,
          titleStatus,
          startDrive,
          key,
          tireCondition,
          exterior,
          bodyDamage,
          manualReviewRequired,
          estimateLow: rangeLoHi?.lo ?? (range.low != null ? range.low : undefined),
          estimateHigh: rangeLoHi?.hi ?? (range.high != null ? range.high : undefined),
          estimateDisplay: displayRange || undefined,
        }).catch((err) => {
          console.warn('[G2G] Estimate team notify failed:', err?.message || err);
        });
      }
    } catch (err) {
      setFormError(err.message || 'Could not reach pricing service.');
    } finally {
      setSubmitting(false);
    }
  };

  const [skipVehicleStep, setSkipVehicleStep] = useState(false);
  const [wizardStepIndex, setWizardStepIndex] = useState(0);
  const [wizardStepError, setWizardStepError] = useState('');

  const stepOrder = useMemo(
    () =>
      G2G_USE_PEDDLE
        ? buildPeddleWizardStepOrder({ skipVehicleStep })
        : buildWizardStepOrder({ skipVehicleStep }),
    [skipVehicleStep],
  );

  const wizardStepLabels = G2G_USE_PEDDLE ? PEDDLE_WIZARD_STEP_LABELS : WIZARD_STEP_LABELS;

  const wizardValidationState = useMemo(
    () => ({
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
      battery,
      key,
      startDrive,
      tireCondition,
      exterior,
      exteriorComplete,
      catalytic,
      interiorQuality,
      bodyDamage,
    }),
    [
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
      battery,
      key,
      startDrive,
      tireCondition,
      exterior,
      exteriorComplete,
      catalytic,
      interiorQuality,
      bodyDamage,
    ],
  );

  const currentWizardStepId = stepOrder[wizardStepIndex] ?? stepOrder[0];
  const wizardTotalSteps = stepOrder.length;
  const isLastWizardStep = wizardStepIndex >= wizardTotalSteps - 1;

  useEffect(() => {
    if (stepOrder.length < 1) return;
    setWizardStepIndex((i) => Math.min(Math.max(0, i), stepOrder.length - 1));
  }, [stepOrder]);

  const currentStepHasPanel = useMemo(() => {
    if (!currentWizardStepId) return false;
    if (currentWizardStepId === WIZARD_STEP_IDS.vehicle) {
      return entryMode === 'vin' || entryMode === 'manual';
    }
    if (currentWizardStepId === WIZARD_STEP_IDS.location) return true;
    if (G2G_USE_PEDDLE) {
      return (
        currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.ownership
        || currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.wheels
        || currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.condition
      );
    }
    return (
      currentWizardStepId === WIZARD_STEP_IDS.runs
      || currentWizardStepId === WIZARD_STEP_IDS.startDrive
      || currentWizardStepId === WIZARD_STEP_IDS.tires
      || currentWizardStepId === WIZARD_STEP_IDS.parts
      || currentWizardStepId === WIZARD_STEP_IDS.bodyA
      || currentWizardStepId === WIZARD_STEP_IDS.bodyB
    );
  }, [currentWizardStepId, entryMode]);

  useEffect(() => {
    if (entryMode == null || showLeadGate || result || currentStepHasPanel) return;
    setWizardStepIndex(0);
    setWizardStepError('Step out of sync — showing the first question again.');
  }, [entryMode, showLeadGate, result, currentStepHasPanel]);

  const scrollWizardStepIntoView = () => {
    requestAnimationFrame(() => {
      wizardStepRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const scrollLeadGateIntoView = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        leadGateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  };

  const ymmComplete = isModelComplete(makeSelect, makeOther, modelSelect, modelOther);
  const vinDecodedMatchesInput =
    Boolean(lastDecodedVin) && normalizeVin(vin) === lastDecodedVin;

  const { displayMake, displayModel } = useMemo(() => {
    const makeFinal =
      makeSelect === OTHER_VALUE ? makeOther.trim() : makeSelect.trim();
    const modelFinal =
      makeSelect === OTHER_VALUE
        ? modelOther.trim()
        : modelSelect === OTHER_VALUE
          ? modelOther.trim()
          : modelSelect.trim();
    return { displayMake: makeFinal, displayModel: modelFinal };
  }, [makeSelect, makeOther, modelSelect, modelOther]);

  const showVinVehicleStep =
    entryMode === 'vin' && currentWizardStepId === WIZARD_STEP_IDS.vehicle;

  const restartOfferWizard = () => {
    ymmDeepLinkKeyRef.current = '';
    setShowLeadGate(false);
    setWizardStepError('');
    setFormError('');
    setResult(null);
    setSkipVehicleStep(false);
    setWizardStepIndex(0);
    setEntryMode(null);
  };

  const startVinPath = () => {
    setEntryMode('vin');
    setVin('');
    setDecodeError('');
    setVinStepAcknowledged(false);
    setLastDecodedVin('');
    setYear('');
    setMakeSelect('');
    setMakeOther('');
    setModelSelect('');
    setModelOther('');
    setBodyClass('');
    setEngineNote('');
    setZip('');
    setTitleStatus('clean');
    setMileageOdometer('');
    setBattery(null);
    setKey(null);
    setStartDrive(null);
    setTireCondition(null);
    setExterior(null);
    setExteriorComplete(null);
    setCatalytic(null);
    setInteriorQuality(null);
    setBodyDamage(initialBody());
    setFormError('');
    setResult(null);
    setReviewMessage('');
    setSellOk(false);
    setSellConsent(false);
    setPhotosSubmitted(false);
    setSkipVehicleStep(false);
    setWizardStepIndex(0);
    setWizardStepError('');
  };

  useEffect(() => {
    if (searchParams.get('start') !== 'vin') return undefined;
    if (vinDeepLinkApplied.current) return undefined;
    vinDeepLinkApplied.current = true;
    startVinPath();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot deep link
  }, [searchParams]);

  useEffect(() => {
    const sig = ymmDeepLinkSignature(searchParams);
    if (!sig) return undefined;
    if (ymmDeepLinkKeyRef.current === sig) return undefined;
    ymmDeepLinkKeyRef.current = sig;

    const [rawYear, rawMake, rawModel] = sig.split('\0');
    const yearStr = coerceDecodedYear(rawYear) || rawYear;
    if (!yearStr) return undefined;

    const decodedMake = safeDecodeUriComponent(rawMake);
    const decodedModel = safeDecodeUriComponent(rawModel);
    const canonicalMake = matchMakeToCatalog(decodedMake);
    const canonicalModel = canonicalMake
      ? matchModelToCatalog(canonicalMake, decodedModel)
      : null;

    if (!canonicalMake || !canonicalModel) {
      setEntryMode('manual');
      setYear(yearStr);
      setSkipVehicleStep(false);
      setWizardStepIndex(0);
      setWizardStepError('');
      return undefined;
    }

    setEntryMode('manual');
    setYear(yearStr);
    setMakeSelect(canonicalMake);
    setModelSelect(canonicalModel);
    setSkipVehicleStep(true);
    setWizardStepIndex(0);
    setWizardStepError('');
    return undefined;
  }, [searchParams]);

  useLayoutEffect(() => {
    if (entryMode == null || showLeadGate || result) return;
    scrollWizardStepIntoView();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll when step / mode changes
  }, [entryMode, currentWizardStepId, showLeadGate, result]);

  const vinQueryFocusDone = useRef(false);
  useLayoutEffect(() => {
    if (searchParams.get('start') !== 'vin') return;
    if (!showVinVehicleStep) return;
    if (vinQueryFocusDone.current) return;
    const el = vinFirstInputRef.current;
    if (!el) return;
    vinQueryFocusDone.current = true;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [searchParams, showVinVehicleStep]);

  const switchToManualEntry = () => {
    setEntryMode('manual');
    setVin('');
    setDecodeError('');
    setVinStepAcknowledged(false);
    setLastDecodedVin('');
    setYear('');
    setMakeSelect('');
    setMakeOther('');
    setModelSelect('');
    setModelOther('');
    setBodyClass('');
    setEngineNote('');
    setZip('');
    setTitleStatus('clean');
    setMileageOdometer('');
    setBattery(null);
    setKey(null);
    setStartDrive(null);
    setTireCondition(null);
    setExterior(null);
    setExteriorComplete(null);
    setCatalytic(null);
    setInteriorQuality(null);
    setBodyDamage(initialBody());
    setFormError('');
    setResult(null);
    setReviewMessage('');
    setSellOk(false);
    setSellConsent(false);
    setPhotosSubmitted(false);
    setSkipVehicleStep(false);
    setWizardStepIndex(0);
    setWizardStepError('');
  };

  const handleDecode = async () => {
    setDecodeError('');
    const v = normalizeVin(vin);
    if (!v) {
      return;
    }
    if (!isValidVinFormat(v)) {
      setDecodeError('Enter a valid 17-character VIN (letters and numbers only; no I, O, or Q).');
      return;
    }
    setDecoding(true);
    try {
      const data = await decodeVin(v);
      const y = coerceDecodedYear(data.year);
      if (y) setYear(y);
      const rawMake = String(data.make || '').trim();
      const rawModel = String(data.model || '').trim();
      const canonMake = matchMakeToCatalog(rawMake);
      if (canonMake) {
        setMakeSelect(canonMake);
        setMakeOther('');
        const canonModel = matchModelToCatalog(canonMake, rawModel);
        if (canonModel) {
          setModelSelect(canonModel);
          setModelOther('');
        } else {
          setModelSelect(OTHER_VALUE);
          setModelOther(rawModel);
        }
      } else {
        setMakeSelect(OTHER_VALUE);
        setMakeOther(rawMake);
        setModelSelect('');
        setModelOther(rawModel);
      }
      setBodyClass(data.bodyClass || '');
      setEngineNote(data.engine || '');
      setLastDecodedVin(v);
      setVinStepAcknowledged(false);
    } catch (e) {
      setDecodeError(e.message || 'Decode failed.');
      setLastDecodedVin('');
      setVinStepAcknowledged(false);
    } finally {
      setDecoding(false);
    }
  };

  const handleEstimate = async (e) => {
    e.preventDefault();
    setFormError('');
    setResult(null);
    setReviewMessage('');
    setSellOk(false);
    setSellConsent(false);
    setPhotosSubmitted(false);

    const validation = validateVehicleForEstimate();
    if (validation.error) {
      setFormError(validation.error);
      return;
    }

    if (!contact) {
      const zipClean = zip.trim().replace(/\D/g, '').slice(0, 5);
      if (zipClean.length === 5) {
        setLeadZip(zipClean);
      }
      setShowLeadGate(true);
      scrollLeadGateIntoView();
      return;
    }

    await runEstimate();
  };

  const submitTeamContact = async () => {
    setSellErr('');
    setSellOk(false);
    if (!result) return;
    if (!contact?.firstName?.trim() || contact.firstName.trim().length < 2) {
      setSellErr('Contact info is missing. Please complete the form above.');
      return;
    }
    if (!contact.phone?.trim()) {
      setSellErr('Contact info is missing. Please complete the form above.');
      return;
    }
    if (!sellConsent) {
      setSellErr(`Please confirm consent to receive SMS from ${BRAND}.`);
      return;
    }

    const makeFinal =
      makeSelect === OTHER_VALUE ? makeOther.trim() : makeSelect.trim();
    const modelFinal =
      makeSelect === OTHER_VALUE
        ? modelOther.trim()
        : modelSelect === OTHER_VALUE
          ? modelOther.trim()
          : modelSelect.trim();
    const zipClean =
      zip.trim().replace(/\D/g, '').slice(0, 5) || contact.zip?.replace(/\D/g, '').slice(0, 5) || '';
    if (zipClean.length !== 5) {
      setSellErr('ZIP code is required.');
      return;
    }
    const city = contact.city?.trim() || '';
    const state = contact.state?.trim() || '';
    const addressLine =
      city && state ? `${city}, ${state} ${zipClean}` : zipClean;

    const miParsed = parseMileageInput(mileageOdometer);
    const miLabel = miParsed != null ? formatMileageDisplay(miParsed) : undefined;
    const conditionLabel = buildSellConditionSummary({
      titleStatus,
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
    });
    const rangeLoHi = getDisplayRangeLoHi(result);

    setSellBusy(true);
    try {
      await postGraceSellIntent({
        customerName: contact.firstName.trim(),
        phone: contact.phone.trim(),
        email: contact.email,
        leadId: contact.leadId,
        address: addressLine,
        smsConsent: true,
        year: year.trim(),
        make: makeFinal,
        model: modelFinal,
        zip: zipClean,
        vin: normalizeVin(vin) || undefined,
        mileage: miLabel || undefined,
        conditionLabel,
        estimateLow: rangeLoHi?.lo ?? undefined,
        estimateHigh: rangeLoHi?.hi ?? undefined,
        manualReviewRequired: Boolean(result?.meta?.noEstimate),
        pickupNotes: 'Customer chose Sell My Car Now without photos — confirm pickup address on follow-up.',
      });
      setSellOk(true);
    } catch (err) {
      setSellErr(err.message || 'Something went wrong.');
    } finally {
      setSellBusy(false);
    }
  };

  const setPanel = (k, val) => {
    setBodyDamage((prev) => ({ ...prev, [k]: val }));
  };

  const modelListForMake = makeSelect && makeSelect !== OTHER_VALUE ? MODELS_BY_MAKE[makeSelect] || [] : [];

  const handleWizardBack = () => {
    setWizardStepError('');
    setFormError('');
    setWizardStepIndex((i) => Math.max(0, i - 1));
    scrollWizardStepIntoView();
  };

  const handleWizardNext = () => {
    setWizardStepError('');
    setFormError('');
    const err = G2G_USE_PEDDLE
      ? validatePeddleWizardStep(currentWizardStepId, wizardValidationState)
      : validateWizardStep(currentWizardStepId, wizardValidationState);
    if (err) {
      setWizardStepError(err);
      return;
    }
    if (isLastWizardStep) {
      handleEstimate({ preventDefault: () => {} });
      return;
    }
    setWizardStepIndex((i) => Math.min(wizardTotalSteps - 1, i + 1));
    scrollWizardStepIntoView();
  };

  const showResultActions = Boolean(result);
  const showLabPrice =
    G2G_SHOW_LAB_OFFER_PRICE && result && hasDisplayableOffer(result);

  const buildVehicleSnapshot = () => {
    const makeFinal =
      makeSelect === OTHER_VALUE ? makeOther.trim() : makeSelect.trim();
    const modelFinal =
      makeSelect === OTHER_VALUE
        ? modelOther.trim()
        : modelSelect === OTHER_VALUE
          ? modelOther.trim()
          : modelSelect.trim();
    const miParsed = parseMileageInput(mileageOdometer);
    return {
      year: year.trim(),
      make: makeFinal,
      model: modelFinal,
      zip: zip.trim().replace(/\D/g, '').slice(0, 5),
      vin: normalizeVin(vin) || undefined,
      mileage: miParsed != null ? formatMileageDisplay(miParsed) : undefined,
      conditionLabel: buildSellConditionSummary({
        titleStatus,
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
      }),
    };
  };

  const buildEstimateSnapshot = () => ({
    low: result?.low ?? null,
    high: result?.high ?? null,
    pointOffer: result?.pointOffer ?? formatPointOfferUsd(result) ?? null,
    display: formatOfferRange(result) || undefined,
    pointDisplay: formatPointOffer(result) || undefined,
  });

  const embedVinStart = embedded && searchParams.get('start') === 'vin';
  const showEmbedHeroPicker = embedded
    && entryMode === null
    && !embedVinStart
    && !hasYmmSearchParams(searchParams);

  return (
    <>
      <h1 className={`g2g-page-title${showEmbedHeroPicker ? ' g2g-visually-hidden' : ''}`}>
        See what your car is worth
      </h1>
      <p className={`g2g-page-lead${showEmbedHeroPicker ? ' g2g-visually-hidden' : ''}`}>
        {entryMode === null && !showEmbedHeroPicker
          ? 'Start with your VIN or enter year, make, and model yourself — then answer a few quick questions. You’ll get one clear offer amount to help you decide what’s next.'
          : entryMode === null
            ? null
            : 'Answer a few questions on each screen — use Next and Back anytime. Your answers are saved as you go.'}
      </p>

      {entryMode === null ? (
        showEmbedHeroPicker ? (
          <div className="g2g-offer-embed-picker">
            <G2GHeroVehicleForm embedSearch={embedSearch} />
          </div>
        ) : embedVinStart ? null : (
        <div className="g2g-entry-choice">
          <button
            type="button"
            className="g2g-btn g2g-btn--primary g2g-entry-choice__btn"
            onClick={() => {
              setEntryMode('manual');
              setSkipVehicleStep(false);
              setWizardStepIndex(0);
              setWizardStepError('');
            }}
          >
            Enter year, make &amp; model
          </button>
          <button
            type="button"
            className="g2g-btn g2g-btn--ghost g2g-entry-choice__btn"
            onClick={startVinPath}
          >
            Enter VIN
          </button>
        </div>
        )
      ) : (
      <div className="g2g-flow g2g-flow--wizard" aria-live="polite">
        <form
          className="g2g-form g2g-form--offer g2g-form--flow"
          onSubmit={(e) => {
            e.preventDefault();
            if (!showLeadGate && !result) {
              handleWizardNext();
            } else {
              handleEstimate(e);
            }
          }}
        >
          {!showLeadGate && !result ? (
            <WizardProgress
              stepIndex={wizardStepIndex}
              totalSteps={wizardTotalSteps}
              stepTitle={wizardStepLabels[currentWizardStepId] || ''}
            />
          ) : null}

          {!showLeadGate && !result ? (
          <WizardStepCard stepRef={wizardStepRef}>
            <div className="g2g-wizard-step__fields">
          {currentWizardStepId === WIZARD_STEP_IDS.vehicle && entryMode === 'vin' ? (
            <>
              <div className="g2g-flow-block-title">What&apos;s your VIN?</div>
              <p className="g2g-flow-block-lead g2g-wizard-step__lead">
                Enter your VIN and we&apos;ll fill in year, make, and model when we can.
              </p>
              <div className="g2g-field">
                <label htmlFor="g2g-vin-first">17-character VIN</label>
                <div className="g2g-row">
                  <div className="g2g-field" style={{ flex: 2, minWidth: '200px' }}>
                    <input
                      ref={vinFirstInputRef}
                      id="g2g-vin-first"
                      name="vin"
                      autoComplete="off"
                      placeholder="e.g. 1HGBH41JXMN109186"
                      value={vin}
                      maxLength={17}
                      onChange={(ev) => {
                        const next = ev.target.value.toUpperCase();
                        setVin(next);
                        const n = normalizeVin(next);
                        if (n !== lastDecodedVin) {
                          setLastDecodedVin('');
                          setVinStepAcknowledged(false);
                        }
                      }}
                    />
                  </div>
                  <button type="button" className="g2g-btn g2g-btn--ghost" disabled={decoding} onClick={handleDecode}>
                    {decoding ? 'Decoding…' : 'Decode VIN'}
                  </button>
                </div>
                {decodeError ? (
                  <p className="g2g-field-hint" style={{ color: 'var(--g2g-danger)' }}>
                    {decodeError}
                  </p>
                ) : null}
              </div>
              {engineNote || bodyClass ? (
                <div className="g2g-decode-meta">
                  {bodyClass ? <div>Body class (from VIN): {bodyClass}</div> : null}
                  {engineNote ? <div>Engine (from VIN): {engineNote}</div> : null}
                </div>
              ) : null}
              {vinDecodedMatchesInput ? (
                <div className="g2g-vin-decode-summary">
                  <div className="g2g-vin-decode-summary__title">Vehicle from this VIN</div>
                  <p className="g2g-vin-decode-summary__lead">
                    Confirm these details before continuing. If something looks wrong, edit the VIN and decode again, or enter the vehicle manually.
                  </p>
                  <dl className="g2g-vin-decode-summary__list">
                    <div className="g2g-vin-decode-summary__row">
                      <dt>Year</dt>
                      <dd>{String(year || '').trim() || '—'}</dd>
                    </div>
                    <div className="g2g-vin-decode-summary__row">
                      <dt>Make</dt>
                      <dd>{displayMake || '—'}</dd>
                    </div>
                    <div className="g2g-vin-decode-summary__row">
                      <dt>Model</dt>
                      <dd>{displayModel || '—'}</dd>
                    </div>
                  </dl>
                  {ymmComplete && !vinStepAcknowledged ? (
                    <div className="g2g-flow-actions" style={{ marginTop: '1rem' }}>
                      <button
                        type="button"
                        className="g2g-btn g2g-btn--primary"
                        onClick={() => setVinStepAcknowledged(true)}
                      >
                        Continue — looks correct
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {vinDecodedMatchesInput && !ymmComplete ? (
                <div className="g2g-field-hint" style={{ marginTop: '0.75rem' }}>
                  We couldn&apos;t match all fields from this VIN.{' '}
                  <button type="button" className="g2g-link-btn" onClick={switchToManualEntry}>
                    Enter vehicle manually
                  </button>
                </div>
              ) : null}
              <div className="g2g-field-hint" style={{ marginTop: '0.75rem' }}>
                <button type="button" className="g2g-link-btn" onClick={switchToManualEntry}>
                  Prefer to enter year, make, and model instead?
                </button>
              </div>
            </>
          ) : null}

          {currentWizardStepId === WIZARD_STEP_IDS.vehicle && entryMode === 'manual' ? (
            <>
              <div className="g2g-flow-block-title">Your vehicle</div>
              <p className="g2g-flow-block-lead g2g-wizard-step__lead">
                Select year, make, and model to continue.
              </p>
              <div className="g2g-field">
                <label htmlFor="g2g-year">Year</label>
                <select
                  id="g2g-year"
                  name="year"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                >
                  <option value="">Select year</option>
                  {VEHICLE_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div className="g2g-field">
                <label htmlFor="g2g-make">Make</label>
                <select
                  id="g2g-make"
                  name="make"
                  value={makeSelect}
                  onChange={(e) => {
                    const v = e.target.value;
                    setMakeSelect(v);
                    if (v !== OTHER_VALUE) {
                      setMakeOther('');
                    }
                    setModelSelect('');
                    setModelOther('');
                  }}
                >
                  <option value="">Select make</option>
                  {VEHICLE_MAKES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  <option value={OTHER_VALUE}>Other (type make &amp; model)</option>
                </select>
              </div>
              {makeSelect && makeSelect !== OTHER_VALUE ? (
                <div className="g2g-field">
                  <label htmlFor="g2g-model">Model</label>
                  <select
                    id="g2g-model"
                    name="model"
                    value={modelSelect}
                    onChange={(e) => {
                      const v = e.target.value;
                      setModelSelect(v);
                      if (v !== OTHER_VALUE) {
                        setModelOther('');
                      }
                    }}
                  >
                    <option value="">Select model</option>
                    {modelListForMake.map((mo) => (
                      <option key={mo} value={mo}>
                        {mo}
                      </option>
                    ))}
                    <option value={OTHER_VALUE}>Other (specify)</option>
                  </select>
                </div>
              ) : null}
              {makeSelect === OTHER_VALUE ? (
                <div className="g2g-row">
                  <div className="g2g-field">
                    <label htmlFor="g2g-make-other">Make (not listed)</label>
                    <input
                      id="g2g-make-other"
                      name="makeOther"
                      autoComplete="off"
                      placeholder="e.g. Alfa Romeo"
                      value={makeOther}
                      onChange={(e) => setMakeOther(e.target.value)}
                    />
                  </div>
                  <div className="g2g-field">
                    <label htmlFor="g2g-model-free">Model</label>
                    <input
                      id="g2g-model-free"
                      name="modelFree"
                      autoComplete="off"
                      placeholder="e.g. Stelvio"
                      value={modelOther}
                      onChange={(e) => setModelOther(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
              {makeSelect && makeSelect !== OTHER_VALUE && modelSelect === OTHER_VALUE ? (
                <div className="g2g-field">
                  <label htmlFor="g2g-model-other">Model name</label>
                  <input
                    id="g2g-model-other"
                    name="modelOther"
                    autoComplete="off"
                    placeholder="Type the model (e.g. Camry XSE)"
                    value={modelOther}
                    onChange={(e) => setModelOther(e.target.value)}
                  />
                  <p className="g2g-field-hint">Use when your exact trim isn&apos;t in the list.</p>
                </div>
              ) : null}
            </>
          ) : null}

          {currentWizardStepId === WIZARD_STEP_IDS.location ? (
            <>
              <div className="g2g-flow-block-title">Location &amp; mileage</div>
              <div className="g2g-field">
                <label htmlFor="g2g-zip">ZIP code</label>
                <input
                  id="g2g-zip"
                  name="zip"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  placeholder="e.g. 30260"
                  maxLength={10}
                  value={zip}
                  onChange={(e) => setZip(e.target.value)}
                />
                <p className="g2g-field-hint">Enter your 5-digit ZIP code where the vehicle is located.</p>
              </div>
              {!G2G_USE_PEDDLE ? (
                <div className="g2g-field">
                  <label htmlFor="g2g-title">Title status (seller-reported)</label>
                  <select
                    id="g2g-title"
                    name="titleStatus"
                    value={titleStatus}
                    onChange={(e) => setTitleStatus(e.target.value)}
                  >
                    {TITLE_STATUS_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <p className="g2g-field-hint">Pricing uses your selection; verified title is not pulled yet.</p>
                </div>
              ) : null}
              <div className="g2g-field">
                <label htmlFor="g2g-mileage">Odometer miles</label>
                <input
                  id="g2g-mileage"
                  name="mileageOdometer"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="e.g. 87420"
                  maxLength={7}
                  value={mileageOdometer}
                  onChange={(e) => setMileageOdometer(e.target.value)}
                />
                <p className="g2g-field-hint">
                  Exact reading (commas optional). No mileage adjustment below 100,000 mi.
                </p>
              </div>
            </>
          ) : null}

          {G2G_USE_PEDDLE && currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.ownership ? (
            <>
              <div className="g2g-flow-block-title">Ownership</div>
              <p className="g2g-form-section-hint g2g-wizard-step__lead">
                These match the buyer&apos;s title questions — answers are sent directly to the live quote flow.
              </p>
              <div className="g2g-field">
                <span className="g2g-toggle-label" id="g2g-peddle-fin-label">
                  How is the vehicle owned?
                </span>
                <div className="g2g-radio-list" role="radiogroup" aria-labelledby="g2g-peddle-fin-label">
                  {PEDDLE_OWNERSHIP_FINANCIAL_OPTIONS.map((o) => (
                    <label key={o.id} className="g2g-radio-option">
                      <input
                        type="radio"
                        name="peddleOwnershipFinancial"
                        value={o.id}
                        checked={peddleOwnershipFinancial === o.id}
                        onChange={() => setPeddleOwnershipFinancial(o.id)}
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="g2g-field">
                <label htmlFor="g2g-title-peddle">Title status</label>
                <select
                  id="g2g-title-peddle"
                  name="titleStatus"
                  value={titleStatus}
                  onChange={(e) => setTitleStatus(e.target.value)}
                >
                  {TITLE_STATUS_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}

          {G2G_USE_PEDDLE && currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.wheels ? (
            <>
              <div className="g2g-flow-block-title">Wheels &amp; tires</div>
              <TireConditionRow
                value={tireCondition}
                onChange={setTireCondition}
                groupId="g2g-tires-peddle"
              />
            </>
          ) : null}

          {G2G_USE_PEDDLE && currentWizardStepId === PEDDLE_WIZARD_STEP_IDS.condition ? (
            <>
              <div className="g2g-flow-block-title">Condition</div>
              <YesNoRow
                label="Battery"
                value={battery}
                onChange={setBattery}
                groupId="g2g-battery-peddle"
                hint="Yes = installed and working."
              />
              <YesNoRow
                label="Key availability"
                value={key}
                onChange={(v) => {
                  setKey(v);
                  if (v === 'no') {
                    setStartDrive(START_DRIVE.does_not_start);
                  } else if (v === 'yes') {
                    setStartDrive(null);
                  }
                }}
                groupId="g2g-key-peddle"
                hint="Yes = you have the key."
              />
              <StartDriveRow
                value={startDrive}
                onChange={setStartDrive}
                groupId="g2g-start-drive-peddle"
                locked={key === 'no'}
                lockHint={
                  key === 'no'
                    ? 'Without a key the vehicle can’t be started.'
                    : undefined
                }
              />
              <TwoOptionRow
                label="Exterior condition"
                value={exterior}
                onChange={setExterior}
                groupId="g2g-exterior-peddle"
                leftValue={EXTERIOR.no_major}
                rightValue={EXTERIOR.rust_or_damage}
                leftLabel="No major rust or exterior damage"
                rightLabel="Visible rust or exterior damage"
              />
              <TwoOptionRow
                label="Catalytic converter"
                value={catalytic}
                onChange={setCatalytic}
                groupId="g2g-cat-peddle"
                leftValue={CATALYTIC.present}
                rightValue={CATALYTIC.missing}
                leftLabel="Present (attached)"
                rightLabel="Missing"
              />
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.runs ? (
            <>
              <div className="g2g-flow-block-title">Battery &amp; keys</div>
              <YesNoRow
                label="Battery"
                value={battery}
                onChange={setBattery}
                groupId="g2g-battery"
                hint="Yes = installed and working. No = missing or not working."
              />
              <YesNoRow
                label="Key availability"
                value={key}
                onChange={(v) => {
                  setKey(v);
                  if (v === 'no') {
                    setStartDrive(START_DRIVE.does_not_start);
                  } else if (v === 'yes') {
                    setStartDrive(null);
                  }
                }}
                groupId="g2g-key"
                hint="Yes = key is available. No = no key."
              />
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.startDrive ? (
            <>
              <div className="g2g-flow-block-title">Start &amp; drive</div>
              <StartDriveRow
                value={startDrive}
                onChange={setStartDrive}
                groupId="g2g-start-drive"
                locked={key === 'no'}
                lockHint={
                  key === 'no'
                    ? 'Without a key the vehicle can’t be started, so we set this to “does not start” for pricing.'
                    : undefined
                }
              />
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.tires ? (
            <>
              <div className="g2g-flow-block-title">Tires &amp; exterior</div>
              <TireConditionRow
                value={tireCondition}
                onChange={setTireCondition}
                groupId="g2g-tires"
              />
              <TwoOptionRow
                label="Exterior condition"
                value={exterior}
                onChange={setExterior}
                groupId="g2g-exterior"
                leftValue={EXTERIOR.no_major}
                rightValue={EXTERIOR.rust_or_damage}
                leftLabel="No major damage (minor dents/dings only)"
                rightLabel="Has rust or visible exterior damage"
              />
              <TwoOptionRow
                label="Exterior completeness"
                value={exteriorComplete}
                onChange={setExteriorComplete}
                groupId="g2g-exterior-complete"
                leftValue={EXTERIOR_COMPLETE.all}
                rightValue={EXTERIOR_COMPLETE.incomplete}
                leftLabel="All exterior parts (doors, bumpers, panels) are attached"
                rightLabel="One or more are broken, loose, or missing"
              />
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.parts ? (
            <>
              <div className="g2g-flow-block-title">Glass, converter &amp; interior</div>
              <TwoOptionRow
                label="Glass, mirrors &amp; lights"
                value={bodyDamage.glass}
                onChange={(v) => setPanel('glass', v)}
                groupId="g2g-glass"
                leftValue="none"
                rightValue="some"
                leftLabel="No damage (all intact)"
                rightLabel="At least one is damaged or missing"
              />
              <TwoOptionRow
                label="Catalytic converter"
                value={catalytic}
                onChange={setCatalytic}
                groupId="g2g-cat"
                leftValue={CATALYTIC.present}
                rightValue={CATALYTIC.missing}
                leftLabel="Present (attached)"
                rightLabel="Missing"
              />
              <TwoOptionRow
                label="Interior condition"
                value={interiorQuality}
                onChange={setInteriorQuality}
                groupId="g2g-interior-quality"
                leftValue={INTERIOR_QUALITY.clean}
                rightValue={INTERIOR_QUALITY.damaged}
                leftLabel="Clean — no heavy wear, odors, stains, or missing trim"
                rightLabel="Heavy wear, odors/stains, ripped or missing upholstery, or missing trim/panels"
              />
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.bodyA ? (
            <>
              <div className="g2g-flow-block-title">Body damage</div>
              <p className="g2g-form-section-hint g2g-wizard-step__lead">
                For each area, choose no damage or some damage.
              </p>
              <div className="g2g-damage-list">
                {BODY_PANEL_KEYS_A.map((panelKey) => (
                  <DamageRow
                    key={panelKey}
                    label={BODY_PANEL_LABELS[panelKey]}
                    value={bodyDamage[panelKey]}
                    onChange={(v) => setPanel(panelKey, v)}
                    groupId={`g2g-body-${panelKey}`}
                  />
                ))}
              </div>
            </>
          ) : null}

          {!G2G_USE_PEDDLE && currentWizardStepId === WIZARD_STEP_IDS.bodyB ? (
            <>
              <div className="g2g-flow-block-title">Body damage (continued)</div>
              <p className="g2g-form-section-hint g2g-wizard-step__lead">
                For each area, choose no damage or some damage.
              </p>
              <div className="g2g-damage-list">
                {BODY_PANEL_KEYS_B.map((panelKey) => (
                  <DamageRow
                    key={panelKey}
                    label={BODY_PANEL_LABELS[panelKey]}
                    value={bodyDamage[panelKey]}
                    onChange={(v) => setPanel(panelKey, v)}
                    groupId={`g2g-body-${panelKey}`}
                  />
                ))}
                <TwoOptionRow
                  label="Airbag condition"
                  value={bodyDamage.airbag}
                  onChange={(v) => setPanel('airbag', v)}
                  groupId="g2g-airbag"
                  leftValue="none"
                  rightValue="some"
                  leftLabel="No — airbags are intact"
                  rightLabel="Yes — airbags are deployed"
                />
              </div>
            </>
          ) : null}

              {!currentStepHasPanel ? (
                <div className="g2g-alert g2g-alert--error" role="alert">
                  <p style={{ margin: '0 0 0.65rem' }}>
                    This step didn&apos;t load correctly. Start the form again to continue.
                  </p>
                  <button type="button" className="g2g-btn g2g-btn--ghost" onClick={restartOfferWizard}>
                    Start over
                  </button>
                </div>
              ) : null}

            </div>
            {wizardStepError ? (
              <div className="g2g-alert g2g-alert--error g2g-wizard-step__error" role="alert">
                {wizardStepError}
              </div>
            ) : null}
          </WizardStepCard>
          ) : null}

          {!showLeadGate && !result ? (
            <div className="g2g-wizard-nav">
              <button
                type="button"
                className="g2g-btn g2g-btn--ghost g2g-wizard-nav__back"
                onClick={handleWizardBack}
                disabled={wizardStepIndex === 0}
              >
                Back
              </button>
              <button
                type="button"
                className="g2g-btn g2g-btn--primary g2g-wizard-nav__next"
                onClick={handleWizardNext}
                disabled={submitting}
              >
                {isLastWizardStep
                  ? submitting
                    ? (G2G_USE_PEDDLE ? 'Getting market offer…' : 'Calculating…')
                    : 'See what your car is worth'
                  : 'Next'}
              </button>
            </div>
          ) : null}

          {showLeadGate && !result ? (
            <div ref={leadGateRef} className="g2g-flow-block g2g-flow-block--current g2g-lead-gate">
              <div className="g2g-flow-block-title">Almost done — see your estimate</div>
              <p className="g2g-flow-block-lead">
                Enter your contact info and we&apos;ll show your vehicle&apos;s estimated value.
              </p>
              <div className="g2g-form">
                <div className="g2g-field">
                  <label htmlFor="g2g-lead-first-name">First name</label>
                  <input
                    id="g2g-lead-first-name"
                    name="firstName"
                    autoComplete="given-name"
                    value={leadFirstName}
                    onChange={(ev) => setLeadFirstName(ev.target.value)}
                    required
                  />
                </div>
                <div className="g2g-field g2g-mt">
                  <label htmlFor="g2g-lead-phone">Phone number</label>
                  <input
                    id="g2g-lead-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    value={leadPhone}
                    onChange={(ev) => setLeadPhone(ev.target.value)}
                    required
                  />
                </div>
                <div className="g2g-field g2g-mt">
                  <label htmlFor="g2g-lead-email">Email address</label>
                  <input
                    id="g2g-lead-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={leadEmail}
                    onChange={(ev) => setLeadEmail(ev.target.value)}
                    required
                  />
                </div>
                <div className="g2g-field g2g-mt">
                  <label htmlFor="g2g-lead-zip">ZIP code</label>
                  <input
                    id="g2g-lead-zip"
                    name="zip"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    placeholder="e.g. 30260"
                    maxLength={10}
                    value={leadZip}
                    onChange={(ev) => setLeadZip(ev.target.value)}
                    required
                  />
                  {!zipLookupBusy && !zipLookupErr ? (
                    <p className="g2g-field-hint">Enter your 5-digit ZIP code where the vehicle is located.</p>
                  ) : null}
                  {zipLookupBusy ? (
                    <p className="g2g-field-hint" style={{ margin: '0.35rem 0 0' }}>
                      Looking up city and state…
                    </p>
                  ) : null}
                  {zipLookupErr ? (
                    <p className="g2g-field-hint g2g-field-hint--error" style={{ margin: '0.35rem 0 0' }}>
                      {zipLookupErr}
                    </p>
                  ) : null}
                </div>
                <div className="g2g-field g2g-mt">
                  <div className="g2g-row">
                    <div className="g2g-field" style={{ flex: '2 1 10rem' }}>
                      <label htmlFor="g2g-lead-city">City</label>
                      <input
                        id="g2g-lead-city"
                        name="city"
                        autoComplete="address-level2"
                        value={leadCity}
                        readOnly
                        placeholder={zipLookupBusy ? 'Looking up…' : 'Enter ZIP first'}
                      />
                    </div>
                    <div className="g2g-field" style={{ flex: '0 1 7.5rem', minWidth: '7rem' }}>
                      <label htmlFor="g2g-lead-state">State</label>
                      <input
                        id="g2g-lead-state"
                        name="state"
                        autoComplete="address-level1"
                        value={leadState}
                        readOnly
                        placeholder="—"
                      />
                    </div>
                  </div>
                </div>
                {contactErr ? <div className="g2g-alert g2g-alert--error g2g-mt">{contactErr}</div> : null}
                <button
                  type="button"
                  className="g2g-btn g2g-btn--primary g2g-mt"
                  disabled={contactBusy || submitting}
                  onClick={handleContactSubmit}
                >
                  {contactBusy || submitting
                    ? (G2G_USE_PEDDLE ? 'Getting market offer…' : 'Calculating…')
                    : 'Show my estimate'}
                </button>
              </div>
            </div>
          ) : null}

          {formError ? <div className="g2g-alert g2g-alert--error">{formError}</div> : null}
        </form>
      </div>
      )}

      {showResultActions ? (
        <div className="g2g-result">
          <h2>{showLabPrice ? 'Your estimated offer' : "We're ready to help with your vehicle"}</h2>
          {showLabPrice ? (
            <div className="g2g-mt" role="status">
              <OfferPricingDisplay result={result} />
              {formatPointOffer(result) ? (
                <p className="g2g-offer-pricing__point g2g-mt">
                  Typical offer: <strong>{formatPointOffer(result)}</strong>
                </p>
              ) : null}
              <p className="g2g-field-hint g2g-mt">{reviewMessage}</p>
            </div>
          ) : (
            <div className="g2g-alert g2g-alert--info g2g-mt" role="status">
              <p className="g2g-no-estimate-copy">{reviewMessage}</p>
            </div>
          )}
          <div className="g2g-exact-offer-step">
            <h3 className="g2g-exact-offer-step__title">Upload your vehicle photos (optional)</h3>
            <p className="g2g-exact-offer-step__hint">
              Photos help us confirm the vehicle condition and speed up your custom offer.
            </p>
          </div>
          {contact && result ? (
            sellOk ? (
              <div className="g2g-alert g2g-alert--success g2g-mt" role="status">
                Thanks — our team will contact you directly to continue the process.
              </div>
            ) : (
              <div className="g2g-post-estimate-actions g2g-mt">
                <G2gPhotoUploadPanel
                  contact={contact}
                  vehicle={buildVehicleSnapshot()}
                  estimatePayload={buildEstimateSnapshot()}
                  onSuccess={() => setPhotosSubmitted(true)}
                />
                {!photosSubmitted ? (
                  <div className="g2g-sell-now-skip">
                    <p className="g2g-sell-now-skip__hint">Prefer to skip photos?</p>
                    <div className="g2g-field">
                      <div className="g2g-consent-wrap">
                        <input
                          id="g2g-sell-now-consent"
                          type="checkbox"
                          checked={sellConsent}
                          onChange={(ev) => setSellConsent(ev.target.checked)}
                        />
                        <label htmlFor="g2g-sell-now-consent" className="g2g-consent-text">
                          I agree to receive SMS messages from {BRAND} about selling my vehicle. Message and
                          data rates may apply. Reply STOP to opt out.
                        </label>
                      </div>
                    </div>
                    {sellErr ? <div className="g2g-alert g2g-alert--error g2g-mt">{sellErr}</div> : null}
                    <button
                      type="button"
                      className="g2g-btn g2g-btn--ghost g2g-mt"
                      disabled={sellBusy}
                      onClick={submitTeamContact}
                    >
                      {sellBusy ? 'Sending…' : 'Sell My Car Now'}
                    </button>
                  </div>
                ) : null}
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </>
  );
}
