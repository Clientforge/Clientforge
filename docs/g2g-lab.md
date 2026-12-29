# G2G staging lab (`/g2g-lab/`)

Duplicate of the Cash4JunkCar public funnel for experiments (e.g. Playwright / [The Clunker Junker](https://theclunkerjunker.com/) or Peddle pricing) **without** touching **www.cash4junkcar.net**.

## URLs (ClientForge host)

| Use | URL |
|-----|-----|
| Home | `https://app.clientforge-ai.com/g2g-lab/` |
| Quote funnel | `https://app.clientforge-ai.com/g2g-lab/offer` |

Production junk domain and `frontend/dist-g2g-public` are unchanged.

## Build

From repo root:

```bash
cd frontend && npm run build:g2g-lab
```

Production deploy (`backend npm run build` / Docker) includes `dist-g2g-lab` alongside `dist-g2g-public`.

## Staging behavior

- Orange **staging banner** in the UI; `noindex` in HTML.
- API calls send `X-G2G-Staging: 1`:
  - No estimate / photo **team SMS or email**
  - Estimate notify returns success without requiring notify env vars
  - Leads tagged `g2gLab: true` in metadata; snapshot source suffix `_lab` where applicable

Leads and snapshots still write to the same database (filter by metadata / source in reports).

## Playwright external quotes (lab only)

The lab build sets `VITE_G2G_USE_PEDDLE=true`, so **See what your car is worth** calls:

`POST /api/v1/public/g2g-lab/external-quote` (requires `X-G2G-Staging: 1`)

Production **cash4junkcar.net** still uses valuation bands via `/public/grace-estimate`.

**Provider:** enable `G2G_LAB_TCJ_ENABLED=true` (recommended) and/or `G2G_LAB_PEDDLE_ENABLED=true`. If both are on, **TCJ wins** unless `G2G_LAB_EXTERNAL_QUOTE_PROVIDER=peddle`.

TCJ uses in-browser `fetch` to `https://theclunkerjunker.com/api/sell/v1` (create claim → condition → pricing poll). Contact is **per session** (`sessionId` → plus-address on `TCJ_LAB_CONTACT_EMAIL`) or the seller’s lead email/phone when provided. Models are normalized via TCJ `/lookups/models`. Peddle drives `sell.peddle.com` (scripted and/or AI agent).

### Render env

```bash
G2G_LAB_TCJ_ENABLED=true
G2G_TCJ_MARGIN_PCT=0.08
# Optional until flow is stable:
G2G_TCJ_MOCK_AMOUNT_USD=425
G2G_LAB_EXTERNAL_FALLBACK_BANDS=true

# Legacy Peddle path (optional):
# G2G_LAB_PEDDLE_ENABLED=true
# G2G_PEDDLE_MARGIN_PCT=0.08
```

Docker production image uses the **Playwright** base image so Chromium is available.

### Local probe

```bash
cd backend
# TCJ API quote (headed Chromium):
npm run probe:tcj -- --year=2008 --make=Toyota --model=Camry --zip=30228 --mileage=150000
# TCJ **seller UI** walkthrough (slow, pauses between steps + Inspector at end):
npm run probe:tcj-ui -- --year=2008 --make=Toyota --model=Camry --zip=30228 --mileage=150000
# CI: TCJ_HEADLESS=true npm run probe:tcj -- ...

# Peddle:
npm run probe:peddle -- --ymm --year=2008 --make=Toyota --model=Camry --zip=30253 --mileage=150000
# AI browser agent (requires OPENAI_API_KEY):
G2G_LAB_PEDDLE_AGENT=true npm run probe:peddle -- --ymm ...
```

Lab quote UI uses a **TCJ-aligned condition wizard** (title, wheels + corners, mechanical + keys/parts, body/panels/glass + corners, final details) and sends `tcjAnswers` on `external-quote` → `PUT /claims/:id/condition`. Legacy `peddleAnswers` remain for older builds.

The **lab build** shows the returned **estimated dollar range** on the result step (`G2G_SHOW_LAB_OFFER_PRICE`). Production `dist-g2g-public` still uses the manual-review copy with no public price.

## Local dev

```bash
# terminal 1
cd backend && npm run dev

# terminal 2
cd frontend
VITE_G2G_BASE=/g2g-lab VITE_G2G_ROUTER_BASENAME=/g2g-lab VITE_G2G_STAGING=true \
  vite build --config vite.g2g-lab.config.js --watch
# or preview built lab:
npm run build:g2g-lab && vite preview --config vite.g2g-lab.config.js --port 4174
```

For hot reload during UI work, use `vite --config vite.g2g-lab.config.js` with the env vars above (proxy hits `:3000`).