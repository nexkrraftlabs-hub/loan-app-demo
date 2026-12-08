/**
 * SRS Financial Solutions — Secure Admin Console Controller
 * Enforces Supabase Auth + admin role check on every admin route.
 * Powers Dashboard KPIs, Statement Uploads & Analysis, Leads CRM, Services/Housing CMS,
 * Lending Partners, FAQs, Branding & Logo Uploads, Settings, Profile, Security & Activity Logs.
 */
(function () {
  'use strict';

  const esc = (v) => window.SRSSupabase.escapeHtml(v);
  let adminCtx = null;
  let adminTrendChart = null;
  let adminStatusChart = null;

  const ADMIN_MENU = [
    { header: 'Overview' },
    { href: 'index.html', icon: 'bi-speedometer2', label: 'Dashboard' },
    { href: 'statements.html', icon: 'bi-file-earmark-arrow-up', label: 'Statement Uploads' },
    { href: 'statement-analysis.html', icon: 'bi-bar-chart-line', label: 'Statement Analysis' },
    { href: 'leads.html', icon: 'bi-funnel', label: 'Contact Leads' },
    { href: 'applications.html', icon: 'bi-file-earmark-check', label: 'Loan Applications' },
    { header: 'Content & Services' },
    { href: 'services.html', icon: 'bi-briefcase', label: 'Financial Services' },
    { href: 'housing-loans.html', icon: 'bi-house-door', label: 'Housing Loans' },
    { href: 'partners.html', icon: 'bi-bank2', label: 'Lending Partners' },
    { href: 'faqs.html', icon: 'bi-question-circle', label: 'FAQs' },
    { header: 'Branding & System' },
    { href: 'branding.html', icon: 'bi-palette', label: 'Website Branding' },
    { href: 'settings.html', icon: 'bi-sliders', label: 'Website Settings' },
    { href: 'users.html', icon: 'bi-people', label: 'Users' },
    { header: 'Account & Audit' },
    { href: 'profile.html', icon: 'bi-person-badge', label: 'Admin Profile' },
    { href: 'security.html', icon: 'bi-shield-lock', label: 'Security' },
    { href: 'activity-logs.html', icon: 'bi-journal-text', label: 'Activity Logs' }
  ];

  document.addEventListener('DOMContentLoaded', async () => {
    if (!window.SRSSupabase || !window.SRSSupabase.isConfigured()) {
      window.location.replace('login.html');
      return;
    }

    adminCtx = await window.SRSSupabase.requireAdmin('login.html');
    if (!adminCtx) return;

    // Reveal protected admin UI only after verified admin authentication
    document.body.style.visibility = 'visible';
    renderUnifiedSidebar();
    populateAdminCard();

    const page = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
    try {
      if (page === 'index.html' || page === '') await initDashboardOverview();
      else if (page === 'statements.html') await initStatementsPage();
      else if (page === 'statement-analysis.html') await initStatementAnalysisPage();
      else if (page === 'leads.html') await initLeadsPage();
      else if (page === 'services.html' || page === 'loans.html') await initServicesPage('financial_work');
      else if (page === 'housing-loans.html') await initHousingLoansAdminPage();
      else if (page === 'partners.html') await initPartnersPage();
      else if (page === 'faqs.html') await initFaqsPage();
      else if (page === 'branding.html') await initBrandingPage();
      else if (page === 'settings.html') await initSettingsPage();
      else if (page === 'profile.html') await initProfilePage();
      else if (page === 'security.html') await initSecurityPage();
      else if (page === 'activity-logs.html') await initActivityLogsPage();
      else if (page === 'applications.html') await initApplicationsPage();
      else if (page === 'users.html') await initUsersPage();
      else if (page === 'analytics.html') await initDashboardOverview();
    } catch (err) {
      console.error('Admin page error:', err);
      showToast(err?.message || 'Error loading admin data.', 'error');
    }
  });

  function renderUnifiedSidebar() {
    const menuEl = document.querySelector('#adminSidebar .fb-dash-menu');
    if (!menuEl) return;
    const current = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
    menuEl.innerHTML = ADMIN_MENU.map(item => {
      if (item.header) return `<li class="fb-dash-menu-header mt-2">${esc(item.header)}</li>`;
      const active = current === item.href ? 'active' : '';
      return `
        <li class="fb-dash-menu-item">
          <a href="${esc(item.href)}" class="fb-dash-menu-link ${active}">
            <i class="bi ${esc(item.icon)}"></i> ${esc(item.label)}
          </a>
        </li>
      `;
    }).join('');
  }

  function populateAdminCard() {
    const card = document.querySelector('#adminSidebar .fb-dash-user-card');
    if (!card || !adminCtx) return;
    const name = adminCtx.profile?.full_name || adminCtx.user.email;
    const initials = String(name || 'AD').slice(0, 2).toUpperCase();
    const avatarHtml = adminCtx.profile?.avatar_url
      ? `<img src="${esc(adminCtx.profile.avatar_url)}" alt="${esc(name)}" class="rounded-circle object-fit-cover" style="width:38px;height:38px;">`
      : `<div class="fb-dash-avatar bg-primary">${esc(initials)}</div>`;

    card.innerHTML = `
      ${avatarHtml}
      <div class="overflow-hidden">
        <div class="fw-bold text-white small text-truncate">${esc(name)}</div>
        <small class="text-white-50 d-block text-truncate" style="font-size:0.72rem;">${esc(adminCtx.user.email)}</small>
      </div>
      <button type="button" class="btn btn-sm text-danger ms-auto p-1" title="Logout" onclick="adminLogout()">
        <i class="bi bi-box-arrow-right fs-5"></i>
      </button>
    `;
  }

  window.adminLogout = async function () {
    await window.SRSSupabase.logAdminActivity('logout', 'auth', adminCtx?.user?.id || null);
    await window.SRSSupabase.signOut();
    window.location.replace('login.html');
  };

  /* ==========================================================================
     1. DASHBOARD OVERVIEW (REAL SUPABASE METRICS)
     ========================================================================== */
  async function initDashboardOverview() {
    const sb = window.SRSSupabase.getClient();
    const [uploadsRes, leadsRes, appsRes] = await Promise.all([
      sb.from('statement_uploads').select('id, upload_code, file_name, bank_name, customer_name, analysis_status, processing_status, reconciliation_status, created_at').order('created_at', { ascending: false }),
      sb.from('contact_leads').select('id, lead_code, full_name, mobile, email, service_interested, status, created_at').order('created_at', { ascending: false }),
      sb.from('loan_applications').select('id, status, created_at')
    ]);

    const uploads = uploadsRes.data || [];
    const leads = leadsRes.data || [];
    const todayIso = new Date().toISOString().slice(0, 10);

    const todayUploads = uploads.filter(u => (u.created_at || '').slice(0, 10) === todayIso).length;
    const successAnalyses = uploads.filter(u => u.analysis_status === 'success' || u.analysis_status === 'warning').length;
    const failedAnalyses = uploads.filter(u => u.analysis_status === 'failed' || u.processing_status === 'failed').length;
    const newLeads = leads.filter(l => l.status === 'New').length;
    const housingEnquiries = leads.filter(l => /housing|property|lap/i.test(l.service_interested || '')).length;

    setText('admTotalUploads', uploads.length);
    setText('admTodayUploads', todayUploads);
    setText('admSuccessAnalyses', successAnalyses);
    setText('admFailedAnalyses', failedAnalyses);
    setText('admTotalLeads', leads.length);
    setText('admNewLeads', newLeads);
    setText('admHousingLeads', housingEnquiries);
    setText('admTotalApps', (appsRes.data || []).length);

    renderDashboardCharts(uploads, leads);
    renderRecentDashboardTables(uploads.slice(0, 6), leads.slice(0, 6));
  }

  function renderDashboardCharts(uploads, leads) {
    const trendCanvas = document.getElementById('adminUploadsTrendCanvas');
    if (trendCanvas && typeof Chart !== 'undefined') {
      if (adminTrendChart) adminTrendChart.destroy();
      const monthCounts = new Map();
      const now = new Date();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const key = d.toISOString().slice(0, 7);
        monthCounts.set(key, { label: d.toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }), uploads: 0, leads: 0 });
      }
      uploads.forEach(u => { const k = (u.created_at || '').slice(0, 7); if (monthCounts.has(k)) monthCounts.get(k).uploads++; });
      leads.forEach(l => { const k = (l.created_at || '').slice(0, 7); if (monthCounts.has(k)) monthCounts.get(k).leads++; });

      const vals = Array.from(monthCounts.values());
      adminTrendChart = new Chart(trendCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: vals.map(v => v.label),
          datasets: [
            { label: 'Statement Uploads', data: vals.map(v => v.uploads), backgroundColor: '#1D4ED8', borderRadius: 6 },
            { label: 'Contact Leads', data: vals.map(v => v.leads), backgroundColor: '#059669', borderRadius: 6 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } }
      });
    }

    const mixCanvas = document.getElementById('adminUploadStatusCanvas');
    if (mixCanvas && typeof Chart !== 'undefined') {
      if (adminStatusChart) adminStatusChart.destroy();
      const succ = uploads.filter(u => u.analysis_status === 'success').length;
      const warn = uploads.filter(u => u.analysis_status === 'warning').length;
      const fail = uploads.filter(u => u.analysis_status === 'failed').length;
      const pend = uploads.filter(u => u.analysis_status === 'pending').length;
      adminStatusChart = new Chart(mixCanvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: ['Success', 'Partial/Warning', 'Failed', 'Pending'],
          datasets: [{ data: [succ, warn, fail, pend], backgroundColor: ['#059669', '#D97706', '#DC2626', '#64748B'], borderWidth: 2, borderColor: '#fff' }]
        },
        options: { responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'bottom' } } }
      });
    }
  }

  function renderRecentDashboardTables(uploads, leads) {
    const upBody = document.getElementById('admRecentUploadsBody');
    if (upBody) {
      upBody.innerHTML = uploads.length ? uploads.map(u => `
        <tr>
          <td class="fw-bold text-navy">${esc(u.upload_code)}</td>
          <td class="small">${esc(u.file_name)}</td>
          <td class="small">${esc(u.bank_name || '—')}</td>
          <td>${renderStatusBadge(u.analysis_status)}</td>
          <td class="small text-muted">${fmtDate(u.created_at)}</td>
        </tr>
      `).join('') : '<tr><td colspan="5" class="text-center text-muted py-3">No statement uploads recorded yet.</td></tr>';
    }

    const ldBody = document.getElementById('admRecentLeadsBody');
    if (ldBody) {
      ldBody.innerHTML = leads.length ? leads.map(l => `
        <tr>
          <td class="fw-bold text-navy">${esc(l.full_name)}</td>
          <td class="small">${esc(l.service_interested)}</td>
          <td><span class="badge bg-primary-subtle text-primary border">${esc(l.status)}</span></td>
          <td class="small text-muted">${fmtDate(l.created_at)}</td>
        </tr>
      `).join('') : '<tr><td colspan="4" class="text-center text-muted py-3">No contact leads recorded yet.</td></tr>';
    }
  }

  /* ==========================================================================
     2. STATEMENT UPLOADS & RETENTION MANAGEMENT
     ========================================================================== */
  let cachedUploads = [];

  async function initStatementsPage() {
    await fetchAndRenderUploads();
    document.getElementById('stmtFilterSearch')?.addEventListener('input', renderFilteredUploads);
    document.getElementById('stmtFilterStatus')?.addEventListener('change', renderFilteredUploads);
    document.getElementById('stmtFilterFrom')?.addEventListener('change', renderFilteredUploads);
    document.getElementById('stmtFilterTo')?.addEventListener('change', renderFilteredUploads);
    document.getElementById('btnPurgeExpiredStatements')?.addEventListener('click', async () => {
      if (!confirm('Permanently delete all expired statement records and private files past retention period?')) return;
      try {
        const res = await window.SRSSupabase.purgeExpiredStatements();
        showToast(`Purged ${res?.deleted_uploads || 0} expired upload record(s).`, 'success');
        await fetchAndRenderUploads();
      } catch (err) {
        showToast(err?.message || 'Purge failed.', 'error');
      }
    });
  }

  async function fetchAndRenderUploads() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb
      .from('statement_uploads')
      .select('*, statement_analysis(*)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    cachedUploads = data || [];
    renderFilteredUploads();
  }

  function renderFilteredUploads() {
    const tbody = document.getElementById('adminUploadsTableBody');
    if (!tbody) return;
    const q = (document.getElementById('stmtFilterSearch')?.value || '').toLowerCase().trim();
    const st = document.getElementById('stmtFilterStatus')?.value || 'ALL';
    const dFrom = document.getElementById('stmtFilterFrom')?.value || '';
    const dTo = document.getElementById('stmtFilterTo')?.value || '';

    const list = cachedUploads.filter(u => {
      const hay = `${u.upload_code} ${u.file_name} ${u.bank_name || ''} ${u.customer_name || ''} ${u.customer_contact || ''}`.toLowerCase();
      if (q && !hay.includes(q)) return false;
      const reported = String(u.error_message || '').startsWith('[USER_REPORTED_PROBLEM]');
      if (st === 'REPORTED') { if (!reported) return false; }
      else if (st !== 'ALL' && u.analysis_status !== st && u.processing_status !== st) return false;
      const day = (u.created_at || '').slice(0, 10);
      if (dFrom && day < dFrom) return false;
      if (dTo && day > dTo) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">No statement uploads match your filters.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(u => {
      const custName = u.customer_name ? `<div class="fw-semibold">${esc(u.customer_name)}</div>` : '';
      const custPhone = u.customer_contact ? `<small class="text-muted"><i class="bi bi-telephone me-1"></i>${esc(u.customer_contact)}</small>` : '';
      const cust = (custName || custPhone)
        ? `${custName}${custPhone}`
        : '<span class="text-muted small">Not available in statement</span>';
      const period = u.statement_period_start && u.statement_period_end
        ? `${esc(u.statement_period_start)} to ${esc(u.statement_period_end)}`
        : '—';

      return `
        <tr>
          <td class="fw-bold text-navy">${esc(u.upload_code)}</td>
          <td>
            <div class="fw-semibold small">${esc(u.file_name)}</div>
            <small class="text-muted">${esc((u.file_format || '').toUpperCase())} &bull; ${esc(u.extraction_method || '')}</small>
          </td>
          <td>${cust}</td>
          <td>
            <div class="small fw-semibold">${esc(u.bank_name || '—')}</div>
            <small class="text-muted">${esc(period)}</small>
          </td>
          <td class="small text-muted">${fmtDateTime(u.created_at)}</td>
          <td>
            ${String(u.error_message || '').startsWith('[USER_REPORTED_PROBLEM]') ? '<span class="badge bg-danger mb-1"><i class="bi bi-flag-fill me-1"></i>Problem reported</span><br>' : ''}
            ${renderStatusBadge(u.analysis_status)}
            <div class="mt-1 small text-muted">Recon: ${esc(u.reconciliation_status || 'n/a')}</div>
          </td>
          <td>
            <div class="d-flex flex-wrap gap-1">
              <button type="button" class="btn btn-sm btn-outline-primary" onclick="viewUploadDetails('${esc(u.id)}')" title="View Details & Summary"><i class="bi bi-eye"></i></button>
              ${u.storage_path ? `<button type="button" class="btn btn-sm btn-outline-success" onclick="downloadAuthorizedStatement('${esc(u.id)}', '${esc(u.storage_path)}')" title="Signed Download (60s)"><i class="bi bi-download"></i></button>` : ''}
              <button type="button" class="btn btn-sm btn-outline-danger" onclick="deleteUploadRecord('${esc(u.id)}', '${esc(u.storage_path || '')}')" title="Delete Record"><i class="bi bi-trash"></i></button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  window.viewUploadDetails = function (id) {
    const u = cachedUploads.find(x => x.id === id);
    if (!u) return;
    const ana = Array.isArray(u.statement_analysis) ? u.statement_analysis[0] : u.statement_analysis;
    showModal('uploadDetailModal', {
      title: `Statement Upload ${esc(u.upload_code)}`,
      body: `
        <div class="row g-3 small mb-3">
          <div class="col-md-6"><span class="text-muted d-block">File Name</span><strong>${esc(u.file_name)}</strong></div>
          <div class="col-md-6"><span class="text-muted d-block">Detected Bank</span><strong>${esc(u.bank_name || '—')}</strong></div>
          <div class="col-md-6"><span class="text-muted d-block">Customer Name</span><strong>${esc(u.customer_name || 'Not available in statement')}</strong></div>
          <div class="col-md-6"><span class="text-muted d-block">Mobile / Contact</span><strong>${esc(u.customer_contact || 'Not available in statement')}</strong></div>
          <div class="col-md-6"><span class="text-muted d-block">Retention Expiry</span><strong>${fmtDateTime(u.retention_expires_at)}</strong></div>
          <div class="col-md-4"><span class="text-muted d-block">Processing</span><strong>${esc(u.processing_status)}</strong></div>
          <div class="col-md-4"><span class="text-muted d-block">Analysis Status</span><strong>${esc(u.analysis_status)}</strong></div>
          <div class="col-md-4"><span class="text-muted d-block">Reconciliation</span><strong>${esc(u.reconciliation_status)} ${u.reconciliation_diff != null ? '(Diff ₹ ' + Number(u.reconciliation_diff).toLocaleString('en-IN') + ')' : ''}</strong></div>
        </div>
        ${u.error_message ? `<div class="alert alert-warning small"><strong>Extraction / Audit Notes:</strong><br>${esc(u.error_message)}</div>` : ''}
        ${ana ? `
          <h6 class="fw-bold text-navy mt-3 mb-2">Aggregated Statement Metrics</h6>
          <div class="row g-2 small text-center">
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Total Credit</span><strong class="text-success">₹ ${Number(ana.total_credit || 0).toLocaleString('en-IN')}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Total Debit</span><strong class="text-danger">₹ ${Number(ana.total_debit || 0).toLocaleString('en-IN')}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">ABB (${esc(ana.abb_days || 0)}d)</span><strong class="text-primary">${ana.abb_amount != null ? '₹ ' + Number(ana.abb_amount).toLocaleString('en-IN') : 'N/A'}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Returns / ACH / ECS</span><strong>${ana.return_count} / ${ana.ach_count} / ${ana.ecs_count}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Min Balance</span><strong>${ana.min_balance != null ? '₹ ' + Number(ana.min_balance).toLocaleString('en-IN') : 'N/A'}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Max Balance</span><strong>${ana.max_balance != null ? '₹ ' + Number(ana.max_balance).toLocaleString('en-IN') : 'N/A'}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Self Transfers</span><strong>${ana.self_transfer_count}</strong></div>
            <div class="col-6 col-md-3 p-2 bg-light rounded border"><span class="text-muted d-block">Repeated Groups</span><strong>${ana.repeated_group_count}</strong></div>
          </div>
        ` : '<div class="text-muted small">No analysis summary recorded for this upload.</div>'}
      `
    });
  };

  window.downloadAuthorizedStatement = async function (uploadId, storagePath) {
    try {
      const signedUrl = await window.SRSSupabase.getSignedStatementUrl(storagePath, 60);
      await window.SRSSupabase.logAdminActivity('download_signed_url', 'statement_uploads', uploadId, { expiresSeconds: 60 });
      window.open(signedUrl, '_blank', 'noopener');
    } catch (err) {
      showToast(err?.message || 'Unable to generate short-lived signed URL.', 'error');
    }
  };

  window.deleteUploadRecord = async function (id, storagePath) {
    if (!confirm('Delete this statement upload record and any associated private file?')) return;
    try {
      await window.SRSSupabase.deleteStatementUpload(id, storagePath || null);
      showToast('Statement upload deleted.', 'success');
      await fetchAndRenderUploads();
    } catch (err) {
      showToast(err?.message || 'Delete failed.', 'error');
    }
  };

  /* ==========================================================================
     3. STATEMENT ANALYSIS SUMMARY PAGE
     ========================================================================== */
  async function initStatementAnalysisPage() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb
      .from('statement_analysis')
      .select('*, statement_uploads(upload_code, file_name, bank_name, reconciliation_status, created_at)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    const rows = data || [];
    const tbody = document.getElementById('adminAnalysisTableBody');
    if (!tbody) return;
    tbody.innerHTML = rows.length ? rows.map(r => `
      <tr>
        <td class="fw-bold text-navy">${esc(r.statement_uploads?.upload_code || '—')}</td>
        <td class="small">${esc(r.statement_uploads?.bank_name || '—')}<div class="text-muted">${esc(r.statement_uploads?.file_name || '')}</div></td>
        <td class="text-end text-success fw-bold">₹ ${Number(r.total_credit || 0).toLocaleString('en-IN')}</td>
        <td class="text-end text-danger fw-bold">₹ ${Number(r.total_debit || 0).toLocaleString('en-IN')}</td>
        <td class="text-end text-primary fw-bold">${r.abb_amount != null ? '₹ ' + Number(r.abb_amount).toLocaleString('en-IN') : 'N/A'}</td>
        <td class="text-center">${r.return_count}</td>
        <td class="text-center">${r.ach_count} / ${r.ecs_count}</td>
        <td><span class="badge bg-light text-dark border">${esc(r.statement_uploads?.reconciliation_status || '—')}</span></td>
      </tr>
    `).join('') : '<tr><td colspan="8" class="text-center text-muted py-4">No statement analysis summaries found yet.</td></tr>';
  }

  /* ==========================================================================
     4. CONTACT LEADS MANAGEMENT
     ========================================================================== */
  let cachedLeads = [];

  async function initLeadsPage() {
    await fetchAndRenderLeads();
    document.getElementById('leadFilterStatus')?.addEventListener('change', renderLeadsTable);
    document.getElementById('leadFilterSearch')?.addEventListener('input', renderLeadsTable);
  }

  async function fetchAndRenderLeads() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb.from('contact_leads').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    cachedLeads = data || [];
    renderLeadsTable();
  }

  function renderLeadsTable() {
    const tbody = document.getElementById('adminLeadsTableBody');
    if (!tbody) return;
    const q = (document.getElementById('leadFilterSearch')?.value || '').toLowerCase().trim();
    const st = document.getElementById('leadFilterStatus')?.value || 'ALL';
    const list = cachedLeads.filter(l => {
      if (st !== 'ALL' && l.status !== st) return false;
      if (q && !`${l.full_name} ${l.email} ${l.mobile} ${l.service_interested} ${l.message}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted py-4">No leads found.</td></tr>';
      return;
    }

    const statuses = ['New', 'Contacted', 'Follow-up', 'Converted', 'Closed'];
    tbody.innerHTML = list.map(l => `
      <tr>
        <td>
          <div class="fw-bold text-navy">${esc(l.full_name)}</div>
          <small class="text-muted">${esc(l.lead_code)} &bull; ${esc(l.source)}</small>
        </td>
        <td class="small">
          <div>${esc(l.mobile)}</div>
          <div class="text-muted">${esc(l.email)}</div>
        </td>
        <td><span class="badge bg-primary-subtle text-primary border">${esc(l.service_interested)}</span></td>
        <td class="small" style="max-width: 240px;">${esc(l.message)}</td>
        <td class="small text-muted">${fmtDate(l.created_at)}</td>
        <td>
          <select class="form-select form-select-sm" onchange="updateLeadStatus('${esc(l.id)}', this.value)">
            ${statuses.map(s => `<option value="${s}" ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td>
          <div class="d-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="openLeadNoteModal('${esc(l.id)}')" title="Notes"><i class="bi bi-journal-text"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger" onclick="deleteLead('${esc(l.id)}')" title="Delete"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  window.updateLeadStatus = async function (id, status) {
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('contact_leads').update({ status }).eq('id', id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    await window.SRSSupabase.logAdminActivity('update_status', 'contact_leads', id, { status });
    showToast(`Lead status updated to ${status}`, 'success');
    await fetchAndRenderLeads();
  };

  window.openLeadNoteModal = function (id) {
    const lead = cachedLeads.find(l => l.id === id);
    if (!lead) return;
    showModal('leadNotesModal', {
      title: `Internal Notes — ${esc(lead.full_name)}`,
      body: `
        <form onsubmit="saveLeadNotes(event, '${esc(lead.id)}')">
          <p class="small text-muted mb-2"><strong>Message:</strong> ${esc(lead.message)}</p>
          <div class="mb-3">
            <label class="fb-form-label">Admin Internal Notes</label>
            <textarea class="fb-form-control" id="admLeadNotesInput" rows="4">${esc(lead.internal_notes || '')}</textarea>
          </div>
          <div class="text-end">
            <button type="submit" class="fb-btn-primary btn-sm">Save Notes</button>
          </div>
        </form>
      `
    });
  };

  window.saveLeadNotes = async function (e, id) {
    e.preventDefault();
    const notes = document.getElementById('admLeadNotesInput')?.value || '';
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('contact_leads').update({ internal_notes: notes }).eq('id', id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    await window.SRSSupabase.logAdminActivity('update_notes', 'contact_leads', id);
    bootstrap.Modal.getInstance(document.getElementById('fbDynamicModal'))?.hide();
    showToast('Lead notes saved.', 'success');
    await fetchAndRenderLeads();
  };

  window.deleteLead = async function (id) {
    if (!confirm('Delete this lead record?')) return;
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('contact_leads').delete().eq('id', id);
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    await window.SRSSupabase.logAdminActivity('delete', 'contact_leads', id);
    showToast('Lead deleted.', 'info');
    await fetchAndRenderLeads();
  };

  /* ==========================================================================
     5. FINANCIAL SERVICES & HOUSING LOANS CMS
     ========================================================================== */
  let cachedServices = [];
  let currentServiceCategoryFilter = null;

  async function initServicesPage(category) {
    currentServiceCategoryFilter = category;
    await fetchAndRenderServices();
    document.getElementById('btnAddService')?.addEventListener('click', () => openServiceModal(null, category));
  }

  async function initHousingLoansAdminPage() {
    await initServicesPage('housing_loan');
    const sb = window.SRSSupabase.getClient();
    const { data: leads } = await sb
      .from('contact_leads')
      .select('*')
      .or('source.eq.housing_loan,service_interested.ilike.%Property%,service_interested.ilike.%Housing%')
      .order('created_at', { ascending: false });
    const tbody = document.getElementById('adminHousingLeadsBody');
    if (tbody) {
      const list = leads || [];
      tbody.innerHTML = list.length ? list.map(l => `
        <tr>
          <td class="fw-bold text-navy">${esc(l.full_name)}</td>
          <td class="small">${esc(l.mobile)}<div class="text-muted">${esc(l.email)}</div></td>
          <td><span class="badge bg-primary-subtle text-primary border">${esc(l.service_interested)}</span></td>
          <td class="small">${esc(l.message)}</td>
          <td><span class="badge bg-light text-dark border">${esc(l.status)}</span></td>
          <td class="small text-muted">${fmtDate(l.created_at)}</td>
        </tr>
      `).join('') : '<tr><td colspan="6" class="text-center text-muted py-3">No housing loan enquiries recorded yet.</td></tr>';
    }
  }

  async function fetchAndRenderServices() {
    cachedServices = await window.SRSSupabase.getServices(null, true);
    const list = currentServiceCategoryFilter
      ? cachedServices.filter(s => s.category === currentServiceCategoryFilter)
      : cachedServices;
    const tbody = document.getElementById('adminServicesTableBody');
    if (!tbody) return;
    tbody.innerHTML = list.length ? list.map(s => `
      <tr>
        <td class="fw-bold text-navy">${esc(s.title)}<div class="small text-muted">${esc(s.slug)}</div></td>
        <td><span class="badge bg-light text-dark border">${esc(s.category)}</span></td>
        <td class="small">${esc(s.short_description)}</td>
        <td class="text-center">${s.display_order}</td>
        <td><span class="badge ${s.is_active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'} border">${s.is_active ? 'Active' : 'Hidden'}</span></td>
        <td>
          <div class="d-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="openServiceModal('${esc(s.id)}')"><i class="bi bi-pencil"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger" onclick="deleteService('${esc(s.id)}')"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `).join('') : '<tr><td colspan="6" class="text-center text-muted py-4">No services configured.</td></tr>';
  }

  window.openServiceModal = function (id = null, defaultCategory = 'financial_work') {
    const s = id ? cachedServices.find(x => x.id === id) : null;
    const benefitsTxt = s && Array.isArray(s.benefits) ? s.benefits.join('\n') : '';
    showModal('serviceEditModal', {
      title: s ? `Edit Service: ${esc(s.title)}` : 'Add Financial Service',
      body: `
        <form onsubmit="saveServiceForm(event, '${esc(id || '')}')">
          <div class="row g-3">
            <div class="col-md-6">
              <label class="fb-form-label">Service Title *</label>
              <input type="text" id="svcTitle" class="fb-form-control" value="${esc(s?.title || '')}" required>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">URL Slug *</label>
              <input type="text" id="svcSlug" class="fb-form-control" value="${esc(s?.slug || '')}" placeholder="e.g. home-loan-support" required>
            </div>
            <div class="col-md-4">
              <label class="fb-form-label">Category *</label>
              <select id="svcCategory" class="fb-form-select">
                <option value="financial_work" ${(s?.category || defaultCategory) === 'financial_work' ? 'selected' : ''}>financial_work</option>
                <option value="housing_loan" ${(s?.category || defaultCategory) === 'housing_loan' ? 'selected' : ''}>housing_loan</option>
                <option value="loan_product" ${(s?.category || defaultCategory) === 'loan_product' ? 'selected' : ''}>loan_product</option>
              </select>
            </div>
            <div class="col-md-4">
              <label class="fb-form-label">Icon Class</label>
              <input type="text" id="svcIcon" class="fb-form-control" value="${esc(s?.icon_class || 'fa-solid fa-briefcase')}">
            </div>
            <div class="col-md-4">
              <label class="fb-form-label">Display Order</label>
              <input type="number" id="svcOrder" class="fb-form-control" value="${s?.display_order ?? 1}">
            </div>
            <div class="col-12">
              <label class="fb-form-label">Short Description *</label>
              <textarea id="svcShortDesc" class="fb-form-control" rows="2" required>${esc(s?.short_description || '')}</textarea>
            </div>
            <div class="col-12">
              <label class="fb-form-label">Full Description</label>
              <textarea id="svcFullDesc" class="fb-form-control" rows="3">${esc(s?.full_description || '')}</textarea>
            </div>
            <div class="col-12">
              <label class="fb-form-label">Key Benefits (one per line)</label>
              <textarea id="svcBenefits" class="fb-form-control" rows="3">${esc(benefitsTxt)}</textarea>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Button Label</label>
              <input type="text" id="svcCta" class="fb-form-control" value="${esc(s?.cta_label || 'Enquire Now')}">
            </div>
            <div class="col-md-6 d-flex align-items-end">
              <div class="form-check form-switch mb-2">
                <input class="form-check-input" type="checkbox" id="svcActive" ${s?.is_active !== false ? 'checked' : ''}>
                <label class="form-check-label fw-semibold" for="svcActive">Active on Website</label>
              </div>
            </div>
          </div>
          <div class="mt-4 text-end">
            <button type="submit" class="fb-btn-primary">Save Service</button>
          </div>
        </form>
      `
    });
  };

  window.saveServiceForm = async function (e, id) {
    e.preventDefault();
    const sb = window.SRSSupabase.getClient();
    const row = {
      title: document.getElementById('svcTitle').value.trim(),
      slug: document.getElementById('svcSlug').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
      category: document.getElementById('svcCategory').value,
      icon_class: document.getElementById('svcIcon').value.trim(),
      display_order: Number(document.getElementById('svcOrder').value) || 0,
      short_description: document.getElementById('svcShortDesc').value.trim(),
      full_description: document.getElementById('svcFullDesc').value.trim(),
      benefits: document.getElementById('svcBenefits').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean),
      cta_label: document.getElementById('svcCta').value.trim() || 'Enquire Now',
      is_active: document.getElementById('svcActive').checked
    };
    const res = id
      ? await sb.from('services').update(row).eq('id', id)
      : await sb.from('services').insert(row);
    if (res.error) { showToast(res.error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity(id ? 'update' : 'create', 'services', id || row.slug, { title: row.title });
    bootstrap.Modal.getInstance(document.getElementById('fbDynamicModal'))?.hide();
    showToast('Service saved!', 'success');
    await fetchAndRenderServices();
  };

  window.deleteService = async function (id) {
    if (!confirm('Delete this service?')) return;
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('services').delete().eq('id', id);
    if (error) { showToast(error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity('delete', 'services', id);
    showToast('Service deleted.', 'info');
    await fetchAndRenderServices();
  };

  /* ==========================================================================
     6. LENDING PARTNERS MANAGEMENT
     ========================================================================== */
  let cachedPartners = [];

  async function initPartnersPage() {
    const settings = await window.SRSSupabase.getWebsiteSettings(true);
    const countInput = document.getElementById('partnerCountLabelInput');
    const discInput = document.getElementById('partnerDisclaimerInput');
    if (countInput) countInput.value = settings.partner_count_label || '';
    if (discInput) discInput.value = settings.partner_disclaimer || '';

    document.getElementById('partnerMetaForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sb = window.SRSSupabase.getClient();
      const { error } = await sb.from('website_settings').update({
        partner_count_label: countInput.value.trim(),
        partner_disclaimer: discInput.value.trim(),
        updated_by: adminCtx.user.id
      }).eq('id', 1);
      if (error) { showToast(error.message, 'error'); return; }
      await window.SRSSupabase.logAdminActivity('update', 'website_settings', '1', { section: 'lending_partners_header' });
      showToast('Partner section count & wording updated!', 'success');
    });

    document.getElementById('btnAddPartner')?.addEventListener('click', () => openPartnerModal(null));
    await fetchAndRenderPartners();
  }

  async function fetchAndRenderPartners() {
    cachedPartners = await window.SRSSupabase.getLendingPartners(true);
    const tbody = document.getElementById('adminPartnersTableBody');
    if (!tbody) return;
    tbody.innerHTML = cachedPartners.map(p => `
      <tr>
        <td><img src="${esc(/^https?:\/\//i.test(p.logo_url) ? p.logo_url : '../' + p.logo_url)}" alt="${esc(p.name)}" style="height:34px;max-width:130px;object-fit:contain;"></td>
        <td class="fw-bold text-navy">${esc(p.name)}</td>
        <td class="small">${esc(p.category)}</td>
        <td class="small text-muted">${esc(p.relationship_label)}</td>
        <td class="text-center">${p.display_order}</td>
        <td><span class="badge ${p.is_active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'} border">${p.is_active ? 'Active' : 'Hidden'}</span></td>
        <td>
          <div class="d-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="openPartnerModal('${esc(p.id)}')"><i class="bi bi-pencil"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger" onclick="deletePartner('${esc(p.id)}')"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  window.openPartnerModal = function (id = null) {
    const p = id ? cachedPartners.find(x => x.id === id) : null;
    showModal('partnerModal', {
      title: p ? `Edit Institution: ${esc(p.name)}` : 'Add Banking / Financial Institution',
      body: `
        <form onsubmit="savePartnerForm(event, '${esc(id || '')}')">
          <div class="row g-3">
            <div class="col-md-6">
              <label class="fb-form-label">Institution Name *</label>
              <input type="text" id="ptrName" class="fb-form-control" value="${esc(p?.name || '')}" required>
            </div>
            <div class="col-md-6">
              <label class="fb-form-label">Category</label>
              <input type="text" id="ptrCat" class="fb-form-control" value="${esc(p?.category || 'Private Sector Bank')}">
            </div>
            <div class="col-md-8">
              <label class="fb-form-label">Logo URL or Upload Image *</label>
              <input type="text" id="ptrLogoUrl" class="fb-form-control" value="${esc(p?.logo_url || 'assets/images/banks/sbi.svg')}" required>
              <input type="file" id="ptrLogoFile" class="form-control form-control-sm mt-2" accept="image/png,image/jpeg,image/webp,image/svg+xml" onchange="handlePartnerLogoUpload(this)">
            </div>
            <div class="col-md-4">
              <label class="fb-form-label">Order</label>
              <input type="number" id="ptrOrder" class="fb-form-control" value="${p?.display_order ?? cachedPartners.length + 1}">
            </div>
            <div class="col-12">
              <label class="fb-form-label">Relationship Label</label>
              <input type="text" id="ptrRel" class="fb-form-control" value="${esc(p?.relationship_label || 'Banks & Financial Institutions We Work With / Support')}">
            </div>
            <div class="col-12">
              <div class="form-check form-switch">
                <input class="form-check-input" type="checkbox" id="ptrActive" ${p?.is_active !== false ? 'checked' : ''}>
                <label class="form-check-label fw-semibold" for="ptrActive">Visible on Public Website</label>
              </div>
            </div>
          </div>
          <div class="mt-4 text-end"><button type="submit" class="fb-btn-primary">Save Institution</button></div>
        </form>
      `
    });
  };

  window.handlePartnerLogoUpload = async function (input) {
    if (!input.files || !input.files[0]) return;
    try {
      const url = await window.SRSSupabase.uploadBrandingAsset(input.files[0], 'partners');
      document.getElementById('ptrLogoUrl').value = url;
      showToast('Partner logo uploaded to Supabase Storage!', 'success');
    } catch (err) {
      showToast(err?.message || 'Logo upload failed.', 'error');
    }
  };

  window.savePartnerForm = async function (e, id) {
    e.preventDefault();
    const sb = window.SRSSupabase.getClient();
    const row = {
      name: document.getElementById('ptrName').value.trim(),
      category: document.getElementById('ptrCat').value.trim(),
      logo_url: document.getElementById('ptrLogoUrl').value.trim(),
      display_order: Number(document.getElementById('ptrOrder').value) || 0,
      relationship_label: document.getElementById('ptrRel').value.trim(),
      is_active: document.getElementById('ptrActive').checked
    };
    const res = id ? await sb.from('lending_partners').update(row).eq('id', id) : await sb.from('lending_partners').insert(row);
    if (res.error) { showToast(res.error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity(id ? 'update' : 'create', 'lending_partners', id || row.name);
    bootstrap.Modal.getInstance(document.getElementById('fbDynamicModal'))?.hide();
    showToast('Lending partner saved!', 'success');
    await fetchAndRenderPartners();
  };

  window.deletePartner = async function (id) {
    if (!confirm('Remove this lending partner?')) return;
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('lending_partners').delete().eq('id', id);
    if (error) { showToast(error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity('delete', 'lending_partners', id);
    showToast('Lending partner removed.', 'info');
    await fetchAndRenderPartners();
  };

  /* ==========================================================================
     7. FAQ MANAGEMENT
     ========================================================================== */
  let cachedFaqs = [];

  async function initFaqsPage() {
    document.getElementById('btnAddFaq')?.addEventListener('click', () => openFaqModal(null));
    await fetchAndRenderFaqs();
  }

  async function fetchAndRenderFaqs() {
    cachedFaqs = await window.SRSSupabase.getFaqs(true);
    const tbody = document.getElementById('adminFaqsTableBody');
    if (!tbody) return;
    tbody.innerHTML = cachedFaqs.map(f => `
      <tr>
        <td><span class="badge bg-primary-subtle text-primary border">${esc(f.category)}</span></td>
        <td class="fw-semibold text-navy small">${esc(f.question)}</td>
        <td class="small text-muted">${esc(f.answer.slice(0, 100))}...</td>
        <td class="text-center">${f.display_order}</td>
        <td><span class="badge ${f.is_active ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'} border">${f.is_active ? 'Published' : 'Draft'}</span></td>
        <td>
          <div class="d-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="openFaqModal('${esc(f.id)}')"><i class="bi bi-pencil"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger" onclick="deleteFaq('${esc(f.id)}')"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  window.openFaqModal = function (id = null) {
    const f = id ? cachedFaqs.find(x => x.id === id) : null;
    const cats = ['Bank Statement Analyzer', 'Bank Statement Upload', 'Statement Security', 'Financial Analysis', 'Cash Flow Stability', 'Housing Loan', 'Loan Against Property', 'Property Purchase Loan', 'Contact and Support'];
    showModal('faqModal', {
      title: f ? 'Edit FAQ' : 'Add FAQ',
      body: `
        <form onsubmit="saveFaqForm(event, '${esc(id || '')}')">
          <div class="row g-3">
            <div class="col-md-8">
              <label class="fb-form-label">Category *</label>
              <select id="faqCat" class="fb-form-select">
                ${cats.map(c => `<option value="${c}" ${(f?.category || cats[0]) === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </div>
            <div class="col-md-4">
              <label class="fb-form-label">Order</label>
              <input type="number" id="faqOrder" class="fb-form-control" value="${f?.display_order ?? cachedFaqs.length + 1}">
            </div>
            <div class="col-12">
              <label class="fb-form-label">Question *</label>
              <input type="text" id="faqQuestion" class="fb-form-control" value="${esc(f?.question || '')}" minlength="5" required>
            </div>
            <div class="col-12">
              <label class="fb-form-label">Answer *</label>
              <textarea id="faqAnswer" class="fb-form-control" rows="4" minlength="10" required>${esc(f?.answer || '')}</textarea>
            </div>
            <div class="col-12">
              <div class="form-check form-switch">
                <input class="form-check-input" type="checkbox" id="faqActive" ${f?.is_active !== false ? 'checked' : ''}>
                <label class="form-check-label fw-semibold" for="faqActive">Published on Website</label>
              </div>
            </div>
          </div>
          <div class="mt-4 text-end"><button type="submit" class="fb-btn-primary">Save FAQ</button></div>
        </form>
      `
    });
  };

  window.saveFaqForm = async function (e, id) {
    e.preventDefault();
    const sb = window.SRSSupabase.getClient();
    const row = {
      category: document.getElementById('faqCat').value,
      display_order: Number(document.getElementById('faqOrder').value) || 0,
      question: document.getElementById('faqQuestion').value.trim(),
      answer: document.getElementById('faqAnswer').value.trim(),
      is_active: document.getElementById('faqActive').checked
    };
    const res = id ? await sb.from('faqs').update(row).eq('id', id) : await sb.from('faqs').insert(row);
    if (res.error) { showToast(res.error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity(id ? 'update' : 'create', 'faqs', id || row.category, { question: row.question.slice(0, 60) });
    bootstrap.Modal.getInstance(document.getElementById('fbDynamicModal'))?.hide();
    showToast('FAQ saved!', 'success');
    await fetchAndRenderFaqs();
  };

  window.deleteFaq = async function (id) {
    if (!confirm('Delete this FAQ?')) return;
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('faqs').delete().eq('id', id);
    if (error) { showToast(error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity('delete', 'faqs', id);
    showToast('FAQ deleted.', 'info');
    await fetchAndRenderFaqs();
  };

  /* ==========================================================================
     8. WEBSITE BRANDING & SETTINGS CMS
     ========================================================================== */
  async function initBrandingPage() {
    const s = await window.SRSSupabase.getWebsiteSettings(true);
    setVal('brWebsiteName', s.website_name);
    setVal('brTagline', s.tagline);
    setVal('brDesc', s.website_description);
    setVal('brLogoUrl', s.logo_url);
    setVal('brFaviconUrl', s.favicon_url);
    setVal('brPrimaryColor', s.primary_color);
    setVal('brSecondaryColor', s.secondary_color);
    setVal('brAccentColor', s.accent_color);
    setVal('brContactNumber', s.contact_number);
    setVal('brWhatsappNumber', s.whatsapp_number);
    setVal('brEmail', s.business_email);
    setVal('brOfficeAddress', s.office_address);
    setVal('brFooterText', s.footer_text);
    setVal('brDisclaimer', s.disclaimer_text);
    setVal('brLinkedin', s.social_links?.linkedin || '');

    const preview = document.getElementById('brLogoPreview');
    if (preview && s.logo_url) preview.src = /^https?:\/\//i.test(s.logo_url) ? s.logo_url : '../' + s.logo_url;

    document.getElementById('brLogoFile')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const url = await window.SRSSupabase.uploadBrandingAsset(f, 'logos');
        setVal('brLogoUrl', url);
        if (preview) preview.src = url;
        showToast('Logo uploaded to Supabase Storage! Click Save Branding to publish.', 'success');
      } catch (err) {
        showToast(err?.message || 'Logo upload failed.', 'error');
      }
    });

    document.getElementById('brFaviconFile')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const url = await window.SRSSupabase.uploadBrandingAsset(f, 'favicons');
        setVal('brFaviconUrl', url);
        showToast('Favicon uploaded! Click Save Branding to publish.', 'success');
      } catch (err) {
        showToast(err?.message || 'Favicon upload failed.', 'error');
      }
    });

    document.getElementById('brandingForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sb = window.SRSSupabase.getClient();
      const patch = {
        website_name: val('brWebsiteName'),
        tagline: val('brTagline'),
        website_description: val('brDesc'),
        logo_url: val('brLogoUrl'),
        favicon_url: val('brFaviconUrl'),
        primary_color: val('brPrimaryColor'),
        secondary_color: val('brSecondaryColor'),
        accent_color: val('brAccentColor'),
        contact_number: val('brContactNumber'),
        whatsapp_number: val('brWhatsappNumber'),
        business_email: val('brEmail'),
        office_address: val('brOfficeAddress'),
        footer_text: val('brFooterText'),
        disclaimer_text: val('brDisclaimer'),
        social_links: { ...(s.social_links || {}), linkedin: val('brLinkedin') },
        updated_by: adminCtx.user.id
      };
      if (!patch.website_name || !patch.contact_number || !patch.business_email) {
        showToast('Website name, contact number, and business email are required.', 'error');
        return;
      }
      const { error } = await sb.from('website_settings').update(patch).eq('id', 1);
      if (error) { showToast(error.message, 'error'); return; }
      await window.SRSSupabase.logAdminActivity('update', 'website_settings', '1', { section: 'branding' });
      showToast('Website branding published live!', 'success');
    });
  }

  async function initSettingsPage() {
    const s = await window.SRSSupabase.getWebsiteSettings(true);
    setVal('setHeroHeading', s.hero_heading);
    setVal('setHeroDesc', s.hero_description);
    setVal('setCta1Text', s.hero_cta_primary_text);
    setVal('setCta1Url', s.hero_cta_primary_url);
    setVal('setCta2Text', s.hero_cta_secondary_text);
    setVal('setCta2Url', s.hero_cta_secondary_url);
    setVal('setSeoTitle', s.seo_title);
    setVal('setSeoDesc', s.seo_description);
    setVal('setRetentionDays', s.statement_retention_days);
    setVal('setPopupDelay', s.popup_delay_ms);
    const popSwitch = document.getElementById('setShowPopup');
    if (popSwitch) popSwitch.checked = Boolean(s.show_contact_popup);

    document.getElementById('cmsSettingsForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const retention = Number(val('setRetentionDays'));
      const delay = Number(val('setPopupDelay'));
      if (retention < 1 || retention > 365) {
        showToast('Retention days must be between 1 and 365.', 'error');
        return;
      }
      const sb = window.SRSSupabase.getClient();
      const patch = {
        hero_heading: val('setHeroHeading'),
        hero_description: val('setHeroDesc'),
        hero_cta_primary_text: val('setCta1Text'),
        hero_cta_primary_url: val('setCta1Url'),
        hero_cta_secondary_text: val('setCta2Text'),
        hero_cta_secondary_url: val('setCta2Url'),
        seo_title: val('setSeoTitle'),
        seo_description: val('setSeoDesc'),
        statement_retention_days: retention,
        popup_delay_ms: delay,
        show_contact_popup: Boolean(popSwitch?.checked),
        updated_by: adminCtx.user.id
      };
      const { error } = await sb.from('website_settings').update(patch).eq('id', 1);
      if (error) { showToast(error.message, 'error'); return; }
      await window.SRSSupabase.logAdminActivity('update', 'website_settings', '1', { section: 'cms_settings' });
      showToast('Website content & policy settings saved!', 'success');
    });
  }

  /* ==========================================================================
     9. ADMIN PROFILE, SECURITY & ACTIVITY LOGS
     ========================================================================== */
  async function initProfilePage() {
    const p = adminCtx.profile || {};
    setVal('admProfName', p.full_name || '');
    setVal('admProfUsername', p.username || '');
    setVal('admProfEmail', adminCtx.user.email || '');
    setVal('admProfPhone', p.phone || '');
    setVal('admProfAvatarUrl', p.avatar_url || '');
    setText('admLastLoginVal', p.last_login_at ? fmtDateTime(p.last_login_at) : 'Current session');

    const preview = document.getElementById('admAvatarPreview');
    if (preview && p.avatar_url) preview.src = p.avatar_url;

    document.getElementById('admAvatarFile')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const url = await window.SRSSupabase.uploadBrandingAsset(f, 'avatars');
        setVal('admProfAvatarUrl', url);
        if (preview) preview.src = url;
        showToast('Avatar uploaded! Save profile to apply.', 'success');
      } catch (err) {
        showToast(err?.message || 'Avatar upload failed.', 'error');
      }
    });

    document.getElementById('adminProfileForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.SRSSupabase.updateMyProfile({
          full_name: val('admProfName'),
          username: val('admProfUsername'),
          phone: val('admProfPhone'),
          avatar_url: val('admProfAvatarUrl') || null
        });
        const newEmail = val('admProfEmail');
        if (newEmail && newEmail !== adminCtx.user.email) {
          await window.SRSSupabase.updateMyEmail(newEmail);
          showToast('Profile saved & email update initiated (check confirmation email if enabled).', 'success');
        } else {
          showToast('Admin profile updated!', 'success');
        }
        await window.SRSSupabase.logAdminActivity('update', 'profiles', adminCtx.user.id);
      } catch (err) {
        showToast(err?.message || 'Could not update profile.', 'error');
      }
    });
  }

  async function initSecurityPage() {
    setText('secAdminEmail', adminCtx.user.email);
    setText('secAdminRole', adminCtx.user.app_metadata?.role || 'admin');
    setText('secLastSignIn', adminCtx.user.last_sign_in_at ? fmtDateTime(adminCtx.user.last_sign_in_at) : '—');

    document.getElementById('adminPasswordForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cur = document.getElementById('secCurPass').value;
      const npw = document.getElementById('secNewPass').value;
      const cpw = document.getElementById('secConfPass').value;
      if (npw !== cpw) {
        showToast('New password and confirmation do not match.', 'error');
        return;
      }
      try {
        await window.SRSSupabase.changeMyPassword(cur, npw);
        await window.SRSSupabase.logAdminActivity('change_password', 'auth', adminCtx.user.id);
        e.target.reset();
        showToast('Administrator password updated securely!', 'success');
      } catch (err) {
        showToast(err?.message || 'Password change failed.', 'error');
      }
    });
  }

  async function initActivityLogsPage() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb
      .from('admin_activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    const tbody = document.getElementById('adminActivityLogsBody');
    if (!tbody) return;
    const rows = data || [];
    tbody.innerHTML = rows.length ? rows.map(r => `
      <tr>
        <td class="small text-muted">${fmtDateTime(r.created_at)}</td>
        <td class="small fw-semibold">${esc(r.admin_email || '—')}</td>
        <td><span class="badge bg-primary-subtle text-primary border">${esc(r.action)}</span></td>
        <td class="small">${esc(r.entity_type)}</td>
        <td class="small text-muted">${esc(r.entity_id || '—')}</td>
        <td class="small text-muted">${esc(JSON.stringify(r.details || {}))}</td>
      </tr>
    `).join('') : '<tr><td colspan="6" class="text-center text-muted py-4">No activity logs recorded yet.</td></tr>';
  }

  /* ==========================================================================
     10. APPLICATIONS & USERS TABLES
     ========================================================================== */
  async function initApplicationsPage() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb.from('loan_applications').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const tbody = document.getElementById('adminApplicationsTableBody');
    if (!tbody) return;
    const rows = data || [];
    const statuses = ['Under Review', 'Approved', 'Disbursed', 'Rejected'];
    tbody.innerHTML = rows.length ? rows.map(app => `
      <tr>
        <td class="fw-bold text-navy">#${esc(app.application_code)}</td>
        <td class="fw-semibold">${esc(app.applicant_name)}<div class="small text-muted">${esc(app.phone)}</div></td>
        <td>${esc(app.product)}</td>
        <td><span class="badge bg-light text-dark border">${esc(app.lender)}</span></td>
        <td class="fw-bold">₹ ${Number(app.amount || 0).toLocaleString('en-IN')}</td>
        <td>
          <select class="form-select form-select-sm" onchange="updateLoanApplicationStatus('${esc(app.id)}', this.value)">
            ${statuses.map(s => `<option value="${s}" ${app.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td class="small text-muted">${fmtDate(app.created_at)}</td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="text-center text-muted py-4">No loan applications found.</td></tr>';
  }

  window.updateLoanApplicationStatus = async function (id, status) {
    const sb = window.SRSSupabase.getClient();
    const { error } = await sb.from('loan_applications').update({ status }).eq('id', id);
    if (error) { showToast(error.message, 'error'); return; }
    await window.SRSSupabase.logAdminActivity('update_status', 'loan_applications', id, { status });
    showToast(`Application updated to ${status}`, 'success');
  };

  async function initUsersPage() {
    const sb = window.SRSSupabase.getClient();
    const { data, error } = await sb.from('profiles').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;
    const rows = data || [];
    tbody.innerHTML = rows.length ? rows.map(u => `
      <tr>
        <td class="fw-bold text-navy">${esc(u.full_name || '—')}</td>
        <td class="small text-muted">${esc(u.email)}</td>
        <td class="small">${esc(u.phone || '—')}</td>
        <td>${esc(u.city || '—')}</td>
        <td><span class="badge ${u.role === 'admin' ? 'bg-primary' : 'bg-light text-dark border'}">${esc(u.role)}</span></td>
        <td class="small text-muted">${u.last_login_at ? fmtDateTime(u.last_login_at) : '—'}</td>
      </tr>
    `).join('') : '<tr><td colspan="6" class="text-center text-muted py-4">No user profiles found.</td></tr>';
  }

  /* ==========================================================================
     UTILITIES
     ========================================================================== */
  function renderStatusBadge(st) {
    if (st === 'success' || st === 'completed' || st === 'matched') {
      return `<span class="badge bg-success-subtle text-success border">${esc(st)}</span>`;
    }
    if (st === 'warning' || st === 'partial') {
      return `<span class="badge bg-warning-subtle text-warning border">${esc(st)}</span>`;
    }
    if (st === 'failed' || st === 'mismatch') {
      return `<span class="badge bg-danger-subtle text-danger border">${esc(st)}</span>`;
    }
    return `<span class="badge bg-secondary-subtle text-secondary border">${esc(st || 'pending')}</span>`;
  }

  function setText(id, val) { const el = document.getElementById(id); if (el) el.textContent = String(val ?? ''); }
  function setVal(id, val) { const el = document.getElementById(id); if (el) el.value = String(val ?? ''); }
  function val(id) { return (document.getElementById(id)?.value || '').trim(); }
  function fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'; }
  function fmtDateTime(iso) { return iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'; }
})();
