#!/usr/bin/env node
/**
 * Delete every contact for one tenant (appointments / workflow jobs CASCADE).
 *
 * From backend/ on Render (uses service DATABASE_URL):
 *   node scripts/deleteAllContactsForTenant.js 04acaef1-89cd-4b2e-8409-f10da5bdabb0 --dry-run
 *   node scripts/deleteAllContactsForTenant.js 04acaef1-89cd-4b2e-8409-f10da5bdabb0 --confirm
 *   node scripts/deleteAllContactsForTenant.js 04acaef1-89cd-4b2e-8409-f10da5bdabb0 --confirm --no-pause-ecw
 */
require('dotenv').config();

const db = require('../src/db/connection');
const contactService = require('../src/services/contact.service');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage() {
  console.error(`Usage: node scripts/deleteAllContactsForTenant.js <tenant-uuid> [--dry-run | --confirm] [--no-pause-ecw]`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
  const tenantId = args[0];
  if (!tenantId || !UUID_RE.test(tenantId)) usage();

  const confirm = flags.has('--confirm');
  const dryRun = flags.has('--dry-run') || !confirm;
  const pauseEcw = !flags.has('--no-pause-ecw');

  if (flags.has('--confirm') && flags.has('--dry-run')) {
    console.error('Use either --dry-run or --confirm, not both.');
    process.exit(1);
  }

  const result = await contactService.purgeAllContactsForTenant(tenantId, {
    dryRun,
    pauseEcw: confirm && pauseEcw,
  });

  console.log(`Tenant: ${result.tenant.name} (${result.tenant.id}) active=${result.tenant.active}`);
  if (dryRun) {
    console.log(`Contacts to delete: ${result.contactCount}`);
    console.log(`Would pause eCW on confirm: ${pauseEcw ? 'yes' : 'no'}`);
    console.log('\nDRY RUN — pass --confirm to delete.');
    process.exit(0);
  }

  console.log(`Deleted ${result.deletedCount} contact(s).`);
  if (result.pauseEcw) console.log('Paused eCW poll + checkout automations.');
  process.exit(0);
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  })
  .finally(() => db.pool.end().catch(() => {}));