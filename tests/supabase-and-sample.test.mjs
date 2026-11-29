import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

const ROOT = process.cwd();

// Load UMD statement engine
const sandbox = { window: {}, globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/js/statement-engine.js'), 'utf8'), sandbox);
const E = sandbox.SRSStatementEngine;

function loadEnvLocal() {
  const envPath = path.join(ROOT, '.env.local');
  const out = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in out)) out[key] = val;
    }
  }
  return out;
}

const env = loadEnvLocal();

test('31-row sample HDFC Q1 2026 dataset produces accurate metrics, ABB, returns, and exact reconciliation', () => {
  const sampleMatrix = [
    ['HDFC BANK LTD', '', '', '', '', '', ''],
    ['Account Holder: SAMPLE DEMO ACCOUNT', '', 'Account No: XXXX-XXXX-4921', '', '', '', ''],
    ['Date', 'Value Date', 'Description', 'Ref No', 'Debit', 'Credit', 'Balance'],
    ['01/01/2026', '01/01/2026', 'Opening Balance', '', '', '', '22,500.00'],
    ['01/01/2026', '01/01/2026', 'NEFT CR SALARY INFOSYS LIMITED JAN', 'NEFT2601011', '', '1,20,000.00', '1,42,500.00'],
    ['02/01/2026', '02/01/2026', 'UPI/HDFC0001/RENT JAN FLATS/KUMAR R', 'UPI6010202', '24,000.00', '', '1,18,500.00'],
    ['03/01/2026', '03/01/2026', 'ACH/HDFC HOME LOAN EMI/HL00928371', 'ACH9928371', '18,500.00', '', '1,00,000.00'],
    ['05/01/2026', '05/01/2026', 'UPI/BLINKIT INSTANT GROCERIES', 'UPI6010504', '1,420.00', '', '98,580.00'],
    ['07/01/2026', '07/01/2026', 'UPI/NETFLIX RECURRING SUBSCRIPTION', 'UPI6010705', '649.00', '', '97,931.00'],
    ['10/01/2026', '10/01/2026', 'ECS/BAJAJ FINANCE PL EMI/883921', 'ECS883921', '6,200.00', '', '91,731.00'],
    ['12/01/2026', '12/01/2026', 'UPI/AIRTEL FIBER BROADBAND BILL', 'UPI6011207', '1,179.00', '', '90,552.00'],
    ['15/01/2026', '15/01/2026', 'ACH/ZERODHA BROKING MUTUAL FUND SIP', 'ACH5512901', '15,000.00', '', '75,552.00'],
    ['18/01/2026', '18/01/2026', 'SELF TRANSFER TO SBI OWN ACCOUNT', 'IMPS60118', '10,000.00', '', '65,552.00'],
    ['21/01/2026', '21/01/2026', 'UPI/D-MART RETAIL HYPERMARKET', 'UPI6012110', '6,850.00', '', '58,702.00'],
    ['25/01/2026', '25/01/2026', 'ACH RETURN CHQ/ECS INSUFFICIENT CHG', 'RTN260125', '590.00', '', '58,112.00'],
    ['29/01/2026', '29/01/2026', 'NEFT CR DIVIDEND TCS EQUITY SHARES', 'NEFT260129', '', '3,200.00', '61,312.00'],
    ['01/02/2026', '01/02/2026', 'NEFT CR SALARY INFOSYS LIMITED FEB', 'NEFT2602011', '', '1,20,000.00', '1,81,312.00'],
    ['02/02/2026', '02/02/2026', 'UPI/HDFC0001/RENT FEB FLATS/KUMAR R', 'UPI6020202', '24,000.00', '', '1,57,312.00'],
    ['03/02/2026', '03/02/2026', 'ACH/HDFC HOME LOAN EMI/HL00928371', 'ACH9928372', '18,500.00', '', '1,38,812.00'],
    ['07/02/2026', '07/02/2026', 'UPI/NETFLIX RECURRING SUBSCRIPTION', 'UPI6020705', '649.00', '', '1,38,163.00'],
    ['10/02/2026', '10/02/2026', 'ECS/BAJAJ FINANCE PL EMI/883921', 'ECS883922', '6,200.00', '', '1,31,963.00'],
    ['12/02/2026', '12/02/2026', 'UPI/AIRTEL FIBER BROADBAND BILL', 'UPI6021207', '1,179.00', '', '1,30,784.00'],
    ['15/02/2026', '15/02/2026', 'ACH/ZERODHA BROKING MUTUAL FUND SIP', 'ACH5512902', '15,000.00', '', '1,15,784.00'],
    ['22/02/2026', '22/02/2026', 'UPI/ZEPTO GROCERIES ORDER', 'UPI6022210', '3,120.00', '', '1,12,664.00'],
    ['27/02/2026', '27/02/2026', 'REFUND/AMAZON PAY RETURN CREDIT', 'AMZ602271', '', '1,499.00', '1,14,163.00'],
    ['01/03/2026', '01/03/2026', 'NEFT CR SALARY INFOSYS LIMITED MAR', 'NEFT2603011', '', '1,20,000.00', '2,34,163.00'],
    ['02/03/2026', '02/03/2026', 'UPI/HDFC0001/RENT MAR FLATS/KUMAR R', 'UPI6030202', '24,000.00', '', '2,10,163.00'],
    ['03/03/2026', '03/03/2026', 'ACH/HDFC HOME LOAN EMI/HL00928371', 'ACH9928373', '18,500.00', '', '1,91,663.00'],
    ['07/03/2026', '07/03/2026', 'UPI/NETFLIX RECURRING SUBSCRIPTION', 'UPI6030705', '649.00', '', '1,91,014.00'],
    ['10/03/2026', '10/03/2026', 'ECS/BAJAJ FINANCE PL EMI/883921', 'ECS883923', '6,200.00', '', '1,84,814.00'],
    ['12/03/2026', '12/03/2026', 'UPI/AIRTEL FIBER BROADBAND BILL', 'UPI6031207', '1,179.00', '', '1,83,635.00'],
    ['15/03/2026', '15/03/2026', 'ACH/ZERODHA BROKING MUTUAL FUND SIP', 'ACH5512903', '15,000.00', '', '1,68,635.00'],
    ['20/03/2026', '20/03/2026', 'AUTOSWEEP MOD TRF TO LINKED FD', 'SWP603201', '25,000.00', '', '1,43,635.00'],
    ['25/03/2026', '25/03/2026', 'UPI/STAR HEALTH INSURANCE PREMIUM', 'UPI6032512', '12,500.00', '', '1,31,135.00'],
    ['29/03/2026', '29/03/2026', 'IMPS CR CASHBACK REWARD CREDIT', 'IMPS60329', '', '1,850.00', '1,32,985.00'],
    ['31/03/2026', '31/03/2026', 'Closing Balance', '', '', '', '1,32,985.00']
  ];

  const norm = E.normalizeMatrixToTransactions(sampleMatrix, { fileName: 'sample_hdfc_q1_2026.csv' });
  const report = E.analyzeTransactions(norm);

  assert.equal(report.metadata.bankName, 'HDFC Bank');
  assert.equal(report.summary.totalTransactions, 31);
  assert.equal(report.summary.creditCount, 6);
  assert.equal(report.summary.debitCount, 25);
  assert.equal(E.paiseToRupees(report.reconciliation.openingBalancePaise), 22500);
  assert.equal(E.paiseToRupees(report.reconciliation.statementClosingPaise), 132985);
  assert.equal(E.paiseToRupees(report.summary.totalCreditPaise), 366549);
  assert.equal(E.paiseToRupees(report.summary.totalDebitPaise), 256064);

  // Min / Max balance
  assert.equal(E.paiseToRupees(report.summary.minBalance.paise), 58112);
  assert.equal(E.paiseToRupees(report.summary.maxBalance.paise), 234163);

  // Reconciliation: 22500 + 366549 - 256064 = 132985 -> exact 0 diff
  assert.equal(report.reconciliation.status, 'matched');
  assert.equal(report.reconciliation.differencePaise, 0);

  // ABB Daily Closing Balance across transaction span (2026-01-01 to 2026-03-29 -> 88 days)
  assert.equal(report.summary.abb.method, 'daily_closing_balance');
  assert.equal(report.summary.abb.dayCount, 88);
  assert.ok(E.paiseToRupees(report.summary.abb.abbPaise) > 58112);

  // Context-aware Return analysis: excludes Amazon refund, includes ACH return charge
  assert.equal(report.returnAnalysis.count, 1);
  assert.equal(E.paiseToRupees(report.returnAnalysis.totalAmountPaise), 590);

  // ACH & ECS (7 ACH rows; 4 ECS rows including CHQ/ECS return)
  assert.equal(report.achAnalysis.count, 7);
  assert.equal(report.achAnalysis.returnCount, 1);
  assert.equal(report.ecsAnalysis.count, 4);

  // Self-transfer (1 confirmed + 1 probable autosweep)
  assert.equal(report.selfTransactionAnalysis.confirmedCount, 1);
  assert.equal(report.selfTransactionAnalysis.probableCount, 1);

  // Repeated groups & Cash flow stability
  assert.ok(report.repeatedTransactionAnalysis.groupCount >= 5);
  assert.equal(report.monthlySummary.length, 3);
  assert.equal(E.paiseToRupees(report.summary.netCashFlowPaise), 110485);
  assert.equal(report.cashFlowStability.surplusMonths, 3);
  assert.equal(report.cashFlowStability.deficitMonths, 0);
  assert.equal(report.cashFlowStability.balanceTrend, 'Upward Trend');
});

const hasLiveSupabase = Boolean(env.SUPABASE_URL && (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY));

test('Live Supabase RLS, Auth, Storage, and CRUD lifecycle', { skip: !hasLiveSupabase }, async () => {
  const url = env.SUPABASE_URL.replace(/\/$/, '');
  const apiKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;

  async function sbFetch(relPath, { method = 'GET', token = apiKey, headers = {}, body } = {}) {
    const res = await fetch(`${url}${relPath}`, {
      method,
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${token}`,
        ...headers
      },
      body
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, ok: res.ok, data };
  }

  // 1. Public read tables succeed for anon
  const pubChecks = await Promise.all([
    sbFetch('/rest/v1/website_settings?select=website_name,partner_count_label&limit=1'),
    sbFetch('/rest/v1/services?select=id,category&is_active=eq.true'),
    sbFetch('/rest/v1/faqs?select=id,category&is_active=eq.true'),
    sbFetch('/rest/v1/lending_partners?select=id,name&is_active=eq.true')
  ]);
  for (const r of pubChecks) {
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data) && r.data.length >= 1);
  }
  assert.ok(pubChecks[2].data.length >= 25, 'Expected >= 25 active FAQs');
  assert.ok(pubChecks[3].data.length >= 15, 'Expected >= 15 active lending partners');

  // 2. Private tables deny anon SELECT
  for (const tbl of ['contact_leads', 'statement_uploads', 'statement_analysis', 'profiles', 'admin_activity_logs']) {
    const r = await sbFetch(`/rest/v1/${tbl}?select=id&limit=1`);
    assert.ok(r.status === 401 || r.status === 403, `Expected anon SELECT denied on ${tbl}, got ${r.status}`);
  }

  // 3. Anon can INSERT valid contact_lead, and invalid lead fails check constraints
  const markerEmail = `test.lead.${Date.now()}@example.com`;
  const validLead = await sbFetch('/rest/v1/contact_leads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      full_name: 'Automated Test Lead',
      mobile: '9876543210',
      email: markerEmail,
      service_interested: 'Bank Statement Analysis',
      message: 'Automated integration test lead check.',
      source: 'popup',
      status: 'New',
      consent_given: true
    })
  });
  assert.equal(validLead.status, 201);

  const invalidLead = await sbFetch('/rest/v1/contact_leads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      full_name: 'Automated Test Lead',
      mobile: '123',
      email: 'not-an-email',
      service_interested: 'Bank Statement Analysis',
      message: 'ok',
      status: 'Converted',
      consent_given: true
    })
  });
  assert.ok(invalidLead.status >= 400, 'Invalid contact lead must be rejected');

  // 4. Anon can INSERT statement_uploads + statement_analysis with client UUID
  const uploadId = crypto.randomUUID();
  const insUpload = await sbFetch('/rest/v1/statement_uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      id: uploadId,
      file_name: 'autotest_statement.csv',
      file_format: 'csv',
      file_size_bytes: 512,
      bank_name: 'HDFC Bank',
      extraction_method: 'csv_parser',
      processing_status: 'completed',
      analysis_status: 'success',
      reconciliation_status: 'matched',
      reconciliation_diff: 0
    })
  });
  assert.equal(insUpload.status, 201);

  const insAnalysis = await sbFetch('/rest/v1/statement_analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      upload_id: uploadId,
      total_transactions: 2,
      credit_count: 1,
      debit_count: 1,
      total_credit: 50000,
      total_debit: 5000,
      net_cash_flow: 45000,
      abb_amount: 45000,
      abb_method: 'daily_closing_balance',
      expected_closing_balance: 45000,
      closing_balance: 45000
    })
  });
  assert.equal(insAnalysis.status, 201);

  // 5. Non-admin customer isolation check (create temporary user, test denial, clean up)
  let tempUserId = null;
  const tempEmail = `cust.test.${Date.now()}@example.com`;
  const signupRes = await sbFetch('/auth/v1/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: tempEmail, password: 'TestCustomer#2026!' })
  });
  if (signupRes.ok && signupRes.data?.access_token) {
    tempUserId = signupRes.data.user?.id || null;
    const custToken = signupRes.data.access_token;

    const custReadLeads = await sbFetch('/rest/v1/contact_leads?select=id&limit=1', { token: custToken });
    assert.ok(custReadLeads.status === 401 || custReadLeads.status === 403 || (Array.isArray(custReadLeads.data) && custReadLeads.data.length === 0));

    const custPatchSettings = await sbFetch('/rest/v1/website_settings?id=eq.1', {
      method: 'PATCH',
      token: custToken,
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ website_name: 'Hacked Co' })
    });
    assert.ok(custPatchSettings.status === 401 || custPatchSettings.status === 403 || (Array.isArray(custPatchSettings.data) && custPatchSettings.data.length === 0));

    const custStorageList = await sbFetch('/storage/v1/object/list/statements', {
      method: 'POST',
      token: custToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: '', limit: 10 })
    });
    assert.ok(custStorageList.status >= 400 || (Array.isArray(custStorageList.data) && custStorageList.data.length === 0));
  }

  // 6. Admin login, CRUD, private Storage signed URL, and full cleanup
  if (env.TEST_ADMIN_EMAIL && env.TEST_ADMIN_PASSWORD) {
    const loginRes = await sbFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: env.TEST_ADMIN_EMAIL, password: env.TEST_ADMIN_PASSWORD })
    });
    assert.equal(loginRes.status, 200, 'Admin sign-in must succeed');
    const adminToken = loginRes.data.access_token;

    // Admin reads & cleans up test lead
    const findLead = await sbFetch(`/rest/v1/contact_leads?email=eq.${encodeURIComponent(markerEmail)}&select=id,status`, {
      token: adminToken
    });
    assert.equal(findLead.status, 200);
    assert.equal(findLead.data.length, 1);
    const leadId = findLead.data[0].id;

    const updLead = await sbFetch(`/rest/v1/contact_leads?id=eq.${leadId}`, {
      method: 'PATCH',
      token: adminToken,
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'Contacted' })
    });
    assert.equal(updLead.status, 200);
    assert.equal(updLead.data[0].status, 'Contacted');

    await sbFetch(`/rest/v1/contact_leads?id=eq.${leadId}`, { method: 'DELETE', token: adminToken });

    // Private statements storage bucket: upload as anon (consented), verify anon CANNOT download, Admin CAN create signed URL & download
    const storagePath = `consented/autotest-${uploadId}.csv`;
    const upFile = await sbFetch(`/storage/v1/object/statements/${storagePath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: 'Date,Description,Debit,Credit,Balance\n01/01/2026,Test,0,1000,1000\n'
    });
    assert.equal(upFile.status, 200);

    const anonDownload = await sbFetch(`/storage/v1/object/statements/${storagePath}`);
    assert.ok(anonDownload.status === 400 || anonDownload.status === 401 || anonDownload.status === 403 || anonDownload.status === 404);

    const signRes = await sbFetch(`/storage/v1/object/sign/statements/${storagePath}`, {
      method: 'POST',
      token: adminToken,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 })
    });
    assert.equal(signRes.status, 200);
    assert.ok(signRes.data?.signedURL);

    const signedDownload = await fetch(`${url}/storage/v1${signRes.data.signedURL}`);
    assert.equal(signedDownload.status, 200);

    // Public branding bucket upload & delete by admin
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const brandPath = `test/pixel-${Date.now()}.png`;
    const brandUp = await sbFetch(`/storage/v1/object/branding/${brandPath}`, {
      method: 'POST',
      token: adminToken,
      headers: { 'Content-Type': 'image/png', 'x-upsert': 'true' },
      body: pngBytes
    });
    assert.equal(brandUp.status, 200);
    const brandPub = await fetch(`${url}/storage/v1/object/public/branding/${brandPath}`);
    assert.equal(brandPub.status, 200);
    await sbFetch(`/storage/v1/object/branding/${brandPath}`, { method: 'DELETE', token: adminToken });

    // Clean up test statement object & rows
    await sbFetch(`/storage/v1/object/statements/${storagePath}`, { method: 'DELETE', token: adminToken });
    await sbFetch(`/rest/v1/statement_uploads?id=eq.${uploadId}`, { method: 'DELETE', token: adminToken });
  }

  // Clean up temporary customer user if Management token is present
  if (tempUserId && env.SUPABASE_ACCESS_TOKEN && env.SUPABASE_PROJECT_REF) {
    await fetch(`https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_REF}/database/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query: `delete from auth.users where id = '${tempUserId}';` })
    });
  }
});
