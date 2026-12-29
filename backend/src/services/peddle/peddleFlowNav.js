/**
 * Peddle sell.peddle.com/instant-offer navigation helpers.
 * SPA uses hash routes and hidden radios — prefer label clicks on known IDs.
 */

const {
  defaultPeddleAnswers,
  normalizeYesNo,
  radioNameForHash,
  PEDDLE_CONDITION_RADIO,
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

function fieldValueMatches(inputName, actual, want) {
  const a = String(actual || '').trim().toLowerCase();
  const w = String(want || '').trim().toLowerCase();
  if (!a || !w) return false;
  if (inputName === 'Year') return a === w;
  return a === w || a.includes(w) || w.includes(a);
}

function isDropdownJunkText(text) {
  return (
    !text
    || text.length > 80
    || /no matches/i.test(text)
    || /about your car|ownership|condition|location|vehicle$/i.test(text)
  );
}

/** DOM click on a suggestion row under the active field (role=option or list rows). */
async function clickAutocompleteOption(page, inputName, want) {
  return page.evaluate(
    ({ fieldName, query }) => {
      const inputEl = document.querySelector(`input[name="${fieldName}"]`);
      if (!inputEl) return { ok: false, reason: 'no-input' };
      const ir = inputEl.getBoundingClientRect();
      const q = query.toLowerCase();
      const selectors = [
        '[role="option"]',
        '[role="listbox"] li',
        'ul li',
        'li[role="menuitem"]',
        'div[class*="menu"] li',
        'div[class*="Menu"] li',
      ];
      const seen = new Set();
      const options = [];
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (seen.has(el)) continue;
          seen.add(el);
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const text = (el.textContent || '').trim();
          if (!text || text.length > 80 || /no matches/i.test(text)) continue;
          if (/about your car|ownership|condition|location|vehicle$/i.test(text)) continue;
          const nearX = Math.abs(r.left - ir.left) < 360;
          const below = r.top >= ir.top - 16;
          const nearY = r.top < ir.bottom + 320;
          if (nearX && below && nearY) options.push({ el, text });
        }
      }
      const exact = options.find(({ text }) => text.toLowerCase() === q);
      const starts = options.find(({ text }) => text.toLowerCase().startsWith(q));
      const contains = options.find(({ text }) => text.toLowerCase().includes(q));
      const target = (exact || starts || contains)?.el;
      if (!target) {
        return {
          ok: false,
          reason: 'no-option',
          sample: options.slice(0, 5).map(({ text }) => text),
        };
      }
      target.click();
      return { ok: true, picked: target.textContent.trim(), method: 'evaluate' };
    },
    { fieldName: inputName, query: want },
  );
}

/** Playwright click on visible suggestion row aligned with the field. */
async function clickAutocompleteOptionPlaywright(page, inputName, want) {
  const input = page.locator(`input[name="${inputName}"]`);
  const box = await input.boundingBox();
  if (!box) return false;
  const xTol = inputName === 'Year' ? 520 : 380;
  const yMax = inputName === 'Year' ? 420 : 300;
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rowSel = page.locator('li, [role="option"]');
  const count = await rowSel.count();
  for (let i = 0; i < count; i += 1) {
    const el = rowSel.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const t = (await el.innerText()).trim();
    if (!t || !new RegExp(`^${escaped}$`, 'i').test(t)) continue;
    const b = await el.boundingBox();
    if (!b) continue;
    if (Math.abs(b.x - box.x) < xTol && b.y >= box.y - 12 && b.y < box.y + yMax) {
      await el.click({ timeout: 8000 });
      return true;
    }
  }
  const candidates = page.getByText(new RegExp(`^${escaped}$`, 'i'));
  const cCount = await candidates.count();
  for (let i = 0; i < cCount; i += 1) {
    const el = candidates.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const b = await el.boundingBox();
    if (!b) continue;
    if (Math.abs(b.x - box.x) < xTol && b.y >= box.y - 12 && b.y < box.y + yMax) {
      await el.click({ timeout: 8000 });
      return true;
    }
  }
  return false;
}

async function waitForModelTrimEnabled(page, timeoutMs = 20000) {
  return page
    .waitForFunction(
      () => {
        const trim = document.querySelector('input[name="Trim"]');
        return Boolean(trim && !trim.disabled);
      },
      null,
      { timeout: timeoutMs },
    )
    .then(() => true)
    .catch(() => false);
}

async function pickAutocomplete(page, inputName, value) {
  const want = String(value).trim();
  const input = page.locator(`input[name="${inputName}"]`);
  const delay = process.env.PEDDLE_HEADED === 'true' ? 70 : 45;
  const pauseMs = process.env.PEDDLE_HEADED === 'true' ? 1400 : 900;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await input.click({ timeout: 20000 });
    await input.fill('');
    if (inputName === 'Year' && want.length <= 4) {
      await input.fill(want);
    } else {
      await input.pressSequentially(want, { delay: delay + attempt * 15 });
    }
    await page.waitForTimeout(pauseMs);

    let picked = await clickAutocompleteOption(page, inputName, want);
    const viaPw = await clickAutocompleteOptionPlaywright(page, inputName, want);
    if (viaPw) picked = { ok: true, picked: want, method: 'playwright' };

    let afterPick = (await input.inputValue()).trim();
    if (
      (inputName === 'Year' || inputName === 'Make')
      && fieldValueMatches(inputName, afterPick, want)
    ) {
      await input.press('Tab').catch(() => {});
      await page.waitForTimeout(400);
      peddleDebug('autocomplete', inputName, { attempt, want, picked: { ok: true, method: 'typed-tab' } });
      return;
    }

    if (inputName === 'Model' && !picked.ok) {
      const camryRow = page.locator('li').filter({ hasText: new RegExp(`^${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (await camryRow.first().isVisible().catch(() => false)) {
        await camryRow.first().click({ timeout: 8000 });
        picked = { ok: true, method: 'li-click' };
        afterPick = (await input.inputValue()).trim();
      }
    }

    if (!picked.ok && inputName !== 'Year' && inputName !== 'Make') {
      await input.press('ArrowDown').catch(() => {});
      await page.waitForTimeout(250);
      await input.press('Enter').catch(() => {});
      await page.waitForTimeout(500);
      const afterKb = (await input.inputValue()).trim();
      if (fieldValueMatches(inputName, afterKb, want)) {
        picked = { ok: true, method: 'keyboard' };
      } else {
        picked = { ok: false, method: 'keyboard-miss', got: afterKb };
      }
    }

    peddleDebug('autocomplete', inputName, { attempt, want, picked });

    if (inputName === 'Model') {
      if (picked.ok) {
        const trimReady = await waitForModelTrimEnabled(page, 15000);
        if (trimReady) return;
      }
      peddleDebug('autocomplete', inputName, 'trim-still-disabled-retry');
      continue;
    }

    const actual = (await input.inputValue()).trim();
    if (picked.ok && fieldValueMatches(inputName, actual, want)) return;
    await input.click();
    await page.waitForTimeout(300);
  }

  const finalVal = (await input.inputValue()).trim();
  const err = new Error(
    `Peddle ${inputName} autocomplete failed (wanted "${want}", got "${finalVal}").`,
  );
  err.code = 'PEDDLE_VEHICLE_AUTOCOMPLETE';
  throw err;
}

async function fillZipCode(page, zip) {
  const digits = String(zip).replace(/\D/g, '').slice(0, 5);
  if (!digits) return;
  const zipInput = page.locator('input[name="zipCode"]');
  if (await zipInput.isVisible().catch(() => false)) {
    await zipInput.fill(digits);
    return;
  }
  await page.evaluate((z) => {
    const input = document.querySelector('input[name="zipCode"]');
    if (!input) return;
    input.scrollIntoView({ block: 'center' });
    input.focus();
    input.value = z;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, digits);
}

async function isPeddleNextEnabled(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) =>
      /^(Next|Continue)$/i.test((b.innerText || '').trim()),
    );
    const btn = buttons[buttons.length - 1];
    return Boolean(btn && !btn.disabled);
  });
}

async function pickFirstTrim(page) {
  if (await isPeddleNextEnabled(page)) {
    peddleDebug('trim', { skipped: true, reason: 'next-already-enabled' });
    return;
  }
  const trimInput = page.locator('input[name="Trim"]');
  await trimInput.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(
    () => {
      const t = document.querySelector('input[name="Trim"]');
      return t && !t.disabled;
    },
    null,
    { timeout: 25000 },
  );
  await trimInput.click();
  await page.waitForTimeout(700);
  await trimInput.press('ArrowDown').catch(() => {});
  await page.waitForTimeout(400);

  let picked = await page.evaluate(() => {
    const inputEl = document.querySelector('input[name="Trim"]');
    if (!inputEl) return { ok: false };
    const ir = inputEl.getBoundingClientRect();
    const selectors = ['[role="option"]', '[role="listbox"] li', 'ul li'];
    const seen = new Set();
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const text = (el.textContent || '').trim();
        if (
          !text
          || text.length > 80
          || /no matches|not sure|start typing/i.test(text)
          || /about your car|ownership|condition|location|vehicle$/i.test(text)
        ) {
          continue;
        }
        if (Math.abs(r.left - ir.left) < 360 && r.top >= ir.top - 16 && r.top < ir.bottom + 320) {
          el.click();
          return { ok: true, picked: text };
        }
      }
    }
    return { ok: false };
  });

  if (!picked.ok) {
    const box = await trimInput.boundingBox();
    const liCount = await page.locator('li').count();
    for (let i = 0; i < liCount; i += 1) {
      const row = page.locator('li').nth(i);
      if (!(await row.isVisible().catch(() => false))) continue;
      const t = (await row.innerText()).trim();
      if (!t || /not sure|no matches|start typing/i.test(t)) continue;
      const b = await row.boundingBox();
      if (box && b && Math.abs(b.x - box.x) < 400 && b.y >= box.y - 8 && b.y < box.y + 320) {
        await row.click({ timeout: 5000 });
        picked = { ok: true, picked: t, method: 'playwright-li' };
        break;
      }
    }
  }
  if (!picked.ok) {
    await trimInput.press('Enter').catch(() => {});
    picked = { ok: true, method: 'keyboard' };
  }
  peddleDebug('trim', picked);
  await page.waitForTimeout(500);

  const trimVal = (await trimInput.inputValue()).trim();
  const nextReady = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /^(Next|Continue)$/i.test((b.innerText || '').trim()));
    return Boolean(btn && !btn.disabled);
  });
  if (!trimVal && !nextReady) {
    const err = new Error('Peddle Trim selection failed — Next may stay disabled.');
    err.code = 'PEDDLE_VEHICLE_TRIM';
    throw err;
  }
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

/** Peddle uses `name` on radios (often hidden); token may match name or legacy id. */
async function clickPeddleRadio(page, token) {
  const clicked = await page.evaluate((radioToken) => {
    let input = document.getElementById(radioToken);
    if (!input) {
      input = document.querySelector(`input[type="radio"][name="${radioToken}"]`);
    }
    if (!input) return false;
    const lbl =
      document.querySelector(`label[for="${input.id}"]`)
      || document.querySelector(`label[for="${radioToken}"]`);
    const target = lbl || input;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    target.click();
    return true;
  }, token);
  if (clicked) {
    await page.waitForTimeout(400);
    const checked = await page.evaluate(
      (radioToken) => Boolean(document.querySelector(`input[type="radio"][name="${radioToken}"]`)?.checked
        || document.getElementById(radioToken)?.checked),
      token,
    );
    if (checked) {
      await page.waitForTimeout(300);
      return;
    }
  }
  const labelFor = page.locator(`label[for="${token}"]`).first();
  if (await labelFor.count()) {
    await labelFor.scrollIntoViewIfNeeded().catch(() => {});
    await labelFor.click({ timeout: 10000, force: true });
    await page.waitForTimeout(700);
    return;
  }
  const byName = page.locator(`input[type="radio"][name="${token}"]`).first();
  if (await byName.count()) {
    await byName.scrollIntoViewIfNeeded().catch(() => {});
    await byName.click({ force: true, timeout: 10000 });
    await page.waitForTimeout(700);
    return;
  }
  const forced = await page.evaluate((radioToken) => {
    const input =
      document.querySelector(`input[type="radio"][name="${radioToken}"]`)
      || document.getElementById(radioToken);
    if (!input) return false;
    input.checked = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.checked;
  }, token);
  if (forced) {
    await page.waitForTimeout(700);
    return;
  }
  throw new Error(`Peddle radio not found: ${token}`);
}

async function clickRadioByName(page, radioName) {
  return clickPeddleRadio(page, radioName);
}

async function clickRadioById(page, radioId) {
  return clickPeddleRadio(page, radioId);
}

/** Visible copy on Peddle ownership steps (hash #ownership-*-question). */
const OWNERSHIP_OPTION_PATTERNS = {
  OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE: /own it outright|paid off|yes.*paid/i,
  FINANCE_OWNERSHIP_FINANCIAL_TYPE: /financ|still making payments|still owe/i,
  LEASE_OWNERSHIP_FINANCIAL_TYPE: /lease/i,
  CLEAN_OWNERSHIP_TITLE_TYPE: /yes.*clean title/i,
  SALVAGE_OR_REBUILT_OWNERSHIP_TITLE_TYPE: /salvage or rebuilt/i,
  MISSING_OWNERSHIP_TITLE_TYPE: /don.t have the title/i,
};

async function clickVisibleOptionByPattern(page, radioToken, pattern, debugKey) {
  if (!pattern) return false;
  const viaText = await page.evaluate((source) => {
    const re = new RegExp(source, 'i');
    const nodes = [...document.querySelectorAll('label, button, div, span, p, li')];
    const hits = nodes.filter((el) => {
      const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 140) return false;
      if (!re.test(t)) return false;
      if (/_(OWNERSHIP|CONDITION)_.*_TYPE/.test(t)) return false;
      if (/what car are you selling|instant offer|get an instant/i.test(t)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 24;
    });
    const labels = hits.filter((el) => el.tagName === 'LABEL');
    const pool = labels.length ? labels : hits;
    pool.sort((a, b) => (a.innerText?.length || 0) - (b.innerText?.length || 0));
    const el = pool[0];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.click();
    return el.innerText.trim().slice(0, 72);
  }, pattern.source);
  peddleDebug(debugKey, radioToken, viaText);
  await page.waitForTimeout(700);
  const checked = await page
    .waitForFunction(
      (token) => Boolean(document.querySelector(`input[type="radio"][name="${token}"]`)?.checked),
      radioToken,
      { timeout: 8000 },
    )
  .then(() => true)
  .catch(() => false);
  return Boolean(viaText && checked);
}

const CONDITION_WHEELS_PATTERNS = {
  GOOD_CONDITION_WHEELS_TYPE: /inflated|mounted on the vehicle|all tires/i,
  SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE: /flat/i,
  SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE: /missing/i,
};

const CONDITION_VISIBLE_PATTERNS = {
  HAS_WORKING_BATTERY_CONDITION_TYPE: /^yes[,.].*battery/i,
  DOES_NOT_HAVE_WORKING_BATTERY_CONDITION_TYPE: /^no[,.].*battery|does not have a working battery/i,
  HAS_KEY_CONDITION_HAS_KEY_TYPE: /^yes[,.].*key/i,
  DOES_NOT_HAVE_KEY_CONDITION_HAS_KEY_TYPE: /^no[,.].*key|don.t have the key/i,
  DRIVES_CONDITION_DRIVABILITY_TYPE: /yes.*drive|starts and drives|drives on its own/i,
  STARTS_CONDITION_DRIVABILITY_TYPE: /^yes.*start|starts but does not drive/i,
  DOES_NOT_START_CONDITION_DRIVABILITY_TYPE: /^no.*start|does not start|won.t start/i,
  YES_CONDITION_CATALYTIC_CONVERTER_TYPE: /yes.*catalytic|has a catalytic/i,
  NO_CONDITION_CATALYTIC_CONVERTER_TYPE: /no.*catalytic|missing.*catalytic/i,
  NO_CONDITION_EXTERIOR_DAMAGE_TYPE: /nothing major, just a few dings|no, nothing major/i,
  YES_CONDITION_EXTERIOR_DAMAGE_TYPE: /yes, it has some rust or exterior damage/i,
  INTACT_CONDITION_INTERIOR_TYPE: /all interior parts are there and in good condition/i,
  NOT_INTACT_CONDITION_INTERIOR_TYPE: /some interior parts are damaged or missing/i,
  INTACT_CONDITION_GLASS_TYPE: /in-place, with no damage|all the mirrors, glass, and lights are in-place/i,
  NOT_INTACT_CONDITION_GLASS_TYPE: /loose, damaged, or missing/i,
  INTACT_CONDITION_ENGINE_TYPE: /engine and transmission are installed and intact/i,
  MISSING_PARTS_CONDITION_ENGINE_TYPE: /missing parts/i,
  NO_CONDITION_AIRBAGS_DEPLOYED_TYPE: /no, they.re intact|they.re intact/i,
  YES_CONDITION_AIRBAGS_DEPLOYED_TYPE: /yes, they.re deployed/i,
  NO_CONDITION_HAS_LOOSE_OR_MISSING_PANELS_TYPE: /yes, all exterior parts and panels are attached/i,
  YES_CONDITION_HAS_LOOSE_OR_MISSING_PANELS_TYPE: /broken, loose, or missing/i,
  NO_CONDITION_HAS_FLOOD_OR_FIRE_DAMAGE_TYPE: /no, thank goodness/i,
  YES_CONDITION_HAS_FLOOD_OR_FIRE_DAMAGE_TYPE: /yes, it has been in a flood or fire/i,
  YES_CONDITION_CATALYTIC_CONVERTER_TYPE: /yes, it.s attached/i,
  NO_CONDITION_CATALYTIC_CONVERTER_TYPE: /no, it.s missing/i,
};

async function clickConditionOption(page, radioToken) {
  const pattern = CONDITION_VISIBLE_PATTERNS[radioToken];
  peddleDebug('condition-option', radioToken);
  if (pattern && await clickVisibleOptionByPattern(page, radioToken, pattern, 'condition-text-click')) {
    if (await isPeddleNextEnabled(page)) return;
  }
  await clickPeddleRadio(page, radioToken);
  await waitForNextEnabled(page, 15000).catch(() => {});
}

const DRIVES_QUESTION_PATTERNS = {
  drives: /yes.*roadworthy/i,
  starts: /only a few feet/i,
  does_not_start: /no.*doesn.t drive|does not drive/i,
};

const STARTS_QUESTION_PATTERNS = {
  drives: /yes, it starts right up/i,
  starts: /only with a jump-start/i,
  does_not_start: /no, it doesn.t start/i,
};

async function isDrivesQuestionVisible(page) {
  const prompt = await page.getByText(/can you drive your/i).first().isVisible().catch(() => false);
  const roadworthy = await page.getByText(/yes.*roadworthy/i).first().isVisible().catch(() => false);
  return Boolean(prompt || roadworthy);
}

/** Click the radio card whose visible text matches (most reliable on Peddle option rows). */
async function clickRadioCardByText(page, pattern) {
  return page.evaluate((source) => {
    const re = new RegExp(source, 'i');
    const inputs = [...document.querySelectorAll('input[type="radio"]')];
    for (const input of inputs) {
      const root =
        input.closest('[class*="option"], [class*="Option"], label, li, fieldset')
        || input.parentElement?.parentElement;
      const text = (root?.innerText || input.parentElement?.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 280 || !re.test(text)) continue;
      const lbl = input.id ? document.querySelector(`label[for="${input.id}"]`) : null;
      const target = lbl || root || input;
      target.scrollIntoView({ block: 'center' });
      target.click();
      input.checked = true;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, name: input.name, id: input.id, snippet: text.slice(0, 72) };
    }
    return { ok: false };
  }, pattern.source);
}

async function clickVisibleTextOption(page, pattern, debugKey) {
  const viaText = await page.evaluate((source) => {
    const re = new RegExp(source, 'i');
    const nodes = [...document.querySelectorAll('label, button, div, span, p, li')];
    const hits = nodes.filter((el) => {
      const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 200) return false;
      if (!re.test(t)) return false;
      if (/what car are you selling|instant offer/i.test(t)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 24;
    });
    const labels = hits.filter((el) => el.tagName === 'LABEL');
    const pool = labels.length ? labels : hits;
    pool.sort((a, b) => (a.innerText?.length || 0) - (b.innerText?.length || 0));
    const el = pool[0];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.click();
    return el.innerText.trim().slice(0, 80);
  }, pattern.source);
  peddleDebug(debugKey, viaText);
  await page.waitForTimeout(800);
  await waitForNextEnabled(page, 25000);
  return viaText;
}

const STARTS_RADIO_TRY = {
  drives: [
    'HAS_STARTS_CONDITION_STARTS_TYPE',
    'YES_CONDITION_STARTS_TYPE',
    'STARTS_CONDITION_STARTS_TYPE',
    'DRIVES_CONDITION_DRIVABILITY_TYPE',
  ],
  starts: ['JUMP_START_CONDITION_STARTS_TYPE', 'STARTS_WITH_JUMP_CONDITION_STARTS_TYPE'],
  does_not_start: ['DOES_NOT_START_CONDITION_STARTS_TYPE', 'DOES_NOT_START_CONDITION_DRIVABILITY_TYPE'],
};

const DRIVES_RADIO_TRY = {
  drives: ['DRIVES_CONDITION_DRIVABILITY_TYPE'],
  starts: ['STARTS_CONDITION_DRIVABILITY_TYPE'],
  does_not_start: ['DOES_NOT_START_CONDITION_DRIVABILITY_TYPE'],
};

async function clickRadioOptionWithFallback(page, pattern, radioNames, debugKey) {
  const card = await clickRadioCardByText(page, pattern);
  peddleDebug(debugKey, 'card', card);
  if (!card?.ok) {
    const role = page.getByRole('radio', { name: pattern });
    if (await role.count()) {
      await role.first().click({ force: true, timeout: 8000 });
    }
  }
  await page.waitForTimeout(400);
  for (const name of radioNames) {
    if (await isPeddleNextEnabled(page)) return;
    await clickPeddleRadio(page, name).catch(() => {});
    await page.waitForTimeout(300);
  }
  await waitForNextEnabled(page, 25000).catch(() => {});
}

/** "Can you drive your Toyota?" — #condition-drives-question */
async function clickDrivesQuestion(page, drivability = 'drives') {
  const mode = drivability || 'drives';
  const pattern = DRIVES_QUESTION_PATTERNS[mode] || DRIVES_QUESTION_PATTERNS.drives;
  const names = DRIVES_RADIO_TRY[mode] || DRIVES_RADIO_TRY.drives;
  await clickRadioOptionWithFallback(page, pattern, names, `drives-question-${mode}`);
}

/** #condition-starts-question */
async function clickStartsQuestion(page, drivability = 'drives') {
  const mode = drivability || 'drives';
  const pattern = STARTS_QUESTION_PATTERNS[mode] || STARTS_QUESTION_PATTERNS.drives;
  const names = STARTS_RADIO_TRY[mode] || STARTS_RADIO_TRY.drives;
  await clickRadioOptionWithFallback(page, pattern, names, `starts-question-${mode}`);
}

async function isEngineQuestionVisible(page) {
  return page.getByText(/what.s under the hood/i).first().isVisible().catch(() => false);
}

async function isMileageQuestionVisible(page) {
  return page.getByText(/what.s the mileage on your/i).first().isVisible().catch(() => false);
}

async function stepFingerprint(page) {
  return page.evaluate(() => {
    const hash = location.hash || '';
    const path = location.pathname || '';
    const heading = document.querySelector('h1, h2, [role="heading"]');
    const q = (heading?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `${path}|${hash}|${q}`;
  });
}

async function isPeddleOfferPresentation(page) {
  const url = page.url();
  return /\/instant-offer\/[^/]+\/presentation/i.test(url);
}

async function clickOwnershipQuestionOption(page, radioToken) {
  const pattern = OWNERSHIP_OPTION_PATTERNS[radioToken];
  peddleDebug('ownership-option', radioToken);
  if (await clickVisibleOptionByPattern(page, radioToken, pattern, 'ownership-text-click')) {
    if (await isPeddleNextEnabled(page)) return;
  }
  await clickPeddleRadio(page, radioToken);
}

async function clickConditionWheelsOption(page, radioToken) {
  const pattern = CONDITION_WHEELS_PATTERNS[radioToken] || CONDITION_WHEELS_PATTERNS.GOOD_CONDITION_WHEELS_TYPE;
  peddleDebug('wheels-option', radioToken);
  if (await clickVisibleOptionByPattern(page, radioToken, pattern, 'wheels-text-click')) {
    if (await isPeddleNextEnabled(page)) return;
  }
  await clickPeddleRadio(page, radioToken);
}

async function clickRadioByHash(page, hashSuffix, radioToken) {
  await page.waitForFunction(
    (suffix) => location.hash.includes(suffix),
    hashSuffix,
    { timeout: 45000 },
  );
  peddleDebug('hash-step', hashSuffix, await page.evaluate(() => location.hash));
  if (hashSuffix.includes('ownership')) {
    await clickOwnershipQuestionOption(page, radioToken);
    return;
  }
  if (hashSuffix.includes('condition-wheels')) {
    await clickConditionWheelsOption(page, radioToken);
    return;
  }
  await clickPeddleRadio(page, radioToken);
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

function roundMileageThousands(raw) {
  const n = Number(String(raw || '').replace(/\D/g, ''));
  if (!Number.isFinite(n) || n < 1000) return 100000;
  return Math.round(n / 1000) * 1000;
}

function formatMileageForPeddle(miles) {
  return Math.round(miles).toLocaleString('en-US');
}

/** Peddle rounds to nearest 1k and expects comma-formatted typing for validation. */
async function fillPeddleMileageStep(page, mileageRaw) {
  const rounded = roundMileageThousands(mileageRaw);
  const display = formatMileageForPeddle(rounded);
  const mileageInput = page.locator('input[name="mileage"]').filter({ visible: true }).first();
  await mileageInput.waitFor({ state: 'visible', timeout: 35000 });
  await mileageInput.click();
  await mileageInput.fill('');
  await mileageInput.pressSequentially(display, { delay: 55 });
  await mileageInput.press('Tab').catch(() => {});
  await page.waitForTimeout(900);

  let invalid = await mileageInput.getAttribute('aria-invalid').catch(() => null);
  peddleDebug('mileage-fill', { display, rounded, invalid });

  if (invalid === 'true') {
    await mileageInput.click();
    await mileageInput.fill('');
    await mileageInput.pressSequentially(String(rounded), { delay: 45 });
    await mileageInput.press('Tab').catch(() => {});
    await page.waitForTimeout(900);
    invalid = await mileageInput.getAttribute('aria-invalid').catch(() => null);
  }

  if (invalid === 'true') {
    const unverified = page.getByText(/mileage can.t be verified/i).first();
    if (await unverified.isVisible().catch(() => false)) {
      await unverified.click({ timeout: 5000 });
      await page.waitForTimeout(500);
    } else {
      const box = page.locator('input[name="isZeroMileage"], input[type="checkbox"]').filter({ visible: true });
      if (await box.count()) {
        await box.first().check({ force: true }).catch(() => {});
      }
    }
  }

  await waitForNextEnabled(page, 25000);
}

async function runVehicleYmm(page, { year, make, model, zip }) {
  await gotoOfferStart(page);
  await page.getByRole('button', { name: 'Make & Model' }).click().catch(() => {});
  await pickAutocomplete(page, 'Year', year);
  await pickAutocomplete(page, 'Make', make);
  await pickAutocomplete(page, 'Model', model);
  await page.waitForTimeout(900);
  await pickFirstTrim(page);
  await advanceThroughVehicleAndLocation(page, zip);
  await page.waitForFunction(() => location.hash.includes('ownership'), null, { timeout: 90000 });
}

/** Peddle vehicle flow: ymm (+ trim) → location/ZIP → ownership. */
async function advanceThroughVehicleAndLocation(page, zip) {
  for (let step = 0; step < 6; step += 1) {
    await page.waitForTimeout(600);
    const hash = await page.evaluate(() => location.hash);
    peddleDebug('vehicle-flow', { step, hash });
    if (hash.includes('ownership')) return;

    if (hash.includes('vehicle-location') || hash.includes('location')) {
      await fillZipCode(page, zip);
      await page.waitForTimeout(500);
      await waitForNextEnabled(page, 35000);
      if (await isPeddleNextEnabled(page)) {
        await clickNext(page);
        await page.waitForFunction(() => location.hash.includes('ownership'), null, { timeout: 60000 });
      }
      return;
    }

    const zipVisible = await page.locator('input[name="zipCode"]').isVisible().catch(() => false);
    if (zipVisible) {
      await fillZipCode(page, zip);
      await page.waitForTimeout(400);
    }

    await waitForNextEnabled(page, 35000);
    if (await isPeddleNextEnabled(page)) {
      await clickNext(page);
      await page.waitForTimeout(1200);
      continue;
    }
    await page.waitForTimeout(1000);
  }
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
  await waitForNextEnabled(page, 20000);
  await clickNext(page);

  const title = peddleAnswers.ownershipTitle || defaultPeddleAnswers().ownershipTitle;
  await clickRadioByHash(page, 'ownership-title', title);
  await waitForNextEnabled(page, 20000);
  await clickNext(page);
}

function titleRadioFromGraceStatus(titleStatus) {
  const t = String(titleStatus || 'clean').toLowerCase();
  if (t === 'salvage' || t === 'rebuilt' || t === 'parts_only') {
    return 'SALVAGE_OR_REBUILT_OWNERSHIP_TITLE_TYPE';
  }
  if (t === 'missing' || t === 'no_title' || t === 'missing_unknown') {
    return 'MISSING_OWNERSHIP_TITLE_TYPE';
  }
  return 'CLEAN_OWNERSHIP_TITLE_TYPE';
}

async function runOwnershipDefaults(page, { titleStatus = 'clean', peddleAnswers } = {}) {
  if (peddleAnswers?.ownershipFinancial && peddleAnswers?.ownershipTitle) {
    await runOwnershipFromAnswers(page, peddleAnswers);
    return;
  }
  await clickRadioByHash(page, 'ownership-financial', 'OUTRIGHT_OWNERSHIP_FINANCIAL_TYPE');
  await waitForNextEnabled(page, 20000);
  await clickNext(page);

  const titleRadio = titleRadioFromGraceStatus(titleStatus);
  await clickRadioByHash(page, 'ownership-title', titleRadio);
  await waitForNextEnabled(page, 20000);
  await clickNext(page);
}

async function runConditionWheels(page, tireMode = 'good', peddleAnswers) {
  const map = {
    good: 'GOOD_CONDITION_WHEELS_TYPE',
    flat: 'SOME_FLAT_TIRES_CONDITION_WHEELS_TYPE',
    missing: 'SOME_MISSING_TIRES_CONDITION_WHEELS_TYPE',
  };
  const radioId = peddleAnswers?.wheels || map[tireMode] || map.good;
  await clickRadioByHash(page, 'condition-wheels', radioId);
  await waitForNextEnabled(page, 20000);
  await clickNext(page);
}

async function handleOwnershipHashStep(page, hash, answers) {
  if (/ownership-financial/i.test(hash)) {
    await clickOwnershipQuestionOption(page, answers.ownershipFinancial);
    return true;
  }
  if (/ownership-title/i.test(hash)) {
    await clickOwnershipQuestionOption(page, answers.ownershipTitle);
    return true;
  }
  return false;
}

/** Hash + visible-question condition steps until offer presentation. */
async function runConditionWithAnswers(page, { mileage, peddleAnswers, maxSteps = 48 } = {}) {
  const answers = defaultPeddleAnswers(peddleAnswers || {});
  const digits = String(mileage || '').replace(/\D/g, '') || '100000';
  let lastFingerprint = '';
  let stallCount = 0;

  for (let i = 0; i < maxSteps; i += 1) {
    if (await isPeddleOfferPresentation(page)) {
      const onPresentation = await extractOfferUsd(page);
      if (onPresentation != null) return onPresentation;
    }

    const extracted = await extractOfferUsd(page);
    if (extracted != null) return extracted;

    const hash = await page.evaluate(() => location.hash);
    const fingerprint = await stepFingerprint(page);
    if (fingerprint === lastFingerprint) {
      stallCount += 1;
    } else {
      stallCount = 0;
      lastFingerprint = fingerprint;
    }
    if (stallCount >= 2) {
      const err = new Error(`Peddle flow stalled at ${fingerprint}`);
      err.code = 'PEDDLE_STALLED';
      err.statusCode = 502;
      throw err;
    }

    peddleDebug('condition step', i, hash, fingerprint);

    if (await handleOwnershipHashStep(page, hash, answers)) {
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if (/condition-wheels/i.test(hash)) {
      await clickConditionWheelsOption(page, answers.wheels);
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if (/condition-drivability/i.test(hash)) {
      const mode = answers.drivability || 'drives';
      if (mode === 'drives' || mode === 'starts') {
        await clickStartsQuestion(page, mode);
        await clickDrivesQuestion(page, mode);
      } else {
        await clickStartsQuestion(page, mode);
      }
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if (/condition-starts|starts-question/i.test(hash) && !/condition-drives|drives-question/i.test(hash)) {
      await clickStartsQuestion(page, answers.drivability);
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if (/condition-drives|drives-question/i.test(hash) || (await isDrivesQuestionVisible(page))) {
      await clickDrivesQuestion(page, answers.drivability);
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if ((await isEngineQuestionVisible(page)) && !(await isMileageQuestionVisible(page))) {
      await clickConditionOption(page, PEDDLE_CONDITION_RADIO.engineIntact.yes);
      await waitForNextEnabled(page, 20000);
      await clickNext(page);
      continue;
    }

    if (
      /mileage/i.test(hash)
      || (await isMileageQuestionVisible(page))
    ) {
      if (await isDrivesQuestionVisible(page)) {
        await clickDrivesQuestion(page, answers.drivability);
        await waitForNextEnabled(page, 20000);
        await clickNext(page);
        continue;
      }
      if (await isEngineQuestionVisible(page)) {
        await clickConditionOption(page, PEDDLE_CONDITION_RADIO.engineIntact.yes);
        await waitForNextEnabled(page, 20000);
        await clickNext(page);
        continue;
      }
      const mileageVisible = await page.locator('input[name="mileage"]').filter({ visible: true }).count();
      if (mileageVisible) {
        await fillPeddleMileageStep(page, digits);
        await clickNext(page);
      } else {
        await page.waitForTimeout(1500);
        await fillPeddleMileageStep(page, digits).catch(() => {});
        if (await isPeddleNextEnabled(page)) await clickNext(page);
      }
      continue;
    }

    const radioName = radioNameForHash(hash, answers);
    if (radioName && (radioName.endsWith('_TYPE') || radioName.includes('OWNERSHIP'))) {
      if (radioName.includes('OWNERSHIP')) {
        await clickOwnershipQuestionOption(page, radioName);
      } else {
        await clickConditionOption(page, radioName);
      }
    } else {
      const err = new Error(`Unhandled Peddle step: ${hash || fingerprint}`);
      err.code = 'PEDDLE_UNKNOWN_STEP';
      err.statusCode = 502;
      throw err;
    }

    await waitForNextEnabled(page, 20000);
    await clickNext(page);
    await page.waitForURL(/\/instant-offer\/[^/]+\/presentation/i, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(800);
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
  const url = page.url();
  const hash = await page.evaluate(() => location.hash);
  const text = await page.locator('body').innerText();
  const offerContext =
    /\/instant-offer\/[^/]+\/presentation/i.test(url)
    || /ta da|love to buy|we.?d love to buy|instant offer/i.test(text)
    || /offer|paid|we.?ll pay|cash/i.test(text)
    || /offer|summary|quote/i.test(hash);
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
  gotoOfferStart,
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