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
  let filteredTransactions = [];
  let currentPage = 1;
  const itemsPerPage = 15;

  let cashFlowChartInstance = null;
  let balanceTrendChartInstance = null;
  let categoryChartInstance = null;

  // Ephemeral PDF retry state (password itself is NEVER stored in persistent storage or state)
  let pendingPdfBytes = null;
  let pendingPdfMeta = null;

  document.addEventListener('DOMContentLoaded', () => {
    initDropZone();
    initSampleDataTrigger();
    initTableFilters();
    initPdfPasswordPrompt();
    initHomepagePreviewCharts();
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
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const items = (tc.items || []).map(it => {
        const tx = it.transform || [1, 0, 0, 1, 0, 0];
        return {
          str: it.str || '',
          x: tx[4] || 0,
          y: tx[5] || 0,
          width: it.width || 0
        };
      });
      totalChars += items.map(i => i.str.trim()).join('').length;
      pagesItems.push(items);
    }

    let extractionMethod = 'pdf_text';
    let parsedPdf = E.parsePdfTextItemsToMatrix(pagesItems);
    let norm = E.normalizeMatrixToTransactions(parsedPdf.matrix, { fileName: meta.file.name });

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
          <div class="text-end">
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
    currentReport = report;
    currentReport._sourceMeta = {
      fileName: ctx.file?.name || ctx.sampleName || 'Sample Statement',
      fileFormat: ctx.fileFormat || 'csv',
      extractionMethod: ctx.extractionMethod || 'client_parser'
    };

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
          customer_name: ctx.consentMeta?.customer_name || null,
          customer_contact: ctx.consentMeta?.customer_contact || null,
          bank_name: report.metadata.bankName,
          masked_account: report.metadata.maskedAccount,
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
      tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">No matching transactions found.</td></tr>';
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

  window.exportStatementPDF = function () {
    if (!currentReport) {
      showToast('No statement data to export.', 'info');
      return;
    }
    window.print();
  };

  window.clearStatementData = function () {
    currentReport = null;
    filteredTransactions = [];
    pendingPdfBytes = null;
    pendingPdfMeta = null;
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
