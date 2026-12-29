const { defaultPeddleAnswers } = require('./peddleAnswerCatalog');

/** Map Grace estimate body → Peddle Playwright runner input. */
function mapGraceBodyToPeddleInput(body) {
  const zip = String(body.zip || '').replace(/\D/g, '').slice(0, 5);
  const vin = String(body.vin || '').trim().toUpperCase();
  const entryMode = vin.length === 17 ? 'vin' : 'ymm';
  const mileage = String(body.mileageMidpoint || body.mileage || '').replace(/\D/g, '') || '100000';
  const assessment = body.assessment || {};
  const titleStatus = String(body.titleStatus || 'clean').toLowerCase();

  let tireMode = 'good';
  const tires = String(assessment.tireCondition || '').toLowerCase();
  if (/missing|none/.test(tires)) tireMode = 'missing';
  else if (/flat|deflated/.test(tires)) tireMode = 'flat';

  const startDrive = String(assessment.startDrive || '').toLowerCase();
  const battery = String(assessment.battery || '').toLowerCase();
  const preferYesCondition = !/does_not_start|no_start/.test(startDrive) && !/missing|no/.test(battery);

  const peddleAnswers =
    body.peddleAnswers && typeof body.peddleAnswers === 'object'
      ? defaultPeddleAnswers(body.peddleAnswers)
      : defaultPeddleAnswers({
          battery: /missing|no/.test(battery) ? 'no' : 'yes',
          hasKey: /no/.test(String(assessment.key || '').toLowerCase()) ? 'no' : 'yes',
          drivability: /does_not_start|no_start/.test(startDrive)
            ? 'does_not_start'
            : /starts_not/.test(startDrive)
              ? 'starts'
              : 'drives',
          catalyticPresent: /missing/.test(String(assessment.catalytic || '').toLowerCase()) ? 'no' : 'yes',
          exteriorGood: /rust|damage/.test(String(assessment.exterior || '').toLowerCase()) ? 'no' : 'yes',
          fallbackYesNo: preferYesCondition ? 'yes' : 'no',
        });

  let sellerContact;
  if (body.sellerContact && typeof body.sellerContact === 'object') {
    sellerContact = {
      firstName: body.sellerContact.firstName != null ? String(body.sellerContact.firstName) : '',
      email: body.sellerContact.email != null ? String(body.sellerContact.email) : '',
      phone: body.sellerContact.phone != null ? String(body.sellerContact.phone) : '',
    };
  }

  const sessionId =
    body.sessionId != null ? String(body.sessionId).trim().slice(0, 80) : undefined;

  const tcjAnswers =
    body.tcjAnswers && typeof body.tcjAnswers === 'object' ? body.tcjAnswers : undefined;

  return {
    entryMode,
    vin: entryMode === 'vin' ? vin : undefined,
    year: String(body.year || '').trim(),
    make: String(body.make || '').trim(),
    model: String(body.model || '').trim(),
    zip,
    mileage,
    titleStatus,
    tireMode,
    preferYesCondition,
    peddleAnswers,
    tcjAnswers,
    sellerContact,
    sessionId,
  };
}

module.exports = { mapGraceBodyToPeddleInput };