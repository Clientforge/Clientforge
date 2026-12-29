#!/usr/bin/env node
/**
 * Manual TCJ Playwright probe (lab / local only).
 *
 * Examples:
 *   G2G_LAB_TCJ_ENABLED=true node scripts/tcjPlaywright.probe.js --ymm --year=2008 --make=Toyota --model=Camry --zip=30228 --mileage=150000
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

process.env.G2G_LAB_TCJ_ENABLED = process.env.G2G_LAB_TCJ_ENABLED || 'true';
if (String(process.env.TCJ_HEADLESS || '').toLowerCase() !== 'true') {
  process.env.TCJ_HEADED = 'true';
}

const { fetchTcjRawQuote } = require('../src/services/tcj/tcjPlaywright.service');
const { applyTcjMargin } = require('../src/services/tcj/tcjMargin.service');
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
    zip: flags.zip || '30228',
    mileage: flags.mileage || '150000',
    titleStatus: 'clean',
    tireMode: 'good',
    preferYesCondition: true,
    peddleAnswers: defaultPeddleAnswers(),
  };
  if (flags.vin !== undefined) {
    input.entryMode = 'vin';
    input.vin = flags.vin || '4T1BE46K39U123456';
  } else {
    input.entryMode = 'ymm';
    input.year = flags.year || '2008';
    input.make = flags.make || 'Toyota';
    input.model = flags.model || 'Camry';
  }
  input.sessionId = flags.sessionId || `probe-${Date.now()}`;
  if (flags.email || flags.phone || flags.firstName) {
    input.sellerContact = {
      firstName: flags.firstName || 'Probe',
      email: flags.email,
      phone: flags.phone,
    };
  }

  const started = Date.now();
  const raw = await fetchTcjRawQuote(input);
  const estimate = applyTcjMargin(raw.rawAmountUsd);
  console.log(JSON.stringify({
    ok: true,
    durationMs: Date.now() - started,
    tcj: raw,
    customer: estimate,
  }, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, code: err.code, error: err.message, tcjBody: err.tcjBody }));
  process.exit(1);
});