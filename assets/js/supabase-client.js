/**
 * SRS Financial Solutions — Supabase Client, Auth, Storage & Data Layer
 * Uses ONLY the public/publishable key. Privileged access is enforced via Supabase RLS & Auth JWTs.
 */
(function (globalScope) {
  'use strict';

  let _client = null;
  let _settingsCache = null;

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeFilename(name) {
    const clean = String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    return clean.slice(0, 120) || 'statement';
  }

  function getConfig() {
    const cfg = globalScope.__SRS_CONFIG__ || {};
    return {
      url: cfg.supabaseUrl || '',
      key: cfg.supabasePublishableKey || ''
    };
  }

  function getClient() {
    if (_client) return _client;
    const { url, key } = getConfig();
    if (!url || !key) {
      throw new Error('Supabase configuration is missing. Check assets/js/supabase-config.js.');
    }
    if (!globalScope.supabase || typeof globalScope.supabase.createClient !== 'function') {
      throw new Error('Supabase JS SDK is not loaded.');
    }
    _client = globalScope.supabase.createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return _client;
  }

  function isConfigured() {
    const { url, key } = getConfig();
    return Boolean(url && key && globalScope.supabase && typeof globalScope.supabase.createClient === 'function');
  }

  /* --------------------------------------------------------------------------
     PUBLIC WEBSITE DATA & BRANDING
     -------------------------------------------------------------------------- */
  async function getWebsiteSettings(force = false) {
    if (_settingsCache && !force) return _settingsCache;
    const sb = getClient();
    const { data, error } = await sb.from('website_settings').select('*').eq('id', 1).single();
    if (error) throw error;
    _settingsCache = data;
    return data;
  }

  async function getServices(category = null, includeInactive = false) {
    const sb = getClient();
    let q = sb.from('services').select('*').order('display_order', { ascending: true });
    if (category) q = q.eq('category', category);
    if (!includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function getFaqs(includeInactive = false) {
    const sb = getClient();
    let q = sb.from('faqs').select('*').order('display_order', { ascending: true });
    if (!includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function getLendingPartners(includeInactive = false) {
    const sb = getClient();
    let q = sb.from('lending_partners').select('*').order('display_order', { ascending: true });
    if (!includeInactive) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  /* --------------------------------------------------------------------------
     PUBLIC SUBMISSIONS (LEADS, APPLICATIONS, STATEMENT TRACKING)
     -------------------------------------------------------------------------- */
  function validateLeadInput(payload) {
    const fullName = String(payload.full_name || '').trim();
    const mobile = String(payload.mobile || '').trim();
    const digits = mobile.replace(/\D/g, '');
    const email = String(payload.email || '').trim();
    const service = String(payload.service_interested || '').trim();
    const message = String(payload.message || '').trim();

    if (fullName.length < 2 || fullName.length > 120) {
      return 'Please enter a valid full name (at least 2 characters).';
    }
    if (digits.length < 10 || digits.length > 15) {
      return 'Please enter a valid 10 to 15 digit mobile number.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180) {
      return 'Please enter a valid email address.';
    }
    if (service.length < 2) {
      return 'Please select a service of interest.';
    }
    if (message.length < 5 || message.length > 2000) {
      return 'Please enter a brief message (at least 5 characters).';
    }
    return null;
  }

  async function submitContactLead(payload) {
    if (payload.honeypot) {
      throw new Error('Spam check triggered.');
    }
    const validationErr = validateLeadInput(payload);
    if (validationErr) {
      throw new Error(validationErr);
    }

    const sb = getClient();
    const row = {
      full_name: String(payload.full_name).trim().slice(0, 120),
      mobile: String(payload.mobile).trim().slice(0, 24),
      email: String(payload.email).trim().slice(0, 180),
      service_interested: String(payload.service_interested).trim().slice(0, 120),
      message: String(payload.message).trim().slice(0, 2000),
      city: payload.city ? String(payload.city).trim().slice(0, 100) : null,
      requested_amount: payload.requested_amount ? String(payload.requested_amount).trim().slice(0, 80) : null,
      source: payload.source || 'popup',
      status: 'New',
      consent_given: true
    };

    const { error } = await sb.from('contact_leads').insert(row);
    if (error) throw error;
    return { ok: true };
  }

  async function submitLoanApplication(payload) {
    const sb = getClient();
    const user = await getCurrentUser().catch(() => null);
    const amountNum = Number(payload.amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      throw new Error('Please enter a valid loan amount.');
    }
    const row = {
      user_id: user ? user.id : null,
      applicant_name: String(payload.applicant_name || '').trim().slice(0, 120),
      phone: String(payload.phone || '').trim().slice(0, 24),
      email: String(payload.email || '').trim().slice(0, 180),
      lender: String(payload.lender || 'SRS Partner Network').trim().slice(0, 120),
      product: String(payload.product || 'Loan Application').trim().slice(0, 120),
      amount: amountNum,
      employment_type: payload.employment_type ? String(payload.employment_type).trim().slice(0, 80) : null,
      city: payload.city ? String(payload.city).trim().slice(0, 80) : null,
      status: 'Under Review'
    };
    const { error } = await sb.from('loan_applications').insert(row);
    if (error) throw error;
    return { ok: true };
  }

  async function recordStatementSubmission(uploadMeta, analysisSummary, optionalFile) {
    const sb = getClient();
    const user = await getCurrentUser().catch(() => null);
    const uploadId = globalScope.crypto && globalScope.crypto.randomUUID
      ? globalScope.crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
          const r = (Math.random() * 16) | 0;
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });

    let retentionDays = 30;
    try {
      const settings = await getWebsiteSettings();
      if (settings && Number.isInteger(settings.statement_retention_days)) {
        retentionDays = settings.statement_retention_days;
      }
    } catch (_) {
      retentionDays = 30;
    }
    const expiresAt = new Date(Date.now() + retentionDays * 86400000).toISOString();

    let storageBucket = null;
    let storagePath = null;
    const hasConsent = Boolean(uploadMeta.contact_consent);

    // Upload raw statement file ONLY to private bucket AND ONLY when user explicitly consents
    if (optionalFile && hasConsent) {
      const maxBytes = 20 * 1024 * 1024;
      if (optionalFile.size > maxBytes) {
        throw new Error('File exceeds maximum 20 MB storage upload limit.');
      }
      const path = `consented/${uploadId}/${sanitizeFilename(optionalFile.name)}`;
      const { error: upErr } = await sb.storage
        .from('statements')
        .upload(path, optionalFile, { upsert: false, contentType: optionalFile.type || undefined });
      if (upErr) {
        throw new Error(`Private statement upload failed: ${upErr.message}`);
      }
      storageBucket = 'statements';
      storagePath = path;
    }

    const uploadRow = {
      id: uploadId,
      user_id: user ? user.id : null,
      customer_name: hasConsent && uploadMeta.customer_name ? String(uploadMeta.customer_name).trim().slice(0, 120) : null,
      customer_contact: hasConsent && uploadMeta.customer_contact ? String(uploadMeta.customer_contact).trim().slice(0, 180) : null,
      contact_consent: hasConsent,
      file_name: String(uploadMeta.file_name || 'statement').slice(0, 255),
      file_format: String(uploadMeta.file_format || 'csv').toLowerCase(),
      file_size_bytes: typeof uploadMeta.file_size_bytes === 'number' ? uploadMeta.file_size_bytes : null,
      storage_bucket: storageBucket,
      storage_path: storagePath,
      bank_name: uploadMeta.bank_name ? String(uploadMeta.bank_name).slice(0, 120) : null,
      masked_account: uploadMeta.masked_account ? String(uploadMeta.masked_account).slice(0, 40) : null,
      statement_period_start: uploadMeta.statement_period_start || null,
      statement_period_end: uploadMeta.statement_period_end || null,
      extraction_method: uploadMeta.extraction_method || 'client_parser',
      processing_status: uploadMeta.processing_status || 'completed',
      analysis_status: uploadMeta.analysis_status || 'success',
      reconciliation_status: uploadMeta.reconciliation_status || 'unavailable',
      reconciliation_diff: typeof uploadMeta.reconciliation_diff === 'number' ? uploadMeta.reconciliation_diff : null,
      error_message: uploadMeta.error_message ? String(uploadMeta.error_message).slice(0, 1000) : null,
      retention_expires_at: expiresAt
    };

    const { error: insErr } = await sb.from('statement_uploads').insert(uploadRow);
    if (insErr) throw insErr;

    if (analysisSummary) {
      const analysisRow = Object.assign({ upload_id: uploadId }, analysisSummary);
      const { error: anaErr } = await sb.from('statement_analysis').insert(analysisRow);
      if (anaErr) throw anaErr;
    }

    return { uploadId, storagePath };
  }

  // Marker stored in statement_uploads.error_message so admins can filter user-reported problems
  const REPORTED_PROBLEM_TAG = '[USER_REPORTED_PROBLEM]';

  // A visitor reports that a statement was analysed wrongly and (with explicit consent) shares the file
  async function reportStatementProblem({ file, note, customerName, customerContact, summary, bankName, periodStart, periodEnd, reconciliationStatus }) {
    if (!file) throw new Error('No statement file to send.');
    const ext = String(file.name.split('.').pop() || '').toLowerCase();
    const fmt = ['pdf', 'csv', 'xls', 'xlsx'].includes(ext) ? ext : 'pdf';
    const message = [REPORTED_PROBLEM_TAG, note ? 'Note: ' + note : '', summary ? '(' + summary + ')' : '']
      .filter(Boolean).join(' ').slice(0, 1000);
    return recordStatementSubmission({
      file_name: file.name,
      file_format: fmt,
      file_size_bytes: file.size,
      contact_consent: true,
      customer_name: customerName || null,
      customer_contact: customerContact || null,
      bank_name: bankName || null,
      statement_period_start: periodStart || null,
      statement_period_end: periodEnd || null,
      extraction_method: fmt === 'pdf' ? 'pdf_text' : fmt === 'csv' ? 'csv_parser' : 'excel_parser',
      processing_status: 'partial',
      analysis_status: 'warning',
      reconciliation_status: ['matched', 'mismatch', 'unavailable'].includes(reconciliationStatus) ? reconciliationStatus : 'unavailable',
      error_message: message
    }, null, file);
  }

  /* --------------------------------------------------------------------------
     AUTH & PROFILE MANAGEMENT
     -------------------------------------------------------------------------- */
  async function getSession() {
    const sb = getClient();
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    return data.session;
  }

  async function getCurrentUser() {
    const sb = getClient();
    const { data, error } = await sb.auth.getUser();
    if (error) return null;
    return data.user || null;
  }

  async function getMyProfile() {
    const user = await getCurrentUser();
    if (!user) return null;
    const sb = getClient();
    const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).single();
    if (error) return null;
    return data;
  }

  async function signIn(email, password) {
    const sb = getClient();
    const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    try {
      await sb.rpc('record_my_login');
    } catch {
      // Non-fatal: login succeeds even if last_login_at RPC fails
    }
    return data;
  }

  async function signUp(email, password, meta = {}) {
    const sb = getClient();
    const { data, error } = await sb.auth.signUp({
      email: email.trim(),
      password,
      options: { data: meta }
    });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const sb = getClient();
    const { error } = await sb.auth.signOut();
    if (error) throw error;
  }

  function isAdminUser(user, profile) {
    if (!user) return false;
    const appRole = user.app_metadata && user.app_metadata.role;
    return appRole === 'admin' && (!profile || profile.role === 'admin');
  }

  async function requireAdmin(redirectUrl = 'login.html') {
    const user = await getCurrentUser();
    if (!user) {
      globalScope.location.replace(redirectUrl);
      return null;
    }
    const profile = await getMyProfile();
    if (!isAdminUser(user, profile)) {
      await signOut().catch(() => {});
      globalScope.location.replace(redirectUrl + '?error=unauthorized');
      return null;
    }
    return { user, profile };
  }

  async function updateMyProfile(patch) {
    const user = await getCurrentUser();
    if (!user) throw new Error('Not authenticated');
    const sb = getClient();
    const allowed = {};
    if (patch.full_name !== undefined) allowed.full_name = String(patch.full_name).trim().slice(0, 120);
    if (patch.username !== undefined) allowed.username = String(patch.username).trim().slice(0, 60) || null;
    if (patch.phone !== undefined) allowed.phone = String(patch.phone).trim().slice(0, 30) || null;
    if (patch.city !== undefined) allowed.city = String(patch.city).trim().slice(0, 80) || null;
    if (patch.avatar_url !== undefined) allowed.avatar_url = patch.avatar_url;
    if (patch.monthly_income !== undefined && Number.isFinite(Number(patch.monthly_income))) {
      allowed.monthly_income = Number(patch.monthly_income);
    }

    const { data, error } = await sb.from('profiles').update(allowed).eq('id', user.id).select().single();
    if (error) throw error;
    return data;
  }

  async function updateMyEmail(newEmail) {
    const sb = getClient();
    const { data, error } = await sb.auth.updateUser({ email: String(newEmail).trim() });
    if (error) throw error;
    return data;
  }

  async function changeMyPassword(currentPassword, newPassword) {
    const user = await getCurrentUser();
    if (!user || !user.email) throw new Error('Not authenticated');
    if (String(newPassword || '').length < 8) {
      throw new Error('New password must be at least 8 characters long.');
    }
    const sb = getClient();
    const { error: verifyErr } = await sb.auth.signInWithPassword({
      email: user.email,
      password: currentPassword
    });
    if (verifyErr) {
      throw new Error('Current password is incorrect.');
    }
    const { data, error } = await sb.auth.updateUser({ password: newPassword });
    if (error) throw error;
    return data;
  }

  /* --------------------------------------------------------------------------
     ADMIN OPERATIONS (RLS-ENFORCED)
     -------------------------------------------------------------------------- */
  async function logAdminActivity(action, entityType, entityId = null, details = {}) {
    try {
      const user = await getCurrentUser();
      if (!user) return;
      const sb = getClient();
      await sb.from('admin_activity_logs').insert({
        admin_id: user.id,
        admin_email: user.email,
        action,
        entity_type: entityType,
        entity_id: entityId ? String(entityId) : null,
        details
      });
    } catch (_) {
      // Never block UI if audit log fails silently, though RLS permits admin inserts
    }
  }

  async function uploadBrandingAsset(file, folder = 'logos') {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'];
    if (!allowed.includes(file.type)) {
      throw new Error('Only PNG, JPG, WebP, SVG, or ICO image files are allowed.');
    }
    if (file.size > 2 * 1024 * 1024) {
      throw new Error('Image size must be 2 MB or less.');
    }
    const sb = getClient();
    const path = `${folder}/${Date.now()}-${sanitizeFilename(file.name)}`;
    const { error } = await sb.storage.from('branding').upload(path, file, {
      upsert: false,
      contentType: file.type
    });
    if (error) throw error;
    const { data } = sb.storage.from('branding').getPublicUrl(path);
    return data.publicUrl;
  }

  async function getSignedStatementUrl(storagePath, expiresSeconds = 60) {
    const sb = getClient();
    const { data, error } = await sb.storage.from('statements').createSignedUrl(storagePath, expiresSeconds);
    if (error) throw error;
    return data.signedUrl;
  }

  async function deleteStatementUpload(id, storagePath) {
    const sb = getClient();
    if (storagePath) {
      try { await sb.storage.from('statements').remove([storagePath]); } catch { /* ignore */ }
    }
    const { error } = await sb.from('statement_uploads').delete().eq('id', id);
    if (error) throw error;
    await logAdminActivity('delete', 'statement_uploads', id, { storagePath });
  }

  async function purgeExpiredStatements() {
    const sb = getClient();
    const { data, error } = await sb.rpc('purge_expired_statement_records');
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (row && Array.isArray(row.expired_storage_paths) && row.expired_storage_paths.length) {
      try { await sb.storage.from('statements').remove(row.expired_storage_paths); } catch { /* ignore */ }
    }
    await logAdminActivity('purge_expired', 'statement_uploads', null, row || {});
    return row;
  }

  globalScope.SRSSupabase = {
    isConfigured,
    getClient,
    escapeHtml,
    sanitizeFilename,
    getWebsiteSettings,
    getServices,
    getFaqs,
    getLendingPartners,
    submitContactLead,
    submitLoanApplication,
    recordStatementSubmission,
    reportStatementProblem,
    REPORTED_PROBLEM_TAG,
    getSession,
    getCurrentUser,
    getMyProfile,
    signIn,
    signUp,
    signOut,
    isAdminUser,
    requireAdmin,
    updateMyProfile,
    updateMyEmail,
    changeMyPassword,
    logAdminActivity,
    uploadBrandingAsset,
    getSignedStatementUrl,
    deleteStatementUpload,
    purgeExpiredStatements
  };
})(typeof window !== 'undefined' ? window : globalThis);
