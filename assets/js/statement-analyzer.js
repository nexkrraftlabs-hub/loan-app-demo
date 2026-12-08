/**
 * SRS Financial Solutions — Bank Statement Analyzer UI Controller
 * Coordinates multi-bank CSV, Excel (XLS/XLSX), Text PDF, Password-Protected PDF,
 * and Scanned PDF (OCR) extraction using SRSStatementEngine + Supabase upload logging.
 */
(function () {
  'use strict';

  const E = window.SRSStatementEngine;
  const esc = (v) => (window.SRSSupabase ? window.SRSSupabase.escapeHtml(v) : String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])));

  let currentReport = null;
  let fullReportSnapshot = null;
  let filteredTransactions = [];
  let currentPage = 1;
  const itemsPerPage = 15;

  let cashFlowChartInstance = null;
  let balanceTrendChartInstance = null;
  let categoryChartInstance = null;

  // Ephemeral PDF retry state (password itself is NEVER stored in persistent storage or state)
  let pendingPdfBytes = null;
  let pendingPdfMeta = null;

  // The statement file currently on screen (kept in memory only, for an optional "Report a problem")
  let currentSourceFile = null;
  let editingRid = null;

  document.addEventListener('DOMContentLoaded', () => {
    initDropZone();
    initSampleDataTrigger();
    initTableFilters();
    initDateRangeControls();
    initPdfPasswordPrompt();
    initHomepagePreviewCharts();
    initTxnEditor();
    initReportProblem();
  });

  function initHomepagePreviewCharts() {
    const cfCanvas = document.getElementById('homeCashFlowChart');
    const expCanvas = document.getElementById('homeExpenseDonutChart');
    if (!cfCanvas || !expCanvas || typeof Chart === 'undefined') return;

    new Chart(cfCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
        datasets: [
          {
            label: 'Total Credits',
            data: [120000, 121499, 121850, 134000, 128500, 142000],
            backgroundColor: '#059669',
            borderRadius: 5,
            barPercentage: 0.65
          },
          {
            label: 'Total Debits',
            data: [92844, 86247, 102827, 94500, 89200, 96400],
            backgroundColor: '#1E40AF',
            borderRadius: 5,
            barPercentage: 0.65
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { boxWidth: 10, font: { family: 'Inter', size: 11, weight: '600' } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ₹ ${Number(ctx.raw).toLocaleString('en-IN')}` } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { family: 'Inter', size: 10 } } },
          y: {
            ticks: { callback: (v) => (v >= 1000 ? v / 1000 + 'K' : v), font: { family: 'Inter', size: 10 } },
            grid: { color: '#F1F5F9' }
          }
        }
      }
    });

    new Chart(expCanvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: ['Loan EMIs', 'Rent', 'Groceries', 'Utilities', 'Healthcare/Ins', 'Others'],
        datasets: [{
          data: [28, 26, 16, 10, 9, 11],
          backgroundColor: ['#1D4ED8', '#059669', '#0EA5E9', '#6366F1', '#F59E0B', '#CBD5E1'],
          borderWidth: 2,
          borderColor: '#FFFFFF'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '72%',
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw}%` } }
        }
      }
    });
  }

  /* ==========================================================================
     DROP ZONE & FILE UPLOAD HANDLER
     ========================================================================== */
  function initDropZone() {
    const dropZone = document.getElementById('statementDropZone');
    const fileInput = document.getElementById('statementFileInput');
    if (!dropZone || !fileInput) return;

    ['dragenter', 'dragover'].forEach(ev => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.add('border-primary', 'bg-light');
      });
    });

    ['dragleave', 'drop'].forEach(ev => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.remove('border-primary', 'bg-light');
      });
    });

    dropZone.addEventListener('drop', (e) => {
      const files = e.dataTransfer.files;
      if (files && files.length) handleUploadedFile(files[0]);
    });

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) {
        handleUploadedFile(e.target.files[0]);
        e.target.value = '';
      }
    });
  }

  function setProcessingProgress(visible, title = '', detail = '', pct = 0) {
    const box = document.getElementById('statementProcessingBox');
    const titleEl = document.getElementById('statementProgressTitle');
    const detailEl = document.getElementById('statementProgressDetail');
    const barEl = document.getElementById('statementProgressBar');
    if (!box) return;
    box.classList.toggle('d-none', !visible);
    if (titleEl) titleEl.textContent = title;
    if (detailEl) detailEl.textContent = detail;
    if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }

  function getUploadConsentMeta() {
    const consentEl = document.getElementById('stmtShareConsent');
    const nameEl = document.getElementById('stmtCustomerName');
    const contactEl = document.getElementById('stmtCustomerContact');
    const consented = Boolean(consentEl && consentEl.checked);
    return {
      contact_consent: consented,
      customer_name: consented && nameEl ? nameEl.value.trim() : null,
      customer_contact: consented && contactEl ? contactEl.value.trim() : null
    };
  }

  async function handleUploadedFile(file) {
    if (!E) {
      showToast('Statement engine is not loaded.', 'error');
      return;
    }

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const supported = ['csv', 'xlsx', 'xls', 'pdf'];
    if (!supported.includes(ext)) {
      showToast('Unsupported format. Please upload a PDF, CSV, XLS, or XLSX bank statement.', 'error');
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      showToast('File size exceeds 20 MB limit.', 'error');
      return;
    }

    const consentMeta = getUploadConsentMeta();
    if (consentMeta.contact_consent && (!consentMeta.customer_name || !consentMeta.customer_contact)) {
      showToast('Please enter your Name and Mobile/Email to share your statement securely with an advisor, or uncheck advisor sharing.', 'error');
      return;
    }

    currentSourceFile = file;
    setProcessingProgress(true, `Reading ${file.name}...`, 'Extracting rows locally in browser memory', 20);

    try {
      if (ext === 'csv') {
        await parseCSVFile(file, consentMeta);
      } else if (ext === 'xlsx' || ext === 'xls') {
        await parseExcelFile(file, ext, consentMeta);
      } else if (ext === 'pdf') {
        const buffer = await file.arrayBuffer();
        await parsePdfBuffer(new Uint8Array(buffer), { file, ext, consentMeta }, undefined);
      }
    } catch (err) {
      setProcessingProgress(false);
      await logStatementFailure(file, ext, consentMeta, err.message || 'Extraction error');
      showExtractionErrorModal(file.name, err.message || 'Unable to reliably extract transactions from this statement.');
    }
  }

  function parseCSVFile(file, consentMeta) {
    return new Promise((resolve, reject) => {
      if (typeof Papa === 'undefined') {
        return reject(new Error('CSV parser library not loaded.'));
      }
      Papa.parse(file, {
        header: false,
        skipEmptyLines: true,
        complete: async (results) => {
          try {
            const norm = E.normalizeMatrixToTransactions(results.data, { fileName: file.name });
            if (!norm.transactions.length) {
              throw new Error(norm.warnings.join(' ') || 'No valid bank transaction rows detected in CSV.');
            }
            const report = E.analyzeTransactions(norm);
            await finalizeStatementAnalysis(report, {
              file,
              fileFormat: 'csv',
              extractionMethod: 'csv_parser',
              consentMeta
            });
            resolve();
          } catch (e) {
            reject(e);
          }
        },
        error: (err) => reject(new Error(err?.message || 'CSV file could not be read.'))
      });
    });
  }

  async function parseExcelFile(file, ext, consentMeta) {
    if (typeof XLSX === 'undefined') {
      throw new Error('Excel parser library not loaded.');
    }
    const buf = await file.arrayBuffer();
    const workbook = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: false });
    let bestNorm = null;

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
      const norm = E.normalizeMatrixToTransactions(matrix, { fileName: file.name });
      if (norm.transactions.length > 0 && (!bestNorm || norm.transactions.length > bestNorm.transactions.length)) {
        bestNorm = norm;
      }
    }

    if (!bestNorm || !bestNorm.transactions.length) {
      throw new Error('Could not locate valid Date, Description, and Debit/Credit columns in the Excel workbook.');
    }

    const report = E.analyzeTransactions(bestNorm);
    await finalizeStatementAnalysis(report, {
      file,
      fileFormat: ext,
      extractionMethod: 'excel_parser',
      consentMeta
    });
  }

  async function parsePdfBuffer(uint8Bytes, meta, password) {
    if (typeof pdfjsLib === 'undefined') {
      throw new Error('PDF parser library (PDF.js) is not loaded.');
    }
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    setProcessingProgress(true, `Opening ${meta.file.name}...`, 'Checking PDF encryption & structure', 30);

    let pdfDoc;
    try {
      const loadingTask = pdfjsLib.getDocument({
        data: uint8Bytes.slice(),
        password: password || undefined
      });
      pdfDoc = await loadingTask.promise;
    } catch (err) {
      if (err && (err.name === 'PasswordException' || /password/i.test(err.message || ''))) {
        setProcessingProgress(false);
        pendingPdfBytes = uint8Bytes;
        pendingPdfMeta = meta;
        const isIncorrect = err.code === 2 || /incorrect/i.test(err.message || '');
        openPdfPasswordModal(
          meta.file.name,
          isIncorrect ? 'Incorrect password entered. Please verify your PDF password and try again.' : ''
        );
        return;
      }
      throw err;
    }

    // Clear ephemeral PDF retry buffer immediately once unlocked
    pendingPdfBytes = null;
    pendingPdfMeta = null;
    closePdfPasswordModal();

    const numPages = pdfDoc.numPages;
    const pagesItems = [];
    let totalChars = 0;

    for (let p = 1; p <= numPages; p++) {
      setProcessingProgress(true, `Extracting text (Page ${p} of ${numPages})`, 'Reading tabular columns across PDF pages', 30 + Math.round((p / numPages) * 35));
      try {
        const page = await pdfDoc.getPage(p);
        const tc = await page.getTextContent();
        const items = (tc.items || []).filter(it => typeof it.str === 'string').map(it => {
          const tx = it.transform || [1, 0, 0, 1, 0, 0];
          return {
            str: it.str || '',
            x: tx[4] || 0,
            y: tx[5] || 0,
            width: it.width || 0,
            h: Math.abs(it.height || tx[3] || tx[0] || 8)
          };
        });
        totalChars += items.map(i => i.str.trim()).join('').length;
        pagesItems.push(items);
      } catch (pageErr) {
        pagesItems.push([]);
      }
    }

    let extractionMethod = 'pdf_text';
    let norm = pickBestNormalization(pagesItems, meta.file.name);

    // If scanned / image-based PDF (very little text or zero extracted rows), run client-side OCR
    if ((totalChars < 60 || norm.transactions.length === 0) && typeof Tesseract !== 'undefined') {
      extractionMethod = 'pdf_ocr';
      let ocrText = '';
      let confidenceSum = 0;
      const pagesToScan = Math.min(numPages, 12); // bounded for browser responsiveness

      for (let p = 1; p <= pagesToScan; p++) {
        setProcessingProgress(true, `Running OCR on Scanned PDF (Page ${p}/${pagesToScan})`, 'Image-based statement detected — recognizing text locally in browser', 65 + Math.round((p / pagesToScan) * 30));
        const page = await pdfDoc.getPage(p);
        const viewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        const ocrRes = await Tesseract.recognize(canvas, 'eng');
        ocrText += '\n' + (ocrRes.data?.text || '');
        confidenceSum += ocrRes.data?.confidence || 0;
      }

      const avgConf = pagesToScan ? Math.round(confidenceSum / pagesToScan) : 0;
      const ocrParsed = E.parseUnstructuredTextLines(ocrText);
      norm = E.normalizeMatrixToTransactions(ocrParsed.matrix, { fileName: meta.file.name });
      norm.warnings.push(`Extracted via browser OCR (average confidence: ${avgConf}%). Please review transactions and reconciliation carefully.`);
      if (numPages > pagesToScan) {
        norm.warnings.push(`OCR processed first ${pagesToScan} of ${numPages} pages.`);
      }
    }

    if (!norm.transactions.length) {
      throw new Error('No transaction table could be reliably extracted from this PDF. If it is a scanned document with low contrast, try exporting CSV or Excel from netbanking.');
    }

    const report = E.analyzeTransactions(norm);
    await finalizeStatementAnalysis(report, {
      file: meta.file,
      fileFormat: 'pdf',
      extractionMethod,
      consentMeta: meta.consentMeta
    });
  }

  // Try every plausible reading of the PDF (each header layout + line parser) and keep the one
  // whose amounts agree best with the printed running balance.
  function pickBestNormalization(pagesItems, fileName) {
    return E.extractBestFromPdfItems(pagesItems, { fileName });
  }

  /* ==========================================================================
     PDF PASSWORD PROMPT (NEVER PERSISTS PASSWORD)
     ========================================================================== */
  function initPdfPasswordPrompt() {
    const form = document.getElementById('pdfPasswordForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('pdfPasswordInput');
      const pw = input ? input.value : '';
      // Clear password field immediately so it is never kept in DOM
      if (input) input.value = '';
      if (!pendingPdfBytes || !pendingPdfMeta) {
        closePdfPasswordModal();
        return;
      }
      try {
        await parsePdfBuffer(pendingPdfBytes, pendingPdfMeta, pw);
      } catch (err) {
        setProcessingProgress(false);
        await logStatementFailure(pendingPdfMeta.file, 'pdf', pendingPdfMeta.consentMeta, err.message || 'PDF unlock failed');
        pendingPdfBytes = null;
        pendingPdfMeta = null;
        closePdfPasswordModal();
        showExtractionErrorModal('PDF Statement', err.message || 'Could not extract PDF.');
      }
    });
  }

  function openPdfPasswordModal(fileName, errorMsg = '') {
    const modalEl = document.getElementById('pdfPasswordModal');
    if (!modalEl || typeof bootstrap === 'undefined') return;
    const nameEl = document.getElementById('pdfPasswordFileName');
    const errEl = document.getElementById('pdfPasswordError');
    const inputEl = document.getElementById('pdfPasswordInput');
    if (nameEl) nameEl.textContent = fileName;
    if (inputEl) inputEl.value = '';
    if (errEl) {
      errEl.textContent = errorMsg;
      errEl.classList.toggle('d-none', !errorMsg);
    }
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }

  function closePdfPasswordModal() {
    const modalEl = document.getElementById('pdfPasswordModal');
    if (!modalEl || typeof bootstrap === 'undefined') return;
    const inst = bootstrap.Modal.getInstance(modalEl);
    if (inst) inst.hide();
  }

  function showExtractionErrorModal(fileName, message) {
    if (typeof window.showModal === 'function') {
      window.showModal('stmtErrorModal', {
        title: '<i class="fa-solid fa-triangle-exclamation text-danger me-2"></i>Statement Extraction Failed',
        body: `
          <div class="alert alert-danger border-0 mb-3">
            <strong>File:</strong> ${esc(fileName)}<br>
            <span>${esc(message)}</span>
          </div>
          <p class="small text-muted mb-3">
            SRS Financial Solutions never fabricates transactions or guesses missing numbers when a file cannot be reliably parsed.
            For best accuracy, upload the original netbanking PDF, CSV, or Excel (.xlsx/.xls) export.
          </p>
          <div class="d-flex justify-content-end gap-2">
            ${currentSourceFile ? '<button type="button" class="btn btn-outline-danger btn-sm" data-bs-dismiss="modal" onclick="openReportProblem()"><i class="fa-solid fa-flag me-1"></i> Send this file to SRS to fix</button>' : ''}
            <button type="button" class="btn btn-dark btn-sm" data-bs-dismiss="modal">Close</button>
          </div>
        `
      });
    } else {
      showToast(message, 'error');
    }
  }

  /* ==========================================================================
     SUPABASE RECORDING & REPORT FINALIZATION
     ========================================================================== */
  async function logStatementFailure(file, fileFormat, consentMeta, errorMessage) {
    if (!window.SRSSupabase || !window.SRSSupabase.isConfigured()) return;
    try {
      await window.SRSSupabase.recordStatementSubmission({
        file_name: file.name,
        file_format: fileFormat,
        file_size_bytes: file.size,
        contact_consent: Boolean(consentMeta?.contact_consent),
        customer_name: consentMeta?.customer_name || null,
        customer_contact: consentMeta?.customer_contact || null,
        extraction_method: fileFormat === 'pdf' ? 'pdf_text' : `${fileFormat}_parser`,
        processing_status: 'failed',
        analysis_status: 'failed',
        reconciliation_status: 'unavailable',
        error_message: errorMessage
      }, null, null);
    } catch (_) {
      // Non-blocking audit log
    }
  }

  async function finalizeStatementAnalysis(report, ctx) {
    setProcessingProgress(true, 'Running financial calculations & reconciliation...', 'Computing ABB, ACH, ECS, Return checks & Cash Flow Stability', 95);
    currentSourceFile = ctx.isSample ? null : (ctx.file || currentSourceFile);
    // Stable row ids so a corrected row can be found again after re-analysis / date filtering
    (report.transactions || []).forEach((t, k) => { t._rid = k; });
    currentReport = report;
    currentReport._sourceMeta = {
      fileName: ctx.file?.name || ctx.sampleName || 'Sample Statement',
      fileFormat: ctx.fileFormat || 'csv',
      extractionMethod: ctx.extractionMethod || 'client_parser'
    };

    fullReportSnapshot = {
      transactions: (report.transactions || []).slice(),
      metadata: { ...report.metadata },
      openingBalancePaise: report.reconciliation.openingBalancePaise,
      statementClosingPaise: report.reconciliation.statementClosingPaise,
      openingSource: report.reconciliation.openingSource,
      rawText: report.rawText || '',
      sourceMeta: { ...currentReport._sourceMeta }
    };

    syncDateRangeInputs(report.metadata.periodStart, report.metadata.periodEnd, true);
    renderDashboard(report, currentReport._sourceMeta);

    // Record to Supabase (for real uploads, or silently log metadata without leaking private txns)
    let uploadStatusMsg = '';
    if (!ctx.isSample && window.SRSSupabase && window.SRSSupabase.isConfigured()) {
      try {
        const hasWarnings = report.metadata.warnings.length > 0 || report.reconciliation.status === 'mismatch';
        const uploadMeta = {
          file_name: ctx.file.name,
          file_format: ctx.fileFormat,
          file_size_bytes: ctx.file.size,
          contact_consent: Boolean(ctx.consentMeta?.contact_consent),
          customer_name: ctx.consentMeta?.customer_name || report.metadata.holderName || null,
          customer_contact: ctx.consentMeta?.customer_contact || report.metadata.mobileNumber || null,
          bank_name: report.metadata.bankName,
          masked_account: null,
          statement_period_start: report.metadata.periodStart,
          statement_period_end: report.metadata.periodEnd,
          extraction_method: ctx.extractionMethod,
          processing_status: hasWarnings ? 'partial' : 'completed',
          analysis_status: hasWarnings ? 'warning' : 'success',
          reconciliation_status: report.reconciliation.status,
          reconciliation_diff: E.paiseToRupees(report.reconciliation.differencePaise),
          error_message: report.metadata.warnings.length ? report.metadata.warnings.slice(0, 5).join(' | ') : null
        };

        const analysisPayload = {
          opening_balance: E.paiseToRupees(report.reconciliation.openingBalancePaise),
          closing_balance: E.paiseToRupees(report.reconciliation.statementClosingPaise),
          expected_closing_balance: E.paiseToRupees(report.reconciliation.expectedClosingPaise),
          total_credit: E.paiseToRupees(report.summary.totalCreditPaise) || 0,
          total_debit: E.paiseToRupees(report.summary.totalDebitPaise) || 0,
          net_cash_flow: E.paiseToRupees(report.summary.netCashFlowPaise) || 0,
          total_transactions: report.summary.totalTransactions,
          credit_count: report.summary.creditCount,
          debit_count: report.summary.debitCount,
          other_count: report.summary.otherCount,
          min_balance: report.summary.minBalance ? E.paiseToRupees(report.summary.minBalance.paise) : null,
          max_balance: report.summary.maxBalance ? E.paiseToRupees(report.summary.maxBalance.paise) : null,
          abb_amount: report.summary.abb.abbPaise !== null ? E.paiseToRupees(report.summary.abb.abbPaise) : null,
          abb_method: report.summary.abb.methodLabel,
          abb_days: report.summary.abb.dayCount,
          ach_count: report.achAnalysis.count,
          ach_debit_total: E.paiseToRupees(report.achAnalysis.debitPaise) || 0,
          ach_credit_total: E.paiseToRupees(report.achAnalysis.creditPaise) || 0,
          return_count: report.returnAnalysis.count,
          return_amount: E.paiseToRupees(report.returnAnalysis.totalAmountPaise) || 0,
          ecs_count: report.ecsAnalysis.count,
          ecs_debit_total: E.paiseToRupees(report.ecsAnalysis.debitPaise) || 0,
          ecs_credit_total: E.paiseToRupees(report.ecsAnalysis.creditPaise) || 0,
          self_transfer_count: report.selfTransactionAnalysis.confirmedCount + report.selfTransactionAnalysis.probableCount,
          repeated_group_count: report.repeatedTransactionAnalysis.groupCount,
          monthly_summary: report.monthlySummary.map(m => ({
            month: m.month,
            label: m.label,
            credit: E.paiseToRupees(m.creditPaise),
            debit: E.paiseToRupees(m.debitPaise),
            net: E.paiseToRupees(m.netPaise),
            status: m.status
          })),
          cash_flow_summary: {
            avgMonthlyCredit: E.paiseToRupees(report.cashFlowStability.avgMonthlyCreditPaise),
            avgMonthlyDebit: E.paiseToRupees(report.cashFlowStability.avgMonthlyDebitPaise),
            creditConsistency: report.cashFlowStability.creditConsistency,
            debitConsistency: report.cashFlowStability.debitConsistency,
            balanceTrend: report.cashFlowStability.balanceTrend
          }
        };

        const res = await window.SRSSupabase.recordStatementSubmission(
          uploadMeta,
          analysisPayload,
          ctx.consentMeta?.contact_consent ? ctx.file : null
        );
        uploadStatusMsg = res.storagePath
          ? ' (Analysis logged & statement securely archived in private storage)'
          : ' (Analysis summary logged to admin dashboard)';
      } catch (logErr) {
        console.warn('Supabase upload logging skipped:', logErr?.message || logErr);
      }
    }

    setProcessingProgress(false);
    showToast(`Analyzed ${report.summary.totalTransactions} transactions${uploadStatusMsg}`, 'success');
  }

  /* ==========================================================================
     RENDER FULL ANALYTICS DASHBOARD
     ========================================================================== */
  function renderDashboard(report, meta) {
    const uploadSec = document.getElementById('analyzerUploadCard');
    const resultsSec = document.getElementById('analyzerDashboard');
    if (uploadSec) uploadSec.classList.add('d-none');
    if (resultsSec) resultsSec.classList.remove('d-none');

    // Header Metadata
    setText('stmtDetectedBank', report.metadata.bankName);
    setText('stmtMaskedAcct', report.metadata.maskedAccount || 'Masked locally');
    setText('stmtFileNameLabel', meta.fileName);
    setText(
      'stmtPeriodLabel',
      report.metadata.periodStart && report.metadata.periodEnd
        ? `${report.metadata.periodStart} to ${report.metadata.periodEnd}`
        : 'Date range unavailable'
    );
    setText('stmtExtractionBadge', formatExtractionMethod(meta.extractionMethod));

    // Top Core KPIs (G, H, I, J, K, L)
    setText('kpiTotalCredit', E.formatINR(report.summary.totalCreditPaise));
    setText('kpiCreditCount', `${report.summary.creditCount} credit txns`);
    setText('kpiTotalDebit', E.formatINR(report.summary.totalDebitPaise));
    setText('kpiDebitCount', `${report.summary.debitCount} debit txns`);
    setText('kpiNetCashFlow', E.formatINR(report.summary.netCashFlowPaise));
    const netEl = document.getElementById('kpiNetCashFlow');
    if (netEl) {
      netEl.classList.toggle('text-success', report.summary.netCashFlowPaise >= 0);
      netEl.classList.toggle('text-danger', report.summary.netCashFlowPaise < 0);
    }

    setText('kpiABBVal', E.formatINR(report.summary.abb.abbPaise, { fallback: 'Unavailable' }));
    setText('kpiABBMethod', `${report.summary.abb.methodLabel}${report.summary.abb.dayCount ? ` (${report.summary.abb.dayCount} days)` : ''}`);

    setText('kpiMinBalance', report.summary.minBalance ? E.formatINR(report.summary.minBalance.paise) : 'N/A');
    setText('kpiMinBalDate', report.summary.minBalance?.date || 'Balance unavailable');
    setText('kpiMaxBalance', report.summary.maxBalance ? E.formatINR(report.summary.maxBalance.paise) : 'N/A');
    setText('kpiMaxBalDate', report.summary.maxBalance?.date || 'Balance unavailable');

    setText('kpiTxnCount', String(report.summary.totalTransactions));
    setText('kpiTxnBreakdown', `${report.summary.creditCount} Cr / ${report.summary.debitCount} Dr / ${report.summary.otherCount} Other`);

    // Reconciliation Section
    renderReconciliation(report.reconciliation, report.metadata);
    renderBankCheck(report.bankCheck);
    renderMismatchReview(report);
    const reportBtn = document.getElementById('btnReportProblem');
    if (reportBtn) reportBtn.classList.toggle('d-none', !currentSourceFile);

    // Cash Flow Stability Section
    renderCashFlowStability(report.cashFlowStability, report.monthlySummary);

    // Charts
    renderCashFlowChart(report.monthlySummary);
    renderBalanceTrendChart(report.transactions);
    renderCategoryDonut(report.summary.categoryTotalsPaise, report.summary.totalDebitPaise);

    // Specialized Analysis Modules (A - F)
    renderACHAnalysis(report.achAnalysis);
    renderReturnAnalysis(report.returnAnalysis);
    renderECSAnalysis(report.ecsAnalysis);
    renderSelfTransactions(report.selfTransactionAnalysis);
    renderRepeatedTransactions(report.repeatedTransactionAnalysis);
    renderMonthlyDebitCreditTable(report.monthlySummary);

    // Transaction Ledger
    populateCategoryFilter(report.transactions);
    filteredTransactions = [...report.transactions];
    currentPage = 1;
    renderTransactionTable();
  }

  function renderReconciliation(rec, meta) {
    setText('recOpeningBal', E.formatINR(rec.openingBalancePaise));
    setText('recTotalCredits', E.formatINR(rec.totalCreditPaise));
    setText('recTotalDebits', E.formatINR(rec.totalDebitPaise));
    setText('recExpectedClosing', E.formatINR(rec.expectedClosingPaise));
    setText('recStatementClosing', E.formatINR(rec.statementClosingPaise));
    setText('recDiffVal', rec.differencePaise !== null ? E.formatINR(rec.differencePaise) : 'N/A');

    const badge = document.getElementById('recStatusBadge');
    const card = document.getElementById('reconciliationCard');
    if (badge && card) {
      card.classList.remove('border-success', 'border-danger', 'border-warning');
      if (rec.status === 'matched') {
        badge.className = 'badge bg-success-subtle text-success border border-success-subtle px-3 py-2 rounded-pill';
        badge.innerHTML = '<i class="fa-solid fa-circle-check me-1"></i> Reconciliation Matched (₹ 0 Diff)';
        card.classList.add('border-success');
      } else if (rec.status === 'mismatch') {
        badge.className = 'badge bg-danger-subtle text-danger border border-danger-subtle px-3 py-2 rounded-pill';
        badge.innerHTML = `<i class="fa-solid fa-triangle-exclamation me-1"></i> Discrepancy Detected (${esc(E.formatINR(rec.differencePaise))})`;
        card.classList.add('border-danger');
      } else {
        badge.className = 'badge bg-warning-subtle text-warning border border-warning-subtle px-3 py-2 rounded-pill';
        badge.innerHTML = '<i class="fa-solid fa-circle-info me-1"></i> Balance Column Unavailable for Reconciliation';
        card.classList.add('border-warning');
      }
    }

    const warningsEl = document.getElementById('extractionWarningsBox');
    if (warningsEl) {
      const items = [...meta.warnings];
      if (meta.continuityMismatches.length > 0) {
        items.push(`${meta.continuityMismatches.length} transaction row(s) show running-balance step differences (review first mismatch: ${meta.continuityMismatches[0].date || 'N/A'} — diff ${E.formatINR(meta.continuityMismatches[0].diffPaise)}).`);
      }
      if (items.length === 0) {
        warningsEl.classList.add('d-none');
      } else {
        warningsEl.classList.remove('d-none');
        warningsEl.innerHTML = `
          <div class="fw-bold small mb-1"><i class="fa-solid fa-magnifying-glass-chart me-1"></i> Extraction & Audit Notes</div>
          <ul class="mb-0 ps-3 small">
            ${items.map(w => `<li>${esc(w)}</li>`).join('')}
          </ul>
        `;
      }
    }
  }

  /* ==========================================================================
     1. CHECK AGAINST THE BANK'S OWN PRINTED TOTALS
     ========================================================================== */
  function renderBankCheck(check) {
    const box = document.getElementById('bankCheckBox');
    if (!box) return;
    if (!check || !check.fields || !check.fields.length) {
      box.classList.add('d-none');
      box.innerHTML = '';
      return;
    }
    const fmt = (f, v) => (f.money ? E.formatINR(v) : String(v));
    const ok = check.status === 'match';
    box.classList.remove('d-none');
    box.innerHTML = `
      <div class="border rounded-3 p-3 ${ok ? 'border-success bg-success-subtle' : 'border-danger bg-danger-subtle'}">
        <div class="fw-bold small mb-2 ${ok ? 'text-success' : 'text-danger'}">
          <i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-xmark'} me-1"></i>
          ${ok ? 'Matches the totals printed by the bank on this statement' : 'Differs from the totals printed by the bank on this statement'}
        </div>
        <div class="table-responsive">
          <table class="table table-sm mb-0 small bg-white rounded">
            <thead class="table-light"><tr><th>Figure</th><th class="text-end">Our analysis</th><th class="text-end">Printed by bank</th><th class="text-center">Check</th></tr></thead>
            <tbody>
              ${check.fields.map(f => `
                <tr>
                  <td>${esc(f.label)}</td>
                  <td class="text-end text-nowrap">${esc(fmt(f, f.ours))}</td>
                  <td class="text-end text-nowrap">${esc(fmt(f, f.bank))}</td>
                  <td class="text-center">${f.status === 'match'
                    ? '<span class="text-success fw-bold"><i class="fa-solid fa-check"></i> Match</span>'
                    : `<span class="text-danger fw-bold"><i class="fa-solid fa-xmark"></i> Diff ${esc(f.money ? E.formatINR(f.ours - f.bank) : String(f.ours - f.bank))}</span>`}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  /* ==========================================================================
     2. REVIEW & CORRECT ROWS
     ========================================================================== */
  function renderMismatchReview(report) {
    const box = document.getElementById('mismatchReviewBox');
    if (!box) return;
    const mism = (report.metadata.continuityMismatches || []).filter(m => Number.isInteger(m.index));
    if (!mism.length) {
      box.classList.add('d-none');
      box.innerHTML = '';
      return;
    }
    const txns = report.transactions || [];
    const shown = mism.slice(0, 25);
    box.classList.remove('d-none');
    box.innerHTML = `
      <div class="border border-warning rounded-3 p-3 bg-warning-subtle">
        <div class="fw-bold small mb-1 text-dark"><i class="fa-solid fa-list-check me-1"></i> ${mism.length} row(s) to review</div>
        <div class="small text-muted mb-2">The balance on these rows does not follow from the previous row. Open each one, compare with your PDF and correct the amount, Dr/Cr or balance — or add a row that was missed.</div>
        <div class="table-responsive">
          <table class="table table-sm mb-0 small bg-white rounded align-middle">
            <thead class="table-light"><tr><th>Date</th><th>Description</th><th class="text-end">Debit</th><th class="text-end">Credit</th><th class="text-end">Balance</th><th class="text-end">Expected balance</th><th></th></tr></thead>
            <tbody>
              ${shown.map(m => {
                const t = txns[m.index] || {};
                return `<tr>
                  <td class="text-nowrap">${esc(t.date || '—')}</td>
                  <td>${esc(String(t.description || '').slice(0, 60))}</td>
                  <td class="text-end text-nowrap">${t.debitPaise > 0 ? esc(E.formatINR(t.debitPaise)) : '—'}</td>
                  <td class="text-end text-nowrap">${t.creditPaise > 0 ? esc(E.formatINR(t.creditPaise)) : '—'}</td>
                  <td class="text-end text-nowrap">${esc(E.formatINR(m.actualPaise))}</td>
                  <td class="text-end text-nowrap text-danger">${esc(E.formatINR(m.expectedPaise))}</td>
                  <td class="text-end">${t._rid !== undefined ? `<button type="button" class="btn btn-sm btn-outline-primary py-0" onclick="openTxnEditor(${Number(t._rid)})"><i class="fa-solid fa-pen-to-square me-1"></i>Fix</button>` : ''}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${mism.length > shown.length ? `<div class="small text-muted mt-2">Showing first ${shown.length} of ${mism.length}. Fixing one row often fixes the rows after it.</div>` : ''}
      </div>`;
  }

  function rupeesInputToPaise(raw, allowNegative) {
    const s = String(raw || '').replace(/[₹,\s]/g, '').trim();
    if (!s) return { ok: true, value: null };
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return { ok: false };
    const v = E.parseAmountToPaise(s);
    if (v === null || (!allowNegative && v < 0)) return { ok: false };
    return { ok: true, value: v };
  }

  function paiseToInput(p) {
    if (p === null || p === undefined) return '';
    return (p / 100).toFixed(2);
  }

  function initTxnEditor() {
    const form = document.getElementById('txnEditForm');
    if (!form) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      saveTxnEdit();
    });
    document.getElementById('txnEditDeleteBtn')?.addEventListener('click', () => {
      if (!confirm('Remove this row from the analysis? (Your PDF is not changed.)')) return;
      applyTxnChange((list, idx) => { list.splice(idx, 1); }, 'Row removed — analysis recalculated.');
    });
    document.getElementById('txnEditInsertBtn')?.addEventListener('click', () => {
      const vals = readTxnEditForm(true);
      if (!vals) return;
      applyTxnChange((list, idx) => {
        const base = list[idx];
        const nextRid = list.reduce((mx, t) => Math.max(mx, t._rid ?? -1), -1) + 1;
        list.splice(idx + 1, 0, {
          _rid: nextRid,
          date: vals.date || base.date,
          rawDate: vals.date || base.date,
          valueDate: null,
          description: vals.description || 'Row added manually',
          reference: null,
          debitPaise: vals.debitPaise || 0,
          creditPaise: vals.creditPaise || 0,
          rawAmountPaise: null,
          lowConfidenceAmount: false,
          balancePaise: vals.balancePaise,
          userEdited: true
        });
      }, 'Row added — analysis recalculated.', true);
    });
  }

  window.openTxnEditor = function (rid) {
    if (!fullReportSnapshot) return;
    const list = fullReportSnapshot.transactions;
    const idx = list.findIndex(t => t._rid === rid);
    if (idx === -1) return;
    const t = list[idx];
    editingRid = rid;
    const prevBal = [...list.slice(0, idx)].reverse().find(x => x.balancePaise !== null && x.balancePaise !== undefined);
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('txnEditDate', t.date || '');
    setVal('txnEditDesc', t.description || '');
    setVal('txnEditDebit', t.debitPaise > 0 ? paiseToInput(t.debitPaise) : '');
    setVal('txnEditCredit', t.creditPaise > 0 ? paiseToInput(t.creditPaise) : '');
    setVal('txnEditBalance', paiseToInput(t.balancePaise));
    const ctxEl = document.getElementById('txnEditContext');
    if (ctxEl) {
      ctxEl.innerHTML = prevBal
        ? `<span class="text-muted">Balance on the previous row:</span> <strong>${esc(E.formatINR(prevBal.balancePaise))}</strong> <span class="text-muted">(${esc(prevBal.date || '')})</span>`
        : '<span class="text-muted">This is the first row with a balance.</span>';
    }
    const errEl = document.getElementById('txnEditError');
    if (errEl) errEl.classList.add('d-none');
    const modalEl = document.getElementById('txnEditModal');
    if (modalEl && typeof bootstrap !== 'undefined') bootstrap.Modal.getOrCreateInstance(modalEl).show();
  };

  function readTxnEditForm(forInsert = false) {
    const errEl = document.getElementById('txnEditError');
    const fail = (msg) => {
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); }
      return null;
    };
    const date = document.getElementById('txnEditDate')?.value || null;
    const description = (document.getElementById('txnEditDesc')?.value || '').trim();
    const dr = rupeesInputToPaise(document.getElementById('txnEditDebit')?.value, false);
    const cr = rupeesInputToPaise(document.getElementById('txnEditCredit')?.value, false);
    const bal = rupeesInputToPaise(document.getElementById('txnEditBalance')?.value, true);
    if (!dr.ok || !cr.ok || !bal.ok) return fail('Enter amounts as plain numbers, e.g. 12500.50 (use a minus sign only for an overdraft balance).');
    if ((dr.value || 0) > 0 && (cr.value || 0) > 0) return fail('A row is either a debit or a credit — fill only one of the two.');
    if (forInsert && !(dr.value > 0) && !(cr.value > 0)) return fail('To add a missing row, enter its debit or credit amount (and balance if printed) in the form first.');
    return { date, description, debitPaise: dr.value || 0, creditPaise: cr.value || 0, balancePaise: bal.value };
  }

  function saveTxnEdit() {
    const vals = readTxnEditForm();
    if (!vals) return;
    applyTxnChange((list, idx) => {
      const t = list[idx];
      Object.assign(t, {
        date: vals.date || t.date,
        rawDate: vals.date || t.rawDate,
        description: vals.description || t.description,
        debitPaise: vals.debitPaise,
        creditPaise: vals.creditPaise,
        rawAmountPaise: null,
        lowConfidenceAmount: false,
        balancePaise: vals.balancePaise,
        userEdited: true
      });
    }, 'Row corrected — analysis recalculated.');
  }

  // Apply a change to the full transaction list, then re-run the whole analysis
  function applyTxnChange(mutator, message) {
    if (!fullReportSnapshot || editingRid === null) return;
    const list = fullReportSnapshot.transactions.map(t => ({ ...t }));
    const idx = list.findIndex(t => t._rid === editingRid);
    if (idx === -1) return;
    mutator(list, idx);

    const report = E.analyzeTransactions(list, {
      bankName: fullReportSnapshot.metadata.bankName,
      maskedAccount: fullReportSnapshot.metadata.maskedAccount,
      holderName: fullReportSnapshot.metadata.holderName,
      openingBalancePaise: fullReportSnapshot.openingSource === 'statement_header' ? fullReportSnapshot.openingBalancePaise : null,
      statedClosingBalancePaise: null,
      rawText: fullReportSnapshot.rawText,
      deduplicateExact: false
    });
    report._sourceMeta = fullReportSnapshot.sourceMeta;
    currentReport = report;
    fullReportSnapshot = {
      ...fullReportSnapshot,
      transactions: (report.transactions || []).slice(),
      metadata: { ...report.metadata },
      openingBalancePaise: report.reconciliation.openingBalancePaise,
      statementClosingPaise: report.reconciliation.statementClosingPaise,
      openingSource: report.reconciliation.openingSource
    };
    syncDateRangeInputs(report.metadata.periodStart, report.metadata.periodEnd, true);
    const keepPage = currentPage;
    renderDashboard(report, fullReportSnapshot.sourceMeta);
    currentPage = Math.min(keepPage, Math.max(1, Math.ceil(filteredTransactions.length / itemsPerPage)));
    renderTransactionTable();

    const modalEl = document.getElementById('txnEditModal');
    if (modalEl && typeof bootstrap !== 'undefined') bootstrap.Modal.getInstance(modalEl)?.hide();
    editingRid = null;
    const left = report.metadata.continuityMismatches.length;
    showToast(`${message} ${left ? left + ' row(s) still to review.' : 'Every balance now follows correctly.'}`, left ? 'info' : 'success');
  }

  /* ==========================================================================
     3. REPORT A PROBLEM (send the file to the admin team with consent)
     ========================================================================== */
  function initReportProblem() {
    document.getElementById('btnReportProblem')?.addEventListener('click', () => window.openReportProblem());
    const form = document.getElementById('reportProblemForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('reportProblemError');
      const showErr = (msg) => { if (errEl) { errEl.textContent = msg; errEl.classList.remove('d-none'); } };
      if (errEl) errEl.classList.add('d-none');
      if (!currentSourceFile) return showErr('No statement file is loaded.');
      if (!document.getElementById('reportProblemConsent')?.checked) return showErr('Please tick the consent box to send the file.');
      if (!window.SRSSupabase || !window.SRSSupabase.isConfigured()) {
        return showErr('Online reporting is not available right now. Please share the file with us on WhatsApp instead.');
      }
      const btn = document.getElementById('reportProblemSubmit');
      if (btn) btn.disabled = true;
      try {
        const r = currentReport;
        const summary = r ? [
          `recon=${r.reconciliation.status}`,
          `rows=${r.summary.totalTransactions}`,
          `review=${r.metadata.continuityMismatches.length}`,
          `bankCheck=${r.bankCheck ? r.bankCheck.status : 'none'}`
        ].join(', ') : 'extraction failed';
        await window.SRSSupabase.reportStatementProblem({
          file: currentSourceFile,
          note: (document.getElementById('reportProblemNote')?.value || '').trim(),
          customerName: (document.getElementById('reportProblemName')?.value || '').trim(),
          customerContact: (document.getElementById('reportProblemContact')?.value || '').trim(),
          summary,
          bankName: r?.metadata?.bankName || null,
          periodStart: r?.metadata?.periodStart || null,
          periodEnd: r?.metadata?.periodEnd || null,
          reconciliationStatus: r?.reconciliation?.status || 'unavailable'
        });
        const modalEl = document.getElementById('reportProblemModal');
        if (modalEl && typeof bootstrap !== 'undefined') bootstrap.Modal.getInstance(modalEl)?.hide();
        showToast('Thank you — the statement was sent to the SRS team for review.', 'success');
      } catch (err) {
        showErr(err?.message || 'Could not send the report. Please try again.');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  window.openReportProblem = function () {
    if (!currentSourceFile) return;
    const nameEl = document.getElementById('reportProblemFileName');
    if (nameEl) nameEl.textContent = currentSourceFile.name;
    const consent = document.getElementById('reportProblemConsent');
    if (consent) consent.checked = false;
    const errEl = document.getElementById('reportProblemError');
    if (errEl) errEl.classList.add('d-none');
    const modalEl = document.getElementById('reportProblemModal');
    if (modalEl && typeof bootstrap !== 'undefined') bootstrap.Modal.getOrCreateInstance(modalEl).show();
  };

  function renderCashFlowStability(cf, monthlySummary) {
    setText('cfAvgMonthlyCredit', E.formatINR(cf.avgMonthlyCreditPaise));
    setText('cfAvgMonthlyDebit', E.formatINR(cf.avgMonthlyDebitPaise));
    setText('cfAvgMonthlyNet', E.formatINR(cf.avgMonthlyNetPaise));
    setText('cfCreditConsistency', cf.creditConsistency);
    setText('cfDebitConsistency', cf.debitConsistency);
    setText('cfBalanceTrend', cf.balanceTrend);
    setText('cfSurplusDeficitRatio', `${cf.surplusMonths} Surplus / ${cf.deficitMonths} Deficit mo`);
    setText('cfStabilityNote', cf.note);

    const tbody = document.getElementById('cfMonthlyTableBody');
    if (tbody) {
      if (!monthlySummary.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-3">No dated monthly series available.</td></tr>';
      } else {
        tbody.innerHTML = monthlySummary.map(m => {
          const badgeCls = m.status === 'Surplus' ? 'bg-success-subtle text-success' : m.status === 'Deficit' ? 'bg-danger-subtle text-danger' : 'bg-secondary-subtle text-secondary';
          return `
            <tr>
              <td class="fw-bold text-navy">${esc(m.label)}</td>
              <td class="text-end text-success fw-semibold">${esc(E.formatINR(m.creditPaise))}</td>
              <td class="text-end text-danger fw-semibold">${esc(E.formatINR(m.debitPaise))}</td>
              <td class="text-end fw-bold ${m.netPaise >= 0 ? 'text-success' : 'text-danger'}">${esc(E.formatINR(m.netPaise))}</td>
              <td class="text-end text-muted">${m.closingBalancePaise !== null ? esc(E.formatINR(m.closingBalancePaise)) : '—'}</td>
              <td class="text-center"><span class="badge ${badgeCls}">${esc(m.status)}</span></td>
            </tr>
          `;
        }).join('');
      }
    }
  }

  function renderACHAnalysis(ach) {
    setText('achCountVal', String(ach.count));
    setText('achDebitVal', E.formatINR(ach.debitPaise));
    setText('achCreditVal', E.formatINR(ach.creditPaise));
    setText('achReturnCountVal', String(ach.returnCount));
    const tbody = document.getElementById('achTableBody');
    if (!tbody) return;
    if (!ach.transactions.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">No ACH / NACH transactions detected.</td></tr>';
      return;
    }
    tbody.innerHTML = ach.transactions.map(t => `
      <tr>
        <td class="small text-muted">${esc(t.date || '—')}</td>
        <td class="small fw-semibold text-navy">${esc(t.description)}</td>
        <td class="text-end text-danger small fw-bold">${t.debitPaise > 0 ? esc(E.formatINR(t.debitPaise)) : '—'}</td>
        <td class="text-end text-success small fw-bold">${t.creditPaise > 0 ? esc(E.formatINR(t.creditPaise)) : '—'}</td>
      </tr>
    `).join('');
  }

  function renderReturnAnalysis(ret) {
    setText('retCountVal', String(ret.count));
    setText('retAmountVal', E.formatINR(ret.totalAmountPaise));
    const badge = document.getElementById('retRiskBadge');
    if (badge) {
      badge.innerHTML = ret.count === 0
        ? '<span class="badge bg-success-subtle text-success border">0 Bank Returns</span>'
        : `<span class="badge bg-danger-subtle text-danger border">${ret.count} Return(s) Found</span>`;
    }
    const tbody = document.getElementById('returnTableBody');
    if (!tbody) return;
    if (!ret.transactions.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">No ACH/NACH/ECS/Cheque return or bounce transactions detected.</td></tr>';
      return;
    }
    tbody.innerHTML = ret.transactions.map(t => `
      <tr>
        <td class="small text-muted">${esc(t.date || '—')}</td>
        <td><span class="badge bg-danger-subtle text-danger border">${esc(t.returnType)}</span></td>
        <td class="small fw-semibold text-navy">${esc(t.description)}</td>
        <td class="text-end text-danger fw-bold small">${esc(E.formatINR(t.amountPaise))}</td>
      </tr>
    `).join('');
  }

  function renderECSAnalysis(ecs) {
    setText('ecsCountVal', String(ecs.count));
    setText('ecsDebitVal', E.formatINR(ecs.debitPaise));
    setText('ecsCreditVal', E.formatINR(ecs.creditPaise));
    const tbody = document.getElementById('ecsTableBody');
    if (!tbody) return;
    if (!ecs.transactions.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-3">No ECH / ECS transactions detected.</td></tr>';
      return;
    }
    tbody.innerHTML = ecs.transactions.map(t => `
      <tr>
        <td class="small text-muted">${esc(t.date || '—')}</td>
        <td class="small fw-semibold text-navy">${esc(t.description)}</td>
        <td class="text-end text-danger small fw-bold">${t.debitPaise > 0 ? esc(E.formatINR(t.debitPaise)) : '—'}</td>
        <td class="text-end text-success small fw-bold">${t.creditPaise > 0 ? esc(E.formatINR(t.creditPaise)) : '—'}</td>
      </tr>
    `).join('');
  }

  function renderSelfTransactions(self) {
    setText('selfConfirmedCountVal', String(self.confirmedCount));
    setText('selfProbableCountVal', String(self.probableCount));
    const tbody = document.getElementById('selfTableBody');
    if (!tbody) return;
    const all = [...self.confirmed, ...self.probable];
    if (!all.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">No confirmed or probable self-transfers identified.</td></tr>';
      return;
    }
    tbody.innerHTML = all.map(t => {
      const cls = t.matchConfidence === 'confirmed' ? 'bg-primary-subtle text-primary' : 'bg-warning-subtle text-warning';
      const label = t.matchConfidence === 'confirmed' ? 'Confirmed Self' : 'Probable Match';
      return `
        <tr>
          <td class="small text-muted">${esc(t.date || '—')}</td>
          <td><span class="badge ${cls} border">${label}</span></td>
          <td class="small fw-semibold text-navy">${esc(t.description)}</td>
          <td class="small text-muted">${esc(t.reason)}</td>
          <td class="text-end fw-bold small">${esc(E.formatINR(t.debitPaise > 0 ? t.debitPaise : t.creditPaise))}</td>
        </tr>
      `;
    }).join('');
  }

  function renderRepeatedTransactions(rep) {
    setText('repGroupCountVal', String(rep.groupCount));
    setText('repTotalTxnVal', String(rep.totalRepeatedTransactions));
    setText('repTotalAmtVal', E.formatINR(rep.totalRepeatedAmountPaise));
    const tbody = document.getElementById('repeatedTableBody');
    if (!tbody) return;
    if (!rep.groups.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">No repeated recurring transactions detected.</td></tr>';
      return;
    }
    tbody.innerHTML = rep.groups.map(g => `
      <tr>
        <td>
          <div class="fw-semibold text-navy small">${esc(g.groupLabel)}</div>
          <span class="badge bg-light text-muted border">${esc(g.category)}</span>
        </td>
        <td><span class="badge bg-info-subtle text-info border">${esc(g.frequency)}</span></td>
        <td class="text-center fw-bold">${g.count}x</td>
        <td class="small text-muted">${esc(g.dates.slice(0, 4).join(', '))}${g.dates.length > 4 ? '…' : ''}</td>
        <td class="text-end fw-bold ${g.direction === 'credit' ? 'text-success' : 'text-navy'} small">${esc(E.formatINR(g.totalPaise))}</td>
      </tr>
    `).join('');
  }

  function renderMonthlyDebitCreditTable(monthlySummary) {
    const tbody = document.getElementById('monthlyBreakdownTableBody');
    if (!tbody) return;
    if (!monthlySummary.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-3">No dated transactions available.</td></tr>';
      return;
    }
    tbody.innerHTML = monthlySummary.map(m => `
      <tr>
        <td class="fw-bold text-navy">${esc(m.label)}</td>
        <td class="text-center">${m.creditCount}</td>
        <td class="text-end text-success fw-bold">${esc(E.formatINR(m.creditPaise))}</td>
        <td class="text-center">${m.debitCount}</td>
        <td class="text-end text-danger fw-bold">${esc(E.formatINR(m.debitPaise))}</td>
      </tr>
    `).join('');
  }

  /* ==========================================================================
     CHART.JS VISUALIZATIONS
     ========================================================================== */
  function renderCashFlowChart(monthlySummary) {
    const ctx = document.getElementById('analyzerCashFlowChart')?.getContext('2d');
    if (!ctx || typeof Chart === 'undefined') return;
    if (cashFlowChartInstance) cashFlowChartInstance.destroy();

    cashFlowChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: monthlySummary.map(m => m.label),
        datasets: [
          {
            label: 'Monthly Credit',
            data: monthlySummary.map(m => E.paiseToRupees(m.creditPaise)),
            backgroundColor: '#059669',
            borderRadius: 6,
            barPercentage: 0.6
          },
          {
            label: 'Monthly Debit',
            data: monthlySummary.map(m => E.paiseToRupees(m.debitPaise)),
            backgroundColor: '#DC2626',
            borderRadius: 6,
            barPercentage: 0.6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { boxWidth: 12, font: { family: 'Inter', weight: '600' } } },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ₹ ${Number(c.raw).toLocaleString('en-IN')}` } }
        },
        scales: {
          x: { grid: { display: false } },
          y: {
            grid: { color: '#F1F5F9' },
            ticks: { callback: (v) => '₹ ' + (Math.abs(v) >= 1000 ? (v / 1000).toFixed(0) + 'k' : v) }
          }
        }
      }
    });
  }

  function renderBalanceTrendChart(transactions) {
    const ctx = document.getElementById('analyzerBalanceTrendChart')?.getContext('2d');
    if (!ctx || typeof Chart === 'undefined') return;
    if (balanceTrendChartInstance) balanceTrendChartInstance.destroy();

    const withBal = transactions.filter(t => t.date && t.balancePaise !== null);
    // Reduce to daily EOD balance points for smooth display
    const dayMap = new Map();
    for (const t of withBal) {
      dayMap.set(t.date, E.paiseToRupees(t.balancePaise));
    }
    const labels = Array.from(dayMap.keys());
    const values = Array.from(dayMap.values());

    balanceTrendChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Daily Closing Balance (₹)',
          data: values,
          borderColor: '#1D4ED8',
          backgroundColor: 'rgba(29, 78, 216, 0.08)',
          fill: true,
          tension: 0.25,
          pointRadius: labels.length > 40 ? 1 : 3,
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => `Closing Balance: ₹ ${Number(c.raw).toLocaleString('en-IN')}` } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } },
          y: { grid: { color: '#F1F5F9' }, ticks: { callback: (v) => '₹ ' + (Math.abs(v) >= 1000 ? (v / 1000).toFixed(0) + 'k' : v) } }
        }
      }
    });
  }

  function renderCategoryDonut(categoryTotalsPaise, totalDebitPaise) {
    const ctx = document.getElementById('analyzerCategoryChart')?.getContext('2d');
    if (!ctx || typeof Chart === 'undefined') return;
    if (categoryChartInstance) categoryChartInstance.destroy();

    const sorted = Object.entries(categoryTotalsPaise).sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 6);
    const othersPaise = sorted.slice(6).reduce((a, c) => a + c[1], 0);
    const labels = top.map(c => c[0]);
    const data = top.map(c => E.paiseToRupees(c[1]));
    if (othersPaise > 0) {
      labels.push('Others');
      data.push(E.paiseToRupees(othersPaise));
    }

    const totalRupees = E.paiseToRupees(totalDebitPaise) || 1;
    categoryChartInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data,
          backgroundColor: ['#059669', '#1D4ED8', '#0EA5E9', '#F59E0B', '#DC2626', '#6366F1', '#94A3B8'],
          borderColor: '#FFFFFF',
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 10, font: { family: 'Inter', size: 11 } } },
          tooltip: {
            callbacks: {
              label: (c) => {
                const pct = ((c.raw / totalRupees) * 100).toFixed(1);
                return `${c.label}: ₹ ${Number(c.raw).toLocaleString('en-IN')} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  /* ==========================================================================
     TRANSACTION LEDGER TABLE WITH FILTERS & PAGINATION
     ========================================================================== */
  function populateCategoryFilter(txns) {
    const sel = document.getElementById('tableCategoryFilter');
    if (!sel) return;
    const cats = Array.from(new Set(txns.map(t => t.category))).sort();
    sel.innerHTML = '<option value="ALL">All Categories</option>' +
      cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  }

  function initTableFilters() {
    document.getElementById('tableSearchInput')?.addEventListener('input', applyTableFilters);
    document.getElementById('tableCategoryFilter')?.addEventListener('change', applyTableFilters);
    document.getElementById('tableTypeFilter')?.addEventListener('change', applyTableFilters);
  }

  function applyTableFilters() {
    if (!currentReport) return;
    const q = (document.getElementById('tableSearchInput')?.value || '').toLowerCase().trim();
    const cat = document.getElementById('tableCategoryFilter')?.value || 'ALL';
    const type = document.getElementById('tableTypeFilter')?.value || 'ALL';

    filteredTransactions = currentReport.transactions.filter(t => {
      const matchQ = !q ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.reference && t.reference.toLowerCase().includes(q));
      const matchCat = cat === 'ALL' || t.category === cat;
      const matchType = type === 'ALL' || (type === 'CREDIT' ? t.creditPaise > 0 : t.debitPaise > 0);
      return matchQ && matchCat && matchType;
    });

    currentPage = 1;
    renderTransactionTable();
  }

  function renderTransactionTable() {
    const tbody = document.getElementById('statementTableBody');
    const paginationEl = document.getElementById('statementTablePagination');
    const countEl = document.getElementById('statementTableCountLabel');
    if (!tbody) return;

    const start = (currentPage - 1) * itemsPerPage;
    const paginated = filteredTransactions.slice(start, start + itemsPerPage);
    if (countEl) {
      countEl.textContent = filteredTransactions.length
        ? `Showing ${start + 1}-${Math.min(start + itemsPerPage, filteredTransactions.length)} of ${filteredTransactions.length} transactions`
        : '0 matching transactions';
    }

    if (!paginated.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted">No matching transactions found.</td></tr>';
      if (paginationEl) paginationEl.innerHTML = '';
      return;
    }

    tbody.innerHTML = paginated.map(t => `
      <tr>
        <td class="text-muted small text-nowrap">${esc(t.date || t.rawDate || '—')}</td>
        <td class="text-muted small text-nowrap">${esc(t.reference || '—')}</td>
        <td class="fw-semibold text-navy small">${esc(t.description)}</td>
        <td><span class="badge bg-light text-dark border">${esc(t.category)}</span></td>
        <td class="text-end fw-bold ${t.debitPaise > 0 ? 'text-danger' : 'text-muted'} text-nowrap">${t.debitPaise > 0 ? '- ' + esc(E.formatINR(t.debitPaise)) : '—'}</td>
        <td class="text-end fw-bold ${t.creditPaise > 0 ? 'text-success' : 'text-muted'} text-nowrap">${t.creditPaise > 0 ? '+ ' + esc(E.formatINR(t.creditPaise)) : '—'}</td>
        <td class="text-end text-muted small text-nowrap">${t.balancePaise !== null ? esc(E.formatINR(t.balancePaise)) : '—'}</td>
        <td class="text-center">${t._rid !== undefined ? `<button type="button" class="btn btn-sm btn-link p-0 text-secondary" title="Correct this row" onclick="openTxnEditor(${Number(t._rid)})"><i class="fa-solid fa-pen-to-square"></i>${t.userEdited ? ' <i class="fa-solid fa-circle-check text-success small" title="Corrected by you"></i>' : ''}</button>` : ''}</td>
      </tr>
    `).join('');

    const totalPages = Math.ceil(filteredTransactions.length / itemsPerPage);
    if (paginationEl) {
      let html = `<li class="page-item ${currentPage === 1 ? 'disabled' : ''}"><button type="button" class="page-link" onclick="changeStatementPage(${currentPage - 1})">Prev</button></li>`;
      const startPage = Math.max(1, currentPage - 2);
      const endPage = Math.min(totalPages, startPage + 4);
      for (let i = startPage; i <= endPage; i++) {
        html += `<li class="page-item ${currentPage === i ? 'active' : ''}"><button type="button" class="page-link" onclick="changeStatementPage(${i})">${i}</button></li>`;
      }
      html += `<li class="page-item ${currentPage >= totalPages ? 'disabled' : ''}"><button type="button" class="page-link" onclick="changeStatementPage(${currentPage + 1})">Next</button></li>`;
      paginationEl.innerHTML = html;
    }
  }

  window.changeStatementPage = function (page) {
    const totalPages = Math.ceil(filteredTransactions.length / itemsPerPage);
    if (page >= 1 && page <= totalPages) {
      currentPage = page;
      renderTransactionTable();
    }
  };

  /* ==========================================================================
     SAMPLE 3-MONTH INDIAN BANK DATASET (EXPLICIT DEMO TRIGGER ONLY)
     ========================================================================== */
  function initSampleDataTrigger() {
    document.getElementById('btnLoadSampleStatement')?.addEventListener('click', () => {
      loadSampleData();
    });
  }

  async function loadSampleData() {
    const sampleMatrix = [
      ['HDFC BANK LTD', '', '', '', '', '', ''],
      ['Account Holder: SAMPLE DEMO ACCOUNT', '', 'Account No: XXXX-XXXX-4921', '', '', '', ''],
      ['Date', 'Value Date', 'Description', 'Ref No', 'Debit', 'Credit', 'Balance'],
      ['01/01/2026', '01/01/2026', 'Opening Balance', '', '', '', '22,500.00'],
      // January 2026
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
      // February 2026
      ['01/02/2026', '01/02/2026', 'NEFT CR SALARY INFOSYS LIMITED FEB', 'NEFT2602011', '', '1,20,000.00', '1,81,312.00'],
      ['02/02/2026', '02/02/2026', 'UPI/HDFC0001/RENT FEB FLATS/KUMAR R', 'UPI6020202', '24,000.00', '', '1,57,312.00'],
      ['03/02/2026', '03/02/2026', 'ACH/HDFC HOME LOAN EMI/HL00928371', 'ACH9928372', '18,500.00', '', '1,38,812.00'],
      ['07/02/2026', '07/02/2026', 'UPI/NETFLIX RECURRING SUBSCRIPTION', 'UPI6020705', '649.00', '', '1,38,163.00'],
      ['10/02/2026', '10/02/2026', 'ECS/BAJAJ FINANCE PL EMI/883921', 'ECS883922', '6,200.00', '', '1,31,963.00'],
      ['12/02/2026', '12/02/2026', 'UPI/AIRTEL FIBER BROADBAND BILL', 'UPI6021207', '1,179.00', '', '1,30,784.00'],
      ['15/02/2026', '15/02/2026', 'ACH/ZERODHA BROKING MUTUAL FUND SIP', 'ACH5512902', '15,000.00', '', '1,15,784.00'],
      ['22/02/2026', '22/02/2026', 'UPI/ZEPTO GROCERIES ORDER', 'UPI6022210', '3,120.00', '', '1,12,664.00'],
      ['27/02/2026', '27/02/2026', 'REFUND/AMAZON PAY RETURN CREDIT', 'AMZ602271', '', '1,499.00', '1,14,163.00'],
      // March 2026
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
    await finalizeStatementAnalysis(report, {
      isSample: true,
      sampleName: 'Sample HDFC Q1 2026 Statement (Illustrative Demo)',
      fileFormat: 'csv',
      extractionMethod: 'sample_dataset'
    });
  }

  /* ==========================================================================
     EXPORT & WIPE ACTIONS
     ========================================================================== */
  window.exportTransactionsCSV = function () {
    if (!currentReport || !currentReport.transactions.length) {
      showToast('No statement data to export.', 'info');
      return;
    }
    let csv = 'Date,Value Date,Reference,Description,Category,Debit,Credit,Balance\n';
    currentReport.transactions.forEach(t => {
      const deb = t.debitPaise > 0 ? E.paiseToRupees(t.debitPaise) : 0;
      const cr = t.creditPaise > 0 ? E.paiseToRupees(t.creditPaise) : 0;
      const bal = t.balancePaise !== null ? E.paiseToRupees(t.balancePaise) : '';
      csv += `"${t.date || ''}","${t.valueDate || ''}","${(t.reference || '').replace(/"/g, '""')}","${t.description.replace(/"/g, '""')}","${t.category}",${deb},${cr},${bal}\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `SRS_Statement_Analysis_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Statement CSV exported successfully!', 'success');
  };

  function syncDateRangeInputs(minDate, maxDate, resetValues = false) {
    const fromEl = document.getElementById('analysisFromDate');
    const toEl = document.getElementById('analysisToDate');
    if (!fromEl || !toEl) return;
    if (minDate) {
      fromEl.min = minDate;
      toEl.min = minDate;
    } else {
      fromEl.removeAttribute('min');
      toEl.removeAttribute('min');
    }
    if (maxDate) {
      fromEl.max = maxDate;
      toEl.max = maxDate;
    } else {
      fromEl.removeAttribute('max');
      toEl.removeAttribute('max');
    }
    if (resetValues) {
      fromEl.value = minDate || '';
      toEl.value = maxDate || '';
    }
  }

  function shiftIsoMonths(isoDate, monthsBack) {
    if (!isoDate) return '';
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 - monthsBack, d));
    const pad = n => String(n).padStart(2, '0');
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  }

  function initDateRangeControls() {
    const fromEl = document.getElementById('analysisFromDate');
    const toEl = document.getElementById('analysisToDate');
    document.getElementById('btnApplyDateRange')?.addEventListener('click', () => {
      if (!fullReportSnapshot) return;
      applyDateRangeFilter(fromEl?.value || '', toEl?.value || '');
    });
    document.getElementById('btnResetDateRange')?.addEventListener('click', () => {
      if (!fullReportSnapshot) return;
      const start = fullReportSnapshot.metadata.periodStart || '';
      const end = fullReportSnapshot.metadata.periodEnd || '';
      syncDateRangeInputs(start, end, true);
      applyDateRangeFilter(start, end);
    });
    document.getElementById('btnPreset1M')?.addEventListener('click', () => {
      if (!fullReportSnapshot || !fullReportSnapshot.metadata.periodEnd) return;
      const end = fullReportSnapshot.metadata.periodEnd;
      const minStart = fullReportSnapshot.metadata.periodStart || '';
      let start = shiftIsoMonths(end, 1);
      if (minStart && start < minStart) start = minStart;
      if (fromEl) fromEl.value = start;
      if (toEl) toEl.value = end;
      applyDateRangeFilter(start, end);
    });
    document.getElementById('btnPreset3M')?.addEventListener('click', () => {
      if (!fullReportSnapshot || !fullReportSnapshot.metadata.periodEnd) return;
      const end = fullReportSnapshot.metadata.periodEnd;
      const minStart = fullReportSnapshot.metadata.periodStart || '';
      let start = shiftIsoMonths(end, 3);
      if (minStart && start < minStart) start = minStart;
      if (fromEl) fromEl.value = start;
      if (toEl) toEl.value = end;
      applyDateRangeFilter(start, end);
    });
  }

  function applyDateRangeFilter(fromIso, toIso) {
    if (!fullReportSnapshot) return;
    if (fromIso && toIso && fromIso > toIso) {
      showToast('From Date cannot be later than To Date.', 'error');
      return;
    }

    const allTxns = fullReportSnapshot.transactions || [];
    const subset = allTxns.filter(t => {
      if (!t.date) return !fromIso && !toIso;
      if (fromIso && t.date < fromIso) return false;
      if (toIso && t.date > toIso) return false;
      return true;
    });

    if (!subset.length) {
      showToast('No transactions found in the selected date range.', 'info');
      return;
    }

    const fullStart = fullReportSnapshot.metadata.periodStart;
    const fullEnd = fullReportSnapshot.metadata.periodEnd;

    let subOpeningPaise = null;
    if (!fromIso || (fullStart && fromIso <= fullStart)) {
      subOpeningPaise = fullReportSnapshot.openingBalancePaise;
    } else {
      const priorBalTxn = [...allTxns].reverse().find(t => t.date && t.date < fromIso && t.balancePaise !== null);
      if (priorBalTxn) {
        subOpeningPaise = priorBalTxn.balancePaise;
      } else if (subset[0].balancePaise !== null) {
        subOpeningPaise = subset[0].balancePaise - subset[0].creditPaise + subset[0].debitPaise;
      }
    }

    let subClosingPaise = null;
    if (!toIso || (fullEnd && toIso >= fullEnd)) {
      subClosingPaise = fullReportSnapshot.statementClosingPaise;
    } else {
      const lastBal = [...subset].reverse().find(t => t.balancePaise !== null);
      if (lastBal) subClosingPaise = lastBal.balancePaise;
    }

    const subReport = E.analyzeTransactions(subset, {
      bankName: fullReportSnapshot.metadata.bankName,
      maskedAccount: fullReportSnapshot.metadata.maskedAccount,
      holderName: fullReportSnapshot.metadata.holderName,
      openingBalancePaise: subOpeningPaise,
      statedClosingBalancePaise: subClosingPaise,
      periodStart: fromIso || fullStart,
      periodEnd: toIso || fullEnd
    });

    subReport._sourceMeta = fullReportSnapshot.sourceMeta;
    currentReport = subReport;
    currentPage = 1;
    renderDashboard(subReport, fullReportSnapshot.sourceMeta);
    showToast(`Filtered analysis: ${subset.length} transactions (${subReport.metadata.periodStart || 'Start'} to ${subReport.metadata.periodEnd || 'End'})`, 'success');
  }

  function buildPrintReportElement() {
    if (!currentReport) return null;
    const existing = document.getElementById('srsPrintReport');
    if (existing) existing.remove();

    const r = currentReport;
    const s = r.summary;
    const rec = r.reconciliation;
    const cf = r.cashFlowStability;
    const meta = r._sourceMeta || {};
    const periodText = r.metadata.periodStart && r.metadata.periodEnd
      ? `${r.metadata.periodStart} to ${r.metadata.periodEnd}`
      : 'Full Available Period';
    const generatedAt = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

    const cfImg = cashFlowChartInstance ? cashFlowChartInstance.toBase64Image() : '';
    const balImg = balanceTrendChartInstance ? balanceTrendChartInstance.toBase64Image() : '';
    const catImg = categoryChartInstance ? categoryChartInstance.toBase64Image() : '';

    const recLabel = rec.status === 'matched'
      ? 'Reconciliation Matched (₹ 0 Diff)'
      : rec.status === 'mismatch'
        ? `Discrepancy Detected (${E.formatINR(Math.abs(rec.differencePaise || 0))})`
        : 'Unavailable (Missing Opening/Closing Balance)';

    const renderRowsOrEmpty = (rowsHtml, colSpan, emptyMsg) =>
      rowsHtml && rowsHtml.trim()
        ? rowsHtml
        : `<tr><td colspan="${colSpan}" class="srs-pr-center" style="color:#64748b;padding:8px;">${esc(emptyMsg)}</td></tr>`;

    const monthlyRows = (r.monthlySummary || []).map(m => `
      <tr>
        <td><strong>${esc(m.label)}</strong></td>
        <td class="srs-pr-center">${m.creditCount}</td>
        <td class="srs-pr-right srs-pr-green">${E.formatINR(m.creditPaise)}</td>
        <td class="srs-pr-center">${m.debitCount}</td>
        <td class="srs-pr-right srs-pr-red">${E.formatINR(m.debitPaise)}</td>
        <td class="srs-pr-right" style="font-weight:700;">${E.formatINR(m.netPaise)}</td>
        <td class="srs-pr-right">${m.closingBalancePaise !== null ? E.formatINR(m.closingBalancePaise) : '—'}</td>
        <td class="srs-pr-center">${esc(m.status)}</td>
      </tr>
    `).join('');

    const achRows = (r.achAnalysis.transactions || []).map(t => `
      <tr>
        <td>${esc(t.date || '—')}</td>
        <td>${esc(t.description)}</td>
        <td class="srs-pr-right srs-pr-red">${t.debitPaise > 0 ? E.formatINR(t.debitPaise) : '—'}</td>
        <td class="srs-pr-right srs-pr-green">${t.creditPaise > 0 ? E.formatINR(t.creditPaise) : '—'}</td>
      </tr>
    `).join('');

    const retRows = (r.returnAnalysis.transactions || []).map(t => `
      <tr>
        <td>${esc(t.date || '—')}</td>
        <td>${esc(t.returnType || 'Bank Return')}</td>
        <td>${esc(t.description)}</td>
        <td class="srs-pr-right srs-pr-red">${E.formatINR(t.debitPaise || t.creditPaise || 0)}</td>
      </tr>
    `).join('');

    const ecsRows = (r.ecsAnalysis.transactions || []).map(t => `
      <tr>
        <td>${esc(t.date || '—')}</td>
        <td>${esc(t.description)}</td>
        <td class="srs-pr-right srs-pr-red">${t.debitPaise > 0 ? E.formatINR(t.debitPaise) : '—'}</td>
        <td class="srs-pr-right srs-pr-green">${t.creditPaise > 0 ? E.formatINR(t.creditPaise) : '—'}</td>
      </tr>
    `).join('');

    const selfCombined = [
      ...(r.selfTransactionAnalysis.confirmed || []).map(t => ({ ...t, _conf: 'Confirmed' })),
      ...(r.selfTransactionAnalysis.probable || []).map(t => ({ ...t, _conf: 'Probable' }))
    ];
    const selfRows = selfCombined.map(t => `
      <tr>
        <td>${esc(t.date || '—')}</td>
        <td>${esc(t._conf)}</td>
        <td>${esc(t.description)}</td>
        <td>${esc(t.selfReason || 'Pattern match')}</td>
        <td class="srs-pr-right">${E.formatINR(t.debitPaise || t.creditPaise || 0)}</td>
      </tr>
    `).join('');

    const repRows = (r.repeatedTransactionAnalysis.groups || []).map(g => `
      <tr>
        <td>${esc(g.label)}</td>
        <td>${esc(g.frequency)}</td>
        <td class="srs-pr-center">${g.count}</td>
        <td>${esc((g.dates || []).join(', '))}</td>
        <td class="srs-pr-right"><strong>${E.formatINR(g.totalPaise)}</strong></td>
      </tr>
    `).join('');

    const ledgerRows = (r.transactions || []).map(t => `
      <tr>
        <td style="white-space:nowrap;">${esc(t.date || '—')}</td>
        <td>${esc(t.reference || '—')}</td>
        <td>${esc(t.description)}</td>
        <td>${esc(t.category || 'General')}</td>
        <td class="srs-pr-right srs-pr-red">${t.debitPaise > 0 ? E.formatINR(t.debitPaise) : '—'}</td>
        <td class="srs-pr-right srs-pr-green">${t.creditPaise > 0 ? E.formatINR(t.creditPaise) : '—'}</td>
        <td class="srs-pr-right"><strong>${t.balancePaise !== null ? E.formatINR(t.balancePaise) : '—'}</strong></td>
      </tr>
    `).join('');

    const el = document.createElement('div');
    el.id = 'srsPrintReport';
    el.innerHTML = `
      <div class="srs-pr-header">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
          <div>
            <div style="font-size:16px;font-weight:800;letter-spacing:-0.01em;">SRS FINANCIAL SOLUTIONS</div>
            <div style="font-size:12px;opacity:0.9;">Bank Statement Financial &amp; Cash Flow Audit Report</div>
          </div>
          <div style="text-align:right;font-size:10px;opacity:0.9;">
            <div><strong>Generated:</strong> ${esc(generatedAt)}</div>
            <div><strong>Period:</strong> ${esc(periodText)}</div>
          </div>
        </div>
      </div>

      <div class="srs-pr-meta-grid srs-pr-avoid-break">
        <div class="srs-pr-meta-box"><div style="color:#64748b;font-size:9px;">BANK INSTITUTION</div><strong>${esc(r.metadata.bankName)}</strong></div>
        <div class="srs-pr-meta-box"><div style="color:#64748b;font-size:9px;">ACCOUNT / HOLDER</div><strong>${esc(r.metadata.maskedAccount || 'Masked')}</strong>${r.metadata.holderName ? ` &bull; ${esc(r.metadata.holderName)}` : ''}</div>
        <div class="srs-pr-meta-box"><div style="color:#64748b;font-size:9px;">SOURCE FILE &amp; PARSER</div><strong>${esc(meta.fileName || 'Statement')}</strong> (${esc(formatExtractionMethod(meta.extractionMethod))})</div>
      </div>

      <div class="srs-pr-kpi-grid">
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">TOTAL CREDITS (${s.creditCount})</div>
          <div class="srs-pr-green" style="font-size:13px;">${E.formatINR(s.totalCreditPaise)}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">TOTAL DEBITS (${s.debitCount})</div>
          <div class="srs-pr-red" style="font-size:13px;">${E.formatINR(s.totalDebitPaise)}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">NET CASH FLOW</div>
          <div style="font-size:13px;font-weight:700;color:${s.netCashFlowPaise >= 0 ? '#059669' : '#DC2626'};">${E.formatINR(s.netCashFlowPaise)}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">AVERAGE BANK BALANCE (ABB)</div>
          <div style="font-size:13px;font-weight:700;color:#0F2544;">${s.abb.abbPaise !== null ? E.formatINR(s.abb.abbPaise) : 'Unavailable'}</div>
          <div style="font-size:8.5px;color:#64748b;">${s.abb.method === 'daily_closing_balance' ? `Daily Closing (${s.abb.dayCount} days)` : 'Tx-level balance'}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">MINIMUM BALANCE</div>
          <div style="font-size:12px;font-weight:700;">${s.minBalance ? E.formatINR(s.minBalance.paise) : '—'}</div>
          <div style="font-size:8.5px;color:#64748b;">${s.minBalance?.date || '—'}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">MAXIMUM BALANCE</div>
          <div style="font-size:12px;font-weight:700;">${s.maxBalance ? E.formatINR(s.maxBalance.paise) : '—'}</div>
          <div style="font-size:8.5px;color:#64748b;">${s.maxBalance?.date || '—'}</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">TRANSACTIONS</div>
          <div style="font-size:12px;font-weight:700;">${s.totalTransactions} Total</div>
          <div style="font-size:8.5px;color:#64748b;">${s.creditCount} Cr / ${s.debitCount} Dr / ${s.otherCount} Other</div>
        </div>
        <div class="srs-pr-kpi-card">
          <div style="color:#64748b;font-size:9px;">BANK RETURNS / BOUNCE</div>
          <div class="srs-pr-red" style="font-size:12px;">${r.returnAnalysis.count} Txns</div>
          <div style="font-size:8.5px;color:#64748b;">Amount: ${E.formatINR(r.returnAnalysis.totalAmountPaise)}</div>
        </div>
      </div>

      <div class="srs-pr-section srs-pr-avoid-break">
        <div class="srs-pr-section-title">1. Balance Reconciliation Check &mdash; <span class="srs-pr-badge">${esc(recLabel)}</span></div>
        <table class="srs-pr-table">
          <thead><tr><th>Opening Balance</th><th>(+) Total Credits</th><th>(&minus;) Total Debits</th><th>Expected Closing</th><th>Statement Closing</th><th>Difference</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>${rec.openingBalancePaise !== null ? E.formatINR(rec.openingBalancePaise) : '—'}</strong></td>
              <td class="srs-pr-green">${E.formatINR(rec.totalCreditPaise)}</td>
              <td class="srs-pr-red">${E.formatINR(rec.totalDebitPaise)}</td>
              <td><strong>${rec.expectedClosingPaise !== null ? E.formatINR(rec.expectedClosingPaise) : '—'}</strong></td>
              <td><strong>${rec.statementClosingPaise !== null ? E.formatINR(rec.statementClosingPaise) : '—'}</strong></td>
              <td><strong>${rec.differencePaise !== null ? E.formatINR(rec.differencePaise) : '—'}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="srs-pr-section srs-pr-avoid-break">
        <div class="srs-pr-section-title">2. Cash Flow Stability &amp; Visual Trends</div>
        <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-bottom:8px;">
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Avg Monthly Cr</div><strong class="srs-pr-green">${E.formatINR(cf.avgMonthlyCreditPaise)}</strong></div>
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Avg Monthly Dr</div><strong class="srs-pr-red">${E.formatINR(cf.avgMonthlyDebitPaise)}</strong></div>
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Avg Monthly Net</div><strong>${E.formatINR(cf.avgMonthlyNetPaise)}</strong></div>
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Cr Consistency</div><strong>${esc(cf.creditConsistency)}</strong></div>
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Balance Trend</div><strong>${esc(cf.balanceTrend)}</strong></div>
          <div class="srs-pr-meta-box"><div style="font-size:8.5px;color:#64748b;">Surplus / Deficit</div><strong>${cf.surplusMonths} / ${cf.deficitMonths} mo</strong></div>
        </div>
        ${(cfImg || balImg || catImg) ? `
          <div class="srs-pr-charts-grid">
            ${cfImg ? `<div class="srs-pr-chart-box"><div style="font-size:9px;font-weight:700;margin-bottom:4px;">Monthly Credit vs Debit</div><img src="${cfImg}" alt="Monthly Cash Flow Chart"></div>` : ''}
            ${balImg ? `<div class="srs-pr-chart-box"><div style="font-size:9px;font-weight:700;margin-bottom:4px;">Daily Closing Balance Trend</div><img src="${balImg}" alt="Balance Trend Chart"></div>` : ''}
            ${catImg ? `<div class="srs-pr-chart-box"><div style="font-size:9px;font-weight:700;margin-bottom:4px;">Expense Breakdown</div><img src="${catImg}" alt="Expense Category Chart"></div>` : ''}
          </div>
        ` : ''}
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">3. Monthly Credit, Debit &amp; Surplus Summary</div>
        <table class="srs-pr-table">
          <thead><tr><th>Month</th><th class="srs-pr-center">Cr #</th><th class="srs-pr-right">Total Credit</th><th class="srs-pr-center">Dr #</th><th class="srs-pr-right">Total Debit</th><th class="srs-pr-right">Net Flow</th><th class="srs-pr-right">Closing Bal</th><th class="srs-pr-center">Status</th></tr></thead>
          <tbody>${renderRowsOrEmpty(monthlyRows, 8, 'No dated monthly data available.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">4. ACH / NACH Analysis (${r.achAnalysis.count} Txns &bull; Debit: ${E.formatINR(r.achAnalysis.debitPaise)} &bull; Credit: ${E.formatINR(r.achAnalysis.creditPaise)} &bull; Returns: ${r.achAnalysis.returnCount})</div>
        <table class="srs-pr-table">
          <thead><tr><th>Date</th><th>Particulars</th><th class="srs-pr-right">Debit</th><th class="srs-pr-right">Credit</th></tr></thead>
          <tbody>${renderRowsOrEmpty(achRows, 4, 'No ACH/NACH transactions detected.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">5. Bank Return / Bounce Analysis (${r.returnAnalysis.count} Txns &bull; Total: ${E.formatINR(r.returnAnalysis.totalAmountPaise)})</div>
        <table class="srs-pr-table">
          <thead><tr><th>Date</th><th>Return Type</th><th>Description</th><th class="srs-pr-right">Amount</th></tr></thead>
          <tbody>${renderRowsOrEmpty(retRows, 4, 'No bank return / bounce transactions detected.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">6. ECH / ECS Analysis (${r.ecsAnalysis.count} Txns &bull; Debit: ${E.formatINR(r.ecsAnalysis.debitPaise)} &bull; Credit: ${E.formatINR(r.ecsAnalysis.creditPaise)})</div>
        <table class="srs-pr-table">
          <thead><tr><th>Date</th><th>Particulars</th><th class="srs-pr-right">Debit</th><th class="srs-pr-right">Credit</th></tr></thead>
          <tbody>${renderRowsOrEmpty(ecsRows, 4, 'No ECH/ECS transactions detected.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">7. Self Transaction Analysis (${r.selfTransactionAnalysis.confirmedCount} Confirmed &bull; ${r.selfTransactionAnalysis.probableCount} Probable)</div>
        <table class="srs-pr-table">
          <thead><tr><th>Date</th><th>Confidence</th><th>Description</th><th>Match Basis</th><th class="srs-pr-right">Amount</th></tr></thead>
          <tbody>${renderRowsOrEmpty(selfRows, 5, 'No self-transfer patterns detected.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">8. Repeated &amp; Recurring Transactions (${r.repeatedTransactionAnalysis.groupCount} Groups &bull; ${r.repeatedTransactionAnalysis.totalRepeatedTransactions} Txns &bull; Total: ${E.formatINR(r.repeatedTransactionAnalysis.totalRepeatedAmountPaise)})</div>
        <table class="srs-pr-table">
          <thead><tr><th>Transaction Group</th><th>Frequency</th><th class="srs-pr-center">Count</th><th>Dates</th><th class="srs-pr-right">Total</th></tr></thead>
          <tbody>${renderRowsOrEmpty(repRows, 5, 'No repeated transaction groups detected.')}</tbody>
        </table>
      </div>

      <div class="srs-pr-section">
        <div class="srs-pr-section-title">9. Complete Normalized Transaction Ledger (${r.transactions.length} Transactions)</div>
        <table class="srs-pr-table">
          <thead><tr><th>Date</th><th>Ref No</th><th>Description / Particulars</th><th>Category</th><th class="srs-pr-right">Debit (₹)</th><th class="srs-pr-right">Credit (₹)</th><th class="srs-pr-right">Balance (₹)</th></tr></thead>
          <tbody>${renderRowsOrEmpty(ledgerRows, 7, 'No transactions available.')}</tbody>
        </table>
      </div>

      <div style="font-size:9px;color:#64748b;border-top:1px solid #cbd5e1;padding-top:6px;margin-top:10px;">
        <strong>SRS Financial Solutions</strong> &bull; Lucknow, Uttar Pradesh &bull; ${esc(cf.note || 'Transparent financial report generated strictly from observed statement transactions.')}
      </div>
    `;

    document.body.appendChild(el);
    return el;
  }

  window.addEventListener('beforeprint', () => {
    if (currentReport) buildPrintReportElement();
  });
  window.addEventListener('afterprint', () => {
    document.getElementById('srsPrintReport')?.remove();
  });

  window.exportStatementPDF = function () {
    if (!currentReport) {
      showToast('No statement data to export.', 'info');
      return;
    }
    buildPrintReportElement();
    setTimeout(() => {
      window.print();
    }, 80);
  };

  window.clearStatementData = function () {
    currentReport = null;
    fullReportSnapshot = null;
    filteredTransactions = [];
    pendingPdfBytes = null;
    pendingPdfMeta = null;
    document.getElementById('srsPrintReport')?.remove();
    if (cashFlowChartInstance) cashFlowChartInstance.destroy();
    if (balanceTrendChartInstance) balanceTrendChartInstance.destroy();
    if (categoryChartInstance) categoryChartInstance.destroy();

    document.getElementById('analyzerUploadCard')?.classList.remove('d-none');
    document.getElementById('analyzerDashboard')?.classList.add('d-none');
    showToast('Statement data cleared cleanly from browser memory.', 'info');
  };

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function formatExtractionMethod(m) {
    switch (m) {
      case 'pdf_text': return 'PDF Text Extraction (Local)';
      case 'pdf_ocr': return 'PDF OCR Extraction (Local)';
      case 'excel_parser': return 'Excel Workbook (Local)';
      case 'csv_parser': return 'CSV Parser (Local)';
      case 'sample_dataset': return 'Illustrative Sample Dataset';
      default: return 'Client-Side Engine';
    }
  }
})();
