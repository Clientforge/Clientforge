const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const errorHandler = require('./middleware/errorHandler');
const authenticate = require('./middleware/auth');
const tenantScope = require('./middleware/tenantScope');
const requireSuperAdmin = require('./middleware/superadmin');
const config = require('./config');
const { isG2gPublicHost, g2gCanonicalOrigin } = require('./config/g2gPublicHost');
const { g2gFrameAncestorsDirective } = require('./config/g2gFrameAncestors');
const { buildSitemapXml } = require('./services/g2gSeoLocations.service');
const { buildG2gSpaIndexForPath } = require('./services/g2gSeoHtml.service');
const trackedLinkService = require('./services/trackedLink.service');

const app = express();

// Render / reverse proxy — needed for accurate req.ip and rate limits
app.set('trust proxy', 1);

/** Prevent stale SPA shells after frontend deploys (hashed assets still cache long-term). */
function staticWithFreshIndex(rootDir) {
  return express.static(rootDir, {
    setHeaders(res, filePath) {
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  });
}

/** Email clients (Outlook, Gmail) load images cross-origin — CORP must not be same-origin. */
function staticNewsletterAssets(rootDir) {
  return express.static(rootDir, {
    setHeaders(res, filePath) {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  });
}

// --------------- GLOBAL MIDDLEWARE ---------------

app.use((req, res, next) => {
  const g2gHost = isG2gPublicHost(req.hostname);
  const helmetMw = helmet({
    contentSecurityPolicy: false,
    frameguard: g2gHost ? false : undefined,
  });
  return helmetMw(req, res, next);
});

/** Cash4JunkCar on G2G hosts: CSP frame-ancestors for parent embed sites. */
app.use((req, res, next) => {
  if (!isG2gPublicHost(req.hostname)) return next();
  const ancestors = g2gFrameAncestorsDirective();
  const csp = `frame-ancestors ${ancestors}`;
  const originalEnd = res.end;
  res.end = function g2gEmbedEnd(...args) {
    try {
      res.removeHeader('X-Frame-Options');
      res.setHeader('Content-Security-Policy', csp);
    } catch {
      // response may already be committed
    }
    return originalEnd.apply(this, args);
  };
  next();
});

app.use(cors({
  origin: config.corsOrigin,
  credentials: true,
}));

app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf) => {
    if (
      req.originalUrl?.startsWith('/api/v1/webhook/calendly')
      || req.originalUrl?.startsWith('/api/v1/webhook/meta')
      || req.originalUrl?.startsWith('/api/v1/webhook/square')
      || req.originalUrl?.startsWith('/api/v1/webhook/shopmonkey')
    ) {
      req.rawBody = buf.toString('utf8');
    }
  },
}));
app.use(express.urlencoded({ extended: true }));

if (config.env !== 'test') {
  app.use(morgan('short'));
}

// --------------- HEALTH CHECK ---------------

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'clientforge-ai',
    version: '0.1.0',
    timestamp: new Date().toISOString(),
  });
});

// eClinicalWorks Backend Services — public JWKS (register URL in eCW dev portal)
app.get('/.well-known/ecw-jwks.json', (req, res) => {
  require('./utils/ecwJwks').sendJwksHttpResponse(res);
});

// Public, unauthenticated helpers (CORS-friendly for static demo sites)
app.use('/api/v1/public', require('./routes/public.routes'));

// Grace to Grace owner portal (JWT distinct from tenant dashboard — see middleware/g2gOwnerAuth.js)
app.use('/api/v1/g2g-owner', require('./routes/g2gOwner.routes'));
app.use('/api/v1/amy', require('./routes/amy.routes'));

// --------------- PUBLIC ROUTES ---------------

app.use('/api/v1/auth',    require('./routes/auth.routes'));
app.use('/api/v1/webhook', require('./routes/webhook.routes'));
app.use('/api/v1/webhook/calendly', require('./routes/calendly.webhook'));
app.use('/api/v1/webhook/optimantra', require('./routes/optimantra.webhook'));
app.use('/api/v1/webhook/square', require('./routes/square.webhook'));
app.use('/api/v1/webhook/shopmonkey', require('./routes/shopmonkey.webhook'));
app.use('/api/v1/webhook/google-calendar', require('./routes/googleCalendar.webhook'));
app.use('/api/v1/webhook/meta', require('./routes/meta.webhook'));
app.use('/api/v1/voice',   require('./routes/voice.routes'));

const googleCalendarService = require('./services/googleCalendar.service');
const squareService = require('./services/square.service');
const ecwService = require('./services/ecw.service');
const instagramService = require('./services/instagram.service');
app.get('/api/v1/integrations/google-calendar/callback', async (req, res) => {
  const { code, state, error } = req.query;
  if (error) {
    return res.redirect(googleCalendarService.appSettingsUrl(`tab=integration&gcal=error&reason=${encodeURIComponent(error)}`));
  }
  try {
    if (!code || !state) throw new Error('Missing OAuth code or state');
    await googleCalendarService.handleOAuthCallback(code, state);
    return res.redirect(googleCalendarService.appSettingsUrl('tab=integration&gcal=connected'));
  } catch (err) {
    console.error('[GCAL] OAuth callback failed:', err.message);
    return res.redirect(
      googleCalendarService.appSettingsUrl(`tab=integration&gcal=error&reason=${encodeURIComponent(err.message)}`),
    );
  }
});

app.get('/api/v1/integrations/square/callback', async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  if (error) {
    return res.redirect(squareService.appSettingsUrl(
      `tab=integration&square=error&reason=${encodeURIComponent(errorDescription || error)}`,
    ));
  }
  try {
    if (!code || !state) throw new Error('Missing OAuth code or state');
    await squareService.handleOAuthCallback(code, state);
    return res.redirect(squareService.appSettingsUrl('tab=integration&square=connected'));
  } catch (err) {
    console.error('[SQUARE] OAuth callback failed:', err.message);
    return res.redirect(
      squareService.appSettingsUrl(`tab=integration&square=error&reason=${encodeURIComponent(err.message)}`),
    );
  }
});

app.get('/api/v1/integrations/ecw/oauth/callback', async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  if (error) {
    return res.redirect(ecwService.appSettingsUrl(
      `tab=integration&ecw=error&reason=${encodeURIComponent(errorDescription || error)}`,
    ));
  }
  try {
    if (!code || !state) throw new Error('Missing OAuth code or state');
    await ecwService.handleOAuthCallback(code, state);
    return res.redirect(ecwService.appSettingsUrl('tab=integration&ecw=connected'));
  } catch (err) {
    console.error('[ECW] OAuth callback failed:', err.message);
    return res.redirect(
      ecwService.appSettingsUrl(`tab=integration&ecw=error&reason=${encodeURIComponent(err.message)}`),
    );
  }
});

app.get('/api/v1/integrations/instagram/callback', async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  if (error) {
    return res.redirect(instagramService.appSettingsUrl(
      `tab=integration&instagram=error&reason=${encodeURIComponent(errorDescription || error)}`,
    ));
  }
  try {
    if (!code || !state) throw new Error('Missing OAuth code or state');
    await instagramService.handleOAuthCallback(code, state);
    return res.redirect(instagramService.appSettingsUrl('tab=integration&instagram=connected'));
  } catch (err) {
    console.error('[IG] OAuth callback failed:', err.message);
    return res.redirect(
      instagramService.appSettingsUrl(`tab=integration&instagram=error&reason=${encodeURIComponent(err.message)}`),
    );
  }
});

// --------------- PROTECTED ROUTES ---------------

app.use('/api/v1/leads',     authenticate, tenantScope, require('./routes/leads.routes'));
app.use('/api/v1/sms',       require('./routes/sms.routes'));
app.use('/api/v1/dashboard', authenticate, tenantScope, require('./routes/dashboard.routes'));
app.use('/api/v1/settings',  authenticate, tenantScope, require('./routes/settings.routes'));
app.use('/api/v1/integrations/google-calendar', authenticate, tenantScope, require('./routes/googleCalendar.routes'));
app.use('/api/v1/integrations/square', authenticate, tenantScope, require('./routes/square.routes'));
app.use('/api/v1/integrations/shopmonkey', authenticate, tenantScope, require('./routes/shopmonkey.routes'));
app.use('/api/v1/integrations/alldata', authenticate, tenantScope, require('./routes/alldata.routes'));
app.use('/api/v1/integrations/ecw', authenticate, tenantScope, require('./routes/ecw.routes'));
app.use('/api/v1/integrations/instagram', authenticate, tenantScope, require('./routes/instagram.routes'));
app.use('/api/v1/contacts',      authenticate, tenantScope, require('./routes/contacts.routes'));
app.use('/api/v1/conversations', authenticate, tenantScope, require('./routes/conversations.routes'));
app.use('/api/v1/campaigns', authenticate, tenantScope, require('./routes/campaigns.routes'));
app.use('/api/v1/patient-feedback', authenticate, tenantScope, require('./routes/patientFeedback.routes'));
app.use('/api/v1/automations', authenticate, tenantScope, require('./routes/automations.routes'));
app.use('/api/v1/retention', authenticate, tenantScope, require('./routes/retention.routes'));
app.use('/api/v1/admin',     authenticate, requireSuperAdmin, require('./routes/admin.routes'));

// --------------- STATIC FILES (production) ---------------

// Landing page (marketing site) at /
const LANDING_DIR = path.join(__dirname, '../../landing');
const G2G_DIR = path.join(__dirname, '../../grace-to-grace-web/dist');
const G2G_ROOT_DIR = path.join(__dirname, '../../frontend/dist-g2g-public');
const G2G_LAB_DIR = path.join(__dirname, '../../frontend/dist-g2g-lab');

function sendG2gRootSpaIndex(res) {
  const g2gIndex = path.join(G2G_ROOT_DIR, 'index.html');
  if (!fs.existsSync(g2gIndex)) {
    return res.status(503).json({
      error: 'Cash4JunkCar public site not built',
      message:
        'frontend/dist-g2g-public is missing. Run: cd backend && npm run build (includes build:g2g-public-root).',
    });
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  return res.sendFile(g2gIndex);
}

/** Grace to Grace at / on G2G_PUBLIC_HOSTS — must run before landing static (landing/index.html). */
app.use((req, res, next) => {
  if (!isG2gPublicHost(req.hostname)) return next();
  if (req.path.startsWith('/api')) return next();
  if (req.path.startsWith('/g2g-review/')) return next();
  if (req.path.startsWith('/r/')) return next();
  if (req.path === '/grace-to-grace' || req.path.startsWith('/grace-to-grace/')) {
    const rest = req.path.replace(/^\/grace-to-grace\/?/, '');
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const suffix = rest ? `/${rest.replace(/^\/+/, '')}` : '';
    return res.redirect(301, `${suffix || '/'}${query}`);
  }
  if (!fs.existsSync(G2G_ROOT_DIR)) {
    return sendG2gRootSpaIndex(res);
  }
  return staticWithFreshIndex(G2G_ROOT_DIR)(req, res, next);
});

app.get('/privacy', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'privacy.html'));
});
app.get('/terms', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'terms.html'));
});
app.get('/sms-consent', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'sms-consent.html'));
});
app.get('/contact-opt-in', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'contact-opt-in.html'));
});
app.get('/review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'restaurant-review.html'));
});
app.get('/review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'restaurant-review-feedback.html'));
});
app.get('/review/google', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'restaurant-review-google.html'));
});
app.get('/penthos-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'penthos-kitchen-review.html'));
});
app.get('/penthos-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'penthos-kitchen-review-feedback.html'));
});
app.get('/penthos-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'penthos-kitchen-review-thanks.html'));
});
app.get('/boniks-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'boniks-cuisine-review.html'));
});
app.get('/boniks-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'boniks-cuisine-review-feedback.html'));
});
app.get('/boniks-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'boniks-cuisine-review-thanks.html'));
});
app.get('/cherished-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'cherished-aesthetics-review.html'));
});
app.get('/cherished-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'cherished-aesthetics-review-feedback.html'));
});
app.get('/cherished-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'cherished-aesthetics-review-thanks.html'));
});
app.get('/sluice-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'sluice-drip-spa-review.html'));
});
app.get('/sluice-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'sluice-drip-spa-review-feedback.html'));
});
app.get('/sluice-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'sluice-drip-spa-review-thanks.html'));
});
app.get('/soothing-intention-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'soothing-intention-review.html'));
});
app.get('/soothing-intention-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'soothing-intention-review-feedback.html'));
});
app.get('/soothing-intention-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'soothing-intention-review-thanks.html'));
});
app.get('/bay-area-heart-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'bay-area-heart-review.html'));
});
app.get('/bay-area-heart-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'bay-area-heart-review-feedback.html'));
});
app.get('/bay-area-heart-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'bay-area-heart-review-thanks.html'));
});
app.get('/spatium-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-review.html'));
});
app.get('/spatium-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-review-feedback.html'));
});
app.get('/spatium-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-review-thanks.html'));
});
app.get('/spatium-checkin', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-checkin.html'));
});
app.get('/spatium-checkin/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-checkin-thanks.html'));
});
app.get('/spatium-book', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'spatium-urgent-care-book.html'));
});
app.get('/atlas-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'atlas-financial-review.html'));
});
app.get('/atlas-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'atlas-financial-review-feedback.html'));
});
app.get('/atlas-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'atlas-financial-review-thanks.html'));
});
app.get('/metro-review', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'metro-automotive-review.html'));
});
app.get('/metro-review/feedback', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'metro-automotive-review-feedback.html'));
});
app.get('/metro-review/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'metro-automotive-review-thanks.html'));
});
app.get('/oreal-medspa-lsa', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'oreal-medspa-lsa-simulator.html'));
});
app.get('/cherished-onboarding', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'cherished-aesthetics-onboarding.html'));
});
app.get('/cherished-onboarding/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'cherished-aesthetics-onboarding-thanks.html'));
});
app.get('/assessment', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'assessment.html'));
});
app.get('/assessment/book', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'assessment-book.html'));
});
app.get('/assessment/confirmed', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'assessment-confirmed.html'));
});
app.get('/assessment/thanks', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'assessment-thanks.html'));
});

/** Google Ads landing pages */
app.get('/auto-repair-revenue-recovery', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'ads/auto-repair-revenue-recovery.html'));
});
app.get('/medspa-client-reactivation', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'ads/medspa-client-reactivation.html'));
});
app.get('/medspa-lead-conversion', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'ads/medspa-lead-conversion.html'));
});

/** Grace to Grace — internal team vehicle photo review (secret link per submission). */
app.get('/g2g-review/:token', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'g2g-vehicle-review.html'));
});

/** SMS-friendly tracked redirects — before SPA fallback */
app.get('/r/:token', trackedLinkService.handleRedirect);

app.get('/services/website-creation', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'services/website-creation.html'));
});
app.get('/services/advertising-management', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'services/advertising-management.html'));
});
app.get('/services/marketing-automation', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'services/marketing-automation.html'));
});
app.get('/services/performance-tracking', (req, res) => {
  res.sendFile(path.join(LANDING_DIR, 'services/performance-tracking.html'));
});
app.use('/newsletters', staticNewsletterAssets(path.join(LANDING_DIR, 'newsletters')));
app.use(express.static(LANDING_DIR));

/** Redirect legacy /grace-to-grace on ClientForge host to G2G_CANONICAL_ORIGIN. */
app.use((req, res, next) => {
  const canonical = g2gCanonicalOrigin();
  if (!canonical) return next();
  if (isG2gPublicHost(req.hostname)) return next();
  const legacyG2g =
    req.path === '/grace-to-grace' ||
    req.path.startsWith('/grace-to-grace/') ||
    req.path === '/demo/grace-to-grace' ||
    req.path.startsWith('/demo/grace-to-grace/');
  if (!legacyG2g) return next();
  const rest = req.path.replace(/^\/(?:grace-to-grace|demo\/grace-to-grace)\/?/, '');
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  const suffix = rest ? `/${rest.replace(/^\/+/, '')}` : '';
  return res.redirect(301, `${canonical}${suffix}${query}`);
});

// AMY client management SPA — https://<host>/amy-app/
const AMY_DIR = path.join(__dirname, '../../amy-app/dist');
app.use('/grace-to-grace', staticWithFreshIndex(G2G_DIR));
app.use('/amy-app', staticWithFreshIndex(AMY_DIR));
app.get(/^\/grace-to-grace\/?.*$/, (req, res, next) => {
  const rel = req.path.replace(/^\/grace-to-grace\/?/, '');
  const lastSeg = rel.split('/').filter(Boolean).pop() || '';
  if (lastSeg.includes('.')) {
    return res.status(404).type('text').send('Not found');
  }
  const g2gIndex = path.join(G2G_DIR, 'index.html');
  if (!fs.existsSync(g2gIndex)) {
    return res.status(503).json({
      error: 'Cash4JunkCar legacy app not built',
      message:
        'grace-to-grace-web/dist is missing. On the server run: cd backend && npm run build (or npm run build:grace-to-grace). Ensure Render/rootDir is backend and the repo includes grace-to-grace-web.',
    });
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  return res.sendFile(g2gIndex);
});

/** Staging duplicate of Cash4JunkCar — /g2g-lab/ on ClientForge host (see docs/g2g-lab.md). */
app.use('/g2g-lab', staticWithFreshIndex(G2G_LAB_DIR));
app.get(/^\/g2g-lab\/?.*$/, (req, res, next) => {
  const rel = req.path.replace(/^\/g2g-lab\/?/, '');
  const lastSeg = rel.split('/').filter(Boolean).pop() || '';
  if (lastSeg.includes('.')) {
    return res.status(404).type('text').send('Not found');
  }
  const labIndex = path.join(G2G_LAB_DIR, 'index.html');
  if (!fs.existsSync(labIndex)) {
    return res.status(503).json({
      error: 'G2G lab not built',
      message:
        'frontend/dist-g2g-lab is missing. Run: cd backend && npm run build (includes build:g2g-lab-root).',
    });
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.sendFile(labIndex);
});

app.get(/^\/amy-app\/?.*$/, (req, res, next) => {
  const rel = req.path.replace(/^\/amy-app\/?/, '');
  const lastSeg = rel.split('/').filter(Boolean).pop() || '';
  if (lastSeg.includes('.')) {
    return res.status(404).type('text').send('Not found');
  }
  const amyIndex = path.join(AMY_DIR, 'index.html');
  if (!fs.existsSync(amyIndex)) {
    return res.status(503).json({
      error: 'AMY app not built',
      message:
        'amy-app/dist is missing. On the server run: cd backend && npm run build (or npm run build:amy-app).',
    });
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  return res.sendFile(amyIndex);
});

// React app assets (main ClientForge dashboard SPA)
const FRONTEND_DIR = path.join(__dirname, '../../frontend/dist');
app.use(staticWithFreshIndex(FRONTEND_DIR));

app.get('/sitemap.xml', async (req, res, next) => {
  if (!isG2gPublicHost(req.hostname)) return next();
  try {
    const xml = await buildSitemapXml();
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(xml);
  } catch (err) {
    return next(err);
  }
});

// G2G public host — SPA fallback (after landing + subpath routes)
app.get(/^\/(?!api).*/, async (req, res, next) => {
  if (!isG2gPublicHost(req.hostname)) return next();
  if (req.path.startsWith('/g2g-review/')) return next();
  if (req.path.startsWith('/r/')) return next();
  const lastSeg = req.path.split('/').filter(Boolean).pop() || '';
  if (lastSeg.includes('.')) {
    return res.status(404).type('text').send('Not found');
  }
  try {
    const seoHtml = await buildG2gSpaIndexForPath(req.path);
    if (seoHtml) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.type('html').send(seoHtml);
    }
  } catch (err) {
    console.warn('[G2G-SEO] SPA meta inject failed:', err.message);
  }
  return sendG2gRootSpaIndex(res);
});

// React SPA fallback for /login, /register, /dashboard, etc. (not /grace-to-grace)
app.get(/^\/(?!api).*/, (req, res, next) => {
  if (req.path.startsWith('/.well-known/')) {
    return next();
  }
  if (isG2gPublicHost(req.hostname)) {
    return next();
  }
  if (req.path === '/grace-to-grace' || req.path.startsWith('/grace-to-grace/')) {
    return next();
  }
  if (req.path === '/g2g-lab' || req.path.startsWith('/g2g-lab/')) {
    return next();
  }
  if (req.path === '/amy-app' || req.path.startsWith('/amy-app/')) {
    return next();
  }
  if (req.path === '/penthos-review' || req.path.startsWith('/penthos-review/')) {
    return next();
  }
  if (req.path === '/boniks-review' || req.path.startsWith('/boniks-review/')) {
    return next();
  }
  if (req.path === '/cherished-review' || req.path.startsWith('/cherished-review/')) {
    return next();
  }
  if (req.path === '/sluice-review' || req.path.startsWith('/sluice-review/')) {
    return next();
  }
  if (req.path === '/soothing-intention-review' || req.path.startsWith('/soothing-intention-review/')) {
    return next();
  }
  if (req.path === '/bay-area-heart-review' || req.path.startsWith('/bay-area-heart-review/')) {
    return next();
  }
  if (req.path === '/spatium-review' || req.path.startsWith('/spatium-review/')) {
    return next();
  }
  if (req.path === '/spatium-checkin' || req.path.startsWith('/spatium-checkin/')) {
    return next();
  }
  if (req.path === '/spatium-book' || req.path.startsWith('/spatium-book/')) {
    return next();
  }
  if (req.path === '/atlas-review' || req.path.startsWith('/atlas-review/')) {
    return next();
  }
  if (req.path === '/metro-review' || req.path.startsWith('/metro-review/')) {
    return next();
  }
  if (req.path === '/oreal-medspa-lsa') {
    return next();
  }
  if (req.path === '/cherished-onboarding' || req.path.startsWith('/cherished-onboarding/')) {
    return next();
  }
  if (req.path === '/assessment' || req.path.startsWith('/assessment/')) {
    return next();
  }
  if (
    req.path === '/auto-repair-revenue-recovery' ||
    req.path === '/medspa-client-reactivation' ||
    req.path === '/medspa-lead-conversion'
  ) {
    return next();
  }
  if (req.path === '/g2g-review' || req.path.startsWith('/g2g-review/')) {
    return next();
  }
  const indexPath = path.join(FRONTEND_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.sendFile(indexPath);
  }
  next();
});

// --------------- 404 HANDLER ---------------

app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: `No route matches ${req.method} ${req.originalUrl}`,
  });
});

// --------------- ERROR HANDLER ---------------

app.use(errorHandler);

module.exports = app;
