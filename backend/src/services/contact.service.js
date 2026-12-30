const db = require('../db/connection');
const { normalizePhone } = require('./lead.service');
const { parse } = require('csv-parse/sync');
const { appendLastVisitCondition } = require('../utils/lastVisitFilter');
const {
  mergeEcwEncounterTags,
  mergeEcwServiceTag,
  ecwPractitionerTag,
} = require('../utils/ecwServiceTags');
const { splitPatientName } = require('./visitListCsv.parse');
const { isBayAreaHeartTenant } = require('./appointment-workflow.service');

const BAY_AREA_HEART_TENANT_ID = '04acaef1-89cd-4b2e-8409-f10da5bdabb0';

function allowPatientColumnImportForTenant(tenant) {
  if (!tenant) return false;
  if (tenant.id === BAY_AREA_HEART_TENANT_ID) return true;
  const envId = (process.env.BAY_AREA_HEART_TENANT_ID || '').trim();
  if (envId && tenant.id === envId) return true;
  return isBayAreaHeartTenant(tenant);
}

/** Normalize CSV header for flexible matching (case, spaces, underscores, Shopmonkey suffixes). */
function normalizeCsvKey(key) {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/\*+$/, '')
    .replace(/\s*\(optional\)\s*$/i, '')
    .replace(/[\s_-]+/g, '');
}

/** Pick first non-empty value from row using flexible column name aliases. */
function pickCsvField(row, ...aliases) {
  const wanted = new Set(aliases.map(normalizeCsvKey));
  for (const [key, value] of Object.entries(row || {})) {
    if (!wanted.has(normalizeCsvKey(key))) continue;
    const trimmed = String(value ?? '').trim();
    if (trimmed) return trimmed;
  }
  return '';
}

/**
 * Parse a date-of-birth string into YYYY-MM-DD for Postgres DATE, or null if invalid.
 * Supports YYYY-MM-DD, MM/DD/YYYY, M/D/YYYY, and Excel-style floats (e.g. 2187907954.0 stripped).
 */
const parseDateOfBirth = (raw) => {
  if (raw == null || raw === '') return null;

  let value = String(raw).trim();
  if (!value) return null;

  // Excel sometimes exports dates as numbers — not handled here; callers should use text columns.
  if (/^\d+\.0+$/.test(value)) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    if (isValidDateParts(y, m, d)) return formatDateParts(y, m, d);
    return null;
  }

  const slashMatch = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (isValidDateParts(year, month, day)) return formatDateParts(year, month, day);
    return null;
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return formatDateParts(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
  }

  return null;
};

const isValidDateParts = (year, month, day) => {
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
};

const formatDateParts = (year, month, day) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Parse a calendar date into YYYY-MM-DD (shared by DOB and last-visit import). */
const parseContactDate = parseDateOfBirth;

const toLastVisitTimestamp = (dateStr) => {
  if (!dateStr) return null;
  return `${dateStr}T12:00:00.000Z`;
};

/** Clinic exports use a single Patient column: "LAST, FIRST MIDDLE" (Bay Area Heart only). */
function resolveContactNameFieldsFromRow(row, { allowPatientColumn = false } = {}) {
  let firstName = pickCsvField(row, 'first_name', 'firstname', 'first name', 'first');
  let lastName = pickCsvField(row, 'last_name', 'lastname', 'last name', 'last');
  if (allowPatientColumn && !firstName && !lastName) {
    const split = splitPatientName(pickCsvField(row, 'patient', 'patient name'));
    firstName = split.firstName || '';
    lastName = split.lastName || '';
  }
  return { firstName, lastName };
}

const importFromCSV = async (tenantId, csvBuffer, source = 'import') => {
  const content = csvBuffer.toString('utf-8');
  const records = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  let imported = 0;
  let skipped = 0;
  let errors = [];

  const tenantResult = await db.query('SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
  const allowPatientColumn = allowPatientColumnImportForTenant(tenantResult.rows[0]);

  for (const row of records) {
    const phone = pickCsvField(
      row,
      'phone',
      'phone_number',
      'mobile',
      'phonenumber',
      'primary phone',
      'primaryphone',
    );
    if (!phone) { skipped++; continue; }

    try {
      const normalizedPhone = normalizePhone(phone);
      const { firstName, lastName } = resolveContactNameFieldsFromRow(row, { allowPatientColumn });
      const email = pickCsvField(row, 'email', 'e-mail');
      const dobRaw = pickCsvField(row, 'date_of_birth', 'dateofbirth', 'dob', 'birthday', 'birth date', 'birthdate');
      const dateOfBirth = parseDateOfBirth(dobRaw);
      const lastVisitRaw = pickCsvField(
        row,
        'last_visit',
        'lastvisit',
        'last_visit_at',
        'last visit',
        'appointment_date',
        'appointment date',
        'last appointment',
      );
      const lastVisitDate = parseContactDate(lastVisitRaw);
      const lastVisitAt = toLastVisitTimestamp(lastVisitDate);
      const tags = pickCsvField(row, 'tags', 'tag');
      const notes = pickCsvField(row, 'notes', 'note');

      const tagArray = tags ? tags.split(',').map((t) => t.trim()).filter(Boolean) : [];

      await db.query(
        `INSERT INTO contacts (tenant_id, first_name, last_name, phone, email, date_of_birth, last_visit_at, tags, source, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (tenant_id, phone) DO UPDATE SET
           first_name = COALESCE(NULLIF(EXCLUDED.first_name, ''), contacts.first_name),
           last_name = COALESCE(NULLIF(EXCLUDED.last_name, ''), contacts.last_name),
           email = COALESCE(NULLIF(EXCLUDED.email, ''), contacts.email),
           date_of_birth = COALESCE(EXCLUDED.date_of_birth, contacts.date_of_birth),
           last_visit_at = CASE
             WHEN EXCLUDED.last_visit_at IS NOT NULL THEN GREATEST(
               COALESCE(contacts.last_visit_at, EXCLUDED.last_visit_at),
               EXCLUDED.last_visit_at
             )
             ELSE contacts.last_visit_at
           END,
           tags = CASE
             WHEN EXCLUDED.tags IS NOT NULL AND EXCLUDED.tags != '[]'::jsonb THEN EXCLUDED.tags
             ELSE contacts.tags
           END,
           notes = COALESCE(NULLIF(EXCLUDED.notes, ''), contacts.notes),
           updated_at = NOW()`,
        [
          tenantId,
          firstName || null,
          lastName || null,
          normalizedPhone,
          email || null,
          dateOfBirth,
          lastVisitAt,
          JSON.stringify(tagArray),
          source,
          notes || null,
        ],
      );
      imported++;
    } catch (err) {
      errors.push({ phone, error: err.message });
      skipped++;
    }
  }

  return { imported, skipped, total: records.length, errors: errors.slice(0, 10) };
};

/**
 * Import Shopmonkey customer export CSV. Skips rows without phone and, by default,
 * existing contacts matched by phone or shopmonkey_customer_id.
 */
const importShopmonkeyFromCSV = async (
  tenantId,
  csvBuffer,
  source = 'shopmonkey-import',
  { skipDuplicates = true } = {},
) => {
  const content = csvBuffer.toString('utf-8');
  const records = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  });

  let imported = 0;
  let skipped = 0;
  let skippedDuplicates = 0;
  let skippedNoPhone = 0;
  const errors = [];

  for (const row of records) {
    const phone = pickCsvField(
      row,
      'phone',
      'phone_number',
      'mobile',
      'phonenumber',
      'primary phone',
      'primaryphone',
    );
    if (!phone) {
      skippedNoPhone++;
      skipped++;
      continue;
    }

    try {
      const normalizedPhone = normalizePhone(phone);
      const firstName = pickCsvField(row, 'first_name', 'firstname', 'first name', 'first');
      const lastName = pickCsvField(row, 'last_name', 'lastname', 'last name', 'last');
      const email = pickCsvField(row, 'email', 'e-mail', 'primary email', 'primaryemail');
      const notes = pickCsvField(row, 'notes', 'note');
      const shopmonkeyCustomerId = pickCsvField(
        row,
        'shopmonkey customer id',
        'shopmonkeycustomerid',
        'shopmonkey_customer_id',
      );

      if (skipDuplicates) {
        const existing = await db.query(
          `SELECT id FROM contacts
           WHERE tenant_id = $1
             AND (
               phone = $2
               OR ($3::text IS NOT NULL AND shopmonkey_customer_id = $3)
             )
           LIMIT 1`,
          [tenantId, normalizedPhone, shopmonkeyCustomerId || null],
        );
        if (existing.rows.length > 0) {
          skippedDuplicates++;
          skipped++;
          continue;
        }
      }

      await db.query(
        `INSERT INTO contacts (
           tenant_id, first_name, last_name, phone, email, source, notes, shopmonkey_customer_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          tenantId,
          firstName || null,
          lastName || null,
          normalizedPhone,
          email || null,
          source,
          notes || null,
          shopmonkeyCustomerId || null,
        ],
      );
      imported++;
    } catch (err) {
      if (skipDuplicates && err.code === '23505') {
        skippedDuplicates++;
        skipped++;
        continue;
      }
      errors.push({ phone, error: err.message });
      skipped++;
    }
  }

  return {
    imported,
    skipped,
    skippedDuplicates,
    skippedNoPhone,
    total: records.length,
    errors: errors.slice(0, 10),
  };
};

const VISIT_SCHEDULE_TENANT_IDS = new Set([
  '04acaef1-89cd-4b2e-8409-f10da5bdabb0',
]);

function parseVisitDay(value) {
  if (!value || typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [year, month, day] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return v;
}

async function tenantShowsVisitSchedule(tenantId) {
  if (VISIT_SCHEDULE_TENANT_IDS.has(tenantId)) return true;
  const result = await db.query('SELECT name FROM tenants WHERE id = $1', [tenantId]);
  const name = String(result.rows[0]?.name || '').replace(/\s+/g, ' ').trim();
  return /bay area heart/i.test(name)
    || /bay area.*health/i.test(name)
    || /farm\s*artist/i.test(name);
}

/** Inclusive clinic-local dates. Ignored unless this tenant uses the visit schedule columns. */
async function visitDateRangeForTenant(tenantId, visitFrom, visitTo) {
  let from = parseVisitDay(visitFrom);
  let to = parseVisitDay(visitTo);
  if (!from && !to) return null;
  if (!(await tenantShowsVisitSchedule(tenantId))) return null;
  if (from && to && from > to) {
    const swap = from;
    from = to;
    to = swap;
  }
  return { from, to };
}

const CONTACT_EXPORT_MAX_ROWS = 50_000;

function escapeCsvCell(value) {
  const s = value == null ? '' : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function formatDateForCsv(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

/** Single `provider` query param or repeated `provider=` — deduped display names. */
function normalizeProviderFilters(provider) {
  if (provider == null || provider === '') return [];
  const raw = Array.isArray(provider) ? provider : [provider];
  const names = raw
    .map((p) => String(p ?? '').trim())
    .filter(Boolean);
  return [...new Set(names)];
}

async function buildContactListFilters(tenantId, {
  search,
  tag,
  provider,
  lastVisit,
  sortBy,
  visitFrom,
  visitTo,
}) {
  const params = [tenantId];
  const conditions = ['tenant_id = $1'];
  let idx = 2;

  if (search) {
    conditions.push(`(first_name ILIKE $${idx} OR last_name ILIKE $${idx} OR phone ILIKE $${idx} OR email ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx += 1;
  }

  if (tag) {
    conditions.push(`tags @> $${idx}::jsonb`);
    params.push(JSON.stringify([tag]));
    idx += 1;
  }

  const providerNames = normalizeProviderFilters(provider);
  if (providerNames.length > 0 && (await tenantShowsVisitSchedule(tenantId))) {
    const orParts = [];
    for (const name of providerNames) {
      const providerTag = ecwPractitionerTag(name);
      if (!providerTag) continue;
      orParts.push(`tags @> $${idx}::jsonb`);
      params.push(JSON.stringify([providerTag]));
      idx += 1;
    }
    if (orParts.length > 0) {
      conditions.push(`(${orParts.join(' OR ')})`);
    }
  }

  appendLastVisitCondition(conditions, lastVisit, 'last_visit_at', tenantId);

  const visitRange = await visitDateRangeForTenant(tenantId, visitFrom, visitTo);
  if (visitRange) {
    const fromIdx = visitRange.from ? idx : null;
    if (visitRange.from) {
      params.push(visitRange.from);
      idx += 1;
    }
    const toIdx = visitRange.to ? idx : null;
    if (visitRange.to) {
      params.push(visitRange.to);
      idx += 1;
    }
    const bounds = (expr) => {
      const bits = [];
      if (fromIdx) bits.push(`${expr} >= $${fromIdx}::date`);
      if (toIdx) bits.push(`${expr} <= $${toIdx}::date`);
      return bits.join(' AND ');
    };
    const lastExpr = bounds(`(last_visit_at AT TIME ZONE 'America/New_York')::date`);
    const apptExpr = bounds(`(a.scheduled_at AT TIME ZONE 'America/New_York')::date`);
    conditions.push(`(
      (${lastExpr})
      OR EXISTS (
        SELECT 1 FROM appointments a
        WHERE a.tenant_id = contacts.tenant_id
          AND a.contact_id = contacts.id
          AND a.status IN ('scheduled', 'confirmed', 'rescheduled', 'completed')
          AND ${apptExpr}
      )
    )`);
  }

  const where = conditions.join(' AND ');
  const orderBy = sortBy === 'last_visit_at' || lastVisit
    ? 'last_visit_at DESC NULLS LAST, created_at DESC'
    : 'created_at DESC';

  return { where, params, orderBy, nextParamIndex: idx };
}

const listContacts = async (tenantId, {
  page = 1,
  limit = 25,
  search,
  tag,
  provider,
  lastVisit,
  sortBy,
  visitFrom,
  visitTo,
}) => {
  const offset = (page - 1) * limit;
  const { where, params, orderBy, nextParamIndex: idx } = await buildContactListFilters(tenantId, {
    search,
    tag,
    provider,
    lastVisit,
    sortBy,
    visitFrom,
    visitTo,
  });

  const [countRes, dataRes] = await Promise.all([
    db.query(`SELECT COUNT(*)::int FROM contacts WHERE ${where}`, params),
    db.query(
      `SELECT contacts.*, (
         SELECT MIN(a.scheduled_at)
         FROM appointments a
         WHERE a.tenant_id = contacts.tenant_id
           AND a.contact_id = contacts.id
           AND a.scheduled_at > NOW()
           AND a.status IN ('scheduled', 'confirmed', 'rescheduled')
       ) AS next_visit_at
       FROM contacts
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset],
    ),
  ]);

  return {
    contacts: dataRes.rows.map(formatContact),
    pagination: {
      page, limit,
      total: countRes.rows[0].count,
      totalPages: Math.ceil(countRes.rows[0].count / limit),
    },
  };
};

const exportContactsCsv = async (tenantId, filters = {}) => {
  const { where, params, orderBy } = await buildContactListFilters(tenantId, filters);

  const countRes = await db.query(`SELECT COUNT(*)::int AS n FROM contacts WHERE ${where}`, params);
  const total = countRes.rows[0]?.n ?? 0;
  if (total > CONTACT_EXPORT_MAX_ROWS) {
    throw Object.assign(
      new Error(`Too many contacts to export (${total.toLocaleString()}). Narrow your filters or contact support.`),
      { statusCode: 400, isOperational: true },
    );
  }

  const dataRes = await db.query(
    `SELECT contacts.*, (
       SELECT MIN(a.scheduled_at)
       FROM appointments a
       WHERE a.tenant_id = contacts.tenant_id
         AND a.contact_id = contacts.id
         AND a.scheduled_at > NOW()
         AND a.status IN ('scheduled', 'confirmed', 'rescheduled')
     ) AS next_visit_at
     FROM contacts
     WHERE ${where}
     ORDER BY ${orderBy}`,
    params,
  );

  const header = ['phone', 'first_name', 'last_name', 'email', 'date_of_birth', 'last_visit', 'tags', 'notes', 'source'];
  const lines = [header.join(',')];

  for (const row of dataRes.rows) {
    const tags = Array.isArray(row.tags) ? row.tags : [];
    lines.push([
      escapeCsvCell(row.phone),
      escapeCsvCell(row.first_name),
      escapeCsvCell(row.last_name),
      escapeCsvCell(row.email),
      escapeCsvCell(formatDateForCsv(row.date_of_birth)),
      escapeCsvCell(formatDateForCsv(row.last_visit_at)),
      escapeCsvCell(tags.join(', ')),
      escapeCsvCell(row.notes),
      escapeCsvCell(row.source),
    ].join(','));
  }

  return { csv: lines.join('\n'), total };
};

const createContact = async (tenantId, data) => {
  const phone = normalizePhone(data.phone);
  const tags = Array.isArray(data.tags) ? data.tags : [];
  const dateOfBirth = data.dateOfBirth !== undefined
    ? parseDateOfBirth(data.dateOfBirth)
    : null;

  const result = await db.query(
    `INSERT INTO contacts (tenant_id, first_name, last_name, phone, email, date_of_birth, tags, source, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      tenantId,
      data.firstName || null,
      data.lastName || null,
      phone,
      data.email || null,
      dateOfBirth,
      JSON.stringify(tags),
      data.source || 'manual',
      data.notes || null,
    ],
  );

  return formatContact(result.rows[0]);
};

const getContact = async (tenantId, contactId) => {
  const result = await db.query(
    'SELECT * FROM contacts WHERE tenant_id = $1 AND id = $2',
    [tenantId, contactId],
  );
  if (result.rows.length === 0) {
    throw Object.assign(new Error('Contact not found'), { statusCode: 404, isOperational: true });
  }
  return formatContact(result.rows[0]);
};

/**
 * @param {object} data - Partial: firstName, lastName, email, dateOfBirth, tags (array), notes. Phone is not changed.
 */
const updateContact = async (tenantId, contactId, data) => {
  if (!data || typeof data !== 'object') {
    throw Object.assign(new Error('Invalid body'), { statusCode: 400, isOperational: true });
  }

  const existing = await db.query(
    'SELECT * FROM contacts WHERE tenant_id = $1 AND id = $2',
    [tenantId, contactId],
  );
  if (existing.rows.length === 0) {
    throw Object.assign(new Error('Contact not found'), { statusCode: 404, isOperational: true });
  }
  const row = existing.rows[0];

  const firstName = data.firstName !== undefined ? (data.firstName || null) : row.first_name;
  const lastName = data.lastName !== undefined ? (data.lastName || null) : row.last_name;
  const email = data.email !== undefined ? (data.email || null) : row.email;
  const notes = data.notes !== undefined ? (data.notes || null) : row.notes;

  let dateOfBirth = row.date_of_birth;
  if (data.dateOfBirth !== undefined) {
    dateOfBirth = data.dateOfBirth === null || data.dateOfBirth === ''
      ? null
      : parseDateOfBirth(data.dateOfBirth);
  }

  let tagsJson;
  if (data.tags !== undefined) {
    const arr = Array.isArray(data.tags) ? data.tags : [];
    tagsJson = JSON.stringify(arr);
  } else {
    const existingTags = Array.isArray(row.tags) ? row.tags : [];
    tagsJson = JSON.stringify(existingTags);
  }

  const result = await db.query(
    `UPDATE contacts SET
       first_name = $1,
       last_name = $2,
       email = $3,
       date_of_birth = $4,
       tags = $5::jsonb,
       notes = $6,
       updated_at = NOW()
     WHERE tenant_id = $7 AND id = $8
     RETURNING *`,
    [firstName, lastName, email, dateOfBirth, tagsJson, notes, tenantId, contactId],
  );

  return formatContact(result.rows[0]);
};

const deleteContact = async (tenantId, contactId) => {
  const result = await db.query(
    'DELETE FROM contacts WHERE tenant_id = $1 AND id = $2 RETURNING id',
    [tenantId, contactId],
  );

  if (result.rows.length === 0) {
    throw Object.assign(new Error('Contact not found'), { statusCode: 404, isOperational: true });
  }

  return { deleted: true, id: result.rows[0].id };
};

const bulkDeleteContacts = async (tenantId, ids) => {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw Object.assign(new Error('Select at least one contact to delete'), {
      statusCode: 400,
      isOperational: true,
    });
  }

  const uniqueIds = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
  if (uniqueIds.length === 0) {
    throw Object.assign(new Error('Select at least one contact to delete'), {
      statusCode: 400,
      isOperational: true,
    });
  }

  if (uniqueIds.length > 100) {
    throw Object.assign(new Error('Delete at most 100 contacts at a time'), {
      statusCode: 400,
      isOperational: true,
    });
  }

  const result = await db.query(
    'DELETE FROM contacts WHERE tenant_id = $1 AND id = ANY($2::uuid[]) RETURNING id',
    [tenantId, uniqueIds],
  );

  return { deletedCount: result.rows.length, ids: result.rows.map((r) => r.id) };
};

function contactListFiltersActive(filters = {}) {
  const {
    search, tag, provider, lastVisit, visitFrom, visitTo,
  } = filters;
  if (search || tag || lastVisit || visitFrom || visitTo) return true;
  return normalizeProviderFilters(provider).length > 0;
}

const getContactStats = async (tenantId, filters = {}) => {
  const listFilters = {
    search: filters.search,
    tag: filters.tag,
    provider: filters.provider,
    lastVisit: filters.lastVisit,
    sortBy: filters.sortBy,
    visitFrom: filters.visitFrom,
    visitTo: filters.visitTo,
  };

  if (!contactListFiltersActive(listFilters)) {
    const result = await db.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE unsubscribed = false)::int AS active,
         COUNT(*) FILTER (WHERE unsubscribed = true)::int AS unsubscribed,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS added_this_week
       FROM contacts WHERE tenant_id = $1`,
      [tenantId],
    );
    return { ...result.rows[0], filtered: false };
  }

  const { where, params } = await buildContactListFilters(tenantId, listFilters);
  const result = await db.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE unsubscribed = false)::int AS active,
       COUNT(*) FILTER (WHERE unsubscribed = true)::int AS unsubscribed,
       COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS added_this_week
     FROM contacts WHERE ${where}`,
    params,
  );
  return { ...result.rows[0], filtered: true };
};

const formatContact = (row) => ({
  id: row.id,
  firstName: row.first_name,
  lastName: row.last_name,
  phone: row.phone,
  email: row.email,
  dateOfBirth: row.date_of_birth
    ? (row.date_of_birth instanceof Date
      ? row.date_of_birth.toISOString().slice(0, 10)
      : String(row.date_of_birth).slice(0, 10))
    : null,
  tags: row.tags || [],
  source: row.source,
  notes: row.notes,
  unsubscribed: row.unsubscribed,
  lastVisitAt: row.last_visit_at,
  nextVisitAt: row.next_visit_at || null,
  createdAt: row.created_at,
});

/** Set latest eCW visit service on contact tags (preserves non-service tags). */
const applyEcwServiceTag = async (tenantId, contactId, serviceLabel) => {
  return applyEcwEncounterTags(tenantId, contactId, { serviceLabel });
};

/** Set eCW service and/or practitioner on contact tags (preserves manual tags). */
const applyEcwEncounterTags = async (tenantId, contactId, { serviceLabel, practitionerName } = {}) => {
  const existing = await db.query(
    'SELECT tags FROM contacts WHERE tenant_id = $1 AND id = $2',
    [tenantId, contactId],
  );
  if (existing.rows.length === 0) {
    throw Object.assign(new Error('Contact not found'), { statusCode: 404, isOperational: true });
  }
  const row = existing.rows[0];
  const patch = {};
  if (serviceLabel !== undefined) patch.serviceLabel = serviceLabel;
  if (practitionerName !== undefined) patch.practitionerName = practitionerName;
  const tags = mergeEcwEncounterTags(row.tags, patch);
  await db.query(
    `UPDATE contacts SET tags = $1::jsonb, updated_at = NOW()
     WHERE tenant_id = $2 AND id = $3`,
    [JSON.stringify(tags), tenantId, contactId],
  );
  return tags;
};

/** Distinct tag strings across all contacts (for pickers, filters). */
const listContactTags = async (tenantId) => {
  const result = await db.query(
    `SELECT DISTINCT t AS tag
     FROM contacts, LATERAL jsonb_array_elements_text(COALESCE(tags, '[]'::jsonb)) AS t
     WHERE tenant_id = $1
     ORDER BY 1`,
    [tenantId],
  );
  return (result.rows || []).map((r) => r.tag).filter((t) => t && String(t).length > 0);
};

/**
 * Remove every contact for a tenant. Child rows with ON DELETE CASCADE are removed;
 * messages and similar rows may be unlinked (SET NULL).
 */
const purgeAllContactsForTenant = async (tenantId, { pauseEcw = false, dryRun = false } = {}) => {
  const tenantRes = await db.query(
    'SELECT id, name, active, ecw_checkout_automations FROM tenants WHERE id = $1',
    [tenantId],
  );
  const tenant = tenantRes.rows[0];
  if (!tenant) {
    throw Object.assign(new Error('Tenant not found'), { statusCode: 404, isOperational: true });
  }

  const countRes = await db.query(
    'SELECT COUNT(*)::int AS n FROM contacts WHERE tenant_id = $1',
    [tenantId],
  );
  const contactCount = countRes.rows[0]?.n ?? 0;

  if (dryRun) {
    return {
      dryRun: true,
      tenant,
      contactCount,
      pauseEcw,
    };
  }

  await db.query('BEGIN');
  try {
    if (pauseEcw) {
      await db.query(
        `UPDATE tenants SET ecw_checkout_automations = false, updated_at = NOW() WHERE id = $1`,
        [tenantId],
      );
      await db.query(
        `UPDATE tenant_ecw_connections SET poll_enabled = false, updated_at = NOW() WHERE tenant_id = $1`,
        [tenantId],
      );
    }

    const del = await db.query(
      'DELETE FROM contacts WHERE tenant_id = $1 RETURNING id',
      [tenantId],
    );
    await db.query('COMMIT');
    return {
      dryRun: false,
      tenant,
      deletedCount: del.rows.length,
      pauseEcw,
    };
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
};

module.exports = {
  normalizeCsvKey,
  pickCsvField,
  parseDateOfBirth,
  parseContactDate,
  resolveContactNameFieldsFromRow,
  allowPatientColumnImportForTenant,
  importFromCSV,
  importShopmonkeyFromCSV,
  listContacts,
  exportContactsCsv,
  createContact,
  getContact,
  updateContact,
  deleteContact,
  bulkDeleteContacts,
  purgeAllContactsForTenant,
  getContactStats,
  listContactTags,
  applyEcwServiceTag,
  applyEcwEncounterTags,
};
