/**
 * Multiple eCW Group IDs per tenant (Backend Bulk) with per-group export cursors.
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('tenant_ecw_groups', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('tenant_id').notNullable().references('id').inTable('tenants').onDelete('CASCADE');
    table.string('ecw_group_id').notNullable();

    table.timestamp('last_bulk_export_at');
    table.text('bulk_export_status_url');
    table.timestamp('bulk_export_job_started_at');
    table.text('last_poll_error');

    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());

    table.unique(['tenant_id', 'ecw_group_id']);
    table.index(['tenant_id']);
  });

  const connections = await knex('tenant_ecw_connections')
    .select(
      'tenant_id',
      'ecw_group_id',
      'last_bulk_export_at',
      'bulk_export_status_url',
      'bulk_export_job_started_at',
      'last_poll_error',
    )
  ;

  for (const row of connections) {
    const gid = String(row.ecw_group_id || '').trim();
    if (!gid) continue;
    const normalized = gid.startsWith('Group/') ? gid.slice('Group/'.length) : gid;
    await knex('tenant_ecw_groups').insert({
      tenant_id: row.tenant_id,
      ecw_group_id: normalized,
      last_bulk_export_at: row.last_bulk_export_at,
      bulk_export_status_url: row.bulk_export_status_url,
      bulk_export_job_started_at: row.bulk_export_job_started_at,
      last_poll_error: row.last_poll_error,
    });
  }
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('tenant_ecw_groups');
};