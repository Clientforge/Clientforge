const { chromium } = require('playwright');
const { completePeddleQuote } = require('./peddleFlowNav');
const {
  completePeddleQuoteViaAgent,
  peddleAgentEnabled,
  peddleAgentFallbackEnabled,
} = require('./peddleAgent.service');

const DEFAULT_TIMEOUT_MS = 120000;
let activeJobs = 0;

function maxParallel() {
  const n = Number(process.env.PEDDLE_MAX_PARALLEL);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

function peddleEnabled() {
  if (String(process.env.G2G_LAB_PEDDLE_ENABLED || '').toLowerCase() === 'true') return true;
  if (String(process.env.G2G_LAB_PEDDLE_ENABLED || '') === '1') return true;
  return false;
}

function mockAmountIfConfigured() {
  const raw = process.env.G2G_PEDDLE_MOCK_AMOUNT_USD;
  if (!raw || !String(raw).trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function peddleHeaded() {
  if (String(process.env.PEDDLE_HEADLESS || '').toLowerCase() === 'true') return false;
  if (String(process.env.PEDDLE_HEADED || '').toLowerCase() === 'true') return true;
  return false;
}

async function withBrowser(run) {
  if (activeJobs >= maxParallel()) {
    const err = new Error('Peddle quote queue full — try again in a moment.');
    err.statusCode = 503;
    err.code = 'PEDDLE_BUSY';
    throw err;
  }
  activeJobs += 1;
  const timeoutMs = Number(process.env.PEDDLE_QUOTE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  let browser;
  let page;
  try {
    const headed = peddleHeaded();
    browser = await chromium.launch({
      headless: !headed,
      slowMo: headed ? Number(process.env.PEDDLE_SLOW_MO) || 120 : 0,
    });
    const context = await browser.newContext({
      userAgent: process.env.PEDDLE_USER_AGENT
        || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });
    page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    return await run(page);
  } catch (err) {
    if (peddleHeaded() && page && process.env.PEDDLE_PAUSE_ON_FAIL !== 'false') {
      // eslint-disable-next-line no-console
      console.error('[peddle] Failed:', err.message);
      // eslint-disable-next-line no-console
      console.error('[peddle] Paused — inspect the browser, then Resume in Playwright Inspector (or close).');
      await page.pause().catch(() => {});
    }
    throw err;
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

async function fetchPeddleRawQuote(peddleInput) {
  if (!peddleEnabled()) {
    const err = new Error('Peddle lab quotes are disabled. Set G2G_LAB_PEDDLE_ENABLED=true on the server.');
    err.statusCode = 503;
    err.code = 'PEDDLE_DISABLED';
    throw err;
  }

  const mock = mockAmountIfConfigured();
  if (mock != null) {
    return { rawAmountUsd: mock, peddleUrl: 'mock://peddle', mocked: true };
  }

  return withBrowser(async (page) => {
    if (peddleAgentEnabled()) {
      return completePeddleQuoteViaAgent(page, peddleInput);
    }
    if (peddleAgentFallbackEnabled()) {
      try {
        const scripted = await completePeddleQuote(page, peddleInput);
        return scripted;
      } catch (err) {
        const retryable = /PEDDLE_STALLED|PEDDLE_UNKNOWN_STEP|PEDDLE_NO_OFFER|Next button/i.test(
          String(err.message),
        );
        if (!retryable) throw err;
        // eslint-disable-next-line no-console
        console.warn('[peddle] Scripted flow failed, retrying with AI agent:', err.code || err.message);
        return completePeddleQuoteViaAgent(page, peddleInput);
      }
    }
    return completePeddleQuote(page, peddleInput);
  });
}

module.exports = {
  fetchPeddleRawQuote,
  peddleEnabled,
  maxParallel,
};