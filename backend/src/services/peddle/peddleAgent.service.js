/**
 * LLM-driven Peddle instant-offer navigation (lab). Playwright executes; OpenAI picks actions.
 */
const OpenAI = require('openai');
const {
  gotoOfferStart,
  extractOfferUsd,
  clickNext,
} = require('./peddleFlowNav');
const { defaultPeddleAnswers } = require('./peddleAnswerCatalog');

const DEFAULT_MAX_STEPS = 32;

function peddleAgentDebug(...args) {
  if (String(process.env.PEDDLE_DEBUG || '').toLowerCase() === 'true') {
    // eslint-disable-next-line no-console
    console.log('[peddle-agent]', ...args);
  }
}

function getOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const err = new Error('OPENAI_API_KEY is required for G2G_LAB_PEDDLE_AGENT.');
    err.statusCode = 503;
    err.code = 'PEDDLE_AGENT_NO_OPENAI';
    throw err;
  }
  return new OpenAI({ apiKey });
}

function agentModel() {
  return (process.env.PEDDLE_AGENT_MODEL || 'gpt-4o-mini').trim();
}

function maxAgentSteps() {
  const n = Number(process.env.PEDDLE_AGENT_MAX_STEPS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_STEPS;
}

function buildVehicleFacts(peddleInput) {
  const answers = defaultPeddleAnswers(peddleInput.peddleAnswers || {});
  return {
    entryMode: peddleInput.entryMode || 'ymm',
    vin: peddleInput.vin || null,
    year: String(peddleInput.year || ''),
    make: String(peddleInput.make || ''),
    model: String(peddleInput.model || ''),
    zip: String(peddleInput.zip || '').replace(/\D/g, '').slice(0, 5),
    mileage: String(peddleInput.mileage || '').replace(/\D/g, '') || '100000',
    titleStatus: peddleInput.titleStatus || 'clean',
    peddleAnswers: answers,
    answerPolicy: {
      ownership: 'own outright, clean title',
      tires: 'all inflated and attached',
      battery: 'yes installed and works',
      key: 'yes have key',
      starts: answers.drivability === 'does_not_start' ? 'does not start' : 'starts right up',
      drives:
        answers.drivability === 'drives'
          ? 'yes roadworthy'
          : answers.drivability === 'starts'
            ? 'only a few feet'
            : 'does not drive',
      engine: 'installed and intact',
      mileageFormat: 'nearest 1000 with comma e.g. 150,000',
      exterior: 'no major damage, dings ok',
      panels: 'all attached',
      glass: 'in-place no damage',
      catalytic: 'yes attached',
      airbags: 'intact not deployed',
      interior: 'good condition',
      floodFire: 'no flood or fire',
    },
  };
}

async function observePageState(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) =>
      /^(Next|Continue)$/i.test((b.innerText || '').trim()),
    );
    const nextBtn = buttons[buttons.length - 1];
    const radioOptions = [];
    for (const input of document.querySelectorAll('input[type="radio"]')) {
      const r = input.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0 && !input.id) continue;
      const lbl =
        (input.id && document.querySelector(`label[for="${input.id}"]`))
        || input.closest('label');
      const text = (lbl?.innerText || input.parentElement?.innerText || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      if (!text) continue;
      radioOptions.push({
        name: input.name,
        checked: input.checked,
        text,
      });
    }
    const headings = [...document.querySelectorAll('h1, h2, h3')]
      .map((h) => (h.innerText || '').replace(/\s+/g, ' ').trim())
      .filter((t) => t && t.length < 200)
      .slice(0, 6);
    const inputs = [];
    for (const el of document.querySelectorAll('input:not([type="hidden"])')) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      inputs.push({
        name: el.name,
        type: el.type,
        value: el.value,
        placeholder: el.placeholder || '',
      });
    }
    const tabs = [...document.querySelectorAll('button')]
      .map((b) => (b.innerText || '').trim())
      .filter((t) => /make|model|vin/i.test(t))
      .slice(0, 4);
    return {
      url: location.href,
      hash: location.hash,
      headings,
      tabs,
      nextEnabled: Boolean(nextBtn && !nextBtn.disabled),
      radioOptions: radioOptions.slice(0, 14),
      inputs: inputs.slice(0, 12),
      offerSnippet: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1200),
    };
  });
}

function stateFingerprint(state) {
  return `${state.url}|${state.hash}|${(state.headings || []).join('//')}`;
}

async function decideAgentAction(openai, facts, state, stepIndex) {
  const system = `You automate Peddle sell.peddle.com/instant-offer for a lab quote bot.
Respond with JSON only (no markdown). Schema:
{"action":"click_radio"|"fill"|"click_button"|"click_next"|"finish","textMatch":"substring of ONE visible option or button","fieldName":"input name attribute","value":"text to type","offerUsd":number|null,"note":"brief"}

Rules:
- Use vehicle FACTS and answerPolicy; never contradict peddleAnswers.
- action click_radio: textMatch must match one of radioOptions[].text (short distinctive phrase).
- action fill: fieldName from inputs[] (zipCode, mileage, Year, Make, Model, Trim, vin).
- action click_button: for tabs like "Make & Model" or "VIN", or obvious UI buttons.
- action click_next: only when nextEnabled is true and current step is complete.
- action finish: when url has /presentation/ or offerSnippet shows a dollar offer; set offerUsd if visible.
- One action per turn. Prefer click_radio over generic clicks.
- Mileage: use comma thousands per answerPolicy.
- Do not sign in, pay, or enter PII beyond ZIP/mileage already in FACTS.`;

  const user = JSON.stringify({
    step: stepIndex,
    facts,
    page: state,
  });

  const completion = await openai.chat.completions.create({
    model: agentModel(),
    temperature: 0,
    max_tokens: 400,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });

  const raw = completion.choices[0]?.message?.content?.trim() || '{}';
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { action: 'click_next', note: 'parse-fallback' };
  }
  peddleAgentDebug('decision', stepIndex, parsed);
  return parsed;
}

async function clickRadioByTextMatch(page, textMatch) {
  if (!textMatch || String(textMatch).length < 3) return false;
  const needle = String(textMatch).toLowerCase();
  const clicked = await page.evaluate((sub) => {
    const s = sub.toLowerCase();
    for (const input of document.querySelectorAll('input[type="radio"]')) {
      const lbl =
        (input.id && document.querySelector(`label[for="${input.id}"]`))
        || input.closest('label');
      const root = lbl || input.parentElement?.parentElement;
      const text = (root?.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text.toLowerCase().includes(s)) continue;
      const target = lbl || root || input;
      target.scrollIntoView({ block: 'center' });
      target.click();
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return text.slice(0, 80);
    }
    return null;
  }, needle);
  if (clicked) {
    peddleAgentDebug('click_radio', clicked);
    await page.waitForTimeout(600);
    return true;
  }
  const role = page.getByRole('radio', { name: new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
  if (await role.count()) {
    await role.first().click({ force: true, timeout: 8000 });
    return true;
  }
  return false;
}

async function executeAgentAction(page, action, facts) {
  const act = action?.action || 'click_next';

  if (act === 'finish') {
    const fromLlm = Number(action.offerUsd);
    if (Number.isFinite(fromLlm) && fromLlm >= 50) return { finished: true, offerUsd: Math.round(fromLlm) };
    const extracted = await extractOfferUsd(page);
    if (extracted != null) return { finished: true, offerUsd: extracted };
    return { finished: false };
  }

  if (act === 'fill') {
    const name = action.fieldName || action.field;
    let value = action.value ?? '';
    if (!name) return { finished: false };
    if (name === 'mileage' || name === 'Mileage') {
      const digits = String(facts.mileage || value).replace(/\D/g, '');
      const rounded = Math.round(Number(digits) / 1000) * 1000;
      value = rounded.toLocaleString('en-US');
    }
    if (name === 'zipCode') value = facts.zip || value;
    const loc = page.locator(`input[name="${name}"]`).first();
    if (await loc.count()) {
      await loc.click({ timeout: 10000 });
      await loc.fill('');
      await loc.pressSequentially(String(value), { delay: 45 });
      await loc.press('Tab').catch(() => {});
      await page.waitForTimeout(700);
      peddleAgentDebug('fill', name, value);
    }
    return { finished: false };
  }

  if (act === 'click_button') {
    const text = action.textMatch || 'Make & Model';
    const btn = page.getByRole('button', { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
    if (await btn.count()) {
      await btn.first().click({ timeout: 10000 });
      await page.waitForTimeout(800);
      peddleAgentDebug('click_button', text);
    }
    return { finished: false };
  }

  if (act === 'click_radio') {
    const ok = await clickRadioByTextMatch(page, action.textMatch);
    if (!ok) peddleAgentDebug('click_radio-miss', action.textMatch);
    return { finished: false };
  }

  if (act === 'click_next') {
    await clickNext(page);
    return { finished: false };
  }

  await page.waitForTimeout(500);
  return { finished: false };
}

/**
 * @returns {Promise<{ rawAmountUsd: number, peddleUrl: string, viaAgent: true }>}
 */
async function completePeddleQuoteViaAgent(page, peddleInput) {
  const facts = buildVehicleFacts(peddleInput);
  const openai = getOpenAI();
  await gotoOfferStart(page);
  await page.getByRole('button', { name: /Make & Model/i }).click({ timeout: 15000 }).catch(() => {});

  let lastFp = '';
  let stall = 0;

  for (let step = 0; step < maxAgentSteps(); step += 1) {
    await page.waitForTimeout(500);

    if (/\/instant-offer\/[^/]+\/presentation/i.test(page.url())) {
      const offer = await extractOfferUsd(page);
      if (offer != null) {
        return { rawAmountUsd: offer, peddleUrl: page.url(), viaAgent: true };
      }
    }

    const offerEarly = await extractOfferUsd(page);
    if (offerEarly != null && /presentation|love to buy|ta da/i.test(await page.locator('body').innerText())) {
      return { rawAmountUsd: offerEarly, peddleUrl: page.url(), viaAgent: true };
    }

    const state = await observePageState(page);
    const fp = stateFingerprint(state);
    if (fp === lastFp) stall += 1;
    else {
      stall = 0;
      lastFp = fp;
    }
    if (stall >= 3) {
      const err = new Error(`Peddle agent stalled at ${fp}`);
      err.code = 'PEDDLE_AGENT_STALLED';
      err.statusCode = 502;
      throw err;
    }

    peddleAgentDebug('observe', step, { hash: state.hash, next: state.nextEnabled, headings: state.headings });

    const decision = await decideAgentAction(openai, facts, state, step);
    const result = await executeAgentAction(page, decision, facts);
    if (result.finished && result.offerUsd != null) {
      return { rawAmountUsd: result.offerUsd, peddleUrl: page.url(), viaAgent: true };
    }

    if (decision.action !== 'click_next' && state.nextEnabled && decision.action === 'click_radio') {
      await page.waitForTimeout(400);
      const after = await observePageState(page);
      if (after.nextEnabled) {
        await clickNext(page).catch(() => {});
      }
    }
  }

  const late = await extractOfferUsd(page);
  if (late != null) {
    return { rawAmountUsd: late, peddleUrl: page.url(), viaAgent: true };
  }
  const err = new Error('Peddle agent exceeded max steps without an offer.');
  err.code = 'PEDDLE_AGENT_TIMEOUT';
  err.statusCode = 502;
  throw err;
}

function peddleAgentEnabled() {
  const v = String(process.env.G2G_LAB_PEDDLE_AGENT || '').toLowerCase();
  return v === 'true' || v === '1';
}

function peddleAgentFallbackEnabled() {
  const v = String(process.env.G2G_LAB_PEDDLE_AGENT_FALLBACK || '').toLowerCase();
  return v === 'true' || v === '1';
}

module.exports = {
  completePeddleQuoteViaAgent,
  peddleAgentEnabled,
  peddleAgentFallbackEnabled,
  observePageState,
};