/**
 * Peddle sell.peddle.com/instant-offer navigation helpers.
 * SPA uses hash routes and hidden radios — prefer label clicks on known IDs.
 */

const {
  defaultPeddleAnswers,
  normalizeYesNo,
  radioNameForHash,
} = require('./peddleAnswerCatalog');

const DEFAULT_QUOTE_URL = 'https://sell.peddle.com/instant-offer';

function peddleDebug(...args) {
  if (String(process.env.PEDDLE_DEBUG || '').toLowerCase() === 'true') {
    // eslint-disable-next-line no-console
    console.log('[peddle]', ...args);
  }
}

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
  await page.waitForTimeout(400);
  await input.press('ArrowDown').catch(() => {});
  await page.waitForTimeout(250);
  await input.press('Enter');
}

async function waitForNextEnabled(page, timeoutMs = 20000) {
  await page
    .waitForFunction(
      () => {
        const buttons = [...document.querySelectorAll('button')].filter((b) =>
          /^(Next|Continue)$/i.test((b.innerText || '').trim()),
        );
        const btn = buttons[buttons.length - 1];
        return btn && !btn.disabled;
      },
      null,
      { timeout: timeoutMs },
    )
    .catch(() => {});
}

async function clickNext(page) {
  await waitForNextEnabled(page, 12000);
  const clicked = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button[data-id="next_link"], button')].filter((b) =>
      /^(Next|Continue)$/i.test((b.innerText || '').trim()),
    );
    const btn = buttons[buttons.length - 1];
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  });
  if (!clicked) {
    const next = page.getByRole('button', { name: /^(Next|Continue)$/i }).last();
    await next.waitFor({ state: 'visible', timeout: 15000 });
    await next.waitFor({ state: 'attached', timeout: 15000 });
    const enabled = await next.isEnabled().catch(() => false);
    if (!enabled) {
      throw new Error('Peddle Next button is still disabled — check vehicle or step answers.');
    }
    await next.click({ timeout: 15000 });
  }
  await page.waitForTimeout(1600);
}

async function clickRadioByName(page, radioName) {
  const clicked = await page.evaluate((name) => {
    const input = document.querySelector(`input[type="radio"][name="${name}"]`);
    if (!input) return false;
    const lbl = document.querySelector(`label[for="${input.id}"]`);
    (lbl || input).click();
    return true;
  }, radioName);
  if (!clicked) throw new Error(`Peddle radio not found: ${radioName}`);
  await page.waitForTimeout(700);
}

async function clickRadioById(page, radioId) {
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
  await page.waitForTimeout(700);
}

async function clickRadioByHash(page, hashSuffix, radioId) {
  await page.waitForFunction(
    (suffix) => location.hash.includes(suffix),
    hashSuffix,
    { timeout: 45000 },
  );
  await clickRadioById(page, radioId);
}

/** Peddle uses visible radios with id yes / no on many condition steps. */
async function clickYesNoRadio(page, wantYes) {
  const radioId = wantYes ? 'yes' : 'no';
  const clicked = await page.evaluate((id) => {
    const input = document.getElementById(id);
    if (!input) return false;
    const r = input.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) return false;
    const lbl = document.querySelector(`label[for="${id}"]`);
    (lbl || input).click();
    return true;
  }, radioId);
  if (!clicked) {
    await clickRadioById(page, radioId);
  }
  await page.waitForTimeout(500);
  return radioId;
}

async function fillVisibleMileage(page, digits) {
  return page.evaluate((val) => {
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
}

async function runVehicleYmm(page, { year, make, model, zip }) {
  await gotoOfferStart(page);
  await page.getByRole('button', { name: 'Make & Model' }).click().catch(() => {});
  await pickAutocomplete(page, 'Year', year);
  await pickAutocomplete(page, 'Make', make);
  await pickAutocomplete(page, 'Model', model);
  const trimInput = page.locator('input[name="Trim"]');
  if ((await trimInput.isVisible().catch(() => false)) && (await trimInput.isEnabled().catch(() => false))) {
    await trimInput.click();
    await page.waitForTimeout(500);
    const trimOpt = page.getByRole('option').first();
    if (await trimOpt.count()) {
      await trimOpt.click();
    } else {
      await trimInput.press('ArrowDown').catch(() => {});
      await page.waitForTimeout(400);
      await trimInput.press('Enter').catch(() => {});
    }
  }
  const zipDigits = String(zip).replace(/\D/g, '').slice(0, 5);
  const zipInput = page.locator('input[name="zipCode"]');
  if (await zipInput.isVisible().catch(() => false)) {
    await zipInput.fill(zipDigits);
  }
  await waitForNextEnabled(page, 25000);
  await clickNext(page);
  const hashAfter = await page.evaluate(() => location.hash);
  if (hashAfter.includes('vehicle')) {
    await waitForNextEnabled(page, 15000);
    await clickNext(page);
  }
  await page.waitForFunction(() => location.hash.includes('ownership'), null, { timeout: 60000 });
}

async function runVehicleVin(page, { vin, zip }) {
  await gotoOfferStart(page);
  await page.getByRole('button', { name: 'VIN' }).click();
  await page.waitForTimeout(800);
  const vinInput = page
    .locator('input[name="vin"], input[name="VIN"], input[placeholder*="VIN" i]')
    .first();
  await vinInput.waitFor({ state: 'visible', timeout: 25000 });
  await vinInput.fill(String(vin).trim().toUpperCase());
  const zipDigits = String(zip).replace(/\D/g, '').slice(0, 5);
  const zipInput = page.locator('input[name="zipCode"]');
  if (await zipInput.isVisible().catch(() => false)) {
    await zipInput.fill(zipDigits);
  }
  await waitForNextEnabled(page, 20000);
  await clickNext(page);
  await page.waitForFunction(() => location.hash.includes('ownership'), null, { timeout: 60000 });
}

async function runOwnershipFromAnswers(page, peddleAnswers) {
  const financial = peddleAnswers.ownershipFinancial || defaultPeddleAnswers().ownershipFinancial;
  await clickRadioByHash(page, 'ownership-financial', financial);
  await clickNext(page);

  const title = peddleAnswers.ownershipTitle || defaultPeddleAnswers().ownershipTitle;
  await clickRadioByHash(page, 'ownership-title', title);
  await clickNext(page);
}

async function runOwnershipDefaults(page, { titleStatus = 'clean', peddleAnswers } = {}) {
  if (peddleAnswers?.ownershipFinancial && peddleAnswers?.ownershipTitle) {
    await runOwnershipFromAnswers(page, peddleAnswers);
    return;
  }
  await clickRadioByHash(page, 'ownership-financial', 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE');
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

async function runConditionWheels(page, tireMode = 'good', peddleAnswers) {
  if (peddleAnswers?.wheels) {
    await clickRadioByHash(page, 'condition-wheels', peddleAnswers.wheels);
    await clickNext(page);
    return;
  }
  const map = {
    good: 'GOOD_CONDITION_WHEELS_TYPE',
    flat: 'SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE',
    missing: 'SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE',
  };
  const radioId = map[tireMode] || map.good;
  await clickRadioByHash(page, 'condition-wheels', radioId);
  await clickNext(page);
}

/** Hash-aware condition steps using explicit peddleAnswers until offer page. */
async function runConditionWithAnswers(page, { mileage, peddleAnswers, maxSteps = 32 } = {}) {
  const answers = defaultPeddleAnswers(peddleAnswers || {});
  const digits = String(mileage || '').replace(/\D/g, '') || '100000';

  for (let i = 0; i < maxSteps; i += 1) {
    const extracted = await extractOfferUsd(page);
    if (extracted != null) return extracted;

    const hash = await page.evaluate(() => location.hash);
    if (/offer|summary|quote/i.test(hash)) {
      const late = await extractOfferUsd(page);
      if (late != null) return late;
    }

    peddleDebug('condition step', i, hash);

    const filledMileage = await fillVisibleMileage(page, digits);
    if (filledMileage) {
      peddleDebug('filled mileage', digits);
      await clickNext(page);
      continue;
    }

    const radioName = radioNameForHash(hash, answers);
    if (radioName) {
      peddleDebug('radio', radioName);
      await clickRadioByName(page, radioName);
    } else {
      const wantYes = normalizeYesNo(answers.fallbackYesNo) === 'yes';
      const picked = await clickYesNoRadio(page, wantYes);
      peddleDebug('yes/no fallback', wantYes, picked);
    }

    await clickNext(page);
  }
  return extractOfferUsd(page);
}

/** @deprecated use runConditionWithAnswers */
async function runConditionThroughOffer(page, { mileage, maxSteps = 28, preferYes = true } = {}) {
  return runConditionWithAnswers(page, {
    mileage,
    maxSteps,
    peddleAnswers: { fallbackYesNo: preferYes ? 'yes' : 'no' },
  });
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
  const peddleAnswers = input.peddleAnswers || defaultPeddleAnswers();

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
  await runOwnershipDefaults(page, { titleStatus: input.titleStatus, peddleAnswers });
  await runConditionWheels(page, input.tireMode || 'good', peddleAnswers);
  const raw = await runConditionWithAnswers(page, {
    mileage: input.mileage,
    peddleAnswers,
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
  runConditionWithAnswers,
  runConditionThroughOffer,
  extractOfferUsd,
  pickAutocomplete,
  clickNext,
};