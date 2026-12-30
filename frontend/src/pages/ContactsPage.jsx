import { useState, useEffect, useRef } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { isSimpleMode } from '../utils/uiMode';
import { LAST_VISIT_OPTIONS } from '../utils/lastVisitFilter';
import ShopmonkeyDeferredPanel from '../components/ShopmonkeyDeferredPanel';
import CompactPagination from '../components/CompactPagination';

/** Bay Area Heart eCW tenant. Farmartist is matched by name until an id is confirmed. */
const VISIT_SCHEDULE_TENANT_IDS = new Set([
  '04acaef1-89cd-4b2e-8409-f10da5bdabb0',
]);

function showsVisitScheduleColumns(tenant) {
  if (!tenant) return false;
  if (VISIT_SCHEDULE_TENANT_IDS.has(tenant.id)) return true;
  const name = String(tenant.name || '').replace(/\s+/g, ' ').trim();
  return /bay area heart/i.test(name)
    || /bay area.*health/i.test(name)
    || /farm\s*artist/i.test(name);
}

function isBayAreaHeartTenantOnly(tenant) {
  if (!tenant) return false;
  if (VISIT_SCHEDULE_TENANT_IDS.has(tenant.id)) return true;
  const name = String(tenant.name || '').replace(/\s+/g, ' ').trim();
  return /bay area heart/i.test(name) || /bay area.*health/i.test(name);
}

/** eCW auto-tags use `service:` / `provider:` prefixes; show the label only in the list. */
function formatContactTagLabel(tag) {
  const s = String(tag || '');
  if (s.startsWith('service:')) return s.slice('service:'.length) || s;
  if (s.startsWith('provider:')) return s.slice('provider:'.length) || s;
  return s;
}

function contactPractitionerName(contact) {
  const tag = (contact?.tags || []).find((t) => String(t).startsWith('provider:'));
  if (!tag) return '';
  return String(tag).slice('provider:'.length).trim();
}

export default function ContactsPage() {
  const { tenant } = useAuth();
  const simple = isSimpleMode(tenant);
  const visitSchedule = showsVisitScheduleColumns(tenant);
  const [contacts, setContacts] = useState([]);
  const [stats, setStats] = useState({});
  const [pagination, setPagination] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [providerFilters, setProviderFilters] = useState([]);
  const [lastVisitFilter, setLastVisitFilter] = useState('');
  const [visitFromDate, setVisitFromDate] = useState('');
  const [visitToDate, setVisitToDate] = useState('');
  const [tagOptions, setTagOptions] = useState([]);
  const [showImport, setShowImport] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editingContact, setEditingContact] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const appendContactFilterParams = (params, overrides = {}) => {
    const q = overrides.search !== undefined ? overrides.search : search;
    const tag = overrides.tag !== undefined ? overrides.tag : tagFilter;
    const lastVisit = overrides.lastVisit !== undefined ? overrides.lastVisit : lastVisitFilter;
    const from = overrides.visitFrom !== undefined ? overrides.visitFrom : visitFromDate;
    const to = overrides.visitTo !== undefined ? overrides.visitTo : visitToDate;
    const providers = overrides.providers !== undefined ? overrides.providers : providerFilters;
    if (q) params.set('search', q);
    if (tag) params.set('tag', tag);
    if (visitSchedule) {
      providers.forEach((name) => params.append('provider', name));
    }
    if (lastVisit) params.set('lastVisit', lastVisit);
    if (lastVisit && lastVisit !== 'none') {
      params.set('sortBy', 'last_visit_at');
    }
    if (visitSchedule) {
      if (from) params.set('visitFrom', from);
      if (to) params.set('visitTo', to);
    }
  };

  const buildContactListParams = (page = 1, overrides = {}) => {
    const params = new URLSearchParams({ page, limit: 25 });
    appendContactFilterParams(params, overrides);
    return params;
  };

  const buildContactStatsQuery = (overrides = {}) => {
    const params = new URLSearchParams();
    appendContactFilterParams(params, overrides);
    params.delete('sortBy');
    return params.toString();
  };

  const buildContactExportQuery = () => {
    const params = buildContactListParams(1);
    params.delete('page');
    params.delete('limit');
    return params.toString();
  };

  const loadContacts = async (page = 1, overrides = {}) => {
    setLoading(true);
    try {
      const params = buildContactListParams(page, overrides);
      const statsQuery = buildContactStatsQuery(overrides);
      const statsPath = statsQuery ? `/contacts/stats?${statsQuery}` : '/contacts/stats';
      const [data, statsData] = await Promise.all([
        api.get(`/contacts?${params}`),
        api.get(statsPath),
      ]);
      setContacts(data.contacts);
      setPagination(data.pagination);
      setStats(statsData);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const d = await api.get('/contacts/tags');
        setTagOptions(d.tags || []);
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);

  useEffect(() => { loadContacts(); }, []);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [contacts]);

  const handleSearch = (e) => {
    e.preventDefault();
    loadContacts(1);
  };

  const toggleProviderFilter = (name) => {
    setProviderFilters((prev) => {
      if (prev.includes(name)) return prev.filter((p) => p !== name);
      return [...prev, name].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    });
  };

  const clearProviderFilters = () => setProviderFilters([]);

  const providerOptions = visitSchedule
    ? [...new Set(
      tagOptions
        .filter((t) => String(t).startsWith('provider:'))
        .map((t) => String(t).slice('provider:'.length).trim())
        .filter(Boolean),
    )].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    : [];

  const clearFilters = () => {
    setSearch('');
    setTagFilter('');
    setProviderFilters([]);
    setLastVisitFilter('');
    setVisitFromDate('');
    setVisitToDate('');
    setLoading(true);
    const params = new URLSearchParams({ page: 1, limit: 25 });
    Promise.all([
      api.get(`/contacts?${params}`),
      api.get('/contacts/stats'),
    ])
      .then(([data, statsData]) => {
        setContacts(data.contacts);
        setPagination(data.pagination);
        setStats(statsData);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  const hasActiveFilters = search || tagFilter || providerFilters.length > 0 || lastVisitFilter || visitFromDate || visitToDate;

  const providerFilterLabel = (() => {
    if (providerFilters.length === 0) return 'All providers';
    if (providerFilters.length === 1) return providerFilters[0];
    return `${providerFilters.length} providers`;
  })();

  const formatDate = (d) =>
    d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

  const pageIds = contacts.map((c) => c.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const somePageSelected = pageIds.some((id) => selectedIds.has(id));

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pageIds.forEach((id) => next.delete(id));
      } else {
        pageIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleExportFiltered = async () => {
    setExporting(true);
    try {
      const query = buildContactExportQuery();
      await api.download(`/contacts/export?${query}`);
    } catch (err) {
      alert(err.message || 'Could not export contacts.');
    } finally {
      setExporting(false);
    }
  };

  const handleBulkDelete = async () => {
    const count = selectedIds.size;
    if (count === 0) return;
    if (!confirm(
      `Delete ${count} contact${count === 1 ? '' : 's'}? This removes their appointments and scheduled automations. Message history is kept but unlinked. This cannot be undone.`,
    )) {
      return;
    }

    setBulkDeleting(true);
    try {
      await api.post('/contacts/bulk-delete', { ids: [...selectedIds] });
      setSelectedIds(new Set());
      await loadContacts(pagination.page || 1);
    } catch (err) {
      alert(err.message || 'Could not delete contacts.');
    } finally {
      setBulkDeleting(false);
    }
  };

  return (
    <div className="contacts-page">
      <div className="page-header">
        <div>
          <h1>{simple ? 'Clients' : 'Contacts'}</h1>
          <p className="page-subtitle">
            {simple
              ? 'Your customer list — import, edit, and message from here'
              : 'Manage your customer list for re-engagement campaigns'}
          </p>
        </div>
        <div className="header-actions">
          <button className="btn btn-secondary" onClick={() => setShowImport(true)}>
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
            Import CSV
          </button>
          <button className="btn btn-primary" onClick={() => setShowAdd(true)}>
            + Add Contact
          </button>
        </div>
      </div>

      <div className="stats-row">
        <div className="mini-stat">
          <span className="mini-stat-value">{stats.total || 0}</span>
          <span className="mini-stat-label">
            {stats.filtered ? 'Matching filters' : 'Total Contacts'}
          </span>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-value">{stats.active || 0}</span>
          <span className="mini-stat-label">{stats.filtered ? 'Active (in view)' : 'Active'}</span>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-value">{stats.unsubscribed || 0}</span>
          <span className="mini-stat-label">
            {stats.filtered ? 'Unsubscribed (in view)' : 'Unsubscribed'}
          </span>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-value">{stats.added_this_week || 0}</span>
          <span className="mini-stat-label">
            {stats.filtered ? 'Added this week (in view)' : 'Added This Week'}
          </span>
        </div>
      </div>

      <div className="card">
        <form className="search-bar contacts-filter-bar" onSubmit={handleSearch}>
          <input
            type="text"
            placeholder="Search by name, phone, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="search-input"
          />
          <select
            className="filter-select"
            value={tagFilter}
            onChange={(e) => {
              const value = e.target.value;
              setTagFilter(value);
              loadContacts(1, { tag: value });
            }}
            aria-label="Filter by tag"
          >
            <option value="">All tags</option>
            {tagOptions.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <select
            className="filter-select"
            value={lastVisitFilter}
            onChange={(e) => {
              const value = e.target.value;
              setLastVisitFilter(value);
              loadContacts(1, { lastVisit: value });
            }}
            aria-label="Filter by last visit"
          >
            {LAST_VISIT_OPTIONS.map((opt) => (
              <option key={opt.value || 'any'} value={opt.value}>{opt.label}</option>
            ))}
          </select>
          {visitSchedule && providerOptions.length > 0 && (
            <details className="provider-filter-dropdown">
              <summary className="filter-select provider-filter-trigger" aria-label="Filter by provider">
                {providerFilterLabel}
              </summary>
              <div className="provider-filter-panel" role="group" aria-label="Providers">
                {providerFilters.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost provider-filter-clear"
                    onClick={clearProviderFilters}
                  >
                    Clear providers
                  </button>
                )}
                <div className="provider-filter-options">
                  {providerOptions.map((name) => {
                    const selected = providerFilters.includes(name);
                    return (
                      <label
                        key={name}
                        className={`campaign-tag-option ${selected ? 'selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleProviderFilter(name)}
                        />
                        {name}
                      </label>
                    );
                  })}
                </div>
              </div>
            </details>
          )}
          {visitSchedule && (
            <>
              <input
                type="date"
                className="filter-select"
                value={visitFromDate}
                onChange={(e) => setVisitFromDate(e.target.value)}
                aria-label="Visits from"
              />
              <input
                type="date"
                className="filter-select"
                value={visitToDate}
                onChange={(e) => setVisitToDate(e.target.value)}
                aria-label="Visits to"
              />
            </>
          )}
          <button type="submit" className="btn btn-secondary btn-sm">Apply</button>
          {hasActiveFilters && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleExportFiltered}
                disabled={exporting}
              >
                {exporting ? 'Exporting…' : 'Export contacts'}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={clearFilters}>
                Clear
              </button>
            </>
          )}
        </form>

        {selectedIds.size > 0 && (
          <div className="contacts-bulk-bar">
            <span>{selectedIds.size} selected on this page</span>
            <div className="contacts-bulk-actions">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setSelectedIds(new Set())}
                disabled={bulkDeleting}
              >
                Clear
              </button>
              <button
                type="button"
                className="btn-sm btn-danger-sm"
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
              >
                {bulkDeleting ? 'Deleting…' : `Delete selected (${selectedIds.size})`}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="page-loader">Loading contacts...</div>
        ) : contacts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <svg width="48" height="48" fill="none" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round"/><circle cx="9" cy="7" r="4" stroke="#94a3b8" strokeWidth="1.5"/></svg>
            </div>
            {hasActiveFilters ? (
              <>
                <p>No contacts match your filters</p>
                <p className="muted">Try clearing filters or widening the date range and last-visit criteria.</p>
                <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            ) : (
              <>
                <p>No contacts yet</p>
                <p className="muted">Import a CSV file or add contacts manually to get started</p>
              </>
            )}
          </div>
        ) : (
          <>
            <table className="leads-table">
              <thead>
                <tr>
                  <th className="col-checkbox">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !allPageSelected && somePageSelected;
                      }}
                      onChange={toggleSelectAllPage}
                    />
                  </th>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>{visitSchedule ? 'Provider' : 'Email'}</th>
                  {visitSchedule ? (
                    <>
                      <th>Last visit</th>
                      <th>Next visit</th>
                    </>
                  ) : (
                    <>
                      <th>Birthday</th>
                      <th>Last visit</th>
                    </>
                  )}
                  <th>Tags</th>
                  <th>Source</th>
                  <th>Added</th>
                  <th style={{ width: '5.5rem' }}> </th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className={selectedIds.has(c.id) ? 'row-selected' : ''}>
                    <td className="col-checkbox">
                      <input
                        type="checkbox"
                        aria-label={`Select ${c.firstName || c.phone}`}
                        checked={selectedIds.has(c.id)}
                        onChange={() => toggleSelect(c.id)}
                      />
                    </td>
                    <td className="contact-name">
                      {c.firstName || ''} {c.lastName || ''}
                      {c.unsubscribed && <span className="badge-unsub">Opted out</span>}
                    </td>
                    <td className="mono">{c.phone}</td>
                    <td className={visitSchedule ? 'muted' : undefined}>
                      {visitSchedule ? (contactPractitionerName(c) || '—') : (c.email || '—')}
                    </td>
                    {visitSchedule ? (
                      <>
                        <td className="muted">{c.lastVisitAt ? formatDate(c.lastVisitAt) : '—'}</td>
                        <td className="muted">{c.nextVisitAt ? formatDate(c.nextVisitAt) : '—'}</td>
                      </>
                    ) : (
                      <>
                        <td className="muted">{c.dateOfBirth ? formatDate(c.dateOfBirth) : '—'}</td>
                        <td className="muted">{c.lastVisitAt ? formatDate(c.lastVisitAt) : '—'}</td>
                      </>
                    )}
                    <td>
                      <div className="tag-list">
                        {(c.tags || []).map((t, i) => (
                          <span key={i} className="tag-chip" title={t}>{formatContactTagLabel(t)}</span>
                        ))}
                      </div>
                    </td>
                    <td className="muted">{c.source}</td>
                    <td className="muted">{formatDate(c.createdAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setEditingContact(c)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <CompactPagination
              page={pagination.page || 1}
              totalPages={pagination.totalPages || 1}
              total={pagination.total ?? 0}
              limit={pagination.limit || 25}
              onPageChange={loadContacts}
            />
          </>
        )}
      </div>

      {showImport && (
        <ImportModal onClose={() => setShowImport(false)} onSuccess={() => { setShowImport(false); loadContacts(); }} />
      )}

      {showAdd && (
        <AddContactModal onClose={() => setShowAdd(false)} onSuccess={() => { setShowAdd(false); loadContacts(); }} />
      )}

      {editingContact && (
        <EditContactModal
          contact={editingContact}
          onClose={() => setEditingContact(null)}
          onSuccess={() => {
            setEditingContact(null);
            loadContacts(pagination.page || 1);
          }}
        />
      )}
    </div>
  );
}

function ImportModal({ onClose, onSuccess }) {
  const { tenant } = useAuth();
  const bayAreaHeartImport = isBayAreaHeartTenantOnly(tenant);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef();

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.upload('/contacts/import', formData);
      setResult(res);
    } catch (err) {
      setResult({ error: err.message });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Import Contacts from CSV</h2>
          <button className="modal-close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          {!result ? (
            <>
              <p className="modal-desc">
                Upload a CSV file with your customer list. The file should have columns for:
              </p>
              <div className="csv-columns">
                <span className="csv-col required">phone</span>
                <span className="csv-col">first_name</span>
                <span className="csv-col">last_name</span>
                {bayAreaHeartImport ? <span className="csv-col">patient</span> : null}
                <span className="csv-col">email</span>
                <span className="csv-col">date_of_birth</span>
                <span className="csv-col">last_visit</span>
                <span className="csv-col">tags</span>
                <span className="csv-col">notes</span>
              </div>
              <p className="hint">
                Only <strong>phone</strong> is required. Duplicates are auto-merged.
                Name columns accept <strong>first name</strong>, <strong>first_name</strong>, or <strong>First Name</strong> (same for last name).
                {bayAreaHeartImport ? (
                  <>
                    {' '}You may also use a single <strong>Patient</strong> column as <strong>Last, First</strong> (clinic export).
                    Rows with <strong>Last Visit</strong> also schedule post-visit SMS when visit-list automations are enabled.
                  </>
                ) : null}
                DOB accepts <strong>date_of_birth</strong>, <strong>dob</strong>, or <strong>birthday</strong> (YYYY-MM-DD or MM/DD/YYYY).
                Last visit accepts <strong>last_visit</strong> or <strong>appointment_date</strong> (YYYY-MM-DD or MM/DD/YYYY).
              </p>

              <div className="upload-area" onClick={() => fileRef.current.click()}>
                {file ? (
                  <div className="file-selected">
                    <svg width="24" height="24" fill="none" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" stroke="currentColor" strokeWidth="2"/><polyline points="14,2 14,8 20,8" stroke="currentColor" strokeWidth="2"/></svg>
                    <span>{file.name}</span>
                  </div>
                ) : (
                  <>
                    <svg width="36" height="36" fill="none" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    <p>Click to select a CSV file</p>
                    <p className="hint">Max 5MB</p>
                  </>
                )}
                <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={(e) => setFile(e.target.files[0])} />
              </div>

              <div className="modal-actions">
                <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
                <button className="btn btn-primary" onClick={handleUpload} disabled={!file || uploading}>
                  {uploading ? 'Importing...' : 'Import Contacts'}
                </button>
              </div>
            </>
          ) : result.error ? (
            <div className="import-result error">
              <p>Import failed: {result.error}</p>
              <button className="btn btn-secondary" onClick={() => setResult(null)}>Try Again</button>
            </div>
          ) : (
            <div className="import-result success">
              <div className="result-icon">
                <svg width="48" height="48" fill="none" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="#059669" strokeWidth="2"/><path d="M8 12l3 3 5-5" stroke="#059669" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </div>
              <h3>Import Complete!</h3>
              <div className="result-stats">
                <div><strong>{result.imported}</strong> imported</div>
                <div><strong>{result.skipped}</strong> skipped</div>
                <div><strong>{result.total}</strong> total rows</div>
              </div>
              {result.visitList && !result.visitList.skipped && (
                <div className="result-stats visit-list-import-stats">
                  <p className="hint">Post-visit follow-up</p>
                  <div><strong>{result.visitList.processed}</strong> checkouts</div>
                  <div><strong>{result.visitList.jobsScheduled}</strong> SMS jobs scheduled</div>
                  <div><strong>{result.visitList.duplicates}</strong> already processed</div>
                </div>
              )}
              {result.visitList?.skipped && result.visitList.reason === 'visit_list_automations_off' && (
                <p className="hint">Visit-list automations are off — contacts imported without post-visit SMS.</p>
              )}
              {result.visitList?.skipped && result.visitList.reason === 'no_visit_list_rows' && (
                <p className="hint">{result.visitList.message}</p>
              )}
              {result.errors?.length > 0 && (
                <div className="result-errors">
                  <p>Some rows had errors:</p>
                  {result.errors.map((e, i) => (
                    <p key={i} className="error-line">{e.phone}: {e.error}</p>
                  ))}
                </div>
              )}
              <button className="btn btn-primary" onClick={onSuccess}>Done</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EditContactModal({ contact, onClose, onSuccess }) {
  const [form, setForm] = useState({
    firstName: contact.firstName || '',
    lastName: contact.lastName || '',
    email: contact.email || '',
    dateOfBirth: contact.dateOfBirth || '',
    tags: (contact.tags || []).join(', '),
    notes: contact.notes || '',
  });
  const [tagOptions, setTagOptions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const d = await api.get('/contacts/tags');
        setTagOptions(d.tags || []);
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      await api.put(`/contacts/${contact.id}`, {
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email || null,
        dateOfBirth: form.dateOfBirth || null,
        tags: form.tags ? form.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
        notes: form.notes || null,
      });
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.phone;
    if (!confirm(
      `Delete ${name}? This removes their appointments and scheduled automations. Message history is kept but unlinked. This cannot be undone.`,
    )) {
      return;
    }

    setDeleting(true);
    setError('');
    try {
      await api.delete(`/contacts/${contact.id}`);
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Edit contact</h2>
          <button type="button" className="modal-close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error">{error}</div>}
          <div className="form-group">
            <label>Phone</label>
            <input type="text" value={contact.phone} readOnly className="input-readonly" />
            <p className="hint">Phone can’t be changed (used as the unique key).</p>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>First name</label>
              <input
                type="text"
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Last name</label>
              <input
                type="text"
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              />
            </div>
          </div>
          <div className="form-group">
            <label>Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label>Date of birth</label>
            <input
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label>Tags (comma-separated)</label>
            <input
              type="text"
              list="edit-contact-tags"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
              placeholder="vip, returning, promo"
            />
            <datalist id="edit-contact-tags">
              {tagOptions.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div className="form-group">
            <label>Notes</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={3}
              placeholder="Internal notes (optional)"
            />
          </div>

          <ShopmonkeyDeferredPanel
            contactId={contact.id}
            showContact={false}
            compact
            hideWhenUnavailable
            title="Deferred service follow-ups"
            description="Work declined on a past visit — follow-up SMS scheduled from Shopmonkey."
          />

          <div className="modal-actions modal-actions-split">
            <button
              type="button"
              className="btn-sm btn-danger-sm"
              onClick={handleDelete}
              disabled={saving || deleting}
            >
              {deleting ? 'Deleting…' : 'Delete contact'}
            </button>
            <div className="modal-actions-right">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={deleting}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving || deleting}>
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AddContactModal({ onClose, onSuccess }) {
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    dateOfBirth: '',
    tags: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    if (!form.phone) { setError('Phone number is required'); return; }
    setSaving(true);
    setError('');
    try {
      await api.post('/contacts', {
        ...form,
        dateOfBirth: form.dateOfBirth || null,
        tags: form.tags ? form.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
      });
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Add Contact</h2>
          <button className="modal-close" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error">{error}</div>}
          <div className="form-row">
            <div className="form-group">
              <label>First Name</label>
              <input type="text" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Last Name</label>
              <input type="text" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            </div>
          </div>
          <div className="form-group">
            <label>Phone *</label>
            <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(555) 123-4567" />
          </div>
          <div className="form-group">
            <label>Email</label>
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Date of birth</label>
            <input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Tags (comma-separated)</label>
            <input type="text" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="vip, returning, promo" />
          </div>
          <div className="modal-actions">
            <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Add Contact'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
