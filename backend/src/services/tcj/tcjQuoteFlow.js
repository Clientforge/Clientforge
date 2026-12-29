const crypto = require('crypto');
const { mapPeddleInputToTcjCondition } = require('./tcjConditionMap');
const { resolveTcjContact } = require('./tcjContact');
const { resolveTcjModelName } = require('./tcjModelResolve');

const TCJ_ORIGIN = 'https://theclunkerjunker.com';
const TCJ_API_BASE = `${TCJ_ORIGIN}/api/sell/v1`;
const OFFER_STAGES_READY = new Set(['offer_ready', 'offer_pending_review']);

function buildCreateClaimBody(input, contact) {
  const year = Number(input.year);
  const vehicle = {
    year,
    make: String(input.make || '').trim(),
    model: String(input.tcjModel || input.model || '').trim(),
  };
  if (input.entryMode === 'vin' && input.vin) {
    vehicle.vin = String(input.vin).trim().toUpperCase();
  }

  const body = {
    client_token: crypto.randomUUID(),
    vehicle,
    zipcode: String(input.zip || '').replace(/\D/g, '').slice(0, 5),
    tos: true,
  };

  if (String(process.env.TCJ_OMIT_CONTACT_ON_CREATE || '').toLowerCase() !== 'true') {
    body.contact = {
      first_name: contact.first_name,
      email: contact.email,
      phone: contact.phone,
      preferences: contact.preferences,
    };
  }

  return body;
}

function tcjErrorFromJson(json, fallbackMessage) {
  const nested = json?.error;
  if (nested && typeof nested === 'object') {
    return {
      code: nested.code || 'TCJ_API_ERROR',
      message: nested.message || fallbackMessage,
    };
  }
  if (typeof nested === 'string') {
    return { code: nested, message: json?.message || fallbackMessage };
  }
  return {
    code: json?.code || 'TCJ_API_ERROR',
    message: json?.message || fallbackMessage,
  };
}

function friendlyTcjMessage(code, message) {
  const c = String(code || '').toLowerCase();
  if (c === 'login_required' || c === 'email_required' || /login code/i.test(message)) {
    return 'External quote is temporarily unavailable for this session. Try again in a few minutes, or use a fresh browser session.';
  }
  return message;
}

async function tcjApi(page, method, path, body) {
  const result = await page.evaluate(
    async ({ base, method, path, body }) => {
      const headers = { accept: 'application/json' };
      if (method !== 'GET') {
        headers['content-type'] = 'application/json';
        headers['x-tcj-sell'] = '1';
      }
      const res = await fetch(`${base}${path}`, {
        method,
        credentials: 'same-origin',
        headers,
        body: body != null ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json;
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }
      return { ok: res.ok, status: res.status, json };
    },
    { base: TCJ_API_BASE, method, path, body },
  );

  if (!result.ok) {
    const parsed = tcjErrorFromJson(result.json, `TCJ API ${method} ${path} failed (${result.status})`);
    const err = new Error(friendlyTcjMessage(parsed.code, parsed.message));
    err.statusCode = result.status === 403 ? 502 : result.status >= 400 && result.status < 500 ? 400 : 502;
    const codeSlug = String(parsed.code || 'api_error').replace(/[^a-z0-9_]+/gi, '_');
    err.code = codeSlug.startsWith('TCJ_') ? codeSlug : `TCJ_${codeSlug.toUpperCase()}`;
    err.tcjBody = result.json;
    throw err;
  }
  return result.json;
}

function claimIdFrom(claimPayload) {
  const id = claimPayload?.claim?.claimid ?? claimPayload?.claimid;
  return id != null ? String(id) : null;
}

function extractOfferUsd(claim) {
  const amount = claim?.offer?.amount;
  if (amount != null && Number.isFinite(Number(amount)) && Number(amount) > 0) {
    return Math.round(Number(amount));
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function ensureContactIfNeeded(page, claim, claimid, contact) {
  const stage = claim?.stage;
  if (stage !== 'contact_required' && stage !== 'email_required') return claim;

  const updated = await tcjApi(page, 'PUT', `/claims/${claimid}/details`, {
    first_name: contact.first_name,
    email: contact.email,
    phone: contact.phone,
    preferences: contact.preferences,
    tos: true,
  });
  return updated.claim || claim;
}

async function pollPricing(page, claimid, deadlineMs, contact) {
  const pollMs = Number(process.env.TCJ_PRICING_POLL_MS) || 2500;
  let lastClaim = null;

  for (;;) {
    if (Date.now() > deadlineMs) {
      const err = new Error('TCJ pricing timed out before offer was ready.');
      err.statusCode = 504;
      err.code = 'TCJ_PRICING_TIMEOUT';
      throw err;
    }

    const pricingRes = await tcjApi(page, 'POST', `/claims/${claimid}/pricing`, {});
    lastClaim = pricingRes.claim || lastClaim;

    if (pricingRes.pricing === 'failed') {
      const err = new Error('TCJ pricing failed for this vehicle.');
      err.statusCode = 502;
      err.code = 'TCJ_PRICING_FAILED';
      err.tcjStage = lastClaim?.stage;
      throw err;
    }

    const claim = pricingRes.claim || lastClaim;
    if (claim) {
      if (OFFER_STAGES_READY.has(claim.stage)) {
        const usd = extractOfferUsd(claim);
        if (usd != null) return { claim, rawAmountUsd: usd };
      }
      if (['no_offer_no_title', 'liens', 'declined', 'canceled'].includes(claim.stage)) {
        const err = new Error(`TCJ returned stage ${claim.stage} (no offer).`);
        err.statusCode = 502;
        err.code = 'TCJ_NO_OFFER';
        err.tcjStage = claim.stage;
        throw err;
      }
      if (pricingRes.pricing === 'done') {
        const usd = extractOfferUsd(claim);
        if (usd != null) return { claim, rawAmountUsd: usd };
      }
    }

    if (pricingRes.pricing === 'done' && claim && !extractOfferUsd(claim)) {
      const refreshed = await tcjApi(page, 'GET', `/claims/${claimid}`);
      lastClaim = refreshed;
      const usd = extractOfferUsd(refreshed);
      if (usd != null) return { claim: refreshed, rawAmountUsd: usd };
      if (OFFER_STAGES_READY.has(refreshed.stage) || refreshed.stage === 'contact_required') {
        const afterContact = await ensureContactIfNeeded(page, refreshed, claimid, contact);
        if (extractOfferUsd(afterContact)) {
          return { claim: afterContact, rawAmountUsd: extractOfferUsd(afterContact) };
        }
      }
    }

    await sleep(pollMs);
  }
}

/**
 * Run TCJ sell API inside a real browser session (Origin / cookies required).
 * @param {import('playwright').Page} page
 */
async function completeTcjQuote(page, input) {
  const timeoutMs = Number(process.env.TCJ_QUOTE_TIMEOUT_MS) || 120000;
  const deadlineMs = Date.now() + timeoutMs;
  const contact = resolveTcjContact(input);

  const sellUrl = new URL(`${TCJ_ORIGIN}/sellers/sell/submit`);
  if (input.year) sellUrl.searchParams.set('y', String(input.year));
  if (input.make) sellUrl.searchParams.set('mk', String(input.make));
  if (input.model) sellUrl.searchParams.set('md', String(input.model));

  await page.goto(sellUrl.toString(), { waitUntil: 'domcontentloaded' });

  const tcjModel = await resolveTcjModelName(
    (method, path, body) => tcjApi(page, method, path, body),
    input.year,
    input.make,
    input.model,
  );
  const flowInput = { ...input, tcjModel };

  const created = await tcjApi(page, 'POST', '/claims', buildCreateClaimBody(flowInput, contact));
  let claim = created.claim;
  let claimid = claimIdFrom(created);
  if (!claimid) {
    const err = new Error('TCJ did not return a claim id.');
    err.statusCode = 502;
    err.code = 'TCJ_NO_CLAIM';
    throw err;
  }

  const condition = mapPeddleInputToTcjCondition(flowInput);
  const conditionRes = await tcjApi(page, 'PUT', `/claims/${claimid}/condition`, condition);
  claim = conditionRes.claim || claim;

  claim = await ensureContactIfNeeded(page, claim, claimid, contact);

  const { claim: finalClaim, rawAmountUsd } = await pollPricing(page, claimid, deadlineMs, contact);

  return {
    rawAmountUsd,
    tcjUrl: `${TCJ_ORIGIN}/sellers/sell/offer/${claimid}`,
    claimid,
    tcjStage: finalClaim?.stage,
    tcjContactSource: contact.source,
    tcjModel,
  };
}

module.exports = {
  completeTcjQuote,
  TCJ_ORIGIN,
  TCJ_API_BASE,
  resolveTcjContact,
};