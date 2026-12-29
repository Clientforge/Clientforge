const { chromium } = require('playwright');
const { completeTcjQuote } = require('./tcjQuoteFlow');

const DEFAULT_TIMEOUT_MS = 120000;
let activeJobs = 0;

function maxParallel() {
  const n = Number(process.env.TCJ_MAX_PARALLEL);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

function tcjEnabled() {
  const v = String(process.env.G2G_LAB_TCJ_ENABLED || '').toLowerCase();
  return v === 'true' || v === '1';
}

function mockAmountIfConfigured() {
  const raw = process.env.G2G_TCJ_MOCK_AMOUNT_USD;
  if (!raw || !String(raw).trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function tcjHeaded() {
  if (String(process.env.TCJ_HEADLESS || '').toLowerCase() === 'true') return false;
  if (String(process.env.TCJ_HEADED || '').toLowerCase() === 'true') return true;
  return false;
}

async function withBrowser(run) {
  if (activeJobs >= maxParallel()) {
    const err = new Error('TCJ quote queue full — try again in a moment.');
    err.statusCode = 503;
    err.code = 'TCJ_BUSY';
    throw err;
  }
  activeJobs += 1;
  const timeoutMs = Number(process.env.TCJ_QUOTE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  let browser;
  let page;
  try {
    const headed = tcjHeaded();
    browser = await chromium.launch({
      headless: !headed,
      slowMo: headed ? Number(process.env.TCJ_SLOW_MO) || 80 : 0,
    });
    const context = await browser.newContext({
      userAgent:
        process.env.TCJ_USER_AGENT
        || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });
    page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    return await run(page);
  } catch (err) {
    if (tcjHeaded() && page && process.env.TCJ_PAUSE_ON_FAIL !== 'false') {
      // eslint-disable-next-line no-console
      console.error('[tcj] Failed:', err.message);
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

async function fetchTcjRawQuote(tcjInput) {
  if (!tcjEnabled()) {
    const err = new Error('TCJ lab quotes are disabled. Set G2G_LAB_TCJ_ENABLED=true on the server.');
    err.statusCode = 503;
    err.code = 'TCJ_DISABLED';
    throw err;
  }

  const mock = mockAmountIfConfigured();
  if (mock != null) {
    return { rawAmountUsd: mock, tcjUrl: 'mock://tcj', mocked: true };
  }

  return withBrowser((page) => completeTcjQuote(page, tcjInput));
}

module.exports = {
  fetchTcjRawQuote,
  tcjEnabled,
  maxParallel,
};