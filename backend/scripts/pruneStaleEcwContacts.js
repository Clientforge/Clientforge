#!/usr/bin/env node
/**
 * Remove stale eCW-imported contacts (keeps recent visits, upcoming appts, SMS, recent checkouts).
 *
 * From backend/ on Render:
 *   node scripts/pruneStaleEcwContacts.js 04acaef1-89cd-4b2e-8409-f10da5bdabb0 --dry-run
 *   node scripts/pruneStaleEcwContacts.js 04acaef1-89cd-4b2e-8409-f10da5bdabb0 --confirm
 *   node scripts/pruneStaleEcwContacts.js <tenant> --confirm --lookback-days 90 --batch 1000
 */
require('dotenv').config();

const db = require('../src/db/connection');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_LOOKBACK_DAYS = 14;
const DEFAULT_BATCH = 500;
const DEFAULT_SOURCE = 'ecw';

function usage() {
  console.error(
    'Usage: node scripts/pruneStaleEcwContacts.js <tenant-uuid> [--dry-run | --confirm]'
    + ' [--lookback-days N] [--batch N] [--source ecw]',
  );
  process.exit(1);
}

function parseArgs() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const positional = argv.filter((a) => !a.startsWith('--'));
  const tenantId = positional[0];
  if (!tenantId || !UUID_RE.test(tenantId)) usage();

  if (flags.has('--confirm') && flags.has('--dry-run')) {
    console.error('Use either --dry-run or --confirm, not both.');
    process.exit(1);
  }

  const confirm = flags.has('--confirm');
  const dryRun = !confirm;

  let lookbackDays = DEFAULT_LOOKBACK_DAYS;
  let batch = DEFAULT_BATCH;
  let source = DEFAULT_SOURCE;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--lookback-days' && argv[i + 1]) {
      lookbackDays = Math.max(1, parseInt(argv[i + 1], 10) || DEFAULT_LOOKBACK_DAYS);
    }
    if (argv[i] === '--batch' && argv[i + 1]) {
      batch = Math.max(50, parseInt(argv[i + 1], 10) || DEFAULT_BATCH);
    }
    if (argv[i] === '--source' && argv[i + 1]) {
      source = String(argv[i + 1]).trim() || DEFAULT_SOURCE;
    }
  }

  return { tenantId, dryRun, confirm, lookbackDays, batch, source };
}

function buildKeepSql(lookbackDays) {
  const interval = `${lookbackDays} days`;
  return `
    c.last_visit_at >= NOW() - INTERVAL '${interval}'
    OR EXISTS (
      SELECT 1 FROM appointments a
      WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id
        AND a.scheduled_at > NOW()
        AND a.status IN ('scheduled', 'confirmed', 'rescheduled')
    )
    OR EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = c.id)
    OR EXISTS (
      SELECT 1 FROM visit_checkouts vc
      WHERE vc.tenant_id = c.tenant_id AND vc.contact_id = c.id
        AND vc.checked_out_at >= NOW() - INTERVAL '${interval}'
    )
  `;
}

async function summarize(tenantId, source, keepSql) {
  const params = [tenantId, source];
  const [total, ecw, keep, doomed] = await Promise.all([
    db.query('SELECT COUNT(*)::int AS n FROM contacts WHERE tenant_id = $1', [tenantId]),
    db.query(
      'SELECT COUNT(*)::int AS n FROM contacts WHERE tenant_id = $1 AND source = $2',
      params,
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM contacts c WHERE c.tenant_id = $1 AND (${keepSql})`,
      [tenantId],
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM contacts c
       WHERE c.tenant_id = $1 AND c.source = $2 AND NOT (${keepSql})`,
      params,
    ),
  ]);
  return {
    total: total.rows[0].n,
    ecw: ecw.rows[0].n,
    wouldKeep: keep.rows[0].n,
    wouldDelete: doomed.rows[0].n,
    afterDeleteApprox: total.rows[0].n - doomed.rows[0].n,
  };
}

async function deleteBatch(tenantId, source, keepSql, batch) {
  const res = await db.query(
    `WITH doomed AS (
       SELECT c.id FROM contacts c
       WHERE c.tenant_id = $1 AND c.source = $2 AND NOT (${keepSql})
       LIMIT $3
     )
     DELETE FROM contacts c
     USING doomed d
     WHERE c.id = d.id
     RETURNING c.id`,
    [tenantId, source, batch],
  );
  return res.rowCount;
}

async function main() {
  const { tenantId, dryRun, lookbackDays, batch, source } = parseArgs();
  const keepSql = buildKeepSql(lookbackDays);

  const tenantRes = await db.query('SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
  const tenant = tenantRes.rows[0];
  if (!tenant) {
    throw new Error(`Tenant not found: ${tenantId}`);
  }

  const stats = await summarize(tenantId, source, keepSql);
  console.log(`Tenant: ${tenant.name} (${tenant.id})`);
  console.log(`Rules: source=${source}, lookback=${lookbackDays}d, batch=${batch}`);
  console.log(JSON.stringify(stats, null, 2));

  if (dryRun) {
    console.log('\nDRY RUN — pass --confirm to delete in batches.');
    return;
  }

  let deleted = 0;
  for (;;) {
    const n = await deleteBatch(tenantId, source, keepSql, batch);
    deleted += n;
    console.log(`batch deleted ${n}, total ${deleted}`);
    if (n < batch) break;
  }

  const after = await db.query('SELECT COUNT(*)::int AS n FROM contacts WHERE tenant_id = $1', [tenantId]);
  console.log(`Done. Deleted ${deleted}. Remaining contacts: ${after.rows[0].n}`);
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  })
  .finally(() => db.pool.end().catch(() => {}));