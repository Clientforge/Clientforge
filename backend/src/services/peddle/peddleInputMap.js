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
  };
}

module.exports = { mapGraceBodyToPeddleInput };