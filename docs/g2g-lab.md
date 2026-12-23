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