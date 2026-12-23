/**
 * Peddle sell.peddle.com/instant-offer navigation helpers.
 * SPA uses hash routes and hidden radios — prefer evaluate clicks on IDs from live DOM.
 */

const DEFAULT_QUOTE_URL = 'https://sell.peddle.com/instant-offer';

function peddleQuoteUrl() {
  return (process.env.PEDDLE_QUOTE_URL || DEFAULT_QUOTE_URL).trim();
}

async function gotoOfferStart(page) {
  await page.goto(peddleQuoteUrl(), { waitUntil: 'networkidle', timeout: 90000 });
}

async function pickAutocomplete(page, inputName, value) {
  const input = page.locator(`input[name="${inputName}"]`);
  await input.click({ timeout: 20000 });
  await input.fill('');
  await input.pressSequentially(String(value), { delay: 35 });
  await page.waitForTimeout(700);
  const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opt = page.getByRole('option', { name: new RegExp(escaped, 'i') }).first();
  if (await opt.count()) {
    await opt.click();
    return;
  }
  await input.press('Enter');
}

async function clickNext(page) {
  const clicked = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button[data-id="next_link"], button')].filter((b) =>
      /^(Next|Continue)$/i.test((b.innerText || '').trim()),
    );
    const btn = buttons[buttons.length - 1];
    if (!btn) return false;
    btn.disabled = false;
    btn.removeAttribute('disabled');
    btn.click();
    return true;
  });
  if (!clicked) {
    await page.getByRole('button', { name: /^(Next|Continue)$/i }).last().click({ timeout: 15000 });
  }
  await page.waitForTimeout(1800);
}

async function clickRadioByHash(page, hashSuffix, radioId) {
  await page.waitForFunction(
    (suffix) => location.hash.includes(suffix),
    hashSuffix,
    { timeout: 45000 },
  );
  const label = page.locator(`label[for="${radioId}"]`).filter({ visible: true }).first();
  if (await label.count()) {
    await label.click({ timeout: 10000 });
  } else {
    const clicked = await page.evaluate((id) => {
      const input = document.getElementById(id);
      if (!input) return false;
      const lbl = document.querySelector(`label[for="${id}"]`);
      (lbl || input).click();
      return true;
    }, radioId);
    if (!clicked) throw new Error(`Peddle radio not found: ${radioId}`);
  }
  await page.waitForTimeout(900);
}

async function clickFirstVisibleYesNo(page, preferYes = true) {
  const id = await page.evaluate((wantYes) => {
    const candidates = [...document.querySelectorAll('input[type="radio"]')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!candidates.length) return null;
    const yes = candidates.find((el) => el.id === 'yes' || el.value === 'yes' || el.value === 'true');
    const no = candidates.find((el) => el.id === 'no' || el.value === 'no' || el.value === 'false');
    const pick = wantYes ? yes || candidates[0] : no || candidates[candidates.length - 1];
    pick?.click();
    return pick?.id || null;
  }, preferYes);
  await page.waitForTimeout(400);
  return id;
}

async function fillVisibleByName(page, name, value) {
  const ok = await page.evaluate(({ fieldName, val }) => {
    const inputs = [...document.querySelectorAll(`input[name="${fieldName}"]`)];
    const visible = inputs.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.disabled;
    });
    if (!visible) return false;
    visible.focus();
    visible.value = val;
    visible.dispatchEvent(new Event('input', { bubbles: true }));
    visible.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, { fieldName: name, val: value });
  if (!ok) {
    throw new Error(`Peddle field not visible: ${name}`);
  }
}

async function runVehicleYmm(page, { year, make, model, zip }) {
  await gotoOfferStart(page);
  await page.getByRole('button', { name: 'Make & Model' }).click().catch(() => {});
  await pickAutocomplete(page, 'Year', year);
  await pickAutocomplete(page, 'Make', make);
  await pickAutocomplete(page, 'Model', model);
  const trimInput = page.locator('input[name="Trim"]');
  if (await trimInput.isVisible().catch(() => false)) {
    await trimInput.click();
    await page.waitForTimeout(500);
    const trimOpt = page.getByRole('option').first();
    if (await trimOpt.count()) {
      await trimOpt.click();
    }
  }
  await page.locator('input[name="zipCode"]').fill(String(zip).replace(/\D/g, '').slice(0, 5));
  await clickNext(page);
  const hashAfter = await page.evaluate(() => location.hash);
  if (hashAfter.includes('vehicle')) {
    await clickNext(page);
  }
  await page.waitForFunction(() => location.hash.includes('ownership'), null, { timeout: 45000 });
}

async function runVehicleVin(page, { vin, zip }) {
  await gotoOfferStart(page);
  await page.getByRole('button', { name: 'VIN' }).click();
  const vinInput = page.locator('input[name="vin"], input[name="VIN"]').first();
  await vinInput.waitFor({ state: 'visible', timeout: 20000 });
  await vinInput.fill(String(vin).trim().toUpperCase());
  await page.locator('input[name="zipCode"]').fill(String(zip).replace(/\D/g, '').slice(0, 5));
  await clickNext(page);
}

async function runOwnershipDefaults(page, { titleStatus = 'clean' } = {}) {
  await clickRadioByHash(page, 'ownership-financials', 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE');
  await clickNext(page);

  const titleRadio =
    titleStatus === 'salvage' || titleStatus === 'rebuilt'
      ? 'SALVAGE_OR_REBUILT_OWNERSHIP_TITLE_TYPE'
      : titleStatus === 'missing' || titleStatus === 'no_title'
        ? 'MISSING_OWNERSHIP_TITLE_TYPE'
        : 'CLEAN_OWNERSHIP_TITLE_TYPE';
  await clickRadioByHash(page, 'ownership-title', titleRadio);
  await clickNext(page);
}

async function runConditionWheels(page, tireMode = 'good') {
  const map = {
    good: 'GOOD_CONDITION_WHEELS_TYPE',
    flat: 'SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE',
    missing: 'SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE',
  };
  const radioId = map[tireMode] || map.good;
  await clickRadioByHash(page, 'condition-wheels', radioId);
  await clickNext(page);
}

/** Mileage, yes/no condition prompts, until offer page. */
async function runConditionThroughOffer(page, { mileage, maxSteps = 28, preferYes = true } = {}) {
  const digits = String(mileage || '').replace(/\D/g, '') || '100000';
  for (let i = 0; i < maxSteps; i++) {
    const extracted = await extractOfferUsd(page);
    if (extracted != null) return extracted;

    const hash = await page.evaluate(() => location.hash);
    if (/offer|summary|quote/i.test(hash)) {
      const late = await extractOfferUsd(page);
      if (late != null) return late;
    }

    const filledMileage = await page.evaluate((val) => {
      const input = [...document.querySelectorAll('input[name="mileage"]')].find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (!input) return false;
      input.focus();
      input.value = val;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, digits);

    if (!filledMileage) {
      await clickFirstVisibleYesNo(page, preferYes);
    }
    await clickNext(page);
  }
  return extractOfferUsd(page);
}

async function extractOfferUsd(page) {
  const hash = await page.evaluate(() => location.hash);
  const text = await page.locator('body').innerText();
  const offerContext = /offer|paid|we.?ll pay|cash/i.test(text) || /offer|summary|quote/i.test(hash);
  const matches = [...text.matchAll(/\$\s?([\d,]+(?:\.\d{2})?)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  const amounts = matches.filter((n) => Number.isFinite(n) && n >= 50 && n <= 100000);
  if (!amounts.length) return null;
  if (!offerContext && amounts.length === 1) return amounts[0];
  if (!offerContext) return null;
  return Math.max(...amounts);
}

async function completePeddleQuote(page, input) {
  if (input.entryMode === 'vin' && input.vin) {
    await runVehicleVin(page, { vin: input.vin, zip: input.zip });
  } else {
    await runVehicleYmm(page, {
      year: input.year,
      make: input.make,
      model: input.model,
      zip: input.zip,
    });
  }
  await runOwnershipDefaults(page, { titleStatus: input.titleStatus });
  await runConditionWheels(page, input.tireMode || 'good');
  const raw = await runConditionThroughOffer(page, {
    mileage: input.mileage,
    preferYes: input.preferYesCondition !== false,
  });
  if (raw == null) {
    const err = new Error('Could not read Peddle offer amount (flow incomplete or blocked).');
    err.code = 'PEDDLE_NO_OFFER';
    err.statusCode = 502;
    throw err;
  }
  return { rawAmountUsd: raw, peddleUrl: page.url() };
}

module.exports = {
  peddleQuoteUrl,
  completePeddleQuote,
  runVehicleYmm,
  runVehicleVin,
  runOwnershipDefaults,
  runConditionWheels,
  runConditionThroughOffer,
  extractOfferUsd,
  pickAutocomplete,
  clickNext,
};