#!/usr/bin/env node
/**
 * Headed walkthrough of The Clunker Junker seller UI (for learning / QA).
 *
 *   cd backend
 *   npm run probe:tcj-ui -- --year=2008 --make=Toyota --model=Camry --zip=30228 --mileage=150000
 *
 * Opens Chromium (slow-mo + pause between steps). Inspector at end unless TCJ_DEMO_NO_PAUSE=true.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const { chromium } = require('playwright');
const { mileageThousands } = require('../src/services/tcj/tcjConditionMap');

const TCJ = 'https://theclunkerjunker.com';

function parseArgs(argv) {
  const flags = {};
  for (const part of argv) {
    if (!part.startsWith('--')) continue;
    const eq = part.indexOf('=');
    if (eq === -1) flags[part.slice(2)] = true;
    else flags[part.slice(2, eq)] = part.slice(eq + 1);
  }
  return flags;
}

function pauseMs() {
  return Number(process.env.TCJ_DEMO_PAUSE_MS) || 3500;
}

async function logStep(page, label) {
  const url = page.url();
  const h1 = await page.locator('h1').first().textContent().catch(() => '');
  // eslint-disable-next-line no-console
  console.log(`\n[tcj-ui] ${label}`);
  // eslint-disable-next-line no-console
  console.log(`         ${String(h1).trim().slice(0, 80)}`);
  // eslint-disable-next-line no-console
  console.log(`         ${url}`);
  await page.waitForTimeout(pauseMs());
}

async function pickRadio(page, pattern) {
  const radio = typeof pattern === 'string'
    ? page.getByRole('radio', { name: pattern, exact: true })
    : page.getByRole('radio', { name: pattern });
  if (await radio.count()) {
    await radio.first().check({ force: true });
    return true;
  }
  const label = typeof pattern === 'string'
    ? page.locator('label').filter({ hasText: pattern }).first()
    : page.locator('label').filter({ hasText: pattern }).first();
  if (await label.count()) {
    await label.click();
    return true;
  }
  return false;
}

async function clickPrimaryButton(page) {
  const names = [/continue/i, /next/i, /^ok$/i, /see my offer/i, /get my offer/i];
  for (const re of names) {
    const btn = page.getByRole('button', { name: re });
    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      return true;
    }
  }
  return false;
}

async function answerByHeading(page, heading) {
  const h = String(heading || '').toLowerCase();

  const rules = [
    { match: /trim|model/, radios: [/not sure/i, 'LE'] },
    {
      match: /zip|postal|where.*parked/,
      action: async () => {
        const zip = process.env.TCJ_DEMO_ZIP || '30228';
        const input = page.locator('[data-sw-zip-input], input[name="zipcode"], input[inputmode="numeric"]').first();
        if (await input.count()) {
          await input.fill(zip);
          await input.blur();
          return true;
        }
        return false;
      },
    },
    { match: /title/, radios: [/clean/i, /clear title/i] },
    { match: /tire|wheel/, radios: [/mounted/i, /inflated/i, /all.*tire/i] },
    { match: /start|drive|run|move/, radios: [/drives/i, /runs and drives/i, /^yes/i] },
    { match: /key/, radios: [/^yes/i, /have.*key/i] },
    {
      match: /mileage|odometer|miles/,
      action: async () => {
        const thousands = mileageThousands(process.env.TCJ_DEMO_MILEAGE || '150000');
        const input = page.locator('input[type="number"], input[name="mileage"], input[inputmode="numeric"]').first();
        if (await input.count()) {
          await input.fill(String(thousands));
          await input.blur();
          return true;
        }
        return pickRadio(page, new RegExp(String(thousands)));
      },
    },
    { match: /damage|dent|rust|body/, radios: [/no damage/i, /none/i, /^no$/i] },
    { match: /panel/, radios: [/attached/i, /no loose/i, /^no$/i] },
    { match: /glass|window|mirror/, radios: [/intact/i, /no damage/i, /^no$/i] },
    { match: /interior/, radios: [/intact/i, /no damage/i, /^no$/i] },
    { match: /flood|fire/, radios: [/^no$/i, /no flood/i] },
    { match: /catalytic|converter/, radios: [/present/i, /still/i, /^yes$/i] },
    {
      match: /contact|email|phone|name/,
      action: async () => {
        const email = process.env.TCJ_LAB_CONTACT_EMAIL || 'g2g.lab.quote@mailinator.com';
        const phone = process.env.TCJ_LAB_CONTACT_PHONE || '4045550100';
        const first = page.locator('input[name="first_name"], input[autocomplete="given-name"]').first();
        const mail = page.locator('input[type="email"], input[name="email"]').first();
        const tel = page.locator('input[type="tel"], input[name="phone"]').first();
        if (await first.count()) await first.fill('G2G Demo');
        if (await mail.count()) await mail.fill(email);
        if (await tel.count()) await tel.fill(phone);
        return Boolean((await first.count()) || (await mail.count()));
      },
    },
    { match: /offer|worth/, action: async () => false },
  ];

  for (const rule of rules) {
    if (!rule.match.test(h)) continue;
    if (rule.radios) {
      for (const r of rule.radios) {
        if (await pickRadio(page, r)) return true;
      }
      return false;
    }
    if (rule.action) return rule.action();
  }

  // Generic happy-path fallbacks
  const fallbacks = [/^yes$/i, /no damage/i, /intact/i, /clean/i, /mounted/i, /^no$/i];
  for (const r of fallbacks) {
    if (await pickRadio(page, r)) return true;
  }
  return false;
}

async function walkConditionCards(page, maxSteps) {
  for (let i = 0; i < maxSteps; i += 1) {
    if (page.url().includes('/offer/')) break;
    const heading = await page.locator('h1').first().textContent().catch(() => '');
    if (/your offer|cash offer/i.test(heading)) break;

    await answerByHeading(page, heading);
    await logStep(page, `condition step ${i + 1}`);
    await clickPrimaryButton(page);
    await page.waitForTimeout(800);
  }
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const year = flags.year || '2008';
  const make = flags.make || 'Toyota';
  const model = flags.model || 'Camry';
  const zip = flags.zip || '30228';
  const mileage = flags.mileage || '150000';
  process.env.TCJ_DEMO_ZIP = zip;
  process.env.TCJ_DEMO_MILEAGE = mileage;

  const slowMo = Number(process.env.TCJ_SLOW_MO) || 200;
  const headless = String(process.env.TCJ_HEADLESS || '').toLowerCase() === 'true';

  const browser = await chromium.launch({
    headless,
    slowMo,
    devtools: String(process.env.TCJ_DEMO_DEVTOOLS || '').toLowerCase() === 'true',
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    userAgent:
      process.env.TCJ_USER_AGENT
      || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  const startUrl = `${TCJ}/sellers/sell/submit?y=${encodeURIComponent(year)}&mk=${encodeURIComponent(make)}&md=${encodeURIComponent(model)}`;
  // eslint-disable-next-line no-console
  console.log('[tcj-ui] Opening seller flow (watch the browser window)...');
  // eslint-disable-next-line no-console
  console.log(`[tcj-ui] Start: ${startUrl}`);

  await page.goto(startUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 60000 });
  await logStep(page, 'vehicle / trim');

  await pickRadio(page, /not sure/i);
  await pickRadio(page, 'LE');
  await page.waitForTimeout(1200);

  // Zip often follows trim on same submit route
  await answerByHeading(page, 'zip');
  await logStep(page, 'zip / location');
  await clickPrimaryButton(page);

  // May redirect to /sellers/sell/condition/:id or stay on submit
  await page.waitForTimeout(2000);
  await walkConditionCards(page, Number(process.env.TCJ_DEMO_MAX_STEPS) || 18);

  await logStep(page, 'offer (or last screen)');
  // eslint-disable-next-line no-console
  console.log('\n[tcj-ui] Done automation pass. Use the browser to click around.');
  // eslint-disable-next-line no-console
  console.log('[tcj-ui] Close the window or press Resume in Playwright Inspector to exit.');

  if (String(process.env.TCJ_DEMO_NO_PAUSE || '').toLowerCase() !== 'true') {
    await page.pause();
  } else {
    await page.waitForTimeout(120000);
  }

  await browser.close();
}

main().catch((err) => {
  console.error('[tcj-ui] failed:', err.message);
  process.exit(1);
});