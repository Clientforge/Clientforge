# G2G staging lab (`/g2g-lab/`)

Duplicate of the Cash4JunkCar public funnel for experiments (e.g. Playwright / Peddle pricing) **without** touching **www.cash4junkcar.net**.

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

## Playwright / Peddle quotes (lab only)

The lab build sets `VITE_G2G_USE_PEDDLE=true`, so **See what your car is worth** calls:

`POST /api/v1/public/g2g-lab/external-quote` (requires `X-G2G-Staging: 1`)

Production **cash4junkcar.net** still uses valuation bands via `/public/grace-estimate`.

### Render env

```bash
G2G_LAB_PEDDLE_ENABLED=true
G2G_PEDDLE_MARGIN_PCT=0.08
# Optional until flow is stable:
G2G_PEDDLE_MOCK_AMOUNT_USD=425
G2G_LAB_PEDDLE_FALLBACK_BANDS=true
```

Docker production image uses the **Playwright** base image so Chromium is available.

### Local probe

```bash
cd backend
G2G_LAB_PEDDLE_ENABLED=true npm run probe:peddle -- --ymm --year=2008 --make=Toyota --model=Camry --zip=30253 --mileage=150000
# If YMM Next stays disabled (headless autocomplete), run headed:
G2G_LAB_PEDDLE_ENABLED=true PEDDLE_HEADED=true PEDDLE_DEBUG=true npm run probe:peddle -- ...
```

Lab quote UI uses a **short Peddle-aligned wizard** (ownership, wheels, condition) and sends `peddleAnswers` on `external-quote` for 1:1 Playwright radio selection (`HAS_WORKING_BATTERY_CONDITION_TYPE`, etc.).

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