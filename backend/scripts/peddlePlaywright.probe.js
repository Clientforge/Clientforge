#!/usr/bin/env node
/**
 * Manual Peddle Playwright probe (lab / local only).
 *
 * Examples:
 *   G2G_LAB_PEDDLE_ENABLED=true node scripts/peddlePlaywright.probe.js --ymm --year=2008 --make=Toyota --model=Camry --zip=30253 --mileage=150000
 *   G2G_LAB_PEDDLE_ENABLED=true node scripts/peddlePlaywright.probe.js --vin --vin=1HGCM82633A004352 --zip=30253 --mileage=150000
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

process.env.G2G_LAB_PEDDLE_ENABLED = process.env.G2G_LAB_PEDDLE_ENABLED || 'true';
/** Probe runs are for manual debugging — show Chromium unless explicitly headless. */
if (String(process.env.PEDDLE_HEADLESS || '').toLowerCase() !== 'true') {
  process.env.PEDDLE_HEADED = 'true';
}

const { fetchPeddleRawQuote } = require('../src/services/peddle/peddlePlaywright.service');
const { applyPeddleMargin } = require('../src/services/peddle/peddleMargin.service');
const { defaultPeddleAnswers } = require('../src/services/peddle/peddleAnswerCatalog');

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

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const input = {
    zip: flags.zip || '30253',
    mileage: flags.mileage || '150000',
    titleStatus: 'clean',
    tireMode: 'good',
    preferYesCondition: true,
    peddleAnswers: defaultPeddleAnswers(),
  };
  if (flags.vin !== undefined || flags['entry=vinn']) {
    input.entryMode = 'vin';
    input.vin = flags.vin || '1HGCM82633A004352';
  } else {
    input.entryMode = 'ymm';
    input.year = flags.year || '2008';
    input.make = flags.make || 'Toyota';
    input.model = flags.model || 'Camry';
  }

  const started = Date.now();
  const raw = await fetchPeddleRawQuote(input);
  const estimate = applyPeddleMargin(raw.rawAmountUsd);
  console.log(JSON.stringify({
    ok: true,
    durationMs: Date.now() - started,
    peddle: raw,
    customer: estimate,
    viaAgent: Boolean(raw.viaAgent),
  }, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, code: err.code, error: err.message }));
  process.exit(1);
});