/**
 * SRS Financial Solutions — Customer Dashboard Controller
 * Connects to Supabase Auth, Profiles, Loan Applications & User Statement Summaries.
 */
(function () {
  'use strict';

  const esc = (v) => (window.SRSSupabase ? window.SRSSupabase.escapeHtml(v) : String(v ?? ''));

  document.addEventListener('DOMContentLoaded', async () => {
    if (!window.SRSSupabase || !window.SRSSupabase.isConfigured()) return;

    const user = await window.SRSSupabase.getCurrentUser().catch(() => null);
    if (!user) {
      window.location.replace('../login.html');
      return;
    }

    const profile = await window.SRSSupabase.getMyProfile().catch(() => null);
    renderCustomerIdentity(user, profile);
    await loadCustomerData(user, profile);
    bindCustomerProfileForm(user, profile);
  });

  function renderCustomerIdentity(user, profile) {
    const name = profile?.full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'Customer';
    const first = name.split(' ')[0];
    const initials = name.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase() || 'CU';

    document.querySelectorAll('.fb-dash-avatar').forEach(el => { el.textContent = initials; });
    const sideName = document.getElementById('dashSidebarUserName');
    if (sideName) sideName.textContent = name;
    const welcomeEl = document.getElementById('dashWelcomeName');
    if (welcomeEl) welcomeEl.textContent = first;
    const cibilEl = document.getElementById('dashCibilScore');
    if (cibilEl) cibilEl.textContent = profile?.cibil_score || '—';
  }

  async function loadCustomerData(user, profile) {
    const sb = window.SRSSupabase.getClient();

    // Load user's own loan applications
    const { data: apps } = await sb
      .from('loan_applications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    const appList = apps || [];
    const appCountEl = document.getElementById('dashAppCount');
    if (appCountEl) appCountEl.textContent = String(appList.length);

    const tbody = document.getElementById('dashApplicationsTableBody');
    if (tbody) {
      if (!appList.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-muted">No loan enquiries submitted under your account yet.</td></tr>';
      } else {
        tbody.innerHTML = appList.map(app => {
          let badgeClass = 'badge-pending';
          if (app.status === 'Approved' || app.status === 'Disbursed') badgeClass = 'badge-approved';
          else if (app.status === 'Under Review') badgeClass = 'badge-review';
          else if (app.status === 'Rejected') badgeClass = 'badge-rejected';
          const dt = new Date(app.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
          return `
            <tr>
              <td class="fw-bold text-navy">#${esc(app.application_code)}</td>
              <td><div class="fw-semibold text-navy">${esc(app.product)}</div><div class="small text-muted">${esc(app.lender)}</div></td>
              <td class="fw-bold">₹ ${Number(app.amount || 0).toLocaleString('en-IN')}</td>
              <td class="small text-muted">${esc(dt)}</td>
              <td><span class="badge-status ${badgeClass}">${esc(app.status)}</span></td>
              <td><span class="small text-muted">${esc(app.city || '—')}</span></td>
            </tr>
          `;
        }).join('');
      }
    }

    // Load user's own statement upload summaries
    const { data: uploads } = await sb
      .from('statement_uploads')
      .select('*, statement_analysis(*)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    const stmtContainer = document.getElementById('dashStatementSummaryList');
    if (stmtContainer) {
      const list = uploads || [];
      if (!list.length) {
        stmtContainer.innerHTML = '<div class="p-4 text-center text-muted">No analyzed statements saved under your account yet.</div>';
      } else {
        stmtContainer.innerHTML = list.map(u => {
          const ana = Array.isArray(u.statement_analysis) ? u.statement_analysis[0] : u.statement_analysis;
          return `
            <div class="p-3 bg-white border rounded-3 mb-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
              <div>
                <strong class="text-navy d-block">${esc(u.file_name)}</strong>
                <small class="text-muted">${esc(u.bank_name || 'Bank Statement')} &bull; ${esc(u.statement_period_start || '—')} to ${esc(u.statement_period_end || '—')}</small>
              </div>
              <div class="text-end small">
                <div>ABB: <strong class="text-primary">${ana?.abb_amount != null ? '₹ ' + Number(ana.abb_amount).toLocaleString('en-IN') : 'N/A'}</strong></div>
                <span class="badge bg-light text-dark border">${esc(u.reconciliation_status || 'N/A')}</span>
              </div>
            </div>
          `;
        }).join('');
      }
    }
  }

  function bindCustomerProfileForm(user, profile) {
    const form = document.getElementById('customerProfileForm');
    if (!form) return;

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    setVal('profName', profile?.full_name || user.user_metadata?.full_name || '');
    setVal('profEmail', profile?.email || user.email || '');
    setVal('profPhone', profile?.phone || '');
    setVal('profCity', profile?.city || '');
    setVal('profIncome', profile?.monthly_income || '');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.SRSSupabase.updateMyProfile({
          full_name: document.getElementById('profName')?.value,
          phone: document.getElementById('profPhone')?.value,
          city: document.getElementById('profCity')?.value,
          monthly_income: document.getElementById('profIncome')?.value
        });
        showToast('Profile saved to Supabase!', 'success');
      } catch (err) {
        showToast(err?.message || 'Failed to save profile.', 'error');
      }
    });
  }
})();
