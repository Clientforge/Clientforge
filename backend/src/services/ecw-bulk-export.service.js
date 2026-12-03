const { Readable } = require('stream');
const readline = require('readline');

const ecwService = require('./ecw.service');
const {
  processEcwEncounterCheckout,
  processEcwUpcomingEncounter,
  cancelEcwEncounterAppointment,
  applyExportPractitionerTagRefs,
} = require('./ecw-checkout.service');
const {
  isFinishedEncounter,
  isCancelledEncounter,
  isUpcomingEncounter,
  shouldProcessBulkEncounter,
  patientIdFromEncounter,
  practitionerNameFromMap,
  pickPractitionerName,
} = require('../adapters/ecw.adapter');

const DEFAULT_BULK_INTERVAL_MS = 30 * 60 * 1000;
const EXPORT_POLL_MS = 5000;
const EXPORT_POLL_MAX_ATTEMPTS = 120;
const BULK_KICKOFF_LOG_BODY_MAX = 8000;
const BULK_KICKOFF_ERROR_BODY_MAX = 900;

function groupResourceId(groupId) {
  const raw = String(groupId || '').trim();
  if (!raw) return null;
  return raw.startsWith('Group/') ? raw.slice('Group/'.length) : raw;
}

function parseNdjson(text) {
  const resources = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      resources.push(JSON.parse(trimmed));
    } catch {
      // skip malformed lines
    }
  }
  return resources;
}

function parseNdjsonLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

const MANIFEST_TYPE_ORDER = { Patient: 0, Practitioner: 1, Encounter: 2 };

function manifestResourceType(item) {
  const type = String(item?.type || '').trim();
  return type || 'Unknown';
}

/** Patient → Practitioner → Encounter for streaming ingest. */
function sortManifestOutputs(outputs) {
  return [...(outputs || [])].sort((a, b) => {
    const ra = MANIFEST_TYPE_ORDER[manifestResourceType(a)] ?? 9;
    const rb = MANIFEST_TYPE_ORDER[manifestResourceType(b)] ?? 9;
    if (ra !== rb) return ra - rb;
    return String(a?.url || '').localeCompare(String(b?.url || ''));
  });
}

function useLegacyBulkDownload() {
  return String(process.env.ECW_BULK_USE_LEGACY_DOWNLOAD || '').trim().toLowerCase() === 'true';
}

/** Skip Patient NDJSON; fetch Patient per encounter (lower RAM, more FHIR GETs). */
function bulkOnDemandPatients() {
  return String(process.env.ECW_BULK_ON_DEMAND_PATIENTS || '').trim().toLowerCase() === 'true';
}

function bulkPatientCacheSize() {
  const n = parseInt(process.env.ECW_BULK_PATIENT_CACHE_SIZE, 10);
  if (Number.isNaN(n) || n < 0) return 512;
  return n;
}

function bulkLookbackDays() {
  const n = parseInt(process.env.ECW_BULK_LOOKBACK_DAYS, 10);
  if (Number.isNaN(n) || n < 1) return 14;
  return n;
}

function bulkOverlapMs() {
  const hours = parseInt(process.env.ECW_BULK_OVERLAP_HOURS, 10);
  if (!Number.isNaN(hours) && hours > 0) return hours * 60 * 60 * 1000;
  const ms = parseInt(process.env.ECW_BULK_OVERLAP_MS, 10);
  if (!Number.isNaN(ms) && ms > 0) return ms;
  return 24 * 60 * 60 * 1000;
}

function bulkExportSinceEnabled() {
  const raw = String(process.env.ECW_BULK_EXPORT_SINCE || 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0';
}

function bulkSelectivePatients() {
  const raw = String(process.env.ECW_BULK_SELECTIVE_PATIENTS || 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0';
}

/** Fields required for checkout / upcoming normalization. */
function patientResourceLite(resource) {
  if (!resource?.id) return null;
  return {
    id: resource.id,
    resourceType: 'Patient',
    name: resource.name,
    telecom: resource.telecom,
  };
}

class LruPatientCache {
  constructor(maxSize) {
    this.maxSize = Math.max(0, maxSize);
    this.map = new Map();
    this.fetches = 0;
  }

  get(id) {
    if (!id || !this.map.has(id)) return undefined;
    const val = this.map.get(id);
    this.map.delete(id);
    this.map.set(id, val);
    return val;
  }

  set(id, patient) {
    if (!id || !patient || this.maxSize === 0) return;
    if (this.map.has(id)) this.map.delete(id);
    this.map.set(id, patient);
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }

  size() {
    return this.map.size;
  }
}

function filterManifestOutputsForBulk(outputs, { skipPatientFiles = false } = {}) {
  const sorted = sortManifestOutputs(outputs);
  if (!skipPatientFiles) return sorted;
  return sorted.filter((item) => manifestResourceType(item) !== 'Patient');
}

/**
 * Read NDJSON from a fetch Response one line at a time (avoids loading full file into RAM).
 */
async function streamNdjsonFromResponse(res, onResource) {
  if (!res?.body) {
    const text = await res.text();
    for (const resource of parseNdjson(text)) {
      await onResource(resource);
    }
    return;
  }

  const nodeStream = Readable.fromWeb(res.body);
  const rl = readline.createInterface({ input: nodeStream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const resource = parseNdjsonLine(line);
      if (resource) await onResource(resource);
    }
  } finally {
    rl.close();
    if (typeof nodeStream.destroy === 'function') nodeStream.destroy();
  }
}

async function fetchBulkOutputResponse(connection, url) {
  return ecwService.fhirRequest(connection, url, {
    method: 'GET',
    headers: { Accept: 'application/fhir+json, application/ndjson, */*' },
    returnResponse: true,
  });
}

async function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function truncateText(text, maxLen) {
  const s = String(text ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}…(+${s.length - maxLen} chars)`;
}

function responseHeadersObject(res) {
  const headers = {};
  if (res?.headers?.forEach) {
    res.headers.forEach((value, key) => {
      headers[key] = value;
    });
  }
  return headers;
}

function summarizeBulkKickoffBody(bodyText) {
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return '(empty body)';
  try {
    const data = JSON.parse(trimmed);
    if (data.resourceType === 'OperationOutcome') {
      const parts = (data.issue || []).map((issue) => {
        return issue.diagnostics || issue.details?.text || issue.code;
      }).filter(Boolean);
      return parts.length ? parts.join('; ') : 'OperationOutcome';
    }
    if (data.output) return 'includes output';
    const keys = Object.keys(data);
    return keys.length ? `JSON keys: ${keys.slice(0, 16).join(', ')}` : 'empty JSON object';
  } catch {
    return truncateText(trimmed, 240);
  }
}

function logBulkExportKickoffResponse(connection, path, res, bodyText, reason) {
  console.warn('[ECW] Bulk export kickoff response', {
    reason,
    tenantId: connection?.tenant_id,
    fhirBase: connection?.fhir_base_url,
    path,
    status: res.status,
    statusText: res.statusText,
    headers: responseHeadersObject(res),
    body: truncateText(bodyText, BULK_KICKOFF_LOG_BODY_MAX),
  });
}

function bulkKickoffErrorMessage(res, bodyText, baseMessage) {
  const summary = summarizeBulkKickoffBody(bodyText);
  const detail = `HTTP ${res.status}${summary ? `: ${summary}` : ''}`;
  const bodySnippet = truncateText(bodyText, BULK_KICKOFF_ERROR_BODY_MAX);
  const withBody = bodySnippet && bodySnippet !== summary
    ? `${detail} — ${bodySnippet}`
    : detail;
  const msg = `${baseMessage} (${withBody})`;
  return truncateText(msg, 2000);
}

function extractStatusUrlFromHeaders(res) {
  const candidates = [
    res.headers.get('content-location'),
    res.headers.get('Content-Location'),
    res.headers.get('location'),
    res.headers.get('Location'),
  ];
  for (const value of candidates) {
    const trimmed = String(value || '').trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function isBulkExportInProgressOutcome(data) {
  if (data?.resourceType !== 'OperationOutcome') return false;
  return (data.issue || []).some((issue) => {
    const code = String(issue.code || '').toLowerCase();
    const diag = String(issue.diagnostics || '').toLowerCase();
    return code === 'duplicate'
      || diag.includes('already in progress')
      || diag.includes('in progress');
  });
}

function storedBulkStatusUrlForGroup(groupRow) {
  return String(groupRow?.bulk_export_status_url || '').trim() || null;
}

function groupRowInProgress(groupRow) {
  return !!storedBulkStatusUrlForGroup(groupRow);
}

function sortGroupsForExport(groups) {
  const list = [...(groups || [])];
  list.sort((a, b) => {
    if (groupRowInProgress(a) && !groupRowInProgress(b)) return -1;
    if (!groupRowInProgress(a) && groupRowInProgress(b)) return 1;
    const ta = a.last_bulk_export_at ? new Date(a.last_bulk_export_at).getTime() : 0;
    const tb = b.last_bulk_export_at ? new Date(b.last_bulk_export_at).getTime() : 0;
    if (!ta && tb) return -1;
    if (ta && !tb) return 1;
    return ta - tb;
  });
  return list;
}

function isBulkJobNotFoundError(err) {
  return err?.code === 'BULK_JOB_NOT_FOUND';
}

function isBulkPollInProgressError(err) {
  return err?.code === 'BULK_POLL_IN_PROGRESS';
}

/** FHIR bulk status manifest: `error` is an array; empty array means success. */
function bulkExportStatusHasErrors(body) {
  const errors = Array.isArray(body?.error) ? body.error : [];
  return errors.length > 0;
}

/**
 * Kick off Group/$export (async). Returns Content-Location URL for status polling.
 */
async function kickoffGroupExport(connection, ecwGroupId, { exportSinceIso } = {}) {
  const base = (connection.fhir_base_url || '').replace(/\/$/, '');
  const gid = groupResourceId(ecwGroupId || connection.ecw_group_id);
  if (!base || !gid) {
    throw Object.assign(new Error('FHIR base URL and eCW Group ID are required for bulk export'), {
      statusCode: 400,
    });
  }

  const params = new URLSearchParams({ _type: 'Patient,Encounter,Practitioner' });
  const since = String(exportSinceIso || '').trim();
  if (since) {
    params.set('_since', since);
  }

  const path = `Group/${encodeURIComponent(gid)}/$export?${params.toString()}`;
  const res = await ecwService.fhirRequest(connection, path, {
    method: 'GET',
    headers: {
      Prefer: 'respond-async',
      Accept: 'application/fhir+json',
    },
    returnResponse: true,
  });

  if (res.status === 202) {
    const contentLocation = res.headers.get('content-location') || res.headers.get('Content-Location');
    if (!contentLocation) {
      const bodyText = await res.text().catch(() => '');
      logBulkExportKickoffResponse(connection, path, res, bodyText, 'missing_content_location');
      throw new Error(
        bulkKickoffErrorMessage(res, bodyText, 'Bulk export accepted but Content-Location header missing'),
      );
    }
    return contentLocation.trim();
  }

  if (res.status >= 200 && res.status < 300) {
    const bodyText = await res.text().catch(() => '');
    let data = {};
    try {
      data = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      logBulkExportKickoffResponse(connection, path, res, bodyText, 'sync_non_json');
      throw new Error(
        bulkKickoffErrorMessage(res, bodyText, 'Unexpected synchronous bulk export response'),
      );
    }
    if (data.output) return { immediate: true, body: data };
    if (isBulkExportInProgressOutcome(data)) {
      const statusUrl = extractStatusUrlFromHeaders(res);
      logBulkExportKickoffResponse(connection, path, res, bodyText, 'export_already_in_progress');
      return { inProgress: true, statusUrl };
    }
    logBulkExportKickoffResponse(connection, path, res, bodyText, 'sync_unexpected_shape');
    throw new Error(
      bulkKickoffErrorMessage(res, bodyText, 'Unexpected synchronous bulk export response'),
    );
  }

  const errText = await res.text().catch(() => '');
  logBulkExportKickoffResponse(connection, path, res, errText, 'kickoff_failed');
  let msg = res.statusText || 'Bulk export kickoff failed';
  try {
    const parsed = JSON.parse(errText);
    msg = parsed.issue?.[0]?.diagnostics || parsed.message || msg;
  } catch {
    if (errText) msg = errText.slice(0, 500);
  }
  throw new Error(truncateText(`${msg} (HTTP ${res.status})`, 2000));
}

async function pollExportJob(connection, statusUrl) {
  for (let attempt = 0; attempt < EXPORT_POLL_MAX_ATTEMPTS; attempt += 1) {
    const res = await ecwService.fhirRequest(connection, statusUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      returnResponse: true,
    });

    if (res.status === 202) {
      await sleep(EXPORT_POLL_MS);
      continue;
    }

    if (res.status >= 200 && res.status < 300) {
      const body = await res.json().catch(() => ({}));
      if (bulkExportStatusHasErrors(body)) {
        const errors = Array.isArray(body.error) ? body.error : [];
        throw new Error(errors[0]?.message || 'Bulk export job failed');
      }
      return body;
    }

    if (res.status === 404 || res.status === 410) {
      throw Object.assign(new Error('Bulk export job not found'), { code: 'BULK_JOB_NOT_FOUND' });
    }

    const errText = await res.text().catch(() => '');
    throw new Error(errText.slice(0, 500) || `Export status poll failed (${res.status})`);
  }
  throw Object.assign(new Error('Bulk export job timed out'), { code: 'BULK_POLL_IN_PROGRESS' });
}

async function downloadExportOutputs(connection, exportResult) {
  const outputs = Array.isArray(exportResult?.output) ? exportResult.output : [];
  const resources = [];

  for (const item of outputs) {
    const url = item?.url;
    if (!url) continue;
    const res = await ecwService.fhirRequest(connection, url, {
      method: 'GET',
      headers: { Accept: 'application/fhir+json, application/ndjson, */*' },
      returnResponse: true,
    });
    if (!res.ok) {
      console.warn('[ECW] Bulk download failed:', url, res.status);
      continue;
    }
    const text = await res.text();
    resources.push(...parseNdjson(text));
  }

  return resources;
}

/**
 * Ingest window: initial = last N days by encounter visit time; incremental = last success − overlap.
 * Export _since (when enabled) uses the same anchor (FHIR resource lastUpdated — ingest is authoritative).
 */
function resolveBulkIngestContext(groupRow, now = new Date()) {
  const lookbackDays = bulkLookbackDays();
  const overlapMs = bulkOverlapMs();
  const last = groupRow?.last_bulk_export_at ? new Date(groupRow.last_bulk_export_at) : null;
  const hasLast = last && !Number.isNaN(last.getTime());

  if (hasLast) {
    const incrementalSince = new Date(last.getTime() - overlapMs);
    const exportSinceIso = bulkExportSinceEnabled() ? incrementalSince.toISOString() : null;
    return {
      mode: 'incremental',
      lookbackStart: incrementalSince,
      lookbackEnd: now,
      incrementalSince,
      exportSinceIso,
      lookbackDays,
    };
  }

  const lookbackStart = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);
  const exportSinceIso = bulkExportSinceEnabled() ? lookbackStart.toISOString() : null;
  return {
    mode: 'initial',
    lookbackStart,
    lookbackEnd: now,
    incrementalSince: lookbackStart,
    exportSinceIso,
    lookbackDays,
  };
}

async function collectNeededPatientIdsFromOutputs(connection, outputs, bulkContext) {
  const needed = new Set();
  const encounterFiles = outputs.filter((item) => manifestResourceType(item) === 'Encounter');
  for (const item of encounterFiles) {
    const url = item?.url;
    if (!url) continue;
    const res = await fetchBulkOutputResponse(connection, url);
    if (!res.ok) {
      console.warn('[ECW] Bulk encounter scan failed:', url, res.status);
      continue;
    }
    await streamNdjsonFromResponse(res, async (resource) => {
      if (resource?.resourceType !== 'Encounter') return;
      if (!shouldProcessBulkEncounter(resource, bulkContext)) return;
      const pid = patientIdFromEncounter(resource);
      if (pid) needed.add(pid);
    });
  }
  return needed;
}

function createBulkRunStats() {
  return {
    processed: 0,
    duplicates: 0,
    skipped: 0,
    upcoming: 0,
    encountersScanned: 0,
    patientFetches: 0,
    practitionerTagRefs: [],
  };
}

async function resolvePatientForEncounter(
  encounter,
  patientsById,
  connection,
  { onDemandPatients = false, patientCache = null, stats = null } = {},
) {
  const patientId = patientIdFromEncounter(encounter);
  let patient = patientId ? patientsById.get(patientId) : null;
  if (!patient && patientId && patientCache) {
    patient = patientCache.get(patientId);
  }
  if (!patient && patientId && connection) {
    try {
      const fetched = await ecwService.fetchPatient(connection, patientId);
      if (stats) stats.patientFetches += 1;
      patient = onDemandPatients ? (patientResourceLite(fetched) || fetched) : fetched;
      if (patient && patientCache) {
        patientCache.set(patientId, patient);
      }
    } catch (err) {
      console.warn(`[ECW] Bulk Patient fetch failed ${patientId}:`, err.message);
    }
  }
  return patient;
}

function recordPractitionerTagRef(encounter, practitionersById, practitionerTagRefs) {
  if (!isFinishedEncounter(encounter) || !encounter.id) return;
  const name = practitionerNameFromMap(practitionersById, encounter);
  if (!name) return;
  const atRaw = encounter.period?.end || encounter.period?.start;
  const at = atRaw ? new Date(atRaw).getTime() : 0;
  practitionerTagRefs.push({
    externalId: `ecw:encounter:${encounter.id}`,
    name,
    at: Number.isNaN(at) ? 0 : at,
  });
}

async function processBulkEncounterLine(
  tenantId,
  connection,
  encounter,
  {
    patientsById,
    practitionersById,
    bulkContext,
    stats,
    onDemandPatients = false,
    patientCache = null,
  },
) {
  stats.encountersScanned += 1;

  if (!shouldProcessBulkEncounter(encounter, bulkContext)) {
    stats.skipped += 1;
    return;
  }

  if (isCancelledEncounter(encounter)) {
    try {
      await cancelEcwEncounterAppointment(tenantId, encounter);
    } catch (err) {
      console.error(`[ECW] Bulk cancel failed tenant=${tenantId} encounter=${encounter.id}:`, err.message);
    }
    return;
  }

  if (isUpcomingEncounter(encounter)) {
    try {
      const patient = await resolvePatientForEncounter(encounter, patientsById, connection, {
        onDemandPatients,
        patientCache,
        stats,
      });
      const result = await processEcwUpcomingEncounter(tenantId, encounter, patient);
      if (result.skipped) stats.skipped += 1;
      else stats.upcoming += 1;
    } catch (err) {
      console.error(`[ECW] Bulk upcoming failed tenant=${tenantId} encounter=${encounter.id}:`, err.message);
      stats.skipped += 1;
    }
    return;
  }

  if (!isFinishedEncounter(encounter)) {
    stats.skipped += 1;
    return;
  }

  try {
    const patient = await resolvePatientForEncounter(encounter, patientsById, connection, {
      onDemandPatients,
      patientCache,
      stats,
    });
    const result = await processEcwEncounterCheckout(tenantId, encounter, patient, {
      practitionerFromExport: true,
      practitionerName: practitionerNameFromMap(practitionersById, encounter),
    });
    if (result.duplicate) {
      stats.duplicates += 1;
      recordPractitionerTagRef(encounter, practitionersById, stats.practitionerTagRefs);
    } else if (result.skipped) {
      stats.skipped += 1;
      recordPractitionerTagRef(encounter, practitionersById, stats.practitionerTagRefs);
    } else {
      stats.processed += 1;
    }
  } catch (err) {
    console.error(`[ECW] Bulk checkout failed tenant=${tenantId} encounter=${encounter.id}:`, err.message);
    stats.skipped += 1;
  }
}

async function finalizeBulkRunStats(tenantId, stats, patientsById, practitionersById) {
  let practitionersTagged = 0;
  try {
    practitionersTagged = await applyExportPractitionerTagRefs(tenantId, stats.practitionerTagRefs);
  } catch (err) {
    console.error(`[ECW] Bulk practitioner tags failed tenant=${tenantId}:`, err.message);
  }

  return {
    processed: stats.processed,
    duplicates: stats.duplicates,
    skipped: stats.skipped,
    upcoming: stats.upcoming,
    practitionersTagged,
    scanned: stats.encountersScanned,
    patientFetches: stats.patientFetches || 0,
    patients: patientsById.size,
    practitioners: practitionersById.size,
  };
}

function ingestBulkResource(resource, patientsById, practitionersById, ingestOptions = {}) {
  const {
    onDemandPatients = false,
    streamSlimResources = false,
    neededPatientIds = null,
  } = ingestOptions;
  if (!resource?.resourceType) return 'skip';
  if (resource.resourceType === 'Patient' && resource.id) {
    if (onDemandPatients) return 'skip';
    if (neededPatientIds && !neededPatientIds.has(resource.id)) return 'skip';
    patientsById.set(
      resource.id,
      streamSlimResources ? (patientResourceLite(resource) || resource) : resource,
    );
    return 'patient';
  }
  if (resource.resourceType === 'Practitioner' && resource.id) {
    if (streamSlimResources) {
      const name = pickPractitionerName(resource);
      if (name) practitionersById.set(resource.id, name);
    } else {
      practitionersById.set(resource.id, resource);
    }
    return 'practitioner';
  }
  if (resource.resourceType === 'Encounter') return 'encounter';
  return 'skip';
}

/** Stream manifest output URLs; avoid loading full NDJSON files into memory. */
async function streamBulkExportOutputs(connection, exportResult, tenantId, bulkContext) {
  const onDemandPatients = bulkOnDemandPatients();
  const streamSlimResources = true;
  const patientCache = onDemandPatients ? new LruPatientCache(bulkPatientCacheSize()) : null;
  const outputs = filterManifestOutputsForBulk(exportResult?.output, {
    skipPatientFiles: onDemandPatients,
  });
  let neededPatientIds = null;
  if (!onDemandPatients && bulkSelectivePatients() && outputs.length) {
    neededPatientIds = await collectNeededPatientIdsFromOutputs(connection, outputs, bulkContext);
    console.log(
      `[ECW] bulk tenant=${tenantId} selectivePatients=true needed=${neededPatientIds.size}`
      + ` mode=${bulkContext?.mode} lookbackDays=${bulkContext?.lookbackDays ?? 'n/a'}`,
    );
  }
  const ingestOptions = { onDemandPatients, streamSlimResources, neededPatientIds };
  const patientsById = new Map();
  const practitionersById = new Map();
  const stats = createBulkRunStats();

  for (const item of outputs) {
    const url = item?.url;
    if (!url) continue;
    const res = await fetchBulkOutputResponse(connection, url);
    if (!res.ok) {
      console.warn('[ECW] Bulk download failed:', url, res.status);
      continue;
    }

    await streamNdjsonFromResponse(res, async (resource) => {
      const kind = ingestBulkResource(resource, patientsById, practitionersById, ingestOptions);
      if (kind === 'encounter') {
        await processBulkEncounterLine(tenantId, connection, resource, {
          patientsById,
          practitionersById,
          bulkContext,
          stats,
          onDemandPatients,
          patientCache,
        });
      }
    });
  }

  const summary = await finalizeBulkRunStats(tenantId, stats, patientsById, practitionersById);
  if (onDemandPatients) {
    console.log(
      `[ECW] bulk tenant=${tenantId} onDemandPatients=true patientFetches=${summary.patientFetches}`
      + ` cacheSize=${patientCache?.size() ?? 0}`,
    );
  }
  return summary;
}

async function processBulkResources(tenantId, connection, resources, bulkContext) {
  const patientsById = new Map();
  const practitionersById = new Map();
  const stats = createBulkRunStats();

  for (const r of resources) {
    const kind = ingestBulkResource(r, patientsById, practitionersById);
    if (kind === 'encounter') {
      await processBulkEncounterLine(tenantId, connection, r, {
        patientsById,
        practitionersById,
        bulkContext,
        stats,
      });
    }
  }

  return finalizeBulkRunStats(tenantId, stats, patientsById, practitionersById);
}

async function completeBulkExportRun(tenantId, connection, groupRow, exportResult, bulkContext) {
  let summary;
  try {
    if (useLegacyBulkDownload()) {
      const resources = await downloadExportOutputs(connection, exportResult);
      summary = await processBulkResources(tenantId, connection, resources, bulkContext);
    } else {
      summary = await streamBulkExportOutputs(connection, exportResult, tenantId, bulkContext);
    }
  } catch (err) {
    await ecwService.updateBulkExportCursor(groupRow.id, { error: err.message });
    throw err;
  }
  await ecwService.clearBulkExportJob(groupRow.id);
  await ecwService.updateBulkExportCursor(groupRow.id, { lastExportAt: new Date() });
  return {
    tenantId,
    ecwGroupId: groupRow.ecw_group_id,
    ...summary,
  };
}

async function pollAndCompleteBulkExport(tenantId, connection, groupRow, statusUrl, bulkContext) {
  const exportResult = await pollExportJob(connection, statusUrl);
  return completeBulkExportRun(tenantId, connection, groupRow, exportResult, bulkContext);
}

async function resumeStoredBulkExport(connection, groupRow, bulkContext) {
  const tenantId = connection.tenant_id;
  const statusUrl = storedBulkStatusUrlForGroup(groupRow);
  if (!statusUrl) return null;

  try {
    console.log(
      `[ECW] bulk tenant=${tenantId} group=${groupRow.ecw_group_id} resuming export job`,
    );
    return await pollAndCompleteBulkExport(tenantId, connection, groupRow, statusUrl, bulkContext);
  } catch (err) {
    if (isBulkJobNotFoundError(err)) {
      console.warn(
        `[ECW] bulk tenant=${tenantId} group=${groupRow.ecw_group_id} stored export job not found — clearing`,
      );
      await ecwService.clearBulkExportJob(groupRow.id);
      return null;
    }
    if (isBulkPollInProgressError(err)) {
      console.log(
        `[ECW] bulk tenant=${tenantId} group=${groupRow.ecw_group_id} export still in progress (will resume next cycle)`,
      );
      await ecwService.updateBulkExportCursor(groupRow.id, { clearPollError: true });
      return { tenantId, ecwGroupId: groupRow.ecw_group_id, skipped: 'bulk_job_in_progress' };
    }
    await ecwService.updateBulkExportCursor(groupRow.id, { error: err.message });
    throw err;
  }
}

async function runBulkExportForOneGroup(connection, groupRow) {
  const tenantId = connection.tenant_id;
  const bulkContext = resolveBulkIngestContext(groupRow);
  console.log(
    `[ECW] bulk tenant=${connection.tenant_id} group=${groupRow.ecw_group_id}`
    + ` syncMode=${bulkContext.mode} exportSince=${bulkContext.exportSinceIso || 'none'}`,
  );

  const resumed = await resumeStoredBulkExport(connection, groupRow, bulkContext);
  if (resumed) return resumed;

  let kickoff;
  try {
    kickoff = await kickoffGroupExport(connection, groupRow.ecw_group_id, {
      exportSinceIso: bulkContext.exportSinceIso,
    });
  } catch (err) {
    await ecwService.updateBulkExportCursor(groupRow.id, { error: err.message });
    throw err;
  }

  if (kickoff?.inProgress) {
    const statusUrl = kickoff.statusUrl || storedBulkStatusUrlForGroup(groupRow);
    if (!statusUrl) {
      console.warn(
        `[ECW] bulk tenant=${tenantId} group=${groupRow.ecw_group_id} eCW reports export in progress but no status URL — waiting`,
      );
      await ecwService.updateBulkExportCursor(groupRow.id, { clearPollError: true });
      return { tenantId, ecwGroupId: groupRow.ecw_group_id, skipped: 'bulk_duplicate_no_status_url' };
    }
    await ecwService.setBulkExportJob(groupRow.id, { statusUrl });
    try {
      return await pollAndCompleteBulkExport(tenantId, connection, groupRow, statusUrl, bulkContext);
    } catch (err) {
      if (isBulkPollInProgressError(err)) {
        await ecwService.updateBulkExportCursor(groupRow.id, { clearPollError: true });
        return { tenantId, ecwGroupId: groupRow.ecw_group_id, skipped: 'bulk_job_in_progress' };
      }
      await ecwService.updateBulkExportCursor(groupRow.id, { error: err.message });
      throw err;
    }
  }

  let exportResult;
  try {
    if (kickoff.immediate) {
      exportResult = kickoff.body;
    } else {
      const statusUrl = typeof kickoff === 'string' ? kickoff : kickoff.statusUrl;
      await ecwService.setBulkExportJob(groupRow.id, { statusUrl });
      exportResult = await pollExportJob(connection, statusUrl);
    }
  } catch (err) {
    if (isBulkPollInProgressError(err)) {
      await ecwService.updateBulkExportCursor(groupRow.id, { clearPollError: true });
      return { tenantId, ecwGroupId: groupRow.ecw_group_id, skipped: 'bulk_job_in_progress' };
    }
    await ecwService.updateBulkExportCursor(groupRow.id, { error: err.message });
    throw err;
  }

  return completeBulkExportRun(tenantId, connection, groupRow, exportResult, bulkContext);
}

async function runBulkExportForConnection(connection) {
  const tenantId = connection.tenant_id;
  if (!connection.ecw_checkout_automations) {
    return { tenantId, skipped: 'ecw_checkout_automations_off' };
  }
  if (connection.connection_mode !== 'bulk') {
    return { tenantId, skipped: 'not_bulk_connection' };
  }

  const groups = connection.ecw_groups?.length
    ? connection.ecw_groups
    : await ecwService.getBulkGroupsForConnection(connection);
  if (!groups.length) {
    return { tenantId, skipped: 'not_bulk_connection' };
  }

  const ordered = sortGroupsForExport(groups);
  let lastResult = { tenantId, skipped: 'no_groups' };

  for (const groupRow of ordered) {
    lastResult = await runBulkExportForOneGroup(connection, groupRow);

    const stopSkips = new Set([
      'bulk_job_in_progress',
      'bulk_duplicate_no_status_url',
    ]);
    if (lastResult.skipped && stopSkips.has(lastResult.skipped)) {
      break;
    }
    if (lastResult.skipped) {
      continue;
    }
  }

  return lastResult;
}

function bulkExportIntervalMs() {
  return Math.max(
    60_000,
    parseInt(process.env.ECW_BULK_EXPORT_INTERVAL_MS, 10) || DEFAULT_BULK_INTERVAL_MS,
  );
}

module.exports = {
  runBulkExportForConnection,
  kickoffGroupExport,
  pollExportJob,
  parseNdjson,
  parseNdjsonLine,
  sortManifestOutputs,
  filterManifestOutputsForBulk,
  bulkOnDemandPatients,
  patientResourceLite,
  ingestBulkResource,
  streamNdjsonFromResponse,
  streamBulkExportOutputs,
  processBulkResources,
  bulkExportIntervalMs,
  resolveBulkIngestContext,
  bulkLookbackDays,

  groupResourceId,
  summarizeBulkKickoffBody,
  truncateText,
  isBulkExportInProgressOutcome,
  extractStatusUrlFromHeaders,
  bulkExportStatusHasErrors,
};
